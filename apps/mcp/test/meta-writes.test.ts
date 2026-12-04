import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {collect,writeToolNames,allTools} from '../src/registry';
import {adsetRecreation,alignAssetFeed} from '../src/meta-writes';
const config={accessToken:'private-token',apiVersion:'v26.0'};
const tools=()=>collect('meta_ads',config);
const data=(r:any)=>JSON.parse(r.content[0].text);
const run=async(n:string,a:any)=>data(await tools().find(t=>t.name===n)!.handler(a));
const common={adAccountId:'123'};
const adset={...common,campaignId:'200',name:'Test set',currency:'EUR',dailyBudget:10,configuration:{optimization_goal:'LINK_CLICKS',billing_event:'IMPRESSIONS',targeting:{geo_locations:{countries:['FR']},age_min:18},bid_strategy:'LOWEST_COST_WITHOUT_CAP'}};
let requests:{url:URL,method:string,body:URLSearchParams,headers:Headers}[];
let overrides:Record<string,any>;
beforeEach(()=>{
 requests=[];overrides={};
 vi.stubGlobal('fetch',vi.fn(async(url:any,init:any={})=>{
  const u=new URL(String(url)),method=init.method||'GET';requests.push({url:u,method,body:new URLSearchParams(init.body),headers:new Headers(init.headers)});
  const node=u.pathname.split('/').pop()!;
  const override=overrides[`${method}:${node}`],value=(typeof override==='function'?override(new Headers(init.headers)):override)??(method==='POST'?(new URLSearchParams(init.body).has('execution_options')?{success:true}:{id:'900',copied_adset_id:'900',success:true}):{id:node,account_id:'123',currency:'EUR',business:{id:'55'},product_catalog:{id:'600'},campaign_id:'200',status:'PAUSED',daily_budget:'0',lifetime_budget:'0'});
  return new Response(JSON.stringify(value),{status:value.error?400:200,headers:{'content-type':'application/json'}});
 }));
});
afterEach(()=>vi.unstubAllGlobals());
const cases:[string,any][]=[
 ['meta_create_adset',adset],
 ['meta_update_adset_configuration',{...common,adSetId:'300',configuration:{targeting:{geo_locations:{countries:['FR']},age_min:25}}}],
 ['meta_duplicate_adset',{...common,adSetId:'300',campaignId:'200'}],
 ['meta_create_adcreative',{...common,name:'Creative',spec:{object_story_spec:{page_id:'44',link_data:{image_hash:'hash',link:'https://example.com'}}}}],
 ['meta_create_ad',{...common,name:'Ad',adSetId:'300',creativeId:'400'}],
 ['meta_update_ad_creative',{...common,adId:'500',creativeId:'400'}],
 ['meta_upload_ad_image',{...common,bytesBase64:'aGVsbG8='}],
 ['meta_upload_ad_video',{...common,title:'Video',fileUrl:'https://example.com/test.mp4'}],
 ['meta_create_custom_audience',{...common,name:'Audience',subtype:'CUSTOM',customerFileSource:'USER_PROVIDED_ONLY'}],
 ['meta_update_custom_audience',{...common,audienceId:'700',name:'New audience'}],
 ['meta_create_product_set',{...common,catalogId:'600',name:'Products',filter:{retailer_id:{is_any:['test']}}}],
 ['meta_update_product_set',{...common,catalogId:'600',productSetId:'800',name:'Products'}],
 ['meta_batch_catalog_items',{...common,catalogId:'600',requests:[{method:'UPDATE',retailer_id:'test',data:{name:'Synthetic product'}}]}],
 ['meta_copy_campaign',{...common,campaignId:'200'}],
 ['meta_copy_ad',{...common,adId:'500',adSetId:'300'}],
];
describe('Meta extended writes',()=>{
 it.each(cases)('%s previews without any Graph call',async(n,a)=>{const r=await run(n,a);expect(r.applied).toBe(false);expect(r.validation.meta).toBe(false);expect(requests).toHaveLength(0);});
 it.each(cases)('%s makes exactly one mutation after scope checks',async(n,a)=>{const r=await run(n,{...a,confirm:true});expect(r.applied).toBe(true);const posts=requests.filter(r=>r.method==='POST');expect(posts).toHaveLength(1);expect(requests[0].method).toBe('GET');expect(posts[0].headers.get('authorization')).toBe('Bearer private-token');expect(posts[0].body.has('access_token')).toBe(false);expect(JSON.stringify(r)).not.toContain('private-token');});
 it('publishes writes as writes and support reads as reads',()=>{for(const [n]of cases)expect(writeToolNames('meta_ads')).toContain(n);for(const n of ['meta_get_adset_configuration','meta_get_catalog_batch_status'])expect(allTools().find(t=>t.name===n)?.write).toBe(false);});
 it('converts currencies correctly and never creates active ads',async()=>{const r=await run('meta_create_adset',{...adset,currency:'JPY',dailyBudget:2000,confirm:false});expect(r.payload.daily_budget).toBe(2000);expect(r.payload.status).toBe('PAUSED');const a=await run('meta_create_ad',{...cases[4][1],status:'ACTIVE',confirm:true});expect(a.error).toBeTruthy();expect(requests).toHaveLength(0);});
 it('uses real Meta validation without claiming creation',async()=>{const r=await run('meta_create_adset',{...adset,validateOnly:true});expect(r).toMatchObject({applied:false,validatedByMeta:true});expect(JSON.parse(requests.find(r=>r.method==='POST')!.body.get('execution_options')!)).toEqual(['validate_only']);});
 it.each([
  {dailyBudget:10,lifetimeBudget:100}, {currency:undefined},
  {configuration:{...adset.configuration,optimization_goal:undefined}},
  {configuration:{...adset.configuration,targeting:{geo_locations:{countries:['FR']},age_min:50,age_max:20}}},
  {configuration:{...adset.configuration,end_time:'2027-01-01T00:00:00Z',start_time:'2027-02-01T00:00:00Z'}},
  {configuration:{...adset.configuration,bid_strategy:'COST_CAP'}},
  {configuration:{...adset.configuration,bid_strategy:'LOWEST_COST_WITHOUT_CAP'},bidAmount:2},
  {configuration:{...adset.configuration,targeting:{geo_locations:{countries:['FR']},exclusions:{interests:[{id:'1'}]}}}},
  {configuration:{...adset.configuration,targeting:{}}},
  {configuration:{...adset.configuration,campaign_spec:{}}},
 ])('rejects invalid ad set combinations before any Graph call',async patch=>{const r=await run('meta_create_adset',{...adset,...patch,confirm:true});expect(r.error).toBeTruthy();expect(requests).toHaveLength(0);});
 it('rejects a currency mismatch before mutation',async()=>{const r=await run('meta_create_adset',{...adset,currency:'JPY',confirm:true});expect(r.error).toContain('EUR');expect(requests.every(r=>r.method==='GET')).toBe(true);});
 it('requires an ad set budget when its parent has none',async()=>{const r=await run('meta_create_adset',{...adset,dailyBudget:undefined,confirm:true});expect(r.error).toContain('no campaign budget');expect(requests.every(r=>r.method==='GET')).toBe(true);});
 it('rejects ABO/CBO confusion',async()=>{overrides['GET:200']={account_id:'123',daily_budget:'1000'};const r=await run('meta_create_adset',{...adset,confirm:true});expect(r.error).toContain('campaign owns its budget');});
 it.each(['meta_create_ad','meta_update_ad_creative','meta_duplicate_adset','meta_copy_ad'])('rejects foreign target objects for %s',async n=>{overrides['GET:300']={account_id:'999'};overrides['GET:500']={account_id:'999'};const a=cases.find(c=>c[0]===n)![1];expect((await run(n,{...a,confirm:true})).error).toContain('selected ad account');expect(requests.every(r=>r.method==='GET')).toBe(true);});
 it('rejects a foreign creative even when the ad set matches',async()=>{overrides['GET:400']={account_id:'999'};expect((await run('meta_create_ad',{...cases[4][1],confirm:true})).error).toBeTruthy();expect(requests.every(r=>r.method==='GET')).toBe(true);});
 it('rejects catalog ownership and set membership mismatches',async()=>{overrides['GET:600']={business:{id:'66'}};expect((await run('meta_create_product_set',{...cases[10][1],confirm:true})).error).toContain('same Business');overrides['GET:600']={business:{id:'55'}};overrides['GET:800']={product_catalog:{id:'601'}};expect((await run('meta_update_product_set',{...cases[11][1],confirm:true})).error).toContain('declared catalog');expect(requests.every(r=>r.method==='GET')).toBe(true);});
 it('keeps uploads out of preview content',async()=>{const r=await run('meta_upload_ad_image',cases[6][1]);expect(JSON.stringify(r)).not.toContain('aGVsbG8=');expect(r.payload.decodedBytes).toBe(5);});
 it('rejects token injection and simultaneous validate/apply',async()=>{expect((await run('meta_create_adset',{...adset,validateOnly:true,confirm:true})).error).toBeTruthy();expect((await run('meta_create_adcreative',{...cases[3][1],spec:{object_story_spec:{page_id:'44',access_token:'injected'}}})).error).toContain('Forbidden');expect(requests).toHaveLength(0);});
 it('keeps successful writes successful when readback fails',async()=>{overrides['GET:900']={error:{message:'Denied'}};const r=await run('meta_create_ad',{...cases[4][1],confirm:true});expect(r.applied).toBe(true);expect(r.result.id).toBe('900');expect(r.verification.confirmed).toBe(false);});
 it('does not retry an ambiguous mutation or claim nothing changed',async()=>{const previous=fetch;vi.stubGlobal('fetch',vi.fn((u:any,i:any)=>i?.method==='POST'?Promise.reject(new Error('network')):previous(u,i)));const r=await run('meta_create_ad',{...cases[4][1],confirm:true});expect(r).toMatchObject({outcome:'unknown',retrySafe:false});});
 it('reports platform validation refusal without applying',async()=>{overrides['POST:adsets']={error:{code:100,error_subcode:1885183,message:'App not eligible'}};const r=await run('meta_create_adset',{...adset,validateOnly:true});expect(r).toMatchObject({outcome:'not_applied',code:100,subcode:1885183});expect(r.applied).toBeUndefined();});
 it('protects legacy status mutations from a forged account scope',async()=>{overrides['GET:500']={account_id:'999'};const result=await tools().find(t=>t.name==='meta_update_ad_status')!.handler({...common,adId:'500',status:'PAUSED',confirm:true}) as any;expect(result.isError).toBe(true);expect(requests.every(r=>r.method==='GET')).toBe(true);});
 it('uploads small MP4 bytes as multipart without exposing them in previews',async()=>{
  const args={...common,bytesBase64:'aGVsbG8=',title:'Synthetic video'};
  expect(JSON.stringify(await run('meta_upload_ad_video',args))).not.toContain('aGVsbG8=');
  const result=await run('meta_upload_ad_video',{...args,confirm:true});expect(result.applied).toBe(true);
  const call=(fetch as any).mock.calls.find(([,init]:any[])=>init.method==='POST');
  expect(call[1].body).toBeInstanceOf(FormData);expect(call[1].body.get('source')).toBeInstanceOf(Blob);expect(call[1].headers['content-type']).toBeUndefined();
 });
 it('does not require business_management merely to create an ad set or upload media',async()=>{
  await run('meta_create_adset',{...adset,confirm:true});
  expect(requests.filter(r=>r.url.pathname.endsWith('act_123')).every(r=>!r.url.searchParams.get('fields')?.includes('business'))).toBe(true);
 });
 it('sets the new campaign budget-sharing flag explicitly',async()=>{
  await run('meta_create_campaign',{...common,name:'Campaign',objective:'OUTCOME_TRAFFIC',confirm:true});
  const post=requests.find(r=>r.method==='POST')!;expect(post.body.get('is_adset_budget_sharing_enabled')).toBe('false');expect(post.body.get('status')).toBe('PAUSED');
 });

});

