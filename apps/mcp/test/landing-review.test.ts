import {it,expect,vi} from "vitest";
import {businessSource, type BusinessReview, type SourceResult} from "../src/business-schema";
import {createLandingReview} from "../src/landing-schema";
import {normalizeLandingUrl,loadLandingSource,newLandingReview,landingPages,landingText,aggregateLandingValues,metaDestinations} from "../src/landing-review";
import {finishBusinessSource} from "../src/business-review";
import {landingPageExpression,gaLandingRequest} from "../src/landing-analytics";
const config={site_origin:"https://shop.example",min_sessions:100};
const period={since:"2026-07-01",until:"2026-07-31"},previous={since:"2026-05-31",until:"2026-06-30"};
const source=(platform:any)=>businessSource.parse({platform,account_id:platform==="search_console"?"sc-domain:shop.example":"123"});
const review=(results:SourceResult[]):BusinessReview=>results.reduce(finishBusinessSource,newLandingReview({id:crypto.randomUUID(),revision:1,name:"Client",notes:"",objective:"Improve sales",sources:results.map(r=>r.source),updatedAt:""},{...config,...period}));

it("normalizes only explicit tracking and safe URL syntax without conflating functional destinations",()=>{
 const norm=(v:string,relative=false)=>normalizeLandingUrl(v,config.site_origin,relative);
 expect(norm("https://SHOP.example:443/Shoes?utm_source=tt&size=39&color=red#top")).toBe("https://shop.example/Shoes?size=39&color=red#top");
 expect(norm("/shoes?gclid=abc&x=a%20b&x=c+d",true)).toBe("https://shop.example/shoes?x=a%20b&x=c+d");
 for(const raw of ["javascript:alert(1)","data:text/html,foo","https://user:password@shop.example/","https://shop.example/hello world","https://shop.example/{campaign}","https://shop.example/%7Bcampaign%7D","//evil.example/path","(not set)","/\\evil.example/path"]){expect(norm(raw,raw.startsWith("/"))).toBeNull();}
 expect(norm("https://shop.example/shoes/")).not.toBe(norm("https://shop.example/shoes"));
 expect(norm("https://shop.example/Shoes")).not.toBe(norm("https://shop.example/shoes"));
 expect(norm("http://shop.example/shoes")).not.toBe(norm("https://shop.example/shoes"));
 expect(norm("https://www.shop.example/shoes")).not.toBe(norm("https://shop.example/shoes"));
 expect(norm("https://shop.example/?product=1")).not.toBe(norm("https://shop.example/?product=2"));
 expect(norm("https://shop.example/?product=__PRODUCT_ID__")).toBeNull();
 expect(norm("https://shop.example/shoes?utm_id=__CAMPAIGN_ID__")).toBe("https://shop.example/shoes");
});
it("validates bounded explicit review scope and a real key-event name",()=>{
 const input={...config,...period,client_id:crypto.randomUUID(),request_id:crypto.randomUUID()};
 expect(createLandingReview.parse(input).site_origin).toBe(config.site_origin);
 for(const change of [{site_origin:"https://shop.example/a"},{site_origin:"https://shop.example?x=1"},{key_event:"purchase);DROP"},{until:"2026-12-31"},{min_sessions:0}])expect(createLandingReview.safeParse({...input,...change}).success).toBe(false);
});
it("builds anchored page filters that accept tracking variants without merging functional parameters",()=>{
 const expression=landingPageExpression("https://shop.example/item?product=1&color=red"),re=new RegExp(expression.replaceAll("(?i:","(?:"));
 for(const path of ["/item?product=1&color=red","/item?utm_source=tt&product=1&gclid=abc&color=red&fbclid=xyz"])expect(re.test(path)).toBe(true);
 for(const path of ["/item?product=2&color=red","/item?product=1&color=red&size=39","/items?product=1&color=red","/item?color=red&product=1","/item?product=1&color=red#route"])expect(re.test(path)).toBe(false);
 const q=gaLandingRequest(period,{...config,key_event:"generate_lead"},"https://shop.example/item?product=1",false);
 expect(q.dimensions).toEqual([]);expect(q.metrics).toContain("sessionKeyEventRate:generate_lead");expect(q.limit).toBe(1);
});
it("extracts all explicit Meta carousel and dynamic destination alternatives, never asset URLs",()=>{
 expect(metaDestinations({creative:{image_url:"https://cdn.example/file.png",link_url:"https://shop.example/a",object_story_spec:{link_data:{link:"https://shop.example/a",child_attachments:[{link:"https://shop.example/b"}]}},asset_feed_spec:{link_urls:[{website_url:"https://shop.example/c"}]}}})).toEqual(["https://shop.example/a","https://shop.example/b","https://shop.example/c"]);
});
it("recomputes weighted rates and keeps missing, zero bases and source outcomes distinct",()=>{
 const s=source("ga4");
 const x=aggregateLandingValues([{sessions:100,sessionKeyEventRate:1,engagedSessions:10},{sessions:900,sessionKeyEventRate:9,engagedSessions:800}],s);
 expect(x.sessionKeyEventRate).toBe(8.2);expect(x.engagementRate).toBe(81);expect(x.ecommercePurchases).toBeNull();
 expect(aggregateLandingValues([{sessions:0,sessionKeyEventRate:0}],s).sessionKeyEventRate).toBeNull();
 expect(aggregateLandingValues([{sessions:100,sessionKeyEventRate:null}],s).sessionKeyEventRate).toBeNull();
 const search=aggregateLandingValues([{impressions:100,clicks:5,position:2},{impressions:900,clicks:9,position:8}],source("search_console"));expect(search.ctr).toBeCloseTo(1.4);expect(search.position).toBe(7.4);
});
function tikTokCall(){return vi.fn(async(name:string,args:any):Promise<any>=>{
 if(name==="tiktok_get_advertiser_info")return {data:{list:[{advertiser_id:"123",currency:"EUR",timezone:"Europe/Paris"}]}};
 if(name==="tiktok_get_entities_raw")return {data:{data:{list:[{ad_id:"1",ad_name:"Business Manager name",landing_page_url:"https://shop.example/shoes?utm_source=tt"},{ad_id:"2",ad_name:"Carousel",landing_page_url:"https://shop.example/shoes",landing_page_urls:["https://shop.example/bags"]},{ad_id:"3",ad_name:"Other site",landing_page_url:"https://outside.example/"}]}}};
 if(name==="tiktok_get_insights")return {data:args.dataLevel==="AUCTION_ADVERTISER"?[{spend:1000,impressions:10000,clicks:100,conversion:9}]:[1,2,3,4].filter(i=>args.startDate===period.since||i!==4).map(i=>({ad_id:String(i),ad_name:i===1?"Exact ad name.mp4":undefined,spend:i*10,impressions:1000,clicks:10,conversion:1}))};
 throw Error("unexpected "+name);
 });}
