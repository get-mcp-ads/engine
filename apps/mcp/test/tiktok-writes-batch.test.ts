import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {allTools,collect,validateNativeArguments} from '../src/registry';
import {tiktokWriteApi} from '../src/tiktok-write-api';
import {nativePayload} from '../src/launcher/engine';
const config={accessToken:'secret-fixture',tiktokEnvironment:'sandbox',sandboxAdvertiserId:'123'};
const creative=(i:number)=>({ad_name:`Ad ${i}`,ad_format:'SINGLE_VIDEO',video_id:'video-file',image_ids:['cover-1'],identity_type:'CUSTOMIZED_USER',identity_id:'id-1',ad_text:'Text',landing_page_url:'https://example.com'});
const creatives=(n:number)=>Array.from({length:n},(_,i)=>creative(i+1));
const adIds=(n:number)=>Array.from({length:n},(_,i)=>String(9000+i));
let requests:{url:URL,method:string,body:any}[];let post:()=>Response;let read:(ids:string[])=>Record<string,unknown>[];
const run=async(name:string,args:any)=>{const r=await collect('tiktok_ads',config).find(t=>t.name===name)!.handler({advertiserId:'123',...args}) as any;return {...JSON.parse(r.content[0].text),isError:r.isError,_meta:r._meta,raw:r};};
beforeEach(()=>{requests=[];post=()=>Response.json({code:0,request_id:'fixture',data:{ad_ids:['500']}});read=ids=>ids.map(ad_id=>({advertiser_id:'123',ad_id,adgroup_id:'300',operation_status:'DISABLE'}));
 vi.stubGlobal('fetch',vi.fn(async(input:any,init:any={})=>{
  const url=new URL(String(input)),method=init.method||'GET',body=init.body?JSON.parse(init.body):null;requests.push({url,method,body});
  if(url.pathname.endsWith('/advertiser/info/'))return Response.json({code:0,data:{list:[{advertiser_id:'123',currency:'USD'}]}});
  if(method==='POST')return post();
  const filtering=JSON.parse(url.searchParams.get('filtering')||'{}');
  if(url.pathname.endsWith('/ad/get/'))return Response.json({code:0,data:{list:read(filtering.ad_ids??[])}});
  if(url.pathname.endsWith('/smart_plus/ad/get/'))return Response.json({code:0,data:{list:(filtering.smart_plus_ad_ids??[]).map((id:string)=>({advertiser_id:'123',smart_plus_ad_id:id,operation_status:'DISABLE'}))}});
  return Response.json({code:0,data:{list:[{advertiser_id:'123',campaign_id:'200',adgroup_id:'300',operation_status:'DISABLE'}]}});
 }));});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});

