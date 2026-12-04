import { describe, expect, it } from "vitest";
import {
  alertConfigSchema,
  alertSummary,
  GOOGLE_CATALOG_BREAKDOWNS,
  googleAlertResource,
} from "@get-mcp-ads/data/alerts";
import { NATIVE_REPORT_FIELDS } from "@get-mcp-ads/data/catalog";
import { createAlertSourceReader, googleAlertPlan } from "../src/alert-sources";
import { evaluateMetaScope } from "../src/alert-internal";
const window = { since: "2026-09-14", until: "2026-09-20" };
const base = {
  name: "Catalogue",
  source: "google_ads",
  account_id: "1",
  level: "account",
  metric: "roas",
  period: "last_7_complete_days",
  comparison: "below",
  threshold: 2,
  min_spend: 50,
  breakdowns: ["productBrand"],
};
const config = (override: Record<string, unknown> = {}) =>
  alertConfigSchema.parse({ ...base, ...override });
function provider(rows: Record<string, unknown>[]) {
  const queries: string[] = [];
  return {
    queries,
    call: async (name: string, args: Record<string, any>) => {
      if (name === "google_ads_get_account_details")
        return { currencyCode: "EUR", timeZone: "Europe/Paris" };
      if (name !== "google_ads_run_gaql") throw Error(name);
      queries.push(args.query);
      return { data: rows };
    },
  };
}
describe.each(["account", "campaign", "ad_group"])(
  "Catalogue at %s level",
  (level) => {
    for (const field of GOOGLE_CATALOG_BREAKDOWNS)
      it(field, () => {
        const c = config({
          level,
          campaign_id: level === "campaign" ? "2" : undefined,
          ad_group_id: level === "ad_group" ? "3" : undefined,
          breakdowns: [field],
        });
        const q = googleAlertPlan(c, window).queries[0].gaql;
        expect(q).toContain("FROM shopping_performance_view");
        expect(q).toContain(
          NATIVE_REPORT_FIELDS.google_ads.dimensions[field].apiField,
        );
        expect(q).toContain("metrics.cost_micros");
        expect(q).toContain("metrics.conversions_value");
        if (level === "account") {
          expect(q).not.toContain("campaign.id");
          expect(q).not.toContain("customer.id");
        }
      });
  },
);
it("selects active ancestor status on Shopping without introducing ad groups into PMAX campaigns", () => {
  const campaign = googleAlertPlan(
    config({ level: "campaign", scope: "all_active" }),
    window,
  ).queries[0].gaql;
  expect(campaign.split(" FROM ")[0]).toContain("campaign.status");
  expect(campaign).not.toContain("ad_group.");
  const group = googleAlertPlan(
    config({ level: "ad_group", scope: "all_active", campaign_id: "2" }),
    window,
  ).queries[0].gaql;
  expect(group.split(" FROM ")[0]).toContain("ad_group.status");
  expect(group).toContain("ad_group.status = 'ENABLED'");
});
it("keeps native brand totals rather than averaging product ROAS or selecting unrelated segments", async () => {
  const c = config(),
    p = provider([
      {
        segments: { productBrand: "Brand" },
        metrics: { costMicros: "120000000", conversionsValue: 300 },
      },
    ]);
  const r = await createAlertSourceReader(p.call, c),
    b = await r.read(window);
  const e = evaluateMetaScope(
    c,
    b,
    undefined,
    { current: window },
    r.metadata,
    "2026-09-21T00:00:00Z",
  );
  expect(e.entities).toHaveLength(1);
  expect(e.entities![0]).toMatchObject({ spend: 120, value: 2.5, state: "ok" });
  expect(p.queries[0]).not.toContain("product_item_id");
  expect(p.queries[0]).not.toContain("campaign.id");
});
it("compares alphanumeric SKU identities across periods independently with spend guards", async () => {
  const c = config({
    metric: "spend",
    breakdowns: ["productItemId"],
    comparison: "increase_percent",
    threshold: 20,
  });
  const p = provider([
    {
      segments: { productItemId: "001-A" },
      metrics: { costMicros: "120000000" },
    },
    { segments: { productItemId: "1-A" }, metrics: { costMicros: "20000000" } },
  ]);
  const r = await createAlertSourceReader(p.call, c),
    b = await r.read(window);
  const prior = {
    ...b,
    data: [
      { ...b.data[1], spend: 10, _alert_value: 10 },
      { ...b.data[0], spend: 50, _alert_value: 50 },
    ],
  };
  const e = evaluateMetaScope(
    c,
    b,
    prior,
    { current: window, previous: { since: "2026-09-07", until: "2026-09-13" } },
    r.metadata,
    "2026-09-21T00:00:00Z",
  );
  expect(e.entities![0]).toMatchObject({
    state: "breach",
    reference: 50,
    threshold: 60,
  });
  expect(e.entities![1]).toMatchObject({
    state: "insufficient_data",
    spend: 20,
  });
  expect(e.entities![0].key).not.toBe(e.entities![1].key);
});
it("keeps absent default product labels as not-set buckets without fabricating missing revenue", async () => {
  const c = config({ breakdowns: ["productCustomAttribute4"] }),
    p = provider([{ segments: {}, metrics: { costMicros: "120000000" } }]);
  const r = await createAlertSourceReader(p.call, c),
    b = await r.read(window),
    e = evaluateMetaScope(
      c,
      b,
      undefined,
      { current: window },
      r.metadata,
      "2026-09-21T00:00:00Z",
    );
  expect(e.entities![0]).toMatchObject({
    state: "insufficient_data",
    value: null,
  });
  expect(e.entities![0].name).toContain("(not set)");
});
it("supports exact SKU/brand filters, escaping quotes and backslashes before GAQL generation", () => {
  const values = ["001-A", "caf\u00e9's\\range"];
  const c = config({
    breakdowns: ["productItemId"],
    catalog_filters: [{ field: "productItemId", values }],
  });
  const q = googleAlertPlan(c, window).queries[0].gaql;
  expect(q).toContain(
    "segments.product_item_id IN ('001-A', 'caf\u00e9\\'s\\\\range')",
  );
  expect(alertSummary(c)).toContain('"001-A"');
  expect(alertSummary(c)).toContain("Google product catalogue");
});
it("refuses source rows outside exact catalogue filters", async () => {
  const c = config({
      catalog_filters: [{ field: "productBrand", values: ["wanted"] }],
    }),
    p = provider([
      {
        segments: { productBrand: "other" },
        metrics: { costMicros: "120000000" },
      },
    ]);
  const r = await createAlertSourceReader(p.call, c);
  await expect(r.read(window)).rejects.toThrow(
    "outside the requested catalogue filters",
  );
});
it.each([
  {
    source: "tiktok_ads",
    resource: "shopping_performance_view",
    breakdowns: [],
  },
  { source: "meta_ads", resource: "shopping_performance_view", breakdowns: [] },
  { level: "ad", ad_id: "4" },
  { metric: "holdRate" },
  { metric: "spendShare" },
  { catalog_filters: [{ field: "campaign.id", values: ["2"] }] },
  { catalog_filters: [{ field: "productItemId", values: ["x"] }] },
  { catalog_filters: [{ field: "productBrand", values: ["x", "x"] }] },
  { catalog_filters: [{ field: "productBrand", values: ["x\nOR true"] }] },
  { resource: "shopping_performance_view", breakdowns: [] },
])("rejects unsupported or ambiguous catalogue selection %j", (override) =>
  expect(alertConfigSchema.safeParse({ ...base, ...override }).success).toBe(
    false,
  ),
);
it("preserves existing non-catalogue alert routing and exact config JSON", () => {
  const input = { ...base, breakdowns: ["device"] };
  const parsed = alertConfigSchema.parse(input);
  expect(googleAlertResource(parsed)).toBe("customer");
  expect(parsed.resource).toBeUndefined();
  expect(parsed.catalog_filters).toBeUndefined();
  expect(JSON.parse(JSON.stringify(parsed))).toEqual(input);
});
