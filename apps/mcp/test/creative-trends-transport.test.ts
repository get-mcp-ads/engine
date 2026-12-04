import {afterEach,it,expect,vi} from "vitest";
import {collect} from "../src/registry";
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
it("serializes TikTok ad filters as the required JSON string and preserves daily dimensions",async()=>{
  const requests:URL[]=[];
  vi.stubGlobal("fetch",vi.fn(async(url:unknown)=>{
    const u=new URL(String(url));requests.push(u);
    return new Response(JSON.stringify({code:0,message:"OK",data:{list:[],page_info:{total_page:1,page:1,total_number:0}}}),{headers:{"content-type":"application/json"}});
  }));
  const tool=collect("tiktok_ads",{accessToken:"fixture"}).find(t=>t.name==="tiktok_get_insights")!;
  const r=await tool.handler({advertiserId:"123",dataLevel:"AUCTION_AD",dimensions:["ad_id","stat_time_day"],metrics:["spend","impressions"],startDate:"2026-07-01",endDate:"2026-07-31",adIds:["1","2"]}) as {isError?:boolean};
  expect(r.isError).not.toBe(true);
  const report=requests.find(u=>u.pathname.includes("report/integrated"))!;
  expect(JSON.parse(report.searchParams.get("filtering")!)).toEqual([{field_name:"ad_ids",filter_type:"IN",filter_value:'["1","2"]'}]);
  expect(JSON.parse(report.searchParams.get("dimensions")!)).toEqual(["ad_id","stat_time_day"]);
});
it("sends Meta ad filters on each planned insight request alongside daily granularity",async()=>{
  const requests:URL[]=[];
  vi.stubGlobal("fetch",vi.fn(async(url:unknown)=>{const u=new URL(String(url));requests.push(u);return new Response(JSON.stringify({data:[]}),{headers:{"content-type":"application/json"}});}));
  const tool=collect("meta_ads",{accessToken:"fixture"}).find(t=>t.name==="meta_get_insights")!;
  const r=await tool.handler({adAccountId:"act_123",level:"ad",metrics:["spend","impressions"],timeRange:{since:"2026-07-01",until:"2026-07-31"},timeIncrement:1,adIds:["1","2"]}) as {isError?:boolean};
  expect(r.isError).not.toBe(true);expect(requests.length).toBeGreaterThan(0);
  for(const u of requests){expect(JSON.parse(u.searchParams.get("filtering")!)).toEqual([{field:"ad.id",operator:"IN",value:["1","2"]},
    {field:"ad.effective_status",operator:"IN",value:["ACTIVE","PAUSED","DELETED","ARCHIVED","CAMPAIGN_PAUSED","ADSET_PAUSED","IN_PROCESS","WITH_ISSUES","PENDING_REVIEW","DISAPPROVED","PENDING_BILLING_INFO","PREAPPROVED"]}]);
    expect(u.searchParams.get("time_increment")).toBe("1");}
});
it("reads Meta ad IDs again without the status filter when Meta refuses it (code 100), and keeps an explicit status",async()=>{
  const filters:unknown[]=[];
  vi.stubGlobal("fetch",vi.fn(async(url:unknown)=>{const f=JSON.parse(new URL(String(url)).searchParams.get("filtering")!);filters.push(f);
    return f.length>1&&f[1].field==="ad.effective_status"&&f[1].value.length>1?new Response(JSON.stringify({error:{message:"(#100) Invalid parameter",type:"OAuthException",code:100}}),{status:400,headers:{"content-type":"application/json"}})
      :new Response(JSON.stringify({data:[{ad_id:"1",date_start:"2025-11-03",spend:"5"}]}),{headers:{"content-type":"application/json"}});}));
  const tool=collect("meta_ads",{accessToken:"fixture"}).find(t=>t.name==="meta_get_insights")!;
  const r=await tool.handler({adAccountId:"act_123",level:"ad",metrics:["spend"],timeRange:{since:"2025-11-01",until:"2025-11-30"},timeIncrement:1,adIds:["1"]}) as {isError?:boolean;content:{text:string}[]};
  expect(r.isError).not.toBe(true);expect(JSON.parse(r.content[0].text).data).toHaveLength(1);
  expect(filters.at(-1)).toEqual([{field:"ad.id",operator:"IN",value:["1"]}]);
  expect(JSON.parse(r.content[0].text).notes.at(-1)).toMatch(/^Ads of every status were asked with an ad\.effective_status filter added by this tool .*paused, archived and deleted ads may be missing from these rows\.$/);
  filters.length=0;
  await tool.handler({adAccountId:"act_123",level:"ad",metrics:["spend"],timeRange:{since:"2025-11-01",until:"2025-11-30"},timeIncrement:1,adIds:["1"],effectiveStatus:"PAUSED"});
  expect(filters).toEqual([[{field:"ad.id",operator:"IN",value:["1"]},{field:"ad.effective_status",operator:"IN",value:["PAUSED"]}]]);
});
