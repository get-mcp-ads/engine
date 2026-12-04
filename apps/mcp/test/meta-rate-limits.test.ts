import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {collect} from '../src/registry';
import {nativePayload} from '../src/launcher/engine';

const tool=(n:string)=>collect('meta_ads',{accessToken:'private-token',apiVersion:'v26.0'}).find(t=>t.name===n)!;
const call=async(n:string,a:Record<string,unknown>)=>await tool(n).handler(a) as any;
const data=(r:any)=>JSON.parse(r.content[0].text);
const ad={adAccountId:'123',adSetId:'300',creativeId:'400',name:'Reviewed ad'};
const now='2026-10-30T16:56:30.000Z',after=(s:number)=>new Date(Date.parse(now)+s*1000).toISOString();
const buc=(minutes:unknown)=>({'x-business-use-case-usage':JSON.stringify({'55':[{type:'ads_management',call_count:100,total_cputime:12,total_time:9,estimated_time_to_regain_access:minutes}]})});
const refusal=(error:Record<string,unknown>,status=400,headers:Record<string,string>={},extra:Record<string,unknown>={})=>()=>new Response(JSON.stringify({error,...extra}),{status,headers:{'content-type':'application/json',...headers}});
let posts:string[];
function graph(post:()=>Response|Promise<Response>,get?:(path:string)=>Response|undefined){
 vi.stubGlobal('fetch',vi.fn(async(url:unknown,init:RequestInit={})=>{
  const path=new URL(String(url)).pathname;
  if((init.method||'GET')==='POST'){posts.push(path);return post();}
  return get?.(path)??Response.json({id:path.split('/').pop(),account_id:'123',currency:'EUR',status:'PAUSED',campaign_id:'200',daily_budget:'0',lifetime_budget:'0',business:{id:'55'}});
 }));
}
beforeEach(()=>{posts=[];vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(now));});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

describe('Meta rate refusals on a confirmed write',()=>{
 it('waits out 613/5044001 until Meta says access returns, and the Launcher reads it as a wait',async()=>{
  graph(refusal({code:613,error_subcode:5044001,message:'(#613) Calls to this api have exceeded the rate limit.',is_transient:true},400,buc(2)));
  const result=await call('meta_create_ad',{...ad,confirm:true});
  expect(result).toMatchObject({isError:true,_meta:{providerNotApplied:'rate_limited',providerRetryAt:after(120)}});
  expect(data(result)).toMatchObject({applied:false,outcome:'rate_limited',retryAt:after(120),code:613,subcode:5044001,httpStatus:400});
  expect(JSON.stringify(result)).not.toContain('private-token');
  expect(posts).toEqual(['/v26.0/act_123/ads']);
  expect(()=>nativePayload(result)).toThrow(`resume after ${after(120)}`);
 });
 it.each([
  ['80004 without usage headers waits 5 minutes',refusal({code:80004,error_subcode:2446079,message:'There have been too many calls to this ad-account.',is_transient:true}),300],
  ['17 refused with is_transient false is still a wait',refusal({code:17,error_subcode:2446079,message:'User request limit reached',is_transient:false},400,buc('7')),420],
  ['a regained-access estimate of 0 still waits 60 s',refusal({code:4,message:'Application request limit reached'},403,{'x-ad-account-usage':JSON.stringify({acc_id_util_pct:100,estimated_time_to_regain_access:0})}),60],
  ['32 over HTTP 429 with an unreadable header waits 5 minutes',refusal({code:32,message:'Page request limit reached'},429,{'x-business-use-case-usage':'{not json'}),300],
 ])('%s',async(_,answer,seconds)=>{
  graph(answer);
  const result=await call('meta_create_ad',{...ad,confirm:true});
  expect(result._meta).toEqual({providerNotApplied:'rate_limited',providerRetryAt:after(seconds)});
  expect(posts).toHaveLength(1);
 });
 it('waits when the ownership read before the POST is refused for rate, without sending the write',async()=>{
  graph(()=>Response.json({id:'500'}),path=>path.endsWith('/300')?refusal({code:80004,error_subcode:2446079,message:'Too many calls'},400,buc(3))():undefined);
  const result=await call('meta_create_ad',{...ad,confirm:true});
  expect(result._meta).toMatchObject({providerNotApplied:'rate_limited',providerRetryAt:after(180)});
  expect(posts).toHaveLength(0);
 });
 it('never recreates an ad set whose native copy was refused for rate',async()=>{
  graph(refusal({code:80004,error_subcode:2446079,message:'Too many calls',is_transient:false}));
  const result=await call('meta_duplicate_adset',{adAccountId:'123',adSetId:'300',recreateIfRefused:true,confirm:true});
  expect(result._meta).toMatchObject({providerNotApplied:'rate_limited'});
  expect(posts).toEqual(['/v26.0/300/copies']);
 });
 it('waits when the copy is refused for good and the source read before recreating it is refused for rate',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(url:unknown,init:RequestInit={})=>{
   const u=new URL(String(url));
   if((init.method||'GET')==='POST'){posts.push(u.pathname);return refusal({code:100,error_subcode:1870197,message:'Invalid parameter'})();}
   if(u.pathname==='/v26.0/300'&&(u.searchParams.get('fields')??'').includes('targeting'))return refusal({code:80004,error_subcode:2446079,message:'Too many calls',is_transient:true})();
   return Response.json({id:u.pathname.split('/').pop(),account_id:'123',currency:'EUR',status:'PAUSED',campaign_id:'200',business:{id:'55'}});
  }));
  const result=await call('meta_duplicate_adset',{adAccountId:'123',adSetId:'300',recreateIfRefused:true,confirm:true});
  expect(result._meta).toMatchObject({providerNotApplied:'rate_limited'});
  expect(posts).toEqual(['/v26.0/300/copies']);
  expect(()=>nativePayload(result)).toThrow('resume after');
 });
});

