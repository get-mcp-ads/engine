import { describe, expect, it, vi } from "vitest";
import { callTool, listTools, readResource } from "../src/gateway";
import { DAILY_TRENDS_TOOL, dailyTrendsInput, dailyTrendsModelText, dashboardMetrics, trendsSubject, openDailyTrends } from "../src/daily-trends";
import { metricDefinitions } from "../src/creative-metrics";
import { dailyTrendsAppUri } from "../src/daily-trends-app";
import { toolAllowed } from "../src/tool-access";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

const account = (plan: BoundAccount["plan"]): BoundAccount => ({ orgId: "org", clerkUserId: "user", plan, orgCreatedAt: "2026-01-01", dev: true });
const sql = vi.fn(async () => [{ platform: "meta_ads", account_ids: ["act_1"], metadata: null }]) as unknown as Sql;

describe("Daily trends app", () => {
  it("opens ChatGPT Ads with native IDs, visual, daily data and a previous-period comparison", async () => {
    const input = dailyTrendsInput({ platform: "openai_ads", account_id: "adacct_synthetic", since: "2026-10-08", until: "2026-10-14", subject: { type: "ad", ids: ["ad_native"] } });
    if (!input.success) throw input.error;
    expect(input.data.metrics).toEqual(["spend", "roas", "ctr"]);
    const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "openai_ads_get_account") return { id: "adacct_synthetic", currency_code: "EUR", timezone: "Europe/Paris" };
      if (name === "openai_ads_list_ad_creatives") return { assets: [{ id: "ad_native", kind: "image", platform: "openai_ads", name: "Gift card", thumbnail: "https://sdmntprsouthcentralus.oaiusercontent.com/files/test/raw", relatedAds: [{ id: "ad_native", name: "Gift card" }] }] };
      if (name === "openai_ads_get_insights") return { rows: [{ ad_id: "ad_native", ad_name: "Gift card", ...(args.timeGranularity === "daily" ? { readable_time: args.since } : {}), spend: args.since === "2026-10-08" ? 20 : 10, impressions: 1000, clicks: 20, order_created_attributed_sales: 100 }], truncated: false };
      throw new Error(name);
    });
    const result = await openDailyTrends(call, input.data, "Gift shop");
    expect(result.display).toMatchObject({ title: "Gift card", platformLabel: "ChatGPT Ads", account: { id: "adacct_synthetic", name: "Gift shop" }, thumbnail: expect.stringContaining("oaiusercontent.com") });
    expect(result).toMatchObject({ currency: "EUR", timezone: "Europe/Paris", totals: { spend: 20, roas: 5, ctr: 2 }, comparison: { totals: { spend: 10, roas: 10, ctr: 2 } } });
    expect(call.mock.calls.every(([, args]) => args.adAccountId === "adacct_synthetic")).toBe(true);
  });

  it("does not read ChatGPT dashboard media after account authorization fails", async () => {
    const input = dailyTrendsInput({ platform: "openai_ads", account_id: "adacct_synthetic", since: "2026-10-08", until: "2026-10-14", subject: { type: "ad", ids: ["ad_native"] } });
    if (!input.success) throw input.error;
    const call = vi.fn(async () => { throw new Error("Access denied"); });
    await expect(openDailyTrends(call, input.data, null)).rejects.toThrow("Access denied");
    expect(call).toHaveBeenCalledOnce();
  });

  it("opens on spend, return on spend and click rate, in each platform's own words", () => {
    expect(dashboardMetrics("meta_ads")).toEqual(["spend", "purchase_roas", "inline_link_click_ctr"]);
    expect(dashboardMetrics("tiktok_ads")).toEqual(["spend", "roas", "ctr"]);
    expect(dashboardMetrics("reddit_ads")).toEqual(["spend", "ctr", "impressions"]);
    const parsed = dailyTrendsInput({ platform: "meta_ads", account_id: "act_1", since: "2026-08-24", until: "2026-08-30", subject: { type: "ad", ids: ["123"] } });
    expect(parsed.success && parsed.data.metrics).toEqual(["spend", "purchase_roas", "inline_link_click_ctr"]);
    const asked = dailyTrendsInput({ platform: "meta_ads", account_id: "act_1", since: "2026-08-24", until: "2026-08-30", metrics: ["spend"], subject: { type: "ad", ids: ["123"] } });
    expect(asked.success && asked.data.metrics).toEqual(["spend"]);
  });

  it("announces no schema default for KPIs, since the dashboard picks them per platform", async () => {
    const tool = (await listTools(sql, account("team"))).find((t) => t.name === DAILY_TRENDS_TOOL) as { inputSchema: { properties: Record<string, { default?: unknown; description?: string }> } };
    expect(tool.inputSchema.properties.metrics).not.toHaveProperty("default");
    expect(tool.inputSchema.properties.metrics.description).toContain("Omit to open on the platform's spend, return on spend and click rate");
    const trends = (await listTools(sql, account("team"))).find((t) => t.name === "get_creative_trends") as { inputSchema: { properties: Record<string, { default?: unknown }> } };
    expect(trends.inputSchema.properties.metrics.default).toEqual(["spend", "impressions", "ctr"]);
  });

  it("is listed with its screen on every plan", async () => {
    for (const plan of ["free", "pro", "team", "enterprise"] as const) expect(toolAllowed(DAILY_TRENDS_TOOL, plan)).toBe(true);

    const team = (await listTools(sql, account("team"))).find((t) => t.name === DAILY_TRENDS_TOOL) as { _meta?: { ui?: { resourceUri?: string } }; annotations?: { readOnlyHint?: boolean } } | undefined;
    expect(team?._meta?.ui?.resourceUri).toBe(dailyTrendsAppUri());
    expect(team?.annotations?.readOnlyHint).toBe(true);
    expect((await listTools(sql, account("free"))).some((t) => t.name === DAILY_TRENDS_TOOL)).toBe(true);
  });

  it("serves its screen with the gallery's image hosts only", async () => {
    const resource = await readResource(null, account("team"), dailyTrendsAppUri()) as { contents: { mimeType: string; text: string; _meta: { ui: { csp: { resourceDomains: string[]; connectDomains: string[] } } } }[] };
    expect(resource.contents[0].mimeType).toBe("text/html;profile=mcp-app");
    expect(resource.contents[0]._meta.ui.csp.connectDomains).toEqual([]);
    expect(resource.contents[0]._meta.ui.csp.resourceDomains.length).toBeGreaterThan(0);
  });

  it("gives the app every KPI of the platform, and keeps that catalog out of the model's text", () => {
    const display = { title: "Ad 1", ads: [], thumbnail: null, kind: null, platformLabel: "Meta", account: { id: "act_1", name: null }, metricCatalog: metricDefinitions("meta_ads") };
    const data = { displayMode: "daily_trends" as const, display } as unknown as Parameters<typeof dailyTrendsModelText>[0];
    expect(display.metricCatalog.length).toBeGreaterThan(100);
    expect(dailyTrendsModelText(data).display).not.toHaveProperty("metricCatalog");
    expect(data.display).toHaveProperty("metricCatalog");
  });

  it("never invents a header: IDs when the ad cannot be read, Amazon included", async () => {
    const input = dailyTrendsInput({ platform: "meta_ads", account_id: "act_1", since: "2026-08-24", until: "2026-08-30", subject: { type: "ad", ids: ["111", "222"] } });
    if (!input.success) throw new Error("fixture");
    const failing = async () => { throw new Error("upstream down"); };
    expect(await trendsSubject(failing, input.data, "Motion")).toEqual({
      title: "2 ads", ads: [{ id: "111", name: null }, { id: "222", name: null }], thumbnail: null, kind: null,
      platformLabel: expect.any(String), account: { id: "act_1", name: "Motion" },
    });
    const amazon = dailyTrendsInput({ platform: "amazon_ads", account_id: "1", since: "2026-08-24", until: "2026-08-30", subject: { type: "ad", ids: ["9"] } });
    if (!amazon.success) throw new Error("fixture");
    const call = vi.fn(failing);
    expect((await trendsSubject(call, amazon.data, null)).title).toBe("Ad 9");
    expect(call).not.toHaveBeenCalled();
  });

  it("names a Meta catalog ad from the ad library, without taking the product Meta picked as its visual", async () => {
    const input = dailyTrendsInput({ platform: "meta_ads", account_id: "act_1", since: "2026-09-25", until: "2026-10-08", subject: { type: "ad", ids: ["120"] } });
    if (!input.success) throw new Error("fixture");
    const call = vi.fn(async (name: string) => {
      if (name === "meta_get_insights") return { data: [{ ad_id: "120", ad_name: "Full-Catalogue DPA prospecting ad", spend: "40.5", impressions: "9000" }] };
      if (name === "meta_get_creative_assets") return { assets: [{ ad_id: "120", ad_name: "Full-Catalogue DPA prospecting ad", creative_format: "catalog_dpa", media: [], thumbnail_url: "https://scontent.xx.fbcdn.net/product.jpg" }] };
      throw new Error(name);
    });
    const subject = await trendsSubject(call, input.data, "acquisition");
    expect(subject.title).toBe("Full-Catalogue DPA prospecting ad");
    expect(subject.ads).toEqual([{ id: "120", name: "Full-Catalogue DPA prospecting ad" }]);
    expect(subject.thumbnail).toBeNull();
  });

  it("names and shows a Meta ad that did not deliver over the period", async () => {
    const input = dailyTrendsInput({ platform: "meta_ads", account_id: "act_1", since: "2026-09-25", until: "2026-10-08", subject: { type: "ad", ids: ["7"] } });
    if (!input.success) throw new Error("fixture");
    const call = vi.fn(async (name: string) => {
      if (name === "meta_get_insights") return { data: [] };
      if (name === "meta_get_creative_assets") return { assets: [{ ad_id: "7", ad_name: "Spring video", creative_id: "c7", creative_format: "single", media: [{ media_id: "video:9", video_id: "9", thumbnail_url: "https://scontent.xx.fbcdn.net/v.jpg" }] }] };
      throw new Error(name);
    });
    const subject = await trendsSubject(call, input.data, null);
    expect(subject.title).toBe("Spring video");
    expect(subject.thumbnail).toBe("https://scontent.xx.fbcdn.net/v.jpg");
    expect(subject.kind).toBe("video");
  });
});
