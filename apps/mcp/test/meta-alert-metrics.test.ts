import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ALERT_METRICS, alertConfigSchema, alertWindows } from "@get-mcp-ads/data/alerts";
import { metaMetricValue } from "@get-mcp-ads/data/meta-values";
import { METRIC_CATALOG } from "../src/sources/meta_ads/platforms/meta/metric-catalog";
import { calculateEngineMetrics } from "../src/sources/meta_ads/platforms/meta/calculated-metrics";
import { RateLimiter } from "../src/sources/meta_ads/core/rate-limiter";
import { collect } from "../src/registry";
import { evaluateMetaScope } from "../src/alert-internal";

const actionCounts: Record<string, number> = {
  ...Object.fromEntries(METRIC_CATALOG.filter(m => m.actionType).map(m => [m.actionType!, 10])),
  omni_purchase: 6, "offsite_conversion.fb_pixel_purchase": 2,
  "app_custom_event.fb_mobile_purchase": 3, "onsite_conversion.purchase": 1,
  link_click: 60, video_view: 100, omni_add_to_cart: 12, omni_initiated_checkout: 8,
  omni_lead: 4, omni_app_install: 10, omni_complete_registration: 5,
};
const revenues: Record<string, number> = {
  ...Object.fromEntries(Object.keys(actionCounts).map(k => [k, 100])),
  omni_purchase: 900, "offsite_conversion.fb_pixel_purchase": 100,
  "app_custom_event.fb_mobile_purchase": 120, "onsite_conversion.purchase": 20,
};
const actions = (values: Record<string, number>) => Object.entries(values).map(([action_type, value]) => ({ action_type, value: String(value) }));
const video = (value: number) => [{ action_type: "video_view", value: String(value) }];
function fixture(): Record<string, any> {
  return {
    account_id: "1", account_name: "Fixture", campaign_id: "2", campaign_name: "Fixture campaign",
    adset_id: "3", adset_name: "Fixture ad set", ad_id: "4", ad_name: "Fixture ad",
    date_start: "2026-09-01", date_stop: "2026-09-07", spend: "120", impressions: "1000",
    clicks: "80", inline_post_engagement: "200", outbound_clicks: [{ action_type: "outbound_click", value: "50" }],
    actions: actions(actionCounts), action_values: actions(revenues),
    video_play_actions: video(400), video_p25_watched_actions: video(200),
    video_p50_watched_actions: video(100), video_p75_watched_actions: video(60),
    video_p95_watched_actions: video(40), video_p100_watched_actions: video(10),
    video_15_sec_watched_actions: video(80), video_thruplay_watched_actions: video(100),
    video_time_watched_actions: video(600), video_avg_time_watched_actions: video(6),
  };
}
const calculated = METRIC_CATALOG.filter(m => m.type === "calculated" && ALERT_METRICS.includes(m.key));
let rows: Record<string, any>[];
beforeEach(() => {
  rows = [fixture()];
  vi.spyOn(RateLimiter.prototype, "acquire").mockResolvedValue();
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const fields = [...(url.searchParams.get("fields")?.split(",") ?? []), ...(url.searchParams.get("breakdowns")?.split(",") ?? [])];
    return Response.json({ data: rows.map(row => Object.fromEntries(fields.filter(k => row[k] !== undefined).map(k => [k, row[k]]))) });
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function report(metric: string, level: string = "ad", breakdowns: string[] = []) {
  const tool = collect("meta_ads", { accessToken: "fixture-never-sent" }).find(t => t.name === "meta_get_insights")!;
  const response: any = await tool.handler(z.object(tool.shape).parse({
    adAccountId: "act_1", level, metrics: ["spend", metric], breakdowns,
    timeRange: { since: "2026-09-01", until: "2026-09-07" }, timeIncrement: "all_days",
  }));
  expect(response.isError).not.toBe(true);
  const body = JSON.parse(response.content[0].text);
  expect(body.error).toBeUndefined();
  expect(body.errors).toBeUndefined();
  return body;
}
describe.each(["account", "campaign", "adset", "ad"])("calculated alert metrics at %s level", level => {
  it.each(calculated.map(m => [m.key]))("returns a finite value for %s using its requested fields", async key => {
    const body = await report(key, level);
    expect(Number.isFinite(metaMetricValue(body.data[0], key)), key).toBe(true);
  });
});

it.each([
  ["holdRate", 10], ["sustainRate", 20], ["completionRate", 5],
  ["cost_per_purchase", 20], ["cost_per_add_to_cart", 10], ["cost_per_lead", 30],
  ["costPerMinuteViewed", 12], ["aov", 150], ["aovWebsite", 50],
  ["aovApp", 40], ["aovShop", 20], ["clickToWebsitePurchaseRatio", 100 / 30],
] as const)("uses the published definition for %s", async (key, expected) => {
  expect(metaMetricValue((await report(key)).data[0], key)).toBeCloseTo(expected);
});

it("keeps website-only ratios independent of omni purchases", () => {
  const row = fixture();
  row.actions = actions({ ...actionCounts, "offsite_conversion.fb_pixel_purchase": 0 });
  const result = calculateEngineMetrics(row);
  expect(result.aovWebsite).toBeUndefined();
  expect(result.clickToWebsitePurchaseRatio).toBe(0);
  expect(result.aov).toBe(150);
});

it.each(["subscriptionRoas", "leadsRoas"])("reports an explicit zero revenue as zero %s, not missing data", async key => {
  rows = [{ ...fixture(), action_values: [] }];
  expect(metaMetricValue((await report(key)).data[0], key)).toBe(0);
  rows = [{ ...fixture(), action_values: undefined }];
  const missing = (await report(key)).data[0];
  expect(missing[key]).toBeUndefined();
  expect(metaMetricValue(missing, key)).toBeNull();
});

it.each(["cost_per_purchase", "costPerMinuteViewed", "aovApp", "aovWebsite", "holdRate", "sustainRate"])("does not use a calculated %s when native inputs are absent", async key => {
  const body = await report(key);
  for (const field of Object.keys(body.data[0]).filter(k => !calculated.some(m => m.key === k))) {
    const incomplete = { ...body.data[0], [field]: undefined };
    const definition = METRIC_CATALOG.find(m => m.key === key)!;
    const nativeInputs = definition.requiredFields!.map(k => METRIC_CATALOG.find(m => m.key === k)?.apiField ?? k);
    if (nativeInputs.includes(field)) expect(metaMetricValue(incomplete, key), field).toBeNull();
  }
});

it.each(["cost_per_purchase", "aovApp", "aovWebsite", "costPerMinuteViewed", "holdRate", "sustainRate"])("does not fabricate %s with a zero denominator", async key => {
  rows = [{ ...fixture(), spend: "0", impressions: "0", actions: [], action_values: [],
    video_time_watched_actions: [], video_p25_watched_actions: [] }];
  expect(metaMetricValue((await report(key)).data[0], key)).toBeNull();
});

it("compares each country segment separately, including the previous period", async () => {
  const config = alertConfigSchema.parse({ name: "Cost change", account_id: "act_1", level: "ad", scope: "all_active", metric: "cost_per_purchase", breakdowns: ["country"], period: "last_7_complete_days", comparison: "increase_percent", threshold: 50, min_spend: 20 });
  rows = [{ ...fixture(), country: "FR", spend: "120" }, { ...fixture(), country: "DE", spend: "12" }];
  const current = await report(config.metric, "ad", ["country"]);
  rows = [{ ...fixture(), country: "FR", spend: "60" }, { ...fixture(), country: "DE", spend: "12" }];
  const previous = await report(config.metric, "ad", ["country"]);
  const windows = alertWindows(config, "Europe/Paris", new Date("2026-09-08T12:00:00Z"));
  const result = evaluateMetaScope(config, current, previous, windows, { currency: "EUR", timezone: "Europe/Paris" }, "2026-09-08T12:00:00Z");
  expect(result.entities).toEqual(expect.arrayContaining([
    expect.objectContaining({ value: 20, reference: 10, threshold: 15, state: "breach" }),
    expect.objectContaining({ value: 2, state: "insufficient_data" }),
  ]));
  expect(result.entity_count).toBe(2);
});
