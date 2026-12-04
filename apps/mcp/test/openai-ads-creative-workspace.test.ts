import { expect, it, vi } from "vitest";
import { ADAPTERS, openaiAppWarnings } from "../src/creative-performance";
import { OPENAI_ADS_REPORT_NOTES, OPENAI_ADS_ATTRIBUTION } from "@get-mcp-ads/db/openai-ads";
import { getCreativeGallery } from "../src/creative-gallery";
import { getCreativeTrends } from "../src/creative-trends";
import { metricDefinitions, apiMetrics, normalizeMetricRow, aggregateMetrics } from "../src/creative-metrics";
import { trendsArgs, viewConfig } from "../src/creative-workspace-schema";
import { buildCreativeReview, reviewSubject } from "../src/creative-review";
import { createReviewArgs } from "../src/creative-review-schema";
const account = "adacct_test";
const period = { since: "2026-10-13", until: "2026-10-14" };
const trendInput = { platform: "openai_ads", account_id: account, ...period, metrics: ["spend", "ctr", "revenue"], subject: { type: "ad", ids: ["ad_one"] }, compare_previous: true };
const visual = { id: "ad_one", platform: "openai_ads", kind: "image", name: "Gift card", thumbnail: "https://example.oaiusercontent.com/image", link: null, relatedAds: [{ id: "ad_one", name: "Gift card" }] };
it("describes normalized percentages once without changing native report notes", () => {
  const warnings = openaiAppWarnings(OPENAI_ADS_REPORT_NOTES, [OPENAI_ADS_ATTRIBUTION, 'Partial response']);
  expect(warnings.filter(w => w === OPENAI_ADS_ATTRIBUTION)).toHaveLength(1);
  expect(warnings).toContain('Partial response');
  expect(warnings.join(' ')).toContain('3.2 means 3.2%');
  expect(warnings.join(' ')).not.toContain('are fractions');
  expect(OPENAI_ADS_REPORT_NOTES[1]).toContain('are fractions');
});
it("accepts native ChatGPT IDs for trends/views/reviews without weakening other sources", () => {
  expect(trendsArgs.safeParse(trendInput).success).toBe(true);
  expect(trendsArgs.safeParse({ ...trendInput, platform: "meta_ads" }).success).toBe(false);
  expect(trendsArgs.safeParse({ ...trendInput, subject: { type: "ad", ids: ["123"] } }).success).toBe(false);
  expect(viewConfig.safeParse({ platform: "openai_ads", account_id: account, displayMode: "performance", periodSpec: { type: "fixed", ...period } }).success).toBe(true);
  expect(reviewSubject({ ...visual, metrics: {}, adIds: ["ad_one"], ads: 1, sharesAdWith: 0 } as any, "openai_ads")).toEqual({ type: "ad", ids: ["ad_one"] });
});
it("maps native sales and keeps click conversion rate separate from goal conversions", () => {
  const keys = metricDefinitions("openai_ads").map(m => m.key);
  expect(keys).toContain("order_created_attributed_sales"); expect(keys).toContain("post_click_cvr"); expect(keys).not.toContain("cvr");
  const metrics = ["spend", "ctr", "revenue", "roas", "post_click_cvr"];
  expect(apiMetrics(metrics, "openai_ads")).toEqual(expect.arrayContaining(["spend", "impressions", "clicks", "order_created_attributed_sales", "post_click_cvr"]));
  expect(apiMetrics(metrics, "openai_ads")).not.toContain("revenue");
  const row = normalizeMetricRow({ spend: 10, impressions: 1000, clicks: 25, order_created_attributed_sales: 80, post_click_cvr: 0.04 }, metrics, "openai_ads");
  expect(aggregateMetrics([row], metrics, "openai_ads")).toEqual({ spend: 10, ctr: 2.5, revenue: 80, roas: 8, post_click_cvr: 4 });
  expect(aggregateMetrics([row, row], ["post_click_cvr"], "openai_ads").post_click_cvr).toBeNull();
});
it("compares exact selected ads/periods, keeps missing days and account currency/timezone", async () => {
  const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "openai_ads_get_account") return { id: account, currency_code: "EUR", timezone: "Europe/Paris" };
    expect(name).toBe("openai_ads_get_insights"); expect(args.level).toBe("ad");
    const row = { ad_id: "ad_one", readable_time: args.since, spend: args.since === "2026-10-11" ? 5 : 10, impressions: 1000, clicks: 25, order_created_attributed_sales: 80 };
    return { rows: [row, { ...row, ad_id: "ad_other", spend: 9000 }], truncated: false };
  });
  const result = await getCreativeTrends(call, trendsArgs.parse(trendInput));
  expect(result).toMatchObject({ platform: "openai_ads", account_id: account, currency: "EUR", timezone: "Europe/Paris", totals: { spend: 10, ctr: 2.5, revenue: 80 } });
  expect(result.daily[1].metrics).toEqual({ spend: null, ctr: null, revenue: null });
  expect(result.comparison).toMatchObject({ period: { since: "2026-10-11", until: "2026-10-12" }, totals: { spend: 5 }, deltas: { spend: { absolute: 5, relativePercent: 100 } } });
  expect(call).toHaveBeenCalledTimes(5);
});
it("stops before reports on wrong account scope or access failure", async () => {
  for (const fail of [false, true]) {
    const call = vi.fn(async () => { if (fail) throw new Error("Access denied"); return { id: "adacct_other" }; });
    await expect(getCreativeTrends(call, trendsArgs.parse(trendInput))).rejects.toThrow(); expect(call).toHaveBeenCalledTimes(1);
  }
});
it("retains partial coverage and rejects conflicting rows", async () => {
  const call = vi.fn(async (name: string, args: Record<string, unknown>) => name === "openai_ads_get_account" ? { id: account, currency_code: "EUR", timezone: "Europe/Paris" } : { rows: [{ ad_id: "ad_one", readable_time: args.since, spend: 3, impressions: 100, clicks: 2 }], partial: true });
  expect((await getCreativeTrends(call, trendsArgs.parse({ ...trendInput, compare_previous: false }))).coverage.partial).toBe(true);
  await expect(getCreativeTrends(async (name, args) => name === "openai_ads_get_account" ? { id: account } : { rows: [{ ad_id: "ad_one", readable_time: args.since, spend: 1 }, { ad_id: "ad_one", readable_time: args.since, spend: 2 }] }, trendsArgs.parse(trendInput))).rejects.toThrow("conflicting rows");
});
it("joins performance to exact ad media, retaining metrics for catalogue/missing previews", async () => {
  const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "openai_ads_get_account") return { id: account, currency_code: "EUR", timezone: "Europe/Paris" };
    if (name === "openai_ads_get_insights") return { rows: [{ ad_id: "ad_one", ad_name: "Gift card", spend: 10, impressions: 1000, clicks: 25 }, { ad_id: "ad_catalog", ad_name: "Catalog", spend: 5, impressions: 500, clicks: 5 }], truncated: false };
    expect(name).toBe("openai_ads_list_ad_creatives"); expect(args.adIds).toEqual(["ad_one", "ad_catalog"]); return { assets: [visual], partial: false };
  });
  expect(ADAPTERS.openai_ads).toBeTypeOf("function");
  const result = await ADAPTERS.openai_ads!(call, { accountId: account, ...period, metrics: ["spend", "ctr"], limit: 24 });
  expect(result.currency).toBe("EUR"); expect(result.totals).toEqual({ spend: 15, ctr: 2 });
  expect(result.creatives[0]).toMatchObject({ id: "ad_one", metrics: { spend: 10, ctr: 2.5 }, adIds: ["ad_one"] });
  expect(result.creatives[1]).toMatchObject({ id: "ad_catalog", thumbnail: null, name: "Catalog", metrics: { spend: 5, ctr: 1 } });
});
it("paginates inventory galleries and preserves account context", async () => {
  const call = vi.fn(async (_name: string, args: Record<string, unknown>) => ({ assets: [{ ...visual, id: args.after ? "ad_two" : "ad_one" }], hasMore: !args.after, nextCursor: args.after ? null : "ad_one", partial: false }));
  const result = await getCreativeGallery(call, { platform: "openai_ads", account_id: account, media_type: "image", limit: 24 });
  expect(result).toMatchObject({ platform: "openai_ads", account_id: account, count: 2, displayMode: "gallery" }); expect(call).toHaveBeenCalledTimes(2);
  expect(call.mock.calls[1][1].after).toBe("ad_one"); expect(result.creatives.every(c => !("metrics" in c))).toBe(true);
});

it("builds a creative review from the same native ad IDs in both periods", async () => {
  const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if(name==="openai_ads_get_account")return {id:account,currency_code:"EUR",timezone:"Europe/Paris"};
    if(name==="openai_ads_list_ad_creatives")return {assets:[visual],partial:false};
    return {rows:[{ad_id:"ad_one",ad_name:"Gift card",spend:10,impressions:1000,clicks:args.since===period.since?20:10}],truncated:false};
  });
  const result=await buildCreativeReview(call,createReviewArgs.parse({platform:"openai_ads",account_id:account,...period}),null);
  expect(result.review.items[0]).toMatchObject({subject:{type:"ad",ids:["ad_one"]},metrics:{ctr:2},previousMetrics:{ctr:1},status:"improving",evidenceComplete:true});
  expect(result.review.coverage.partial).toBe(false);
});