it('reads parent campaign budget and currency for a complete ad set preflight',async()=>{
 overrides['GET:200']={id:'200',account_id:'123',daily_budget:'10000',objective:'OUTCOME_SALES'};
 const result=await run('meta_get_adset_configuration',{...common,adSetId:'300'});
 expect(result.budgetLevel).toBe('campaign');expect(result.campaign.objective).toBe('OUTCOME_SALES');expect(result.account.currency).toBe('EUR');expect(requests.every(r=>r.method==='GET')).toBe(true);
});
it('explains a native Page access refusal without suggesting an unsafe retry',async()=>{
 overrides['POST:adcreatives']={error:{code:10,error_subcode:1341012,message:'Profile access refused'}};
 const result=await run('meta_create_adcreative',{...cases[3][1],confirm:true});
 expect(result).toMatchObject({applied:false,outcome:'rejected',code:10,subcode:1341012});expect(result.nextAction).toContain('Page');expect(result.retrySafe).toBe(false);
});

it('reports native creative name differences without inventing a cause or retrying',async()=>{
 overrides['GET:900']={id:'900',account_id:'123',name:'Creative native suffix',effective_object_story_id:'44_55'};
 const r=await run('meta_create_adcreative',{...common,name:'Creative',spec:{object_story_id:'44_55'},confirm:true});
 expect(r.applied).toBe(true);expect(r.verification.effective_object_story_id).toBe('44_55');
 expect(r.differences[0]).toMatchObject({field:'name',requested:'Creative',returned:'Creative native suffix'});
 expect(r.differences[0].note).toContain('cause is not established');expect(requests.filter(r=>r.method==='POST')).toHaveLength(1);
 expect(requests.at(-1)!.url.searchParams.get('fields')).toContain('effective_object_story_id');
});
it('reads both ad status fields immediately after creating a paused ad',async()=>{
 overrides['GET:900']={id:'900',account_id:'123',status:'PAUSED',effective_status:'IN_PROCESS'};
 const r=await run('meta_create_ad',{...cases[4][1],confirm:true});expect(r.verification).toMatchObject({status:'PAUSED',effective_status:'IN_PROCESS'});
 expect(requests.at(-1)!.url.searchParams.get('fields')).toContain('effective_status');
});
it('does not verify paused creation if native readback returns active or a foreign account',async()=>{
 for(const verification of [{id:'900',account_id:'123',status:'ACTIVE'},{id:'900',account_id:'999',status:'PAUSED'}]){
  overrides['GET:900']=verification;
  const r=await run('meta_create_campaign',{adAccountId:'123',name:'Paused only',objective:'OUTCOME_TRAFFIC',confirm:true});
  expect(r).toMatchObject({applied:true,result:{id:'900'},verification:{confirmed:false}});
 }
});
it('uses a custom conversion without resubmitting its pixel and rejects the conflicting combination locally',async()=>{
 const args={adAccountId:'123',campaignId:'200',name:'Custom conversion',currency:'EUR',dailyBudget:5,configuration:{optimization_goal:'OFFSITE_CONVERSIONS',billing_event:'IMPRESSIONS',targeting:{geo_locations:{countries:['FR']},locales:[9]},promoted_object:{custom_conversion_id:'800'}}};
 const preview=await run('meta_create_adset',args);expect(preview.payload.promoted_object).toEqual({custom_conversion_id:'800'});
 const before=requests.length;
 const invalid=await run('meta_create_adset',{...args,configuration:{...args.configuration,promoted_object:{custom_conversion_id:'800',pixel_id:'700'}},confirm:true});
 expect(invalid.error).toContain('without pixel_id');expect(requests).toHaveLength(before);
});
it('rejects the legacy nested audience exclusion field before sending it to Meta',async()=>{
 const result=await run('meta_create_adset',{adAccountId:'123',campaignId:'200',name:'Audience fixture',currency:'EUR',dailyBudget:5,configuration:{optimization_goal:'OFFSITE_CONVERSIONS',billing_event:'IMPRESSIONS',targeting:{geo_locations:{countries:['FR']},exclusions:{custom_audiences:[{id:'700'}]}}},confirm:true});
 expect(result.error).toContain('targeting.excluded_custom_audiences');expect(requests).toHaveLength(0);
});

