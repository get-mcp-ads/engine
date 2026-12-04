import { afterEach, describe, expect, it, vi } from "vitest";
import { demandGenFormat, pinterestFormat, sharedFormat, snapchatFormat, tiktokAdFormat } from "../src/creative-format";
import { creativesFrom } from "../src/creatives";
import { ADAPTERS, type ToolCall } from "../src/creative-performance";
import { TikTokClient } from "../src/sources/tiktok_ads/platforms/tiktok/client";
import { snapCreativeAssets } from "../src/sources/snapchat_ads/gallery";
import type { SnapClient } from "../src/sources/snapchat_ads/client";

const base = { since: "2026-09-01", until: "2026-09-30", metrics: ["spend", "impressions"], limit: 24 };
afterEach(() => vi.unstubAllGlobals());

describe("TikTok", () => {
  it.each([
    [{ ad_format: "SINGLE_VIDEO", identity_type: "CUSTOMIZED_USER", video_id: "v1", campaign_automation_type: "MANUAL" }, "single"],
    [{ ad_format: "SINGLE_IMAGE", campaign_automation_type: "MANUAL" }, "single"],
    [{ ad_format: "CAROUSEL_ADS", image_ids: ["a", "b", "c"], campaign_automation_type: "MANUAL" }, "carousel"],
    [{ ad_format: "SINGLE_VIDEO", identity_type: "BC_AUTH_TT", tiktok_item_id: "7400000000000000001", campaign_automation_type: "MANUAL" }, "spark"],
    [{ ad_format: "SINGLE_VIDEO", creative_type: "SHOPPING_CATALOG_PAGE", catalog_id: "7300000000000000001", tiktok_item_id: "7400000000000000002" }, "catalog"],
    [{ ad_format: "CATALOG_CAROUSEL", catalog_id: "7300000000000000001" }, "catalog"],
    [{ ad_format: null, smart_plus_ad_id: "1830000000000001", campaign_automation_type: "UPGRADED_SMART_PLUS_CREATIVE", video_id: "v2" }, "automated"],
    [{ ad_format: "CAROUSEL_ADS", campaign_automation_type: "SMART_PLUS", is_aco: true }, "carousel"],
    [{ smart_plus_ad_id: "9", campaign_automation_type: "SMART_PLUS" }, "automated"],
    [{ ad_format: "SINGLE_VIDEO", smart_plus_ad_id: "0", catalog_id: "", campaign_automation_type: "MANUAL" }, "single"],
    [{ ad_format: "LIVE_CONTENT" }, undefined],
    [{ video_id: "v3" }, undefined],
  ])("maps %j to %s", (ad, format) => expect(tiktokAdFormat(ad)).toBe(format));

  it("asks /ad/get/ for the format fields and carries the shared format on report rows", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/ad/get/")) {
        expect(JSON.parse(url.searchParams.get("fields") ?? "[]")).toEqual(expect.arrayContaining(["ad_format", "catalog_id", "tiktok_item_id", "smart_plus_ad_id", "campaign_automation_type"]));
        return new Response(JSON.stringify({ code: 0, message: "OK", data: { list: [
          { ad_id: "1", ad_name: "Northpeak spark", video_id: "v1", image_ids: ["cover/1"], ad_format: "SINGLE_VIDEO", tiktok_item_id: "7400000000000000001" },
          { ad_id: "2", ad_name: "Northpeak carousel", image_ids: ["img/a", "img/b"], ad_format: "CAROUSEL_ADS" },
        ] } }));
      }
      throw new Error(`unexpected ${url.pathname}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const rows = await new TikTokClient("test-token").enrichWithEntityNames([{ ad_id: "1" }, { ad_id: "2" }] as never, "123");
    expect(rows.map((r) => [r.ad_id, (r as Record<string, unknown>).creative_format])).toEqual([["1", "spark"], ["2", "carousel"]]);
  });

  it("gives an asset card the format its ads share, and none when they disagree", async () => {
    const call = vi.fn<ToolCall>(async (name) => {
      if (name === "tiktok_get_insights") return { data: [
        { ad_id: "a1", spend: 30, impressions: 10, asset_ids: ["v1"], creative_format: "spark" },
        { ad_id: "a2", spend: 20, impressions: 10, asset_ids: ["v1"], creative_format: "spark" },
        { ad_id: "a3", spend: 10, impressions: 10, asset_ids: ["v2"], creative_format: "spark" },
        { ad_id: "a4", spend: 5, impressions: 10, asset_ids: ["v2"], creative_format: "automated" },
        { ad_id: "a5", spend: 4, impressions: 10, asset_ids: ["img/1", "img/2"], creative_format: "CAROUSEL_ADS" },
      ] };
      if (name === "tiktok_get_asset_urls") return { videos: [], images: [] };
      return { data: { list: [{ currency: "USD" }] } };
    });
    const result = await ADAPTERS.tiktok_ads!(call, { ...base, accountId: "77" });
    const formats = Object.fromEntries(result.creatives.map((c) => [c.id, c.format ?? null]));
    expect(formats).toEqual({ v1: "spark", v2: null, "img/1": null, "img/2": null });
    expect(sharedFormat(["carousel", "carousel"])).toBe("carousel");
    expect(sharedFormat([undefined])).toBeUndefined();
  });
});

describe("Pinterest", () => {
  it.each([
    ["REGULAR", "IMAGE", "single"], ["VIDEO", "VIDEO", "single"], ["MAX_VIDEO", "VIDEO", "single"],
    ["CAROUSEL", "CAROUSEL", "carousel"], ["REGULAR", "MIXED", "carousel"], ["COLLECTION", "IMAGE", "collection"],
    ["IDEA", "VIDEO", "story"], ["SHOPPING", "IMAGE", "catalog"], ["SHOP_THE_PIN", "IMAGE", "catalog"],
    ["SHOWCASE", "IMAGE", undefined], ["QUIZ", "IMAGE", undefined],
  ])("maps creative_type %s (%s media) to %s", (type, media, format) => expect(pinterestFormat(type, media)).toBe(format));

  it("names every image of a carousel pin as a carousel", () => {
    const creatives = creativesFrom("pinterest_list_ad_creatives", { creatives: [
      { adId: "p1", adName: "Northpeak boots", creativeType: "CAROUSEL", mediaType: "CAROUSEL", imageUrls: ["https://i.pinimg.com/1.jpg", "https://i.pinimg.com/2.jpg"] },
      { adId: "p2", adName: "Northpeak jacket", creativeType: "REGULAR", mediaType: "IMAGE", imageUrls: ["https://i.pinimg.com/3.jpg"] },
      { adId: "p3", adName: "Northpeak trail", creativeType: "VIDEO", mediaType: "VIDEO", imageUrls: ["https://i.pinimg.com/4.jpg"] },
    ] });
    expect(creatives.map((c) => [c.relatedAds?.[0]?.id, c.kind, c.format])).toEqual([
      ["p1", "image", "carousel"], ["p1", "image", "carousel"], ["p2", "image", "single"], ["p3", "video", "single"]]);
  });
});

describe("Snapchat", () => {
  it.each([
    ["SNAP_AD", { type: "WEB_VIEW" }, "single"], [undefined, { type: "APP_INSTALL" }, "single"],
    ["STORY", { type: "COMPOSITE" }, "story"], [undefined, { type: "COMPOSITE" }, "story"],
    ["COLLECTION", { type: "COLLECTION" }, "collection"], [undefined, { type: "LENS_WEB_VIEW" }, "lens"],
    [undefined, { type: "AD_TO_LENS" }, "single"], ["FILTER", { type: "FILTER" }, "filter"],
    [undefined, { type: "SNAP_AD", dynamic_render_properties: { dynamic_template_id: "t" } }, "catalog"],
    [undefined, { type: "SOMETHING_NEW" }, undefined],
  ])("maps ad %s with creative %j to %s", (adType, creative, format) => expect(snapchatFormat(adType, creative)).toBe(format));

  it("names story children by their story, collection tiles by their collection", async () => {
    const entities: Record<string, unknown> = {
      "creative:story": { id: "story", type: "COMPOSITE", composite_properties: { creative_ids: ["child"] } },
      "creative:child": { id: "child", type: "WEB_VIEW", top_snap_media_id: "image", web_view_properties: { url: "https://northpeak.example" } },
      "creative:collection": { id: "collection", type: "COLLECTION", top_snap_media_id: "image" },
      "media:image": { id: "image", type: "IMAGE", download_link: "https://adsapi.snapchat.com/image.png" },
    };
    const api = { entity: async (kind: string, id: string) => entities[`${kind}:${id}`] } as unknown as SnapClient;
    const { assets } = await snapCreativeAssets(api, "acct", [{ id: "a", name: "Northpeak story", creative_id: "story" }, { id: "b", name: "Northpeak collection", type: "COLLECTION", creative_id: "collection" }]);
    expect(assets.map((a) => [a.id, a.format])).toEqual([["a/image", "story"], ["b/image", "collection"]]);
  });
});

const yt = (id: string) => ({ id, type: "YOUTUBE_VIDEO", youtubeVideoAsset: { youtubeVideoId: `yt${id}` },
  derivedUrls: { thumbnail_url: `https://i.ytimg.com/vi/yt${id}/maxresdefault.jpg`, watch_url: `https://www.youtube.com/watch?v=yt${id}`, embed_url: `https://www.youtube.com/embed/yt${id}` } });
const image = (id: string, size = 1200) => ({ id, type: "IMAGE", imageAsset: { fullSize: { url: `https://tpc.googlesyndication.com/simgad/${id}`, widthPixels: size, heightPixels: size } } });
const asset = (id: string) => ({ asset: `customers/1/assets/${id}` });
const demandGenLibrary = { ads: [
  { adGroupAd: { ad: { id: "701", name: "Northpeak fall video", type: "DEMAND_GEN_VIDEO_RESPONSIVE_AD",
    demandGenVideoResponsiveAd: { videos: [asset("11"), asset("12")], logoImages: [asset("90")] } } },
    resolvedAssets: [yt("11"), yt("12"), image("90", 500)] },
  { adGroupAd: { ad: { id: "702", name: "Northpeak gear images", type: "DEMAND_GEN_MULTI_ASSET_AD",
    demandGenMultiAssetAd: { marketingImages: [asset("21")], logoImages: [asset("90")] } } },
    resolvedAssets: [image("21"), image("90", 500)] },
  { adGroupAd: { ad: { id: "703", name: "Northpeak carousel", type: "DEMAND_GEN_CAROUSEL_AD",
    demandGenCarouselAd: { carouselCards: [asset("31")] } } }, resolvedAssets: [{ id: "31", type: "DEMAND_GEN_CAROUSEL_CARD" }] },
] };

describe("Google", () => {
  it.each([
    ["DEMAND_GEN_VIDEO_RESPONSIVE_AD", "responsive"], ["DEMAND_GEN_MULTI_ASSET_AD", "responsive"],
    ["DEMAND_GEN_CAROUSEL_AD", "carousel"], ["DEMAND_GEN_PRODUCT_AD", "catalog"], ["RESPONSIVE_SEARCH_AD", undefined],
  ])("maps Demand Gen %s to %s", (type, format) => expect(demandGenFormat(type)).toBe(format));

  it("keeps a Demand Gen ad's logo out of its creatives", () => {
    const creatives = creativesFrom("google_ads_get_demand_gen_assets", demandGenLibrary);
    expect(creatives.map((c) => [c.id, c.kind, c.format, c.name])).toEqual([
      ["702/21", "image", "responsive", "Northpeak gear images"],
      ["701/11", "video", "responsive", "Northpeak fall video"], ["701/12", "video", "responsive", "Northpeak fall video"]]);
  });

  const gaqlRow = (id: string, type: string, cost: number, extra: Record<string, unknown> = {}) => ({
    campaign: { id: "c1" }, adGroup: { id: "g1" }, adGroupAd: { ad: { id, name: `Northpeak ${id}`, type } },
    metrics: { costMicros: String(cost * 1_000_000), impressions: "1000", clicks: "10", conversionsValue: cost * 3, ...extra } });
  const pmaxRow = (cost: number) => ({ ...image("55"), asset: image("55"), campaign: { id: "p1" }, assetGroup: { id: "ag1", name: "Northpeak PMax group" },
    metrics: { costMicros: cost * 1_000_000, impressions: 500 } });

  function googleCall(pmax: unknown[], demandGen: unknown[]) {
    return vi.fn<ToolCall>(async (name, args) => {
      if (name === "google_ads_get_pmax_assets") return { pmaxAssets: pmax };
      if (name === "google_ads_run_gaql") return { data: demandGen, query: args.query };
      if (name === "google_ads_get_demand_gen_assets") return demandGenLibrary;
      return { currencyCode: "USD" };
    });
  }

  it("reports Demand Gen ads with whole-ad metrics joined to their visuals", async () => {
    const call = googleCall([], [gaqlRow("701", "DEMAND_GEN_VIDEO_RESPONSIVE_AD", 40), gaqlRow("702", "DEMAND_GEN_MULTI_ASSET_AD", 25),
      gaqlRow("703", "DEMAND_GEN_CAROUSEL_AD", 10), gaqlRow("704", "DEMAND_GEN_PRODUCT_AD", 60), gaqlRow("705", "DEMAND_GEN_VIDEO_RESPONSIVE_AD", 0, { impressions: "0" })]);
    const result = await ADAPTERS.google_ads!(call, { ...base, accountId: "123", metrics: ["spend", "roas", "conversionsValuePerCost"] });
    const query = String(call.mock.calls.find(([name]) => name === "google_ads_run_gaql")![1].query);
    expect(query).toContain("FROM ad_group_ad WHERE campaign.advertising_channel_type = 'DEMAND_GEN' AND segments.date BETWEEN '2026-09-01' AND '2026-09-30'");
    expect(query).not.toContain("conversions_value_per_cost");
    expect(result.creatives.map((c) => [c.id, c.format, c.metrics.spend, c.sharesAdWith, c.adIds])).toEqual([
      ["701/11", "responsive", 40, 1, ["701"]], ["701/12", "responsive", 40, 1, ["701"]],
      ["702/21", "responsive", 25, 0, ["702"]], ["703", "carousel", 10, 0, ["703"]]]);
    const card = result.creatives[0];
    expect(card.name).toBe("Northpeak fall video");
    expect(card.nameSource).toBe("ad");
    expect(card.metrics.roas).toBe(3);
    expect(card.metrics.conversionsValuePerCost).toBeNull();
    expect(result.creatives[3].thumbnail).toBeNull();
    expect(result.totals?.spend).toBe(135);
    expect(result.coverage).toMatchObject({ reportedAds: 4, partial: true });
    expect(result.warnings.join(" ")).toMatch(/1 Demand Gen product ads excluded/);
    expect(result.warnings.join(" ")).toMatch(/share its whole-ad metrics/);
  });

  it("ranks PMax assets and Demand Gen ads together, without an account total", async () => {
    const call = googleCall([pmaxRow(30)], [gaqlRow("701", "DEMAND_GEN_VIDEO_RESPONSIVE_AD", 40), gaqlRow("702", "DEMAND_GEN_MULTI_ASSET_AD", 20)]);
    const result = await ADAPTERS.google_ads!(call, { ...base, accountId: "123", limit: 2 });
    expect(result.creatives.map((c) => [c.id, c.format])).toEqual([["701/11", "responsive"], ["701/12", "responsive"], ["55", "asset"]]);
    expect(result.creatives[2].nameSource).toBe("asset_group");
    expect(result.totals).toBeUndefined();
    expect(result.nextOffset).toBe(2);
    expect(result.coverage.scope).toBe("Performance Max assets and Demand Gen ads (whole-ad metrics)");
  });

  it("keeps PMax alone as before when the account has no Demand Gen delivery", async () => {
    const call = googleCall([pmaxRow(30)], []);
    const result = await ADAPTERS.google_ads!(call, { ...base, accountId: "123" });
    expect(result.creatives.map((c) => [c.id, c.format])).toEqual([["55", "asset"]]);
    expect(result.coverage.scope).toBe("Performance Max assets only");
    expect(call.mock.calls.map(([name]) => name)).not.toContain("google_ads_get_demand_gen_assets");
  });

  it("filters Demand Gen ads in GAQL and leaves PMax out of an ad filter", async () => {
    const call = googleCall([pmaxRow(30)], [gaqlRow("702", "DEMAND_GEN_MULTI_ASSET_AD", 20)]);
    const result = await ADAPTERS.google_ads!(call, { ...base, accountId: "123", filters: { adIds: ["702", "x' OR 1=1"] } });
    expect(call.mock.calls.map(([name]) => name)).not.toContain("google_ads_get_pmax_assets");
    expect(String(call.mock.calls.find(([name]) => name === "google_ads_run_gaql")![1].query)).toContain("ad_group_ad.ad.id IN (702)");
    expect(result.creatives.map((c) => c.id)).toEqual(["702/21"]);
  });
});
