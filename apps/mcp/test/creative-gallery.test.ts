import { afterEach, describe, expect, it, vi } from "vitest";
import { getCreativeGallery, CREATIVE_ROUTING_INSTRUCTIONS, type GalleryQuery } from "../src/creative-gallery";
import { ADAPTERS, type ToolCall } from "../src/creative-performance";
import { callTool, listTools, preflight } from "../src/gateway";
import type { BoundAccount } from "../src/types";
import worker from "../src/index";
const account: BoundAccount = {orgId:"org_test",clerkUserId:"user_test",plan:"enterprise",dev:true,orgCreatedAt:"2026-01-01"};
const query: GalleryQuery = {platform:"tiktok_ads",account_id:"123",media_type:"all",limit:60};
const image = {image_id:"image/1",file_name:"upload.png",image_url:"https://p16-common-sign.tiktokcdn.com/1.jpg"};
const video = {video_id:"v1",file_name:"clip.mp4",cover_url:"https://p16-common-sign.tiktokcdn.com/v1.jpg"};
afterEach(()=>vi.restoreAllMocks());
function assertVisualOnly(data: Record<string, unknown>) {
  expect(data).toMatchObject({displayMode:"gallery"});
  for (const key of ["metrics","metricDefinitions","totals","currency","query"]) expect(data).not.toHaveProperty(key);
  for (const creative of data.creatives as Record<string,unknown>[]) for (const key of ["metrics","ads","sharesAdWith","assetGroups"]) expect(creative).not.toHaveProperty(key);
}

describe("visual gallery independent of KPI reports",()=>{
  it("reads TikTok libraries only, includes both formats and preserves image-only requests",async()=>{
    const call=vi.fn<ToolCall>(async name=>name==="tiktok_list_ad_images"?{images:[image]}:{videos:[video]});
    const data=await getCreativeGallery(call,query);
    expect(call.mock.calls.map(c=>c[0])).toEqual(["tiktok_list_ad_images","tiktok_list_ad_videos"]);
    expect(data.creatives.map(c=>c.kind)).toEqual(["image","video"]);assertVisualOnly(data);
    call.mockClear();const images=await getCreativeGallery(call,{...query,media_type:"image"});
    expect(call).toHaveBeenCalledTimes(1);expect(call.mock.calls[0][0]).toBe("tiktok_list_ad_images");expect(images.creatives).toHaveLength(1);
  });
  it("interleaves full image/video pages rather than dropping every video at the cap",async()=>{
    const data=await getCreativeGallery(async name=>name==="tiktok_list_ad_images"?{images:[image,{...image,image_id:"image/2"}]}:{videos:[video,{...video,video_id:"v2"}]},{...query,limit:2});
    expect(data.creatives.map(c=>c.kind)).toEqual(["image","video"]);expect(data.coverage.partial).toBe(true);
  });
  it.each([
    ["meta_ads","meta_get_creative_assets",{assets:[{ad_id:"ad1",ad_name:"Meta ad",image_url:"https://scontent.xx.fbcdn.net/img.jpg"}]}],
    ["google_ads","google_ads_list_image_assets",{imageAssets:[{asset:{id:"img",name:"Google upload",imageAsset:{fullSize:{url:"https://tpc.googlesyndication.com/simgad/1"}}}}]}],
    ["pinterest_ads","pinterest_list_ad_creatives",{creatives:[{adId:"ad1",adName:"Business Manager ad",assetType:"IMAGE",imageUrls:["https://i.pinimg.com/1200x/1.jpg"]}]}],
  ] as const)("uses %s media metadata without analytics tools",async(platform,tool,payload)=>{
    const call=vi.fn<ToolCall>(async()=>payload);
    const data=await getCreativeGallery(call,{...query,platform,media_type:"image"});
    expect(call.mock.calls.map(c=>c[0])).toEqual([tool]);expect(data.creatives).toHaveLength(1);assertVisualOnly(data);
  });
  it("a date range selects delivered ads with only delivery counters, then strips all KPI data",async()=>{
    const call=vi.fn<ToolCall>(async name=>{
      if(name==="tiktok_get_insights")return {data:[{ad_id:"ad1",ad_name:"Business Manager name",asset_ids:["v1"],spend:10,impressions:100},{ad_id:"idle",asset_ids:["v2"],spend:0,impressions:0}]};
      if(name==="tiktok_get_asset_urls")return {videos:[video]};
      throw Error(`Unexpected tool ${name}`);
    });
    const data=await getCreativeGallery(call,{...query,since:"2026-07-01",until:"2026-07-31"});
    expect(call.mock.calls[0]).toEqual(["tiktok_get_insights",expect.objectContaining({metrics:["spend","impressions"],startDate:"2026-07-01",endDate:"2026-07-31"})]);
    expect(call.mock.calls.map(c=>c[0])).toEqual(["tiktok_get_insights","tiktok_get_asset_urls"]);
    expect(data.creatives).toHaveLength(1);expect(data.creatives[0]).toMatchObject({name:"Business Manager name",relatedAds:[{id:"ad1",name:"Business Manager name"}]});assertVisualOnly(data);
  });
});

