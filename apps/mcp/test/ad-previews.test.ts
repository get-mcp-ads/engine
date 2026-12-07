import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { tiktokPreviewUrl } from "../src/sources/tiktok_ads/platforms/tiktok/ad-preview";
import { pinterestPreviewUrl } from "../src/sources/pinterest_ads/platforms/pinterest/ad-preview";
import { googlePreviewResult } from "../src/sources/google_ads/platforms/google-ads/ad-preview";
import { tiktokCreative, tiktokRender } from "../src/sources/tiktok_ads/platforms/tiktok/ad-render";
import { metaRender, metaRenderNeeds, metaImagesFrom, metaProductsFrom, metaVideoCover } from "../src/sources/meta_ads/platforms/meta/ad-render";

afterEach(() => vi.unstubAllGlobals());

type Call = { url: URL; method: string; body: Record<string, unknown> | null };

function stub(answer: (call: Call) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    const raw = typeof init?.body === "string" ? init.body : null;
    let body: Record<string, unknown> | null = null;
    if (raw) {
      try { body = JSON.parse(raw); } catch { body = Object.fromEntries(new URLSearchParams(raw)); }
    }
    const call = { url, method, body };
    calls.push(call);
    if (url.hostname === "oauth2.googleapis.com") return new Response(JSON.stringify({ access_token: "token", expires_in: 3600 }), { headers: { "content-type": "application/json" } });
    const out = answer(call);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } });
  }));
  return calls;
}

async function run(platform: "tiktok_ads" | "pinterest_ads" | "google_ads", name: string, config: Record<string, unknown>, args: Record<string, unknown>) {
  const tool = collect(platform, config).find((t) => t.name === name)!;
  const result = await tool.handler(args) as { content: { text: string }[] };
  return JSON.parse(result.content[0].text);
}

const tiktokLink = "https://ads.tiktok.com/ad_preview_tool?ad_preview_id=5681cba0fcd211eab33c351a98";

describe("preview links", () => {
  it("keeps only TikTok's own preview host", () => {
    expect(tiktokPreviewUrl({ data: { preview_link: tiktokLink } })).toBe(tiktokLink);
    expect(tiktokPreviewUrl({ data: { iframe: `<iframe src="${tiktokLink}"></iframe>` } })).toBe(tiktokLink);
    expect(tiktokPreviewUrl({ data: { preview_link: "https://evil.example/ad_preview_tool" } })).toBeNull();
    expect(tiktokPreviewUrl({ data: { preview_link: "http://ads.tiktok.com/x" } })).toBeNull();
    expect(tiktokPreviewUrl({})).toBeNull();
  });

  it("keeps only Pinterest's own preview host", () => {
    expect(pinterestPreviewUrl({ url: "https://ads.pinterest.com/ad-preview/abc/" })).toBe("https://ads.pinterest.com/ad-preview/abc/");
    expect(pinterestPreviewUrl({ url: "https://evil.example/ad-preview/abc/" })).toBeNull();
    expect(pinterestPreviewUrl({ url: "javascript:alert(1)" })).toBeNull();
  });

  it("reads Google's shareable preview and its expiry", () => {
    const response = { result: { previews: [{ uiPreviewResult: { shareablePreviewUrl: "https://ads.google.com/aw_cm/ExternalPreview?ocid=1&pt=abc" }, expirationDateTime: "2026-12-20 11:39:27", assetGroup: "customers/1/assetGroups/2" }] } };
    expect(googlePreviewResult(response)).toEqual({ url: "https://ads.google.com/aw_cm/ExternalPreview?ocid=1&pt=abc", expiresAt: "2026-12-20T11:39:27.000Z" });
    expect(googlePreviewResult({ result: { previews: [{ uiPreviewResult: { shareablePreviewUrl: "https://evil.example/x" } }] } })).toBeNull();
    expect(googlePreviewResult({})).toBeNull();
  });
});

