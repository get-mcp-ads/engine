import {afterEach,it,expect,vi} from "vitest";
import {z} from "zod";
import {collect} from "../src/registry";
import {businessSource} from "../src/business-schema";
import {loadLandingSource,landingPages,newLandingReview} from "../src/landing-review";
import {finishBusinessSource} from "../src/business-review";
const p={since:"2026-07-01",until:"2026-07-07"},before={since:"2026-06-24",until:"2026-06-30"};
const config={site_origin:"https://shop.example",min_sessions:100};
const json=(v:unknown)=>new Response(JSON.stringify(v),{headers:{"content-type":"application/json"}});
const credentials={accessToken:"fixture",clientId:"fixture",clientSecret:"fixture",refreshToken:"fixture",developerToken:"fixture"};
const invoke=(platform:any)=>async(name:string,args:Record<string,unknown>)=>{const t=collect(platform,credentials).find(t=>t.name===name)!;const out=await t.handler(z.object(t.shape).parse(args)) as any;if(out.isError)throw Error("Source failure");return JSON.parse(out.content[0].text);};
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});

it.each(["tiktok_ads","meta_ads","google_ads","ga4","search_console"])("loads %s landing evidence through real registered handlers and native HTTP shapes",async platform=>{
 const requests:{url:URL;body:any}[]=[];
 vi.stubGlobal("fetch",vi.fn(async(input:unknown,init?:RequestInit)=>{
  const u=new URL(String(input)),body=init?.body&&String(init.body).startsWith("{")?JSON.parse(String(init.body)):{};requests.push({url:u,body});
  if(u.hostname==="oauth2.googleapis.com")return json({access_token:"fixture",expires_in:3600,token_type:"Bearer"});
  if(platform==="tiktok_ads"){
   if(u.pathname.includes("advertiser/info"))return json({code:0,data:{list:[{advertiser_id:"123",currency:"EUR",timezone:"Europe/Paris"}]}});
   if(u.pathname.includes("/ad/get"))return json({code:0,data:{list:[{ad_id:"456",ad_name:"Real TikTok ad",campaign_id:"789",landing_page_url:"https://shop.example/shoes?ttclid=abc"}],page_info:{total_page:1,page:1,total_number:1}}});
   return json({code:0,data:{list:[{dimensions:{advertiser_id:"123",ad_id:"456",ad_name:"Real TikTok ad"},metrics:{spend:"100",impressions:"1000",clicks:"20",conversion:"5"}}],page_info:{total_page:1,page:1,total_number:1}}});
  }
  if(platform==="meta_ads"){
   if(u.pathname.endsWith("/insights"))return json({data:[{account_id:"123",ad_id:"456",ad_name:"Real Meta ad",campaign_id:"789",campaign_name:"Summer",spend:"100",impressions:"1000",clicks:"20",actions:[{action_type:"offsite_conversion.fb_pixel_purchase",value:"5"}]}]});
   if(u.searchParams.get("ids"))return json({"456":{id:"456",name:"Real Meta ad",creative:{name:"FILE.png",object_story_spec:{link_data:{link:"https://shop.example/shoes?fbclid=abc"}}}}});
   if(u.pathname.endsWith("/ads"))return json({data:[{id:"456",account_id:"123",name:"Real Meta ad",creative:{name:"FILE.png",object_story_spec:{link_data:{link:"https://shop.example/shoes?fbclid=abc"}}}}]});
   return json({id:"act_123",currency:"EUR",timezone_name:"Europe/Paris"});
  }
  if(platform==="google_ads"){
   const row={customer:{id:"123",currencyCode:"EUR",timeZone:"Europe/Paris"},campaign:{id:"789",name:"Summer search"},adGroup:{id:"456",name:"Shoes"},landingPageView:{resourceName:"customers/123/landingPageViews/abc",unexpandedFinalUrl:"https://shop.example/shoes?gclid=abc"},metrics:{costMicros:"100000000",impressions:"1000",clicks:"20",conversions:5}};
   return json(u.pathname.endsWith(":searchStream")?[{results:[row]}]:{results:[row]});
  }
  if(platform==="ga4"){
   if(u.pathname.endsWith(":batchRunReports"))return json({reports:body.requests.map((q:any)=>({dimensionHeaders:q.dimensions.map((d:any)=>({name:d.name})),metricHeaders:q.metrics.map((m:any)=>({name:m.name,type:"TYPE_FLOAT"})),rows:[{dimensionValues:q.dimensions.map((d:any)=>({value:({landingPagePlusQueryString:"/shoes",deviceCategory:"mobile",sessionSourceMedium:"tiktok / paid"} as any)[d.name]})),metricValues:q.metrics.map((m:any)=>({value:String(({sessions:100,engagedSessions:50,keyEvents:10,ecommercePurchases:5,purchaseRevenue:100,sessionKeyEventRate:.1} as any)[m.name])}))}],rowCount:1,metadata:{currencyCode:"EUR",timeZone:"Europe/Paris"}}))});
   return json({name:"properties/123",currencyCode:"EUR",timeZone:"Europe/Paris"});
  }
  return json({rows:[{keys:["https://shop.example/shoes"],clicks:20,impressions:1000,ctr:.02,position:4}],responseAggregationType:"byPage"});
 }));
 const source=businessSource.parse({platform,account_id:platform==="search_console"?"sc-domain:shop.example":"123"}),r=await loadLandingSource(invoke(platform),source,p,before,config);
 expect(r.status,r.error||r.warnings.join(" ")).toBe("ready");
 const page=r.breakdown.rows[0];expect(page.id).toBe("https://shop.example/shoes");
 if(platform==="ga4"){
  expect(page.current.sessionKeyEventRate).toBe(10);expect(page.current.sessions).toBe(100);
  const native=requests.filter(r=>r.url.pathname.endsWith(":batchRunReports"));expect(native).toHaveLength(4);
  expect(native[0].body.requests[0].dimensionFilter.andGroup.expressions[0].filter.stringFilter.value).toBe("shop.example");
 }else{expect(page.current.ctr).toBeCloseTo(2);if(platform!=="search_console")expect(page.current.spend).toBe(100);}
 if(platform==="tiktok_ads"){
  const targeted=requests.find(r=>r.url.pathname.includes("ad/get")&&r.url.searchParams.get("filtering")?.includes("456"));
  expect(targeted?.url.searchParams.get("filtering")).toContain("STATUS_ALL");
  const adReports=requests.filter(r=>r.url.searchParams.get("data_level")==="AUCTION_AD");
  expect(adReports).toHaveLength(2);
  for(const r of adReports){expect(r.url.searchParams.get("order_field")).toBe("spend");expect(r.url.searchParams.get("order_type")).toBe("DESC");}
 }
 if(platform==="google_ads")expect(r.landing?.records[0]).toMatchObject({entityType:"landing_page",adId:null,campaignName:"Summer search"});
});

