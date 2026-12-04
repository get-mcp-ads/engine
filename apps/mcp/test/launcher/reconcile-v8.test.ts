import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { reconcileStep,receiptDifferences } from '../../src/launcher/reconcile';
import { memoryStore,metaPlan,tiktokPlan } from './fixtures';
import { launchView,type ExecuteTool } from '../../src/launcher/engine';
import { resolveArguments } from '../../src/launcher/policy';
import { collect } from '../../src/registry';
import { planSchema } from '../../src/launcher/schema';
import { adsHash } from '@get-mcp-ads/db/openai-ads';
const out=(v:unknown)=>({content:[{type:'text',text:JSON.stringify(v)}]});
it('reconciles an acknowledged ChatGPT ad only after its scoped receipt and parent inventory agree',async()=>{
 const accountId='adacct_qa',requestId=crypto.randomUUID(),mutationId=crypto.randomUUID(),body={ad_group_id:'adgrp_123',name:'Paused chat card',status:'paused',creative:{type:'chat_card',title:'Title',body:'Copy',file_id:'file_123',target_url:'https://example.com/'}};
 const plan=planSchema.parse({title:'ChatGPT Ads',brief:'Paused receipt',targets:[{id:'openai',platform:'openai_ads',accountId,currency:'EUR',formats:['image'],steps:[{id:'ad',label:'Ad',tool:'openai_ads_create_ad',arguments:{requestId,body}}]}]});
 const receipt={applied:true,action:'openai_ads_create_ad',requestId,mutationId,result:{id:'ad_123'},verification:{confirmed:false}};
 const s=await unknown(plan,'openai/ad',receipt);let indexed=false;
 const actual={...body,id:'ad_123'},fingerprint=await adsHash({accountId,tool:'openai_ads_create_ad',requestId,args:{body}});
 const call=vi.fn<ExecuteTool>(async(name)=>name==='openai_ads_get_mutation'?out({state:'APPLIED',accountId,tool:'openai_ads_create_ad',requestId,fingerprint,result:receipt}):name==='openai_ads_get_ad'?out(actual):out({data:indexed?[actual]:[],has_more:false}));
 const first=await reconcileStep(s.launch,'openai','ad',s.store,call);expect(first.steps['openai/ad']).toMatchObject({status:'unknown',result:{verification:{confirmed:false,parentMembershipConfirmed:false}}});
 indexed=true;
 const final=await reconcileStep(first,'openai','ad',s.store,call);expect(final.steps['openai/ad']).toMatchObject({status:'succeeded',result:{verification:{confirmed:true,parentMembershipConfirmed:true}}});
 expect(call.mock.calls.every(([name,args])=>name.startsWith('openai_ads_get_')&&args.confirm===undefined)).toBe(true);
});
it('rejects a ChatGPT Ads receipt with another request binding before native entity reads',async()=>{
 const requestId=crypto.randomUUID(),mutationId=crypto.randomUUID(),plan=planSchema.parse({title:'ChatGPT Ads',brief:'Paused receipt',targets:[{id:'openai',platform:'openai_ads',accountId:'adacct_qa',currency:'EUR',formats:['image'],steps:[{id:'ad',label:'Ad',tool:'openai_ads_create_ad',arguments:{requestId,body:{ad_group_id:'adgrp_123',name:'Paused chat card',status:'paused',creative:{type:'chat_card',title:'Title',body:'Copy',file_id:'file_123',target_url:'https://example.com/'}}}}]}]});
 const s=await unknown(plan,'openai/ad',{applied:true,action:'openai_ads_create_ad',requestId,mutationId,result:{id:'ad_123'}}),call=vi.fn<ExecuteTool>(async()=>out({state:'APPLIED',accountId:'adacct_other'}));
 await expect(reconcileStep(s.launch,'openai','ad',s.store,call)).rejects.toThrow(/durable ChatGPT Ads/);
 expect(call.mock.calls.map(c=>c[0])).toEqual(['openai_ads_get_mutation']);
});
it('reconciles an acknowledged Instant Experience or lead form by its ID on the Page, never by name, and keeps the canvas link',async()=>{
 const page='9900000000000101';
 const plan=planSchema.parse({title:'IE',brief:'Paused Page objects',targets:[{id:'meta',platform:'meta_ads',accountId:'123',currency:'EUR',formats:['collection'],steps:[
  {id:'ie',label:'IE',tool:'meta_create_instant_experience',arguments:{pageId:page,name:'ISO IE',bodyElementIds:['11'],publish:true}},
  {id:'form',label:'Form',tool:'meta_create_lead_form',arguments:{pageId:page,name:'ISO form',questions:[{type:'EMAIL'}],privacyPolicy:{url:'https://example.com/privacy'}}}]}]});
 const acked=(id:string)=>({applied:true,result:{id},verification:{confirmed:false,message:'Mutation returned success, but readback failed.'}});
 let s=await unknown(plan,'meta/ie',acked('900'));
 const call=vi.fn<ExecuteTool>(async(name,a)=>name==='meta_get_instant_experiences'?out({experience:{id:a.canvasId,name:'ISO IE',is_published:true,canvas_link:'https://fb.com/canvas_doc/900',owner:{id:page}}}):out({form:{id:a.formId,name:'Other form',page:{id:page}}}));
 const done=await reconcileStep(s.launch,'meta','ie',s.store,call);
 expect(done.steps['meta/ie']).toMatchObject({status:'succeeded',result:{verification:{confirmed:true,canvas_link:'https://fb.com/canvas_doc/900'}}});
 expect(call.mock.calls[0]).toEqual(['meta_get_instant_experiences',{adAccountId:'123',pageId:page,canvasId:'900'}]);
 s=await unknown(plan,'meta/form',acked('901'));
 const form=await reconcileStep(s.launch,'meta','form',s.store,call);
 expect(form.steps['meta/form'].status).toBe('unknown');expect((form.steps['meta/form'].result as any).reconciliation.differences[0].fields).toEqual(['/name']);
 s=await unknown(plan,'meta/ie',{applied:true,result:{}});
 await expect(reconcileStep(s.launch,'meta','ie',s.store,call)).rejects.toThrow(/No IDs were inferred from names/);
 expect(call.mock.calls.every(([,a])=>a.confirm===undefined)).toBe(true);
});
async function unknown(plan=metaPlan(),key='meta/campaign',result:any={applied:true,result:{id:'200'},verification:{confirmed:false}}){const setup=await memoryStore(plan);const l=await setup.store.approve(setup.launch);await setup.store.claim(l,key,'attempt');await setup.store.finish(l,key,'attempt',{status:'unknown',result,error:'Readback unavailable'});return {...setup,launch:await setup.store.read(l.id)};}
it('reconciles the acknowledged ID with exact account-scoped paused readback without another POST',async()=>{
  const s=await unknown(),calls=vi.fn<ExecuteTool>(async(name,args)=>name==='meta_create_campaign'?out({applied:false,payload:{name:'Autumn',objective:'OUTCOME_TRAFFIC',daily_budget:2000,status:'PAUSED'}}):out({entity:{id:'200',account_id:'123',name:'Autumn',objective:'OUTCOME_TRAFFIC',daily_budget:'2000',status:'PAUSED'}}));
  const result=await reconcileStep(s.launch,'meta','campaign',s.store,calls);
  expect(result.steps['meta/campaign']).toMatchObject({status:'succeeded',result:{result:{id:'200'},verification:{confirmed:true}}});
  expect(calls.mock.calls.map(v=>v[0])).toEqual(['meta_create_campaign','meta_inspect_launcher_entity']);expect(calls.mock.calls.every(v=>v[1].confirm!==true)).toBe(true);
  expect(result.steps['meta/ad'].status).toBe('pending');
});
it('keeps a lost receipt unknown and refuses user-supplied or inferred replacement IDs',async()=>{
  const s=await unknown(metaPlan(),'meta/campaign',undefined),calls=vi.fn<ExecuteTool>();
  s.launch.steps['meta/campaign'].result=undefined;
  await expect(reconcileStep(s.launch,'meta','campaign',s.store,calls)).rejects.toThrow('no acknowledged');expect(calls).not.toHaveBeenCalled();
});
it('normalizes the Meta creative relationship while still checking its exact acknowledged ID',async()=>{
  const plan=metaPlan();plan.targets[0].steps.find(s=>s.id==='ad')!.arguments={adSetId:'300',creativeId:'400',name:'Autumn image'};
  const s=await unknown(plan,'meta/ad'),call:ExecuteTool=async name=>name==='meta_create_ad'?out({payload:{adset_id:'300',creative:{creative_id:'400'},name:'Autumn image',status:'PAUSED'}}):out({entity:{id:'200',account_id:'123',adset_id:'300',creative:{id:'400'},name:'Autumn image',status:'PAUSED'}});
  expect((await reconcileStep(s.launch,'meta','ad',s.store,call)).steps['meta/ad'].status).toBe('succeeded');
});
it('does not release an unknown outcome when budget, targeting or delivery differs',async()=>{
  const s=await unknown(),call:ExecuteTool=async name=>name==='meta_create_campaign'?out({payload:{daily_budget:2000,status:'PAUSED'}}):out({entity:{id:'200',account_id:'123',daily_budget:'5000',status:'ACTIVE'}});
  const after=await reconcileStep(s.launch,'meta','campaign',s.store,call);
  expect(after.steps['meta/campaign'].status).toBe('unknown');expect((after.steps['meta/campaign'].result as any).reconciliation.differences).toEqual([{id:'200',fields:['/daily_budget','/status']}]);
});
it('refuses foreign entities and stale receipts instead of overwriting another checkpoint',async()=>{
  const s=await unknown(),wrong:ExecuteTool=async name=>name==='meta_create_campaign'?out({payload:{name:'Autumn'}}):out({entity:{id:'200',account_id:'456',name:'Autumn',status:'PAUSED'}});
  await expect(reconcileStep(s.launch,'meta','campaign',s.store,wrong)).rejects.toThrow('selected account');
  const original=s.store.reconcile!;s.store.reconcile=async(...args)=>{s.records.get(s.launch.id)!.steps['meta/campaign'].error='Concurrent reconciliation';return original(...args);};
  const correct:ExecuteTool=async name=>name==='meta_create_campaign'?out({payload:{name:'Autumn'}}):out({entity:{id:'200',account_id:'123',name:'Autumn',status:'PAUSED'}});
  await expect(reconcileStep(s.launch,'meta','campaign',s.store,correct)).rejects.toThrow('Receipt changed');
});
it('reconciles a TikTok batch in bounded reads, preserving acknowledged ad IDs and parents',async()=>{
  const p=tiktokPlan(),ad=p.targets[0].steps.find(s=>s.id==='ad')!;ad.arguments={configuration:{adgroup_id:'300',creatives:Array.from({length:5},(_,i)=>({ad_name:'Ad '+i,ad_format:'SINGLE_IMAGE',image_ids:['img'],ad_text:'Hello'}))}};
  const ids=['901','902','903','904','905'],s=await unknown(p,'tiktok/ad',{applied:true,result:{ad_ids:ids},verification:{confirmed:false}});
  const call=vi.fn<ExecuteTool>(async(name,args)=>name==='tiktok_create_ads'?out({payload:{advertiser_id:'456',...(ad.arguments.configuration as object)}}):out({entity:{ad_id:args.entityId,adgroup_id:'300',ad_name:'Ad '+ids.indexOf(args.entityId as string),ad_format:'SINGLE_IMAGE',image_ids:['img'],ad_text:'Hello',operation_status:'DISABLE'}}));
  const first=await reconcileStep(s.launch,'tiktok','ad',s.store,call);expect(first.steps['tiktok/ad'].status).toBe('unknown');expect(call.mock.calls.filter(v=>v[0]==='tiktok_get_write_context')).toHaveLength(4);
  const final=await reconcileStep(first,'tiktok','ad',s.store,call);expect(final.steps['tiktok/ad'].status).toBe('succeeded');expect((final.steps['tiktok/ad'].result as any).result.ad_ids).toEqual(ids);expect(call.mock.calls.filter(v=>v[1].confirm===true)).toHaveLength(0);
});
it('reconciles an acknowledged TikTok custom identity once identity/get lists it, without another POST',async()=>{
  const p=tiktokPlan();p.targets[0].steps.splice(1,0,{id:'identity',label:'Create identity',tool:'tiktok_create_custom_identity',phase:'build',arguments:{displayName:'Get MCP Ads'}});
  const s=await unknown(p,'tiktok/identity',{applied:true,result:{identity_id:'7990000000000000201'},verification:{identity:null,confirmed:false}});
  let listed=false;
  const own={identity_id:'7990000000000000201',identity_type:'CUSTOMIZED_USER',display_name:'Get MCP Ads'},other={identity_id:'7990000000000000202',identity_type:'CUSTOMIZED_USER',display_name:'Other'};
  const call=vi.fn<ExecuteTool>(async()=>out({data:{code:0,data:{identity_list:listed?[own,other]:[other],page_info:{page:1,total_page:1}}},endpoint:'identity/get'}));
  const first=await reconcileStep(s.launch,'tiktok','identity',s.store,call);
  expect(first.steps['tiktok/identity']).toMatchObject({status:'unknown',result:{result:{identity_id:'7990000000000000201'},reconciliation:{verifiedIds:[]}}});
  listed=true;
  const final=await reconcileStep(first,'tiktok','identity',s.store,call);
  expect(final.steps['tiktok/identity']).toMatchObject({status:'succeeded',result:{result:{identity_id:'7990000000000000201'},verification:{confirmed:true}}});
  expect(call.mock.calls.every(([name,args])=>name==='tiktok_get_read_endpoint'&&args.endpoint==='identity/get'&&(args.parameters as any).identity_type==='CUSTOMIZED_USER'&&(args.parameters as any).advertiser_id==='456')).toBe(true);
  const renamed=await unknown(p,'tiktok/identity',{applied:true,result:{identity_id:'7990000000000000201'},verification:{confirmed:false}});
  const mismatch=await reconcileStep(renamed.launch,'tiktok','identity',renamed.store,vi.fn<ExecuteTool>(async()=>out({data:{data:{identity_list:[{...own,display_name:'Renamed'}]}}})));
  expect(mismatch.steps['tiktok/identity'].status).toBe('unknown');
});
it('allows provider-added metadata but never ignores missing requested nested fields or card order',()=>{
  expect(receiptDifferences({targeting:{countries:['FR']}},{targeting:{countries:['FR'],age_min:18},id:'1'})).toEqual([]);
  expect(receiptDifferences({cards:['a','b']},{cards:['b','a']})).toEqual(['/cards/0','/cards/1']);
  expect(receiptDifferences({budget:20},{budget:''})).toEqual(['/budget']);
});
describe('a Snapchat create interrupted after its POST (launch fb5624ed, 30/10/2026)',()=>{
 const account='f9cd9107-0000-4000-8000-000000000001',squad='b5cc522c-e14c-484b-be52-9b8244b1aa1a',campaign='4e31108f-0f6a-4c43-9b1e-1b3f0f6e2a10',creative='48d5fe1d-098b-4c62-a35b-cc91564b06bd';
 const startedAt='2026-10-30T16:55:21.595Z',name='ISO_SNAP_DEMO_ad_collection_video';
 const ad=(id:string,created_at:string,over:Record<string,unknown>={})=>({id,updated_at:created_at,created_at,name,ad_squad_id:squad,creative_id:creative,status:'PAUSED',type:'COLLECTION',render_type:'STATIC',review_status:'PENDING',delivery_status:['INVALID_PENDING_REVIEW_STATUS','INVALID_NOT_ACTIVE'],...over});
 const created=ad('e4cc5c20-139d-45fb-83b7-e1bfc75de19b','2026-10-30T16:55:24.675Z');
 const decoys=[
  ad('eb1c698c-ca61-4241-9ce3-4987ee3f70e6','2026-10-30T16:55:30.000Z',{ad_squad_id:'a4e9389b-4424-48a0-b020-44eb1cdc38a7'}),
  ad('0a1b2c3d-0000-4000-8000-000000000001','2026-10-30T16:50:00.000Z'),
  ad('0a1b2c3d-0000-4000-8000-000000000002','2026-10-30T17:10:00.000Z'),
  ad('614ef205-129d-4969-b706-cf3a79cb2026','2026-10-30T16:55:15.209Z',{name:'ISO_SNAP_DEMO_ad_collection_image',creative_id:'99ab49f8-b8a0-44de-8789-ca3111191f2a'}),
  ad('0a1b2c3d-0000-4000-8000-000000000003','2026-10-30T16:56:00.000Z',{type:'SNAP_AD'}),
 ];
 const plan=()=>planSchema.parse({title:'Snap Northpeak',brief:'Paused collection ads',targets:[{id:'snap',platform:'snapchat_ads',accountId:account,currency:'EUR',formats:['collection'],steps:[
  {id:'cr',label:'Collection creative',tool:'snapchat_create_creative',arguments:{spec:{name:'ISO_SNAP_DEMO_cr_collection_video',type:'COLLECTION'}}},
  {id:'ad',label:'Collection ad',tool:'snapchat_create_ad',arguments:{parentId:squad,spec:{name,type:'COLLECTION',creative_id:{$ref:'cr#/creatives/0/creative/id',sample:creative}}}},
  {id:'enable',label:'Activate ad',tool:'snapchat_update_status',phase:'activate',arguments:{kind:'ad',entityId:{$ref:'ad#/ads/0/ad/id',sample:creative},status:'ACTIVE'}},
 ]}]});
 const tools=collect('snapchat_ads',{accessToken:'TEST'}),call=vi.fn<ExecuteTool>(async(tool,args)=>tools.find(t=>t.name===tool)!.handler(args) as any);
 let pages:Record<string,unknown>[][]=[],requests:{method:string;url:URL}[]=[];
 beforeEach(()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-30T16:59:44Z'));call.mockClear();requests=[];
  vi.stubGlobal('fetch',vi.fn(async(raw:string,init:any)=>{
   const url=new URL(raw),parts=url.pathname.split('/');requests.push({method:init?.method??'GET',url});
   if(url.pathname===`/v1/adaccounts/${account}/ads`){
    const index=Number(url.searchParams.get('cursor')?.slice(1)??0);
    return Response.json({request_status:'SUCCESS',paging:index+1<pages.length?{next_link:`https://adsapi.snapchat.com/v1/adaccounts/${account}/ads?cursor=p${index+1}&limit=1000`}:{},ads:pages[index].map(a=>({sub_request_status:'SUCCESS',ad:a}))});
   }
   const objects:Record<string,any>={[squad]:{id:squad,campaign_id:campaign,name:'sq_col'},[campaign]:{id:campaign,ad_account_id:account},...Object.fromEntries(pages.flat().map(a=>[a.id,a]))};
   const kind=parts[2],entity=objects[parts[3]];
   return entity?Response.json({[kind]:[{[kind.slice(0,-1)]:entity}]}):Response.json({request_status:'ERROR'},{status:404});
  }));
 });
 afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
 async function interruptedLaunch(){
  const setup=await memoryStore(plan()),approved=await setup.store.approve(setup.launch),saved=setup.records.get(approved.id)!;
  saved.steps['snap/cr']={status:'succeeded',attempt:'c1',result:{creatives:[{sub_request_status:'SUCCESS',creative:{id:creative}}],applied:true}};
  saved.steps['snap/ad']={status:'running',startedAt,attempt:'9ace2d22-365c-4ee9-9623-e42daf938d73'};
  return {...setup,launch:await setup.store.read(approved.id)};
 }
 const onlyReads=()=>{expect(requests.every(r=>r.method==='GET')).toBe(true);expect(call.mock.calls.every(([,a])=>a.confirm!==true)).toBe(true);};
 it('settles the step with the one object its attempt created, read back, and later steps bind its ID',async()=>{
  pages=[decoys,[created]];
  const s=await interruptedLaunch();
  const final=await reconcileStep(s.launch,'snap','ad',s.store,call);
  expect(final.steps['snap/ad']).toMatchObject({status:'succeeded',result:{ads:[{ad:{id:created.id}}],verification:{confirmed:true,mode:'snapchat_identity',entityId:created.id},reconciliation:{found:[created.id],anchor:{name,ad_squad_id:squad,type:'COLLECTION',createdFrom:startedAt,createdUntil:'2026-10-30T16:58:21.595Z'}}}});
  expect(call.mock.calls.map(([tool,a])=>tool+(a.cursor?':'+a.cursor:''))).toEqual(['snapchat_create_ad','snapchat_get_ads','snapchat_get_ads:p1','snapchat_get_entity']);
  onlyReads();
  expect(resolveArguments(s.launch.plan.targets[0].steps[2],s.launch.plan.targets[0],s.launch.plan,{cr:final.steps['snap/cr'].result,ad:final.steps['snap/ad'].result})).toMatchObject({entityId:created.id});
  expect(launchView(final).targets[0].steps[1].status).toBe('succeeded');
 });
 it('keeps the step unknown and says why when no object matches, then settles it once Snap lists it',async()=>{
  pages=[decoys];
  const s=await interruptedLaunch();
  const after=await reconcileStep(s.launch,'snap','ad',s.store,call);
  expect(after.steps['snap/ad']).toMatchObject({status:'unknown',startedAt,result:{reconciliation:{mode:'snapchat_identity',found:[]}}});
  expect(after.steps['snap/ad'].error).toBe(`No Snapchat ad named "${name}" of type COLLECTION under ad squad ${squad} was created between ${startedAt} and 2026-10-30T16:58:21.595Z. The write may not have happened, or Snap does not list it yet: reconcile again later, or inspect the account. No POST or replacement was made.`);
  expect(call.mock.calls.some(([tool])=>tool==='snapchat_get_entity')).toBe(false);
  pages=[[...decoys,created]];
  expect((await reconcileStep(after,'snap','ad',s.store,call)).steps['snap/ad']).toMatchObject({status:'succeeded',result:{ads:[{ad:{id:created.id}}]}});
  onlyReads();
 });
 it('keeps the step unknown with both IDs when two objects match, attaching neither',async()=>{
  const twin=ad('5b8875d6-a087-4ec1-914e-12449920fd53','2026-10-30T16:55:40.000Z');
  pages=[[...decoys,created,twin]];
  const s=await interruptedLaunch();
  const after=await reconcileStep(s.launch,'snap','ad',s.store,call);
  expect(after.steps['snap/ad']).toMatchObject({status:'unknown',result:{reconciliation:{found:[created.id,twin.id]}}});
  expect(after.steps['snap/ad'].error).toContain(`2 Snapchat ads named "${name}" under ad squad ${squad} were created during this attempt (${created.id}, ${twin.id}). None is attached automatically`);
  expect(call.mock.calls.some(([tool])=>tool==='snapchat_get_entity')).toBe(false);
  onlyReads();
 });
 it('waits for the attempt to be declared interrupted before reading anything',async()=>{
  pages=[[created]];
  vi.setSystemTime(new Date('2026-10-30T16:56:21Z'));
  const s=await interruptedLaunch();
  await expect(reconcileStep(s.launch,'snap','ad',s.store,call)).rejects.toThrow('no acknowledged creation receipt');
  expect(call).not.toHaveBeenCalled();
 });
});
it('finds a ChatGPT Ads object whose reply was lost by its request ID, with reads only',async()=>{
 const accountId='adacct_qa',requestId=crypto.randomUUID(),body={campaign_id:'cmpn_1',name:'Paused group',status:'paused',bidding_config:{billing_event_type:'click',strategy:'maximize_conversions'}};
 const plan=planSchema.parse({title:'ChatGPT Ads',brief:'Interrupted create',targets:[{id:'openai',platform:'openai_ads',accountId,currency:'EUR',formats:['product_feed'],steps:[{id:'group',label:'Group',tool:'openai_ads_create_ad_group',arguments:{requestId,body}}]}]});
 const s=await unknown(plan,'openai/group',null);
 const native={id:'adgrp_9',status:'paused',name:'Paused group',user_external_id:requestId,bidding_config:{billing_event_type:'click',strategy:'maximize_conversions',max_bid_micros:null,custom_audience_bid_multipliers:[]}};
 let rows:any[]=[{id:'adgrp_other',user_external_id:crypto.randomUUID()}];
 const call=vi.fn<ExecuteTool>(async(name,args)=>name==='openai_ads_get_ad_groups'?out({data:rows,has_more:false}):name==='openai_ads_get_ad_group'&&args.adGroupId==='adgrp_9'?out(native):out({}));
 await expect(reconcileStep(s.launch,'openai','group',s.store,call)).rejects.toThrow(/No ChatGPT Ads object carries this request ID/);
 rows=[...rows,native];
 const final=await reconcileStep(s.launch,'openai','group',s.store,call);
 expect(final.steps['openai/group']).toMatchObject({status:'succeeded',result:{result:{id:'adgrp_9'},verification:{confirmed:true,mode:'native_request_identity'}}});
 expect(call.mock.calls.every(([name,args])=>name.startsWith('openai_ads_get_')&&args.confirm===undefined)).toBe(true);
 expect(call.mock.calls.find(([name])=>name==='openai_ads_get_ad_groups')![1]).toMatchObject({adAccountId:accountId,campaignId:'cmpn_1'});
 const running=await memoryStore(plan),approved=await running.store.approve(running.launch);
 running.records.get(approved.id)!.steps['openai/group']={status:'running',attempt:'a1',startedAt:new Date(Date.now()-181_000).toISOString()};
 expect((await reconcileStep(await running.store.read(approved.id),'openai','group',running.store,call)).steps['openai/group']).toMatchObject({status:'succeeded',result:{result:{id:'adgrp_9'}}});
});
it('reconciles a Meta asset-feed creative that Meta reordered, re-hosted and renamed, never a different medium',async()=>{
  const feed={images:[{hash:'a',adlabels:[{name:'feed'}]},{hash:'b',adlabels:[{name:'story'}]}],videos:[{video_id:'1',adlabels:[{name:'feed'}]}],link_urls:[{website_url:'https://example.com'}],ad_formats:['SINGLE_IMAGE']};
  const plan=metaPlan();plan.targets[0].steps.find(s=>s.id==='creative')!.arguments={name:'Feed',spec:{object_story_spec:{page_id:'99'},asset_feed_spec:feed}};
  const read=(images:unknown)=>({id:'200',account_id:'123',name:'Feed 2026-10-30-df1d01eb199821545f2ace66eab1cf0d',object_story_spec:{page_id:'99'},asset_feed_spec:{...feed,images,videos:[{video_id:'77',adlabels:[{id:'5',name:'feed'}]}],link_urls:[{website_url:'https://example.com/'}]}});
  const reordered=[feed.images[1],feed.images[0]];
  for(const [images,status] of [[reordered,'succeeded'],[[feed.images[1],{hash:'z',adlabels:[{name:'feed'}]}],'unknown']] as const){
    const s=await unknown(plan,'meta/creative'),call:ExecuteTool=async name=>name==='meta_create_adcreative'?out({payload:{name:'Feed',object_story_spec:{page_id:'99'},asset_feed_spec:feed}}):out({entity:read(images)});
    const after=await reconcileStep(s.launch,'meta','creative',s.store,call);
    expect(after.steps['meta/creative'].status).toBe(status);
    if(status==='unknown'){
      const fields:string[]=(after.steps['meta/creative'].result as any).reconciliation.differences[0].fields;
      expect(fields).toContain('/asset_feed_spec/images/1/hash');expect(fields.every(f=>f.startsWith('/asset_feed_spec/images/'))).toBe(true);
    }
  }
});
it('reconciles a Meta campaign spend cap, leaving budget schedules to their own edge',async()=>{
  const s=await unknown();const seen:string[][]=[];
  const call:ExecuteTool=async(name,args)=>{
    if(name==='meta_create_campaign')return out({payload:{name:'Autumn',objective:'OUTCOME_TRAFFIC',daily_budget:500,spend_cap:10000,budget_schedule_specs:[{time_start:'2026-11-16T00:00:00+01:00',time_end:'2026-11-17T00:00:00+01:00',budget_value_type:'ABSOLUTE',budget_value:200}],status:'PAUSED'}});
    seen.push(args.fields as string[]);
    return out({entity:{id:'200',account_id:'123',name:'Autumn',objective:'OUTCOME_TRAFFIC',daily_budget:'500',spend_cap:'10000',status:'PAUSED'}});
  };
  const after=await reconcileStep(s.launch,'meta','campaign',s.store,call);
  expect(after.steps['meta/campaign'].status).toBe('succeeded');
  expect(seen[0]).toContain('spend_cap');expect(seen[0]).not.toContain('budget_schedule_specs');
});
