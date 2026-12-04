import {describe,it,expect,vi} from "vitest";
import {getCreativeTrends,metricDeltas,previousPeriod} from "../src/creative-trends";
import {resolveViewPeriod,readView,saveView,deleteView} from "../src/creative-views";
import {saveViewArgs,trendsArgs,viewConfig} from "../src/creative-workspace-schema";
import {callTool,listTools,preflight} from "../src/gateway";
import type {ToolCall} from "../src/creative-performance";
import type {Sql} from "../src/db";
import type {BoundAccount} from "../src/types";

const account:BoundAccount={orgId:"org-a",clerkUserId:"user-a",plan:"enterprise",dev:true,orgCreatedAt:"2026-01-01"};
const config=viewConfig.parse({platform:"tiktok_ads",account_id:"123",displayMode:"gallery",periodSpec:{type:"none"},metrics:[],sort:{key:"",direction:"asc"}});
const input=trendsArgs.parse({platform:"tiktok_ads",account_id:"123",since:"2026-07-01",until:"2026-07-03",metrics:["spend","ctr","reach"],subject:{type:"ad",ids:["1"]}});
const json=(result:Awaited<ReturnType<typeof callTool>>)=>result.structuredContent??JSON.parse((result.content[0] as {text:string}).text);

describe("reusable creative view contracts",()=>{
  it("resolves rolling dates at local midnight across DST, leap months and year boundaries",()=>{
    expect(resolveViewPeriod({type:"relative",preset:"last_7_complete_days",timezone:"America/Los_Angeles"},new Date("2026-03-09T06:00Z"))).toEqual({since:"2026-03-01",until:"2026-03-07"});
    expect(resolveViewPeriod({type:"relative",preset:"previous_month",timezone:"Europe/Paris"},new Date("2024-03-01T12:00Z"))).toEqual({since:"2024-02-01",until:"2024-02-29"});
    expect(resolveViewPeriod({type:"relative",preset:"previous_month",timezone:"UTC"},new Date("2026-01-09T12:00Z"))).toEqual({since:"2025-12-01",until:"2025-12-31"});
  });
  it("preserves fixed dates and inventory, rejects media, secrets and malformed configs",()=>{
    expect(resolveViewPeriod({type:"none"})).toBeNull();
    expect(resolveViewPeriod({type:"fixed",since:input.since,until:input.until})).toEqual({since:input.since,until:input.until});
    expect(viewConfig.safeParse({...config,thumbnail:"https://signed.example"}).success).toBe(false);
    expect(viewConfig.safeParse({...config,displayMode:"performance"}).success).toBe(false);
    expect(viewConfig.safeParse({...config,periodSpec:{type:"fixed",since:"2026-02-30",until:"2026-03-01"}}).success).toBe(false);
    expect(viewConfig.safeParse({...config,metrics:["arbitrary"]}).success).toBe(false);
    expect(viewConfig.safeParse({...config,periodSpec:{type:"relative",preset:"previous_month",timezone:"Moon/Base"}}).success).toBe(false);
    expect(saveViewArgs.safeParse({name:"A",config,id:"60cf3c10-346f-481f-ab55-1c9f08e703c8"}).success).toBe(false);
  });
  it("every storage read/update/delete binds both organisation and user",async()=>{
    const queries:{text:string;values:unknown[]}[]=[];
    const sql=(async(parts:TemplateStringsArray,...values:unknown[])=>{queries.push({text:parts.join("?"),values});return [];}) as unknown as Sql;
    await expect(readView(sql,account,"foreign-id")).rejects.toThrow("unavailable");
    await expect(saveView(sql,account,{id:"foreign-id",revision:1,name:"name",config})).rejects.toThrow("changed");
    await expect(deleteView(sql,account,"foreign-id",1)).rejects.toThrow("changed");
    for(const q of queries){expect(q.text).toContain("org_id=? AND workspace_id=? AND clerk_user_id=?");expect(q.values).toContain(account.orgId);expect(q.values).toContain(account.clerkUserId);}
    expect(queries[1].text).toContain("revision=?");expect(queries[2].text).toContain("deleted_at=now()");
  });
  it("does not reveal revoked or other platform views, or write inaccessible configurations",async()=>{
    const rows=[{id:"60cf3c10-346f-481f-ab55-1c9f08e703c8",name:"A",client_label:null,revision:1,updated_at:"2026-09-01",config},
      {id:"60cf3c10-346f-481f-ab55-1c9f08e703c9",name:"B",revision:1,updated_at:"2026-09-01",config:{...config,account_id:"456"}}];
    const sql=vi.fn(async(parts:TemplateStringsArray)=>parts.join("").includes("FROM ad_connections")?[{platform:"tiktok_ads",account_ids:["123"]}]:rows) as unknown as Sql;
    expect(json(await callTool("list_creative_views",{},account,sql,{})).views).toHaveLength(1);
    expect(json(await callTool("list_creative_views",{},account,sql,{},"meta_ads")).views).toEqual([]);
    const denied=await callTool("save_creative_view",{name:"test",config:{...config,account_id:"789"}},account,sql,{});
    expect(denied.isError).toBe(true);
    expect((sql as unknown as ReturnType<typeof vi.fn>).mock.calls.some(args=>args[0].join("").includes("INSERT"))).toBe(false);
  });
  it("advertises the interactive open tool and allows preference storage on read plans",async()=>{
    const tools=await listTools(null,account);
    expect(tools.find(t=>t.name==="open_creative_view")?._meta).toBeDefined();
    expect(preflight("save_creative_view",account)).toBeNull();
    expect((await callTool("save_creative_view",{name:"test",config},account,null,{})).isError).toBe(true);
  });
});

