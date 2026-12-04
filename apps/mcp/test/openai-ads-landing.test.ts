import { expect, it, vi } from "vitest";
import { businessSource } from "../src/business-schema";
import { loadLandingSource, aggregateLandingValues } from "../src/landing-review";

const source = businessSource.parse({ platform: "openai_ads", account_id: "adacct_synthetic" });
const period = { since: "2026-10-08", until: "2026-10-14" };
const previous = { since: "2026-10-01", until: "2026-10-07" };
const config = { site_origin: "https://shop.example", min_sessions: 100 };
function fixture(options: { truncated?: boolean; reject?: boolean; wrongId?: boolean } = {}) {
  return vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "openai_ads_get_account") return { id: source.account_id, currency_code: "EUR", timezone: "Europe/Paris" };
    if (name === "openai_ads_get_ad") return { id: options.wrongId ? "ad_foreign" : args.adId, name: "Gift card", creative: args.adId === "ad_catalog" ? { type: "product_ad_template", target_url: "https://shop.example/fallback" } : { type: "chat_card", target_url: "https://shop.example/gift?utm_source=chatgpt" } };
    if (name !== "openai_ads_get_insights") throw new Error(`Unexpected tool ${name}`);
    if (options.reject) throw new Error("Access denied with private data");
    expect(args.timeGranularity).toBe("none");
    expect(args.adAccountId).toBe(source.account_id);
    const old = args.since === previous.since;
    const row = { spend: old ? 5 : 10, impressions: 1000, clicks: 20, ctr: 0.02, conversions: 2, order_created_attributed_sales: old ? 40 : 80 };
    return { rows: args.level === "ad_account" ? [{ ...row, spend: old ? 100 : 200 }] : [{ ...row, ad_id: "ad_card", ad_name: "Gift card", campaign_id: "cmpn_1" }, ...(!old ? [{ ...row, ad_id: "ad_catalog", ad_name: "Product feed" }] : [])], truncated: options.truncated === true && args.level === "ad" };
  });
}

it("compares ChatGPT native totals and maps only exact chat-card destinations", async () => {
  const call = fixture();
  const result = await loadLandingSource(call, source, period, previous, config);
  expect(result).toMatchObject({ currency: "EUR", timezone: "Europe/Paris", status: "partial" });
  expect(result.metrics.find(m => m.key === "spend")).toMatchObject({ current: 200, previous: 100 });
  expect(result.metrics.find(m => m.key === "ctr")).toMatchObject({ current: 2, previous: 2 });
  expect(result.breakdown.rows).toEqual([expect.objectContaining({ id: "https://shop.example/gift", current: expect.objectContaining({ spend: 10, ctr: 2, order_created_attributed_sales: 80 }), previous: expect.objectContaining({ spend: 5, order_created_attributed_sales: 40 }) })]);
  expect(result.landing?.records.find(r => r.id === "ad_catalog")).toMatchObject({ mapping: "unavailable", url: null, previous: {} });
  expect(call.mock.calls.filter(([name]) => name === "openai_ads_get_ad").map(([, args]) => args.adId)).toEqual(["ad_card", "ad_catalog"]);
});

it("keeps truncated ChatGPT page evidence explicitly partial", async () => {
  const result = await loadLandingSource(fixture({ truncated: true }), source, period, previous, config);
  expect(result.landing?.coverage.current.partial).toBe(true);
  expect(result.breakdown.partial).toBe(true);
});

it("does not assign a destination returned for another ChatGPT ad", async () => {
  const result = await loadLandingSource(fixture({ wrongId: true }), source, period, previous, config);
  expect(result.breakdown.rows).toEqual([]);
  expect(result.landing?.records.every(r => r.mapping === "unavailable")).toBe(true);
});

it("stops ChatGPT report reads after an upstream rejection and sanitizes the error", async () => {
  const call = fixture({ reject: true });
  const result = await loadLandingSource(call, source, period, previous, config);
  expect(result.status).toBe("error");
  expect(call.mock.calls.map(([name]) => name)).toEqual(["openai_ads_get_account", "openai_ads_get_insights"]);
  expect(JSON.stringify(result)).not.toContain("private data");
});

it("preserves unavailable attributed sales when aggregating ChatGPT destinations", () => {
  expect(aggregateLandingValues([{ spend: 10, order_created_attributed_sales: 80 }, { spend: 20, order_created_attributed_sales: null }], source).order_created_attributed_sales).toBeNull();
});
