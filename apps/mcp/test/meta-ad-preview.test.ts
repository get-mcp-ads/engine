import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { adPreviewFrame } from "../src/sources/meta_ads/platforms/meta/ad-preview";

const frame = (src: string) => `<iframe src="${src}" width="335" height="450" scrolling="yes" style="border: none;"></iframe>`;
const signed = "https://business.facebook.com/ads/api/preview_iframe.php?d=AQJ&amp;t=AQK";

afterEach(() => vi.unstubAllGlobals());

describe("adPreviewFrame", () => {
  it("reads the signed Facebook URL and size from the iframe Meta returns", () => {
    expect(adPreviewFrame(frame(signed))).toEqual({ url: "https://business.facebook.com/ads/api/preview_iframe.php?d=AQJ&t=AQK", width: 335, height: 450 });
  });
  it("refuses frames served from any other host or scheme", () => {
    expect(adPreviewFrame(frame("https://evil.example/preview"))).toBeNull();
    expect(adPreviewFrame(frame("http://www.facebook.com/ads/api/preview_iframe.php"))).toBeNull();
    expect(adPreviewFrame(frame("javascript:alert(1)"))).toBeNull();
    expect(adPreviewFrame("<div>no frame</div>")).toBeNull();
    expect(adPreviewFrame(undefined)).toBeNull();
  });
});

function stubMeta(owner: Record<string, unknown>, failing: string[] = []) {
  const requested: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    requested.push(url);
    if (url.pathname.endsWith("/previews")) {
      const format = url.searchParams.get("ad_format") ?? "";
      if (failing.includes(format)) return new Response(JSON.stringify({ error: { message: "Unsupported placement", code: 100 } }), { status: 400, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ data: [{ body: frame(`${signed}&amp;f=${format}`) }] }), { headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify(owner), { headers: { "content-type": "application/json" } });
  }));
  return requested;
}

async function run(args: Record<string, unknown>, allowed?: string[]) {
  const tool = collect("meta_ads", { accessToken: "test", ...(allowed ? { allowedAccountIds: allowed } : {}) }).find((t) => t.name === "meta_get_ad_preview")!;
  const result = await tool.handler(args) as { content: { text: string }[] };
  return JSON.parse(result.content[0].text);
}

describe("meta_get_ad_preview", () => {
  it("renders the default placements of an ad that belongs to the account", async () => {
    const requested = stubMeta({ id: "120200000000001", name: "Autumn image ad", account_id: "100000000000001", effective_status: "PAUSED" });
    const payload = await run({ adAccountId: "100000000000001", adId: "120200000000001" });
    expect(payload.ad).toMatchObject({ id: "120200000000001", name: "Autumn image ad", effectiveStatus: "PAUSED" });
    expect(payload.previews.map((p: { format: string }) => p.format)).toEqual(["MOBILE_FEED_STANDARD", "INSTAGRAM_STANDARD", "INSTAGRAM_STORY"]);
    expect(payload.previews[0]).toMatchObject({ label: "Facebook Feed", width: 335, height: 450 });
    expect(payload.previews[0].url).toContain("d=AQJ&t=AQK&f=MOBILE_FEED_STANDARD");
    expect(requested.filter((u) => u.pathname.endsWith("/previews")).map((u) => u.pathname)).toEqual(Array(3).fill(expect.stringMatching(/\/120200000000001\/previews$/)));
  });

  it("previews a creative and keeps the placements Meta can render when one fails", async () => {
    stubMeta({ id: "777", name: "Creative", account_id: "act_123" }, ["INSTAGRAM_REELS"]);
    const payload = await run({ adAccountId: "act_123", creativeId: "777", formats: ["INSTAGRAM_REELS", "MOBILE_FEED_STANDARD"] });
    expect(payload.creative).toMatchObject({ id: "777" });
    expect(payload.previews.map((p: { format: string }) => p.format)).toEqual(["MOBILE_FEED_STANDARD"]);
    expect(payload.warnings.some((w: { area: string }) => w.area === "ad_preview_INSTAGRAM_REELS")).toBe(true);
  });

  it("refuses an ad owned by another ad account without rendering it", async () => {
    const requested = stubMeta({ id: "1", account_id: "999" });
    const payload = await run({ adAccountId: "123", adId: "1" });
    expect(payload.previews).toEqual([]);
    expect(payload.warnings[0].message).toContain("does not belong");
    expect(requested.some((u) => u.pathname.endsWith("/previews"))).toBe(false);
  });

  it("refuses an account outside the connection selection before any request", async () => {
    const requested = stubMeta({ id: "1", account_id: "123" });
    const payload = await run({ adAccountId: "123", adId: "1" }, ["456"]);
    expect(payload.previews).toEqual([]);
    expect(requested).toHaveLength(0);
  });

  it("requires exactly one of adId and creativeId", async () => {
    const requested = stubMeta({ id: "1", account_id: "123" });
    expect((await run({ adAccountId: "123" })).warnings[0].message).toContain("exactly one");
    expect((await run({ adAccountId: "123", adId: "1", creativeId: "2" })).warnings[0].message).toContain("exactly one");
    expect(requested).toHaveLength(0);
  });
});