it.each([
 [{link_data:{image_hash:'requested'}},{link_data:{image_hash:'old-canvas-cover'}},false],
 [{video_data:{video_id:'123',image_hash:'thumb'}},{video_data:{video_id:'456',image_hash:'thumb'}},false],
 [{link_data:{child_attachments:[{image_hash:'a'},{image_hash:'b'}]}},{link_data:{child_attachments:[{image_hash:'b'},{image_hash:'a'}]}},false],
 [{link_data:{image_hash:'requested'}},{},false],
 [{link_data:{image_hash:'requested'}},{link_data:{image_hash:'requested'}},true],
])('verifies actual creative media before dependent ads can proceed',async(requested,returned,confirmed)=>{
 overrides['GET:900']={id:'900',account_id:'123',object_story_spec:{page_id:'44',...returned}};
 const r=await run('meta_create_adcreative',{...common,name:'Creative',spec:{object_story_spec:{page_id:'44',...requested}},confirm:true});
 expect(r).toMatchObject({applied:true,result:{id:'900'},verification:{confirmed}});
 if(!confirmed)expect(r.differences.some((d:any)=>/image_hash|video_id/.test(d.field))).toBe(true);
 expect(requests.filter(r=>r.method==='POST')).toHaveLength(1);
 expect(requests.at(-1)!.url.searchParams.get('fields')).toContain('object_story_spec');
});
it.each([['456',true],['999',false]])('takes a collection video Meta hosts as the video of the Instant Experience it opens, never another one',async(heroVideo,confirmed)=>{
 overrides['GET:44']={id:'44',access_token:'page-secret'};
 overrides['GET:7']={id:'7',owner:{id:'44'},body_elements:[{id:'71'}]};overrides['GET:71']={id:'71',element_type:'VIDEO',video:{id:heroVideo}};
 const cta={type:'SHOP_NOW',value:{link:'https://fb.com/canvas_doc/7',link_format:'VIDEO_LPP'}};
 overrides['GET:900']={id:'900',account_id:'123',object_story_spec:{page_id:'44',video_data:{video_id:'456',image_hash:'thumb',call_to_action:cta}}};
 const r=await run('meta_create_adcreative',{...common,name:'Creative',spec:{object_story_spec:{page_id:'44',video_data:{video_id:'123',image_hash:'thumb',call_to_action:cta}}},confirm:true});
 expect(r.verification.confirmed).toBe(confirmed);
 if(confirmed)expect(JSON.stringify(r)).toContain('Meta hosts the video of Instant Experience 7');
 else expect(r.differences.some((d:any)=>d.field==='object_story_spec.video_data.video_id')).toBe(true);
 expect(JSON.stringify(r)).not.toContain('page-secret');
});
it('makes an iOS 14+ campaign on request, for ad sets promoting an iOS app to iOS 14.5 and later',async()=>{
 overrides['GET:900']={id:'900',account_id:'123',status:'PAUSED',name:'App iOS',is_skadnetwork_attribution:true};
 const r=await run('meta_create_campaign',{...common,name:'App iOS',objective:'OUTCOME_SALES',iosSkadnetwork:true,confirm:true});
 expect(r.applied).toBe(true);
 const post=requests.find(q=>q.method==='POST'&&q.url.pathname.endsWith('/campaigns'))!;
 expect(post.body.get('is_skadnetwork_attribution')).toBe('true');
 expect(requests.at(-1)!.url.searchParams.get('fields')).toContain('is_skadnetwork_attribution');
 requests.length=0;
 await run('meta_create_campaign',{...common,name:'Web',objective:'OUTCOME_SALES',confirm:true});
 expect(requests.find(q=>q.method==='POST'&&q.url.pathname.endsWith('/campaigns'))!.body.get('is_skadnetwork_attribution')).toBeNull();
});
it('sends the attribution an ad set of an iOS 14+ campaign names',async()=>{
 const r=await run('meta_create_adset',{...common,campaignId:'200',name:'App iOS',configuration:{optimization_goal:'OFFSITE_CONVERSIONS',billing_event:'IMPRESSIONS',campaign_attribution:'SKADNETWORK',
  promoted_object:{application_id:'1',object_store_url:'http://itunes.apple.com/app/id1',custom_event_type:'PURCHASE'},targeting:{geo_locations:{countries:['FR']},user_os:['iOS_ver_14.0_and_above']}}});
 expect(r.error).toBeUndefined();
 expect(JSON.stringify(r)).toContain('SKADNETWORK');
});
it('checks asset-feed image hashes as well as story media',async()=>{
 overrides['GET:900']={id:'900',account_id:'123',object_story_spec:{page_id:'44'},asset_feed_spec:{images:[{hash:'unexpected'}]}};
 const r=await run('meta_create_adcreative',{...common,name:'Creative',spec:{object_story_spec:{page_id:'44'},asset_feed_spec:{images:[{hash:'requested'}]}},confirm:true});
 expect(r.verification.confirmed).toBe(false);
 expect(r.differences).toContainEqual({field:'asset_feed_spec.images.0.hash',requested:'requested',returned:'unexpected'});
});

