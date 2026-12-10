import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const html = readFileSync(new URL('../src/launcher/app-markup.ts', import.meta.url), 'utf8').match(/String\.raw`([\s\S]*)`;\s*$/)[1].replaceAll('${"script"}', 'script');
const result = {
  id:'d826dbd5-cc98-4c96-8720-591fe840f152',revision:1,approvalHash:'a'.repeat(64),title:'Autumn collection · France',
  brief:'Reach new customers in France with the supplied creative. 20 EUR per platform per day. Create everything paused.',
  intent:'create',activate:false,approvedAt:null,status:'draft',activationAvailable:true,needsContinuation:false,
  assets:[{id:'hero',name:'Autumn collection.png',mimeType:'image/png'}],
  targets:['meta_ads','tiktok_ads','google_ads'].map((platform,i)=>({id:'target'+i,platform,accountId:'TEST-'+i,currency:'EUR',formats:['image'],steps:[
    {id:'campaign',label:platform==='google_ads'?'Create Demand Gen campaign':'Create Autumn campaign',...(platform==='meta_ads'?{tool:'meta_create_campaign'}:{}),phase:'build',status:'pending',arguments:{name:'Autumn collection',dailyBudget:20,targeting:{countries:['FR']}}},
    {id:'ad',label:'Create image ad',...(platform==='meta_ads'?{tool:'meta_create_ad'}:{}),phase:'build',status:'pending',arguments:{headline:'Made for slower days',message:'Discover the autumn collection.',finalUrls:['https://example.com/autumn']}},
    {id:'enable',label:'Activate campaign',phase:'activate',status:'pending',arguments:{status:'ACTIVE'}},
  ]})),
};
const usage=over=>({ads:3,monthlyLimit:500,usedThisPeriod:120,remaining:380,overQuota:false,largeLaunch:false,estimatedMinutes:2,...over});
const soon=new Date(Date.now()+5*60000).toISOString();
const tiktokBatch=(groups,perGroup)=>{const steps=[{id:'campaign',label:'Create TikTok campaign',tool:'tiktok_create_campaign_advanced',phase:'build',status:'pending',arguments:{configuration:{campaign_name:'BF27 TikTok FR',objective_type:'TRAFFIC'}}}];
  for(let g=1;g<=groups;g++){steps.push({id:'g'+g,label:'Create ad group',tool:'tiktok_create_adgroup',phase:'build',status:'pending',arguments:{configuration:{campaign_id:{$ref:'campaign#/result/campaign_id',sample:'1'},adgroup_name:'FR_BF27_TT_AG'+String(g).padStart(2,'0'),location_ids:['3017382']}}});
    for(let k=0;k*20<perGroup;k++){const n=Math.min(20,perGroup-k*20);steps.push({id:'g'+g+'ads'+(k?k+1:''),label:n+' ads in FR_BF27_TT_AG'+g,tool:'tiktok_create_ads',phase:'build',status:'pending',arguments:{configuration:{adgroup_id:{$ref:'g'+g+'#/result/adgroup_id',sample:'1'},creatives:Array.from({length:n},(_,i)=>({ad_name:'FR_BF27_TT_AG'+String(g).padStart(2,'0')+'_AD'+String(k*20+i+1).padStart(2,'0'),ad_format:'SINGLE_IMAGE',image_ids:[{$asset:'hero',field:'nativeId'}],ad_text:'Black Friday, up to 40% off.',landing_page_url:'https://example.com/bf',call_to_action:'SHOP_NOW'}))}}});}}
  return steps;};
const SCENARIOS={base:result,
  under:{...structuredClone(result),usage:usage()},
  over:{...structuredClone(result),usage:usage({usedThisPeriod:498,remaining:2,overQuota:true})},
  large:{...structuredClone(result),id:'a826dbd5-cc98-4c96-8720-591fe840f152',title:'Black Friday · France, every ad group',targets:[{id:'tiktok',platform:'tiktok_ads',accountId:'7990000000000000001',currency:'EUR',formats:['image'],steps:tiktokBatch(11,48).slice(0,-1)}],contract:{budgets:[]},usage:usage({ads:520,monthlyLimit:5000,usedThisPeriod:1200,remaining:3800,largeLaunch:true,estimatedMinutes:34})},
  waiting:(()=>{const v=structuredClone(result);Object.assign(v,{approvedAt:new Date(Date.now()-120000).toISOString(),status:'in_progress',needsContinuation:true});
    v.targets[0].steps.forEach(s=>{if(s.phase!=='activate'){s.status='succeeded';s.result={id:'1202'+s.id.length+'0000417'};}});
    v.targets[1].steps.forEach((s,i)=>{if(s.phase==='activate')return;if(i===0){s.status='succeeded';s.result={campaign_id:'1859330017'};}else Object.assign(s,{status:'waiting',retryAt:soon,error:'The provider refused this request for its rate limit (HTTP 429) before applying anything. Saved progress will resume after '+soon+'.'});});
    v.targets[2].steps[0].status='running';return v;})()};
const AD={dress:'120214587700233',shirts:'120214587700241',trousers:'120214587700249',white:'120214587700313',shorts:'120214587700321'};
SCENARIOS.created=(()=>{
  const adset=(id,name,rid)=>({id,label:'Create ad set '+name,tool:'meta_create_adset',phase:'build',status:'succeeded',result:{id:rid},arguments:{name,campaign_id:{$ref:'campaign#/result/id',sample:'1'},status:'PAUSED',targeting:{geo_locations:{countries:['FR']},age_min:25,age_max:44}}});
  const ad=(key,name,set,head,text,path)=>({id:key,label:'Create ad '+name,tool:'meta_create_ad',phase:'build',status:'succeeded',result:{id:AD[key]},arguments:{name,adset_id:{$ref:set+'#/result/id',sample:'1'},status:'PAUSED',creative:{object_story_spec:{page_id:'104',link_data:{name:head,message:text,link:'https://example.com/'+path,image_hash:{$asset:'hero'},call_to_action:{type:'SHOP_NOW'}}}}}});
  return {...structuredClone(result),id:'c826dbd5-cc98-4c96-8720-591fe840f152',revision:3,title:'Spring linen, France',approvedAt:new Date(Date.now()-600000).toISOString(),status:'created_paused',needsContinuation:false,activate:false,
    assets:[{id:'hero',name:'Spring linen.png',mimeType:'image/png'}],contract:{budgets:[{targetId:'meta',stepId:'campaign',amount:120,currency:'EUR',period:'day'}]},
    targets:[{id:'meta',platform:'meta_ads',accountId:'act_104822917734',currency:'EUR',formats:['image'],steps:[
      {id:'campaign',label:'Create campaign',tool:'meta_create_campaign',phase:'build',status:'succeeded',result:{id:'120214587700010'},arguments:{name:'Spring linen 2027',objective:'OUTCOME_SALES',status:'PAUSED'}},
      adset('women','Women 25-44','120214587700118'),
      ad('dress','Linen dress, sand','women','Spring linen, 20% off','Linen that breathes. The spring collection is here, made in Portugal. Free returns for 30 days.','spring'),
      ad('shirts','Linen shirts, carousel','women','Shirts cut for warm days','Three colours, one weight of linen. Free returns for 30 days.','shirts'),
      ad('trousers','Linen trousers, stone','women','Trousers that stay cool','Wide, light, made to be worn all summer.','trousers'),
      adset('men','Men 25-44','120214587700305'),
      ad('white','Linen shirt, white','men','The white linen shirt','Washed linen, cut a little long. Free returns for 30 days.','white'),
      ad('shorts','Linen shorts, sage','men','Shorts for the first warm days','Sage, sand and navy. Made in Portugal.','shorts')]}]};})();
const MIX={metaA:'120214587700401',metaB:'120214587700409',ttA:'1854909110807906',ttB:'1854909110807914',pin:'549755885175',collection:'549755885183',assetGroup:'6512870443',dgAd:'712004558821'};
SCENARIOS.mixed=(()=>{
  const v=structuredClone(SCENARIOS.created);v.id='e826dbd5-cc98-4c96-8720-591fe840f152';v.title='Spring linen, four platforms';v.contract={budgets:[]};
  const meta=v.targets[0];meta.steps=meta.steps.slice(0,2).concat([
    {id:'dress',label:'Create ad Linen dress, sand',tool:'meta_create_ad',phase:'build',status:'succeeded',result:{id:MIX.metaA},arguments:{name:'Linen dress, sand',adset_id:{$ref:'women#/result/id',sample:'1'},status:'PAUSED',creative:{object_story_spec:{page_id:'104',link_data:{name:'Spring linen, 20% off',message:'Linen that breathes.',link:'https://example.com/spring',image_hash:{$asset:'hero'}}}}}},
    {id:'shirts',label:'Create ad Linen shirts',tool:'meta_create_ad',phase:'build',status:'succeeded',result:{id:MIX.metaB},arguments:{name:'Linen shirts, sky',adset_id:{$ref:'women#/result/id',sample:'1'},status:'PAUSED',creative:{object_story_spec:{page_id:'104',link_data:{name:'Shirts cut for warm days',message:'One weight of linen.',link:'https://example.com/shirts',image_hash:{$asset:'hero'}}}}}}]);
  const tt={id:'tiktok',platform:'tiktok_ads',accountId:'7990000000000000001',currency:'EUR',formats:['video'],steps:[
    {id:'campaign',label:'Create TikTok campaign',tool:'tiktok_create_campaign_advanced',phase:'build',status:'succeeded',result:{result:{campaign_id:'1859330017'}},arguments:{configuration:{campaign_name:'FR_Linen_TT',objective_type:'TRAFFIC'}}},
    {id:'group',label:'Create ad group',tool:'tiktok_create_adgroup',phase:'build',status:'succeeded',result:{result:{adgroup_id:'1859330101'}},arguments:{configuration:{campaign_id:{$ref:'campaign#/result/campaign_id',sample:'1'},adgroup_name:'FR_Linen_TT_25-44',location_ids:['3017382']}}},
    {id:'ads',label:'2 ads in FR_Linen_TT_25-44',tool:'tiktok_create_ads',phase:'build',status:'succeeded',
      result:{result:{ad_ids:[MIX.ttA,MIX.ttB]},verification:{confirmed:true,entities:[{ad_id:MIX.ttA,ad_name:'FR_Linen_TT_Dress'},{ad_id:MIX.ttB,ad_name:'FR_Linen_TT_Shirts'}]}},
      arguments:{configuration:{adgroup_id:{$ref:'group#/result/adgroup_id',sample:'1'},creatives:[
        {ad_name:'FR_Linen_TT_Dress',ad_format:'SINGLE_VIDEO',video_id:{$asset:'hero',field:'nativeId'},ad_text:'Linen that breathes.',landing_page_url:'https://example.com/spring',call_to_action:'SHOP_NOW'},
        {ad_name:'FR_Linen_TT_Shirts',ad_format:'SINGLE_VIDEO',video_id:{$asset:'hero',field:'nativeId'},ad_text:'Shirts cut for warm days.',landing_page_url:'https://example.com/shirts',call_to_action:'SHOP_NOW'}]}}}]};
  const pin=(id,tool,name,rid)=>({id,label:'Create '+name,tool,phase:'build',status:'succeeded',result:{result:{items:[{data:{id:rid}}]}},arguments:{ad_account_id:'549700000000',name,ad_group_id:{$ref:'pgroup#/result/items/0/data/id',sample:'1'},status:'PAUSED'}});
  const pi={id:'pinterest',platform:'pinterest_ads',accountId:'549700000000',currency:'EUR',formats:['image'],steps:[
    {id:'pcampaign',label:'Create campaign',tool:'pinterest_create_campaign',phase:'build',status:'succeeded',result:{result:{items:[{data:{id:'626741512345'}}]}},arguments:{name:'FR_Linen_PIN',objective_type:'CONSIDERATION'}},
    {id:'pgroup',label:'Create ad group',tool:'pinterest_create_adgroup',phase:'build',status:'succeeded',result:{result:{items:[{data:{id:'2680071234567'}}]}},arguments:{name:'FR_Linen_PIN_Home',campaign_id:{$ref:'pcampaign#/result/items/0/data/id',sample:'1'}}},
    pin('pad','pinterest_create_ad','Linen dress, Pin',MIX.pin),
    pin('pcol','pinterest_create_collection_ad','Linen edit, collection',MIX.collection)]};
  const op=(kind,create)=>({kind,create});
  const go={id:'google',platform:'google_ads',accountId:'1112223334',currency:'EUR',formats:['image'],steps:[
    {id:'plan',label:'Apply Google Ads plan',tool:'google_ads_apply_plan',phase:'build',status:'succeeded',
      arguments:{operations:[
        op('campaignBudgetOperation',{resourceName:'customers/1112223334/campaignBudgets/-1',amountMicros:20000000}),
        op('campaignOperation',{resourceName:'customers/1112223334/campaigns/-2',name:'FR_Linen_PMax',advertisingChannelType:'PERFORMANCE_MAX',campaignBudget:'customers/1112223334/campaignBudgets/-1'}),
        op('assetGroupOperation',{resourceName:'customers/1112223334/assetGroups/-3',name:'Linen, all products',campaign:'customers/1112223334/campaigns/-2',finalUrls:['https://example.com/spring']}),
        op('campaignOperation',{resourceName:'customers/1112223334/campaigns/-4',name:'FR_Linen_DemandGen',advertisingChannelType:'DEMAND_GEN'}),
        op('adGroupOperation',{resourceName:'customers/1112223334/adGroups/-5',name:'Linen, lookalikes',campaign:'customers/1112223334/campaigns/-4'}),
        op('adGroupAdOperation',{adGroup:'customers/1112223334/adGroups/-5',ad:{name:'Linen dress, Demand Gen',finalUrls:['https://example.com/spring'],demandGenMultiAssetAd:{headlines:[{text:'Spring linen, 20% off'}]}}})]},
      result:{result:{mutateOperationResponses:[
        {campaignBudgetResult:{resourceName:'customers/1112223334/campaignBudgets/15861105573'}},
        {campaignResult:{resourceName:'customers/1112223334/campaigns/24233967835'}},
        {assetGroupResult:{resourceName:'customers/1112223334/assetGroups/'+MIX.assetGroup}},
        {campaignResult:{resourceName:'customers/1112223334/campaigns/24233967901'}},
        {adGroupResult:{resourceName:'customers/1112223334/adGroups/200298518775'}},
        {adGroupAdResult:{resourceName:'customers/1112223334/adGroupAds/200298518775~'+MIX.dgAd}}]}}}]};
  v.targets=[meta,tt,pi,go];return v;})();
const PIN={image:'687320851543',video:'687320851601',carousel:'687320851619',collection:'687320851627'};
const BF_PIN_1200={url:'https://i.pinimg.com/1200x/b7/40/be/b740be2e52ec8b20c402e7a9d6e73886.jpg',width:1080,height:1920},BF_PIN_564={url:'https://i.pinimg.com/564x/b7/40/be/b740be2e52ec8b20c402e7a9d6e73886.jpg',width:564,height:1002};
const BF_PIN={title:'New in at Northwind Store',description:'The autumn collections have arrived at Northwind Store',link:'https://www.example.com/t/new-collections',domain:'example.com',owner:'northwind',dominantColor:'#927559'};
const PINTEREST_FIXTURES={
  [PIN.image]:{type:'REGULAR',render:{kind:'pin',mediaType:'image',...BF_PIN,image:BF_PIN_1200,images:[]}},
  [PIN.video]:{type:'VIDEO',noPage:true,render:{kind:'pin',mediaType:'video',...BF_PIN,callToAction:'Shop now',image:BF_PIN_564,images:[],video:{cover:BF_PIN_564,durationMs:15000}}},
  [PIN.carousel]:{type:'CAROUSEL',render:{kind:'pin',mediaType:'carousel',...BF_PIN,callToAction:'Shop now',image:BF_PIN_1200,images:[BF_PIN_1200,{url:'https://fixtures.example/pin-card-2.svg',width:1080,height:1920},BF_PIN_564]}},
};
SCENARIOS.pinterest=(()=>{
  const v=structuredClone(SCENARIOS.created);v.id='7826dbd5-cc98-4c96-8720-591fe840f152';v.title='New season, Northwind Store, Pinterest';v.contract={budgets:[]};
  const pin=(id,tool,name,rid)=>({id,label:'Create '+name,tool,phase:'build',status:'succeeded',result:{result:{items:[{data:{id:rid}}]}},arguments:{ad_account_id:'549700000002',name,ad_group_id:{$ref:'pgroup#/result/items/0/data/id',sample:'1'},status:'PAUSED'}});
  v.targets=[{id:'pinterest',platform:'pinterest_ads',accountId:'549700000002',currency:'EUR',formats:['image','video'],steps:[
    {id:'pcampaign',label:'Create campaign',tool:'pinterest_create_campaign',phase:'build',status:'succeeded',result:{result:{items:[{data:{id:'626741519001'}}]}},arguments:{name:'FR_NewSeason_PIN',objective_type:'CONSIDERATION'}},
    {id:'pgroup',label:'Create ad group',tool:'pinterest_create_adgroup',phase:'build',status:'succeeded',result:{result:{items:[{data:{id:'2680071239001'}}]}},arguments:{name:'FR_NewSeason_PIN_Women',campaign_id:{$ref:'pcampaign#/result/items/0/data/id',sample:'1'}}},
    pin('pimage','pinterest_create_ad','New season, image Pin',PIN.image),
    pin('pvideo','pinterest_create_ad','New season, video Pin',PIN.video),
    pin('pcarousel','pinterest_create_ad','New season, carousel',PIN.carousel),
    pin('pcollection','pinterest_create_collection_ad','New season, collection',PIN.collection)]}];
  return v;})();