it("joins reporting ad IDs to current destinations, keeps real ad names, and never duplicates multidestination spend",async()=>{
 const call=tikTokCall(),s=await loadLandingSource(call,source("tiktok_ads"),period,previous,config),r=review([s]),pages=landingPages(r);
 expect(s.metrics.find(m=>m.key==="spend")?.current).toBe(1000);
 expect(pages.pages).toHaveLength(1);expect(pages.pages[0].sources[0].metrics.find(m=>m.key==="spend")?.current).toBe(10);
 expect(pages.pages[0].sources[0].records[0].name).toBe("Exact ad name.mp4");
 expect(pages.unassigned[0].records.map(r=>r.mapping)).toEqual(["ambiguous","outside_site","unavailable"]);
 expect(pages.unassigned[0].records[2].previous).toEqual({});
 expect(s.landing?.metadataAsOf).toBeTruthy();expect(s.status).toBe("partial");
 expect(call.mock.calls.find(c=>c[0]==="tiktok_get_entities_raw")?.[1].filtering).toEqual({ad_ids:["1","2","3","4"],primary_status:"STATUS_ALL"});
 expect(landingText(r)).toContain("get_landing_page_evidence");
});
function gaCall(options:{few?:boolean;quality?:boolean;failPrevious?:boolean;segmentsFail?:boolean;mismatch?:boolean}={}){return vi.fn(async(name:string,args:any):Promise<any>=>{
 if(name==="ga4_get_property_configuration")return {property:{currencyCode:"EUR",timeZone:"Europe/Paris"}};
 if(name!=="ga4_batch_run_reports")throw Error(name);
 return {reports:args.reports.map((q:any)=>{
 const old=q.dateRanges[0].startDate===previous.since,seg=q.dimensions.includes("deviceCategory");
 if(options.failPrevious&&old)throw Error("private upstream value");
 if(options.segmentsFail&&seg)return {error:"Segment unavailable"};
 const values={sessions:options.few?10:options.mismatch?490:500,engagedSessions:250,keyEvents:old?40:20,ecommercePurchases:old?30:15,purchaseRevenue:1000,sessionKeyEventRate:old ? .08 : .04};
 return {data:seg?[{...values,deviceCategory:"mobile",sessionSourceMedium:"tiktok / paid",sessionKeyEventRate:.02},{...values,deviceCategory:"desktop",sessionSourceMedium:"google / organic",sessionKeyEventRate:.08}]:[{...values,sessions:options.few?20:1000,...(q.dimensions.length?{landingPagePlusQueryString:"/shoes"}:{})}],rowCount:seg?2:1,metadata:options.quality?{subjectToThresholding:true}: {}};
 })};
 });}
