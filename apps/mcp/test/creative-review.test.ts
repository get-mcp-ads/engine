import {describe,it,expect,vi,afterEach} from "vitest";
import {assessReviewItem,buildCreativeReview,publicReview,normalizeReviewBusinessNames,type CreativeReview} from "../src/creative-review";
import {createReviewArgs,saveBriefArgs,reviewScope,clientProfile,type SavedBrief} from "../src/creative-review-schema";
import {callTool,listTools,preflight} from "../src/gateway";
import {renderSharedReview} from "../src/creative-review-share-markup";
import {handleCreativeReviewShare} from "../src/creative-review-http";
import {ADAPTERS,type CreativePerformance,type ToolCall} from "../src/creative-performance";
import type {Sql} from "../src/db";
import type {BoundAccount} from "../src/types";

const q=createReviewArgs.parse({platform:"tiktok_ads",account_id:"123",since:"2026-07-08",until:"2026-07-14"});
const owner:BoundAccount={orgId:"org-a",clerkUserId:"user-a",plan:"enterprise",dev:true,orgCreatedAt:"2026-01-01"};
const brief:SavedBrief={...clientProfile.parse({clientName:"Client A",primaryMetric:"ctr",direction:"higher",target:2,notes:"PRIVATE_NOTES",products:"PRIVATE_PRODUCTS",namingConvention:"PRIVATE_NAMING"}),platform:q.platform,account_id:q.account_id,revision:1,updatedAt:"2026-09-01T00:00:00Z"};
const creative:CreativePerformance={id:"video",name:"BM_NAME",platform:"tiktok_ads",kind:"video",thumbnail:"https://example.com/signed?token=PRIVATE_MEDIA",link:null,adIds:["1","2"],relatedAds:[{id:"1",name:"BM_NAME"},{id:"2",name:"BM_NAME_2"}],sharesAdWith:1,ads:2,metrics:{spend:100,impressions:1000,ctr:2}};
const source=(missing=false)=>vi.fn<ToolCall>(async(name,args)=>{
  if(name==="tiktok_get_advertiser_info")return {data:{list:[{currency:"EUR"}]}};
  if(name==="tiktok_get_asset_urls")return {videos:[{video_id:"video",file_name:"PRIVATE_FILENAME",cover_url:"https://p16-common-sign.tiktokcdn.com/signed?token=PRIVATE_MEDIA"}]};
  if(name!=="tiktok_get_insights")throw new Error(`Unexpected ${name}`);
  if(args.startDate===q.since)return {data:[
    {ad_id:"1",ad_name:"BM_NAME",asset_ids:["video","images/carousel"],spend:10,impressions:100,clicks:10},
    {ad_id:"2",ad_name:"BM_NAME_2",asset_ids:["video"],spend:90,impressions:900,clicks:10},
  ]};
  expect(args.adIds).toEqual(["1","2"]);expect(args.startDate).toBe("2026-07-01");expect(args.endDate).toBe("2026-07-07");
  return {data:missing?[{ad_id:"1",spend:10,impressions:100,clicks:5}]:[
    {ad_id:"1",spend:10,impressions:100,clicks:5},
    {ad_id:"2",spend:90,impressions:900,clicks:5},
  ]};
});
afterEach(()=>vi.restoreAllMocks());