it("resolves migrated TikTok ads through their exact Smart+ parent without assigning catalog or multiple destinations",async()=>{
 let parentReads=0;
 vi.stubGlobal("fetch",vi.fn(async(input:unknown)=>{
  const u=new URL(String(input));
  if(u.pathname.includes("advertiser/info"))return json({code:0,data:{list:[{advertiser_id:"123",currency:"EUR",timezone:"Europe/Paris"}]}});
  if(u.pathname.includes("/smart_plus/ad/get")){
   parentReads++;expect(JSON.parse(u.searchParams.get("filtering")!).smart_plus_ad_ids).toEqual(["11","12","13","14"]);
   return json({code:0,data:{list:[
    {smart_plus_ad_id:"11",advertiser_id:"123",ad_name:"Parent is not the reporting ad name",ad_configuration:{product_info_enabled:"NON_CATALOG",product_set_id:"0"},landing_page_url_list:[{landing_page_url:"https://shop.example/shoes?utm_id=__CAMPAIGN_ID__"}]},
    {smart_plus_ad_id:"12",advertiser_id:"123",ad_configuration:{product_info_enabled:"CATALOG"},landing_page_url_list:[{landing_page_url:"https://shop.example/shoes"}]},
    {smart_plus_ad_id:"13",advertiser_id:"123",ad_configuration:{product_info_enabled:"NON_CATALOG"},landing_page_url_list:[{landing_page_url:"https://shop.example/shoes"},{landing_page_url:"https://shop.example/bags"}]},
   ]}});
  }
  if(u.pathname.includes("/ad/get"))return json({code:0,data:{list:[1,2,3,4].map(id=>({ad_id:String(id),ad_name:"Actual ad "+id,smart_plus_ad_id:String(id+10)}))}});
  const detail=u.searchParams.get("data_level")==="AUCTION_AD";
  return json({code:0,data:{list:(detail?[1,2,3,4]:[1]).map(id=>({dimensions:{ad_id:String(id),advertiser_id:"123"},metrics:{spend:"100",impressions:"1000",clicks:"20",conversion:"5"}})),page_info:{total_page:1,page:1,total_number:detail?4:1}}});
 }));
 const r=await loadLandingSource(invoke("tiktok_ads"),businessSource.parse({platform:"tiktok_ads",account_id:"123"}),p,before,config);
 expect(parentReads).toBe(1);expect(r.breakdown.rows).toHaveLength(1);expect(r.breakdown.rows[0].current.spend).toBe(100);
 expect(r.landing?.records[0]).toMatchObject({adId:"1",name:"Actual ad 1",url:"https://shop.example/shoes",destinationReference:{type:"tiktok_smart_plus",id:"11"}});
 expect(r.landing?.records.slice(1).map(r=>r.mapping)).toEqual(["unavailable","ambiguous","unavailable"]);
});