describe('what stays as it was',()=>{
 it('keeps 613/1487225 a conclusive refusal that says plainly what to do, even marked transient',async()=>{
  graph(refusal({code:613,error_subcode:1487225,message:'Ad creation limited',is_transient:true},400,buc(5)));
  const result=await call('meta_create_ad',{...ad,confirm:true});
  expect(result._meta).toBeUndefined();
  const receipt=data(result);
  expect(receipt).toMatchObject({applied:false,outcome:'rejected',code:613,subcode:1487225,retrySafe:false});
  expect(receipt.error).toContain('daily spending limit');expect(receipt.error).toContain('Nothing was created');
  expect(receipt.nextAction).toContain('Raise the account spending limit');
  expect(()=>nativePayload(result)).toThrow('daily spending limit');
 });
 it.each([
  ['a lost reply after the POST',()=>Promise.reject(new TypeError('network lost'))],
  ['a 5xx carrying a rate code',refusal({code:17,message:'User request limit reached'},500,buc(2))],
  ['a rate code next to a created object',refusal({code:17,message:'User request limit reached'},400,buc(2),{id:'500'})],
 ])('keeps %s uncertain',async(_,answer)=>{
  graph(answer);
  const result=await call('meta_create_ad',{...ad,confirm:true});
  expect(result._meta).toBeUndefined();
  expect(data(result)).toMatchObject({outcome:'unknown',retrySafe:false});
  expect(posts).toHaveLength(1);
 });
 it('keeps a validation refused for rate as a validation receipt',async()=>{
  graph(refusal({code:80004,message:'Too many calls',is_transient:false}));
  const result=await call('meta_create_ad',{...ad,validateOnly:true});
  expect(result._meta).toBeUndefined();expect(data(result)).toMatchObject({outcome:'not_applied',code:80004});
 });
});

describe('status and rename writes',()=>{
 it.each([
  ['meta_update_ad_status',{adId:'500',status:'PAUSED'}],
  ['meta_update_campaign_status',{campaignId:'200',status:'ACTIVE'}],
  ['meta_rename_adset',{adSetId:'300',name:'Renamed'}],
 ])('%s refused for rate applied nothing and waits',async(name,args)=>{
  graph(refusal({code:80004,error_subcode:2446079,message:'Too many calls',is_transient:true},400,buc(4)));
  const result=await call(name,{adAccountId:'123',...args,confirm:true});
  expect(result).toMatchObject({isError:true,_meta:{providerNotApplied:'rate_limited',providerRetryAt:after(240)}});
  expect(posts).toHaveLength(1);
 });
 it('waits when the scope read is refused for rate, before any write',async()=>{
  graph(()=>Response.json({success:true}),path=>path.endsWith('act_123')?refusal({code:4,message:'Application request limit reached'})():undefined);
  const result=await call('meta_update_adset_status',{adAccountId:'123',adSetId:'300',status:'PAUSED',confirm:true});
  expect(result._meta).toMatchObject({providerNotApplied:'rate_limited',providerRetryAt:after(300)});
  expect(posts).toHaveLength(0);
 });
 it('keeps any other refusal as the same plain error',async()=>{
  graph(refusal({code:100,message:'Invalid parameter'}));
  const result=await call('meta_update_ad_status',{adAccountId:'123',adId:'500',status:'PAUSED',confirm:true});
  expect(result._meta).toBeUndefined();expect(result.isError).toBe(true);expect(result.content[0].text).toContain('Invalid parameter');
  graph(refusal({code:17,message:'User request limit reached'},500));
  expect((await call('meta_rename_ad',{adAccountId:'123',adId:'500',name:'Renamed',confirm:true}))._meta).toBeUndefined();
 });
});
