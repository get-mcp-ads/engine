import { beforeEach, expect, it, vi } from "vitest";
import { reportSchema, type Principal, type Sql } from "@get-mcp-ads/data";
import { validateReportFields } from "@get-mcp-ads/data/catalog";
import { OPENAI_ADS_METRICS } from "@get-mcp-ads/db/openai-ads";
const mock = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../src/gateway", () => ({ callTool: mock.call }));
import { runDataReport } from "../src/data-reports";

const accountId = "adacct_synthetic";
const base = { source: "openai_ads", account_ids: [accountId], date_range: { start: "2026-10-01", end: "2026-10-01" } };
beforeEach(() => mock.call.mockReset());

it.each([
  { metrics: ["invented_metric"] },
  { attribution_days: "1" },
  { entity_ids: ["cmpn_selected"] },
  { resource: "campaign_asset" },
  { report_type: "CampaignPerformanceReport" },
  { adjust_options: {} },
  { placement: "ALL_ON_TWITTER" },
  { count_convention: "ALL_POST_CLICK" },
  { purchase_event: "omni_purchase" },
])("rejects unsupported ChatGPT report fields/options instead of silently ignoring %j", extra => {
  const query = reportSchema.parse({ ...base, ...extra });
  expect(() => validateReportFields(query)).toThrow();
});

it.each(["account", "campaign", "ad_group", "ad"])("accepts every documented native metric with compatible %s dimensions", level => {
  const query = reportSchema.parse({ ...base, level, dimensions: ["date", `${level}_id`, `${level}_name`], metrics: [...OPENAI_ADS_METRICS] });
  expect(() => validateReportFields(query)).not.toThrow();
});
it("retains the default campaign report", () => {
  expect(() => validateReportFields(reportSchema.parse(base))).not.toThrow();
});

it.each([
  { binding: accountId, availableCurrency: "EUR", currency: "EUR", timezone: "Europe/Paris" },
  { binding: accountId, availableCurrency: undefined, currency: "EUR", timezone: "Europe/Paris" },
  { binding: "adacct_foreign", availableCurrency: undefined, currency: null, timezone: null },
])("uses root connection metadata only for its verified ChatGPT account (%j)", async scenario => {
  const query = reportSchema.parse(base);
  const principal = { orgId: "org", workspaceId: "workspace", plan: "enterprise", accounts: [{ source: "openai_ads", account_id: accountId }] } as Principal;
  const sql = vi.fn(async () => [{ metadata: {
    openaiAdAccountId: scenario.binding, currency: "EUR", timezone: "Europe/Paris",
    available: [{ id: accountId, label: "Synthetic", currency: scenario.availableCurrency, detail: "Synthetic account" }],
  } }]) as unknown as Sql;
  mock.call.mockResolvedValue({ content: [{ type: "text", text: JSON.stringify({ rows: [{ campaign_id: "cmpn_synthetic", campaign_name: "Synthetic", spend: 12.5, impressions: 1000, clicks: 10 }], truncated: false }) }] });
  const result = await runDataReport(sql, { ADS_OPENAI_ENABLED: "true" }, principal, query, accountId, base.date_range.start);
  expect(result.rows[0]).toMatchObject({ currency: scenario.currency, timezone: scenario.timezone, spend: 12.5 });
  expect(mock.call).toHaveBeenCalledOnce();
  expect(mock.call.mock.calls[0].slice(0, 3)).toMatchObject(["openai_ads_get_insights", { adAccountId: accountId }, { permission: "read" }]);
});
