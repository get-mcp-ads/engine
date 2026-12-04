import {afterEach,describe,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {LAUNCHER_LIMITS} from '@get-mcp-ads/db/launcher';
import {callTool} from '../src/gateway';
import * as credentials from '../src/credentials';
import * as rate from '../src/rate-limit';
import {executeLaunch,launchView,nativePayload,type ExecuteTool,type NativeResponse} from '../src/launcher/engine';
import {metaPlan,memoryStore} from './launcher/fixtures';
import {nextPass} from '../src/launcher/jobs';
import type {Sql} from '../src/db';
import type {BoundAccount} from '../src/types';

const owner:BoundAccount={orgId:'org',clerkUserId:'actor',plan:'enterprise',orgCreatedAt:'2026-01-01',dev:true};
const env={LAUNCHER_MODE:'production'};
const accessible=vi.fn(async()=>{});
function gateway(platform:string,account:string,config:Record<string,string>){
 const sql=vi.fn(async(s:TemplateStringsArray)=>s.join('').includes('FROM ad_connections')?[{platform,account_ids:[account]}]:[]) as unknown as Sql;
 vi.spyOn(credentials,'configFor').mockResolvedValue(config as never);
 vi.spyOn(rate,'reserveRate').mockResolvedValue({ok:true} as never);
 return vi.fn<ExecuteTool>(async(tool,args)=>await callTool(tool,args,owner,sql,{},undefined,{ui:false}) as NativeResponse);
}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();});

describe('Launcher waits on a provider rate refusal through the gateway',()=>{
 it('resumes a Meta ad refused with 613/5044001 after retryAt, without repeating the campaign or the ad set',async()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-30T16:56:30Z'));
  const plan=metaPlan(),target=plan.targets[0];
  target.steps=target.steps.filter(s=>['campaign','group','ad'].includes(s.id));
  target.steps.find(s=>s.id==='ad')!.arguments.creativeId='400';
  const posts:string[]=[];let refused=0;
  vi.stubGlobal('fetch',vi.fn(async(url:unknown,init:RequestInit={})=>{
   const path=new URL(String(url)).pathname;
   if((init.method||'GET')!=='POST')return Response.json({id:path.split('/').pop(),account_id:'123',currency:'EUR',status:'PAUSED',campaign_id:'200',daily_budget:'0',lifetime_budget:'0'});
   posts.push(path);
   if(path.endsWith('/campaigns'))return Response.json({id:'200'});
   if(path.endsWith('/adsets'))return Response.json({id:'300'});
   if(refused++===0)return new Response(JSON.stringify({error:{code:613,error_subcode:5044001,message:'(#613) Calls to this api have exceeded the rate limit.',is_transient:true}}),{status:400,headers:{'x-business-use-case-usage':JSON.stringify({'55':[{type:'ads_management',call_count:100,estimated_time_to_regain_access:2}]})}});
   return Response.json({id:'500'});
  }));
  const call=gateway('meta_ads','123',{accessToken:'fixture'});
  const {store,launch}=await memoryStore(plan);
  let current=(await executeLaunch(await store.approve(launch),store,call,env,accessible)).launch;
  expect(current.steps['meta/campaign'].status).toBe('succeeded');expect(current.steps['meta/group'].status).toBe('succeeded');
  expect(current.steps['meta/ad']).toMatchObject({status:'waiting',retryAt:'2026-10-30T16:58:30.000Z'});
  expect(launchView(current)).toMatchObject({status:'in_progress',needsContinuation:true,nextRetryAt:'2026-10-30T16:58:30.000Z'});
  const sent=(fetch as any).mock.calls.length;
  current=(await executeLaunch(current,store,call,env,accessible)).launch;
  expect((fetch as any).mock.calls.length).toBe(sent);
  vi.setSystemTime(new Date('2026-10-30T16:58:31Z'));
  current=(await executeLaunch(current,store,call,env,accessible)).launch;
  expect(launchView(current).status).toBe('created_paused');
  expect((current.steps['meta/ad'].result as any).result.id).toBe('500');
  expect(posts).toEqual(['/v26.0/act_123/campaigns','/v26.0/act_123/adsets','/v26.0/act_123/ads','/v26.0/act_123/ads']);
 });
 it('carries the Google daily-quota wait of apply_plan to the Launcher unchanged',async()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-30T16:56:30Z'));
  const cid='1234567890';
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
   if(url.includes('oauth2'))return Response.json({access_token:'x'});
   if(url.endsWith('search'))return Response.json({results:[{customer:{id:cid,currencyCode:'EUR',testAccount:true}}]});
   return Response.json({error:{code:429,status:'RESOURCE_EXHAUSTED',details:[{errors:[{errorCode:{quotaError:'RESOURCE_EXHAUSTED'},message:'Too many requests.'}]}]}},{status:429});
  }));
  const call=gateway('google_ads',cid,{clientId:'client',clientSecret:'secret',refreshToken:'refresh',developerToken:'dev'});
  const args={customerId:cid,currency:'EUR',testAccountOnly:true,operations:[{kind:'adGroupOperation',create:{name:'Test',campaign:`customers/${cid}/campaigns/123`}}]};
  const preview=nativePayload(await call('google_ads_apply_plan',args));
  const result=await call('google_ads_apply_plan',{...args,confirm:true,expectedPlanHash:preview.planHash});
  expect(result._meta).toMatchObject({providerNotApplied:'rate_limited',providerRetryAt:'2026-10-31T07:05:00.000Z'});
  expect(()=>nativePayload(result)).toThrow('resume after 2026-10-31T07:05:00.000Z');
 });
});

describe('the Launcher queue',()=>{
 it('caps neither organisations nor the platform: memory is bounded per isolate instead',()=>{
  const consumer=readFileSync(new URL('../wrangler.toml',import.meta.url),'utf8').split('[[queues.consumers]]').slice(1).find(b=>b.includes('getmcpads-launcher-jobs'))!;
  const bound=Number(consumer.match(/^max_concurrency\s*=\s*(\d+)$/m)?.[1]);
  expect(bound).toBeGreaterThanOrEqual(50);
  for(const limits of Object.values(LAUNCHER_LIMITS))expect(limits.concurrentRuns).toBeNull();
 });
});

describe('the pace of a background run',()=>{
 const launch=(statuses:string[])=>({plan:{targets:[{id:'meta',steps:statuses.map((_,i)=>({id:`s${i}`}))}]},steps:Object.fromEntries(statuses.map((s,i)=>[`meta/s${i}`,{status:s}]))}) as never;
 const view=(statuses:string[],extra={})=>({targets:[{steps:statuses.map(status=>({status}))}],...extra});
 it('goes on at once after progress, so a launch of any size never reaches the attempt cap',()=>{
  expect(nextPass(launch(['succeeded','pending','pending']),view(['succeeded','succeeded','pending']))).toEqual({progressed:true,delay:2});
 });
 it('waits 15 s when nothing moved, and until the platform says when it asked to wait',()=>{
  expect(nextPass(launch(['succeeded','waiting']),view(['succeeded','waiting']))).toEqual({progressed:false,delay:15});
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-31T08:00:00Z'));
  expect(nextPass(launch(['succeeded','pending']),view(['succeeded','succeeded','waiting'],{nextRetryAt:'2026-10-31T08:05:00Z'}))).toEqual({progressed:true,delay:300});
  vi.useRealTimers();
 });
});
