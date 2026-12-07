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
  it("previews the Pin an ad promotes", async () => {
    const calls = stub((call) => call.method === "POST"
      ? { url: "https://ads.pinterest.com/ad-preview/key/" }
      : { id: "687", ad_account_id: "549", pin_id: "1234", creative_type: "REGULAR", name: "Winter FR", status: "PAUSED" });
    const payload = await run("pinterest_ads", "pinterest_get_ad_preview", { accessToken: "x" }, { adAccountId: "549", adId: "687" });
    expect(payload.previews).toEqual([expect.objectContaining({ format: "PINTEREST_FEED", url: "https://ads.pinterest.com/ad-preview/key/", frameable: true })]);
    expect(payload.ad).toMatchObject({ id: "687", pinId: "1234", name: "Winter FR" });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["GET /v5/ad_accounts/549/ads/687", "POST /v5/ad_accounts/549/ad_previews"]);
    expect(calls[1].body).toEqual({ pin_id: "1234" });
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

  it("asks Google for a shareable preview of a Performance Max asset group", async () => {
    const calls = stub(() => ({ result: { previews: [{ uiPreviewResult: { shareablePreviewUrl: "https://ads.google.com/aw_cm/ExternalPreview?pt=abc" }, expirationDateTime: "2026-12-20 11:39:27" }] } }));
    const payload = await run("google_ads", "google_ads_get_ad_preview", config, { customerId: "123-456-7890", assetGroupId: "6400000001" });
    expect(payload.previews).toEqual([expect.objectContaining({ format: "GOOGLE_PMAX", frameable: false, expiresAt: "2026-12-20T11:39:27.000Z" })]);
    const call = calls.find((c) => c.url.hostname === "googleads.googleapis.com")!;
    expect(call.url.pathname).toMatch(/\/customers\/1234567890:generateShareablePreviews$/);
    expect(call.body).toEqual({ operation: { shareablePreviews: [{ assetGroup: "customers/1234567890/assetGroups/6400000001", previewType: "UI_PREVIEW" }] } });
  });

  it("sends nothing for an account outside the selection", async () => {
    const calls = stub(() => ({}));
    const payload = await run("google_ads", "google_ads_get_ad_preview", { ...config, allowedAccountIds: ["1"] }, { customerId: "1234567890", assetGroupId: "1" });
    expect(payload.warnings[0].message).toContain("not selected");
    expect(calls.filter((c) => c.url.hostname === "googleads.googleapis.com")).toHaveLength(0);
  });
});
