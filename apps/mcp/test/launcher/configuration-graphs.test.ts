import { afterEach, expect, it, vi } from 'vitest';
import { collect } from '../../src/registry';
import { executeLaunch, launchView } from '../../src/launcher/engine';
import { planSchema } from '../../src/launcher/schema';
import { validatePlan } from '../../src/launcher/policy';
import { launcherWorkspace } from '../../src/launcher/workspace';
import { memoryStore, ref } from './fixtures';
import { START, END, type Row } from './configuration-cases';
const formats=['image','video','carousel','existing_post','flexible','collection']as const;
afterEach(()=>vi.unstubAllGlobals());
it.each(formats.flatMap(format=>[false,true].map(cbo=>({format,cbo}))))('approved Meta + TikTok $format / CBO=$cbo graphs bind the actual returned IDs and duplicate without activation',async({format,cbo})=>{
 const metaSpec:Row=format==='existing_post'?{object_story_id:'99_88'}:{object_story_spec:{page_id:'99',...(format==='video'?{video_data:{video_id:'901',image_hash:'cover',message:'Fixture'}}:{link_data:{image_hash:'cover',link:'https://example.com',message:'Fixture',...(format==='carousel'?{child_attachments:[{image_hash:'a',link:'https://example.com/a'},{image_hash:'b',link:'https://example.com/b'}]}:{})}})},...(format==='collection'?{product_set_id:'902'}:{}),...(format==='flexible'?{asset_feed_spec:{images:[{hash:'a'},{hash:'b'}],bodies:[{text:'A'},{text:'B'}],link_urls:[{website_url:'https://example.com'}],ad_formats:['SINGLE_IMAGE']}}:{})};
 const smart=format==='flexible';
 const tikCreative:Row={ad_name:'Fixture',ad_format:format==='image'?'SINGLE_IMAGE':format==='carousel'?'CAROUSEL_ADS':'SINGLE_VIDEO',identity_type:format==='image'?'CUSTOMIZED_USER':'TT_USER',identity_id:'903',dark_post_status:'ON',landing_page_url:'https://example.com',...(format==='image'?{image_ids:['image']} :format==='carousel'?{image_ids:['a','b'],music_id:'904'}:format==='existing_post'?{tiktok_item_id:'905'}:{video_id:'video',image_ids:['cover']}),...(format==='collection'?{catalog_id:'906',product_set_id:'907'}:{})};
 const plan=planSchema.parse({title:'Multi-platform configurations',brief:'Synthetic contract test, campaign/adset budgets and supplied media, no live resources.',targets:[
  {id:'meta',platform:'meta_ads',accountId:'123',currency:'EUR',formats:[format],steps:[
   {id:'campaign',label:'Meta campaign',tool:'meta_create_campaign',arguments:{name:'Fixture',objective:'OUTCOME_TRAFFIC',...(cbo?{dailyBudget:100,currency:'EUR'}:{})}},
   {id:'group',label:'Meta ad set',tool:'meta_create_adset',arguments:{campaignId:ref('campaign'),name:'Fixture',...(!cbo?{lifetimeBudget:700,currency:'EUR'}:{}),configuration:{optimization_goal:'LINK_CLICKS',billing_event:'IMPRESSIONS',start_time:START,end_time:END,targeting:{geo_locations:{countries:['FR','BE']},age_min:25,locales:[6,9],custom_audiences:[{id:'908'}],excluded_custom_audiences:[{id:'909'}]}}}},
   {id:'creative',label:'Meta creative',tool:'meta_create_adcreative',arguments:{name:'Fixture',spec:metaSpec}},
   {id:'ad',label:'Meta ad',tool:'meta_create_ad',arguments:{name:'Fixture',adSetId:ref('group'),creativeId:ref('creative')}},
  ]},
  {id:'tiktok',platform:'tiktok_ads',accountId:'456',currency:'EUR',formats:[format],steps:[
   {id:'campaign',label:'TikTok campaign',tool:smart?'tiktok_create_smart_plus_campaign':'tiktok_create_campaign_advanced',arguments:{currency:'EUR',configuration:{campaign_name:'Fixture',objective_type:smart?'WEB_CONVERSIONS':'TRAFFIC',budget_optimize_on:cbo,budget_mode:cbo?'BUDGET_MODE_TOTAL':'BUDGET_MODE_INFINITE',...(cbo?{budget:800}:{}),...(smart?{sales_destination:'WEBSITE',request_id:'1770000000000001'}:{})}}},
   {id:'group',label:'TikTok group',tool:smart?'tiktok_create_smart_plus_adgroup':'tiktok_create_adgroup',arguments:{currency:'EUR',configuration:{campaign_id:ref('campaign','/result/campaign_id'),adgroup_name:'Fixture',promotion_type:'WEBSITE',optimization_goal:'CLICK',billing_event:'CPC',schedule_type:'SCHEDULE_START_END',schedule_start_time:START,schedule_end_time:END,...(!cbo?{budget:400,budget_mode:'BUDGET_MODE_TOTAL'}:{}),...(smart?{request_id:'1770000000000002',targeting_spec:{location_ids:['3017382'],languages:['fr','en']}}:{location_ids:['3017382'],languages:['fr','en'],pacing:'PACING_MODE_SMOOTH'})}}},
   {id:'ad',label:'TikTok ad',tool:smart?'tiktok_create_smart_plus_ad':'tiktok_create_ads',arguments:{configuration:smart?{adgroup_id:ref('group','/result/adgroup_id'),ad_name:'Fixture',creative_list:[{creative_info:{ad_format:'SINGLE_VIDEO',video_info:{video_id:'video'},image_info:[{web_uri:'cover'}],identity_type:'TT_USER',identity_id:'903'}}],ad_text_list:[{ad_text:'A'},{ad_text:'B'}],ad_configuration:{call_to_action_id:'910',creative_auto_add_toggle:false}}:{adgroup_id:ref('group','/result/adgroup_id'),creatives:[tikCreative]}}},
  ]},
 ]});
 validatePlan(plan);const objects=new Map<string,Row>(),writes:{platform:string;path:string;body:Row;id:string}[]=[];let seq=1000;
 vi.stubGlobal('fetch',vi.fn(async(input,init:RequestInit={})=>{
  const url=new URL(String(input)),meta=url.hostname==='graph.facebook.com',parts=url.pathname.split('/'),node=parts.at(-1)!;
  expect([ 'graph.facebook.com','sandbox-ads.tiktok.com']).toContain(url.hostname);
  if(init.method==='POST'){
   const raw=meta?Object.fromEntries(new URLSearchParams(String(init.body))):JSON.parse(String(init.body));
   const body=meta?Object.fromEntries(Object.entries(raw).map(([k,v])=>{try{return [k,JSON.parse(v as string)];}catch{return[k,v];}})):raw;
   const id=String(seq++),level=meta?({campaigns:'campaign',adsets:'adgroup',adcreatives:'creative',ads:'ad'}as Row)[node]:parts.at(-3)!;
   if(level!=='creative')expect(meta?body.status:body.creatives?.[0].operation_status??body.operation_status).toBe(meta?'PAUSED':'DISABLE');
   const entity={...body,id,account_id:'123',advertiser_id:'456',operation_status:'DISABLE',[`${level}_id`]:id,smart_plus_ad_id:id};objects.set(id,entity);writes.push({platform:meta?'meta':'tiktok',path:url.pathname,body,id});
   return Response.json(meta?{id}:{code:0,data:level==='ad'?smart?{smart_plus_ad_id:id}:{ad_ids:[id]}:{[`${level}_id`]:id}});
  }
  if(meta)return Response.json(node==='act_123'?{id:node,currency:'EUR'}:objects.get(node));
  if(url.pathname.endsWith('advertiser/info/'))return Response.json({code:0,data:{list:[{advertiser_id:'456',currency:'EUR'}]}});
  const filtering=JSON.parse(url.searchParams.get('filtering')!);const id=(Object.values(filtering).find(Array.isArray)as string[])[0];return Response.json({code:0,data:{list:[objects.get(id)]}});
 }));
 const {store,launch}=await memoryStore(plan),meta=collect('meta_ads',{accessToken:'fixture'}),tik=collect('tiktok_ads',{accessToken:'fixture',tiktokEnvironment:'sandbox',sandboxAdvertiserId:'456'});
 const env={LAUNCHER_TEST_ACCOUNTS:JSON.stringify({meta_ads:['123'],tiktok_ads:['456']})};
 const call=async(name:string,args:Row)=>[...meta,...tik].find(t=>t.name===name)!.handler(args)as any;
 const accessible=async()=>{};
 await expect(executeLaunch(launch,store,call,env,accessible)).rejects.toThrow('approve');expect(writes).toHaveLength(0);
 let current=await store.approve(launch);
 for(let i=0;i<12;i++){current=(await executeLaunch(current,store,call,env,accessible)).launch;if(!launchView(current).needsContinuation)break;}
 expect(launchView(current).status,JSON.stringify(current.steps)).toBe('created_paused');expect(writes).toHaveLength(7);
 const m=writes.filter(w=>w.platform==='meta'),t=writes.filter(w=>w.platform==='tiktok');
 expect(String(m[1].body.campaign_id)).toBe(m[0].id);expect(String(m[3].body.adset_id)).toBe(m[1].id);expect(String(m[3].body.creative.creative_id)).toBe(m[2].id);
 expect(t[1].body.campaign_id).toBe(t[0].id);expect(t[2].body.adgroup_id).toBe(t[1].id);
 await executeLaunch(current,store,call,env,accessible);expect(writes).toHaveLength(7);
 const copied:any=await launcherWorkspace('duplicate_campaign_launch',{id:current.id,requestId:crypto.randomUUID(),title:'Copy'}, {store,env,call,accessible,account:{orgId:'fixture',clerkUserId:'fixture',plan:'enterprise',dev:true,orgCreatedAt:'2026-01-01'}});
 expect(copied.approvedAt).toBeNull();expect(copied.activate).toBe(false);expect(copied.status).toBe('draft');expect(copied.targets.every((target:any)=>target.steps.every((s:any)=>s.status==='pending'))).toBe(true);expect(writes).toHaveLength(7);
});
