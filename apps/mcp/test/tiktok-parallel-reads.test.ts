import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { RateLimiter as TikTokRateLimiter } from "../src/sources/tiktok_ads/core/rate-limiter";
import { RateLimiter as MetaRateLimiter } from "../src/sources/meta_ads/core/rate-limiter";

const ADV = "7000000000000000001";
type Answer = (url: URL) => Response | Record<string, unknown>;

function tiktok(answer: Answer, latency = 15) {
  let active = 0, peak = 0;
  const seen: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    seen.push(url);
    active++; peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, latency));
    active--;
    const body = answer(url);
    return body instanceof Response ? body : Response.json(body);
  }));
  return { seen, peak: () => peak };
}
const report = (totalPages: number, perPage = 2) => (url: URL) => {
  const page = Number(url.searchParams.get("page") ?? 1);
  if (!url.pathname.includes("report/integrated")) return { code: 0, message: "OK", data: { list: [], page_info: { page: 1, page_size: 100, total_number: 0, total_page: 1 } } };
  const list = Array.from({ length: page < totalPages ? perPage : 1 }, (_, i) => ({ dimensions: { campaign_id: `c${page}-${i}`, stat_time_day: "2026-12-01 00:00:00" }, metrics: { spend: String(page) } }));
  return { code: 0, message: "OK", data: { list, page_info: { page, page_size: perPage, total_number: (totalPages - 1) * perPage + 1, total_page: totalPages } } };
};
const tool = (name: string) => collect("tiktok_ads", { accessToken: "x", allowedAccountIds: [ADV] }).find((t) => t.name === name)!;
const insights = (extra: Record<string, unknown> = {}) => tool("tiktok_get_insights").handler({ advertiserId: ADV, metrics: ["spend"], dimensions: ["campaign_id", "stat_time_day"], dataLevel: "AUCTION_CAMPAIGN", startDate: "2026-12-01", endDate: "2026-12-07", ...extra });
const body = (out: unknown) => JSON.parse((out as { content: { text: string }[] }).content[0].text);
const reportPages = (seen: URL[]) => seen.filter((u) => u.pathname.includes("report/integrated")).map((u) => Number(u.searchParams.get("page")));

describe("TikTok report pages", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("are read together after the first one, four at most, and kept in page order", async () => {
    const t = tiktok(report(6));
    const out = body(await insights());
    expect(reportPages(t.seen).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(reportPages(t.seen)[0]).toBe(1);
    expect(t.peak()).toBeLessThanOrEqual(4);
    expect(t.peak()).toBeGreaterThan(1);
    expect(out.data.map((r: { campaign_id: string }) => r.campaign_id)).toEqual(["c1-0", "c1-1", "c2-0", "c2-1", "c3-0", "c3-1", "c4-0", "c4-1", "c5-0", "c5-1", "c6-0"]);
  });

  it("stop at eight pages and at the row limit, as before", async () => {
    const t = tiktok(report(20));
    await insights();
    expect(reportPages(t.seen).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    vi.unstubAllGlobals();
    const limited = tiktok(report(20));
    const out = body(await insights({ limit: 5 }));
    expect(reportPages(limited.seen).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(out.data.length).toBeGreaterThanOrEqual(5);
  });

  it("send nothing more after a page fails, and fail the call", async () => {
    const t = tiktok((url) => Number(url.searchParams.get("page")) === 2 ? new Response("boom", { status: 500 }) : report(8)(url), 5);
    const out = await insights() as { isError?: boolean };
    expect(out.isError).toBe(true);
    await new Promise((r) => setTimeout(r, 40));
    expect(reportPages(t.seen).length).toBeLessThanOrEqual(5);
  });
});

describe("TikTok report pages, unusual answers", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("keep reading when pages are shorter than the size TikTok announced, until the row limit", async () => {
    const short = (url: URL) => {
      if (!url.pathname.includes("report/integrated")) return report(1)(url);
      const page = Number(url.searchParams.get("page") ?? 1);
      return { code: 0, message: "OK", data: { list: [{ dimensions: { campaign_id: `s${page}-a`, stat_time_day: "2026-12-01 00:00:00" }, metrics: { spend: "1" } }, { dimensions: { campaign_id: `s${page}-b`, stat_time_day: "2026-12-01 00:00:00" }, metrics: { spend: "1" } }], page_info: { page, page_size: 3, total_number: 15, total_page: 5 } } };
    };
    const t = tiktok(short);
    const out = body(await insights({ limit: 5 }));
    expect(reportPages(t.seen).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(out.data.map((r: { campaign_id: string }) => r.campaign_id)).toEqual(["s1-a", "s1-b", "s2-a", "s2-b", "s3-a"]);
  });

  it("report the error of the earliest failing page, as a sequential read would", async () => {
    tiktok((url) => {
      const page = Number(url.searchParams.get("page") ?? 1);
      if (url.pathname.includes("report/integrated") && page === 2) return new Response(JSON.stringify({ code: 40100, message: "page two refused" }), { status: 200 });
      if (url.pathname.includes("report/integrated") && page === 3) return new Response(JSON.stringify({ code: 40100, message: "page three refused" }), { status: 200 });
      return report(4)(url);
    }, 5);
    const out = await insights() as { isError?: boolean; content: { text: string }[] };
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain("page two refused");
    expect(out.content[0].text).not.toContain("page three refused");
  });
});

describe("provider rate limiters under concurrent calls", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("never let more than the per-second budget through, even when waiters wake together", async () => {
    for (const [limiter, perSecond] of [[new TikTokRateLimiter(), 10], [new MetaRateLimiter("meta"), 6]] as const) {
      const starts: number[] = [];
      const t0 = Date.now();
      await Promise.all(Array.from({ length: perSecond * 2 + 3 }, () => limiter.execute(async () => { starts.push(Date.now() - t0); })));
      starts.sort((a, b) => a - b);
      for (let i = 0; i < starts.length; i++) {
        const inWindow = starts.filter((s) => s >= starts[i] && s < starts[i] + 1000).length;
        expect(inWindow).toBeLessThanOrEqual(perSecond);
      }
    }
  }, 15000);
});

describe("TikTok delivery status", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("reads campaigns, ad groups and ads at the same time with the same filters", async () => {
    const t = tiktok(() => ({ code: 0, message: "OK", data: { list: [], page_info: { page: 1, page_size: 100, total_number: 0, total_page: 1 } } }), 20);
    await tool("tiktok_get_delivery_status").handler({ advertiserId: ADV, campaignId: "1801" });
    expect(t.seen.map((u) => u.pathname.replace(/.*v1\.3/, ""))).toEqual(expect.arrayContaining(["/campaign/get/", "/adgroup/get/", "/ad/get/"]));
    expect(t.peak()).toBe(3);
    for (const u of t.seen) expect(u.searchParams.get("filtering")).toContain("1801");
  });

  it("keeps each failed read as a warning, in campaign, ad group, ad order", async () => {
    tiktok((url) => url.pathname.endsWith("/campaign/get/") ? { code: 40001, message: "no campaign scope", data: {} } : url.pathname.endsWith("/ad/get/") ? { code: 40001, message: "no ad scope", data: {} } : { code: 0, message: "OK", data: { list: [], page_info: { page: 1, page_size: 100, total_number: 0, total_page: 1 } } });
    const out = body(await tool("tiktok_get_delivery_status").handler({ advertiserId: ADV }));
    const warnings: string[] = out.warnings ?? [];
    expect(warnings.length).toBe(2);
    expect(warnings[0]).toMatch(/campaign/i);
    expect(warnings[1]).toMatch(/\bad\b|ad delivery/i);
  });
});