it("resumes Pinterest landing jobs once per request, resolves only reporting ad IDs and never exposes report tokens",async()=>{
 let creates=0,polls=0,ready=false,adQuery:URL|undefined;
 vi.stubGlobal("fetch",vi.fn(async(input:unknown,init?:RequestInit)=>{
  const u=new URL(String(input));
  if(u.pathname.endsWith("/ad_accounts"))return json({items:[{id:"123",currency:"EUR"}]});
  if(u.pathname.endsWith("/ads")){adQuery=u;return json({items:[{id:"456",name:"Real Pinterest ad",destination_url:"https://shop.example/shoes?epik=abc"}]});}
  if(u.pathname.endsWith("/reports")){if(init?.method==="POST")return json({token:"PRIVATE_JOB_"+(++creates)});polls++;return json(ready?{report_status:"FINISHED",url:"https://reports.example/ready"}:{report_status:"IN_PROGRESS"});}
  if(u.hostname==="reports.example")return json([{AD_ID:"456",AD_NAME:"Real Pinterest ad",CAMPAIGN_ID:"789",CAMPAIGN_NAME:"Summer",SPEND_IN_DOLLAR:100,IMPRESSION_1:1000,CLICKTHROUGH_1:20,TOTAL_CHECKOUT:5}]);
  throw Error("Unexpected fixture URL");
 }));
 const source=businessSource.parse({platform:"pinterest_ads",account_id:"123"}),call=invoke("pinterest_ads");
 let r=await loadLandingSource(call,source,p,before,config);expect(r.status).toBe("pending");expect(creates).toBe(4);expect(polls).toBe(0);
 r=await loadLandingSource(call,source,p,before,config,r);expect(r.status).toBe("pending");expect(creates).toBe(4);expect(polls).toBe(4);
 ready=true;r=await loadLandingSource(call,source,p,before,config,r);expect(r.status,r.warnings.join(" ")).toBe("ready");expect(polls).toBe(8);expect(creates).toBe(4);expect(adQuery?.searchParams.get("ad_ids")).toBe("456");expect(adQuery?.searchParams.get("entity_statuses")).toContain("ARCHIVED");
 expect(r.reportState).toBeUndefined();expect(r.breakdown.rows[0]).toMatchObject({id:"https://shop.example/shoes",current:{spend:100,conversions:5}});
 const review=finishBusinessSource(newLandingReview({id:crypto.randomUUID(),revision:1,name:"Client",notes:"",objective:"",updatedAt:"",sources:[source]},{...config,...p}),r);expect(JSON.stringify(landingPages(review))).not.toContain("PRIVATE_JOB");
});