const SIMG=(id,width,height)=>({url:'https://tpc.googlesyndication.com/simgad/'+id,width,height});
const YT=(id,placement)=>({youtubeId:id,thumbnail:'https://i.ytimg.com/vi/'+id+'/hqdefault.jpg',...(placement?{placement}:{})});
const BF_LOGO=SIMG('1000000000000000001',500,500),BF_LAND=SIMG('1000000000000000002',1200,628),BF_SQUARE=SIMG('1000000000000000003',1200,1200),BF_PORTRAIT=SIMG('1000000000000000004',960,1200);
const BF={pmax:'6700000001',search:'666000000001',video:'719000000001',display:'719000000002',shopping:'719000000003'};
const FIX=n=>({url:'https://fixtures.example/'+n+'.svg'});
const GOOGLE_FIXTURES={
  [BF.pmax]:{render:{kind:'performance_max',name:'Black Friday_November_2026_Top',businessName:'Northwind Store',finalUrl:'https://www.example.com/t/black-friday',displayUrl:'example.com/t/black-friday',callToAction:'Shop now',
    headlines:["Black Friday: up to 50% off",'Express delivery in 48h',"Discounts up to 50%",'Black Friday at Northwind'],
    longHeadlines:["Up to 50% off during Black Friday","Online only: an extra 10% off from 75 EUR on selected items"],
    descriptions:["Black Friday is back, enjoy up to 50% off a selection"],
    logo:BF_LOGO,landscapeLogo:{url:'https://tpc.googlesyndication.com/simgad/1000000000000000001',width:1754,height:439},images:{landscape:[BF_LAND],square:[BF_SQUARE],portrait:[BF_PORTRAIT]},
    videos:['vidAAAAAAA1','vidAAAAAAA2','vidAAAAAAA3','vidAAAAAAA4','vidAAAAAAA5','vidAAAAAAA6'].map(id=>YT(id)),counts:{headlines:12,longHeadlines:5,descriptions:4,images:18,videos:6}}},
  [BF.search]:{type:'RESPONSIVE_SEARCH_AD',render:{kind:'search',adType:'RESPONSIVE_SEARCH_AD',finalUrl:'https://www.example.com/',displayUrl:'example.com/Northwind/Store',
    headlines:['Northwind Store online','Refresh your style','Free delivery from 100 EUR','Express delivery 48h'],longHeadlines:[],
    descriptions:['Shop online with free delivery or click and collect','Discover the latest trends of the season at Northwind Store'],
    images:{landscape:[],square:[],portrait:[]},videos:[],counts:{headlines:4,longHeadlines:0,descriptions:2,images:0,videos:0}}},
  [BF.video]:{type:'DEMAND_GEN_VIDEO_RESPONSIVE_AD',render:{kind:'demand_gen',adType:'DEMAND_GEN_VIDEO_RESPONSIVE_AD',businessName:'Northwind Store',finalUrl:'https://www.example.com/',displayUrl:'example.com',
    headlines:['Your favourites for a style of your own'],longHeadlines:['Your favourites for a style of your own, at Northwind Store'],descriptions:['Discover the new season'],logo:BF_LOGO,
    images:{landscape:[],square:[],portrait:[]},videos:[YT('vidAAAAAAA1','in_stream'),YT('vidAAAAAAA5','shorts'),YT('vidAAAAAAA2','in_feed')],counts:{headlines:1,longHeadlines:1,descriptions:1,images:0,videos:3}}},
  [BF.display]:{type:'RESPONSIVE_DISPLAY_AD',render:{kind:'display',adType:'RESPONSIVE_DISPLAY_AD',businessName:'Northwind Store',finalUrl:'https://www.example.com/t/black-friday',displayUrl:'example.com',callToAction:'Shop now',
    headlines:["Black Friday: up to 50% off"],longHeadlines:["Up to 50% off during Black Friday"],descriptions:["Black Friday is back, enjoy up to 50% off a selection"],logo:BF_LOGO,
    images:{landscape:[BF_LAND],square:[BF_SQUARE],portrait:[]},videos:[],counts:{headlines:1,longHeadlines:1,descriptions:1,images:2,videos:0}}},
  [BF.shopping]:{type:'SHOPPING_PRODUCT_AD',warnings:[{area:'ad_preview',message:'Shopping ads are drawn by Google from the product feed: there is no creative to show.'}]},
  [MIX.assetGroup]:{render:{kind:'performance_max',name:'Linen, all products',businessName:'Maison Lune',finalUrl:'https://example.com/spring',displayUrl:'example.com/spring',callToAction:'Shop now',
    headlines:['Spring linen, 20% off','Made in Portugal','Free returns for 30 days','Linen that breathes'],longHeadlines:['The spring linen collection, made in Portugal'],descriptions:['Linen that breathes. Free returns for 30 days.','Three colours, one weight of linen.'],
    images:{landscape:[FIX('linen-land')],square:[FIX('linen-square')],portrait:[]},videos:[],counts:{headlines:4,longHeadlines:1,descriptions:2,images:2,videos:0}}},
  [MIX.dgAd]:{type:'DEMAND_GEN_MULTI_ASSET_AD',render:{kind:'demand_gen',adType:'DEMAND_GEN_MULTI_ASSET_AD',name:'Linen dress, Demand Gen',businessName:'Maison Lune',finalUrl:'https://example.com/spring',displayUrl:'example.com',callToAction:'Shop now',
    headlines:['Spring linen, 20% off'],longHeadlines:[],descriptions:['Linen that breathes.'],images:{landscape:[FIX('linen-land')],square:[],portrait:[FIX('linen-portrait')]},videos:[],counts:{headlines:1,longHeadlines:0,descriptions:1,images:2,videos:0}}},
};
SCENARIOS.google=(()=>{
  const v=structuredClone(SCENARIOS.created);v.id='9826dbd5-cc98-4c96-8720-591fe840f152';v.title='Black Friday, Northwind Store, Google';v.contract={budgets:[]};
  const C='customers/2223334445/',op=(kind,create)=>({kind,create}),ad=(group,name,body)=>op('adGroupAdOperation',{adGroup:C+'adGroups/'+group,ad:{name,finalUrls:['https://www.example.com/t/black-friday'],...body}});
  const ops=[
    op('campaignOperation',{resourceName:C+'campaigns/-1',name:'FR_BF26_PMax',advertisingChannelType:'PERFORMANCE_MAX'}),
    op('assetGroupOperation',{resourceName:C+'assetGroups/-2',name:'Black Friday_November_2026_Top',campaign:C+'campaigns/-1',finalUrls:['https://www.example.com/t/black-friday']}),
    op('campaignOperation',{resourceName:C+'campaigns/-3',name:'FR_BF26_Search_Brand',advertisingChannelType:'SEARCH'}),
    op('adGroupOperation',{resourceName:C+'adGroups/-4',name:'Brand, exact',campaign:C+'campaigns/-3'}),
    ad(-4,'RSA Brand',{responsiveSearchAd:{headlines:[{text:'Northwind Store online'}]}}),
    op('campaignOperation',{resourceName:C+'campaigns/-5',name:'FR_BF26_DemandGen',advertisingChannelType:'DEMAND_GEN'}),
    op('adGroupOperation',{resourceName:C+'adGroups/-6',name:'Style, video',campaign:C+'campaigns/-5'}),
    ad(-6,'Favourites, video',{demandGenVideoResponsiveAd:{headlines:[{text:'Your favourites for a style of your own'}]}}),
    op('campaignOperation',{resourceName:C+'campaigns/-7',name:'FR_BF26_Display_Retargeting',advertisingChannelType:'DISPLAY'}),
    op('adGroupOperation',{resourceName:C+'adGroups/-8',name:'Visitors 30 days',campaign:C+'campaigns/-7'}),
    ad(-8,'Black Friday, responsive display',{responsiveDisplayAd:{headlines:[{text:"Black Friday: up to 50% off"}]}}),
    op('campaignOperation',{resourceName:C+'campaigns/-9',name:'FR_BF26_Shopping',advertisingChannelType:'SHOPPING'}),
    op('adGroupOperation',{resourceName:C+'adGroups/-10',name:'All products',campaign:C+'campaigns/-9'}),
    ad(-10,'Black Friday products',{shoppingProductAd:{}})];
  const ids={1:'campaigns/24233967001',2:'assetGroups/'+BF.pmax,3:'campaigns/24233967002',4:'adGroups/200298510001',5:'adGroupAds/200298510001~'+BF.search,6:'campaigns/24233967003',7:'adGroups/200298510002',8:'adGroupAds/200298510002~'+BF.video,9:'campaigns/24233967004',10:'adGroups/200298510003',11:'adGroupAds/200298510003~'+BF.display,12:'campaigns/24233967005',13:'adGroups/200298510004',14:'adGroupAds/200298510004~'+BF.shopping};
  v.targets=[{id:'google',platform:'google_ads',accountId:'2223334445',currency:'EUR',formats:['image','video'],steps:[{id:'plan',label:'Apply Google Ads plan',tool:'google_ads_apply_plan',phase:'build',status:'succeeded',arguments:{operations:ops},
    result:{result:{mutateOperationResponses:ops.map((o,i)=>({[o.kind.replace('Operation','Result')]:{resourceName:C+ids[i+1]}}))}}}]}];
  return v;})();
const STUB=(f,d,cookies)=>{const story=f==='INSTAGRAM_STORY',ig=f==='INSTAGRAM_STANDARD';
  const head='<div style="display:flex;align-items:center;gap:8px;padding:12px 12px 8px"><span style="display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:#2b2a27;color:#f1ebe2;font-weight:700;font-size:12px">ML</span><span style="flex:1"><b style="display:block;font-size:14px">'+(ig||story?'maisonlune':'Maison Lune')+'</b><span style="color:#65676b;font-size:12px">Sponsored</span></span></div>';
  const media='<div style="height:'+(story?'567px':ig?'320px':'175px')+';background:linear-gradient(150deg,#eee4d6,#d9c6ae 55%,#c2a888)"></div>';
  const body=story?'<div style="position:relative;height:567px;overflow:hidden">'+media+'<div style="position:absolute;inset:0 0 auto;color:#fff">'+head.replace('#65676b','#fff')+'</div><div style="position:absolute;left:50%;bottom:28px;transform:translateX(-50%);padding:9px 18px;border-radius:20px;background:#fff;font-weight:600;font-size:14px">Shop now</div></div>'
    :head+(ig?'':'<p style="margin:0 12px 10px;font-size:14px;line-height:19px">Linen that breathes. The spring collection is here, made in Portugal.</p>')+media+'<div style="display:flex;align-items:center;gap:10px;padding:10px 12px;background:'+(ig?'#fff':'#f0f2f5')+'"><span style="flex:1;font-weight:700;font-size:15px">'+(ig?'Shop now':'Spring linen, 20% off')+'</span><span style="padding:9px 12px;border-radius:6px;background:#e2e5e9;font-weight:700;font-size:14px">'+(ig?'&#8250;':'Shop now')+'</span></div>'+(ig?'<p style="margin:0;padding:10px 12px 14px;font-size:14px"><b>maisonlune</b> Linen that breathes.</p>':'<div style="display:flex;justify-content:space-around;padding:10px 12px 12px;border-top:1px solid #e4e6eb;color:#65676b;font-weight:500;font-size:14px"><span>Like</span><span>Comment</span><span>Share</span></div>');
  const dialog=cookies?'<div id="cookies" style="position:fixed;inset:24px 12px auto;padding:20px 18px;background:#fff;border-radius:8px;box-shadow:0 4px 24px rgba(0,0,0,.25)"><h1 style="margin:0 0 10px;font-size:21px;line-height:1.15">Allow the use of cookies by Facebook on this browser?</h1><p style="margin:0 0 14px;font-size:14px;line-height:1.4">We use cookies and similar technologies to help provide and improve content on Meta Products.</p><button onclick="document.getElementById(\'cookies\').remove()" style="width:100%;padding:9px;border:0;border-radius:6px;background:#e4e6eb;font-weight:600">Decline optional cookies</button></div>':'';
  return '<!doctype html><html><body data-ad="'+d+'" style="margin:0;background:#fff;font-family:Helvetica Neue,Helvetica,Arial,sans-serif;color:#050505"><div style="background:#fff;overflow:hidden">'+body+'</div>'+dialog+'</body></html>';};