describe("client objectives and review evidence",()=>{
  it("validates target units, explicit KPI direction and conversion screening",()=>{
    expect(saveBriefArgs.safeParse({...q,revision:0,profile:brief}).success).toBe(false);
    const scope=reviewScope.parse({platform:"meta_ads",account_id:"act_123"});expect(scope.account_id).toBe("123");
    expect(saveBriefArgs.safeParse({...scope,revision:0,profile:{clientName:"A",primaryMetric:"cpa",direction:"lower",target:20}}).success).toBe(false);
    expect(saveBriefArgs.safeParse({...scope,revision:0,profile:{clientName:"A",primaryMetric:"cpa",direction:"lower",target:20,targetCurrency:"EUR",conversionMetric:"conversions",minResults:10}}).success).toBe(true);
    expect(saveBriefArgs.safeParse({...scope,revision:0,profile:{clientName:"A",primaryMetric:"ctr",direction:"higher",minResults:10}}).success).toBe(false);
    expect(createReviewArgs.safeParse({...q,primaryMetric:"cpa"}).success).toBe(false);
    expect(createReviewArgs.safeParse({...q,until:"2026-12-31"}).success).toBe(false);
    expect(createReviewArgs.safeParse({...q,platform:"google_ads",limit:12}).success).toBe(false);
  });
  it("batches exact prior IDs and preserves weighted rates without persisting media",async()=>{
    const call=source();const {review,creatives}=await buildCreativeReview(call,q,brief);
    expect(review.items[0]).toMatchObject({metrics:{spend:100,ctr:2},previousMetrics:{spend:100,ctr:1},status:"improving",targetStatus:"on_target",subject:{ids:["1","2"]}});
    expect(review.items[1]).toMatchObject({metrics:{spend:10},previousMetrics:{spend:10}});
    expect(review).not.toHaveProperty("totals");
    expect(call.mock.calls.filter(([name,args])=>name==="tiktok_get_insights" && args.adIds)).toHaveLength(2);
    expect(JSON.stringify(review)).not.toContain("PRIVATE_MEDIA");expect(JSON.stringify(review)).not.toContain("PRIVATE_FILENAME");
    expect(JSON.stringify(creatives)).toContain("PRIVATE_MEDIA");
    const shared=publicReview(review);expect(shared).not.toHaveProperty("account_id");
    expect(JSON.stringify(shared)).not.toMatch(/PRIVATE_NOTES|PRIVATE_PRODUCTS|PRIVATE_NAMING/);
  });
  it.each(["tiktok_ads","meta_ads","pinterest_ads","google_ads"] as const)("uses only exact Business Manager references for %s, including legacy snapshots",async(platform)=>{
    const {review}=await buildCreativeReview(source(),q,brief);
    const snapshot=structuredClone(review);
    const item=snapshot.items[0];
    item.creative.platform=platform;
    item.creative.name="PRIVATE_UPLOAD_FILENAME.png";
    item.creative.relatedAds=undefined;
    item.creative.relatedAssetGroups=undefined;
    const refs=[{id:"1",name:"Exact ad name / variant.mp4"},{id:"2",name:null},{id:"99",name:"OUTSIDE_SUBJECT"}];
    if(platform==="google_ads"){
      item.subject={type:"asset_group_asset",ids:["1","2"],asset_id:"9"};
      item.creative.relatedAssetGroups=refs;
    }else item.creative.relatedAds=refs;
    const normalized=normalizeReviewBusinessNames(snapshot),c=normalized.items[0].creative;
    expect(c.nameSource).toBe(platform==="google_ads"?"asset_group":"ad");
    expect(c.name).toBe("Exact ad name / variant.mp4 / "+(platform==="google_ads"?"Asset group 2":"Ad 2"));
    expect(c).not.toHaveProperty("assetName");
    expect(JSON.stringify(normalized)).not.toMatch(/PRIVATE_UPLOAD_FILENAME|OUTSIDE_SUBJECT/);
    expect(normalized.items[0].metrics).toEqual(item.metrics);
    expect(normalized.items[0].subject).toEqual(item.subject);
    expect(publicReview(snapshot).items[0].creative).toEqual(c);
    expect(snapshot.items[0].creative.name).toBe("PRIVATE_UPLOAD_FILENAME.png");
  });
  it("never uses an asset name or asset ID when no ad names are available",async()=>{
    const {review}=await buildCreativeReview(source(),q,brief);
    review.items[0].creative={...review.items[0].creative,name:"upload.jpeg",relatedAds:undefined};
    expect(normalizeReviewBusinessNames(review).items[0].creative.name).toBe("Ad 1 / Ad 2");
    review.items[0].subject=null;
    expect(normalizeReviewBusinessNames(review).items[0].creative.name).toBe("Ad name unavailable");
  });
  it("never substitutes zero when one contributing ad is absent",async()=>{
    const {review}=await buildCreativeReview(source(true),q,brief);
    expect(review.items[0]).toMatchObject({previousMetrics:{spend:null,ctr:null},status:"insufficient_data",evidenceComplete:false});
    expect(review.items[1].previousMetrics.spend).toBe(10);
    await expect(buildCreativeReview(source(),{...q,creative_ids:["missing"]},brief)).rejects.toThrow("selected creatives");
  });
  it("distinguishes incomplete account selection from complete evidence for the exact contributing ads",async()=>{
    vi.spyOn(ADAPTERS,"tiktok_ads").mockResolvedValue({creatives:[creative],currency:"EUR",warnings:["Account selection is partial"],coverage:{scope:"fixture",matchedAssets:1,returnedAssets:1,partial:true}});
    const {review}=await buildCreativeReview(source(),q,brief);
    expect(review.coverage.partial).toBe(true);
    expect(review.items[0]).toMatchObject({status:"improving",evidenceComplete:true,metrics:{ctr:2},previousMetrics:{ctr:1}});
  });
  it("keeps observations distinct from targets, thresholds, confidence and currency",()=>{
    const assess=(b:SavedBrief|null,current=creative,previous={spend:100,impressions:1000,ctr:1})=>assessReviewItem(current,previous,{primaryMetric:current.metrics.cpa!==undefined?"cpa":"ctr",direction:current.metrics.cpa!==undefined?"lower":"higher",brief:b,currency:"EUR",evidenceComplete:true,platform:"tiktok_ads"});
    expect(assess({...brief,minSpend:200}).status).toBe("insufficient_data");
    expect(assess({...brief,minResults:10,conversionMetric:"cta_conversion"}).status).toBe("insufficient_data");
    const cpa={...creative,metrics:{spend:100,cpa:20}};
    expect(assess({...brief,primaryMetric:"cpa",direction:"lower",target:30,targetCurrency:"USD"},cpa,{spend:100,impressions:1000,ctr:1,cpa:25} as never).targetStatus).toBe("unknown");
    expect(assess(brief,{...creative,metrics:{...creative.metrics,ctr:0}}).status).toBe("declining");
    expect(assess(brief).reasons.join(" ")).toContain("not statistical significance");
    expect(assess(brief).reasons.join(" ")).toContain("overlap");
  });
  it("rejects rows outside the selected IDs rather than quietly changing the comparison",async()=>{
    const call=source();const bad:ToolCall=(name,args)=>name==="tiktok_get_insights"&&args.adIds?Promise.resolve({data:[{ad_id:"foreign",spend:100,impressions:100}]}):call(name,args);
    await expect(buildCreativeReview(bad,q,brief)).rejects.toThrow("outside the selected IDs");
  });
  it.each(["meta_ads","pinterest_ads","google_ads"] as const)("compares scoped %s evidence using its native report shape",async(platform)=>{
    const c={...creative,id:"9",platform,relatedAssetGroups:platform==="google_ads"?[{id:"1",name:"Group 1"},{id:"2",name:"Group 2"}]:undefined};
    vi.spyOn(ADAPTERS,platform).mockResolvedValue({creatives:[c],currency:"EUR",warnings:[],coverage:{scope:"fixture",matchedAssets:1,returnedAssets:1,partial:false}});
    const call=vi.fn<ToolCall>(async(name,args)=>{
      const clicks=(args.startDate??(args.timeRange as any)?.since)===q.since?10:5;
      if(platform==="google_ads"){
        expect(args).toMatchObject({assetId:"9",assetGroupIds:["1","2"],daily:false});
        return {pmaxAssets:[{asset:{id:"9"},assetGroup:{id:"1"},metrics:{costMicros:10000000,impressions:100,clicks}},{asset:{id:"9"},assetGroup:{id:"2"},metrics:{costMicros:90000000,impressions:900,clicks}}]};
      }
      if(platform==="pinterest_ads"){
        expect(args).toMatchObject({entityIds:["1","2"],granularity:"TOTAL"});
        return {rows:[{AD_ID:"1",SPEND_IN_DOLLAR:10,IMPRESSION_1:100,CLICKTHROUGH_1:clicks},{AD_ID:"2",SPEND_IN_DOLLAR:90,IMPRESSION_1:900,CLICKTHROUGH_1:clicks}]};
      }
      expect(args).toMatchObject({adIds:["1","2"],timeIncrement:"all_days"});
      return {data:[{ad_id:"1",spend:10,impressions:100,clicks},{ad_id:"2",spend:90,impressions:900,clicks}]};
    });
    const {review}=await buildCreativeReview(call,{...q,platform},null);
    expect(review.items[0].previousMetrics.spend).toBe(100);
    expect(review.items[0].previousMetrics.ctr).toBe(1);
    expect(review.items[0].status).toBe("improving");
  });
  it("checks account access before reading client context or stored reviews",async()=>{
    const calls:string[]=[];
    const sql=vi.fn(async(parts:TemplateStringsArray)=>{const s=parts.join("");calls.push(s);return s.includes("FROM ad_connections")?[{platform:"tiktok_ads",account_ids:["123"]}]:[];}) as unknown as Sql;
    expect((await callTool("get_creative_brief",{platform:"tiktok_ads",account_id:"456"},owner,sql,{})).isError).toBe(true);
    expect(calls.some(s=>s.includes("creative_briefs"))).toBe(false);
    expect((await callTool("get_creative_brief",{platform:"tiktok_ads",account_id:"123"},owner,sql,{},"meta_ads")).isError).toBe(true);
    expect(preflight("save_creative_brief",owner)).toBeNull();
    const tools=await listTools(null,owner);
    expect(tools.find(t=>t.name==="create_creative_review")?._meta).toBeDefined();
    expect(tools.find(t=>t.name==="share_creative_review")?.annotations.readOnlyHint).toBe(false);
  });
  it("renders untrusted ad names and objectives as text in the public report",async()=>{
    const {review}=await buildCreativeReview(source(),q,brief);
    review.title='<script>alert(1)</script>';review.items[0].creative.name='<img src=x onerror="alert(2)">';review.brief!.objective='<svg onload=alert(3)>';
    const html=renderSharedReview(publicReview(review));
    expect(html).not.toMatch(/<script|<img src=x|<svg onload/);expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/PRIVATE_NOTES|PRIVATE_PRODUCTS|PRIVATE_NAMING|PRIVATE_MEDIA/);
  });
  it("returns private no-store responses for invalid links and never performs source calls",async()=>{
    const sql=vi.fn(async()=>[]) as unknown as Sql;
    const url=new URL("https://mcp.example.com/reviews/invalid");
    const res=await handleCreativeReviewShare(new Request(url),url,sql);
    expect(res?.status).toBe(404);expect(res?.headers.get("cache-control")).toContain("no-store");expect(res?.headers.get("referrer-policy")).toBe("no-referrer");expect(sql).not.toHaveBeenCalled();
  });
});
