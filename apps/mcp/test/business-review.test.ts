import {describe,it,expect,vi} from "vitest";
import {loadBusinessSource,newBusinessReview,finishBusinessSource,businessPayload,businessText,sourceReportRequest} from "../src/business-review";
import {businessProfile,businessSource,saveBusinessDecision,type BusinessClient,type BusinessSource} from "../src/business-schema";
import {planQueries} from "../src/sources/meta_ads/platforms/meta/query-planner";
import {planQuery as tiktokPlan} from "../src/sources/tiktok_ads/platforms/tiktok/query-planner";
import {planQuery as googlePlan} from "../src/sources/google_ads/platforms/google-ads/query-planner";
import {planGA4Query} from "../src/sources/ga4/platforms/ga4/query-planner";
import {PINTEREST_REPORTING_COLUMN_SET} from "../src/sources/pinterest_ads/platforms/pinterest/catalog/api-v5.generated";
const period={since:"2026-07-01",until:"2026-07-07"},previous={since:"2026-06-24",until:"2026-06-30"};
const sources=["meta_ads","tiktok_ads","google_ads","pinterest_ads","ga4","search_console"].map(platform=>businessSource.parse({platform,account_id:platform==="search_console"?"sc-domain:example.com":"123"}));
const client:BusinessClient={id:"11111111-1111-4111-8111-111111111111",revision:1,updatedAt:"2026-07-08",name:"Business client",sources,notes:"PRIVATE_NOTES",objective:"Understand acquisition"};
function fake(s:BusinessSource){return vi.fn(async(name:string,args:Record<string,unknown>)=>{
 if(name==="tiktok_get_advertiser_info")return {data:{list:[{advertiser_id:"123",currency:"EUR",timezone:"Europe/Paris"}]}};
 if(name==="pinterest_list_ad_accounts")return {accounts:[{id:"123",currency:"EUR"}]};
 if(name==="ga4_get_property_configuration")return {property:{currencyCode:"EUR",timeZone:"Europe/Paris"}};
 if(name.endsWith("account_details"))return {currency:"EUR",timezone_name:"Europe/Paris"};
 const old=args.startDate===previous.since||(args.timeRange as any)?.since===previous.since||(args.dateRange as any)?.startDate===previous.since;
 const detail=args.level==="campaign"||args.level==="CAMPAIGN"||args.dataLevel==="AUCTION_CAMPAIGN"||args.resource==="campaign"||(args.dimensions as string[])?.some(d=>["page","sessionDefaultChannelGroup"].includes(d));
 const factor=old?1:2;
 let row:Record<string,unknown>={campaign_id:"campaign-1",campaign_name:"Real campaign",spend:factor*100,impressions:1000,clicks:50,conversion:5,actions:[{action_type:"offsite_conversion.fb_pixel_purchase",value:5},{action_type:"omni_purchase",value:10}],sessionDefaultChannelGroup:"Paid Social",sessions:factor*100,engagedSessions:50,keyEvents:10,ecommercePurchases:5,purchaseRevenue:factor*80,page:"https://example.com/page",ctr:5,position:4};
 if(s.platform==="google_ads")row={"campaign.id":"campaign-1","campaign.name":"Real campaign","metrics.cost_micros":factor*100000000,"metrics.impressions":1000,"metrics.clicks":50,"metrics.conversions":5};
 if(s.platform==="pinterest_ads")row={CAMPAIGN_ID:"campaign-1",CAMPAIGN_NAME:"Real campaign",SPEND_IN_DOLLAR:factor*100,IMPRESSION_1:1000,CLICKTHROUGH_1:50,TOTAL_CHECKOUT:5};
 if(detail){row={...row};if(s.platform==="ga4")row.sessions=9999;else if(s.platform==="google_ads")row["metrics.cost_micros"]=9999000000;else if(s.platform==="pinterest_ads")row.SPEND_IN_DOLLAR=9999;else row.spend=9999;}
 return {[s.platform==="pinterest_ads"?"rows":"data"]:[row]};
 });}
