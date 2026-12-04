import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {allTools,collect} from '../src/registry';
import {adsetRecreation,retiredMetaPlacements,targetingRow,validateRegionalRegulation,withoutRetiredPositions} from '../src/meta-writes';

const config={accessToken:'private-token',apiVersion:'v26.0'};
const tool=(n:string)=>collect('meta_ads',config).find(t=>t.name===n)!;
const run=async(n:string,a:any)=>JSON.parse((await tool(n).handler(a) as any).content[0].text);
const INTEREST={id:'6003107902433',name:'Running',audience_size_lower_bound:120_000_000,audience_size_upper_bound:141_000_000,path:['Fitness and wellness','Running'],topic:'Fitness and wellness',description:''};
const BEHAVIOR={id:'6002714895372',name:'Frequent travelers',type:'behaviors',path:['Travel','Frequent travelers'],audience_size_lower_bound:300_000_000,audience_size_upper_bound:353_000_000};
let urls:URL[];
beforeEach(()=>{
 urls=[];
 vi.stubGlobal('fetch',vi.fn(async(url:any,init:any={})=>{
  const u=new URL(String(url));urls.push(u);
  expect(init.method??'GET').toBe('GET');
  if(u.pathname.endsWith('/act_123'))return new Response(JSON.stringify({id:'act_123',currency:'EUR'}));
  if(u.searchParams.get('q')==='boom')return new Response(JSON.stringify({error:{code:100,message:'Invalid parameter'}}),{status:400});
  if(u.pathname.endsWith('/targetingsearch'))return new Response(JSON.stringify({data:[BEHAVIOR,{...INTEREST,type:'interests'}]}));
  const type=u.searchParams.get('type');
  if(type==='adTargetingCategory')return new Response(JSON.stringify({data:[BEHAVIOR]}));
  if(type==='adinterestvalid')return new Response(JSON.stringify({data:[{...INTEREST,valid:true},{id:'1',name:'Gone',valid:false}]}));
  return new Response(JSON.stringify({data:[INTEREST]}));
 }));
});
afterEach(()=>vi.unstubAllGlobals());

describe('meta_search_targeting',()=>{
 it('is a discoverable Meta read',()=>{
  const d=allTools().find(t=>t.name==='meta_search_targeting')!;
  expect(d).toMatchObject({platform:'meta_ads',write:false});
  expect(d.description).toMatch(/flexible_spec/);
 });
 it('searches interests by name and returns ids, names, audience bounds, paths and the flexible_spec key',async()=>{
  const r=await run('meta_search_targeting',{adAccountId:'123',mode:'interests',queries:['running','boom'],locale:'fr_FR'});
  expect(r.results).toEqual([
   {query:'running',data:[{id:'6003107902433',name:'Running',targetingField:'interests',path:['Fitness and wellness','Running'],audienceSizeLowerBound:120_000_000,audienceSizeUpperBound:141_000_000,topic:'Fitness and wellness'}]},
   {query:'boom',error:'Invalid parameter'},
  ]);
  const s=urls.find(u=>u.searchParams.get('q')==='running')!;
  expect(s.pathname).toBe('/v26.0/search');
  expect(Object.fromEntries(s.searchParams)).toMatchObject({type:'adinterest',q:'running',locale:'fr_FR',limit:'25'});
 });
 it('searches behaviours and demographics through the ad account targeting search',async()=>{
  const r=await run('meta_search_targeting',{adAccountId:'act_123',mode:'detailed',queries:['travel']});
  expect(r.results[0].data.map((x:any)=>[x.id,x.targetingField])).toEqual([['6002714895372','behaviors'],['6003107902433','interests']]);
  expect(urls.some(u=>u.pathname==='/v26.0/act_123/targetingsearch'&&u.searchParams.get('q')==='travel')).toBe(true);
 });
 it('browses one category and validates interest IDs',async()=>{
  const b=await run('meta_search_targeting',{adAccountId:'123',mode:'browse',category:'behaviors'});
  expect(b.data[0]).toMatchObject({id:'6002714895372',targetingField:'behaviors',audienceSizeUpperBound:353_000_000});
  expect(Object.fromEntries(urls.at(-1)!.searchParams)).toMatchObject({type:'adTargetingCategory',class:'behaviors'});
  const v=await run('meta_search_targeting',{adAccountId:'123',mode:'validate',interests:['6003107902433','1']});
  expect(v.data.map((x:any)=>x.valid)).toEqual([true,false]);
  expect(urls.at(-1)!.searchParams.get('interest_fbid_list')).toBe('["6003107902433","1"]');
 });
 it('refuses mismatched arguments before any request',async()=>{
  for(const a of [{mode:'interests'},{mode:'browse',queries:['x']},{mode:'browse'},{mode:'validate'},{mode:'interests',queries:['x'],category:'behaviors'}]){
   const r=await tool('meta_search_targeting').handler({adAccountId:'123',...a}) as any;
   expect(r.isError).toBe(true);
  }
  expect(urls).toHaveLength(0);
 });
 it('keeps only what Meta gave for a row',()=>{
  expect(targetingRow({id:7,name:'Parents',type:'family_statuses',description:'Parents with kids'})).toEqual({id:'7',name:'Parents',targetingField:'family_statuses',description:'Parents with kids'});
  expect(targetingRow({id:'8',name:'Trail running',audience_size:2_500_000},'interests')).toEqual({id:'8',name:'Trail running',targetingField:'interests',audienceSize:2_500_000});
 });
});

