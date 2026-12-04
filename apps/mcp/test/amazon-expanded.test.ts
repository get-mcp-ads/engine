import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { getCreativeGallery } from "../src/creative-gallery";
import { creativeEvidence } from "../src/creative-evidence";
import { amazonAsset, amazonMediaUrl } from "../src/sources/amazon_ads/assets";
import { amazonPerformance } from "../src/sources/amazon_ads/performance";
import { reportConfiguration } from "../src/sources/amazon_ads/reports";
const config = { accessToken:"access", clientId:"client", allowedAccountIds:["EU:123"], jobSigningKey:"a".repeat(64), orgId:"org-a" };
const tool = (name:string, overrides={}) => collect("amazon_ads",{...config,...overrides}).find(t=>t.name===`amazon_ads_${name}`)!;
const data = (r:any) => JSON.parse(r.content[0].text);
const assetId = "amzn1.assetlibrary.asset1.123abc";
const image = "https://m.media-amazon.com/images/I/product.jpg";
const asset = {assetId,assetType:"IMAGE",name:"Logo",fileMetadata:{width:400,height:400},storageLocationUrls:{defaultUrl:image}};
afterEach(()=>vi.unstubAllGlobals());

describe("Amazon visual inventory",()=>{
  it("uses the native asset search cursor and distinct request/response media types",async()=>{
    const fetcher=vi.fn(async()=>Response.json({assetList:[asset],token:"next",totalRecords:2}));vi.stubGlobal("fetch",fetcher);
    const result=data(await tool("list_creative_assets").handler({accountId:"EU:123",nextToken:"previous",assetType:"IMAGE",limit:8}));
    expect(result).toMatchObject({partial:true,nextToken:"next",assets:[{platform:"amazon_ads",nativeAssetId:assetId,thumbnail:image}]});
    const request=fetcher.mock.calls[0] as unknown as [string,RequestInit];
    expect(JSON.parse(request[1].body as string)).toMatchObject({pageCriteria:{size:8,identifier:{token:"previous"}},filterCriteria:{valueFilters:[{valueField:"ASSET_TYPE",values:["IMAGE"]}]}});
    expect(request[1].headers).toMatchObject({"content-type":"application/json",accept:"application/vnd.creativeassetssearchassetsresponse.v3+json","Amazon-Advertising-API-Scope":"123"});
  });
  it("rejects mismatched assets, foreign accounts and invalid native IDs",async()=>{
    const fetcher=vi.fn(async()=>Response.json({assetGlobal:{assetId:"wrong"},assetVersionList:[]}));vi.stubGlobal("fetch",fetcher);
    await expect(tool("get_creative_asset").handler({accountId:"EU:123",assetId})).rejects.toThrow("mismatch");
    fetcher.mockClear();
    await expect(tool("get_creative_asset").handler({accountId:"NA:123",assetId})).rejects.toThrow("selected");
    await expect(tool("get_creative_asset").handler({accountId:"EU:123",assetId:"../../secret"})).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("preserves native video variants without treating the video file as a thumbnail",()=>{
    const video=amazonAsset({...asset,assetType:"VIDEO",storageLocationUrls:{defaultUrl:"https://m.media-amazon.com/images/S/video.mov",processedUrls:{MP4_720:"https://m.media-amazon.com/images/S/video.mp4"}}});
    expect(video).toMatchObject({kind:"video",thumbnail:null,video:"https://m.media-amazon.com/images/S/video.mp4"});
    for(const url of ["https://m.media-amazon.com.evil.test/image.png","http://m.media-amazon.com/image.png","https://user:password@m.media-amazon.com/image.png","https://127.0.0.1/image.png"])expect(amazonMediaUrl(url)).toBeNull();
  });
  it("requests actual product images, metadata and eligibility with conservative pagination",async()=>{
    const fetcher=vi.fn(async()=>Response.json({ProductMetadataList:[{asin:"B0018OFKJS",imageUrl:image,title:"Product"}]}));vi.stubGlobal("fetch",fetcher);
    const result=data(await tool("get_product_metadata").handler({accountId:"EU:123",asins:["B0018OFKJS"],limit:1}));
    expect(result).toMatchObject({partial:true,nextPageIndex:1,assets:[{nativeAssetId:"B0018OFKJS",name:"Product",thumbnail:image}]});
    expect(JSON.parse((fetcher.mock.calls[0] as unknown as [string,RequestInit])[1].body as string)).toMatchObject({checkItemDetails:true,checkEligibility:true,pageIndex:0,pageSize:1});
  });
  it("shows library and catalog visuals without claiming delivery dates or swallowing every failure",async()=>{
    const call=vi.fn(async(tool:string)=>({assets:[{...amazonAsset(asset),id:tool}],partial:false}));
    const result=await getCreativeGallery(call,{platform:"amazon_ads",account_id:"EU:123",media_type:"all",limit:10,since:"2026-09-01",until:"2026-09-03"});
    expect(result.creatives).toHaveLength(2);expect(result.warnings.join(" ")).toContain("Dates do not filter");
    expect(result.galleryQuery).toMatchObject({platform:"amazon_ads",account_id:"EU:123",since:"2026-09-01",until:"2026-09-03"});
    await expect(getCreativeGallery(async()=>{throw new Error("denied")},{platform:"amazon_ads",account_id:"EU:123",media_type:"all",limit:10})).rejects.toThrow("could not be read");
  });
  it("refreshes selected native assets and attaches actual MCP image bytes without bearer credentials",async()=>{
    const fetcher=vi.fn(async()=>new Response(new Uint8Array([137,80,78,71]),{headers:{"content-type":"image/png"}}));vi.stubGlobal("fetch",fetcher);
    const call=vi.fn(async()=>({assets:[amazonAsset(asset)]}));
    const result=await creativeEvidence(call,{platform:"amazon_ads",account_id:"EU:123",imageIds:[assetId]});
    expect(call).toHaveBeenCalledWith("amazon_ads_get_creative_asset",{accountId:"EU:123",assetId});
    expect(result.content.some(c=>c.type==="image")).toBe(true);
    expect((fetcher.mock.calls[0] as unknown as [string,RequestInit])[1]).not.toHaveProperty("headers");
    expect(result.structuredContent.media_coverage.unresolved_ids).toEqual([]);
  });
});

describe("Amazon management previews",()=>{
  const create={accountId:"EU:123",name:"New",targetingType:"MANUAL",dailyBudget:20,startDate:"2026-09-20"};
  it("previews without HTTP, creates paused only after the exact confirmation, and checks HTTP 207 items",async()=>{
    const fetcher=vi.fn(async()=>Response.json({campaigns:{success:[{campaignId:"7",index:0}],error:[]}},{status:207}));vi.stubGlobal("fetch",fetcher);
    const preview=data(await tool("create_campaign").handler(create));expect(fetcher).not.toHaveBeenCalled();
    expect(preview.change.proposed.state).toBe("PAUSED");
    await expect(tool("create_campaign").handler({...create,dailyBudget:21,confirm:true,previewToken:preview.previewToken})).rejects.toThrow("changed");
    await expect(tool("create_campaign",{orgId:"other"}).handler({...create,confirm:true,previewToken:preview.previewToken})).rejects.toThrow("workspace");
    expect(data(await tool("create_campaign").handler({...create,confirm:true,previewToken:preview.previewToken}))).toMatchObject({applied:true,entityId:"7"});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("refuses stale budget previews before any mutation",async()=>{
    let budget=20;
    const fetcher=vi.fn(async()=>Response.json({campaigns:[{campaignId:"7",state:"ENABLED",budget:{budgetType:"DAILY",budget}}]}));vi.stubGlobal("fetch",fetcher);
    const args={accountId:"EU:123",campaignId:"7",dailyBudget:30};
    const preview=data(await tool("update_campaign_budget").handler(args));budget=25;
    await expect(tool("update_campaign_budget").handler({...args,confirm:true,previewToken:preview.previewToken})).rejects.toThrow("changed");
    expect(fetcher.mock.calls.every(c=>(c as unknown as [string,RequestInit])[1].method==="POST")).toBe(true);
  });
  it("refuses an ad group from a different campaign and a product without an ASIN/SKU",async()=>{
    vi.stubGlobal("fetch",vi.fn(async url=>String(url).includes("adGroups")?Response.json({adGroups:[{adGroupId:"8",campaignId:"99",state:"PAUSED"}]}):Response.json({campaigns:[{campaignId:"7",state:"PAUSED",targetingType:"MANUAL"}]})));
    await expect(tool("create_keyword").handler({accountId:"EU:123",campaignId:"7",adGroupId:"8",keywordText:"shoe",matchType:"EXACT",bid:1})).rejects.toThrow("does not belong");
    await expect(tool("create_product_ad").handler({accountId:"EU:123",campaignId:"7",adGroupId:"8"})).rejects.toThrow("exactly one");
  });
  it("does not treat item-level errors in a 207 as success or retry them",async()=>{
    const fetcher=vi.fn(async()=>Response.json({campaigns:{success:[],error:[{index:0,errors:[{errorType:"invalidValue"}]}]}},{status:207}));vi.stubGlobal("fetch",fetcher);
    const preview=data(await tool("create_campaign").handler(create));
    const result=await tool("create_campaign").handler({...create,confirm:true,previewToken:preview.previewToken});
    expect(result).toHaveProperty("isError",true);expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("Amazon reporting and visual metrics",()=>{
  it("uses native product/search/placement dimensions and refuses invented Brands attribution windows",()=>{
    expect(reportConfiguration("spAdvertisedProduct","7","SUMMARY")).toMatchObject({reportTypeId:"spAdvertisedProduct",groupBy:["advertiser"],columns:expect.arrayContaining(["advertisedAsin","adId","sales7d"])});
    expect(reportConfiguration("spPlacements","14","DAILY")).toMatchObject({reportTypeId:"spCampaigns",groupBy:["campaign","campaignPlacement"]});
    expect(reportConfiguration("sbSearchTerm","14","SUMMARY").columns).toContain("salesClicks");
    expect(reportConfiguration("spPlacements","7","DAILY").columns).toEqual(expect.arrayContaining(["kindleEditionNormalizedPagesRead14d","kindleEditionNormalizedPagesRoyalties14d","sales7d"]));
    expect(reportConfiguration("sbAds","14","SUMMARY").columns).toContain("kindleEditionNormalizedPagesRoyalties14d");
    expect(reportConfiguration("sdAdvertisedProduct","14","SUMMARY").columns).toEqual(expect.arrayContaining(["kindleEditionNormalizedPagesReadFromClicks","kindleEditionNormalizedPagesRoyaltiesFromClicks"]));
    expect(reportConfiguration("sdCampaigns","14","SUMMARY").columns).not.toContain("kindleEditionNormalizedPagesRead14d");
    expect(()=>reportConfiguration("sbCampaigns","7","SUMMARY")).toThrow("native 14-day");
  });
  const query={accountId:"EU:123",since:"2026-09-01",until:"2026-09-03",metrics:["spend","conversions","roas"],limit:10};
  it("returns a resumable pending job rather than fake zero performance",async()=>{
    const call=vi.fn(async()=>({status:"PENDING",jobToken:"job"}));
    expect(await amazonPerformance(call,query)).toMatchObject({reportPending:{reportJobToken:"job"},creatives:[],coverage:{partial:true}});
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("joins product images by exact ASIN, keeps ad-level spend and recomputes ratios",async()=>{
    const call=vi.fn(async(name:string)=>name.endsWith("get_report")?{status:"COMPLETED",reportType:"spAdvertisedProduct",timeUnit:"SUMMARY",startDate:query.since,endDate:query.until,attributionDays:"14",currency:"EUR",partial:false,
      rows:[{adId:"7",advertisedAsin:"B0018OFKJS",cost:10,purchases14d:2,sales14d:60},{adId:"8",advertisedAsin:"B0018OFKJS",cost:20,purchases14d:3,sales14d:40}]}:{assets:[{...amazonAsset(asset),id:"B0018OFKJS",nativeAssetId:"B0018OFKJS"}]});
    const result=await amazonPerformance(call,{...query,reportJobToken:"job"});
    expect(result.creatives.map(c=>c.metrics.roas)).toEqual([2,6]);
    expect(result.totals).toMatchObject({spend:30,conversions:5,roas:100/30});
    expect(result.creatives.map(c=>c.adIds)).toEqual([["8"],["7"]]);
  });
  it("rejects a completed report from the wrong date range",async()=>{
    await expect(amazonPerformance(async()=>({status:"COMPLETED",reportType:"spAdvertisedProduct",timeUnit:"SUMMARY",startDate:"2025-01-01",endDate:query.until,attributionDays:"14"}),{...query,reportJobToken:"job"})).rejects.toThrow("does not match");
  });
});

describe("Amazon Sponsored Products campaign archive",()=>{
  it("archives through Amazon's own archive request (Copilot 25/11/2026: ARCHIVED in a PUT is refused by Amazon)",async()=>{
    const requests:{url:string;init:RequestInit}[]=[];
    vi.stubGlobal("fetch",vi.fn(async(url:string,init:RequestInit)=>{
      requests.push({url:String(url),init});
      if(String(url).endsWith("/sp/campaigns/list"))return Response.json({campaigns:[{campaignId:"7",name:"Test",state:"PAUSED",startDate:"2026-11-25"}]});
      return Response.json({campaigns:{success:[{campaignId:"7",index:0}],error:[]}},{status:207});
    }));
    const preview=data(await tool("update_campaign").handler({accountId:"EU:123",campaignId:"7",state:"ARCHIVED"}));
    expect(preview.change.operation).toBe("archive_campaign");
    expect(requests.filter(r=>r.init.method!=="POST"||!r.url.endsWith("/list"))).toHaveLength(0);
    const done=data(await tool("update_campaign").handler({accountId:"EU:123",campaignId:"7",state:"ARCHIVED",confirm:true,previewToken:preview.previewToken}));
    expect(done).toMatchObject({applied:true,entityId:"7"});
    const archive=requests.find(r=>r.url.endsWith("/sp/campaigns/delete"))!;
    expect(JSON.parse(archive.init.body as string)).toEqual({campaignIdFilter:{include:["7"]}});
    expect(requests.some(r=>r.init.method==="PUT")).toBe(false);
  });
  it("refuses an archive mixed with other changes",async()=>{
    vi.stubGlobal("fetch",vi.fn(async()=>Response.json({campaigns:[{campaignId:"7",name:"Test",state:"PAUSED",startDate:"2026-11-25"}]})));
    await expect(tool("update_campaign").handler({accountId:"EU:123",campaignId:"7",state:"ARCHIVED",name:"Other"})).rejects.toThrow("Archive the campaign alone");
  });
});