const TT_STUB=d=>'<!doctype html><html><head><meta charset="utf-8"></head><body data-ad="'+d+'" style="margin:0;background:#fff;font-family:Helvetica Neue,Arial,sans-serif;color:#161823"><div style="display:flex;gap:6px;padding:10px 12px;font-size:12px"><span style="padding:5px 9px;border-radius:4px;background:#f1f1f2">Video 1</span><span style="padding:5px 9px;border-radius:4px;background:#f1f1f2">TikTok</span><span style="padding:5px 9px;border-radius:4px;background:#f1f1f2">In feed</span></div><div style="position:relative;width:300px;height:720px;margin:8px auto 0;border-radius:28px;background:linear-gradient(160deg,#d9c6ae,#8f7a62);overflow:hidden"><div style="position:absolute;left:14px;right:70px;bottom:28px;color:#fff;font-size:13px;line-height:18px"><b>maisonlune</b> · Sponsored<br>Linen that breathes.<div style="margin-top:10px;padding:8px;border-radius:4px;background:#fe2c55;text-align:center;font-weight:600">Shop now</div></div></div><div style="margin:20px 12px 0;font-size:12px">00:00 / 00:13</div></body></html>';
const PIN_STUB=d=>'<!doctype html><html><head><meta charset="utf-8"></head><body data-ad="'+d+'" style="margin:0;background:#fff;font-family:Helvetica Neue,Arial,sans-serif;color:#111"><div style="width:250px;margin:16px auto"><div style="height:375px;border-radius:16px;background:linear-gradient(150deg,#eee4d6,#d9c6ae 55%,#c2a888)"></div><p style="margin:8px 4px 0;font-weight:600;font-size:14px">Spring linen, 20% off</p><p style="margin:4px;font-size:12px;color:#5f5f5f">Promoted by <b>Maison Lune</b></p></div></body></html>';
const LINEN='<svg xmlns="http://www.w3.org/2000/svg" width="540" height="540"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#eee4d6"/><stop offset=".55" stop-color="#d9c6ae"/><stop offset="1" stop-color="#c2a888"/></linearGradient></defs><rect width="540" height="540" fill="url(#g)"/></svg>';
function previewHost(m,reply){
  const args=m.params.arguments,id=args.adId,labels={MOBILE_FEED_STANDARD:'Facebook Feed',INSTAGRAM_STANDARD:'Instagram Feed',INSTAGRAM_STORY:'Instagram Stories'},size={MOBILE_FEED_STANDARD:[335,450],INSTAGRAM_STANDARD:[320,525],INSTAGRAM_STORY:[320,567]};
  window.previewSeq=(window.previewSeq||0)+1;const n=window.previewSeq;
  const respond=()=>{
    if(window.previewFail&&window.previewFail[id]){window.previewFail[id]--;reply({structuredContent:{ad:{id:id},adAccountId:args.adAccountId,previews:[],count:0,warnings:[{area:'ad_preview',message:'Meta could not build a preview for this ad right now.',suggestion:'Try again in a minute.'}],limitations:[]}});return;}
    const warn=window.storyWarn===id,previews=args.formats.filter(f=>!(warn&&f==='INSTAGRAM_STORY')).map(f=>({format:f,label:labels[f],url:'https://www.facebook.com/ads/api/preview_iframe.php?d='+id+'&f='+f+'&t='+n,width:size[f][0],height:size[f][1]}));
    const body={ad:{id:id,effectiveStatus:'CAMPAIGN_PAUSED'},adAccountId:args.adAccountId,...(window.metaRender?{render:window.metaRender}:{}),previews:previews,count:previews.length,warnings:warn?[{area:'ad_preview_INSTAGRAM_STORY',message:'This creative is not eligible for this placement.'}]:[],limitations:[]};
    reply(n%2?{structuredContent:body}:{structuredContent:{result:body}});
  };
  if(window.holdPreview>0){window.holdPreview--;(window.heldPreviews=window.heldPreviews||[]).push(respond);}else respond();
}
function otherPreviewHost(m,reply){
  const name=m.params.name,args=m.params.arguments;window.previewSeq=(window.previewSeq||0)+1;const n=window.previewSeq,days=d=>new Date(Date.now()+d*86400000).toISOString();
  if(name==='tiktok_get_ad_preview'){const body={ad:{id:args.adId,kind:'regular'},adAccountId:args.advertiserId,...(window.ttRender?{render:window.ttRender}:{}),previews:[{format:'TIKTOK_FEED',label:'TikTok feed',url:'https://ads.tiktok.com/ad_preview_tool?ad_preview_id='+args.adId+'x'+n,frameable:true,expiresAt:days(30)}],count:1,tips:['The resolution should be 1280*720 at least.'],warnings:[],limitations:[]};
    reply({content:[{type:'text',text:JSON.stringify(body)}]});return;}
  if(name==='pinterest_get_ad_preview'){const col=args.adId===window.collectionAd||args.adId===window.pinCollection,pr=window.pinterestFixtures[args.adId];
    if(pr&&!col){const previews=pr.noPage?[]:[{format:'PINTEREST_FEED',label:'Pinterest feed',url:'https://ads.pinterest.com/ad-preview/'+args.adId+'x'+n+'/',frameable:true,expiresAt:days(7)}];
      reply({structuredContent:{ad:{id:args.adId,creativeType:pr.type,status:'PAUSED'},adAccountId:args.adAccountId,render:pr.render,previews,count:previews.length,warnings:[],limitations:["render holds the Pin's own image, title, description and link, ready to draw; Pinterest's preview page can lack the image or the advertiser name for some Pins."]}});return;}
    const body=col?{ad:{id:args.adId,creativeType:'COLLECTION',status:'PAUSED'},adAccountId:args.adAccountId,previews:[],count:0,warnings:[{area:'ad_preview',message:'Pinterest does not preview collection ads.',suggestion:'Check this ad in Pinterest Ads Manager.'}],limitations:[]}
      :{ad:{id:args.adId,creativeType:'REGULAR',status:'PAUSED'},adAccountId:args.adAccountId,previews:[{format:'PINTEREST_FEED',label:'Pinterest feed',url:'https://ads.pinterest.com/ad-preview/'+args.adId+'x'+n+'/',frameable:true,expiresAt:days(7)}],count:1,warnings:[],limitations:[]};
    reply({structuredContent:body});return;}
  const g=window.googleFixtures[args.assetGroupId||args.adId],group=!!args.assetGroupId;
  const previews=group&&g&&g.render?[{format:'GOOGLE_PMAX',label:'Google surfaces',url:'https://ads.google.com/aw_cm/ExternalPreview?ocid=1&pt='+args.assetGroupId+'x'+n,frameable:false,expiresAt:days(14)}]:[];
  const body=!g?{previews:[],count:0,warnings:[{area:'ad_preview',message:'This ad was not found in this account.',suggestion:'Pass the account that owns the ad.'}]}
    :{...(group?{assetGroup:{id:args.assetGroupId,name:g.render&&g.render.name}}:{ad:{id:args.adId,type:g.type,name:g.render&&g.render.name}}),adAccountId:args.customerId,...(g.render?{render:g.render}:{}),previews,count:previews.length,warnings:g.warnings||[],limitations:g.render?["render holds the ad's own assets; Google combines them differently on each surface, so a drawing shows one plausible combination, not every one."]:[]};
  const respond=()=>reply({structuredContent:{result:body}});
  if(window.holdGoogle>0){window.holdGoogle--;(window.heldGoogle=window.heldGoogle||[]).push(respond);}else respond();
}
const SOLO_WS={id:'ws_solo',name:'Northwind Store',permission:'write'};
const FB_PIC=(n,w,h)=>({url:'https://scontent.xx.fbcdn.net/v/'+n+'.jpg',width:w,height:h});
const SOLO_META_RENDER={kind:'meta',mediaType:'image',page:{name:'Northwind Store'},instagram:{username:'northwind'},primaryText:'Browse our holiday selection.',headline:'Holidays at Northwind Store',link:'https://www.example.com/h/holidays',domain:'example.com',callToAction:'Shop now',feed:{kind:'image',image:FB_PIC('holiday-feed',1080,1080)},vertical:{kind:'image',image:FB_PIC('holiday-story',1080,1920)},cards:[],variants:{primaryTexts:['Browse our holiday selection.','Explore the best gift ideas.'],headlines:['Holidays at Northwind Store','Holiday gift ideas'],descriptions:[],media:2}};
const SOLO_TT_RENDER={kind:'tiktok',mediaType:'video',identity:{displayName:'NorthwindStore',username:'northwind'},text:'Black Friday early access, up to 50% off.',texts:['Black Friday early access, up to 50% off.','Find the brands you love.'],link:'https://www.example.com/t/black-friday',domain:'example.com',cover:{url:'https://p16-sign.tiktokcdn.com/cover-solo.jpeg',width:1080,height:1920},video:{url:'https://v16.tiktokcdn.com/video/solo-expired.mp4',durationSeconds:33},images:[],variants:{texts:2,media:5}};
const META_SOLO='120200000000002',TT_SOLO='1880000000000003',BF_MISSING='719271199999';
const metaPreview=formats=>({ad:{id:META_SOLO,name:'prosp_link-ad_static_holiday_tree',effectiveStatus:'ACTIVE'},adAccountId:'act_100000000000003',render:SOLO_META_RENDER,
  previews:formats.map(f=>({format:f,label:{MOBILE_FEED_STANDARD:'Facebook Feed',INSTAGRAM_STANDARD:'Instagram Feed',INSTAGRAM_STORY:'Instagram Stories'}[f],url:'https://www.facebook.com/ads/api/preview_iframe.php?d='+META_SOLO+'&f='+f+'&t=0',width:335,height:450})),count:formats.length,warnings:[],limitations:[]});
