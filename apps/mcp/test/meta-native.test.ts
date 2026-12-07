import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {collect,writeToolNames} from '../src/registry';
import {DEFERRED_META_WRITES,setReadbackWait} from '../src/meta-writes';
import {META_NATIVE_WRITES,detectAnomalies,metrics,window} from '../src/meta-native';

const config={accessToken:'private-token',apiVersion:'v26.0'};
const run=async(n:string,a:any)=>JSON.parse((await collect('meta_ads',config).find(t=>t.name===n)!.handler(a) as any).content[0].text);
type Call={method:string,path:string,params:URLSearchParams};
let calls:Call[];let routes:Record<string,any>;
const route=(method:string,path:string)=>routes[`${method} ${path}`]??routes[path];
beforeEach(()=>{
 calls=[];routes={};setReadbackWait(0);
 vi.stubGlobal('fetch',vi.fn(async(url:any,init:any={})=>{
  const u=new URL(String(url)),method=init.method??'GET',path=u.pathname.replace(/^\/v[\d.]+\//,'');
  const params=method==='POST'?new URLSearchParams(init.body):u.searchParams;
  calls.push({method,path,params});
  const r=route(method,path);
  const body=typeof r==='function'?r(params):r;
  if(body===undefined)return Response.json(method==='GET'?{data:[]}:{success:true});
  if(body&&body.error)return Response.json(body,{status:400});
  return Response.json(body);
 }));
});
afterEach(()=>vi.unstubAllGlobals());
const writes=()=>calls.filter(c=>c.method!=='GET');

describe('Meta native analysis, catalog and signals',()=>{
 it('publishes the reads and the writes, writes discoverable on demand',()=>{
  const names=collect('meta_ads',config).map(t=>t.name);
  for(const n of ['meta_get_opportunity_score','meta_get_auction_rankings','meta_get_performance_trend','meta_detect_anomalies','meta_get_advertiser_context','meta_get_catalogs','meta_get_catalog_diagnostics','meta_get_catalog_feeds','meta_get_catalog_event_sources','meta_get_dataset_details','meta_get_dataset_stats','meta_get_dataset_quality','meta_get_custom_conversions'])expect(names).toContain(n);
  expect(writeToolNames('meta_ads')).toEqual(expect.arrayContaining([...META_NATIVE_WRITES]));
  for(const n of META_NATIVE_WRITES)expect(DEFERRED_META_WRITES.has(n)).toBe(true);
 });

 it('reads the opportunity score with recommendations ranked by points',async()=>{
  routes['act_1']={id:'act_1',opportunity_score:72};
  routes['act_1/recommendations']={data:[{recommendations:[
   {recommendation_signature:'11',type:'MUSIC',object_ids:['5'],recommendation_content:{lift_estimate:'Up to 3%',body:'Add music',opportunity_score_lift:'4'}},
   {recommendation_signature:'12',type:'BUDGET_LIMITED',object_ids:['6'],recommendation_content:{opportunity_score_lift:'9'}},
  ]}]};
  const r=await run('meta_get_opportunity_score',{adAccountId:'1'});
  expect(r.opportunityScore).toBe(72);
  expect(r.recommendations.map((x:any)=>x.signature)).toEqual(['12','11']);
  expect(r.recommendations[0].raisesSpend).toBe(true);
  expect(r.recommendations[1]).toMatchObject({type:'MUSIC',liftEstimate:'Up to 3%',objectIds:['5']});
 });

 it('applies a recommendation only after a preview, and never one that raises spend',async()=>{
  routes['act_1/recommendations']={data:[{recommendations:[{recommendation_signature:'11',type:'MUSIC',object_ids:['5']},{recommendation_signature:'12',type:'BUDGET_LIMITED',object_ids:['6']}]}]};
  routes['act_1']={id:'act_1',currency:'EUR'};
  const preview=await run('meta_apply_recommendation',{adAccountId:'1',recommendationSignature:'11'});
  expect(preview.applied).toBe(false);expect(writes()).toHaveLength(0);
  const done=await run('meta_apply_recommendation',{adAccountId:'1',recommendationSignature:'11',objectSelection:'5',confirm:true});
  expect(done.applied).toBe(true);
  expect(writes()[0].path).toBe('act_1/recommendations');
  expect(JSON.parse(writes()[0].params.get('extra_data')!)).toEqual({object_selection:'5'});
  const refused=await run('meta_apply_recommendation',{adAccountId:'1',recommendationSignature:'12',confirm:true});
  expect(refused.error).toContain('raises spend');
  const gone=await run('meta_apply_recommendation',{adAccountId:'1',recommendationSignature:'99',confirm:true});
  expect(gone.error).toContain('no longer offered');
  expect(writes()).toHaveLength(1);
 });

 it('summarizes auction rankings and where spend sits below average',async()=>{
  routes['act_1/insights']={data:[
   {ad_id:'1',ad_name:'A',spend:'80',impressions:'9000',quality_ranking:'BELOW_AVERAGE_20',engagement_rate_ranking:'AVERAGE',conversion_rate_ranking:'ABOVE_AVERAGE'},
   {ad_id:'2',ad_name:'B',spend:'20',impressions:'300',quality_ranking:'UNKNOWN',engagement_rate_ranking:'UNKNOWN',conversion_rate_ranking:'UNKNOWN'},
  ]};
  const r=await run('meta_get_auction_rankings',{adAccountId:'1',since:'2026-11-01',until:'2026-11-07'});
  expect(r.summary.quality_ranking.spendShareBelowAverage).toBe(0.8);
  expect(r.weakestDiagnostic).toEqual({diagnostic:'quality_ranking',spendShareBelowAverage:0.8});
  expect(r.ads[0]).toMatchObject({adId:'1',belowAverage:['quality_ranking']});
  expect(calls[0].params.get('level')).toBe('ad');
 });

 it('recomputes trend ratios from sums and compares with the previous period',async()=>{
  routes['act_1/insights']=(p:URLSearchParams)=>p.get('time_increment')?{data:[
   {date_start:'2026-11-01',spend:'10',impressions:'1000',inline_link_clicks:'10',actions:[{action_type:'omni_purchase',value:'1'}],action_values:[{action_type:'omni_purchase',value:'50'}]},
   {date_start:'2026-11-02',spend:'30',impressions:'1000',inline_link_clicks:'30',actions:[{action_type:'omni_purchase',value:'1'}],action_values:[{action_type:'omni_purchase',value:'50'}]},
  ]}:{data:[{spend:'20',impressions:'2000',inline_link_clicks:'20',actions:[{action_type:'omni_purchase',value:'1'}],action_values:[{action_type:'omni_purchase',value:'20'}]}]};
  const r=await run('meta_get_performance_trend',{adAccountId:'1',since:'2026-11-01',until:'2026-11-02'});
  const e=r.entities[0];
  expect(e.current).toMatchObject({spend:40,cpc:1,cpm:20,ctr:2,costPerResult:20,roas:2.5});
  expect(e.previous).toMatchObject({costPerResult:20,roas:1});
  expect(e.change.roas).toBe(1.5);expect(e.better.roas).toBe(true);expect(e.better.cpm).toBe(false);
  expect(r.previousPeriod).toEqual({since:'2026-10-30',until:'2026-10-31'});
  expect(e.series).toHaveLength(2);
 });

 it('refuses an entity level trend without ids and periods over 90 days',async()=>{
  expect((await run('meta_get_performance_trend',{adAccountId:'1',level:'campaign'})).error).toContain('Pass ids');
  expect(()=>window({since:'2026-01-01',until:'2026-06-01'},28)).toThrow('90 days');
 });

 it('flags only moves far beyond the usual variation',()=>{
  const rows=Array.from({length:31},(_,i)=>({entityId:'c1',entityName:'C1',date:`2026-10-${String(i+1).padStart(2,'0')}`,...metrics({spend:i>=28?'100':String(50+(i%3)),impressions:'1000',inline_link_clicks:'20',actions:[],action_values:[]},'omni_purchase')}));
  const found=detectAnomalies(rows,{recentDays:3,minSpend:0,threshold:2,minChange:0.25});
  expect(found.map(f=>f.metric)).toEqual(expect.arrayContaining(['spend','cpm','cpc']));
  expect(found.find(f=>f.metric==='cpm')!.assessment).toBe('worse');
  expect(found.find(f=>f.metric==='spend')!.assessment).toBe('neutral');
  expect(detectAnomalies(rows,{recentDays:3,minSpend:500,threshold:2,minChange:0.25})).toEqual([]);
 });

 it('ranks catalogs ready for dynamic ads first',async()=>{
  routes['act_1']={id:'act_1',currency:'EUR',business:{id:'77'}};
  routes['77/owned_product_catalogs']={data:[{id:'10',name:'Empty',vertical:'commerce',product_count:0},{id:'11',name:'Shop',vertical:'commerce',product_count:500}]};
  routes['11/external_event_sources']={data:[{id:'900',name:'Pixel'}]};
  const r=await run('meta_get_catalogs',{adAccountId:'1'});
  expect(r.catalogs.map((c:any)=>c.id)).toEqual(['11','10']);
  expect(r.recommended).toBe('11');
  expect(r.catalogs[1].blockers).toEqual(expect.arrayContaining(['no product','no connected pixel or app']));
 });

 it('refuses to read a catalog of another Business',async()=>{
  routes['act_1']={id:'act_1',business:{id:'77'}};
  routes['55']={id:'55',business:{id:'88'}};
  const r=await run('meta_get_catalog_diagnostics',{adAccountId:'1',catalogId:'55'});
  expect(r.error).toContain('neither owned by nor shared');
  expect(calls.some(c=>c.path==='55/diagnostics')).toBe(false);
 });

 it('keeps catalog diagnostics compact and adds the feed upload issues Meta reports',async()=>{
  routes['act_1']={id:'act_1',business:{id:'77'}};
  routes['55']={id:'55',name:'Shop',product_count:500,business:{id:'77'}};
  routes['55/diagnostics']={data:[{type:'EVENT_SOURCE_ISSUES',severity:'OPPORTUNITY',title:'Match rate',number_of_affected_items:120,diagnostics:[
   {type:'UNMATCHED_EVENTS',description:'Content IDs aren&#039;t matching <b>any</b> catalog',event_source_id:'9',event_source_type:'pixel',event_name:'ViewContent',number_of_affected_items:120,instructions:['long'],
    sample_affected_items:Array.from({length:20},(_,i)=>({content_id:String(i),num_events:i}))}]}]};
  routes['55/event_stats']={data:[
   {date_start:'2026-11-24',date_stop:'2026-11-24',event:'Purchase',event_source:{id:'9',source_type:'PIXEL'},total_matched_content_ids:80,total_unmatched_content_ids:20},
   {date_start:'2026-11-25',date_stop:'2026-11-25',event:'Purchase',event_source:{id:'9',source_type:'PIXEL'},total_matched_content_ids:70,total_unmatched_content_ids:30}]};
  routes['55/product_feeds']={data:[{id:'30',name:'Main feed',latest_upload:{id:'40',error_count:0,warning_count:1}},{id:'31',name:'Clean',latest_upload:{id:'41',error_count:0,warning_count:0}}]};
  routes['40/errors']={data:[{summary:'Value too long',description:'custom_label_2 exceeds the maximum allowed length.',severity:'warning',total_count:114504,error_type:'property_value_string_exceeds_length_generic'}]};
  const r=await run('meta_get_catalog_diagnostics',{adAccountId:'1',catalogId:'55'});
  expect(r.diagnostics[0].issues[0]).toMatchObject({type:'UNMATCHED_EVENTS',description:"Content IDs aren't matching any catalog",event:'ViewContent',affectedItems:120});
  expect(r.diagnostics[0].issues[0].samples).toHaveLength(5);
  expect(r.diagnostics[0].issues[0].instructions).toBeUndefined();
  expect(r.eventStats).toMatchObject({period:{since:'2026-11-24',until:'2026-11-25'},daysRead:2,byEventAndSource:[{event:'Purchase',matchedContentIds:150,unmatchedContentIds:50,matchRate:0.75}]});
  expect(r.feedUploadIssues).toEqual([expect.objectContaining({feedId:'30',severity:'warning',summary:'Value too long',affectedItems:114504})]);
  expect(calls.some(c=>c.path==='41/errors')).toBe(false);
 });

 it('deletes feeds with DELETE after checking they belong to the catalog',async()=>{
  routes['act_1']={id:'act_1',currency:'EUR',business:{id:'77'}};
  routes['20']={id:'20',business:{id:'77'}};
  routes['20/product_feeds']={data:[{id:'30'}]};
  const foreign=await run('meta_delete_product_feed',{adAccountId:'1',catalogId:'20',feedId:'31',confirm:true});
  expect(foreign.error).toContain('does not belong');
  const done=await run('meta_delete_product_feed',{adAccountId:'1',catalogId:'20',feedId:'30',confirm:true});
  expect(done.applied).toBe(true);
  expect(writes().map(w=>`${w.method} ${w.path}`)).toEqual(['DELETE 30']);
 });

 it('creates a scheduled feed without accepting credentials',async()=>{
  routes['act_1']={id:'act_1',currency:'EUR',business:{id:'77'}};
  routes['20']={id:'20',business:{id:'77'}};
  routes['POST 20/product_feeds']={id:'40'};
  const withLogin=await run('meta_create_product_feed',{adAccountId:'1',catalogId:'20',name:'Main',schedule:{url:'https://shop.example/feed.csv',interval:'DAILY',hour:3,password:'x'},confirm:true});
  expect(withLogin.error).toBeTruthy();
  expect((await run('meta_create_product_feed',{adAccountId:'1',catalogId:'20',name:'Main',schedule:{url:'https://shop.example/feed.csv',interval:'DAILY'},confirm:true})).error).toContain('needs hour');
  const r=await run('meta_create_product_feed',{adAccountId:'1',catalogId:'20',name:'Main',schedule:{url:'https://shop.example/feed.csv',interval:'DAILY',hour:3,timezone:'Europe/Paris'},confirm:true});
  expect(r.applied).toBe(true);
  expect(JSON.parse(writes()[0].params.get('schedule')!)).toEqual({url:'https://shop.example/feed.csv',interval:'DAILY',hour:3,timezone:'Europe/Paris'});
 });

 it('deletes catalog items through the batch edge',async()=>{
  routes['act_1']={id:'act_1',currency:'EUR',business:{id:'77'}};
  routes['20']={id:'20',business:{id:'77'}};
  routes['POST 20/batch']={handles:['h1']};
  const r=await run('meta_delete_catalog_items',{adAccountId:'1',catalogId:'20',retailerIds:['a','a','b'],confirm:true});
  expect(r.processing).toBe('accepted');
  expect(JSON.parse(writes()[0].params.get('requests')!)).toEqual([{method:'DELETE',retailer_id:'a'},{method:'DELETE',retailer_id:'b'}]);
 });

 it('reads dataset quality with a shorter field set when the full one is refused',async()=>{
  routes['act_1/adspixels']={data:[{id:'900'}]};
  routes['dataset_quality']=(p:URLSearchParams)=>p.get('fields')!.includes('event_delay')?{error:{message:'Unknown field',code:100}}:{web:[{event_name:'Purchase',event_match_quality:{composite_score:7.1}}]};
  const r=await run('meta_get_dataset_quality',{adAccountId:'1',pixelId:'900'});
  expect(r.events[0]).toMatchObject({event_name:'Purchase'});
  expect(calls.filter(c=>c.path==='dataset_quality')).toHaveLength(2);
 });

 it('refuses a pixel that the account cannot reach',async()=>{
  routes['act_1']={id:'act_1',business:{id:'77'}};
  routes['901']={id:'901',owner_business:{id:'88'}};
  const r=await run('meta_get_dataset_stats',{adAccountId:'1',pixelId:'901'});
  expect(r.error).toContain('not connected');
  expect(calls.some(c=>c.path==='901/stats')).toBe(false);
 });

 it('connects an app to a catalog, checked from the preview',async()=>{
  routes['act_1']={id:'act_1',currency:'EUR',business:{id:'77'}};
  routes['20']={id:'20',business:{id:'77'}};
  routes['500']=(p:URLSearchParams)=>p.get('fields')!.includes('owner_business')?{error:{message:'(#100) Tried accessing nonexisting field (owner_business)',code:100}}:{id:'500',metadata:{type:'application'}};
  routes['77/owned_apps']={data:[{id:'500'}]};
  routes['20/external_event_sources']={data:[{id:'500',name:'App iOS'}]};
  const preview=await run('meta_connect_catalog_event_sources',{adAccountId:'1',catalogId:'20',eventSourceIds:['500']});
  expect(preview.applied).toBe(false);expect(preview.validation.ownershipChecked).toBe(true);expect(writes()).toHaveLength(0);
  expect(calls.some(c=>c.path==='500'&&c.params.get('fields')!.includes('owner_business'))).toBe(false);
  const done=await run('meta_connect_catalog_event_sources',{adAccountId:'1',catalogId:'20',eventSourceIds:['500'],confirm:true});
  expect(done.applied).toBe(true);
  expect(writes()[0].path).toBe('20/external_event_sources');
 });

 it('finds an app the account can advertise even when its node type is not readable',async()=>{
  routes['act_1']={id:'act_1',currency:'EUR',business:{id:'77'}};
  routes['20']={id:'20',business:{id:'77'}};
  routes['501']=(p:URLSearchParams)=>p.get('fields')!.includes('owner_business')?{error:{message:'(#100) Tried accessing nonexisting field (owner_business)',code:100}}:{id:'501'};
  routes['act_1/advertisable_applications']={data:[{id:'501'}]};
  const r=await run('meta_connect_catalog_event_sources',{adAccountId:'1',catalogId:'20',eventSourceIds:['501'],confirm:true});
  expect(r.applied).toBe(true);
 });

 it('refuses an unreachable app or pixel in the preview, with a clear message',async()=>{
  routes['act_1']={id:'act_1',currency:'EUR',business:{id:'77'}};
  routes['20']={id:'20',business:{id:'77'}};
  routes['502']={id:'502',metadata:{type:'application'}};
  routes['903']={id:'903',owner_business:{id:'88'}};
  const app=await run('meta_connect_catalog_event_sources',{adAccountId:'1',catalogId:'20',eventSourceIds:['502']});
  expect(app.error).toContain('App 502 is neither advertisable');
  const pixel=await run('meta_connect_catalog_event_sources',{adAccountId:'1',catalogId:'20',eventSourceIds:['903']});
  expect(pixel.error).toContain('Pixel 903 is not connected');
  routes['504']=(p:URLSearchParams)=>p.get('fields')!.includes('owner_business')?{error:{message:'(#100) Tried accessing nonexisting field (owner_business)',code:100}}:{id:'504'};
  const unknown=await run('meta_connect_catalog_event_sources',{adAccountId:'1',catalogId:'20',eventSourceIds:['504']});
  expect(unknown.error).toContain('neither a pixel nor an app');
  expect(unknown.error).not.toContain('#100');
  expect(writes()).toHaveLength(0);
 });

 it('still connects a pixel owned by the Business',async()=>{
  routes['act_1']={id:'act_1',currency:'EUR',business:{id:'77'}};
  routes['20']={id:'20',business:{id:'77'}};
  routes['904']=(p:URLSearchParams)=>p.get('metadata')?{id:'904',metadata:{type:'adspixel'}}:{id:'904',owner_business:{id:'77'}};
  const r=await run('meta_connect_catalog_event_sources',{adAccountId:'1',catalogId:'20',eventSourceIds:['904'],confirm:true});
  expect(r.applied).toBe(true);
 });

 it('creates a custom conversion on a connected pixel',async()=>{
  routes['act_1']={id:'act_1',currency:'EUR'};
  routes['act_1/adspixels']={data:[{id:'900'}]};
  routes['POST act_1/customconversions']={id:'60'};
  const r=await run('meta_create_custom_conversion',{adAccountId:'1',pixelId:'900',name:'Thanks page',customEventType:'PURCHASE',rule:{url:{i_contains:'/thanks'}},confirm:true});
  expect(r.applied).toBe(true);
  expect(writes()[0].params.get('event_source_id')).toBe('900');
 });
});