describe("tiktok_get_ad_preview", () => {
  it("previews a regular ad through the classic endpoint", async () => {
    const calls = stub(() => ({ code: 0, message: "OK", request_id: "r", data: { preview_link: tiktokLink, tips: [{ messages: ["The resolution should be 1280*720 at least."] }] } }));
    const payload = await run("tiktok_ads", "tiktok_get_ad_preview", { accessToken: "x" }, { advertiserId: "7990000000000000002", adId: "1800000000000001" });
    expect(payload.previews).toEqual([expect.objectContaining({ format: "TIKTOK_FEED", url: tiktokLink, frameable: true })]);
    expect(payload.ad).toMatchObject({ id: "1800000000000001", kind: "regular" });
    expect(payload.tips).toEqual(["The resolution should be 1280*720 at least."]);
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(calls[0].url.pathname).toBe("/open_api/v1.3/creative/ads_preview/create/");
    expect(calls[0].body).toEqual({ advertiser_id: "7990000000000000002", preview_type: "AD", ad_id: "1800000000000001" });
  });

  it("falls back to the Smart+ endpoint when the classic one refuses the ad", async () => {
    const calls = stub((call) => call.url.pathname.endsWith("/creative/ads_preview/create/")
      ? { code: 40002, message: "Ad does not exist", request_id: "r" }
      : call.url.pathname.endsWith("/ad/get/")
        ? { code: 0, message: "OK", request_id: "r", data: { list: [{ ad_id: "2", smart_plus_ad_id: "99" }] } }
        : { code: 0, message: "OK", request_id: "r", data: { preview_link: tiktokLink } });
    const payload = await run("tiktok_ads", "tiktok_get_ad_preview", { accessToken: "x" }, { advertiserId: "1", adId: "2" });
    expect(payload.ad).toMatchObject({ id: "2", kind: "smart_plus", smartPlusAdId: "99" });
    expect(payload.previews).toHaveLength(1);
    expect(payload.warnings).toEqual([]);
    expect(calls.slice(0, 3).map((c) => c.url.pathname)).toEqual(["/open_api/v1.3/creative/ads_preview/create/", "/open_api/v1.3/ad/get/", "/open_api/v1.3/smart_plus/ad/preview/"]);
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(2);
    expect(calls[2].body).toEqual({ advertiser_id: "1", preview_type: "AD", smart_plus_ad_id: "99" });
  });

  it("says why when neither endpoint renders the ad", async () => {
    stub(() => ({ code: 40001, message: "No permission", request_id: "r" }));
    const payload = await run("tiktok_ads", "tiktok_get_ad_preview", { accessToken: "x" }, { advertiserId: "1", adId: "2" });
    expect(payload.previews).toEqual([]);
    expect(payload.warnings.map((w: { area: string }) => w.area)).toEqual(["ad_preview_regular", "ad_preview_smart_plus", "ad_preview"]);
  });

  it("sends nothing for an advertiser outside the selection", async () => {
    const calls = stub(() => ({ code: 0, data: { preview_link: tiktokLink } }));
    const result = await collect("tiktok_ads", { accessToken: "x", allowedAccountIds: ["9"] }).find((t) => t.name === "tiktok_get_ad_preview")!.handler({ advertiserId: "1", adId: "2" }) as { content: { text: string }[] };
    expect(result.content[0].text).toContain("not selected");
    expect(calls).toHaveLength(0);
  });
});