it('copies a campaign, an ad set and an ad one object at a time, paused, keeping names on request',async()=>{
  overrides['POST:copies']=undefined;
  const c=await run('meta_copy_campaign',{...common,campaignId:'200',keepName:true,confirm:true});
  const s=await run('meta_duplicate_adset',{...common,adSetId:'300',campaignId:'200',keepName:true,confirm:true});
  const a=await run('meta_copy_ad',{...common,adId:'500',adSetId:'300',keepName:true,confirm:true});
  for(const r of [c,s,a])expect(r.applied).toBe(true);
  const posts=requests.filter(r=>r.method==='POST');
  expect(posts.map(p=>p.url.pathname.split('/').slice(-2).join('/'))).toEqual(['200/copies','300/copies','500/copies']);
  for(const p of posts){expect(p.body.get('status_option')).toBe('PAUSED');expect(JSON.parse(p.body.get('rename_options')!)).toEqual({rename_strategy:'NO_RENAME'});expect(p.body.get('deep_copy')??'false').toBe('false');}
  expect(posts[2].body.get('adset_id')).toBe('300');
});

describe('meta_duplicate_adset recreation after a refused native copy',()=>{
 const source={id:'300',account_id:'123',name:'FR broad',campaign_id:'200',optimization_goal:'LINK_CLICKS',billing_event:'IMPRESSIONS',destination_type:'WEBSITE',
  targeting:{geo_locations:{countries:['FR']},age_min:18,targeting_optimization:'expansion_all',targeting_automation:{advantage_audience:0}},
  bid_strategy:'LOWEST_COST_WITHOUT_CAP',daily_budget:'500',lifetime_budget:'0',start_time:'2020-01-01T00:00:00+0000',end_time:'2099-01-01T00:00:00+0000',
  dsa_beneficiary:'Brand',dsa_payor:'Brand',optimization_sub_event:'NONE',pacing_type:['standard'],is_dynamic_creative:false,attribution_spec:[]};
 const refusal={error:{code:100,error_subcode:1870197,message:'Invalid parameter: targeting_optimization'}};
 it('builds a paused ad set from the source, without the field Meta refuses or past and zero values',()=>{
  const p=adsetRecreation(source,{campaignId:'901',keepName:true},Date.parse('2026-10-30T00:00:00Z'));
  expect(p).toMatchObject({name:'FR broad',campaign_id:'901',status:'PAUSED',optimization_goal:'LINK_CLICKS',billing_event:'IMPRESSIONS',destination_type:'WEBSITE',daily_budget:'500',end_time:'2099-01-01T00:00:00+0000',dsa_payor:'Brand',pacing_type:['standard']});
  expect(p.targeting).toEqual({geo_locations:{countries:['FR']},age_min:18,targeting_automation:{advantage_audience:0}});
  for(const k of ['lifetime_budget','start_time','optimization_sub_event','is_dynamic_creative','attribution_spec','id','account_id'])expect(p).not.toHaveProperty(k);
  expect(adsetRecreation(source,{}).name).toBe('FR broad - Copy');expect(adsetRecreation(source,{}).campaign_id).toBe('200');
 });
 it('recreates once, in the same call, only when asked and only after a conclusive refusal',async()=>{
  overrides['GET:300']=source;overrides['POST:copies']=refusal;
  const r=await run('meta_duplicate_adset',{...common,adSetId:'300',campaignId:'901',keepName:true,recreateIfRefused:true,confirm:true});
  expect(r).toMatchObject({applied:true,result:{copied_adset_id:'900',recreated:{reason:'native_copy_refused',code:100,subcode:1870197,omitted:['targeting.targeting_optimization']}},verification:{confirmed:true}});
  const posts=requests.filter(q=>q.method==='POST');
  expect(posts.map(q=>q.url.pathname.split('/').slice(-2).join('/'))).toEqual(['300/copies','act_123/adsets']);
  const body=posts[1].body;expect(body.get('status')).toBe('PAUSED');expect(body.get('campaign_id')).toBe('901');expect(body.get('name')).toBe('FR broad');
  expect(JSON.parse(body.get('targeting')!)).not.toHaveProperty('targeting_optimization');expect(body.has('access_token')).toBe(false);
 });
 it('keeps the refusal when recreation is not requested, and never recreates after an uncertain copy',async()=>{
  overrides['GET:300']=source;overrides['POST:copies']=refusal;
  const refused=await run('meta_duplicate_adset',{...common,adSetId:'300',campaignId:'901',confirm:true});
  expect(refused).toMatchObject({applied:false,outcome:'rejected',subcode:1870197});
  overrides['POST:copies']={error:{code:2,message:'Service temporarily unavailable',is_transient:true}};
  const uncertain=await run('meta_duplicate_adset',{...common,adSetId:'300',campaignId:'901',recreateIfRefused:true,confirm:true});
  expect(uncertain.outcome).toBe('unknown');
  expect(requests.filter(q=>q.method==='POST').map(q=>q.url.pathname.split('/').pop())).toEqual(['copies','copies']);
 });
 it('reports both refusals when Meta also refuses the recreation',async()=>{
  overrides['GET:300']=source;overrides['POST:copies']=refusal;overrides['POST:adsets']={error:{code:100,error_subcode:2016153,message:'Not eligible'}};
  const r=await run('meta_duplicate_adset',{...common,adSetId:'300',campaignId:'901',recreateIfRefused:true,confirm:true});
  expect(r).toMatchObject({applied:false,outcome:'rejected',subcode:2016153});expect(r.error).toContain('100/1870197');
 });
});

describe('asset feed readback',()=>{
 const labelled=(id:string,name:string)=>({video_id:id,adlabels:[{name}]});
 it('accepts a reordered feed and a re-hosted placement-labelled video, but not other media',()=>{
  const requested={images:[{hash:'a'},{hash:'b'}],videos:[labelled('1','feed'),labelled('2','story')],link_urls:[{website_url:'https://www.example.com'}]};
  const returned={images:[{hash:'b'},{hash:'a'}],videos:[{video_id:'91',adlabels:[{id:'7',name:'feed'}]},{video_id:'2',adlabels:[{id:'8',name:'story'}]}],link_urls:[{website_url:'https://www.example.com/'}]};
  const {feed,normalized}=alignAssetFeed(requested,returned);
  expect(feed.images).toEqual([{hash:'b'},{hash:'a'}]);
  expect(feed.videos.map((v:any)=>v.video_id)).toEqual(['91','2']);expect(feed.link_urls).toEqual([{website_url:'https://www.example.com/'}]);
  expect(normalized).toEqual([expect.objectContaining({field:'asset_feed_spec.videos.0.video_id',requested:'1',returned:'91'})]);
  expect(alignAssetFeed(requested,{...returned,images:[{hash:'b'},{hash:'c'}]}).feed.images).toEqual(requested.images);
  expect(alignAssetFeed({videos:[{video_id:'1'}]},{videos:[{video_id:'91'}]}).feed.videos).toEqual([{video_id:'1'}]);
  expect(alignAssetFeed(requested,{...returned,videos:[returned.videos[0]]}).feed.videos).toEqual(requested.videos);
 });
 it('confirms a creative whose asset feed Meta reordered and re-hosted, and still flags a swapped image',async()=>{
  const spec={object_story_spec:{page_id:'44'},asset_feed_spec:{images:[{hash:'a',adlabels:[{name:'feed'}]},{hash:'b',adlabels:[{name:'story'}]}],videos:[labelled('1','feed')],ad_formats:['SINGLE_IMAGE']}};
  overrides['GET:900']={id:'900',account_id:'123',name:'Creative 2026-10-30-abc',object_story_spec:{page_id:'44'},asset_feed_spec:{images:[{hash:'b',adlabels:[{name:'story'}]},{hash:'a',adlabels:[{name:'feed'}]}],videos:[{video_id:'91',adlabels:[{name:'feed'}]}]}};
  const ok=await run('meta_create_adcreative',{...common,name:'Creative',spec,confirm:true});
  expect(ok.verification.confirmed).toBe(true);expect(ok.normalizedMedia).toEqual([expect.objectContaining({returned:'91'})]);
  overrides['GET:900']={...overrides['GET:900'],asset_feed_spec:{images:[{hash:'b',adlabels:[{name:'story'}]},{hash:'z',adlabels:[{name:'feed'}]}],videos:[{video_id:'91',adlabels:[{name:'feed'}]}]}};
  const swapped=await run('meta_create_adcreative',{...common,name:'Creative',spec,confirm:true});
  expect(swapped.verification.confirmed).toBe(false);expect(swapped.differences.some((d:any)=>/asset_feed_spec\.images/.test(d.field))).toBe(true);
 });
});

