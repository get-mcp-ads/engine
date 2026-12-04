import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { AmazonAdsClient, AmazonInteger, parseAmazonJson, stringifyAmazonJson } from "@get-mcp-ads/db/amazon-ads";
import { AmazonReportsPending } from "../src/sources/amazon_ads/workspace-reports";
import { getCreativeTrends } from "../src/creative-trends";
import { buildCreativeReview } from "../src/creative-review";
import { trendsArgs, viewConfig } from "../src/creative-workspace-schema";
import { createReviewArgs } from "../src/creative-review-schema";
import { amazonPerformance } from "../src/sources/amazon_ads/performance";
const config={accessToken:"access",clientId:"client",allowedAccountIds:["EU:123"],jobSigningKey:"a".repeat(64),orgId:"org-a"};
const tool=(name:string,changes={})=>collect("amazon_ads",{...config,...changes}).find(t=>t.name===`amazon_ads_${name}`)!;
const data=(r:any)=>JSON.parse(r.content[0].text);
const accountId="EU:123",assetId="amzn1.assetlibrary.asset1.image",image="https://m.media-amazon.com/images/I/example.png";
async function confirm(name:string,args:any){const preview=data(await tool(name).handler(args));return tool(name).handler({...args,confirm:true,previewToken:preview.previewToken});}
afterEach(()=>vi.unstubAllGlobals());
describe("Amazon exact native contracts",()=>{
 it("round-trips large integer IDs without changing quoted text, money or exponents",async()=>{
  const parsed=parseAmazonJson('{"id":123456789012345678,"text":"id 123456789012345678 \\"quoted\\"","cost":1.23,"scientific":1e2}');
  expect(parsed).toEqual({id:"123456789012345678",text:'id 123456789012345678 "quoted"',cost:1.23,scientific:100});
  expect(stringifyAmazonJson({id:new AmazonInteger(parsed.id),cost:1.23})).toBe('{"id":123456789012345678,"cost":1.23}');
  expect(()=>stringifyAmazonJson({id:123456789012345678})).toThrow("Unsafe");
  vi.stubGlobal("fetch",vi.fn(async()=>new Response('{"creativeId":123456789012345678}')));
  expect(await new AmazonAdsClient("a","b").request("EU","/sd/creatives","123")).toEqual({creativeId:"123456789012345678"});
 });
 it.each(["sb","sd"])("previews %s campaign creation, rejects enabled creates and binds scope/payload",async family=>{
  const payload=family==="sb"?{name:"Test",budget:2,budgetType:"DAILY",state:"PAUSED"}:{name:"Test",budget:2,budgetType:"daily",state:"paused",tactic:"T00030"};
  const fetcher=vi.fn(async()=>Response.json(family==="sb"?{campaigns:{success:[{campaignId:"7"}],error:[]}}:[{code:"SUCCESS",campaignId:7}],{status:207}));vi.stubGlobal("fetch",fetcher);
  const name=`create_${family}_campaign`,args={accountId,payload};
  const preview=data(await tool(name).handler(args));expect(fetcher).not.toHaveBeenCalled();
  await expect(tool(name).handler({...args,accountId:"NA:123"})).rejects.toThrow("selected");
  await expect(tool(name).handler({...args,payload:{...payload,state:"ENABLED"}})).rejects.toThrow();
  await expect(tool(name).handler({...args,payload:{...payload,budget:99},confirm:true,previewToken:preview.previewToken})).rejects.toThrow("changed");
  await expect(tool(name,{orgId:"other"}).handler({...args,confirm:true,previewToken:preview.previewToken})).rejects.toThrow("workspace");
  expect(data(await confirm(name,args))).toMatchObject({applied:true,entityId:"7"});expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it("requires the exact Display parent and preserves native int64 wire IDs",async()=>{
  const large="123456789012345678";const fetcher=vi.fn(async(url,init)=>{
   if(init.method==="GET")return Response.json({campaignId:large,state:"paused"});
   expect(init.body).toContain(`"campaignId":${large}`);return Response.json([{code:"SUCCESS",adGroupId:8}],{status:207});
  });vi.stubGlobal("fetch",fetcher);
  expect(data(await confirm("create_sd_ad_group",{accountId,payload:{campaignId:large,name:"Group",state:"paused"}}))).toMatchObject({applied:true,entityId:"8"});
  await expect(tool("create_sd_ad_group").handler({accountId,payload:{campaignId:123456789012345678,name:"Group",state:"paused"}})).rejects.toThrow();
 });
 it("preserves contextual and nested audience expressions and combined creative properties",async()=>{
  const fetcher=vi.fn(async(url,init)=>String(url).includes("adGroups")?Response.json({adGroupId:8,campaignId:7,state:"paused"}):Response.json({campaignId:7,state:"paused"}));vi.stubGlobal("fetch",fetcher);
  const target=data(await tool("create_sd_target").handler({accountId,payload:{adGroupId:"8",state:"paused",expressionType:"manual",expression:[{type:"asinSameAs",value:"B0018OFKJS"}],bid:0.3}}));
  expect(target.change.proposed.expression).toEqual([{type:"asinSameAs",value:"B0018OFKJS"}]);
  const properties={headline:"Test",brandLogo:{assetId,assetVersion:"_v1"}};
  expect(data(await tool("create_sd_creative").handler({accountId,payload:{adGroupId:"8",properties}})).change.proposed.properties).toEqual(properties);
  await expect(tool("create_sd_creative").handler({accountId,payload:{adGroupId:"8",properties:{unknown:"bad"}}})).rejects.toThrow();
 });
 it("refuses cross-campaign updates and state-less creation under enabled parents",async()=>{
  vi.stubGlobal("fetch",vi.fn(async url=>String(url).includes("adGroups")?Response.json({adGroups:[{adGroupId:"8",campaignId:"7",state:"ENABLED"}]}):Response.json({campaigns:[{campaignId:"7",state:"ENABLED"}]})));
  await expect(tool("create_sb_keyword").handler({accountId,payload:{adGroupId:"8",campaignId:"9",keywordText:"test",matchType:"exact"}})).rejects.toThrow("does not belong");
  await expect(tool("create_sb_keyword").handler({accountId,payload:{adGroupId:"8",campaignId:"7",keywordText:"test",matchType:"exact"}})).rejects.toThrow("Pause its parent");
 });
 it("does not treat a native item error as success and never retries it",async()=>{
  const fetcher=vi.fn(async()=>Response.json([{code:"INVALID_ARGUMENT",description:"Bad campaign"}],{status:207}));vi.stubGlobal("fetch",fetcher);
  const result=await confirm("create_sd_campaign",{accountId,payload:{name:"Test",budget:2,budgetType:"daily",state:"paused",tactic:"T00030"}});
  expect(result).toHaveProperty("isError",true);expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it("uses versioned Brands media and excludes unsupported paused negatives",async()=>{
  const fetcher=vi.fn(async()=>Response.json([]));vi.stubGlobal("fetch",fetcher);
  await tool("get_brands").handler({accountId});expect(fetcher.mock.calls[0][1].headers.accept).toBe("application/vnd.brand.v3+json");
  await tool("get_sb_negative_keywords").handler({accountId});expect(String(fetcher.mock.calls[1][0])).toContain("enabled%2Carchived");
 });
});
describe("Amazon media import",()=>{
 it("binds S3 upload URLs to profile/workspace and rejects untrusted upload hosts",async()=>{
  const fetcher=vi.fn(async url=>Response.json(String(url).endsWith("/upload")?{url:"https://uploads.s3.eu-west-1.amazonaws.com/asset.png?signature=test"}:{assetId,versionId:"_v1",failedSpecChecks:[]}));vi.stubGlobal("fetch",fetcher);
  const prepared=data(await confirm("prepare_asset_upload",{accountId,fileName:"test.png",contentType:"image/png"}));
  expect(prepared).toMatchObject({method:"PUT",headers:{"content-type":"image/png"}});
  await expect(tool("register_uploaded_asset",{orgId:"other"}).handler({accountId,uploadToken:prepared.uploadToken,name:"test"})).rejects.toThrow("workspace");
  expect(data(await confirm("register_uploaded_asset",{accountId,uploadToken:prepared.uploadToken,name:"test"}))).toMatchObject({applied:true,assetId});
  fetcher.mockImplementation(async()=>Response.json({url:"https://evil.example/file"}));
  await expect(confirm("prepare_asset_upload",{accountId,fileName:"test.png",contentType:"image/png"})).rejects.toThrow("upload host");
 });
});
describe("Amazon asynchronous workspace",()=>{
 const args={platform:"amazon_ads",account_id:accountId,since:"2026-09-01",until:"2026-09-02",metrics:["spend","acos"],subject:{type:"ad",ids:["7"]},compare_previous:true};
 it("resumes four daily/summary reports without duplicates, invented zeros or cross-scope metadata",async()=>{
  const requested=new Map<string,any>();let counter=0;
  const upstream=vi.fn(async(name:string,a:any)=>{
   if(name.endsWith("get_profile"))return {profile:{currencyCode:"EUR",timezone:"Europe/Paris"}};
   if(name.endsWith("create_report")){const jobToken=`job${++counter}`;requested.set(jobToken,a);return {status:"PENDING",jobToken};}
   const q=requested.get(a.jobToken);return {...q,status:"COMPLETED",rows:[{adId:"7",date:q.startDate,cost:10,sales14d:50,purchases14d:1},{adId:"99",date:q.startDate,cost:999,sales14d:9999}],partial:false};
  });
  let jobs:any={};let result:any;
  for(let i=0;i<5;i++){try{result=await getCreativeTrends(upstream,trendsArgs.parse({...args,reportJobs:jobs}));}catch(e){expect(e).toBeInstanceOf(AmazonReportsPending);jobs=(e as AmazonReportsPending).reportJobs;}}
  expect(counter).toBe(4);expect(result.totals).toMatchObject({spend:10,acos:20});expect(result.daily[1].metrics.spend).toBeNull();expect(result.currency).toBe("EUR");
  const wrong=vi.fn(async()=>({status:"COMPLETED",reportType:"spCampaigns"}));
  await expect(getCreativeTrends(wrong,trendsArgs.parse({...args,reportJobs:jobs}))).rejects.toThrow("do not match");
 });
 it("does not freeze an empty review while its report is pending",async()=>{
  const call=vi.fn(async()=>({status:"PENDING",jobToken:"job"}));
  await expect(buildCreativeReview(call,createReviewArgs.parse({platform:"amazon_ads",account_id:accountId,since:"2026-09-01",until:"2026-09-02"}),null)).rejects.toBeInstanceOf(AmazonReportsPending);
  expect(call).toHaveBeenCalledTimes(1);
 });
 it("saves Amazon family and attribution, and rejects overly broad periods",()=>{
  expect(viewConfig.parse({platform:"amazon_ads",account_id:accountId,adProduct:"SD",attributionDays:"14",displayMode:"performance",periodSpec:{type:"fixed",since:"2026-09-01",until:"2026-09-02"}}).adProduct).toBe("SD");
  expect(trendsArgs.safeParse({...args,until:"2026-10-10"}).success).toBe(false);
 });
 it("joins Brands native media by exact ad ID and keeps shared-card totals non-additive",async()=>{
  const call=vi.fn(async(name:string,a:any)=>{
   if(name.endsWith("get_report"))return {status:"COMPLETED",reportType:"sbAds",timeUnit:"SUMMARY",startDate:"2026-09-01",endDate:"2026-09-02",attributionDays:"14",rows:[{adId:"7",cost:10,purchases:999,purchasesClicks:2,salesClicks:50}]};
   if(name.endsWith("get_sb_ads"))return {ads:[{adId:"7",name:"Brand ad",creative:{customImageAssetId:assetId}},{adId:"99",name:"Unrelated",creative:{customImageAssetId:"amzn1.assetlibrary.asset1.wrong"}}]};
   return {assets:[{id:assetId,nativeAssetId:assetId,platform:"amazon_ads",kind:"image",thumbnail:image}]};
  });
  const result=await amazonPerformance(call,{accountId,since:"2026-09-01",until:"2026-09-02",metrics:["spend","conversions","acos"],limit:10,adProduct:"SB",reportJobToken:"job"});
  expect(result.creatives).toHaveLength(1);expect(result.creatives[0]).toMatchObject({name:"Brand ad",adIds:["7"],metrics:{conversions:2,acos:20}});expect(result.coverage.partial).toBe(true);
 });
});

describe("Amazon creative and archive request envelopes",()=>{
 it("sends a Brands video ad as a bulk envelope and its creative revision as a single object",async()=>{
  const writes:any[]=[];
  const fetcher=vi.fn(async(url,init)=>{
   const path=new URL(String(url)).pathname;
   if(path==="/sb/v4/adGroups/list")return Response.json({adGroups:[{adGroupId:"8",campaignId:"7",state:"PAUSED"}]});
   if(path==="/sb/v4/campaigns/list")return Response.json({campaigns:[{campaignId:"7",state:"PAUSED"}]});
   if(path==="/sb/v4/ads/list")return Response.json({ads:[{adId:"9",adGroupId:"8",campaignId:"7",state:"PAUSED"}]});
   if(path==="/sb/ads/creatives/list")return Response.json({creatives:[]});
   writes.push({path,body:JSON.parse(init.body),headers:init.headers});
   return Response.json(path==="/sb/v4/ads/video"?{ads:{success:[{adId:"9"}],error:[]}}:{adId:"9",creativeVersion:"version-2"});
  });vi.stubGlobal("fetch",fetcher);
  const creative={asins:["B0018OFKJS"],videoAssetIds:[assetId]};
  expect(data(await confirm("create_sb_ad_video",{accountId,payload:{adGroupId:"8",name:"Video",state:"PAUSED",creative}})).applied).toBe(true);
  expect(data(await confirm("update_sb_ad_creative_video",{accountId,payload:{adId:"9",creative:{videoAssetIds:[assetId]}}})).applied).toBe(true);
  expect(writes[0].body).toEqual({ads:[{adGroupId:"8",name:"Video",state:"PAUSED",creative}]});
  expect(writes[1].body).toEqual({adId:"9",creative:{videoAssetIds:[assetId]}});
  expect(writes[1].headers.accept).toBe("application/vnd.sbAdCreativeResource.v4+json");
 });
 it("archives only the exact previewed Brands entity",async()=>{
  let state="PAUSED";
  const fetcher=vi.fn(async(url,init)=>String(url).endsWith("/list")?Response.json({ads:[{adId:"9",state}]}):Response.json({ads:{success:[{adId:"9"}],error:[]}}));vi.stubGlobal("fetch",fetcher);
  const args={accountId,entityId:"9"};const preview=data(await tool("archive_sb_ad").handler(args));state="ENABLED";
  await expect(tool("archive_sb_ad").handler({...args,confirm:true,previewToken:preview.previewToken})).rejects.toThrow("changed");
  state="PAUSED";expect(data(await confirm("archive_sb_ad",args)).applied).toBe(true);
  const mutation=fetcher.mock.calls.find(c=>String(c[0]).endsWith("/delete"))!;
  expect(JSON.parse(mutation[1].body)).toEqual({adIdFilter:{include:["9"]}});
 });
 it("supports SP category refinements and never sends an ASIN shortcut together with expressions",async()=>{
  vi.stubGlobal("fetch",vi.fn(async url=>String(url).includes("adGroups")?Response.json({adGroups:[{adGroupId:"8",campaignId:"7",state:"PAUSED"}]}):Response.json({campaigns:[{campaignId:"7",state:"PAUSED",targetingType:"MANUAL"}]})));
  const args={accountId,campaignId:"7",adGroupId:"8",bid:0.3,expression:[{type:"ASIN_CATEGORY_SAME_AS",value:"123"},{type:"ASIN_PRICE_LESS_THAN",value:"25"}]};
  expect(data(await tool("create_target").handler(args)).change.proposed.expression).toEqual(args.expression);
  await expect(tool("create_target").handler({...args,asin:"B0018OFKJS"})).rejects.toThrow("exactly one");
 });
});