describe("pinterest_get_ad_preview", () => {
  const pin = { id: "229000000000000001", title: "New in at Northwind Store", description: "The autumn collections have arrived", link: "https://www.example.com/t/new-collections", dominant_color: "#927559", board_owner: { username: "northwind" },
    media: { media_type: "image", images: { "150x150": { width: 150, height: 150, url: "https://i.pinimg.com/150x150/b7/40/be/x.jpg" }, "600x": { width: 564, height: 1002, url: "https://i.pinimg.com/564x/b7/40/be/x.jpg" }, "1200x": { width: 1080, height: 1920, url: "https://i.pinimg.com/1200x/b7/40/be/x.jpg" } } } };

  it("previews the Pin an ad promotes, as Pinterest's page and as a drawable Pin", async () => {
    const calls = stub((call) => call.method === "POST"
      ? { url: "https://ads.pinterest.com/ad-preview/key/" }
      : call.url.pathname.startsWith("/v5/pins/") ? pin
        : { id: "687", ad_account_id: "549", pin_id: "1234", creative_type: "REGULAR", name: "Winter FR", status: "PAUSED", customizable_cta_type: "SHOP_NOW" });
    const payload = await run("pinterest_ads", "pinterest_get_ad_preview", { accessToken: "x" }, { adAccountId: "549", adId: "687" });
    expect(payload.previews).toEqual([expect.objectContaining({ format: "PINTEREST_FEED", url: "https://ads.pinterest.com/ad-preview/key/", frameable: true })]);
    expect(payload.ad).toMatchObject({ id: "687", pinId: "1234", name: "Winter FR" });
    expect(payload.render).toMatchObject({ kind: "pin", mediaType: "image", title: "New in at Northwind Store", owner: "northwind", domain: "example.com", dominantColor: "#927559", callToAction: "Shop now",
      image: { url: "https://i.pinimg.com/1200x/b7/40/be/x.jpg", width: 1080, height: 1920 } });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`).sort()).toEqual(["GET /v5/ad_accounts/549/ads/687", "GET /v5/pins/1234", "POST /v5/ad_accounts/549/ad_previews"]);
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ pin_id: "1234" });
  });

  it("still draws the Pin when Pinterest refuses its preview page, and never keeps an originals image", async () => {
    stub((call) => call.method === "POST"
      ? new Response(JSON.stringify({ code: 1, message: "Bad request" }), { status: 400, headers: { "content-type": "application/json" } })
      : call.url.pathname.startsWith("/v5/pins/") ? { ...pin, media: { media_type: "image", images: { "1200x": { url: "https://i.pinimg.com/originals/b7/x.jpg" }, "600x": { width: 564, height: 1002, url: "https://i.pinimg.com/564x/b7/x.jpg" } } } }
        : { id: "687", ad_account_id: "549", pin_id: "1234", creative_type: "REGULAR" });
    const payload = await run("pinterest_ads", "pinterest_get_ad_preview", { accessToken: "x" }, { adAccountId: "549", adId: "687" });
    expect(payload.previews).toEqual([]);
    expect(payload.render.image.url).toBe("https://i.pinimg.com/564x/b7/x.jpg");
    expect(payload.warnings.map((w: { area: string }) => w.area)).toEqual(["ad_preview_page"]);
  });

  it("does not ask Pinterest to preview a collection ad", async () => {
    const calls = stub(() => ({ id: "687", ad_account_id: "549", pin_id: "1234", creative_type: "MAX_WIDTH_REGULAR_COLLECTION" }));
    const payload = await run("pinterest_ads", "pinterest_get_ad_preview", { accessToken: "x" }, { adAccountId: "549", adId: "687" });
    expect(payload.previews).toEqual([]);
    expect(payload.warnings[0].message).toContain("collection");
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("does not ask Pinterest to preview an ad whose Pin was deleted", async () => {
    const calls = stub(() => ({ id: "687", ad_account_id: "549", pin_id: "1234", creative_type: "REGULAR", is_pin_deleted: true }));
    const payload = await run("pinterest_ads", "pinterest_get_ad_preview", { accessToken: "x" }, { adAccountId: "549", adId: "687" });
    expect(payload.warnings[0].message).toContain("deleted");
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("refuses an ad of another account and an unselected account", async () => {
    stub(() => ({ id: "687", ad_account_id: "999", pin_id: "1234" }));
    expect((await run("pinterest_ads", "pinterest_get_ad_preview", { accessToken: "x" }, { adAccountId: "549", adId: "687" })).warnings[0].message).toContain("does not belong");
    const calls = stub(() => ({}));
    expect((await run("pinterest_ads", "pinterest_get_ad_preview", { accessToken: "x", allowedAccountIds: ["1"] }, { adAccountId: "549", adId: "687" })).warnings[0].message).toContain("not selected");
    expect(calls).toHaveLength(0);
  });
});

describe("google_ads_get_ad_preview", () => {
  const config = { developerToken: "d", clientId: "c", clientSecret: "s", refreshToken: "r" };
  const share = { result: { previews: [{ uiPreviewResult: { shareablePreviewUrl: "https://ads.google.com/aw_cm/ExternalPreview?pt=abc" }, expirationDateTime: "2026-12-20 11:39:27" }] } };
  const img = (id: string, w: number, h: number) => ({ resourceName: `customers/1234567890/assets/${id}`, type: "IMAGE", imageAsset: { fullSize: { url: `https://tpc.googlesyndication.com/simgad/${id}`, widthPixels: String(w), heightPixels: String(h) } } });
  const txt = (t: string) => ({ type: "TEXT", textAsset: { text: t } });
  const groupAssets = [
    { asset: txt("Northwind Store"), assetGroupAsset: { fieldType: "BUSINESS_NAME" } },
    { asset: { type: "CALL_TO_ACTION", callToActionAsset: { callToAction: "SHOP_NOW" } }, assetGroupAsset: { fieldType: "CALL_TO_ACTION_SELECTION" } },
    { asset: img("56600000001", 500, 500), assetGroupAsset: { fieldType: "LOGO" } },
    { asset: txt("Black Friday: up to 50% off"), assetGroupAsset: { fieldType: "HEADLINE" } },
    { asset: txt("Express delivery in 48h"), assetGroupAsset: { fieldType: "HEADLINE" } },
    { asset: txt("Up to 50% off during Black Friday"), assetGroupAsset: { fieldType: "LONG_HEADLINE" } },
    { asset: txt("Black Friday is back, enjoy up to 50% off a selection"), assetGroupAsset: { fieldType: "DESCRIPTION" } },
    { asset: img("1000000000000000002", 1200, 628), assetGroupAsset: { fieldType: "MARKETING_IMAGE" } },
    { asset: img("1000000000000000003", 1200, 1200), assetGroupAsset: { fieldType: "SQUARE_MARKETING_IMAGE" } },
    { asset: img("1000000000000000004", 960, 1200), assetGroupAsset: { fieldType: "PORTRAIT_MARKETING_IMAGE" } },
    { asset: { type: "YOUTUBE_VIDEO", youtubeVideoAsset: { youtubeVideoId: "vidAAAAAAA1" } }, assetGroupAsset: { fieldType: "YOUTUBE_VIDEO" } },
    { asset: { type: "IMAGE", imageAsset: { fullSize: { url: "https://evil.example/x.png" } } }, assetGroupAsset: { fieldType: "MARKETING_IMAGE" } },
  ];
  const google = (answer: (query: string, call: Call) => unknown) => stub((call) => {
    if (call.url.pathname.endsWith(":generateShareablePreviews")) return answer("share", call);
    return [{ results: answer(String(call.body?.query ?? ""), call) }];
  });

  it("draws a Performance Max asset group from its own assets and keeps Google's shareable page", async () => {
    const calls = google((q) => q === "share" ? share : /FROM asset_group_asset/.test(q) ? groupAssets : [{ assetGroup: { id: "6700000001", name: "Black Friday_November_2026_Top", finalUrls: ["https://www.example.com/t/black-friday"] } }]);
    const payload = await run("google_ads", "google_ads_get_ad_preview", config, { customerId: "123-456-7890", assetGroupId: "6700000001" });
    expect(payload.render).toMatchObject({
      kind: "performance_max", businessName: "Northwind Store", callToAction: "Shop now", name: "Black Friday_November_2026_Top",
      displayUrl: "example.com", headlines: ["Black Friday: up to 50% off", "Express delivery in 48h"],
      longHeadlines: ["Up to 50% off during Black Friday"],
      logo: { url: "https://tpc.googlesyndication.com/simgad/56600000001", width: 500, height: 500 },
      videos: [{ youtubeId: "vidAAAAAAA1", thumbnail: "https://i.ytimg.com/vi/vidAAAAAAA1/hqdefault.jpg" }],
    });
    expect(payload.render.images.landscape).toHaveLength(1);
    expect(payload.render.images.square).toHaveLength(1);
    expect(payload.render.images.portrait).toHaveLength(1);
    expect(JSON.stringify(payload.render)).not.toContain("evil.example");
    expect(payload.previews).toEqual([expect.objectContaining({ format: "GOOGLE_PMAX", frameable: false, expiresAt: "2026-12-20T11:39:27.000Z" })]);
    const shareCall = calls.find((c) => c.url.pathname.endsWith(":generateShareablePreviews"))!;
    expect(shareCall.body).toEqual({ operation: { shareablePreviews: [{ assetGroup: "customers/1234567890/assetGroups/6700000001", previewType: "UI_PREVIEW" }] } });
  });

  it("still draws the asset group when Google refuses its shareable page", async () => {
    stub((call) => call.url.pathname.endsWith(":generateShareablePreviews")
      ? new Response(JSON.stringify({ error: { code: 400, message: "Bad request", status: "INVALID_ARGUMENT" } }), { status: 400, headers: { "content-type": "application/json" } })
      : [{ results: /FROM asset_group_asset/.test(String(call.body?.query)) ? groupAssets : [{ assetGroup: { id: "1", finalUrls: ["https://www.example.com/"] } }] }]);
    const payload = await run("google_ads", "google_ads_get_ad_preview", config, { customerId: "1234567890", assetGroupId: "1" });
    expect(payload.render.headlines.length).toBe(2);
    expect(payload.previews).toEqual([]);
    expect(payload.warnings[0].area).toBe("ad_preview_shareable");
  });

  it("draws a responsive search ad with customizer defaults and the display path", async () => {
    google(() => [{ adGroupAd: { ad: { id: "666000000001", type: "RESPONSIVE_SEARCH_AD", finalUrls: ["https://www.example.com/"], responsiveSearchAd: {
      headlines: [{ text: "Northwind Store online" }, { text: "{CUSTOMIZER.title_4:Refresh your style}" }, { text: "Express delivery 48h" }],
      descriptions: [{ text: "{CUSTOMIZER.descr_1:Shop online with free delivery}" }],
      path1: "Northwind", path2: "Store" } } } }]);
    const payload = await run("google_ads", "google_ads_get_ad_preview", config, { customerId: "1234567890", adId: "666000000001" });
    expect(payload.render).toMatchObject({ kind: "search", adType: "RESPONSIVE_SEARCH_AD", displayUrl: "example.com/Northwind/Store",
      headlines: ["Northwind Store online", "Refresh your style", "Express delivery 48h"],
      descriptions: ["Shop online with free delivery"] });
  });

  it("draws a Demand Gen video ad by resolving its videos, logo and call to action", async () => {
    const calls = google((q) => /FROM ad_group_ad/.test(q)
      ? [{ adGroupAd: { ad: { id: "719000000001", type: "DEMAND_GEN_VIDEO_RESPONSIVE_AD", name: "Video_NewCollection", finalUrls: ["https://www.example.com/"], demandGenVideoResponsiveAd: {
        headlines: [{ text: "Your favourites for a style of your own" }], longHeadlines: [{ text: "Discover the new fashion trends" }], descriptions: [{ text: "Fashion, beauty, lifestyle" }],
        videos: [
          { asset: "customers/1234567890/assets/181379075906", adVideoAssetInfo: { adVideoAssetInventoryPreferences: { inFeedPreference: false, inStreamPreference: true, shortsPreference: false } } },
          { asset: "customers/1234567890/assets/181403223879", adVideoAssetInfo: { adVideoAssetInventoryPreferences: { inFeedPreference: false, inStreamPreference: false, shortsPreference: true } } },
        ],
        logoImages: [{ asset: "customers/1234567890/assets/56600000001" }], businessName: { text: "Northwind Store" }, callToActions: [{ asset: "customers/1234567890/assets/184877218721" }] } } } }]
      : [
        { asset: { resourceName: "customers/1234567890/assets/181379075906", type: "YOUTUBE_VIDEO", youtubeVideoAsset: { youtubeVideoId: "aaaaaaaaaaa" } } },
        { asset: { resourceName: "customers/1234567890/assets/181403223879", type: "YOUTUBE_VIDEO", youtubeVideoAsset: { youtubeVideoId: "bbbbbbbbbbb" } } },
        { asset: img("56600000001", 500, 500) },
        { asset: { resourceName: "customers/1234567890/assets/184877218721", type: "CALL_TO_ACTION", callToActionAsset: { callToAction: "LEARN_MORE" } } },
      ]);
    const payload = await run("google_ads", "google_ads_get_ad_preview", config, { customerId: "1234567890", adId: "719000000001" });
    expect(payload.render).toMatchObject({ kind: "demand_gen", businessName: "Northwind Store", callToAction: "Learn more",
      videos: [{ youtubeId: "aaaaaaaaaaa", placement: "in_stream" }, { youtubeId: "bbbbbbbbbbb", placement: "shorts" }],
      logo: { url: "https://tpc.googlesyndication.com/simgad/56600000001" } });
    const assetQuery = calls.map((c) => String(c.body?.query ?? "")).find((q) => /FROM asset WHERE/.test(q))!;
    expect(assetQuery).toContain("'customers/1234567890/assets/181379075906'");
  });

  it("says why a Shopping ad has no creative to draw", async () => {
    google(() => [{ adGroupAd: { ad: { id: "832000000001", type: "SHOPPING_PRODUCT_AD" } } }]);
    const payload = await run("google_ads", "google_ads_get_ad_preview", config, { customerId: "1234567890", adId: "832000000001" });
    expect(payload.render).toBeUndefined();
    expect(payload.warnings[0].message).toContain("product feed");
  });

  it("requires exactly one of assetGroupId and adId, and sends nothing for an unselected account", async () => {
    const calls = stub(() => ({}));
    expect((await run("google_ads", "google_ads_get_ad_preview", config, { customerId: "1234567890" })).warnings[0].message).toContain("exactly one");
    expect((await run("google_ads", "google_ads_get_ad_preview", { ...config, allowedAccountIds: ["1"] }, { customerId: "1234567890", assetGroupId: "1" })).warnings[0].message).toContain("not selected");
    expect(calls.filter((c) => c.url.hostname === "googleads.googleapis.com")).toHaveLength(0);
  });
});

const sampleSmartPlus = {
  smart_plus_ad_id: "1880000000000001",
  ad_configuration: { identity_id: "d3788d49", identity_type: "BC_AUTH_TT", identity_authorized_bc_id: "7990000000000000003", call_to_action_id: "7700000000000000001" },
  ad_text_list: [{ ad_text: "Black Friday early access: explore our selection of iconic pieces, up to 50% off." }, { ad_text: "Black Friday early access: browse our fashion and home selection, up to 50% off." }],
  landing_page_url_list: [{ landing_page_url: "https://www.example.com/t/black-friday-early-access?utm_source=tiktok&utm_id=__CAMPAIGN_ID__&utm_medium=paid" }],
  creative_list: [
    { ad_material_id: "1", creative_info: { ad_format: "CATALOG_CAROUSEL" }, smart_plus_creative_id: "1880000000000002" },
    { ad_material_id: "2", creative_info: { ad_format: "SINGLE_VIDEO", identity_id: "d3788d49", identity_type: "BC_AUTH_TT", image_info: [{ web_uri: "tos-alisg-p-0051c001-sg/oIQe" }], video_info: { video_id: "v10033g50000sample000000000000a1" } }, smart_plus_creative_id: "1880000000000003" },
  ],
};
const sampleVideo = { video_id: "v10033g50000sample000000000000a1", width: 2160, height: 3840, duration: 33.274, video_cover_url: "http://p16-common-sign.tiktokcdn.com/tos-alisg-p-0051c001-sg/oIQe~tplv-noop.image?x-expires=1796591514", preview_url: "https://v16-tt4b.tiktokcdn.com/5e08/video/tos/alisg/x/?mime_type=video_mp4" };
const sampleIdentity = { display_name: "NorthwindStore", username: "northwind", profile_image_url: "https://p16-common-sign.tiktokcdn-eu.com/tos-maliva-avt-0068/733~tplv-tiktokx-cropcenter:100:100.jpeg" };

describe("TikTok drawn preview by Smart+ ad ID", () => {
  it("draws a Smart+ ad named by its own ID from its first video material", async () => {
    stub((call) => {
      const path = call.url.pathname;
      if (path.endsWith("/creative/ads_preview/create/")) return { code: 40002, message: "Ad does not exist", request_id: "r" };
      if (path.endsWith("/smart_plus/ad/get/")) return { code: 0, request_id: "r", data: { list: [sampleSmartPlus] } };
      if (path.endsWith("/ad/get/")) return { code: 0, request_id: "r", data: { list: [] } };
      if (path.endsWith("/smart_plus/ad/preview/")) return { code: 0, request_id: "r", data: { preview_link: tiktokLink } };
      if (path.endsWith("/file/video/ad/info/")) return { code: 0, request_id: "r", data: { list: [sampleVideo] } };
      if (path.endsWith("/identity/info/")) return { code: 0, request_id: "r", data: { identity_info: sampleIdentity } };
      return { code: 40001, message: "No", request_id: "r" };
    });
    const payload = await run("tiktok_ads", "tiktok_get_ad_preview", { accessToken: "x" }, { advertiserId: "7990000000000000002", adId: "1880000000000001" });
    expect(payload.ad).toMatchObject({ kind: "smart_plus", smartPlusAdId: "1880000000000001" });
    expect(payload.render).toMatchObject({ kind: "tiktok", mediaType: "video", identity: { username: "northwind" } });
  });
});

describe("TikTok carousel images the advertiser cannot all read", () => {
  it("reads the images one by one when TikTok refuses the batch, and keeps those it shares", async () => {
    const ids = ["ad-site-i18n-sg/a", "ad-site-i18n-sg/b", "ad-site-i18n-sg/c"];
    const image = (id: string) => ({ image_id: id, image_url: `https://p19-ad-site-sign-sg.ibyteimg.com/${id}~tplv.jpeg`, width: 720, height: 1280 });
    const asked: string[][] = [];
    stub((call) => {
      const path = call.url.pathname;
      if (path.endsWith("/creative/ads_preview/create/")) return { code: 0, request_id: "r", data: { preview_link: tiktokLink } };
      if (path.endsWith("/ad/get/")) return { code: 0, request_id: "r", data: { list: [{ ad_id: "1880670643000770", ad_format: "CAROUSEL_ADS", ad_text: "The sale days are back!", image_ids: ids }] } };
      if (path.endsWith("/file/image/ad/info/")) {
        const wanted = JSON.parse(call.url.searchParams.get("image_ids") ?? "[]") as string[];
        asked.push(wanted);
        if (wanted.length > 1 || wanted[0] === ids[1]) return { code: 40001, message: `Insufficient permissions for some images: [${wanted.join(" ")}].`, request_id: "r" };
        return { code: 0, request_id: "r", data: { list: [image(wanted[0])] } };
      }
      return { code: 40001, message: "No", request_id: "r" };
    });
    const payload = await run("tiktok_ads", "tiktok_get_ad_preview", { accessToken: "x" }, { advertiserId: "7990000000000000002", adId: "1880670643000770" });
    expect(asked).toEqual([ids, [ids[0]], [ids[1]], [ids[2]]]);
    expect(payload.render).toMatchObject({ kind: "tiktok", mediaType: "carousel", text: "The sale days are back!" });
    expect(payload.render.images.map((i: { url: string }) => i.url.split("/").pop())).toEqual(["a~tplv.jpeg", "c~tplv.jpeg"]);
  });

  it("keeps the carousel in the ad's own order, not the order TikTok lists the images in", () => {
    const creative = tiktokCreative({ ad_id: "1", ad_text: "Hi", image_ids: ["x/2", "x/1"] }, undefined, "1")!;
    const look = { images: [{ image_id: "x/1", image_url: "https://p19-ad-site-sign-sg.ibyteimg.com/x/1.jpeg" }, { image_id: "x/2", image_url: "https://p19-ad-site-sign-sg.ibyteimg.com/x/2.jpeg" }] };
    expect(tiktokRender(creative, look)!.images.map((i) => i.url.slice(-6))).toEqual(["2.jpeg", "1.jpeg"]);
  });
});

describe("TikTok drawn preview", () => {
  it("draws the Smart+ material the ad ID names, from its own video, texts and account", () => {
    const creative = tiktokCreative({ ad_id: "1880000000000003", smart_plus_ad_id: "1880000000000001", ad_text: "" }, sampleSmartPlus, "1880000000000003")!;
    expect(creative).toMatchObject({ videoId: "v10033g50000sample000000000000a1", identity: { id: "d3788d49", type: "BC_AUTH_TT", bcId: "7990000000000000003" }, materials: 2 });
    const render = tiktokRender(creative, { video: sampleVideo, images: [], identity: sampleIdentity })!;
    expect(render).toMatchObject({
      kind: "tiktok", mediaType: "video", text: sampleSmartPlus.ad_text_list[0].ad_text,
      identity: { displayName: "NorthwindStore", username: "northwind" },
      link: "https://www.example.com/t/black-friday-early-access", domain: "example.com",
      video: { url: sampleVideo.preview_url, durationSeconds: 33.274, width: 2160, height: 3840 },
      variants: { texts: 2, media: 2 },
    });
    expect(render.cover?.url.startsWith("https://p16-common-sign.tiktokcdn.com/")).toBe(true);
    expect(render.identity?.avatar).toContain("tiktokcdn-eu.com");
    expect(render.callToAction).toBeUndefined();
  });

  it("keeps media off foreign hosts and draws nothing without a picture", () => {
    const creative = tiktokCreative({ ad_id: "5", ad_text: "Hi", video_id: "v1", call_to_action: "SHOP_NOW", landing_page_url: "https://shop.example/x" }, undefined, "5")!;
    expect(creative.callToAction).toBe("Shop now");
    expect(tiktokRender(creative, { video: { video_cover_url: "https://evil.example/c.jpg", preview_url: "https://evil.example/v.mp4" }, images: [] })).toBeNull();
  });

  it("returns the drawn ad with the TikTok preview", async () => {
    stub((call) => {
      const path = call.url.pathname;
      if (path.endsWith("/creative/ads_preview/create/")) return { code: 40002, message: "Ad does not exist", request_id: "r" };
      if (path.endsWith("/smart_plus/ad/get/")) return { code: 0, request_id: "r", data: { list: [sampleSmartPlus] } };
      if (path.endsWith("/ad/get/")) return { code: 0, request_id: "r", data: { list: [{ ad_id: "1880000000000003", smart_plus_ad_id: "1880000000000001" }] } };
      if (path.endsWith("/smart_plus/ad/preview/")) return { code: 0, request_id: "r", data: { preview_link: tiktokLink } };
      if (path.endsWith("/file/video/ad/info/")) return { code: 0, request_id: "r", data: { list: [sampleVideo] } };
      if (path.endsWith("/identity/info/")) return { code: 0, request_id: "r", data: { identity_info: sampleIdentity } };
      return { code: 40001, message: "No", request_id: "r" };
    });
    const payload = await run("tiktok_ads", "tiktok_get_ad_preview", { accessToken: "x" }, { advertiserId: "7990000000000000002", adId: "1880000000000003" });
    expect(payload.previews).toHaveLength(1);
    expect(payload.render).toMatchObject({ kind: "tiktok", mediaType: "video", identity: { username: "northwind" } });
  });
});

const sampleCreative = {
  id: "3200000000000001",
  thumbnail_url: "https://scontent-iad6-1.xx.fbcdn.net/v/t45.1600-4/875926541_n.jpg?stp=p64x64",
  object_story_spec: { page_id: "100000000000002", instagram_user_id: "17800000000000001" },
  asset_feed_spec: {
    images: [{ adlabels: [{ id: "feedImg" }], hash: "fbf5" }, { adlabels: [{ id: "storyImg" }], hash: "96a2" }],
    bodies: [{ text: "Browse our holiday selection for the best gifts on example.com" }, { text: "Explore the best gift ideas" }],
    titles: [{ text: "Holidays at Northwind Store" }, { text: "Holiday gift ideas" }],
    descriptions: [{ text: "The best gift of all" }],
    call_to_action_types: ["SHOP_NOW"],
    link_urls: [{ website_url: "https://www.example.com/h/holidays" }],
    asset_customization_rules: [
      { customization_spec: { facebook_positions: ["story", "facebook_reels"], instagram_positions: ["story", "reels", "ig_search", "profile_reels"] }, image_label: { id: "storyImg" }, priority: 1 },
      { customization_spec: { age_min: 13 }, image_label: { id: "feedImg" }, priority: 2 },
    ],
  },
};

describe("Meta drawn preview", () => {
  it("draws a flexible creative with its feed and vertical images, texts, link and Page", () => {
    expect(metaRenderNeeds(sampleCreative)).toEqual({ hashes: ["fbf5", "96a2"], videoIds: [], pageId: "100000000000002", instagramId: "17800000000000001" });
    const images = metaImagesFrom({ data: [
      { hash: "fbf5", url: "https://scontent.xx.fbcdn.net/v/feed.jpg", width: 1080, height: 1080 },
      { hash: "96a2", url: "https://scontent.xx.fbcdn.net/v/story.jpg", width: 1080, height: 1920 },
      { hash: "bad", url: "https://evil.example/x.jpg" },
    ] });
    expect(images.size).toBe(2);
    const render = metaRender(sampleCreative, { images, videos: new Map(), page: { name: "Northwind Store", picture: { data: { url: "https://scontent.xx.fbcdn.net/v/p.jpg" } } }, instagram: { username: "northwind" } })!;
    expect(render).toMatchObject({
      kind: "meta", mediaType: "image",
      page: { name: "Northwind Store", avatar: "https://scontent.xx.fbcdn.net/v/p.jpg" },
      instagram: { username: "northwind" },
      primaryText: sampleCreative.asset_feed_spec.bodies[0].text, headline: "Holidays at Northwind Store", description: "The best gift of all",
      link: "https://www.example.com/h/holidays", domain: "example.com", callToAction: "Shop now",
      feed: { kind: "image", image: { url: "https://scontent.xx.fbcdn.net/v/feed.jpg", width: 1080, height: 1080 } },
      vertical: { kind: "image", image: { url: "https://scontent.xx.fbcdn.net/v/story.jpg", width: 1080, height: 1920 } },
      variants: { primaryTexts: [expect.any(String), expect.any(String)], headlines: [expect.any(String), expect.any(String)], media: 2 },
    });
  });

  it("draws a carousel card by card and a video from its cover", () => {
    const carousel = metaRender({ object_story_spec: { link_data: { message: "Hi", link: "https://shop.example/", call_to_action: { type: "LEARN_MORE" }, child_attachments: [
      { name: "One", link: "https://shop.example/1", image_hash: "a" }, { name: "Two", picture: "https://scontent.xx.fbcdn.net/v/2.jpg" },
    ] } } }, { images: new Map([["a", { url: "https://scontent.xx.fbcdn.net/v/1.jpg" }]]), videos: new Map() })!;
    expect(carousel.mediaType).toBe("carousel");
    expect(carousel.cards.map((c) => c.headline)).toEqual(["One", "Two"]);
    expect(carousel.callToAction).toBe("Learn more");
    const cover = metaVideoCover({ thumbnails: { data: [{ uri: "https://scontent.xx.fbcdn.net/v/s.jpg", width: 100, height: 100 }, { uri: "https://scontent.xx.fbcdn.net/v/p.jpg", width: 720, height: 1280, is_preferred: true }] } });
    expect(cover?.url).toBe("https://scontent.xx.fbcdn.net/v/p.jpg");
    const video = metaRender({ object_story_spec: { video_data: { video_id: "9", message: "Watch", title: "T", call_to_action: { type: "SHOP_NOW", value: { link: "https://shop.example/v" } } } } }, { images: new Map(), videos: new Map([["9", cover!]]) })!;
    expect(video).toMatchObject({ mediaType: "video", feed: { kind: "video", videoId: "9" }, link: "https://shop.example/v", callToAction: "Shop now" });
  });

  it("draws an asset feed carousel card by card from its labels, images and videos alike", () => {
    const lbl = (id: string) => ({ adlabels: [{ id }] });
    const creative = { object_story_spec: { page_id: "100000000000002" }, asset_feed_spec: {
      images: [{ ...lbl("sq1"), hash: "h1" }, { ...lbl("r1"), hash: "h2" }, { ...lbl("r2"), hash: "h3" }],
      videos: [{ ...lbl("v1"), video_id: "77" }],
      bodies: [{ text: "The sale days are back!" }], titles: [{ ...lbl("t1"), text: "30% off and more" }], descriptions: [{ ...lbl("d1"), text: "It is sale days!" }],
      link_urls: [{ ...lbl("u1"), website_url: "https://www.example.com/t/sale-days" }], call_to_action_types: ["SHOP_NOW"], ad_formats: ["CAROUSEL"],
      carousels: [{ child_attachments: [
        { image_label: { id: "r1" }, title_label: { id: "t1" }, description_label: { id: "d1" }, link_url_label: { id: "u1" } },
        { video_label: { id: "v1" }, title_label: { id: "t1" }, link_url_label: { id: "u1" } },
        { image_label: { id: "r2" }, title_label: { id: "t1" } },
      ] }],
    } };
    expect(metaRenderNeeds(creative).videoIds).toEqual(["77"]);
    const pic = (n: string) => ({ url: `https://scontent.xx.fbcdn.net/v/${n}.jpg` });
    const render = metaRender(creative, { images: new Map([["h1", pic("1")], ["h2", pic("2")], ["h3", pic("3")]]), videos: new Map([["77", pic("v")]]) })!;
    expect(render.mediaType).toBe("carousel");
    expect(render.cards.map((c) => [c.media.kind, c.media.image?.url.slice(-5), c.headline, c.description ?? null])).toEqual([
      ["image", "2.jpg", "30% off and more", "It is sale days!"], ["video", "v.jpg", "30% off and more", null], ["image", "3.jpg", "30% off and more", null],
    ]);
    expect(render).toMatchObject({ feed: { image: pic("2") }, primaryText: "The sale days are back!", link: "https://www.example.com/t/sale-days", callToAction: "Shop now" });
    expect(render.vertical).toBeUndefined();
  });

  it("draws the feed carousel in the feed and keeps the vertical one for Stories and Reels", () => {
    const lbl = (id: string) => ({ adlabels: [{ id }] });
    const creative = { asset_feed_spec: {
      images: [{ ...lbl("sq1"), hash: "s1" }, { ...lbl("sq2"), hash: "s2" }, { ...lbl("st1"), hash: "v1" }, { ...lbl("st2"), hash: "v2" }],
      bodies: [{ text: "Sale days" }], ad_formats: ["CAROUSEL"],
      carousels: [
        { ...lbl("carStory"), child_attachments: [{ image_label: { id: "st1" } }, { image_label: { id: "st2" } }] },
        { ...lbl("carSquare"), child_attachments: [{ image_label: { id: "sq1" } }, { image_label: { id: "sq2" } }] },
      ],
      asset_customization_rules: [
        { customization_spec: { facebook_positions: ["story"], instagram_positions: ["story"] }, carousel_label: { id: "carStory" }, priority: 1 },
        { customization_spec: { facebook_positions: ["feed"], instagram_positions: ["stream"] }, carousel_label: { id: "carSquare" }, priority: 3 },
      ],
    } };
    const pic = (n: string) => ({ url: `https://scontent.xx.fbcdn.net/v/${n}.jpg` });
    const render = metaRender(creative, { images: new Map(["s1", "s2", "v1", "v2"].map((h) => [h, pic(h)])), videos: new Map() })!;
    expect(render.cards.map((c) => c.media.image?.url.slice(-6))).toEqual(["s1.jpg", "s2.jpg"]);
    expect(render.verticalCards?.map((c) => c.media.image?.url.slice(-6))).toEqual(["v1.jpg", "v2.jpg"]);
  });

  it("keeps up to ten video covers for a video carousel", () => {
    const children = Array.from({ length: 10 }, (_, i) => ({ video_id: String(100 + i), name: `C${i}` }));
    expect(metaRenderNeeds({ object_story_spec: { link_data: { child_attachments: children } } }).videoIds).toHaveLength(10);
  });

  const products = metaProductsFrom({ data: [
    { name: "Leather bag", price: "€590.00", url: "https://www.example.com/p/sac", image_cdn_urls: { a: "https://scontent.xx.fbcdn.net/v/sac.jpg" } },
    { name: "Perfume", sale_price: "€89.00", price: "€110.00", image_cdn_urls: { a: "https://evil.example/p.jpg", b: "https://scontent.xx.fbcdn.net/v/scent.jpg" } },
    { name: "No image", image_cdn_urls: { a: "https://cdn.retailer.example/x.jpg" } },
  ] });

  it("draws a catalog ad from the first products of its set, with the template's texts", () => {
    expect(products.map((p) => [p.name, p.price, p.image.url.slice(-8)])).toEqual([["Leather bag", "€590.00", "/sac.jpg"], ["Perfume", "€89.00", "cent.jpg"]]);
    const dpa = { object_story_spec: { page_id: "1", template_data: { link: "http://www.example.com/", message: "Browse our holiday selection", name: "{{product.name}}", call_to_action: { type: "SHOP_NOW" } } } };
    expect(metaRenderNeeds({ ...dpa, product_set_id: "42" }).productSetId).toBe("42");
    expect(metaRender(dpa, { images: new Map(), videos: new Map() })).toBeNull();
    const render = metaRender(dpa, { images: new Map(), videos: new Map(), products })!;
    expect(render).toMatchObject({ mediaType: "carousel", catalog: true, primaryText: "Browse our holiday selection", headline: "Leather bag", callToAction: "Shop now", domain: "example.com" });
    expect(render.cards.map((c) => c.headline)).toEqual(["Leather bag", "Perfume"]);
  });

  it("draws a collection as its cover with the products under it, never its canvas link", () => {
    const collection = { product_set_id: "42", object_story_spec: { link_data: { link: "https://fb.com/canvas_doc/1709012820891380", message: "Get ready for the holidays", name: "Your beauty essentials at 25% off", picture: "https://scontent.xx.fbcdn.net/v/hero.jpg", retailer_item_ids: ["0", "0", "0", "0"], call_to_action: { type: "SHOP_NOW", value: { link: "https://fb.com/canvas_doc/1709012820891380" } } } } };
    const render = metaRender(collection, { images: new Map(), videos: new Map(), products })!;
    expect(render).toMatchObject({ mediaType: "collection", feed: { kind: "image", image: { url: "https://scontent.xx.fbcdn.net/v/hero.jpg" } }, headline: "Your beauty essentials at 25% off", callToAction: "Shop now" });
    expect(render.products?.map((p) => p.name)).toEqual(["Leather bag", "Perfume"]);
    expect(render.link).toBeUndefined();
    expect(render.domain).toBeUndefined();
    expect(metaRender(collection, { images: new Map(), videos: new Map() })).toMatchObject({ mediaType: "collection" });
  });

  it("never draws a catalog ad as a single product", () => {
    expect(metaRender({ product_set_id: "1", thumbnail_url: "https://scontent.xx.fbcdn.net/v/p.jpg" }, { images: new Map(), videos: new Map() })).toBeNull();
  });
});