describe("daily creative evidence",()=>{
  it("compares an equal-length prior period and handles undefined relative change",()=>{
    expect(previousPeriod(input)).toEqual({since:"2026-06-28",until:"2026-06-30"});
    expect(metricDeltas({spend:20,ctr:2,reach:null},{spend:0,ctr:1,reach:20},"tiktok_ads")).toEqual({spend:{absolute:20,relativePercent:null,percentagePoints:null},ctr:{absolute:1,relativePercent:100,percentagePoints:1},reach:{absolute:null,relativePercent:null,percentagePoints:null}});
  });
  it("keeps null days and real zeros, weights rates, reads period reach separately and keeps identical IDs",async()=>{
    const call=vi.fn<ToolCall>(async(name,args)=>{
      if(name==="tiktok_get_advertiser_info")return {data:{list:[{currency:"EUR",timezone:"Europe/Paris"}]}};
      expect(args.adIds).toEqual(["1"]);
      const previous=args.startDate==="2026-06-28";
      if((args.dimensions as string[]).includes("stat_time_day"))return {data:[{ad_id:"1",stat_time_day:previous?"2026-06-28 00:00:00":"2026-07-01 00:00:00",spend:20,clicks:2,impressions:200,reach:150},
        {ad_id:"1",stat_time_day:previous?"2026-06-29":"2026-07-02",spend:0,clicks:0,impressions:0,reach:0}]};
      return {data:[{ad_id:"1",spend:previous?10:20,clicks:3,impressions:500,reach:180}]};
    });
    const r=await getCreativeTrends(call,input);
    expect(r.daily).toEqual([{date:"2026-07-01",metrics:{spend:20,ctr:1,reach:150}},{date:"2026-07-02",metrics:{spend:0,ctr:null,reach:0}},{date:"2026-07-03",metrics:{spend:null,ctr:null,reach:null}}]);
    expect(r.totals).toEqual({spend:20,ctr:0.6,reach:180});expect(r.comparison?.totals.reach).toBe(180);
    expect(r.comparison?.deltas.spend.relativePercent).toBe(100);expect(r.firstSeen).toBeNull();expect(r.currency).toBe("EUR");
    expect(r.period).toEqual({since:input.since,until:input.until});expect(call).toHaveBeenCalledTimes(5);
  });
  it("does not invent reach across multiple ads, or accept mismatched IDs/dates",async()=>{
    const call:ToolCall=async(name,args)=>name==="tiktok_get_advertiser_info"?{}:{data:[{ad_id:"1",stat_time_day:args.startDate,reach:50,spend:5,impressions:100,clicks:5},{ad_id:"2",stat_time_day:args.startDate,reach:50,spend:15,impressions:900,clicks:9}]};
    const r=await getCreativeTrends(call,{...input,subject:{type:"ad",ids:["1","2"]},compare_previous:false});
    expect(r.totals).toMatchObject({spend:20,reach:null});expect(r.totals.ctr).toBeCloseTo(1.4);
    await expect(getCreativeTrends(call,input)).rejects.toThrow("outside the selected IDs");
    await expect(getCreativeTrends(async name=>name==="tiktok_get_advertiser_info"?{}:{data:[{ad_id:"1",spend:5}]},input)).rejects.toThrow("valid daily dates");
  });
  it("deduplicates PMax field types and retains day segments and micros",async()=>{
    const q=trendsArgs.parse({...input,platform:"google_ads",metrics:["spend","ctr"],subject:{type:"asset_group_asset",ids:["22"],asset_id:"11"},compare_previous:false});
    const call:ToolCall=async(name,args)=>{
      if(name==="google_ads_get_account_details")return {currencyCode:"GBP",timeZone:"Europe/London"};
      expect(args).toMatchObject({assetId:"11",assetGroupIds:["22"]});
      const row={asset:{id:"11"},assetGroup:{id:"22"},segments:{date:input.since},metrics:{costMicros:"12000000",impressions:1000,clicks:20}};
      return {pmaxAssets:[row,{...row,assetGroupAsset:{fieldType:"SQUARE_MARKETING_IMAGE"}}]};
    };
    const r=await getCreativeTrends(call,q);expect(r.totals).toEqual({spend:12,ctr:2});expect(r.daily[0].metrics.spend).toBe(12);expect(r.comparison).toBeUndefined();
  });
  it.each(["meta_ads","pinterest_ads"] as const)("normalizes %s daily dates and source metrics with narrow ad scope",async platform=>{
    const q=trendsArgs.parse({...input,platform,metrics:["spend","ctr","revenue"],compare_previous:false});
    const call:ToolCall=async(name,args)=>{
      if(name==="meta_get_account_details")return {currency:"EUR",timezone_name:"Europe/Paris"};
      if(name==="pinterest_list_ad_accounts")return {accounts:[{id:"123",currency:"EUR"}]};
      if(platform==="meta_ads") {expect(args.adIds).toEqual(["1"]);return {data:[{ad_id:"1",date_start:input.since,spend:10,impressions:1000,clicks:20,action_values:[{action_type:"offsite_conversion.fb_pixel_purchase",value:"50"}]}]};}
      expect(args.entityIds).toEqual(["1"]);return {rows:[{AD_ID:"1",DATE:input.since,SPEND_IN_DOLLAR:10,IMPRESSION_1:1000,CLICKTHROUGH_1:20,TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR:50000000}]};
    };
    const r=await getCreativeTrends(call,q);expect(r.totals).toEqual({spend:10,ctr:2,revenue:50});expect(r.daily[0].metrics).toEqual(r.totals);
  });
  it("validates bounded scope before source calls and preserves a failed prior period as an error",async()=>{
    expect(trendsArgs.safeParse({...input,until:"2026-12-31"}).success).toBe(false);
    expect(trendsArgs.safeParse({...input,subject:{type:"ad",ids:["arbitrary"]}}).success).toBe(false);
    expect(trendsArgs.safeParse({...input,platform:"google_ads"}).success).toBe(false);
    const call:ToolCall=async(name,args)=>{if(name==="tiktok_get_advertiser_info")return {};if(args.startDate!==input.since)throw Error("Provider unavailable");return {data:[]};};
    await expect(getCreativeTrends(call,input)).rejects.toThrow("Provider unavailable");
  });
});