it("uses independent GA4 page totals, exact hostname/path filters, and guarded mobile/period investigations",async()=>{
 const call=gaCall(),s=await loadLandingSource(call,source("ga4"),period,previous,config),page=landingPages(review([s])).pages[0];
 expect(page.sources[0].metrics.find(m=>m.key==="sessions")?.current).toBe(1000);
 expect(page.sources[0].metrics.find(m=>m.key==="sessionKeyEventRate")?.current).toBe(4);
 expect(page.sources[0].devices[0].metrics.find(m=>m.key==="sessionKeyEventRate")?.current).toBe(2);
 expect(page.findings.map(f=>f.kind)).toEqual(["rate_decline","mobile_gap"]);
 const requests=call.mock.calls.filter(c=>c[0]==="ga4_batch_run_reports").flatMap(c=>c[1].reports);
 expect(requests).toHaveLength(6);expect(requests[0].dimensionFilter.andGroup.expressions[0].filter).toMatchObject({fieldName:"hostName",stringFilter:{value:"shop.example",matchType:"EXACT"}});
 expect(requests[2].dimensions).toEqual([]);expect(requests[2].dimensionFilter.andGroup.expressions[1].filter.stringFilter).toMatchObject({matchType:"FULL_REGEXP"});
 const few=await loadLandingSource(gaCall({few:true}),source("ga4"),period,previous,config);expect(landingPages(review([few])).pages[0].findings).toEqual([]);
});
it("flags GA4 segments that do not reconcile while retaining the independent native page aggregate",async()=>{
 const s=await loadLandingSource(gaCall({mismatch:true}),source("ga4"),period,previous,config),p=landingPages(review([s])).pages[0];
 expect(s.status).toBe("partial");expect(p.sources[0].metrics.find(m=>m.key==="sessions")?.current).toBe(1000);
 expect(p.sources[0].devices.reduce((n,d)=>n+d.metrics.find(m=>m.key==="sessions")!.current!,0)).toBe(980);
 expect(s.warnings.join(" ")).toContain("do not reconcile");expect(p.findings.every(f=>f.detail.includes("partial"))).toBe(true);
});
it("keeps source failures and missing segments explicit, never inventing a decline from missing reporting",async()=>{
 const s=await loadLandingSource(gaCall({failPrevious:true,segmentsFail:true}),source("ga4"),period,previous,config),p=landingPages(review([s])).pages[0];
 expect(s.status).toBe("partial");expect(p.sources[0].metrics.find(m=>m.key==="sessions")?.previous).toBeNull();expect(p.sources[0].devices).toEqual([]);expect(p.findings).toEqual([]);
 expect(JSON.stringify(s)).not.toContain("private upstream value");
 const quality=await loadLandingSource(gaCall({quality:true}),source("ga4"),period,previous,config);expect(quality.status).toBe("partial");expect(quality.warnings.join(" ")).toContain("thresholding");
});
it("preserves source-level evidence and does not fabricate cross-source attribution, deduplicated conversions or combined ROAS",async()=>{
 const tt=await loadLandingSource(tikTokCall(),source("tiktok_ads"),period,previous,config),ga=await loadLandingSource(gaCall(),source("ga4"),period,previous,config),pages=landingPages(review([tt,ga]));
 expect(pages.pages).toHaveLength(1);expect(pages.pages[0].sources).toHaveLength(2);expect(pages.pages[0]).not.toHaveProperty("roas");expect(pages.pages[0]).not.toHaveProperty("totalConversions");
 expect(pages.pages[0].sources[0].mappingMethods).toEqual(["configured_destination"]);expect(pages.pages[0].sources[1].mappingMethods).toEqual(["reported_page"]);
});