describe("business evidence across every current source",()=>{
 it.each(sources)("keeps true totals, definitions and native units for $platform",async s=>{
 const call=fake(s),r=await loadBusinessSource(call,s,period,previous);
 expect(r.status).toBe("ready");expect(r.breakdown.rows[0].id).toBeTruthy();expect(call).toHaveBeenCalledTimes(s.platform==="search_console"?4:5);
 if(!["ga4","search_console"].includes(s.platform)){expect(r.metrics.find(m=>m.key==="spend")).toMatchObject({current:200,previous:100,absolute:100,relativePercent:100});expect(r.metrics.find(m=>m.key==="cpa")?.current).toBe(40);expect(r.metrics.find(m=>m.key==="ctr")?.current).toBe(5);}
 if(s.platform==="ga4"){expect(r.metrics.find(m=>m.key==="sessions")?.current).toBe(200);expect(r.metrics.find(m=>m.key==="engagementRate")?.current).toBe(25);}
 if(s.platform==="search_console"){expect(r.metrics.find(m=>m.key==="ctr")?.current).toBe(5);expect(r.timezone).toBe("America/Los_Angeles");}
 expect(r.metrics.every(m=>m.direction==="neutral"&&m.definition)).toBe(true);
 });
 it("uses valid native query plans",()=>{
 for(const s of sources)for(const detail of [false,true]){
 const a=sourceReportRequest(s,period,detail).arguments as any;
 if(s.platform==="meta_ads")expect(planQueries({...a,breakdowns:[]}).errors).toEqual([]);
 if(s.platform==="tiktok_ads")expect(tiktokPlan({...a,serviceType:"AUCTION",reportType:"BASIC",pageSize:1000,maxRows:30}).errors).toEqual([]);
 if(s.platform==="google_ads")expect(googlePlan({...a,filters:[]}).errors).toEqual([]);
 if(s.platform==="ga4")expect(planGA4Query({...a,dateRange:{startDate:period.since,endDate:period.until}}).errors).toEqual([]);
 if(s.platform==="pinterest_ads")expect(a.columns.every((c:string)=>PINTEREST_REPORTING_COLUMN_SET.has(c))).toBe(true);
 }
 });
 it("retains missing periods and zero denominators without invented changes",async()=>{
 const s=sources[1],base=fake(s),call=vi.fn(async(n:string,a:any)=>n==="tiktok_get_insights"&&a.startDate===previous.since?{data:[]}:base(n,a));
 const r=await loadBusinessSource(call,s,period,previous);expect(r.status).toBe("partial");expect(r.metrics.every(m=>m.previous===null&&m.relativePercent===null)).toBe(true);
 const zero=await loadBusinessSource(async(n,a)=>n==="tiktok_get_insights"?{data:[{advertiser_id:"123",campaign_id:"a",spend:0,impressions:0,clicks:0,conversion:0}]}:base(n,a),s,period,previous);
 expect(zero.metrics.find(m=>m.key==="spend")?.current).toBe(0);expect(zero.metrics.find(m=>m.key==="cpc")?.current).toBeNull();expect(zero.metrics.every(m=>m.relativePercent===null)).toBe(true);
 });
 it("keeps other sources available, resumes deterministically and provides CLI actions",async()=>{
 let r=newBusinessReview(client,period);expect(businessPayload(r).nextAction?.tool).toBe("continue_business_review");
 const failed=await loadBusinessSource(async()=>{throw Error("private upstream token");},sources[0],period,previous);
 expect(failed.status).toBe("error");expect(JSON.stringify(failed)).not.toContain("private upstream token");r=finishBusinessSource(r,failed);
 for(const s of sources.slice(1))r=finishBusinessSource(r,await loadBusinessSource(fake(s),s,period,previous));
 expect(r.status).toBe("partial");expect(businessPayload(r).progress).toEqual({completed:6,total:6,failed:1});expect(businessPayload(r).nextAction).toBeNull();expect(businessText(r)).toContain("open_business_review");expect(businessText(r)).not.toContain("PRIVATE_NOTES");
 });
 it("marks selected rows and GA4 privacy-limited results",async()=>{
 const s=sources[4],base=fake(s);const r=await loadBusinessSource(async(n,a)=>{const out:any=await base(n,a);return n==="ga4_run_report"?{...out,metadata:{subjectToThresholding:true},totalRowCount:900}:out;},s,period,previous);
 expect(r.status).toBe("partial");expect(r.breakdown.partial).toBe(true);expect(r.warnings.join(" ")).toContain("thresholding");expect(r.metrics.find(m=>m.key==="sessions")?.current).toBe(200);
 });
 it("supports client-specific result metrics",async()=>{
 const s=businessSource.parse({platform:"meta_ads",account_id:"act_123",result_metric:"leads"}),base=fake(s);
 const r=await loadBusinessSource(async(n,a)=>{const out:any=await base(n,a);if(n==="meta_get_insights")out.data[0].actions.push({action_type:"offsite_conversion.fb_pixel_lead",value:20});return out;},s,period,previous);
 expect(r.metrics.find(m=>m.key==="leads")?.current).toBe(20);expect(r.metrics.find(m=>m.key==="cpa")?.current).toBe(10);expect(r.metrics.some(m=>m.key==="conversions")).toBe(false);
 expect(businessSource.safeParse({platform:"tiktok_ads",account_id:"1",result_metric:"reach"}).success).toBe(false);
 });
 it("validates scopes and true calendar dates",()=>{
 expect(businessProfile.safeParse({name:"A",sources:[sources[0],sources[0]]}).success).toBe(false);
 expect(businessSource.parse({platform:"search_console",account_id:"https://my-client.example/"}).account_id).toBe("https://my-client.example/");
 expect(saveBusinessDecision.safeParse({review_id:client.id,revision:0,request_id:client.id,title:"Test",follow_up_on:"2026-02-30"}).success).toBe(false);
 });
});
