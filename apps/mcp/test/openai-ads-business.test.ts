import { expect, it, vi } from "vitest";
import { businessSource } from "../src/business-schema";
import { loadBusinessSource } from "../src/business-review";
import { accountSnapshot, breakdownOptions } from "../src/cockpit";
const source = businessSource.parse({ platform: "openai_ads", account_id: "adacct_test-123" });
const period = { since: "2026-09-08", until: "2026-09-14" }, previous = { since: "2026-09-01", until: "2026-09-07" };
it("preserves opaque IDs and limits business breakdowns to campaigns", () => {
  expect(source.account_id).toBe("adacct_test-123");
  expect(businessSource.safeParse({ ...source, dimension: "device" }).success).toBe(false);
  expect(businessSource.safeParse({ ...source, result_metric: "invented_conversions" }).success).toBe(false);
});
it("compares native account totals without reconstructing them from campaigns or averaging rates", async () => {
  const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "openai_ads_get_account") return { id: source.account_id, currency_code: "EUR", timezone: "Europe/Paris" };
    expect(args.timeGranularity).toBe("none");
    const row = { spend: args.since === period.since ? 100 : 50, clicks: 50, impressions: 2000, ctr: 0.025, conversions: 3, order_created_attributed_sales: 250 };
    return { rows: args.level === "ad_account" ? [row] : [{ ...row, spend: 7, campaign_id: "cmpn_test", campaign_name: "Synthetic" }], truncated: false };
  });
  const r = await loadBusinessSource(call, source, period, previous);
  expect(r).toMatchObject({ status: "ready", currency: "EUR", timezone: "Europe/Paris" });
  expect(r.metrics.find(m => m.key === "spend")).toMatchObject({ current: 100, previous: 50, absolute: 50, relativePercent: 100 });
  expect(r.metrics.find(m => m.key === "ctr")?.current).toBe(2.5);
  expect(r.breakdown.rows[0].current.spend).toBe(7); expect(call).toHaveBeenCalledTimes(5);
});
it("stops immediately after an upstream rejection with no retries", async () => {
  const call = vi.fn(async (name: string) => {
    if (name === "openai_ads_get_account") return { id: source.account_id, currency_code: "EUR", timezone: "Europe/Paris" };
    throw new Error("Access denied");
  });
  expect(await loadBusinessSource(call, source, period, previous)).toMatchObject({ status: "error", error: expect.stringContaining("Stop automated retries") });
  expect(call).toHaveBeenCalledTimes(2);
});

it("renders the cockpit's ChatGPT snapshot with compared campaign rows and native account context", async () => {
  const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "openai_ads_get_account") return { id: source.account_id, currency_code: "EUR", timezone: "Europe/Paris" };
    expect(name).toBe("openai_ads_get_insights");
    const row = { spend: args.since === period.since ? 30 : 20, impressions: 1000, clicks: 20, ctr: 0.02, conversions: 2, order_created_attributed_sales: 100 };
    return { rows: [{ ...row, ...(args.level === "campaign" ? { campaign_id: "cmpn_synthetic", campaign_name: "Gift cards" } : {}) }] };
  });
  const result = await accountSnapshot(call, { platform: "openai_ads", account_id: source.account_id, ...period, previous }, { sql: null, workspaceId: "workspace", account: { orgId: "org", clerkUserId: "user", plan: "team", orgCreatedAt: "2026-01-01", dev: true } });
  expect(result).toMatchObject({ supported: true, platformLabel: "ChatGPT Ads", accountId: source.account_id, currency: "EUR", timezone: "Europe/Paris", status: "ready", previous, breakdown: { rows: [{ id: "cmpn_synthetic", name: "Gift cards", current: { spend: 30, ctr: 2 }, previous: { spend: 20, ctr: 2 } }] } });
  expect(await breakdownOptions(vi.fn(), "openai_ads", source.account_id)).toMatchObject({ default: "campaign", dimensions: [{ key: "campaign" }] });
});