describe('regional regulated categories on meta_create_adset',()=>{
 const adset=(configuration:any)=>({adAccountId:'123',campaignId:'200',name:'Singapore',currency:'SGD',dailyBudget:20,configuration:{optimization_goal:'LINK_CLICKS',billing_event:'IMPRESSIONS',targeting:{geo_locations:{countries:['SG']}},...configuration}});
 it('passes SINGAPORE_UNIVERSAL and its beneficiary and payer through to Meta',async()=>{
  const r=await run('meta_create_adset',adset({regional_regulated_categories:['SINGAPORE_UNIVERSAL'],regional_regulation_identities:{singapore_universal_beneficiary:'987654321',singapore_universal_payer:'987654321'}}));
  expect(r.applied).toBe(false);
  expect(r.payload).toMatchObject({regional_regulated_categories:['SINGAPORE_UNIVERSAL'],regional_regulation_identities:{singapore_universal_beneficiary:'987654321',singapore_universal_payer:'987654321'}});
  expect(urls).toHaveLength(0);
 });
 it('names the identities each regulation needs',async()=>{
  const missing=await run('meta_create_adset',adset({regional_regulated_categories:['SINGAPORE_UNIVERSAL','THAILAND_UNIVERSAL'],regional_regulation_identities:{singapore_universal_beneficiary:'1'}}));
  expect(missing.error).toMatch(/singapore_universal_payer, universal_beneficiary, universal_payer/);
  expect((await run('meta_create_adset',adset({regional_regulation_identities:{universal_beneficiary:'1',universal_payer:'1'}}))).error).toMatch(/needs regional_regulated_categories/);
  expect((await run('meta_create_adset',adset({regional_regulated_categories:['SINGAPORE'],regional_regulation_identities:{}}))).error).toBeTruthy();
  expect((await run('meta_create_adset',adset({regional_regulated_categories:['SINGAPORE_UNIVERSAL'],regional_regulation_identities:{singapore_beneficiary:'1'}}))).error).toBeTruthy();
 });
 it('requires TAIWAN_UNIVERSAL with TAIWAN_FINSERV',()=>{
  expect(()=>validateRegionalRegulation({regional_regulated_categories:['TAIWAN_FINSERV'],regional_regulation_identities:{taiwan_finserv_beneficiary:'1',taiwan_finserv_payer:'1'}})).toThrow(/TAIWAN_UNIVERSAL/);
  expect(()=>validateRegionalRegulation({regional_regulated_categories:['TAIWAN_FINSERV','TAIWAN_UNIVERSAL'],regional_regulation_identities:{taiwan_finserv_beneficiary:'1',taiwan_finserv_payer:'1',taiwan_universal_beneficiary:'1',taiwan_universal_payer:'1'}})).not.toThrow();
 });
 it('keeps them when an ad set is recreated from its readback',()=>{
  const p=adsetRecreation({name:'SG',campaign_id:'200',targeting:{geo_locations:{countries:['SG']}},regional_regulated_categories:['SINGAPORE_UNIVERSAL'],regional_regulation_identities:{singapore_universal_beneficiary:'9',singapore_universal_payer:'9'}},{});
  expect(p).toMatchObject({regional_regulated_categories:['SINGAPORE_UNIVERSAL'],regional_regulation_identities:{singapore_universal_payer:'9'}});
  expect(adsetRecreation({name:'FR',campaign_id:'200',targeting:{},regional_regulated_categories:[],regional_regulation_identities:{}},{})).not.toHaveProperty('regional_regulation_identities');
 });
});

describe('retired Meta placements',()=>{
 it('are refused by meta_create_adset and meta_update_adset_configuration, by name',async()=>{
  const targeting={geo_locations:{countries:['FR']},publisher_platforms:['facebook','instagram'],facebook_positions:['feed','video_feeds'],instagram_positions:['stream','explore','explore_home']};
  const create=await run('meta_create_adset',{adAccountId:'123',campaignId:'200',name:'FR',currency:'EUR',dailyBudget:10,configuration:{optimization_goal:'LINK_CLICKS',billing_event:'IMPRESSIONS',targeting}});
  expect(create.error).toMatch(/Facebook video feeds.*Instagram Explore feed.*"video_feeds" from targeting.facebook_positions, "explore" from targeting.instagram_positions/);
  expect(create.error).not.toMatch(/"explore_home"/);
  expect((await run('meta_update_adset_configuration',{adAccountId:'123',adSetId:'300',configuration:{targeting:{geo_locations:{countries:['FR']},messenger_positions:['story']}}})).error).toMatch(/Messenger Stories/);
  expect(urls).toHaveLength(0);
 });
 it('are found in creative placement rules too',()=>{
  expect(retiredMetaPlacements({spec:{asset_feed_spec:{asset_customization_rules:[{customization_spec:{publisher_platforms:['facebook'],facebook_positions:['feed','video_feeds']}}]}}}))
   .toEqual([{path:'spec.asset_feed_spec.asset_customization_rules[0].customization_spec.facebook_positions',position:'video_feeds',label:expect.stringMatching(/Facebook video feeds/)}]);
 });
 it('are dropped, and reported, when an old ad set is recreated',()=>{
  const old={publisher_platforms:['facebook','messenger'],facebook_positions:['feed','video_feeds'],messenger_positions:['story'],geo_locations:{countries:['FR']}};
  expect(withoutRetiredPositions(old)).toEqual({targeting:{publisher_platforms:['facebook'],facebook_positions:['feed'],geo_locations:{countries:['FR']}},omitted:['targeting.facebook_positions.video_feeds','targeting.messenger_positions.story']});
  expect(adsetRecreation({name:'FR',campaign_id:'200',targeting:old},{}).targeting).toEqual({publisher_platforms:['facebook'],facebook_positions:['feed'],geo_locations:{countries:['FR']}});
 });
});