describe('Page-owned objects: lead forms and Instant Experiences',()=>{
 const form={...common,pageId:'44',name:'Demo request',questions:[{type:'FULL_NAME'},{type:'EMAIL'},{type:'CUSTOM',key:'team_size',label:'Team size',options:[{key:'small',value:'1-10'},{key:'large',value:'11+'}]}],privacyPolicy:{url:'https://example.com/privacy',linkText:'Privacy'},followUpActionUrl:'https://example.com/thanks',locale:'FR_FR'};
 const page=()=>{overrides['GET:44']={id:'44',access_token:'page-secret'};overrides['GET:promote_pages']={data:[{id:'44'}]};};
 it('previews a lead form without any Graph call and refuses incomplete questions locally',async()=>{
  const r=await run('meta_create_lead_form',form);expect(r.applied).toBe(false);expect(r.payload).toMatchObject({name:'Demo request',locale:'FR_FR',privacy_policy:{url:'https://example.com/privacy',link_text:'Privacy'}});
  expect((await run('meta_create_lead_form',{...form,questions:[{type:'CUSTOM'}],confirm:true})).error).toContain('label');
  expect((await run('meta_create_lead_form',{...form,validateOnly:true})).error).toContain('validate_only');
  expect(requests).toHaveLength(0);
 });
 it('creates the form once with the Page token after checking the Page is promotable, and never returns that token',async()=>{
  page();
  const r=await run('meta_create_lead_form',{...form,confirm:true});
  expect(r).toMatchObject({applied:true,result:{id:'900'}});
  const posts=requests.filter(q=>q.method==='POST');expect(posts).toHaveLength(1);
  expect(posts[0].url.pathname).toMatch(/\/44\/leadgen_forms$/);expect(posts[0].headers.get('authorization')).toBe('Bearer page-secret');
  expect(JSON.parse(posts[0].body.get('questions')!)).toHaveLength(3);
  expect(requests.find(q=>q.url.pathname.endsWith('/900'))!.headers.get('authorization')).toBe('Bearer page-secret');
  expect(requests.find(q=>q.url.pathname.endsWith('/promote_pages'))!.headers.get('authorization')).toBe('Bearer private-token');
  expect(JSON.stringify(r)).not.toContain('page-secret');
 });
 it('refuses a Page the ad account cannot promote, or one without a Page token, before any write',async()=>{
  page();overrides['GET:promote_pages']={data:[{id:'45'}]};
  expect((await run('meta_create_lead_form',{...form,confirm:true})).error).toContain('not promotable');
  page();overrides['GET:44']={id:'44'};
  expect((await run('meta_create_instant_experience',{...common,pageId:'44',name:'Experience',bodyElementIds:['501'],confirm:true})).error).toContain('Page token');
  expect(requests.every(q=>q.method==='GET')).toBe(true);
 });
 it('redacts the Page token from a Meta refusal',async()=>{
  page();overrides['POST:leadgen_forms']={error:{code:100,error_subcode:1815089,message:'Accept the Lead Ads terms (token page-secret)'}};
  const r=await run('meta_create_lead_form',{...form,confirm:true});
  expect(r).toMatchObject({applied:false,outcome:'rejected',subcode:1815089});expect(JSON.stringify(r)).not.toContain('page-secret');
 });
 it('builds a photo element from a Page photo ID, never from a URL Meta cannot load (100/1443186)',async()=>{
  page();
  expect((await run('meta_create_instant_experience_element',{...common,pageId:'44',element:{canvas_photo:{photo_url:'https://example.com/a.jpg'}},confirm:true})).error).toBeTruthy();
  const r=await run('meta_create_instant_experience_element',{...common,pageId:'44',element:{canvas_photo:{photo_id:'123456',style:'FIT_TO_WIDTH'}},confirm:true});
  expect(r.applied).toBe(true);
  expect(JSON.parse(requests.find(q=>q.method==='POST')!.body.get('canvas_photo')!)).toEqual({photo_id:'123456',style:'FIT_TO_WIDTH'});
 });
 it('builds an Instant Experience one element per write, then the experience from their IDs',async()=>{
  page();
  expect((await run('meta_create_instant_experience_element',{...common,pageId:'44',element:{canvas_text:{rich_text:{plain_text:'Hello'}},canvas_button:{rich_text:{plain_text:'Go'}}}})).error).toBeTruthy();
  const e=await run('meta_create_instant_experience_element',{...common,pageId:'44',element:{canvas_button:{rich_text:{plain_text:'Discover'},open_url_action:{url:'https://example.com'}}},confirm:true});
  expect(e.applied).toBe(true);
  const x=await run('meta_create_instant_experience',{...common,pageId:'44',name:'Experience',bodyElementIds:['900'],publish:true,confirm:true});
  expect(x.applied).toBe(true);
  const posts=requests.filter(q=>q.method==='POST');
  expect(posts.map(q=>q.url.pathname.split('/').slice(-2).join('/'))).toEqual(['44/canvas_elements','44/canvases']);
  expect(JSON.parse(posts[0].body.get('canvas_button')!)).toMatchObject({rich_text:{plain_text:'Discover'}});
  expect(JSON.parse(posts[1].body.get('body_element_ids')!)).toEqual(['900']);expect(posts[1].body.get('is_published')).toBe('true');
 });
});

