import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { tiktokPreviewUrl } from "../src/sources/tiktok_ads/platforms/tiktok/ad-preview";
import { pinterestPreviewUrl } from "../src/sources/pinterest_ads/platforms/pinterest/ad-preview";
import { googlePreviewResult } from "../src/sources/google_ads/platforms/google-ads/ad-preview";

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
    expect(calls).toHaveLength(1);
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
    expect(calls.map((c) => c.url.pathname)).toEqual(["/open_api/v1.3/creative/ads_preview/create/", "/open_api/v1.3/ad/get/", "/open_api/v1.3/smart_plus/ad/preview/"]);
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