describe("gallery routing contract",()=>{
  it("lists and discovers separate gallery/performance tools with Apps metadata",async()=>{
    for (const [search,target] of [["creative gallery","get_creative_gallery"],["creative performance","get_creative_performance"]]) {
      const found=await callTool("search_tools",{query:search},account,null,{});
      expect(JSON.parse(found.content[0].text!).tools[0].name).toBe(target);
      expect((await listTools(null,account)).find(t=>t.name===target)?._meta).toBeDefined();
      expect(preflight(target,account)).toBeNull();
    }
    const result=await worker.fetch(new Request("https://mcp.test/mcp",{method:"POST",headers:{authorization:"Bearer test","content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"test",version:"1"}}})}),{ENVIRONMENT:"development",MCP_DEV_TOKEN:"test"});
    const body=await result.json() as {result:{instructions:string}};
    expect(body.result.instructions).toContain(CREATIVE_ROUTING_INSTRUCTIONS);
    expect(body.result.instructions).toContain("a date range alone does not request performance cards");
  });
  it.each([{since:"2026-07-01"},{until:"2026-07-31"},{since:"2026-07-31",until:"2026-07-01"},{since:"2026-02-30",until:"2026-03-01"},{metrics:["spend"]}])("rejects incomplete dates and accidental KPI arguments %j",async extra=>{
    const result=await callTool("get_creative_gallery",{...query,...extra},account,null,{});expect(result.isError).toBe(true);expect(result.content[0].text).toContain("Invalid creative gallery");
  });
  it("does not turn a denied/unconnected library into an empty gallery",async()=>{
    const result=await callTool("get_creative_gallery",query,account,null,{});expect(result.isError).toBe(true);
  });
  it("keeps the visual-only contract through run_tool including a requested period",async()=>{
    vi.spyOn(ADAPTERS,"tiktok_ads").mockResolvedValue({creatives:[{id:"v1",platform:"tiktok_ads",kind:"video",name:"Ad name",thumbnail:null,link:null,metrics:{spend:42,impressions:100},ads:1,adIds:["a1"],sharesAdWith:0}],currency:"EUR",totals:{spend:42},warnings:[],coverage:{scope:"Ads",matchedAssets:1,returnedAssets:1,partial:false}});
    const result=await callTool("run_tool",{name:"get_creative_gallery",arguments:{...query,since:"2026-07-01",until:"2026-07-31"}},account,null,{},undefined,{ui:true});
    expect(result.isError).not.toBe(true);expect(result._meta?.ui).toBeDefined();assertVisualOnly(result.structuredContent!);
    assertVisualOnly(JSON.parse(result.content[0].text!));
  });
});