describe('Unpublished Page photos',()=>{
 const page=()=>{overrides['GET:44']={id:'44',access_token:'page-secret'};overrides['GET:promote_pages']={data:[{id:'44'}]};};
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0bUAAAAASUVORK5CYII=';
 it('previews locally, then uploads one unpublished photo with the Page token from a URL or from bytes',async()=>{
  const preview=await run('meta_upload_page_photo',{...common,pageId:'44',bytesBase64:png});
  expect(preview).toMatchObject({applied:false,payload:{pageId:'44',published:false}});expect(JSON.stringify(preview)).not.toContain(png);expect(requests).toHaveLength(0);
  expect((await run('meta_upload_page_photo',{...common,pageId:'44',confirm:true})).error).toContain('exactly one');
  page();
  const byUrl=await run('meta_upload_page_photo',{...common,pageId:'44',url:'https://example.com/a.jpg',confirm:true});
  expect(byUrl).toMatchObject({applied:true,result:{id:'900'}});
  const post=requests.find(q=>q.method==='POST')!;
  expect(post.url.pathname).toMatch(/\/44\/photos$/);expect(post.headers.get('authorization')).toBe('Bearer page-secret');
  expect(post.body.get('published')).toBe('false');expect(post.body.get('url')).toBe('https://example.com/a.jpg');
  requests.length=0;
  expect((await run('meta_upload_page_photo',{...common,pageId:'44',bytesBase64:png,confirm:true})).applied).toBe(true);
  const upload=(vi.mocked(fetch).mock.calls.at(-2)![1] as any).body as FormData;
  expect(upload.get('published')).toBe('false');expect((upload.get('source') as File).type).toBe('image/png');
  expect(JSON.stringify(byUrl)).not.toContain('page-secret');
 });
 it('refuses a Page the account does not promote before any write',async()=>{
  page();overrides['GET:promote_pages']={data:[{id:'45'}]};
  expect((await run('meta_upload_page_photo',{...common,pageId:'44',url:'https://example.com/a.jpg',confirm:true})).error).toContain('not promotable');
  expect(requests.every(q=>q.method==='GET')).toBe(true);
 });
});
describe('Page-owned reads and creative names',()=>{
 const page=()=>{overrides['GET:44']={id:'44',access_token:'page-secret'};overrides['GET:promote_pages']={data:[{id:'44'}]};};
 it('lists and reads Instant Experiences and instant forms of a promoted Page with its token, never leads, never the token',async()=>{
  page();overrides['GET:canvases']={data:[{id:'7',name:'IE',is_published:true,canvas_link:'https://fb.com/canvas_doc/7'}]};overrides['GET:7']={id:'7',name:'IE',canvas_link:'https://fb.com/canvas_doc/7',owner:{id:'44'}};
  overrides['GET:leadgen_forms']={data:[{id:'8',name:'Form',status:'ACTIVE'}],paging:{next:'n',cursors:{after:'c2'}}};overrides['GET:8']={id:'8',name:'Form',page:{id:'44'}};
  expect(await run('meta_get_instant_experiences',{...common,pageId:'44'})).toMatchObject({experiences:[{id:'7'}]});
  expect(await run('meta_get_instant_experiences',{...common,pageId:'44',canvasId:'7'})).toMatchObject({experience:{canvas_link:'https://fb.com/canvas_doc/7'}});
  expect(await run('meta_get_lead_forms',{...common,pageId:'44'})).toMatchObject({forms:[{id:'8'}],nextCursor:'c2'});
  const one=await run('meta_get_lead_forms',{...common,pageId:'44',formId:'8'});expect(one).toMatchObject({form:{id:'8'}});
  const pageReads=requests.filter(q=>/\/(canvases|leadgen_forms|7|8)$/.test(q.url.pathname));
  expect(pageReads.every(q=>q.headers.get('authorization')==='Bearer page-secret')).toBe(true);
  expect(requests.every(q=>q.method==='GET'&&!/leads(?!_?gen)/.test(q.url.pathname+String(q.url.searchParams.get('fields'))))).toBe(true);
  expect(JSON.stringify(one)).not.toContain('page-secret');
 });
 it('reads what each element of an Instant Experience holds, and the app it points to, to build it again',async()=>{
  page();
  overrides['GET:7']={id:'7',name:'IE',canvas_link:'https://fb.com/canvas_doc/7',store_url:'https://apps.apple.com/app/id1',owner:{id:'44'},body_elements:[{id:'71'},{id:'72'}]};
  overrides['GET:71']={id:'71',element_type:'PHOTO',photo:{id:'555'},style:'FIT_TO_WIDTH'};
  overrides['GET:72']={id:'72',element_type:'FOOTER',child_elements:[{id:'73'}]};
  overrides['GET:73']={id:'73',element_type:'BUTTON',action:{url:'https://apps.apple.com/app/id1'}};
  const r=await run('meta_get_instant_experiences',{...common,pageId:'44',canvasId:'7',details:true});
  expect(r.experience.store_url).toBe('https://apps.apple.com/app/id1');
  expect(r.experience.body_elements.map((e:any)=>e.element_type)).toEqual(['PHOTO','FOOTER']);
  expect(r.experience.body_elements[0].photo).toEqual({id:'555'});
  expect(r.experience.body_elements[1].children[0]).toMatchObject({element_type:'BUTTON',action:{url:'https://apps.apple.com/app/id1'}});
  expect(requests.every(q=>q.method==='GET')).toBe(true);expect(JSON.stringify(r)).not.toContain('page-secret');
 });
 it('builds the product set element of a collection',async()=>{
  page();
  const r=await run('meta_create_instant_experience_element',{...common,pageId:'44',element:{canvas_product_set:{product_set_id:'9900000000000501',item_headline:'{{product.name}}',item_description:'{{product.current_price}}',show_in_feed:true}},confirm:true});
  expect(r.applied).toBe(true);
  expect(JSON.parse(requests.find(q=>q.method==='POST')!.body.get('canvas_product_set')!)).toEqual({product_set_id:'9900000000000501',item_headline:'{{product.name}}',item_description:'{{product.current_price}}',show_in_feed:true});
 });
 it('refuses an object of another Page and a Page the account does not promote',async()=>{
  page();overrides['GET:8']={id:'8',name:'Form',page:{id:'45'}};
  expect((await run('meta_get_lead_forms',{...common,pageId:'44',formId:'8'})).error).toContain('does not belong');
  overrides['GET:promote_pages']={data:[{id:'45'}]};
  expect((await run('meta_get_instant_experiences',{...common,pageId:'44'})).error).toContain('not promotable');
 });
 it('takes Meta\'s date and hash suffix as the approved name, and any other name as a difference',async()=>{
  const spec={object_story_spec:{page_id:'44',link_data:{image_hash:'hash',link:'https://example.com'}}};
  overrides['GET:900']={id:'900',account_id:'123',name:'Creative 2026-10-30-df1d01eb199821545f2ace66eab1cf0d',object_story_spec:spec.object_story_spec};
  expect((await run('meta_create_adcreative',{...common,name:'Creative',spec,confirm:true})).differences).toBeUndefined();
  overrides['GET:900']={...overrides['GET:900'],name:'Creative copy'};
  expect((await run('meta_create_adcreative',{...common,name:'Creative',spec,confirm:true})).differences).toMatchObject([{field:'name',returned:'Creative copy'}]);
  overrides['GET:900']={...overrides['GET:900'],name:'Creative 2026-10-30-short'};
  expect((await run('meta_create_adcreative',{...common,name:'Creative',spec,confirm:true})).differences).toHaveLength(1);
 });
});
describe('Page-backed Instagram account',()=>{
 const pbia='17841400000000001',edge='GET:page_backed_instagram_accounts';
 const page=()=>{overrides['GET:44']={id:'44',access_token:'page-secret'};overrides['GET:promote_pages']={data:[{id:'44'}]};};
 const created=()=>Object.defineProperty(overrides,edge,{configurable:true,enumerable:true,get:()=>requests.some(q=>q.method==='POST')?{data:[{id:'900'}]}:{data:[]}});
 it('is a deferred write that previews locally, without any Graph call',async()=>{
  expect(writeToolNames('meta_ads')).toContain('meta_create_page_backed_instagram_account');
  const r=await run('meta_create_page_backed_instagram_account',{...common,pageId:'44'});
  expect(r).toMatchObject({applied:false,payload:{pageId:'44',edge:'page_backed_instagram_accounts'},validation:{meta:false}});expect(requests).toHaveLength(0);
 });
 it('returns the existing account of the Page and creates nothing',async()=>{
  page();overrides[edge]={data:[{id:pbia}]};
  const r=await run('meta_create_page_backed_instagram_account',{...common,pageId:'44',confirm:true});
  expect(r).toMatchObject({applied:false,unchanged:true,result:{id:pbia},verification:{confirmed:true}});
  expect(requests.some(q=>q.method==='POST')).toBe(false);
  const read=requests.find(q=>q.url.pathname.endsWith('/44/page_backed_instagram_accounts'))!;
  expect(read.headers.get('authorization')).toBe('Bearer page-secret');expect(read.url.searchParams.get('fields')).toBe('id');
  expect(JSON.stringify(r)).not.toContain('page-secret');
 });
 it('creates the account once with the Page token when the Page has none, and reads it back on the Page',async()=>{
  page();created();
  const r=await run('meta_create_page_backed_instagram_account',{...common,pageId:'44',confirm:true});
  expect(r).toMatchObject({applied:true,result:{id:'900'},verification:{confirmed:true}});
  const posts=requests.filter(q=>q.method==='POST');expect(posts).toHaveLength(1);
  expect(posts[0].url.pathname).toMatch(/\/44\/page_backed_instagram_accounts$/);expect(posts[0].headers.get('authorization')).toBe('Bearer page-secret');
  expect([...posts[0].body.keys()]).toEqual([]);
  expect(requests.find(q=>q.url.pathname.endsWith('/promote_pages'))!.headers.get('authorization')).toBe('Bearer private-token');
  expect(JSON.stringify(r)).not.toContain('page-secret');
 });
 it('does not confirm a creation the Page does not list',async()=>{
  page();overrides[edge]={data:[]};
  const r=await run('meta_create_page_backed_instagram_account',{...common,pageId:'44',confirm:true});
  expect(r).toMatchObject({applied:true,result:{id:'900'},verification:{confirmed:false}});
 });
 it('refuses validateOnly, a Page the account cannot promote, or a Page without a token, before any write',async()=>{
  expect((await run('meta_create_page_backed_instagram_account',{...common,pageId:'44',validateOnly:true})).error).toContain('validate_only');
  page();overrides['GET:promote_pages']={data:[{id:'45'}]};
  expect((await run('meta_create_page_backed_instagram_account',{...common,pageId:'44',confirm:true})).error).toContain('not promotable');
  page();overrides['GET:44']={id:'44'};
  expect((await run('meta_create_page_backed_instagram_account',{...common,pageId:'44',confirm:true})).error).toContain('Page token');
  expect(requests.every(q=>q.method==='GET')).toBe(true);
 });
 it('sends the account as the creative instagram_user_id, and points a refusal without Instagram identity to it',async()=>{
  const spec={object_story_spec:{page_id:'44',link_data:{image_hash:'hash',link:'https://example.com'}},instagram_user_id:pbia};
  await run('meta_create_adcreative',{...common,name:'Creative',spec,confirm:true});
  expect(requests.find(q=>q.method==='POST')!.body.get('instagram_user_id')).toBe(pbia);
  overrides['POST:adcreatives']={error:{code:100,error_subcode:1772103,message:'An Instagram account is required'}};
  const r=await run('meta_create_adcreative',{...common,name:'Creative',spec:{...spec,instagram_user_id:undefined},confirm:true});
  expect(r).toMatchObject({applied:false,outcome:'rejected',subcode:1772103});expect(r.nextAction).toContain('meta_create_page_backed_instagram_account');
 });
});
describe('spending limits read back after creation',()=>{
 it('reads the campaign spend cap and ad set limits it set, and does not confirm a different value',async()=>{
  overrides['GET:900']={id:'900',account_id:'123',status:'PAUSED',daily_budget:'500',spend_cap:'10000'};
  const c=await run('meta_create_campaign',{...common,name:'Caps',objective:'OUTCOME_TRAFFIC',currency:'EUR',dailyBudget:5,spendCap:100,confirm:true});
  expect(c.verification.confirmed).toBe(true);expect(requests.at(-1)!.url.searchParams.get('fields')).toContain('spend_cap');
  overrides['GET:900']={...overrides['GET:900'],spend_cap:'20000'};
  expect((await run('meta_create_campaign',{...common,name:'Caps',objective:'OUTCOME_TRAFFIC',currency:'EUR',dailyBudget:5,spendCap:100,confirm:true})).verification.confirmed).toBe(false);
  overrides['GET:200']={id:'200',account_id:'123',daily_budget:'500'};overrides['GET:900']={id:'900',account_id:'123',status:'PAUSED',daily_min_spend_target:'100',daily_spend_cap:'300'};
  const s=await run('meta_create_adset',{...adset,dailyBudget:undefined,dailyMinSpendTarget:1,dailySpendCap:3,confirm:true});
  expect(s.verification.confirmed).toBe(true);
  const fields=requests.at(-1)!.url.searchParams.get('fields')!;expect(fields).toContain('daily_spend_cap');expect(fields).not.toContain('lifetime_spend_cap');
 });
 it('keeps the plain readback when no limit is set',async()=>{
  await run('meta_create_campaign',{...common,name:'Plain',objective:'OUTCOME_TRAFFIC',confirm:true});
  expect(requests.at(-1)!.url.searchParams.get('fields')).not.toContain('spend_cap');
 });
});