const solo=(platform,accountId,ad,tool,args,preview)=>({adPreview:{platform,accountId,workspaceId:SOLO_WS.id,ad,previewTool:{name:tool,arguments:args},preview},workspace:SOLO_WS});
const SOLO_G=GOOGLE_FIXTURES[BF.pmax],SOLO_P=PINTEREST_FIXTURES[PIN.image],inDays=d=>new Date(Date.now()+d*86400000).toISOString();
Object.assign(SCENARIOS,{
  'solo-google':solo('google_ads','2223334445',{id:BF.pmax,kind:'assetGroup',name:'Black Friday_November_2026_Top',campaignName:'North - PMAX - Main - Top',status:'ENABLED'},'google_ads_get_ad_preview',{customerId:'2223334445',assetGroupId:BF.pmax},
    {assetGroup:{id:BF.pmax,name:SOLO_G.render.name},adAccountId:'2223334445',render:SOLO_G.render,previews:[{format:'GOOGLE_PMAX',label:'Google surfaces',url:'https://ads.google.com/aw_cm/ExternalPreview?ocid=1&pt='+BF.pmax+'x0',frameable:false,expiresAt:inDays(14)}],count:1,warnings:[],limitations:[]}),
  'solo-meta':solo('meta_ads','act_100000000000003',{id:META_SOLO,kind:'ad',name:'prosp_link-ad_static_holiday_tree',campaignName:'ASC_WEB&APP_Holiday',status:'ACTIVE'},'meta_get_ad_preview',{adAccountId:'act_100000000000003',adId:META_SOLO,formats:['MOBILE_FEED_STANDARD']},metaPreview(['MOBILE_FEED_STANDARD'])),
  'solo-tiktok':solo('tiktok_ads','7990000000000000002',{id:TT_SOLO,kind:'ad',name:'video_ugc_creator_early-blackfriday',campaignName:'Prospecting_Video',status:'ENABLE'},'tiktok_get_ad_preview',{advertiserId:'7990000000000000002',adId:TT_SOLO},
    {ad:{id:TT_SOLO,kind:'smart_plus'},adAccountId:'7990000000000000002',render:SOLO_TT_RENDER,previews:[{format:'TIKTOK_FEED',label:'TikTok feed',url:'https://ads.tiktok.com/ad_preview_tool?ad_preview_id='+TT_SOLO+'x0',frameable:true,expiresAt:inDays(30)}],count:1,tips:[],warnings:[],limitations:[]}),
  'solo-pinterest':solo('pinterest_ads','549700000002',{id:PIN.image,kind:'ad',name:'prosp_link-ad_static_look-women-second-skin',campaignName:'Prospecting_NewSeason',status:'PAUSED'},'pinterest_get_ad_preview',{adAccountId:'549700000002',adId:PIN.image},
    {ad:{id:PIN.image,creativeType:'REGULAR',status:'PAUSED'},adAccountId:'549700000002',render:SOLO_P.render,previews:[{format:'PINTEREST_FEED',label:'Pinterest feed',url:'https://ads.pinterest.com/ad-preview/'+PIN.image+'x0/',frameable:true,expiresAt:inDays(7)}],count:1,warnings:[],limitations:[]}),
  'solo-missing':solo('google_ads','2223334445',{id:BF_MISSING,kind:'ad'},'google_ads_get_ad_preview',{customerId:'2223334445',adId:BF_MISSING},
    {previews:[],count:0,warnings:[{area:'ad_preview',message:'This ad was not found in this account.',suggestion:'Pass the account that owns the ad.'}]}),
});
const scriptJSON = x => JSON.stringify(x).replaceAll('<','\\u003c');
const server = createServer((req,res)=>{const q=new URL(req.url,'http://x').searchParams,pick=SCENARIOS[q.get('s')||'base'],theme=q.get('theme')==='dark'?'dark':'light',opener=q.get('tool');
const hostName=q.get('host')==='copilot'?'Microsoft 365 Copilot':'test-host',max=Number(q.get('max'))||0,display=q.get('display')==='fullscreen'?'fullscreen':'inline';
const doc=q.get('noframes')==='1'?html.replace('<head>','<head><meta http-equiv="Content-Security-Policy" content="frame-src \'none\'">'):html;res.setHeader('content-type','text/html; charset=utf-8');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:${theme==='dark'?'#262624':'#f5f5f5'}}iframe{width:100%;border:0;display:block;height:1000px}</style><script>
window.received=[];window.saved=${scriptJSON(pick)};window.fresh=${scriptJSON(pick)};window.hold=false;window.fail=false;
window.deliver=()=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:saved,_meta:{launcherMedia:[{id:'hero',url:'https://fixtures.example/hero.svg'}]}}},'*');
addEventListener('message',event=>{const m=event.data;if(!m||m.jsonrpc!=='2.0')return;received.push(m);const reply=result=>event.source.postMessage({jsonrpc:'2.0',id:m.id,result},'*');
if(m.method==='ui/initialize')reply({hostInfo:{name:${JSON.stringify(hostName)}},hostCapabilities:window.noTools?{}:{serverTools:{},message:{text:{}},updateModelContext:${q.get('ctx')==='1'?'{structuredContent:{}}':'{}'},openLinks:{}},hostContext:{theme:'${theme}',displayMode:'${display}'${max?`,containerDimensions:{maxHeight:${max}}`:''}${opener?`,toolInfo:{id:'call-1',tool:{name:${JSON.stringify(opener)},inputSchema:{type:'object'}}}`:''}}});
if(m.method==='ui/notifications/initialized')deliver();
if(m.method==='ui/notifications/size-changed')document.querySelector('iframe').style.height=m.params.height+'px';
if(m.method==='ui/message'||m.method==='ui/update-model-context'||m.method==='ui/open-link')reply({});
if(m.method==='tools/call'&&m.params.name==='meta_get_ad_preview'){previewHost(m,reply);return;}
if(m.method==='tools/call'&&['tiktok_get_ad_preview','pinterest_get_ad_preview','google_ads_get_ad_preview'].includes(m.params.name)){otherPreviewHost(m,reply);return;}
if(m.method==='tools/call'){
const respond=()=>{if(window.fail){reply({isError:true,content:[{type:'text',text:'Account selection was revoked. No provider call was made.'}]});return;}
const name=m.params.name,args=m.params.arguments;
if(name==='set_campaign_launch_activation'){saved.activate=args.activate;saved.revision++;saved.approvalHash='b'.repeat(64);}
if(name==='set_campaign_launch_destination'){if(window.refuseDestination){reply({isError:true,content:[{type:'text',text:'Ad set step target0/adset: no advertisable app was found for this account. Choose the app and set its promoted_object.'}]});return;}saved.targets.find(t=>t.id===args.targetId).destination=args.destination;saved.revision++;saved.approvalHash='d'.repeat(64);}
if(name==='publish_campaign_launch'){saved.approvedAt=new Date().toISOString();saved.status=saved.activate?'activation_submitted':'created_paused';saved.targets.forEach(t=>t.steps.forEach(s=>{if(saved.activate||s.phase!=='activate')s.status='succeeded';}));}
reply({structuredContent:saved,content:[{type:'text',text:JSON.stringify(saved)}]});};if(window.hold)window.release=respond;else respond();}
});${previewHost.toString()}${otherPreviewHost.toString()}window.collectionAd=${JSON.stringify(MIX.collection)};window.googleFixtures=${scriptJSON(GOOGLE_FIXTURES)};window.pinterestFixtures=${scriptJSON(PINTEREST_FIXTURES)};window.pinCollection=${JSON.stringify(PIN.collection)};</script><iframe title="Campaign Launcher" sandbox="allow-scripts allow-same-origin"></iframe><script>document.querySelector('iframe').srcdoc=${scriptJSON(doc)};</script>`);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const HERO='<svg xmlns="http://www.w3.org/2000/svg" width="540" height="720"><rect width="540" height="720" fill="#d4d9c7"/><circle cx="385" cy="275" r="150" fill="#9ba888"/><path d="M130 260H370L400 580H100Z" fill="#455d47"/><text x="42" y="75" font-family="Georgia" font-size="48" fill="#263c28">Autumn edit</text><text x="42" y="680" font-family="Arial" font-size="19" fill="#263c28">DEMONSTRATION CREATIVE</text></svg>';
const output=resolve(process.env.LAUNCHER_QA_OUTPUT||'/tmp/getmcpads-launcher-qa');mkdirSync(output,{recursive:true});
let browser;
try {
  browser=await chromium.launch({headless:true,channel:'chrome'});
  const page=await browser.newPage({viewport:{width:820,height:1050}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://fixtures.example/**',r=>r.fulfill({contentType:'image/svg+xml',body:HERO}));
  const url=`http://127.0.0.1:${server.address().port}`;
  await page.goto(url);const frame=page.frameLocator('iframe');await frame.locator('#title').waitFor();
  assert.equal(await frame.locator('#activation').isChecked(),false);
  assert.equal(await frame.locator('.platform').count(),3);
  assert.deepEqual(await frame.locator('.platform').first().locator('.role').allInnerTexts(),['Campaign','Ad','Destination']);
  assert.equal(await frame.locator('input[data-destination]').count(),1);
  assert.equal(await frame.locator('.platform').first().locator('input[data-destination="target0"]').isChecked(),false);
  assert.match(await frame.locator('#targets').innerText(),/Made for slower days/);
  assert.equal(await frame.locator('#publish').innerText(),'Approve and create paused');
  assert.equal(await page.evaluate(()=>received.filter(x=>x.method==='tools/call').length),0);
  await page.screenshot({path:resolve(output,'proposal-desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:900});
  assert.equal(await frame.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
  await page.screenshot({path:resolve(output,'proposal-mobile.png'),fullPage:true});
  await page.evaluate(()=>window.hold=true);
  await frame.locator('#publish').click();
  assert.equal(await frame.locator('#publish').isDisabled(),true);
  await page.waitForFunction(()=>typeof release==='function');await page.evaluate(()=>{hold=false;release();});
  await frame.locator('#status').filter({hasText:'Created paused'}).waitFor();
  assert.equal(await page.evaluate(()=>received.filter(x=>x.method==='tools/call'&&x.params.name==='publish_campaign_launch').length),1);
  const approved=await page.evaluate(()=>received.find(x=>x.method==='tools/call'&&x.params.name==='publish_campaign_launch').params.arguments);
  assert.deepEqual(approved,{id:result.id,revision:1,approvalHash:'a'.repeat(64),confirm:true});
  await page.evaluate(()=>{saved=structuredClone(fresh);saved.id='f826dbd5-cc98-4c96-8720-591fe840f152';saved.title='Autumn collection · France, second wave';deliver();});
  await frame.locator('#status').filter({hasText:'Proposal'}).waitFor();
  assert.equal(await frame.locator('#activation').isChecked(),false);
  await page.evaluate(()=>window.fail=true);await frame.locator('#activation').click();
  await frame.locator('#notice').filter({hasText:'Account selection was revoked'}).waitFor();
  assert.equal(await frame.locator('#activation').isChecked(),false);
  assert.match(await frame.locator('#sum').innerText(),/Nothing goes live/);
  await page.evaluate(()=>window.fail=false);
  const destination=frame.locator('input[data-destination="target0"]');
  await page.evaluate(()=>window.refuseDestination=true);await destination.click();
  await frame.locator('#notice').filter({hasText:'no advertisable app'}).waitFor();
  assert.equal(await destination.isChecked(),false);assert.equal(await destination.isDisabled(),false);
  await page.evaluate(()=>window.refuseDestination=false);await destination.focus();await page.keyboard.press('Space');
  await frame.locator('#notice').filter({hasText:'Website and app saved as revision 2'}).waitFor();
  assert.equal(await destination.isChecked(),true);
  assert.equal(await destination.evaluate(e=>document.activeElement===e),true);
  const chosen=await page.evaluate(()=>received.filter(x=>x.method==='tools/call'&&x.params.name==='set_campaign_launch_destination').at(-1).params.arguments);
  assert.deepEqual(chosen,{id:'f826dbd5-cc98-4c96-8720-591fe840f152',revision:1,approvalHash:'a'.repeat(64),targetId:'target0',destination:'web_and_app'});
  await page.screenshot({path:resolve(output,'destination-chosen.png'),fullPage:true});
  await frame.locator('#activation').check();await frame.locator('#notice').filter({hasText:'Activation choice saved'}).waitFor();
  await frame.locator('#publish').click();await frame.locator('#status').filter({hasText:'Activation submitted'}).waitFor();
  const second=await page.evaluate(()=>received.filter(x=>x.method==='tools/call'&&x.params.name==='publish_campaign_launch').at(-1).params.arguments);
  assert.equal(second.revision,3);assert.equal(second.approvalHash,'b'.repeat(64));
  assert.equal(await frame.locator('input[data-destination]').count(),0);
  assert.match(await frame.locator('.platform').first().locator('.acct').innerText(),/Website and app/);
  await page.screenshot({path:resolve(output,'destination-approved.png'),fullPage:true});
  await frame.locator('#pause').click();await page.waitForFunction(()=>received.some(x=>x.method==='ui/message'));
  assert.match(await page.evaluate(()=>received.find(x=>x.method==='ui/message').params.content[0].text),/Prepare a pause proposal/);
  await page.evaluate(()=>window.fail=true);await frame.locator('#reload').click();await frame.locator('#notice').filter({hasText:'Account selection was revoked'}).waitFor();
  assert.equal(await frame.locator('#status').innerText(),'Activation submitted');
  await page.reload();await frame.locator('#title').waitFor();
  await frame.locator('body').evaluate(()=>window.dispatchEvent(new MessageEvent('message',{source:window,data:{jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:{id:'forged',title:'Forged'}}}})));
  assert.equal(await frame.locator('#title').innerText(),result.title);
  const fallback=await browser.newPage();await fallback.addInitScript(()=>window.noTools=true);await fallback.goto(url);
  const noTools=fallback.frameLocator('iframe');await noTools.locator('#title').waitFor();await noTools.locator('#publish').click();
  await noTools.locator('#fallback').waitFor();assert.match(await noTools.locator('#fallback').inputValue(),/publish_campaign_launch/);
  const open=async(s,theme='light',width=820)=>{const p=await browser.newPage({viewport:{width,height:1050}});p.on('pageerror',e=>errors.push(s+': '+e.message));await p.route('https://fixtures.example/**',r=>r.fulfill({contentType:'image/svg+xml',body:HERO}));await p.goto(`${url}/?s=${s}&theme=${theme}`);const f=p.frameLocator('iframe');await f.locator('#title').waitFor();await p.waitForTimeout(600);return {p,f};};
  const calls=(p,name)=>p.evaluate(n=>received.filter(x=>x.method==='tools/call'&&x.params.name===n).map(x=>x.params.arguments),name);
  for(const theme of ['light','dark'])for(const width of [820,390]){
    const tag=`${theme}-${width}`;
    {const {p,f}=await open('under',theme,width);
      assert.equal(await f.locator('#sum .quota').innerText(),'Uses 3 of the 380 ads left this month · About 2 minutes to create');
      assert.equal(await f.locator('#publish').isVisible(),true);
      assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
      await p.screenshot({path:resolve(output,`usage-under-${tag}.png`),fullPage:true});await p.close();}
    {const {p,f}=await open('over',theme,width);
      assert.equal(await f.locator('#sum .quota').innerText(),"Only 2 of this month's 500 ads are left. Remove 1 to approve it.");
      assert.equal(await f.locator('#publish').isHidden(),true,'No Approve the quota would refuse');
      assert.equal(await f.locator('#reduce').innerText(),'Reduce in chat');
      await p.screenshot({path:resolve(output,`usage-over-${tag}.png`),fullPage:true});
      await f.locator('#reduce').click();await p.waitForFunction(()=>received.some(x=>x.method==='ui/message'));
      assert.match(await p.evaluate(()=>received.find(x=>x.method==='ui/message').params.content[0].text),/to 2 ads or fewer/);
      assert.deepEqual(await calls(p,'publish_campaign_launch'),[]);await p.close();}
    {const {p,f}=await open('waiting',theme,width);
      assert.match(await f.locator('#sum').innerText(),/Waiting for TikTok: resumes at \d/);
      assert.equal(await f.locator('#targets .issue').count(),0,'A wait is never shown as a refusal');
      const tt=f.locator('.platform').nth(1);
      assert.match(await tt.locator('.state').first().innerText(),/Created/);
      assert.match(await tt.locator('.row').nth(1).locator('.state').innerText(),/Waiting for TikTok\s*Resumes at \d/);
      assert.equal(await tt.locator('.row').nth(1).locator('.dot').getAttribute('data-s'),'waiting');
      await p.screenshot({path:resolve(output,`waiting-${tag}.png`),fullPage:true});await p.close();}
  }
  {const {p,f}=await open('large');
    assert.equal(await f.locator('[data-row-key]').count(),1+11+520,'Every ad of every TikTok batch is a line');
    assert.equal(await f.locator('[data-row-key]:visible').count(),1+11+33);
    assert.equal(await f.locator('.fold').count(),11);
    assert.equal(await f.locator('.fold').first().innerText(),'Show 45 more ads');
    await f.locator('.fold').first().scrollIntoViewIfNeeded();await p.screenshot({path:resolve(output,'large-folded-light-820.png')});
    await f.locator('.fold').first().click();
    assert.equal(await f.locator('.fold').first().innerText(),'Show fewer ads');
    assert.equal(await f.locator('.fold').first().evaluate(e=>document.activeElement===e&&e.getAttribute('aria-expanded')==='true'),true);
    assert.equal(await f.locator('[data-row-key]:visible').count(),1+11+33+45);
    await p.screenshot({path:resolve(output,'large-tree-light-820.png'),clip:{x:0,y:0,width:820,height:1050}});
    await f.locator('.fold').first().click();
    assert.equal(await f.locator('#intro').innerText(),'TikTok · 520 ads · Revision 1');
    assert.equal(await f.locator('#sum .quota').innerText(),'Uses 520 of the 3,800 ads left this month · About 34 minutes to create');
    await f.locator('#publish').click();
    await f.locator('#confirm-count').waitFor();
    assert.equal(await f.locator('#confirm-count').evaluate(e=>document.activeElement===e),true,'The field takes the focus');
    assert.deepEqual(await calls(p,'publish_campaign_launch'),[],'The first press only asks');
    assert.equal(await f.locator('#publish').isDisabled(),true);
    await f.locator('#approval').screenshot({path:resolve(output,'large-confirm-light-820.png')});
    await f.locator('#confirm-count').fill('502');assert.equal(await f.locator('#publish').isDisabled(),true);
    await p.keyboard.press('Escape');await f.locator('#confirm-count').waitFor({state:'detached'});
    assert.equal(await f.locator('#publish').innerText(),'Approve and create paused');
    await f.locator('#publish').click();await f.locator('#confirm-count').fill('520');await p.keyboard.press('Enter');
    await f.locator('#status').filter({hasText:'Created paused'}).waitFor();
    const [approved]=await calls(p,'publish_campaign_launch');
    assert.equal(approved.confirmAdCount,520);assert.equal(approved.confirm,true);
    await p.close();}
  for(const width of [390]){const {p,f}=await open('large','dark',width);await f.locator('#publish').click();await f.locator('#confirm-count').fill('52');
    assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    await p.waitForTimeout(300);await f.locator('#approval').screenshot({path:resolve(output,`large-confirm-dark-${width}.png`)});await p.close();}
  {const {p,f}=await open('large');await f.locator('#publish').click();await f.locator('#confirm-count').fill('52');
    await p.evaluate(()=>{saved.usage={...saved.usage,usedThisPeriod:4900,remaining:100,overQuota:true};deliver();});
    await f.locator('#confirm-count').waitFor({state:'detached'});
    assert.equal(await f.locator('#uncount').isHidden(),true,'No Cancel without the count');
    assert.equal(await f.locator('#publish').isHidden(),true);
    assert.equal(await f.locator('#reduce').evaluate(e=>document.activeElement===e),true,'The focus lands on Reduce in chat');
    await p.keyboard.press('Tab');assert.notEqual(await f.locator('body').evaluate(()=>document.activeElement.id),'uncount');
    await f.locator('#reduce').focus();
    await p.evaluate(()=>{saved.usage={...saved.usage,usedThisPeriod:5000,remaining:0};deliver();});
    await f.locator('#reduce').waitFor({state:'hidden'});
    assert.equal(await f.locator('#sum').evaluate(e=>document.activeElement===e),true,'Then on the summary, which says why');
    await f.locator('#approval').screenshot({path:resolve(output,'large-over-quota-focus-light-820.png')});
    assert.deepEqual(await calls(p,'publish_campaign_launch'),[]);await p.close();}
  for (const [theme,width] of [['light',820],['dark',820],['light',360],['dark',360]]) {
    const p=await browser.newPage({viewport:{width,height:600}});p.on('pageerror',e=>errors.push('followed: '+e.message));
    await p.route('https://fixtures.example/**',r=>r.fulfill({contentType:'image/svg+xml',body:HERO}));
    await p.goto(`${url}/?s=waiting&theme=${theme}&tool=publish_campaign_launch`);const f=p.frameLocator('iframe');
    await f.locator('.k-follow').waitFor();await p.waitForTimeout(400);
    assert.equal(await f.locator('.k-follow__name').innerText(),'Autumn collection · France');
    assert.equal(await f.locator('#content').isHidden(),true);assert.equal(await f.locator('#empty').isHidden(),true);
    const h=await p.evaluate(()=>received.filter(x=>x.method==='ui/notifications/size-changed').map(x=>x.params.height));
    assert.ok(h.length&&h.every(x=>x<=64),'Reported heights '+h.join(', '));
    assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    console.log(`Followed line ${theme} ${width}px: reported height ${h[h.length-1]}px`);
    await p.screenshot({path:resolve(output,`followed-${theme}-${width}.png`),clip:{x:0,y:0,width,height:Math.max(...h)+24}});
    assert.deepEqual(await p.evaluate(()=>received.filter(x=>['tools/call','ui/update-model-context','ui/message'].includes(x.method))),[]);
    if (theme==='light'&&width===820) {
      await f.locator('.k-follow__show').focus();await p.keyboard.press('Enter');
      await f.locator('#title').waitFor();assert.equal(await f.locator('.k-follow').count(),0);
      assert.equal(await f.locator('.platform').count(),3);
      await p.screenshot({path:resolve(output,'followed-shown-light-820.png'),fullPage:true});
    }
    await p.close();
  }
  const fbHits=[];
  const ttHits=[],pinHits=[],googleHits=[];
  const openCreated=async(query,{width=820,height=1050,theme='light',init,cookies=false,s='created'}={})=>{
    const p=await browser.newPage({viewport:{width,height}});p.on('pageerror',e=>errors.push('preview: '+e.message));
    if(init)await p.addInitScript(init);
    await p.route('https://fixtures.example/**',r=>r.fulfill({contentType:'image/svg+xml',body:LINEN}));
    await p.route(/facebook\.com/,r=>{const u=new URL(r.request().url());fbHits.push(u.href);return u.pathname==='/ads/api/preview_iframe.php'?r.fulfill({contentType:'text/html',body:STUB(u.searchParams.get('f'),u.searchParams.get('d'),cookies)}):r.abort();});
    await p.route(/ads\.tiktok\.com/,r=>{const u=new URL(r.request().url());ttHits.push(u.href);return u.pathname==='/ad_preview_tool'?r.fulfill({contentType:'text/html',body:TT_STUB(u.searchParams.get('ad_preview_id'))}):r.abort();});
    await p.route(/ads\.pinterest\.com/,r=>{const u=new URL(r.request().url());pinHits.push(u.href);return u.pathname.startsWith('/ad-preview/')?r.fulfill({contentType:'text/html',body:PIN_STUB(u.pathname)}):r.abort();});
    await p.route(/ads\.google\.com/,r=>{googleHits.push(r.request().url());return r.abort();});
    await p.goto(`${url}/?s=${s}&theme=${theme}&${query||''}`);const f=p.frameLocator('iframe');await f.locator('#title').waitFor();await p.waitForTimeout(300);return {p,f};};
  const previews=p=>p.evaluate(()=>received.filter(x=>x.method==='tools/call'&&x.params.name==='meta_get_ad_preview').map(x=>x.params.arguments));
  const shown=f=>f.locator('.pv-frame:not([hidden]):not([data-wait]) iframe');
  const loaded=f=>f.locator('.pv-frame[data-loaded="true"]:not([hidden])').waitFor();
  const links=p=>p.evaluate(()=>received.filter(x=>x.method==='ui/open-link').map(x=>x.params.url));
  const choose=async(f,p,fmt,width)=>{if(width>520){await f.locator('#pv-tab-'+fmt).click();return;}await f.locator('#pv-pick').click();await f.locator('#pv-opt-'+fmt).click();await f.locator('#pv-menu').waitFor({state:'detached'});};
  {const {p,f}=await openCreated('max=640&ctx=1');
    assert.equal(await f.locator('#preview-ads').isVisible(),true);
    assert.equal(await f.locator('#preview-ads').getAttribute('class'),'btn primary','Cobalt: the next thing to do');
    assert.equal(await f.locator('button[data-preview]').count(),5,'One Preview under each created Meta ad');
    assert.match(await f.locator('#sum').innerText(),/Check how each ad renders before activating/);
    assert.deepEqual(await previews(p),[],'Nothing is read before the person asks');
    const app=f.locator('#app'),third=f.locator('button[data-preview]').nth(2);
    await third.scrollIntoViewIfNeeded();const top=await app.evaluate(e=>e.scrollTop);assert.ok(top>0,'The list is scrolled');
    await third.click();
    await f.locator('#pv-title').filter({hasText:'Linen trousers, stone'}).waitFor();await loaded(f);
    assert.equal(await f.locator('#pv-count').innerText(),'3 of 5');
    assert.match(await f.locator('#pv-meta').innerText(),/^Ad · Women 25-44 · ID 120214587700249\s*Paused$/);
    assert.match(await shown(f).getAttribute('src'),new RegExp('d='+AD.trousers+'&f=MOBILE_FEED_STANDARD'));
    assert.deepEqual(await previews(p),[{adAccountId:'act_104822917734',adId:AD.trousers,formats:['MOBILE_FEED_STANDARD','INSTAGRAM_STANDARD','INSTAGRAM_STORY']}]);
    assert.equal(await shown(f).evaluate(e=>e.getBoundingClientRect().width),335,'Meta\'s width, never scaled');
    assert.equal(await f.locator('#pv-foot').innerText(),'If Facebook asks about cookies, answer in the preview and the ad appears.');
    await f.locator('#pv-tab-INSTAGRAM_STANDARD').click();await loaded(f);
    assert.match(await shown(f).getAttribute('src'),/f=INSTAGRAM_STANDARD/);
    assert.equal(await shown(f).evaluate(e=>e.getBoundingClientRect().width),320,'A 320 frame keeps its width');
    assert.equal((await previews(p)).length,1);
    await p.evaluate(id=>window.storyWarn=id,AD.white);
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'Linen shirt, white'}).waitFor();await loaded(f);
    assert.equal(await f.locator('#pv-count').innerText(),'4 of 5');
    assert.equal(await f.locator('#pv-tab-INSTAGRAM_STANDARD').getAttribute('aria-selected'),'true');
    assert.match(await shown(f).getAttribute('src'),new RegExp('d='+AD.white+'&f=INSTAGRAM_STANDARD'));
    assert.match(await f.locator('#pv-meta').innerText(),/Men 25-44/);
    assert.equal(await f.locator('#pv-tab-INSTAGRAM_STORY .dot').count(),1);
    await f.locator('#pv-tab-INSTAGRAM_STORY').click();
    assert.equal(await f.locator('.pv-note .pv-nt').innerText(),'Meta could not render Instagram Stories for this ad.');
    assert.equal(await f.locator('.pv-note .pv-nb').innerText(),"Meta's reply: This creative is not eligible for this placement.");
    assert.equal(await f.locator('#pv-out').isDisabled(),true);
    await p.keyboard.press('Escape');await f.locator('#preview').waitFor({state:'hidden'});
    assert.equal(await app.evaluate(e=>e.scrollTop),top,'Back at the same scroll');
    assert.equal(await third.evaluate(e=>document.activeElement===e),true);
    await p.evaluate(id=>window.previewFail={[id]:1},AD.shorts);
    await f.locator('button[data-preview]').nth(4).click();
    await f.locator('.pv-note .pv-nt').filter({hasText:'Meta could not show a preview of this ad.'}).waitFor();
    assert.equal(await f.locator('.pv-note .pv-nb').innerText(),'Meta could not build a preview for this ad right now.');
    await f.locator('.pv-note button').click();await loaded(f);
    assert.match(await shown(f).getAttribute('src'),new RegExp('d='+AD.shorts+'&f=INSTAGRAM_STORY'));
    await f.locator('#pv-back').click();await f.locator('#preview').waitFor({state:'hidden'});
    await p.evaluate(()=>window.holdPreview=1);
    await f.locator('#preview-ads').click();await f.locator('#pv-title').filter({hasText:'Linen dress, sand'}).waitFor();
    assert.equal(await f.locator('#pv-foot').innerText(),'Loading the preview from Meta');
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'Linen shirts, carousel'}).waitFor();await loaded(f);
    await p.evaluate(()=>heldPreviews.shift()());await p.waitForTimeout(300);
    assert.equal(await f.locator('#pv-title').innerText(),'Linen shirts, carousel');
    assert.equal(await f.locator(`.pv-frame iframe[src*="d=${AD.dress}"]`).count(),0,'A late reply never lands on another ad');
    assert.match(await shown(f).getAttribute('src'),new RegExp('d='+AD.shirts));
    await f.locator('#pv-tab-MOBILE_FEED_STANDARD').click();await loaded(f);
    const before=(await previews(p)).length,framed=await shown(f).getAttribute('src');
    await f.locator('#pv-out').click();await p.waitForFunction(()=>received.some(x=>x.method==='ui/open-link'));
    const [link]=await links(p);
    assert.equal((await previews(p)).length,before+1,'A fresh link for every Open in browser');
    assert.match(link,new RegExp('d='+AD.shirts+'&f=MOBILE_FEED_STANDARD'));assert.notEqual(link,framed);
    assert.equal(await shown(f).getAttribute('src'),framed,'The frame on screen is not reloaded');
    await f.locator('#pv-revise').click();
    await p.waitForFunction(()=>received.some(x=>x.method==='ui/update-model-context'&&x.params.structuredContent&&x.params.structuredContent.selection.length));
    const ctx=await p.evaluate(()=>received.filter(x=>x.method==='ui/update-model-context').at(-1).params.structuredContent);
    assert.deepEqual(ctx.selection.map(x=>[x.createdId,x.preview]),[[AD.shirts,{placement:'Facebook Feed',format:'MOBILE_FEED_STANDARD'}]]);
    await f.locator('#pv-say').filter({hasText:'attached to your next message'}).waitFor();
    assert.equal(await f.locator('#pv-revise').innerText(),'Remove');
    assert.equal(await p.evaluate(()=>received.filter(x=>x.method==='ui/message').length),0);
    await p.keyboard.press('Escape');await f.locator('#preview').waitFor({state:'hidden'});
    assert.equal(await f.locator('.row.is-selected').count(),1,'Escape leaves the preview, never the tick');
    assert.equal(await f.locator('#selbar').isVisible(),true);
    await p.close();}
  {const {p,f}=await openCreated('');await f.locator('#preview-ads').click();await loaded(f);
    await f.locator('#pv-revise').click();await p.waitForFunction(()=>received.some(x=>x.method==='ui/message'));
    const text=await p.evaluate(()=>received.find(x=>x.method==='ui/message').params.content[0].text);
    assert.match(text,new RegExp('created ID '+AD.dress+', seen in its Facebook Feed preview'));
    await f.locator('#pv-say').filter({hasText:'Sent to the conversation'}).waitFor();
    await p.close();}
  for(const theme of ['light','dark'])for(const [width,q] of [[760,''],[1280,'display=fullscreen'],[390,'']]){
    const {p,f}=await openCreated(q,{width,theme,height:width===1280?1000:1050}),tag=`${theme}-${width}`;
    if(width!==1280)await p.screenshot({path:resolve(output,`list-${tag}.png`),fullPage:true});
    await f.locator('#preview-ads').click();await loaded(f);await p.waitForTimeout(300);
    assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true,'No sideways scroll at '+width);
    assert.equal(await f.locator('#pv-tabs').isVisible(),width>520);assert.equal(await f.locator('#pv-pick').isVisible(),width<=520);
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,`preview-${tag}.png`),fullPage:true});
    if(width===390){
      await f.locator('#pv-pick').focus();await p.keyboard.press('Enter');await f.locator('#pv-menu').waitFor();
      assert.equal(await f.locator('#pv-menu').evaluate(e=>document.activeElement===e),true);
      await p.waitForTimeout(350);await p.screenshot({path:resolve(output,`preview-menu-${tag}.png`)});
      await p.keyboard.press('ArrowDown');await p.keyboard.press('ArrowDown');await p.keyboard.press('Enter');
      await f.locator('#pv-menu').waitFor({state:'detached'});
      assert.equal(await f.locator('#pv-pick').evaluate(e=>document.activeElement===e),true);
      await loaded(f);assert.match(await shown(f).getAttribute('src'),/f=INSTAGRAM_STORY/);
      await p.waitForTimeout(300);await p.waitForTimeout(350);await p.screenshot({path:resolve(output,`preview-story-${tag}.png`),fullPage:true});
    }
    await p.close();}
  for(const [theme,width] of [['light',760],['dark',390]]){const {p,f}=await openCreated('',{width,theme,cookies:true});
    await f.locator('#preview-ads').click();await loaded(f);
    assert.match(await f.locator('#pv-foot').innerText(),/^If Facebook asks about cookies/);
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,`state-cookie-question-${theme}-${width}.png`),fullPage:true});
    await p.close();}
  {const {p,f}=await openCreated('',{width:760});
    await p.evaluate(()=>window.holdPreview=1);await f.locator('#preview-ads').click();await f.locator('[data-wait]').waitFor();
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'state-loading-light-760.png'),fullPage:true});
    await p.evaluate(id=>{heldPreviews.shift()();window.storyWarn=id;},AD.shirts);await loaded(f);
    await f.locator('#pv-next').click();await loaded(f);await f.locator('#pv-tab-INSTAGRAM_STORY').click();await f.locator('.pv-note').waitFor();
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'state-placement-warning-light-760.png'),fullPage:true});
    await p.evaluate(id=>window.previewFail={[id]:1},AD.trousers);await f.locator('#pv-next').click();await f.locator('.pv-note .btn').waitFor();
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'state-whole-ad-failed-light-760.png'),fullPage:true});
    await p.close();}
  for(const [theme,width] of [['light',760],['dark',390]]){const hits=fbHits.length,{p,f}=await openCreated('noframes=1',{width,theme});
    await f.locator('#preview-ads').click();
    await f.locator('.pv-note .pv-nt').filter({hasText:"Meta's preview cannot be shown inside the card here."}).waitFor();
    assert.equal(await f.locator('#pv-out').isHidden(),true,'One way out, in the stage');
    assert.equal(fbHits.length,hits,'The blocked frame never reached the network');
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,`state-no-frames-${theme}-${width}.png`),fullPage:true});
    const n=(await previews(p)).length;
    await f.locator('.pv-note .btn.primary').click();await p.waitForFunction(()=>received.some(x=>x.method==='ui/open-link'));
    assert.equal((await previews(p)).length,n+1);assert.match((await links(p))[0],new RegExp('d='+AD.dress+'&f=MOBILE_FEED_STANDARD'));
    await p.close();}
  {const hits=fbHits.length,{p,f}=await openCreated('host=copilot',{width:760});
    await f.locator('#preview-ads').click();await f.locator('.pv-note .btn.primary').filter({hasText:'Open Facebook Feed in browser'}).waitFor();
    assert.equal(await f.locator('.pv-frame iframe').count(),0,'Microsoft 365 Copilot: no frame is even tried');
    assert.equal(fbHits.length,hits);await p.close();}
  for(const [theme,width] of [['dark',390],['light',820]]){const hits=fbHits.length,{p,f}=await openCreated('noframes=1',{width,theme,init:()=>{const pic=(n,w,h)=>({url:'https://scontent.xx.fbcdn.net/v/'+n+'.jpg',width:w,height:h});window.metaRender={kind:'meta',mediaType:'image',page:{name:'Linen House'},instagram:{username:'linenhouse'},primaryText:'Spring linen, cut loose.',headline:'Linen, spring 2026',link:'https://example.com/linen',domain:'example.com',callToAction:'Shop now',feed:{kind:'image',image:pic('feed',1080,1080)},vertical:{kind:'image',image:pic('story',1080,1920)},cards:[],variants:{primaryTexts:['Spring linen, cut loose.','Linen that breathes.'],headlines:['Linen, spring 2026'],descriptions:[],media:2}};}});
    await p.route(/fbcdn\.net/,r=>r.fulfill({contentType:'image/svg+xml',body:LINEN}));
    await f.locator('#preview-ads').click();await f.locator('.mt-fb .mt-media[data-loaded]').waitFor();
    assert.equal(fbHits.length,hits,'The blocked frame never reached the network');
    assert.equal(await f.locator('.mt-fb .mt-who b').innerText(),'Linen House');
    assert.equal(await f.locator('.mt-fb .mt-av').innerText(),'L','No Page picture: its initial, never a broken image');
    assert.equal(await f.locator('.mt-fb-cta').innerText(),'Shop now');
    assert.equal(await f.locator('#pv-out').isHidden(),false,"Meta's own page stays one tap away");
    assert.match(await f.locator('#pv-mix-text').innerText(),/Meta rotates 2 primary texts for each person\. Shown: primary text 1 of 2\./);
    assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true,'No sideways scroll on the drawn ad at '+width);
    await p.waitForTimeout(300);await p.screenshot({path:resolve(output,`meta-drawn-feed-${theme}-${width}.png`),fullPage:true});
    await f.locator('#pv-mix-next').click();assert.equal(await f.locator('.mt-fb .mt-copy p').innerText(),'Linen that breathes.');
    await choose(f,p,'INSTAGRAM_STORY',width);await f.locator('.mt-story .mt-media[data-loaded]').waitFor();
    assert.match(await f.locator('.mt-story img').first().getAttribute('src'),/story\.jpg/,'Stories use the vertical image');
    assert.equal(await f.locator('#pv-mix-next').isHidden(),true,'A story image carries none of the rotating texts');
    assert.equal(await f.locator('#pv-tab-INSTAGRAM_STORY .dot').count(),0);
    await p.waitForTimeout(300);await p.screenshot({path:resolve(output,`meta-drawn-story-${theme}-${width}.png`),fullPage:true});
    await f.locator('#pv-out').click();await p.waitForFunction(()=>received.some(x=>x.method==='ui/open-link'));
    assert.match((await links(p))[0],/f=INSTAGRAM_STORY/);
    await p.close();}
  const SHOP=(a,b)=>`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${a}"/><rect x="120" y="90" width="160" height="230" rx="18" fill="${b}"/></svg>`;
  const shelf=async p=>{await p.route(/fbcdn\.net/,r=>r.fulfill({contentType:'image/svg+xml',body:LINEN}));
    const tones={p1:['#e9e1d4','#b89e7c'],p2:['#dfe4dc','#7f8f78'],p3:['#e6dcd9','#a8766c'],p4:['#dde1e6','#6f7f94']};
    await p.route(/fbcdn\.net\/v\/p\d/,r=>{const t=tones[r.request().url().match(/\/(p\d)\./)[1]];return r.fulfill({contentType:'image/svg+xml',body:SHOP(t[0],t[1])});});};
  const COLLECTION=(products,video)=>{const pic=(n,w,h)=>({url:'https://scontent.xx.fbcdn.net/v/'+n+'.jpg',width:w,height:h});window.metaRender={kind:'meta',mediaType:'collection',page:{name:'Linen House'},instagram:{username:'linenhouse'},primaryText:'The spring edit is in.',headline:'Shop the spring edit',callToAction:'Shop now',feed:video?{kind:'video',image:pic('cover',1080,1080),videoId:'901'}:{kind:'image',image:pic('cover',1200,628)},cards:[],...(products?{products:[['Linen shirt','€89'],['Wide trousers','€119'],['Overshirt','€139'],['Pleated shorts','€69']].map(([name,price],n)=>({name,price,image:pic('p'+(n+1),600,600),link:'https://example.com/p'+(n+1)}))}:{}),variants:{primaryTexts:['The spring edit is in.','Linen for warm days.'],headlines:['Shop the spring edit'],descriptions:[],media:1}};};
  for(const [theme,width] of [['dark',390],['light',760],['light',1280]]){const {p,f}=await openCreated('noframes=1',{width,theme,init:new Function('('+COLLECTION.toString()+')(true,false)')});
    await shelf(p);
    await f.locator('#preview-ads').click();await f.locator('.mt-fb .mt-media[data-loaded]').first().waitFor();
    const tiles=f.locator('.mt-fb .mt-shelf .mt-prod');assert.equal(await tiles.count(),4,'Facebook Feed draws four products under the cover');
    assert.deepEqual(await f.locator('.mt-fb .mt-shelf img').evaluateAll(a=>a.map(i=>i.alt)),['Linen shirt, €89','Wide trousers, €119','Overshirt, €139','Pleated shorts, €69'],'Each product is named for a screen reader');
    assert.equal(await f.locator('.mt-fb .mt-shelf').evaluate(e=>e.textContent),'','No price is printed on the tiles, as in the real feed');
    assert.equal(await f.locator('.mt-fb .mt-fb-link b').innerText(),'Shop the spring edit');assert.equal(await f.locator('.mt-fb-cta').innerText(),'Shop now');
    assert.equal(await f.locator('.mt-fb .mt-fb-link small').count(),0,'No website line: a collection opens an Instant Experience');
    assert.match(await f.locator('#pv-mix-text').innerText(),/drawn from the ad's own cover image, products and texts\./);
    assert.equal(await f.locator('#pv-mix-next span').innerText(),'Another combination','A collection has no cards to turn');
    assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true,'No sideways scroll on the drawn collection at '+width);
    const box=await tiles.first().boundingBox();assert.ok(Math.abs(box.width-box.height)<1.5,'Product tiles are square');
    await f.locator('.mt-fb .mt-shelf .mt-media[data-loaded]').nth(3).waitFor();
    await p.waitForTimeout(300);if(width!==1280)await p.screenshot({path:resolve(output,`meta-collection-feed-${theme}-${width}.png`),fullPage:true});
    await choose(f,p,'INSTAGRAM_STANDARD',width);await f.locator('.mt-ig .mt-shelf .mt-media[data-loaded]').nth(2).waitFor();
    assert.equal(await f.locator('.mt-ig .mt-shelf .mt-prod').count(),3,'Instagram Feed draws three products under the cover');
    assert.equal(await f.locator('.mt-ig .mt-count').count(),0);assert.equal(await f.locator('.mt-ig .mt-dots').count(),0);
    assert.equal(await f.locator('.mt-ig-cta span').innerText(),'Shop now');
    await p.waitForTimeout(300);if(width!==1280)await p.screenshot({path:resolve(output,`meta-collection-insta-${theme}-${width}.png`),fullPage:true});
    await choose(f,p,'INSTAGRAM_STORY',width);await f.locator('.mt-story .mt-mid[data-loaded]').waitFor();
    assert.equal(await f.locator('.mt-story .mt-shelf').count(),0,'Stories show the cover alone');
    assert.equal(await f.locator('.mt-spill').innerText(),'Shop now');
    assert.match(await f.locator('#pv-mix-text').innerText(),/drawn from the ad's own cover image and texts\./);
    await p.waitForTimeout(300);if(width!==1280)await p.screenshot({path:resolve(output,`meta-collection-story-${theme}-${width}.png`),fullPage:true});
    await p.close();}
  for(const [theme,width] of [['dark',390],['light',760]]){const {p,f}=await openCreated('noframes=1',{width,theme,init:new Function('('+COLLECTION.toString()+')(false,true)')});
    await shelf(p);
    await f.locator('#preview-ads').click();await f.locator('.mt-fb .mt-media[data-loaded]').waitFor();
    assert.equal(await f.locator('.mt-shelf').count(),0,'No products read: the cover alone, never an empty grid');
    assert.equal(await f.locator('.mt-fb .mt-play').count(),1,'A video cover keeps its play mark');
    assert.match(await f.locator('#pv-mix-text').innerText(),/drawn from the ad's own video cover and texts\./);
    assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    await p.waitForTimeout(300);await p.screenshot({path:resolve(output,`meta-collection-cover-only-${theme}-${width}.png`),fullPage:true});
    await choose(f,p,'INSTAGRAM_STANDARD',width);await f.locator('.mt-ig .mt-media[data-loaded]').waitFor();
    assert.equal(await f.locator('.mt-shelf').count(),0);
    await p.close();}
  for(const [theme,width] of [['dark',390],['light',760]]){const {p,f}=await openCreated('noframes=1',{width,theme,init:()=>{const pic=(n)=>({url:'https://scontent.xx.fbcdn.net/v/'+n+'.jpg',width:600,height:600});const items=[['Linen shirt','€89'],['Wide trousers','€119'],['Overshirt','€139']];window.metaRender={kind:'meta',mediaType:'carousel',catalog:true,page:{name:'Linen House'},instagram:{username:'linenhouse'},primaryText:'Picked for you.',headline:'Linen shirt',description:'€89',link:'https://example.com/p1',domain:'example.com',callToAction:'Shop now',cards:items.map(([name,price],n)=>({media:{kind:'image',image:pic('p'+(n+1))},headline:name,description:price,link:'https://example.com/p'+(n+1)})),variants:{primaryTexts:['Picked for you.'],headlines:[],descriptions:[],media:3}};}});
    await shelf(p);
    await f.locator('#preview-ads').click();await f.locator('.mt-fb .mt-card .mt-media[data-loaded]').first().waitFor();
    assert.deepEqual(await f.locator('.mt-fb .mt-card .mt-lc').evaluateAll(a=>a.map(c=>c.innerText.replace(/\s+/g,' ').trim())),['Linen shirt €89','Wide trousers €119','Overshirt €139'],'Name as the headline, price in the description slot');
    assert.match(await f.locator('#pv-mix-text').innerText(),/drawn from the ad's own catalog products, texts and link\..*Meta picks which catalog products each person sees, so these are examples\./s);
    assert.equal(await f.locator('#pv-mix-next').isHidden(),false);assert.equal(await f.locator('#pv-mix-next span').innerText(),'Next card');
    assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    await p.waitForTimeout(300);await p.screenshot({path:resolve(output,`meta-catalog-feed-${theme}-${width}.png`),fullPage:true});
    await choose(f,p,'INSTAGRAM_STANDARD',width);await f.locator('.mt-ig .mt-media[data-loaded]').waitFor();
    assert.equal(await f.locator('.mt-ig .mt-count').innerText(),'1/3');
    await p.waitForTimeout(300);await p.screenshot({path:resolve(output,`meta-catalog-insta-${theme}-${width}.png`),fullPage:true});
    await p.close();}
  for(const [theme,width] of [['dark',390],['light',760]]){const {p,f}=await openCreated('noframes=1',{width,theme,init:()=>{const pic=(n,w,h)=>({url:'https://scontent.xx.fbcdn.net/v/'+n+'.jpg',width:w,height:h});const card=(n,w,h,head)=>({media:{kind:'image',image:pic(n,w,h)},headline:head,link:'https://example.com/'+n});window.metaRender={kind:'meta',mediaType:'carousel',page:{name:'Northwind Store'},instagram:{username:'northwind'},primaryText:'Les Avant-Premieres.',link:'https://example.com/',domain:'example.com',callToAction:'Shop now',cards:[card('p1',1080,1080,'Coats'),card('p2',1080,1080,'Knitwear'),card('p3',1080,1080,'Boots')],verticalCards:[card('s1',1080,1920,'Coats'),card('s2',1080,1920,'Knitwear'),card('s3',1080,1920,'Boots'),card('s4',1080,1920,'Bags')],variants:{primaryTexts:['Les Avant-Premieres.'],headlines:[],descriptions:[],media:3}};}});
    await shelf(p);await p.route(/fbcdn\.net\/v\/s\d/,r=>{const t={s1:'#b89e7c',s2:'#7f8f78',s3:'#a8766c',s4:'#6f7f94'}[r.request().url().match(/\/(s\d)\./)[1]];return r.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="270" height="480"><rect width="270" height="480" fill="#efe9e1"/><rect x="45" y="80" width="180" height="320" rx="20" fill="${t}"/></svg>`});});
    await f.locator('#preview-ads').click();await f.locator('.mt-fb .mt-card .mt-media[data-loaded]').first().waitFor();
    assert.deepEqual(await f.locator('.mt-fb .mt-card img').evaluateAll(a=>a.map(i=>i.src.match(/\/(\w+)\.jpg/)[1])),['p1','p2','p3'],'Feed keeps the square carousel');
    assert.equal(await f.locator('#pv-mix-next span').innerText(),'Next card');
    await p.waitForTimeout(300);if(theme==='dark')await p.screenshot({path:resolve(output,`meta-carousel-feed-${theme}-${width}.png`),fullPage:true});
    await choose(f,p,'INSTAGRAM_STANDARD',width);await f.locator('.mt-ig .mt-media[data-loaded]').waitFor();
    assert.equal(await f.locator('.mt-ig .mt-count').innerText(),'1/3','Instagram Feed counts the square cards');
    await choose(f,p,'INSTAGRAM_STORY',width);await f.locator('.mt-story .mt-fill[data-loaded]').waitFor();
    assert.match(await f.locator('.mt-story img').first().getAttribute('src'),/s1\.jpg/,'Stories use the 9:16 carousel');
    assert.equal(await f.locator('.mt-story .mt-blur').count(),0,'A vertical card fills the story, no blurred backdrop');assert.equal(await f.locator('.mt-story .mt-stext').count(),0,'A full-bleed story card carries its own text');
    assert.equal(await f.locator('.mt-story .mt-bars span').count(),4,'Story bars follow the vertical cards');
    assert.match(await f.locator('#pv-mix-text').innerText(),/drawn from the ad's own story cards and link\./);
    assert.equal(await f.locator('#pv-mix-next').isHidden(),false);assert.equal(await f.locator('#pv-mix-next span').innerText(),'Next card');
    assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    await p.waitForTimeout(300);if(theme==='dark')await p.screenshot({path:resolve(output,`meta-carousel-story-${theme}-${width}.png`),fullPage:true});
    for(const n of [2,3,4]){await f.locator('#pv-mix-next').click();await f.locator(`.mt-story img[src*="s${n}.jpg"]`).waitFor();assert.equal(await f.locator('.mt-story .mt-bars span[data-on]').count(),n);}
    await f.locator('#pv-mix-next').click();await f.locator('.mt-story img[src*="s1.jpg"]').waitFor();
    await choose(f,p,'MOBILE_FEED_STANDARD',width);await f.locator('.mt-fb .mt-card').first().waitFor();
    assert.equal(await f.locator('.mt-fb .mt-card img[src*="/v/s"]').count(),0,'Feed never shows a vertical card');
    await p.close();}
  {const {p,f}=await openCreated('',{width:760,init:()=>{window.noTools=true;}});
    await f.locator('#preview-ads').click();await f.locator('.pv-note .pv-nt').filter({hasText:"This host cannot load Meta's preview from the card."}).waitFor();
    assert.match(await f.locator('.pv-note textarea').inputValue(),new RegExp('meta_get_ad_preview.*'+AD.dress));
    assert.deepEqual(await previews(p),[]);
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'state-no-server-tools-light-760.png'),fullPage:true});
    await p.close();}
  const toolCalls=(p,name)=>p.evaluate(n=>received.filter(x=>x.method==='tools/call'&&x.params.name===n).map(x=>x.params.arguments),name);
  const ttWhole=p=>p.frames().filter(x=>x.url().startsWith('https://ads.tiktok.com/')).at(-1).evaluate(()=>{const d=document.documentElement;return d.scrollHeight<=innerHeight&&d.scrollWidth<=innerWidth;});
  const goTo=async(f,title)=>{for(let i=0;i<8;i++){if((await f.locator('#pv-title').innerText())===title)return;await f.locator('#pv-next').click();}assert.fail('Never reached '+title);};
  {const {p,f}=await openCreated('ctx=1',{s:'mixed'});
    assert.equal(await f.locator('button[data-preview]').count(),8,'2 Meta, 2 TikTok, 2 Pinterest, 1 asset group, 1 Demand Gen ad');
    const dg=f.locator('.row').filter({hasText:'Linen dress, Demand Gen'});
    assert.equal(await dg.count(),1);assert.equal(await dg.locator('button[data-preview]').count(),1,'A created Google ad is drawn too');
    assert.equal(await f.locator('.row').filter({hasText:'Linen, all products'}).locator('button[data-preview]').count(),1);
    assert.match(await f.locator('#sum').innerText(),/Check how each ad renders before activating/);
    await p.screenshot({path:resolve(output,'mixed-list-light-820.png'),fullPage:true});
    await f.locator('#preview-ads').click();await f.locator('#pv-title').filter({hasText:'Linen dress, sand'}).waitFor();await loaded(f);
    assert.match(await f.locator('#pv-meta').innerText(),/^Meta · Ad · Women 25-44 · ID /,'A mixed launch names the platform');
    assert.equal(await f.locator('#pv-count').innerText(),'1 of 8');
    assert.equal(await f.locator('#pv-tabs').isVisible(),true);assert.equal(await f.locator('#pv-place').isVisible(),false);
    await f.locator('#pv-tab-INSTAGRAM_STORY').click();await loaded(f);
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'Linen shirts, sky'}).waitFor();await loaded(f);
    assert.match(await shown(f).getAttribute('src'),/f=INSTAGRAM_STORY/);
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'FR_Linen_TT_Dress'}).waitFor();await loaded(f);
    assert.deepEqual(await toolCalls(p,'tiktok_get_ad_preview'),[{advertiserId:'7990000000000000001',adId:MIX.ttA}]);
    assert.match(await f.locator('#pv-meta').innerText(),/^TikTok · Ad · FR_Linen_TT_25-44 · ID 1854909110807906$/);
    assert.equal(await f.locator('#pv-tabs').isHidden(),true);assert.equal(await f.locator('#pv-pick').isHidden(),true);
    assert.equal(await f.locator('#pv-place').innerText(),'TikTok feed');
    assert.match(await shown(f).getAttribute('src'),new RegExp('^https://ads\\.tiktok\\.com/ad_preview_tool\\?ad_preview_id='+MIX.ttA));
    assert.equal(await shown(f).evaluate(e=>Math.round(e.getBoundingClientRect().width)),380);
    assert.equal(await shown(f).evaluate(e=>Math.round(e.getBoundingClientRect().height)),860);
    assert.equal(await ttWhole(p),true,'The whole TikTok page shows without inner scroll');
    assert.match(await f.locator('#pv-tips').innerText(),/^TikTok's advice for this ad\s+The resolution should be 1280\*720 at least\.$/);
    assert.equal(await f.locator('#pv-foot').innerText(),'');
    assert.equal(await f.locator('#pv-out').getAttribute('aria-label'),'Open TikTok feed in browser');
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'mixed-tiktok-light-820.png'),fullPage:true});
    await f.locator('#pv-out').click();await p.waitForFunction(()=>received.some(x=>x.method==='ui/open-link'));
    assert.equal((await toolCalls(p,'tiktok_get_ad_preview')).length,2,'A fresh link for Open in browser');
    assert.match((await links(p))[0],/^https:\/\/ads\.tiktok\.com\/ad_preview_tool/);
    await f.locator('#pv-revise').click();
    await p.waitForFunction(()=>received.some(x=>x.method==='ui/update-model-context'&&x.params.structuredContent&&x.params.structuredContent.selection.length));
    const ctx=await p.evaluate(()=>received.filter(x=>x.method==='ui/update-model-context').at(-1).params.structuredContent);
    assert.deepEqual(ctx.selection.map(x=>[x.platform,x.createdId,x.preview]),[['tiktok_ads',MIX.ttA,{placement:'TikTok feed',format:'TIKTOK_FEED'}]]);
    await f.locator('#pv-say').filter({hasText:'This ad and its TikTok feed preview are attached'}).waitFor();
    await f.locator('#pv-prev').click();await f.locator('#pv-title').filter({hasText:'Linen shirts, sky'}).waitFor();
    assert.equal(await f.locator('#pv-tab-INSTAGRAM_STORY').getAttribute('aria-selected'),'true');
    await goTo(f,'Linen dress, Pin');await loaded(f);
    assert.deepEqual((await toolCalls(p,'pinterest_get_ad_preview'))[0],{adAccountId:'549700000000',adId:MIX.pin});
    assert.match(await f.locator('#pv-meta').innerText(),/^Pinterest · Ad · FR_Linen_PIN_Home · ID 549755885175\s*Paused$/);
    assert.equal(await f.locator('#pv-place').innerText(),'Pinterest feed');
    assert.match(await shown(f).getAttribute('src'),/^https:\/\/ads\.pinterest\.com\/ad-preview\//);
    assert.equal(await f.locator('#pv-tips').innerText(),'');
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'mixed-pinterest-light-820.png'),fullPage:true});
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'Linen edit, collection'}).waitFor();
    await f.locator('.pv-note .pv-nt').filter({hasText:'Pinterest does not preview collection ads.'}).waitFor();
    assert.equal(await f.locator('.pv-note .pv-nb').innerText(),'Check how this ad looks in Pinterest Ads Manager before activating it.');
    assert.equal(await f.locator('.pv-note button').count(),0);
    assert.equal(await f.locator('#pv-out').isHidden(),true,'Nothing to open');
    assert.equal(await f.locator('.pv-note .dot[data-level="warning"]').count(),1);
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'mixed-pinterest-collection-light-820.png'),fullPage:true});
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'Linen, all products'}).waitFor();
    assert.match(await f.locator('#pv-meta').innerText(),/^Google Ads · Asset group · FR_Linen_PMax · ID 6512870443$/);
    assert.equal(await f.locator('#pv-count').innerText(),'7 of 8');
    await f.locator('.gx').waitFor();
    assert.deepEqual(await f.locator('#pv-tabs [role="tab"]').allInnerTexts(),['Discover','Display','Search'],'No YouTube tab without a video');
    assert.equal(await f.locator('#pv-tab-GOOGLE_DISCOVER').getAttribute('aria-selected'),'true');
    assert.match(await f.locator('.gx').innerText(),/Spring linen, 20% off[\s\S]*Sponsored · Maison Lune[\s\S]*Shop now/);
    assert.equal(await f.locator('#pv-mix-text').innerText(),'Drawn from this asset group\'s 4 headlines, 1 long headline, 2 descriptions and 2 images. Google combines them differently on each surface.');
    assert.equal(await f.locator('.pv-frame').count(),0,'Google is never framed');
    assert.deepEqual(await toolCalls(p,'google_ads_get_ad_preview'),[{customerId:'1112223334',assetGroupId:MIX.assetGroup}]);
    assert.match(await f.locator('#pv-say').innerText(),/this asset group and its Discover preview/);
    assert.equal(await f.locator('#pv-out').isVisible(),true,'Google\'s own page stays one click away');
    assert.equal(await f.locator('#pv-out').getAttribute('aria-label'),"Open Google's preview in browser");
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'mixed-google-light-820.png'),fullPage:true});
    const before=(await links(p)).length;
    await f.locator('#pv-out').click();await p.waitForFunction(n=>received.filter(x=>x.method==='ui/open-link').length>n,before);
    assert.equal((await toolCalls(p,'google_ads_get_ad_preview')).length,2,'Fetched again on every Open');
    assert.match((await links(p)).at(-1),/^https:\/\/ads\.google\.com\/aw_cm\/ExternalPreview\?ocid=1&pt=6512870443x/);
    assert.equal(await f.locator('.gx').count(),1,'The drawing stays');
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'Linen dress, Demand Gen'}).waitFor();await f.locator('.gx').waitFor();
    assert.equal(await f.locator('#pv-count').innerText(),'8 of 8');
    assert.deepEqual((await toolCalls(p,'google_ads_get_ad_preview')).at(-1),{customerId:'1112223334',adId:MIX.dgAd});
    assert.deepEqual(await f.locator('#pv-tabs [role="tab"]').allInnerTexts(),['YouTube feed','YouTube Shorts','Discover'],'Demand Gen images: feed, Shorts from the portrait image, Discover');
    assert.equal(await f.locator('#pv-out').isHidden(),true,'No Google page for an ad');
    await f.locator('#pv-revise').click();
    await p.waitForFunction(()=>received.some(x=>x.method==='ui/update-model-context'&&x.params.structuredContent&&x.params.structuredContent.selection.some(s=>s.platform==='google_ads')));
    const gctx=await p.evaluate(()=>received.filter(x=>x.method==='ui/update-model-context').at(-1).params.structuredContent);
    assert.deepEqual(gctx.selection.filter(x=>x.platform==='google_ads').map(x=>[x.createdId,x.preview]),[[MIX.dgAd,{placement:'YouTube feed',format:'GOOGLE_YT_FEED'}]]);
    await p.keyboard.press('Escape');await f.locator('#preview').waitFor({state:'hidden'});
    assert.equal(await f.locator('.row.is-selected').count(),2,'The TikTok and the Google ad, both ticked');
    await p.close();}
  {const {p,f}=await openCreated('',{s:'mixed'});
    await f.locator('.row').filter({hasText:'Linen, all products'}).locator('button[data-preview]').click();
    await f.locator('#pv-title').filter({hasText:'Linen, all products'}).waitFor();
    await f.locator('.gx').waitFor();await f.locator('#pv-tab-GOOGLE_DISPLAY').click();
    await f.locator('#pv-revise').click();await p.waitForFunction(()=>received.some(x=>x.method==='ui/message'));
    const text=await p.evaluate(()=>received.find(x=>x.method==='ui/message').params.content[0].text);
    assert.match(text,/Google Ads asset group “Linen, all products”.*created ID 6512870443, seen in its Display preview/);
    await p.close();}
  for(const theme of ['light','dark'])for(const width of [760,390]){
    const {p,f}=await openCreated('',{s:'mixed',width,theme}),tag=`${theme}-${width}`;
    await f.locator('#preview-ads').click();await loaded(f);
    for(const [title,shot,framed] of [['FR_Linen_TT_Dress','tiktok',true],['Linen dress, Pin','pinterest',true],['Linen edit, collection','pinterest-collection',false],['Linen, all products','google',false]]){
      await goTo(f,title);if(framed)await loaded(f);else await f.locator(shot==='google'?'.gx':'.pv-note').waitFor();
      assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true,'No sideways scroll at '+width+' on '+shot);
      if(width<=520)assert.equal(await f.locator('#pv-pick').isHidden(),shot!=='google',shot==='google'?'Google surfaces in the menu':'No placement menu for one placement');
      if(shot==='tiktok'){assert.equal(await shown(f).evaluate(e=>Math.round(e.getBoundingClientRect().height)),860);assert.equal(await ttWhole(p),true,'TikTok whole at '+width);}
      await p.waitForTimeout(350);await p.screenshot({path:resolve(output,`mixed-${shot}-${tag}.png`),fullPage:true});
    }
    await p.close();}
  {const hits=ttHits.length,{p,f}=await openCreated('noframes=1',{s:'mixed',width:760});
    await f.locator('#preview-ads').click();await goTo(f,'FR_Linen_TT_Dress');
    await f.locator('.pv-note .pv-nt').filter({hasText:"TikTok's preview cannot be shown inside the card here."}).waitFor();
    assert.equal(await f.locator('.pv-note .pv-nb').innerText(),'It opens in your browser. The link works for 30 days; this button always fetches a fresh one.');
    assert.equal(await f.locator('.pv-note .btn.primary').innerText(),'Open TikTok feed in browser');
    assert.equal(ttHits.length,hits,'The blocked frame never reached the network');
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'mixed-tiktok-no-frames-light-760.png'),fullPage:true});
    await p.close();}
  {const hits=ttHits.length,{p,f}=await openCreated('noframes=1',{s:'mixed',width:390,theme:'dark',init:()=>{window.ttRender={kind:'tiktok',mediaType:'video',identity:{displayName:'Linen House'},text:'Linen, cut loose.',texts:['Linen, cut loose.','Linen that breathes.'],link:'https://example.com/',domain:'example.com',cover:{url:'https://p16-sign.tiktokcdn.com/cover.jpeg',width:1080,height:1920},video:{url:'https://v16.tiktokcdn.com/video/expired.mp4',durationSeconds:15},images:[],variants:{texts:2,media:3}};}});
    await p.route(/tiktokcdn\.com\/cover/,r=>r.fulfill({contentType:'image/svg+xml',body:LINEN}));
    await p.route(/tiktokcdn\.com\/video/,r=>r.fulfill({status:403,body:'expired'}));
    await f.locator('#preview-ads').click();await goTo(f,'FR_Linen_TT_Dress');
    await f.locator('.mt-gone').waitFor();
    assert.equal(ttHits.length,hits,'The blocked frame never reached the network');
    assert.equal(await f.locator('.mt-tplay').count(),0,'An expired video leaves its cover, not a dead play button');
    assert.equal(await f.locator('.mt-tcta').count(),0,'No call to action is ever invented');
    assert.match(await f.locator('#pv-mix-text').innerText(),/TikTok rotates 2 texts and 3 creatives in this ad for each person\. Shown: text 1 of 2\. No call to action came back, so none is drawn\./);
    assert.equal(await f.locator('.mt-tt .mt-av').innerText(),'L');
    await p.waitForTimeout(300);await p.screenshot({path:resolve(output,'tiktok-drawn-expired-video-dark-390.png'),fullPage:true});
    await p.close();}
  {const {p,f}=await openCreated('host=copilot',{s:'mixed',width:760});
    await f.locator('#preview-ads').click();await goTo(f,'Linen dress, Pin');
    await f.locator('.pv-note .btn.primary').filter({hasText:'Open Pinterest feed in browser'}).waitFor();
    assert.equal(await f.locator('.pv-frame iframe').count(),0,'Microsoft 365 Copilot: no frame is even tried');await p.close();}
  {const {p,f}=await openCreated('',{s:'mixed',width:760,init:()=>{window.noTools=true;}});
    await f.locator('#preview-ads').click();await goTo(f,'FR_Linen_TT_Dress');
    await f.locator('.pv-note .pv-nt').filter({hasText:"This host cannot load TikTok's preview from the card."}).waitFor();
    assert.equal(await f.locator('.pv-note textarea').inputValue(),'Call tiktok_get_ad_preview with {"advertiserId":"7990000000000000001","adId":"'+MIX.ttA+'"}');
    await goTo(f,'Linen, all products');
    assert.equal(await f.locator('.pv-note textarea').inputValue(),'Call google_ads_get_ad_preview with {"customerId":"1112223334","assetGroupId":"'+MIX.assetGroup+'"}');
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'mixed-google-no-server-tools-light-760.png'),fullPage:true});
    assert.deepEqual(await toolCalls(p,'google_ads_get_ad_preview'),[]);await p.close();}
  const drawnReady=async f=>{await f.locator('.gx').waitFor();await f.locator('.gx').evaluate(b=>Promise.all([...b.querySelectorAll('img')].map(i=>i.complete?0:new Promise(r=>{i.addEventListener('load',r);i.addEventListener('error',r);}))));};
  const drawnBroken=f=>f.locator('.gx').evaluate(b=>[...b.querySelectorAll('img')].filter(i=>!i.naturalWidth).map(i=>i.src).concat(b.querySelectorAll('[data-broken]').length?['broken']:[]));
  const BF_VIEWS=[['Black Friday_November_2026_Top','pmax',['GOOGLE_DISCOVER','GOOGLE_YOUTUBE','GOOGLE_DISPLAY','GOOGLE_SEARCH']],['RSA Brand','search',['GOOGLE_SEARCH']],['Favourites, video','video',['GOOGLE_YOUTUBE','GOOGLE_YT_FEED','GOOGLE_SHORTS']],['Black Friday, responsive display','display',['GOOGLE_DISPLAY']],['Black Friday products','shopping',['GOOGLE_FEED']]];
  {const {p,f}=await openCreated('ctx=1',{s:'google',width:760});
    assert.equal(await f.locator('button[data-preview]').count(),5,'The asset group and every created Google ad, Shopping included');
    await p.evaluate(()=>window.holdGoogle=1);await f.locator('#preview-ads').click();await f.locator('[data-wait]').waitFor();
    assert.equal(await f.locator('#pv-foot').innerText(),"Reading this asset group's assets from Google");
    assert.deepEqual(await f.locator('#pv-tabs [role="tab"]').allInnerTexts(),['Discover','YouTube in-stream','Display','Search'],'The asset group\'s surfaces before its reply');
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'google-loading-light-760.png'),fullPage:true});
    await p.evaluate(()=>heldGoogle.shift()());await drawnReady(f);
    assert.deepEqual(await drawnBroken(f),[],'The real Discover image and logo load');
    assert.match(await f.locator('.gx').innerText(),/^Black Friday: up to 50% off\s+Black Friday is back/);
    assert.equal(await f.locator('#pv-mix-text').innerText(),"Drawn from this asset group's 12 headlines, 5 long headlines, 4 descriptions, 18 images and 6 videos. Google combines them differently on each surface.");
    assert.equal(await f.locator('#pv-foot').innerText(),'');
    await f.locator('#pv-mix-next').click();
    assert.match(await f.locator('.gx').innerText(),/^Express delivery in 48h/,'Another combination takes the next headline');
    assert.equal(await f.locator('#pv-mix-next').evaluate(e=>document.activeElement===e),true,'The focus stays on the control');
    await f.locator('#pv-tab-GOOGLE_DISCOVER').focus();await p.keyboard.press('ArrowRight');
    assert.equal(await f.locator('#pv-tab-GOOGLE_YOUTUBE').evaluate(e=>document.activeElement===e&&e.getAttribute('aria-selected')==='true'),true);
    await drawnReady(f);assert.match(await f.locator('.gx-player img').getAttribute('src'),/i\.ytimg\.com\/vi\/vidAAAAAAA2\//,'The combination carries to the next surface');
    assert.equal((await toolCalls(p,'google_ads_get_ad_preview')).length,1,'One read for every surface');
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'RSA Brand'}).waitFor();await drawnReady(f);
    assert.equal(await f.locator('#pv-place').innerText(),'Search');assert.equal(await f.locator('#pv-tabs').isHidden(),true);
    assert.equal(await f.locator('.gx-h').innerText(),'Northwind Store online | Refresh your style | Free delivery from 100 EUR');
    assert.equal(await f.locator('.gx-site-u').innerText(),'example.com/Northwind/Store');
    assert.match(await f.locator('.gx-d').innerText(),/^Shop online.*Discover the latest trends/);
    await f.locator('#pv-mix-next').click();assert.equal(await f.locator('.gx-h').innerText(),'Express delivery 48h | Northwind Store online | Refresh your style');
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'Favourites, video'}).waitFor();await drawnReady(f);
    assert.deepEqual(await f.locator('#pv-tabs [role="tab"]').allInnerTexts(),['YouTube in-stream','YouTube feed','YouTube Shorts'],'A video ad: YouTube only, Shorts from its Shorts video');
    assert.match(await f.locator('.gx-player img').getAttribute('src'),/vidAAAAAAA1/);
    assert.equal(await f.locator('#pv-mix-next').isHidden(),true,'One video for this surface and one headline: nothing to vary');
    assert.equal(await f.locator('.gx-cta').count(),0,'No call to action is invented');
    await f.locator('#pv-tab-GOOGLE_SHORTS').click();await drawnReady(f);assert.match(await f.locator('.gx img').first().getAttribute('src'),/vidAAAAAAA5/);
    await f.locator('#pv-tab-GOOGLE_YT_FEED').click();await drawnReady(f);assert.match(await f.locator('.gx img').first().getAttribute('src'),/vidAAAAAAA2/);
    await f.locator('#pv-next').click();await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'Black Friday products'}).waitFor();
    await f.locator('.pv-note').waitFor();
    assert.equal(await f.locator('.pv-note .pv-nt').innerText(),'Google builds this ad itself.');
    assert.equal(await f.locator('.pv-note .pv-nb').innerText(),'Shopping ads are drawn by Google from the product feed: there is no creative to show.');
    assert.equal(await f.locator('.pv-note .dot').count(),0,'Said calmly, never as a fault');
    assert.equal(await f.locator('#pv-place').innerText(),'Shopping');assert.equal(await f.locator('#pv-out').isHidden(),true);assert.equal(await f.locator('#pv-mix').isHidden(),true);
    await p.close();}
  {const {p,f}=await openCreated('',{s:'google',width:760,init:()=>{window.noTools=true;}});
    await f.locator('#preview-ads').click();await f.locator('#pv-next').click();
    await f.locator('.pv-note .pv-nt').filter({hasText:"This host cannot read the ad's assets from the card."}).waitFor();
    assert.equal(await f.locator('.pv-note textarea').inputValue(),'Call google_ads_get_ad_preview with {"customerId":"2223334445","adId":"'+BF.search+'"}');
    assert.deepEqual(await toolCalls(p,'google_ads_get_ad_preview'),[]);await p.close();}
  for(const theme of ['light','dark'])for(const width of [820,760,390]){
    const {p,f}=await openCreated('',{s:'google',width,theme}),tag=`${theme}-${width}`;
    await f.locator('#preview-ads').click();
    for(const [title,view,fmts] of BF_VIEWS){
      await goTo(f,title);
      for(const fmt of fmts){
        if(view==='shopping')await f.locator('.pv-note').waitFor();else{if(fmts.length>1)await choose(f,p,fmt,width);await drawnReady(f);assert.deepEqual(await drawnBroken(f),[],`${view} ${fmt} images at ${tag}`);}
        assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true,`No sideways scroll on ${view} ${fmt} at ${tag}`);
        await p.waitForTimeout(250);await p.screenshot({path:resolve(output,`google-${view}-${fmt.replace('GOOGLE_','').toLowerCase()}-${tag}.png`),fullPage:true});
      }
    }
    await p.close();}
  {const hits=pinHits.length,{p,f}=await openCreated('ctx=1',{s:'pinterest',width:760});
    let slow=null;await p.route(/i\.pinimg\.com/,async r=>{if(slow)await slow;await r.continue();});
    let open;slow=new Promise(r=>open=r);
    assert.equal(await f.locator('button[data-preview]').count(),4,'Every created Pin, collection included');
    await f.locator('#preview-ads').click();await f.locator('.pn').waitFor();
    assert.equal(await f.locator('.pn-media').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(146, 117, 89)','Pinterest\'s dominant colour while the image loads');
    assert.equal(await f.locator('.pn-media').evaluate(e=>Math.round(e.getBoundingClientRect().height/e.getBoundingClientRect().width*100)),178,'The Pin at its own 1080 by 1920 ratio');
    await p.waitForTimeout(300);await p.screenshot({path:resolve(output,'pinterest-image-loading-light-760.png'),fullPage:true});
    open();await f.locator('.pn-media[data-loaded]').waitFor();
    assert.match(await f.locator('.pn-media img').getAttribute('src'),/^https:\/\/i\.pinimg\.com\/1200x\//);
    assert.ok(await f.locator('.pn-media img').evaluate(i=>i.naturalWidth>0),'The real Pin image loads');
    assert.deepEqual(await f.locator('#pv-tabs [role="tab"]').allInnerTexts(),['Pinterest feed','Pin close-up']);
    assert.equal(await f.locator('.pn-t').innerText(),'New in at Northwind Store');
    assert.equal(await f.locator('.pn-by .pn-pb').innerText(),'Promoted by');assert.equal(await f.locator('.pn-by b').innerText(),'northwind');
    assert.doesNotMatch(await f.locator('.pn').innerText(),/Advertiser Name/);
    assert.equal(await f.locator('.pn-pill').count(),0,'No call to action is invented in the feed');
    assert.equal(await f.locator('#pv-mix-text').innerText(),"Drawn from this Pin's own image, title and link, as Pinterest shows a promoted Pin.");
    assert.equal(await f.locator('#pv-mix-next').isHidden(),true);
    assert.equal(await f.locator('.pv-frame').count(),0,'Pinterest\'s page is not framed once the Pin can be drawn');
    assert.equal(await f.locator('#pv-out').getAttribute('aria-label'),"Open Pinterest's preview in browser");
    assert.equal(await f.locator('#pv-out .pv-out-l').innerText(),"Open Pinterest's preview");
    await f.locator('#pv-out').click();await p.waitForFunction(()=>received.some(x=>x.method==='ui/open-link'));
    assert.match((await links(p)).at(-1),new RegExp('^https://ads\\.pinterest\\.com/ad-preview/'+PIN.image));
    assert.equal((await toolCalls(p,'pinterest_get_ad_preview')).length,2,'A fresh link for every Open');
    assert.equal(pinHits.length,hits,'Pinterest\'s page never loads inside the card');
    await f.locator('#pv-tab-PINTEREST_CLOSEUP').click();await f.locator('.pn-close .pn-media[data-loaded]').waitFor();
    assert.equal(await f.locator('.pn-h').innerText(),'New in at Northwind Store');
    assert.equal(await f.locator('.pn-desc').innerText(),'The autumn collections have arrived at Northwind Store');
    assert.deepEqual(await f.locator('.pn-acts').locator('span').allInnerTexts(),['example.com','Visit site','Save']);
    await f.locator('#pv-revise').click();
    await p.waitForFunction(()=>received.some(x=>x.method==='ui/update-model-context'&&x.params.structuredContent&&x.params.structuredContent.selection.length));
    const pctx=await p.evaluate(()=>received.filter(x=>x.method==='ui/update-model-context').at(-1).params.structuredContent);
    assert.deepEqual(pctx.selection.map(x=>[x.createdId,x.preview]),[[PIN.image,{placement:'Pin close-up',format:'PINTEREST_CLOSEUP'}]]);
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'New season, video Pin'}).waitFor();await f.locator('.pn-media[data-loaded]').waitFor();
    assert.equal(await f.locator('#pv-tab-PINTEREST_CLOSEUP').getAttribute('aria-selected'),'true','The placement is kept from Pin to Pin');
    assert.equal(await f.locator('.pn-badge').innerText(),'0:15');
    assert.deepEqual(await f.locator('.pn-acts').locator('span').allInnerTexts(),['example.com','Shop now','Save'],'The ad\'s own call to action');
    assert.equal(await f.locator('#pv-out').isHidden(),true,'No Pinterest page this time: nothing to open');
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'New season, carousel'}).waitFor();await f.locator('.pn-media[data-loaded]').waitFor();
    assert.equal(await f.locator('.pn-dots span').count(),3);assert.equal(await f.locator('.pn-dots').getAttribute('aria-label'),'Card 1 of 3');
    assert.equal(await f.locator('#pv-mix-next').innerText(),'Next card');
    await f.locator('#pv-mix-next').click();assert.equal(await f.locator('.pn-dots').getAttribute('aria-label'),'Card 2 of 3');
    assert.match(await f.locator('.pn-media img').getAttribute('src'),/pin-card-2/);
    assert.equal(await f.locator('#pv-mix-next').evaluate(e=>document.activeElement===e),true);
    await f.locator('#pv-next').click();await f.locator('#pv-title').filter({hasText:'New season, collection'}).waitFor();
    await f.locator('.pv-note .pv-nt').filter({hasText:'Pinterest does not preview collection ads.'}).waitFor();
    assert.equal(await f.locator('#pv-place').innerText(),'Pinterest feed');assert.equal(await f.locator('#pv-mix').isHidden(),true);
    await p.close();}
  {const {p,f}=await openCreated('',{s:'pinterest',width:390,theme:'dark'});
    await p.route(/i\.pinimg\.com\/1200x/,r=>r.fulfill({status:403,contentType:'application/xml',body:'<Error><Code>AccessDenied</Code></Error>'}));
    await f.locator('#preview-ads').click();await f.locator('.pn-miss').waitFor();
    assert.equal(await f.locator('.pn-miss').innerText(),'Image not available');
    assert.equal(await f.locator('.pn-t').innerText(),'New in at Northwind Store','The Pin still reads when its image is refused');
    await p.waitForTimeout(300);await p.screenshot({path:resolve(output,'pinterest-image-refused-dark-390.png'),fullPage:true});
    await p.close();}
  for(const theme of ['light','dark'])for(const width of [820,760,390]){
    const {p,f}=await openCreated('',{s:'pinterest',width,theme}),tag=`${theme}-${width}`;
    await f.locator('#preview-ads').click();
    for(const [title,view] of [['New season, image Pin','image'],['New season, video Pin','video'],['New season, carousel','carousel']]){
      await goTo(f,title);
      for(const fmt of ['PINTEREST_FEED','PINTEREST_CLOSEUP']){
        await choose(f,p,fmt,width);await f.locator('.pn-media[data-loaded]').waitFor();
        assert.ok(await f.locator('.pn-media img').evaluate(i=>i.naturalWidth>0),`${view} ${fmt} image at ${tag}`);
        assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true,`No sideways scroll on ${view} ${fmt} at ${tag}`);
        await p.waitForTimeout(300);await p.screenshot({path:resolve(output,`pinterest-${view}-${fmt==='PINTEREST_FEED'?'feed':'closeup'}-${tag}.png`),fullPage:true});
      }
    }
    await p.close();}
  const openSolo=async(s,{width=390,theme='dark',frames=false,init}={})=>{
    const p=await browser.newPage({viewport:{width,height:900}});p.on('pageerror',e=>errors.push('solo: '+e.message));
    if(init)await p.addInitScript(init);
    await p.route(/fbcdn\.net|tiktokcdn\.com\/cover/,r=>r.fulfill({contentType:'image/svg+xml',body:LINEN}));
    await p.route(/tiktokcdn\.com\/video/,r=>r.fulfill({status:403,body:'expired'}));
    await p.route(/facebook\.com/,r=>{const u=new URL(r.request().url());fbHits.push(u.href);return u.pathname==='/ads/api/preview_iframe.php'?r.fulfill({contentType:'text/html',body:STUB(u.searchParams.get('f'),u.searchParams.get('d'),false)}):r.abort();});
    await p.route(/ads\.tiktok\.com/,r=>{ttHits.push(r.request().url());return r.abort();});
    await p.route(/ads\.pinterest\.com/,r=>{pinHits.push(r.request().url());return r.abort();});
    await p.route(/ads\.google\.com/,r=>{googleHits.push(r.request().url());return r.abort();});
    await p.goto(`${url}/?s=${s}&theme=${theme}&tool=open_ad_preview${frames?'':'&noframes=1'}`);const f=p.frameLocator('iframe');await f.locator('#pv-title').waitFor();await p.waitForTimeout(300);return {p,f};};
  const soloChrome=async(f,title,meta,mark)=>{
    assert.equal(await f.locator('#pv-title').innerText(),title);
    assert.equal((await f.locator('#pv-meta').innerText()).replace(/\s+/g,' ').trim(),meta+mark);assert.equal(await f.locator('#pv-meta .mark').innerText(),mark);
    assert.match(await f.locator('#brand').innerText(),/Ad preview/);
    for(const id of ['#pv-back','#pv-step','#title','#approval','#targets'])assert.equal(await f.locator(id).isVisible(),false,id+' is launch chrome');
    assert.equal(await f.locator('#pv-revise').innerText(),'Discuss in chat');
    assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true,'No sideways scroll');};
  {const {p,f}=await openSolo('solo-google');await drawnReady(f);
    await soloChrome(f,'Black Friday_November_2026_Top','Google Ads · Asset group · North - PMAX - Main - Top · ID '+BF.pmax,'Enabled');
    assert.deepEqual(await toolCalls(p,'google_ads_get_ad_preview'),[],'The delivered preview is drawn, nothing is read again');
    assert.deepEqual(await drawnBroken(f),[]);
    assert.equal(await f.locator('#pv-pick').innerText(),'Discover');
    await f.locator('#pv-title').focus();await p.keyboard.press('Escape');assert.equal(await f.locator('#pv-title').isVisible(),true,'Escape never leaves the only view');
    await p.waitForTimeout(250);await p.screenshot({path:resolve(output,'solo-google-dark-390.png'),fullPage:true});
    await choose(f,p,'GOOGLE_YOUTUBE',390);await drawnReady(f);assert.equal(await f.locator('.gx[data-surface="GOOGLE_YOUTUBE"]').count(),1);
    await p.evaluate(()=>window.holdGoogle=1);await f.locator('#pv-refresh').click();
    assert.equal(await f.locator('#pv-refresh').getAttribute('class'),'btn ghost icon pv-refresh spin');
    assert.equal(await f.locator('#pv-foot').innerText(),'Reading this asset group again from Google');
    assert.equal(await f.locator('.gx').count(),1,'The drawing stays while it is read again');
    await p.evaluate(()=>heldGoogle.shift()());await f.locator('#pv-foot').filter({hasText:/^Updated from Google at /}).waitFor();
    assert.deepEqual(await toolCalls(p,'google_ads_get_ad_preview'),[{customerId:'2223334445',assetGroupId:BF.pmax,workspace_id:'ws_solo'}],'Refresh calls the delivered tool with its arguments');
    await f.locator('#pv-revise').click();await f.locator('#pv-say').filter({hasText:'Sent to the conversation.'}).waitFor();
    const said=await p.evaluate(()=>received.filter(x=>x.method==='ui/message').map(x=>x.params.content[0].text));
    assert.equal(said.length,1);assert.match(said[0],/^I am looking at the preview of the Google Ads asset group “Black Friday_November_2026_Top” \(ID 6700000001, account 2223334445, campaign “North - PMAX - Main - Top”\) in YouTube in-stream\. .*Do not change anything unless I ask\. Use workspace_id=ws_solo\.$/);
    assert.doesNotMatch(said[0],/\u2014/);
    await p.close();}
  {const {p,f}=await openSolo('solo-meta');await f.locator('.mt-fb .mt-media[data-loaded]').waitFor();
    await soloChrome(f,'prosp_link-ad_static_holiday_tree','Meta · Ad · ASC_WEB&APP_Holiday · ID '+META_SOLO,'Active');
    assert.equal(await f.locator('.mt-fb .mt-who b').innerText(),'Northwind Store');
    await p.waitForTimeout(250);await p.screenshot({path:resolve(output,'solo-meta-dark-390.png'),fullPage:true});
    await choose(f,p,'INSTAGRAM_STORY',390);await f.locator('.mt-story .mt-media[data-loaded]').waitFor();
    assert.deepEqual(await previews(p),[],'Drawn placements need no new call when frames are refused');
    await p.waitForTimeout(250);await p.screenshot({path:resolve(output,'solo-meta-story-dark-390.png'),fullPage:true});
    await p.close();}
  {const {p,f}=await openSolo('solo-tiktok',{init:()=>{window.ttRender={kind:'tiktok',mediaType:'video',identity:{displayName:'NorthwindStore'},text:'Black Friday early access.',texts:['Black Friday early access.'],cover:{url:'https://p16-sign.tiktokcdn.com/cover-fresh.jpeg',width:1080,height:1920},video:{url:'https://v16.tiktokcdn.com/video/still-expired.mp4',durationSeconds:33},images:[],variants:{texts:1,media:5}};}});
    await f.locator('.mt-tt').waitFor();
    await soloChrome(f,'video_ugc_creator_early-blackfriday','TikTok · Ad · Prospecting_Video · ID '+TT_SOLO,'Active');
    await p.waitForFunction(()=>received.filter(x=>x.method==='tools/call'&&x.params.name==='tiktok_get_ad_preview').length===1);
    await f.locator('.mt-gone').waitFor();await p.waitForTimeout(800);
    assert.deepEqual(await toolCalls(p,'tiktok_get_ad_preview'),[{advertiserId:'7990000000000000002',adId:TT_SOLO,workspace_id:'ws_solo'}],'An expired video reads the ad once again, never in a loop');
    assert.match(await f.locator('.mt-tt .mt-media img').getAttribute('src'),/cover-fresh\.jpeg$/,'The cover read again is the one shown');
    await p.waitForTimeout(250);await p.screenshot({path:resolve(output,'solo-tiktok-dark-390.png'),fullPage:true});
    await p.close();}
  {const {p,f}=await openSolo('solo-pinterest');await f.locator('.pn-media[data-loaded]').waitFor();
    await soloChrome(f,'prosp_link-ad_static_look-women-second-skin','Pinterest · Ad · Prospecting_NewSeason · ID '+PIN.image,'Paused');
    assert.deepEqual(await toolCalls(p,'pinterest_get_ad_preview'),[]);
    await p.waitForTimeout(250);await p.screenshot({path:resolve(output,'solo-pinterest-dark-390.png'),fullPage:true});
    await p.close();}
  {const {p,f}=await openSolo('solo-google',{width:1280,theme:'light'});await drawnReady(f);
    assert.deepEqual(await f.locator('#pv-tabs [role="tab"]').allInnerTexts(),['Discover','YouTube in-stream','Display','Search']);
    assert.equal(await f.locator('#pv-out').innerText(),"Open Google's preview");
    await p.waitForTimeout(250);await p.screenshot({path:resolve(output,'solo-google-light-1280.png'),fullPage:true});
    await f.locator('#pv-out').click();await p.waitForFunction(()=>received.some(x=>x.method==='ui/open-link'));
    assert.match((await links(p))[0],/^https:\/\/ads\.google\.com\/aw_cm\/ExternalPreview\?ocid=1&pt=6700000001x/);
    await p.close();}
  {const {p,f}=await openSolo('solo-meta',{width:820,theme:'light',frames:true,init:()=>{window.metaRender=null;}});
    await f.locator('.pv-frame[data-loaded="true"]:not([hidden]) iframe').waitFor();
    assert.match(await f.locator('.pv-frame:not([hidden]) iframe').getAttribute('src'),/f=MOBILE_FEED_STANDARD&t=0$/,'The delivered link is framed as is');
    assert.deepEqual(await previews(p),[]);
    await f.locator('#pv-tab-INSTAGRAM_STANDARD').click();await f.locator('.pv-frame[data-format="INSTAGRAM_STANDARD"][data-loaded="true"]').waitFor();
    assert.deepEqual(await previews(p),[{adAccountId:'act_100000000000003',adId:META_SOLO,formats:['MOBILE_FEED_STANDARD','INSTAGRAM_STANDARD','INSTAGRAM_STORY'],workspace_id:'ws_solo'}],'A placement not asked for is read with every placement');
    await p.waitForTimeout(350);await p.screenshot({path:resolve(output,'solo-meta-frames-light-820.png'),fullPage:true});
    await p.close();}
  {const {p,f}=await openSolo('solo-missing');await f.locator('.pv-note').waitFor();
    assert.equal(await f.locator('#pv-title').innerText(),'Google Ads ad '+BF_MISSING);
    assert.equal(await f.locator('.pv-note .pv-nt').innerText(),'Google could not show this ad.');
    assert.equal(await f.locator('.pv-note .pv-nb').innerText(),'This ad was not found in this account.');
    assert.equal(await f.locator('.pv-note .dot').count(),0,'Said calmly');
    assert.equal(await f.locator('.pv-bar').isVisible(),false,'No placements to pick for an ad that could not be read');
    await p.waitForTimeout(250);await p.screenshot({path:resolve(output,'solo-error-dark-390.png'),fullPage:true});
    await f.locator('.pv-note .btn').filter({hasText:'Try again'}).click();
    await p.waitForFunction(()=>received.some(x=>x.method==='tools/call'&&x.params.name==='google_ads_get_ad_preview'));
    assert.deepEqual(await toolCalls(p,'google_ads_get_ad_preview'),[{customerId:'2223334445',adId:BF_MISSING,workspace_id:'ws_solo'}]);
    await f.locator('.pv-note .pv-nb').filter({hasText:'This ad was not found in this account.'}).waitFor();
    await p.close();}
  {const {p,f}=await openSolo('solo-pinterest',{init:()=>{window.noTools=true;}});await f.locator('.pn-media[data-loaded]').waitFor();
    assert.equal(await f.locator('#pv-refresh').isVisible(),false);assert.equal(await f.locator('#pv-dock').isVisible(),false);
    assert.equal(await f.locator('#pv-foot').innerText(),'To refresh it, ask the assistant to show this preview again.');
    assert.deepEqual(await toolCalls(p,'pinterest_get_ad_preview'),[]);
    await p.waitForTimeout(250);await p.screenshot({path:resolve(output,'solo-no-server-tools-dark-390.png'),fullPage:true});
    await p.close();}
  assert.equal(googleHits.length,0,'ads.google.com is never requested by the card');
  assert.ok(ttHits.length&&ttHits.every(h=>h.startsWith('https://ads.tiktok.com/ad_preview_tool?')),'Only the local stub of TikTok\'s preview page');
  assert.ok(pinHits.length&&pinHits.every(h=>h.startsWith('https://ads.pinterest.com/ad-preview/')),'Only the local stub of Pinterest\'s preview page');
  console.log(`TikTok, Pinterest, Google previews: ${ttHits.length} TikTok and ${pinHits.length} Pinterest stub frames, ${googleHits.length} Google requests`);
  assert.ok(fbHits.length&&fbHits.every(h=>h.startsWith('https://www.facebook.com/ads/api/preview_iframe.php?')),'Only the local stub of Meta\'s preview page was requested');
  console.log(`Meta preview: ${fbHits.length} stub frames served, none from facebook.com`);
  assert.deepEqual(errors,[]);console.log(`Launcher browser checks passed. Screenshots: ${output}`);
} finally {await browser?.close();await new Promise(r=>server.close(r));}
