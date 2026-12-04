import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { collect } from '../../src/registry';
import { metaCases, tiktokCases, START, END, type Row } from './configuration-cases';
let posts:{path:string;body:Row}[], gets:string[], parent:Row, existing:Row;
const tools={meta:collect('meta_ads',{accessToken:'matrix-fixture'}),tiktok:collect('tiktok_ads',{accessToken:'matrix-fixture',tiktokEnvironment:'sandbox',sandboxAdvertiserId:'456'})};
const run=async(family:'meta'|'tiktok',name:string,args:Row)=>JSON.parse((await tools[family].find(t=>t.name===name)!.handler(args) as any).content[0].text);
beforeEach(()=>{posts=[];gets=[];parent={};existing={};vi.stubGlobal('fetch',vi.fn(async(input,init:RequestInit={})=>{
 const url=new URL(String(input));
 if(init.method==='POST'){
  const body=url.hostname==='graph.facebook.com'?Object.fromEntries(new URLSearchParams(String(init.body))):JSON.parse(String(init.body));posts.push({path:url.pathname,body});
  return Response.json(url.hostname==='graph.facebook.com'?(body.execution_options?{success:true}:{id:'900',success:true}):{code:0,data:{campaign_id:'200',adgroup_id:'300',ad_ids:['500'],smart_plus_ad_id:'500'}});
 }
 gets.push(url.pathname);
 if(url.hostname==='graph.facebook.com'){
  const node=url.pathname.split('/').at(-1);return Response.json({id:node,account_id:'123',currency:'EUR',status:'PAUSED',campaign_id:'200',...(node==='200'?parent:existing)});
 }
 expect(url.hostname).toBe('sandbox-ads.tiktok.com');
 return Response.json({code:0,data:{list:[url.pathname.endsWith('advertiser/info/')?{advertiser_id:'456',currency:'EUR',timezone:'Europe/Paris'}:{advertiser_id:'456',campaign_id:'200',adgroup_id:'300',ad_id:'500',smart_plus_ad_id:'500',operation_status:'DISABLE',...(url.pathname.endsWith('campaign/get/')?parent:existing)}]}});
}));});
afterEach(()=>vi.unstubAllGlobals());
it.each(metaCases)('$id: preview, native validation contract and paused mutation preserve the approved settings',async c=>{
 parent={daily_budget:String((c.campaign.dailyBudget??0)*100),lifetime_budget:String((c.campaign.lifetimeBudget??0)*100)};
 for(const [name,args]of [['meta_create_campaign',c.campaign],['meta_create_adset',c.group]]as const){
  const before=posts.length+gets.length;
  const preview=await run('meta',name,args);expect(preview.error).toBeUndefined();expect(preview.applied).toBe(false);expect(posts.length+gets.length).toBe(before);
  const validated=await run('meta',name,{...args,validateOnly:true});expect(validated).toMatchObject({applied:false,validatedByMeta:true});expect(posts.at(-1)!.body.execution_options).toBe('["validate_only"]');
  const applied=await run('meta',name,{...args,confirm:true});expect(applied.error).toBeUndefined();expect(applied.applied).toBe(true);
  const body=posts.at(-1)!.body;expect(body.status).toBe('PAUSED');expect(body.execution_options).toBeUndefined();
  for(const key of ['dailyBudget','lifetimeBudget']){const native=key==='dailyBudget'?'daily_budget':'lifetime_budget';expect(body[native]).toBe(args[key]===undefined?undefined:String(args[key]*100));}
  if(name==='meta_create_adset'){
   expect(JSON.parse(body.targeting)).toEqual(args.configuration.targeting);
   for(const [key,value]of Object.entries(args.configuration).filter(([k])=>k!=='targeting'))expect(body[key]).toBe(String(value));
  }
 }
 expect(posts).toHaveLength(4);
});
it.each(tiktokCases)('$id: exact major-unit budgets, UTC schedules and complete targeting survive preview/apply',async c=>{
 parent=c.campaign.configuration;existing=c.group.configuration;
 for(const [name,args]of [[c.smart?'tiktok_create_smart_plus_campaign':'tiktok_create_campaign_advanced',c.campaign],[c.smart?'tiktok_create_smart_plus_adgroup':'tiktok_create_adgroup',c.group]]as const){
  const before=posts.length+gets.length;const preview=await run('tiktok',name,args);expect(preview.error).toBeUndefined();expect(preview.applied).toBe(false);expect(posts.length+gets.length).toBe(before);
  const applied=await run('tiktok',name,{...args,confirm:true});expect(applied.error).toBeUndefined();expect(applied.applied).toBe(true);
  const body=posts.at(-1)!.body;expect(body.advertiser_id).toBe('456');expect(body.operation_status).toBe('DISABLE');
  const expected=structuredClone(args.configuration);
  for(const key of ['schedule_start_time','schedule_end_time'])if(expected[key])expected[key]=new Date(expected[key]).toISOString().slice(0,19).replace('T',' ');
  expect(body).toEqual({...expected,advertiser_id:'456',operation_status:'DISABLE'});
 }
 expect(posts).toHaveLength(2);
});
const metaGroup=metaCases.find(c=>c.id==='meta/adset-daily/bounded/broad-fr')!.group;
const tikGroup=tiktokCases.find(c=>c.id==='tiktok/classic/abo-daily/bounded/broad-fr')!.group;
it.each([
 ['Meta both budgets','meta','meta_create_adset',{...metaGroup,lifetimeBudget:100}],
 ['Meta lifetime without end','meta','meta_create_adset',{...metaGroup,dailyBudget:undefined,lifetimeBudget:100,configuration:{...metaGroup.configuration,end_time:undefined}}],
 ['Meta no currency','meta','meta_create_adset',{...metaGroup,currency:undefined}],
 ['Meta below minor unit','meta','meta_create_adset',{...metaGroup,dailyBudget:0.001}],
 ['Meta impossible date','meta','meta_create_adset',{...metaGroup,configuration:{...metaGroup.configuration,start_time:'2027-02-30T00:00:00Z'}}],
 ['Meta reversed date','meta','meta_create_adset',{...metaGroup,configuration:{...metaGroup.configuration,start_time:END,end_time:START}}],
 ['Meta empty countries','meta','meta_create_adset',{...metaGroup,configuration:{...metaGroup.configuration,targeting:{geo_locations:{countries:[]}}}}],
 ['Meta geography mode without geography','meta','meta_create_adset',{...metaGroup,configuration:{...metaGroup.configuration,targeting:{geo_locations:{location_types:['home']}}}}],
 ['Meta invalid country','meta','meta_create_adset',{...metaGroup,configuration:{...metaGroup.configuration,targeting:{geo_locations:{countries:['France']}}}}],
 ['Meta locale code instead of ID','meta','meta_create_adset',{...metaGroup,configuration:{...metaGroup.configuration,targeting:{geo_locations:{countries:['FR']},locales:['fr']}}}],
 ['Meta same audience included/excluded','meta','meta_create_adset',{...metaGroup,configuration:{...metaGroup.configuration,targeting:{geo_locations:{countries:['FR']},custom_audiences:[{id:'701'}],excluded_custom_audiences:[{id:'701'}]}}}],
 ['Meta budget per ad','meta','meta_create_ad',{adAccountId:'123',adSetId:'300',creativeId:'400',name:'Ad',dailyBudget:10}],
 ['Meta sharing and CBO','meta','meta_create_campaign',{...metaCases[0].campaign,currency:'EUR',dailyBudget:100,adsetBudgetSharing:true}],
 ['TikTok zero budget','tiktok','tiktok_create_adgroup',{...tikGroup,configuration:{...tikGroup.configuration,budget:0}}],
 ['TikTok lifetime open','tiktok','tiktok_create_adgroup',{...tikGroup,configuration:{...tikGroup.configuration,budget_mode:'BUDGET_MODE_TOTAL',schedule_end_time:undefined,schedule_type:'SCHEDULE_FROM_NOW'}}],
 ['TikTok unknown schedule','tiktok','tiktok_create_adgroup',{...tikGroup,configuration:{...tikGroup.configuration,schedule_type:'TOMORROW'}}],
 ['TikTok no start','tiktok','tiktok_create_adgroup',{...tikGroup,configuration:{...tikGroup.configuration,schedule_start_time:undefined}}],
 ['TikTok no end','tiktok','tiktok_create_adgroup',{...tikGroup,configuration:{...tikGroup.configuration,schedule_end_time:undefined}}],
 ['TikTok no timezone','tiktok','tiktok_create_adgroup',{...tikGroup,configuration:{...tikGroup.configuration,schedule_start_time:'2027-03-28T03:30:00'}}],
 ['TikTok empty dayparting','tiktok','tiktok_create_adgroup',{...tikGroup,configuration:{...tikGroup.configuration,dayparting:''}}],
 ['TikTok no selected slots','tiktok','tiktok_create_adgroup',{...tikGroup,configuration:{...tikGroup.configuration,dayparting:'0'.repeat(336)}}],
 ['TikTok overlapping audiences','tiktok','tiktok_create_adgroup',{...tikGroup,configuration:{...tikGroup.configuration,audience_ids:['701'],excluded_audience_ids:['701']}}],
 ['TikTok bad geo IDs','tiktok','tiktok_create_adgroup',{...tikGroup,configuration:{...tikGroup.configuration,location_ids:['FR']}}],
 ['TikTok budget per ad','tiktok','tiktok_create_ads',{advertiserId:'456',currency:'EUR',configuration:{adgroup_id:'300',budget:100,creatives:[{ad_name:'Ad',ad_format:'SINGLE_VIDEO',video_id:'fixture'}]}}],
]as const)('%s fails before any API call',async(_label,family,name,args)=>{
 const result=await run(family,name,{...args,confirm:true});expect(result.error).toBeTruthy();expect(posts).toHaveLength(0);expect(gets).toHaveLength(0);
});
it.each(['meta_update_adset_schedule','meta_update_adset_configuration'])('%s checks a one-sided edit against the stored opposite date',async name=>{
 existing={start_time:START,end_time:END};
 const args=name==='meta_update_adset_schedule'?{endTime:'2027-03-01T00:00:00Z'}:{configuration:{end_time:'2027-03-01T00:00:00Z'}};
 expect((await run('meta',name,{adAccountId:'123',adSetId:'300',...args,confirm:true})).error).toContain('after');expect(posts).toHaveLength(0);
});
it.each(['meta_update_adset_budget','meta_update_adset_configuration'])('%s rejects a child budget under CBO',async name=>{
 parent={daily_budget:'10000'};
 expect((await run('meta',name,{adAccountId:'123',adSetId:'300',currency:'EUR',dailyBudget:50,...(name.endsWith('configuration')?{configuration:{}}:{}),confirm:true})).error).toContain('campaign owns');expect(posts).toHaveLength(0);
});
it.each(['meta_update_adset_budget','meta_update_adset_configuration'])('%s requires the saved lifetime schedule',async name=>{
 expect((await run('meta',name,{adAccountId:'123',adSetId:'300',currency:'EUR',lifetimeBudget:500,...(name.endsWith('configuration')?{configuration:{}}:{}),confirm:true})).error).toContain('end_time');expect(posts).toHaveLength(0);
});
it('Meta partial bid edit cannot leave an old bid cap under automatic bidding',async()=>{
 existing={bid_strategy:'LOWEST_COST_WITH_BID_CAP',bid_amount:'500'};
 expect((await run('meta','meta_update_adset_configuration',{adAccountId:'123',adSetId:'300',configuration:{bid_strategy:'LOWEST_COST_WITHOUT_CAP'},confirm:true})).error).toContain('bid cap');expect(posts).toHaveLength(0);
});
it.each([false,true])('TikTok Smart=%s checks partial budget/schedule/audience edits against stored state',async smart=>{
 const name=smart?'tiktok_update_smart_plus_adgroup':'tiktok_update_adgroup_configuration';
 for(const [current,patch,message]of [
  [{schedule_start_time:'2027-03-28 01:30:00'},{schedule_end_time:'2027-03-01T00:00:00Z'},'end time'],
  [{budget_mode:'BUDGET_MODE_TOTAL',schedule_end_time:'2027-04-04 01:30:00'},{schedule_type:'SCHEDULE_FROM_NOW'},'lifetime'],
  [{bid_type:'BID_TYPE_NO_BID'},{bid_price:2},'bid price'],
  [smart?{targeting_spec:{audience_ids:['701']}}:{audience_ids:['701']},smart?{targeting_spec:{excluded_audience_ids:['701']}}:{excluded_audience_ids:['701']},'audience'],
 ]as [Row,Row,string][]){existing=current;const r=await run('tiktok',name,{advertiserId:'456',currency:'EUR',configuration:{adgroup_id:'300',...patch},confirm:true});expect(r.error).toContain(message);expect(posts).toHaveLength(0);}
 parent={budget_optimize_on:true};existing={};
 expect((await run('tiktok',name,{advertiserId:'456',currency:'EUR',configuration:{adgroup_id:'300',budget:50},confirm:true})).error).toContain('Campaign budget');expect(posts).toHaveLength(0);
});
it('Meta targeting replacement does not merge stale audiences or placements',async()=>{
 existing={targeting:{geo_locations:{countries:['US']},custom_audiences:[{id:'701'}],publisher_platforms:['facebook']}};
 const targeting={geo_locations:{countries:['FR']},locales:[6]};
 expect((await run('meta','meta_update_adset_configuration',{adAccountId:'123',adSetId:'300',configuration:{targeting},confirm:true})).applied).toBe(true);
 expect(JSON.parse(posts[0].body.targeting)).toEqual(targeting);expect(posts[0].body.status).toBeUndefined();
});
it.each(['OUTCOME_TRAFFIC','OUTCOME_SALES','OUTCOME_LEADS','OUTCOME_AWARENESS','OUTCOME_ENGAGEMENT','OUTCOME_APP_PROMOTION'])('Meta %s supports both campaign budget modes without activation',async objective=>{
 for(const money of [{dailyBudget:100},{lifetimeBudget:800}]){const r=await run('meta','meta_create_campaign',{adAccountId:'123',name:'Objective fixture',objective,currency:'EUR',...money,startTime:START,endTime:END,confirm:true});expect(r.applied).toBe(true);expect(posts.at(-1)!.body).toMatchObject({objective,status:'PAUSED',start_time:START,stop_time:END});}
});
it.each([
 ['LOWEST_COST_WITHOUT_CAP',{},undefined],['LOWEST_COST_WITH_BID_CAP',{},2.5],['COST_CAP',{},3],['LOWEST_COST_WITH_MIN_ROAS',{roas_average_floor:15000},undefined],
]as const)('Meta %s keeps the explicit bid configuration and currency units',async(bid_strategy,bid_constraints,bidAmount)=>{
 const r=await run('meta','meta_create_adset',{...metaGroup,bidAmount,configuration:{...metaGroup.configuration,bid_strategy,bid_constraints},confirm:true});expect(r.applied).toBe(true);expect(posts[0].body.bid_amount).toBe(bidAmount===undefined?undefined:String(bidAmount*100));expect(JSON.parse(posts[0].body.bid_constraints)).toEqual(bid_constraints);
});
it.each([['EUR',12.34,1234],['JPY',1234,1234],['GBP',12.345,1235]]as const)('Meta %s money is converted only once in the preview',async(currency,dailyBudget,expected)=>{
 const r=await run('meta','meta_create_campaign',{adAccountId:'123',name:'Currency fixture',objective:'OUTCOME_TRAFFIC',currency,dailyBudget});expect(r.payload.daily_budget).toBe(expected);expect(posts).toHaveLength(0);expect(gets).toHaveLength(0);
});
it.each([['CLICK','CPC'],['CONVERT','OCPM'],['REACH','CPM'],['ENGAGED_VIEW','CPV'],['VALUE','OCPM'],['LEAD_GENERATION','OCPM'],['TRAFFIC_LANDING_PAGE_VIEW','OCPM']]as const)('TikTok %s billing/optimization survives with explicit prerequisites',async(optimization_goal,billing_event)=>{
 const r=await run('tiktok','tiktok_create_adgroup',{...tikGroup,configuration:{...tikGroup.configuration,optimization_goal,billing_event,pixel_id:'901',optimization_event:'ON_WEB_PURCHASE'},confirm:true});expect(r.applied).toBe(true);expect(posts[0].body).toMatchObject({optimization_goal,billing_event,pixel_id:'901',optimization_event:'ON_WEB_PURCHASE',operation_status:'DISABLE'});
});
it.each([
 ['image',{object_story_spec:{page_id:'99',link_data:{image_hash:'img',link:'https://example.com',message:'Fixture'}}}],
 ['video',{object_story_spec:{page_id:'99',video_data:{video_id:'902',image_hash:'cover',message:'Fixture',call_to_action:{type:'LEARN_MORE',value:{link:'https://example.com'}}}}}],
 ['carousel',{object_story_spec:{page_id:'99',link_data:{link:'https://example.com',message:'Fixture',child_attachments:[{image_hash:'a',link:'https://example.com/a'},{image_hash:'b',link:'https://example.com/b'}]}}}],
 ['existing-post',{object_story_id:'99_903'}],
 ['flexible',{object_story_spec:{page_id:'99'},asset_feed_spec:{images:[{hash:'a'},{hash:'b'}],bodies:[{text:'A'},{text:'B'}],titles:[{text:'Fixture'}],link_urls:[{website_url:'https://example.com'}],ad_formats:['SINGLE_IMAGE']}}],
 ['collection-cover',{product_set_id:'904',object_story_spec:{page_id:'99',link_data:{image_hash:'cover',link:'https://example.com',message:'Fixture'}}}],
]as const)('Meta %s creative is previewed, validated and carried into a paused ad without resource substitution',async(_format,spec)=>{
 const args={adAccountId:'123',name:'Creative fixture',spec};
 const preview=await run('meta','meta_create_adcreative',args);expect(preview.payload).toEqual({name:args.name,...spec});expect(posts).toHaveLength(0);
 expect((await run('meta','meta_create_adcreative',{...args,validateOnly:true})).validatedByMeta).toBe(true);
 expect((await run('meta','meta_create_adcreative',{...args,confirm:true})).result.id).toBe('900');
 expect((await run('meta','meta_create_ad',{adAccountId:'123',adSetId:'300',creativeId:'900',name:'Ad fixture',confirm:true})).applied).toBe(true);
 expect(posts.at(-1)!.body.status).toBe('PAUSED');expect(JSON.parse(posts.at(-1)!.body.creative)).toEqual({creative_id:'900'});
});
it.each([false,true])('TikTok Smart=%s cannot apply an undocumented budget-mode update',async smart=>{
 const r=await run('tiktok',smart?'tiktok_update_smart_plus_adgroup':'tiktok_update_adgroup_configuration',{advertiserId:'456',configuration:{adgroup_id:'300',budget_mode:'BUDGET_MODE_TOTAL'},confirm:true});expect(r.error).toContain('budget_mode');expect(posts).toHaveLength(0);expect(gets).toHaveLength(0);
});
it('Meta validate-only and confirmation cannot be combined',async()=>{expect((await run('meta','meta_create_campaign',{...metaCases[0].campaign,confirm:true,validateOnly:true})).error).toContain('cannot both');expect(posts).toHaveLength(0);expect(gets).toHaveLength(0);});