describe('Meta readback after a write',()=>{
 it('reads a just-created object again before calling it uncertain, and never posts twice',async()=>{
  const {setReadbackWait}=await import('../src/meta-writes');setReadbackWait(0);
  const base=(globalThis.fetch as any).getMockImplementation();let reads=0;
  vi.stubGlobal('fetch',vi.fn(async(url:any,init:any={})=>{
   const u=new URL(String(url));
   if((init.method||'GET')==='GET'&&u.pathname.endsWith('/900')&&reads++<2){requests.push({url:u,method:'GET',body:new URLSearchParams(),headers:new Headers()});return new Response(JSON.stringify({error:{message:'Unsupported get request.',code:100,error_subcode:33}}),{status:400,headers:{'content-type':'application/json'}});}
   return base(url,init);
  }));
  const r=await run('meta_duplicate_adset',{...common,adSetId:'300',campaignId:'200',confirm:true});
  expect(r.applied).toBe(true);
  expect(requests.filter(x=>x.method==='POST')).toHaveLength(1);
  expect(requests.filter(x=>x.method==='GET'&&x.url.pathname.endsWith('/900'))).toHaveLength(3);
  expect(r.verification.message??'').not.toContain('readback failed');
 });
 it('says why after three failed reads, and still posts once',async()=>{
  const {setReadbackWait}=await import('../src/meta-writes');setReadbackWait(0);
  overrides['GET:900']={error:{message:'Service temporarily unavailable',code:2}};
  const r=await run('meta_duplicate_adset',{...common,adSetId:'300',campaignId:'200',confirm:true});
  expect(requests.filter(x=>x.method==='POST')).toHaveLength(1);
  expect(r.verification).toMatchObject({confirmed:false});
  expect(r.verification.message).toContain('readback failed 3 times');
 });
});
describe('campaign bid strategy and click to WhatsApp ad sets',()=>{
 const campaign={...common,name:'Campaign',objective:'OUTCOME_AWARENESS',bidStrategy:'LOWEST_COST_WITHOUT_CAP'};
 const whatsapp={...adset,campaignId:'200',configuration:{...adset.configuration,optimization_goal:'CONVERSATIONS',destination_type:'WHATSAPP',promoted_object:{page_id:'44'}}};
 it('refuses a campaign bid strategy without a campaign budget before any Graph call, and says where it goes',async()=>{
  for(const mode of [{},{validateOnly:true},{confirm:true}]){
   const r=await run('meta_create_campaign',{...campaign,...mode});
   expect(r.error).toBe('bidStrategy needs a campaign budget (dailyBudget or lifetimeBudget). With ad set budgets, set configuration.bid_strategy on each ad set instead.');
  }
  expect(requests).toHaveLength(0);
 });
 it('keeps a campaign bid strategy with a campaign budget',async()=>{
  const r=await run('meta_create_campaign',{...campaign,currency:'EUR',dailyBudget:20});
  expect(r.payload).toMatchObject({bid_strategy:'LOWEST_COST_WITHOUT_CAP',daily_budget:2000});
  const lifetime=await run('meta_create_campaign',{...campaign,currency:'EUR',lifetimeBudget:200,confirm:true});
  expect(lifetime.applied).toBe(true);expect(requests.find(x=>x.method==='POST')!.body.get('bid_strategy')).toBe('LOWEST_COST_WITHOUT_CAP');
 });
 it('tells the model in the schema that a campaign bid strategy needs a campaign budget',()=>{
  const tool=tools().find(t=>t.name==='meta_create_campaign') as any;
  expect(tool.shape.bidStrategy.description).toContain('only with a campaign budget');
 });
 it('turns Meta 1885737 into a next action',async()=>{
  overrides['POST:campaigns']={error:{code:100,error_subcode:1885737,message:'Esta campaña no tiene presupuesto.'}};
  const r=await run('meta_create_campaign',{...common,name:'Campaign',objective:'OUTCOME_AWARENESS',confirm:true});
  expect(r).toMatchObject({subcode:1885737,outcome:'rejected'});expect(r.nextAction).toContain('configuration.bid_strategy on each ad set');
 });
 it('refuses a WhatsApp ad set without promoted_object.page_id before any Graph call',async()=>{
  for(const destination_type of ['WHATSAPP','MESSAGING_MESSENGER_WHATSAPP']){
   const r=await run('meta_create_adset',{...whatsapp,configuration:{...whatsapp.configuration,destination_type,promoted_object:undefined}});
   expect(r.error).toContain('promoted_object.page_id');
  }
  expect(requests).toHaveLength(0);
 });
 it('refuses a WhatsApp ad set whose Page has no WhatsApp number, with the steps, before any write',async()=>{
  overrides['GET:44']={id:'44',has_whatsapp_number:false,has_whatsapp_business_number:false};
  for(const mode of [{validateOnly:true},{confirm:true}]){
   const r=await run('meta_create_adset',{...whatsapp,...mode});
   expect(r.error).toContain('The Facebook Page 44 has no WhatsApp Business number linked, so Meta would refuse this ad set (100/2446886)');
   expect(r.error).toContain('Linked accounts, then WhatsApp');
  }
  expect(requests.filter(x=>x.method==='POST')).toHaveLength(0);
  const page=requests.find(x=>x.url.pathname.endsWith('/44'))!;
  expect(page.url.searchParams.get('fields')).toBe('id,has_whatsapp_number,has_whatsapp_business_number,whatsapp_number');
 });
 it('reads the Page with its Page token when the user token does not return the WhatsApp fields, and never returns that token',async()=>{
  overrides['GET:44']=(headers:Headers)=>headers.get('authorization')==='Bearer page-token'?{id:'44',has_whatsapp_number:false,has_whatsapp_business_number:false}:{id:'44',access_token:'page-token'};
  const r=await run('meta_create_adset',{...whatsapp,confirm:true});
  expect(r.error).toContain('has no WhatsApp Business number linked');expect(JSON.stringify(r)).not.toContain('page-token');
  expect(requests.filter(x=>x.method==='POST')).toHaveLength(0);
 });
 it('sends a WhatsApp ad set whose Page has a number linked',async()=>{
  overrides['GET:44']={id:'44',has_whatsapp_number:true,has_whatsapp_business_number:true,whatsapp_number:'+59170000000'};
  const r=await run('meta_create_adset',{...whatsapp,confirm:true});
  expect(r.applied).toBe(true);
  const post=requests.find(x=>x.method==='POST')!;
  expect(post.body.get('destination_type')).toBe('WHATSAPP');expect(JSON.parse(post.body.get('promoted_object')!)).toEqual({page_id:'44'});
 });
 it.each([
  ['the Page cannot be read',{error:{code:10,message:'This endpoint requires the pages_read_engagement permission'}}],
  ['Meta does not return the WhatsApp fields',{id:'44'}],
  ['only some fields say no',{id:'44',has_whatsapp_number:false}],
 ])('never blocks when %s, and lets Meta decide',async(_,page)=>{
  overrides['GET:44']=page;
  const r=await run('meta_create_adset',{...whatsapp,confirm:true});
  expect(r.applied).toBe(true);expect(requests.filter(x=>x.method==='POST')).toHaveLength(1);
 });
 it('turns Meta 2446886 (no WhatsApp on the Page) into a next action with the linking steps',async()=>{
  overrides['POST:adsets']={error:{code:100,error_subcode:2446886,message:'No WhatsApp account is linked to your Page.'}};
  const r=await run('meta_create_adset',{...whatsapp,confirm:true});
  expect(r).toMatchObject({subcode:2446886,outcome:'rejected'});
  expect(r.nextAction).toContain('no WhatsApp account is linked to the Facebook Page');expect(r.nextAction).toContain('Linked accounts, then WhatsApp');
 });
 it('turns Meta 1487246 (number not linked) into a next action, in validation too',async()=>{
  overrides['POST:adsets']={error:{code:100,error_subcode:1487246,message:'This WhatsApp phone number is not linked to your account'}};
  const r=await run('meta_create_adset',{...whatsapp,confirm:true});
  expect(r).toMatchObject({subcode:1487246,outcome:'rejected'});
  expect(r.nextAction).toContain('whatsapp_phone_number is optional');expect(r.nextAction).toContain('Linked accounts, then WhatsApp');
  const validated=await run('meta_create_adset',{...whatsapp,validateOnly:true});
  expect(validated.nextAction).toContain('not linked to your account');
 });
 it('describes what a WhatsApp destination needs in the ad set schema',()=>{
  const config=(tools().find(t=>t.name==='meta_create_adset') as any).shape.configuration.shape;
  expect(config.destination_type.description).toContain('WHATSAPP (click to WhatsApp) needs promoted_object.page_id');
  expect(config.promoted_object.description).toContain('whatsapp_phone_number is optional');
 });
});