it('refuses 21 creatives in one ad creation, before any call and before Launcher approval',async()=>{
 const r=await run('tiktok_create_ads',{configuration:{adgroup_id:'300',creatives:creatives(21)},confirm:true});
 expect(r).toMatchObject({isError:true,applied:false,outcome:'rejected'});expect(r.error).toContain('at most 20 ads per call');expect(r.error).toContain('several tiktok_create_ads calls of at most 20');
 expect(requests).toHaveLength(0);
 expect(()=>validateNativeArguments('tiktok_create_ads',{advertiserId:'123',configuration:{adgroup_id:'300',creatives:creatives(21)}})).toThrow(/at most 20 ads per call/);
 expect(()=>validateNativeArguments('tiktok_create_ads',{advertiserId:'123',configuration:{adgroup_id:'300',creatives:creatives(20)}})).not.toThrow();
});
it('caps an upgraded Smart+ ad at 50 creatives and 5 ad texts, on creation and update',()=>{
 const list=(n:number)=>Array.from({length:n},()=>({creative_info:{ad_format:'SINGLE_VIDEO',video_info:{video_id:'video-file'}}}));
 const texts=(n:number)=>Array.from({length:n},(_,i)=>({ad_text:`Text ${i}`}));
 const create=(c:number,t:number)=>()=>validateNativeArguments('tiktok_create_smart_plus_ad',{advertiserId:'123',configuration:{ad_name:'Smart ad',adgroup_id:'300',creative_list:list(c),ad_text_list:texts(t)}});
 expect(create(50,5)).not.toThrow();expect(create(51,1)).toThrow(/at most 50 creatives/);expect(create(1,6)).toThrow(/at most 5 ad texts/);
 expect(()=>validateNativeArguments('tiktok_update_smart_plus_ad',{advertiserId:'123',configuration:{smart_plus_ad_id:'500',creative_list:list(51)}})).toThrow(/at most 50 creatives/);
 expect(()=>validateNativeArguments('tiktok_update_smart_plus_ad',{advertiserId:'123',configuration:{smart_plus_ad_id:'500',ad_text_list:texts(6)}})).toThrow(/at most 5 ad texts/);
 expect(()=>validateNativeArguments('tiktok_update_ads',{advertiserId:'123',configuration:{adgroup_id:'300',creatives:Array.from({length:25},(_,i)=>({ad_id:String(9000+i),ad_name:`Ad ${i}`}))}})).not.toThrow();
});
it('keeps the caps out of the published inputSchema',()=>{
 const field=(tool:string,key:string)=>(allTools().find(t=>t.name===tool)!.inputSchema as any).properties.configuration.properties[key];
 for(const [tool,key] of [['tiktok_create_ads','creatives'],['tiktok_create_smart_plus_ad','creative_list'],['tiktok_create_smart_plus_ad','ad_text_list'],['tiktok_update_smart_plus_ad','creative_list'],['tiktok_update_smart_plus_ad','ad_text_list']]){
  expect(field(tool,key).maxItems).toBe(100);expect(String(field(tool,key).description)).not.toMatch(/at most (20|50|5) /);
 }
 expect((allTools().find(t=>t.name==='tiktok_create_ads')!.inputSchema as any).properties.configuration.description).toMatch(/^Native TikTok settings\./);
});
it('confirms 11 created ads by reading every one back in one GET',async()=>{
 post=()=>Response.json({code:0,request_id:'fixture',data:{ad_ids:adIds(11)}});
 const r=await run('tiktok_create_ads',{configuration:{adgroup_id:'300',creatives:creatives(11)},confirm:true});
 expect(r).toMatchObject({applied:true,verification:{confirmed:true,checked:11,total:11}});expect(r.verification.missing).toBeUndefined();
 const reads=requests.filter(x=>x.url.pathname.endsWith('/ad/get/')&&!x.url.pathname.includes('smart_plus'));
 expect(reads).toHaveLength(1);expect(JSON.parse(reads[0].url.searchParams.get('filtering')!)).toEqual({ad_ids:adIds(11),primary_status:'STATUS_ALL'});
 expect(requests.filter(x=>x.method==='POST')).toHaveLength(1);
});
it('confirms an update of 25 ads only once all 25 are read back',async()=>{
 post=()=>Response.json({code:0,request_id:'fixture',data:{}});
 const r=await run('tiktok_update_ads',{configuration:{adgroup_id:'300',creatives:adIds(25).map(ad_id=>({ad_id,ad_name:`Renamed ${ad_id}`}))},confirm:true});
 expect(r).toMatchObject({applied:true,verification:{confirmed:true,checked:25,total:25}});
 expect(requests.filter(x=>x.method==='POST')).toHaveLength(1);
});
it('reads 150 IDs in chunks of 100, the ad/get filtering cap',async()=>{
 const rows=await tiktokWriteApi(config).entities('123','ad',adIds(150));
 expect(rows.every(Boolean)).toBe(true);
 expect(requests.map(x=>JSON.parse(x.url.searchParams.get('filtering')!).ad_ids.length)).toEqual([100,50]);
});
it('leaves the step unconfirmed when one of 11 created ads never reads back, retrying only that GET',async()=>{
 vi.useFakeTimers();
 post=()=>Response.json({code:0,request_id:'fixture',data:{ad_ids:adIds(11)}});read=ids=>ids.filter(id=>id!=='9010').map(ad_id=>({advertiser_id:'123',ad_id,operation_status:'DISABLE'}));
 const pending=run('tiktok_create_ads',{configuration:{adgroup_id:'300',creatives:creatives(11)},confirm:true});await vi.runAllTimersAsync();const r=await pending;
 expect(r).toMatchObject({applied:true,verification:{confirmed:false,checked:10,total:11,missing:['9010']}});
 const reads=requests.filter(x=>x.url.pathname.endsWith('/ad/get/'));
 expect(reads.map(x=>JSON.parse(x.url.searchParams.get('filtering')!).ad_ids.length)).toEqual([11,1,1,1]);
 expect(requests.filter(x=>x.method==='POST')).toHaveLength(1);
});
it('leaves the step unconfirmed when TikTok returns fewer ad IDs than creatives',async()=>{
 post=()=>Response.json({code:0,request_id:'fixture',data:{ad_ids:adIds(10)}});
 const r=await run('tiktok_create_ads',{configuration:{adgroup_id:'300',creatives:creatives(11)},confirm:true});
 expect(r).toMatchObject({applied:true,verification:{confirmed:false,checked:10,total:10}});expect(r.verification.message).toContain('10 ad IDs for 11 creatives');
});
it('turns TikTok 40100 into a five-minute wait the Launcher honours, nothing applied',async()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-30T16:50:00.000Z'));
 post=()=>Response.json({code:40100,message:'Too many requests',request_id:'rate-1'});
 const r=await run('tiktok_create_ads',{configuration:{adgroup_id:'300',creatives:creatives(2)},confirm:true});
 const retryAt='2026-10-30T16:55:00.000Z';
 expect(r).toMatchObject({isError:true,applied:false,outcome:'rate_limited',retryAt,code:40100,requestId:'rate-1',_meta:{providerNotApplied:'rate_limited',providerRetryAt:retryAt}});
 expect(requests.filter(x=>x.method==='POST')).toHaveLength(1);
 expect(()=>nativePayload(r.raw)).toThrow(`Saved progress will resume after ${retryAt}`);
 requests=[];vi.stubGlobal('fetch',vi.fn(async(input:any,init:any={})=>{requests.push({url:new URL(String(input)),method:init.method||'GET',body:null});return Response.json({code:40100,message:'Too many requests'});}));
 expect(await run('tiktok_create_campaign_advanced',{configuration:{campaign_name:'Campaign',objective_type:'TRAFFIC',budget:100,budget_mode:'BUDGET_MODE_DAY'},currency:'USD',confirm:true})).toMatchObject({outcome:'rate_limited',_meta:{providerNotApplied:'rate_limited'}});
 expect(requests.filter(x=>x.method==='POST')).toHaveLength(0);
});
it('turns TikTok 51021, another write holding the entity, into a short wait, nothing applied',async()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-18T16:26:04.000Z'));
 post=()=>Response.json({code:51021,message:'Too many concurrent requests of updating entities, please try again later.',request_id:'lock-1'});
 const r=await run('tiktok_create_ads',{configuration:{adgroup_id:'300',creatives:creatives(1)},confirm:true});
 const retryAt='2026-11-18T16:26:14.000Z';
 expect(r).toMatchObject({isError:true,applied:false,outcome:'rate_limited',retryAt,code:51021,_meta:{providerNotApplied:'rate_limited',providerRetryAt:retryAt}});
 expect(()=>nativePayload(r.raw)).toThrow(`Saved progress will resume after ${retryAt}`);
 post=()=>Response.json({code:51021,message:'Too many concurrent requests'},{status:503});
 const u=await run('tiktok_create_ads',{configuration:{adgroup_id:'300',creatives:creatives(1)},confirm:true});
 expect(u._meta).toBeUndefined();expect(u.outcome).toBe('unknown');
});
it('never makes a wait of an uncertain or different refusal',async()=>{
 const args={configuration:{adgroup_id:'300',creatives:creatives(2)},confirm:true};
 post=()=>Response.json({code:40100,message:'Too many requests'},{status:503});
 let r=await run('tiktok_create_ads',args);expect(r._meta).toBeUndefined();expect(r.outcome).toBe('unknown');expect(r.applied).toBeUndefined();expect(()=>nativePayload(r.raw)).not.toThrow(/resume after/);
 post=()=>{throw new Error('network');};
 r=await run('tiktok_create_ads',args);expect(r._meta).toBeUndefined();expect(r.outcome).toBe('unknown');
 post=()=>Response.json({code:40002,message:'Invalid parameter'});
 r=await run('tiktok_create_ads',args);expect(r._meta).toBeUndefined();expect(r).toMatchObject({applied:false,outcome:'rejected',retrySafe:false});
 post=()=>Response.json({code:0,data:{ad_ids:['9000','9001']}});read=()=>{throw new Error('unused');};
 vi.stubGlobal('fetch',vi.fn(async(input:any,init:any={})=>{const url=new URL(String(input)),method=init.method||'GET';requests.push({url,method,body:null});
  if(url.pathname.endsWith('/advertiser/info/'))return Response.json({code:0,data:{list:[{advertiser_id:'123',currency:'USD'}]}});
  if(method==='POST')return post();
  if(url.pathname.endsWith('/ad/get/'))return Response.json({code:40100,message:'Too many requests'});
  return Response.json({code:0,data:{list:[{advertiser_id:'123',adgroup_id:'300'}]}});}));
 r=await run('tiktok_create_ads',args);expect(r._meta).toBeUndefined();expect(r).toMatchObject({applied:true,verification:{confirmed:false}});
});
it('makes the older TikTok status and budget tools wait out 40100 too, so an activation step waits',async()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-31T08:00:00.000Z'));
 post=()=>Response.json({code:40100,message:'Too many requests',request_id:'rate-2'});
 const r=await run('tiktok_update_campaign_status',{campaignId:'200',status:'ENABLE',confirm:true});
 const retryAt='2026-10-31T08:05:00.000Z';
 expect(r).toMatchObject({isError:true,applied:false,outcome:'rate_limited',retryAt,_meta:{providerNotApplied:'rate_limited',providerRetryAt:retryAt}});
 expect(()=>nativePayload(r.raw)).toThrow(`Saved progress will resume after ${retryAt}`);
 post=()=>Response.json({code:40100,message:'Too many requests'},{status:503});
 const u=await run('tiktok_update_campaign_status',{campaignId:'200',status:'ENABLE',confirm:true});
 expect(u._meta).toBeUndefined();expect(u.outcome).toBe('unknown');
});
