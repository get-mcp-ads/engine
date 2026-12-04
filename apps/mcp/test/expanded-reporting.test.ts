import { describe, expect, it } from "vitest";
import {
  REPORT_CATALOG,
  NATIVE_REPORT_FIELDS,
  validateReportFields,
} from "@get-mcp-ads/data/catalog";
import { reportSchema } from "@get-mcp-ads/data";
import { alertConfigSchema, alertWindows } from "@get-mcp-ads/data/alerts";
import { extractSourceReport } from "../src/data-reports";
import { evaluateMetaScope } from "../src/alert-internal";
import { enrichMetaDimensions } from "../src/sources/meta_ads/platforms/meta/report-dimensions";
import { METRIC_CATALOG } from "../src/sources/meta_ads/platforms/meta/metric-catalog";
import { GOOGLE_ADS_METRIC_CATALOG } from "../src/sources/google_ads/platforms/google-ads/metric-catalog";
import { TIKTOK_METRIC_CATALOG } from "../src/sources/tiktok_ads/platforms/tiktok/metric-catalog";
import { GA4_METRIC_CATALOG } from "../src/sources/ga4/platforms/ga4/metric-catalog";

const date = "2026-09-20";
const query = (source: string, extra: Record<string, unknown> = {}) => ({
  source,
  account_ids: ["123"],
  level: "ad",
  date_range: { start: date, end: date },
  dimensions: ["date", "ad_id"],
  metrics: ["spend"],
  ...extra,
});
const complete = (data: Record<string, unknown>[]) => ({
  data,
  reporting_context: { pagination_exhausted: true },
});
describe("Full source reporting catalog", () => {
  it("keeps rankings and structured objective results in Sheets without numeric alert thresholds", async () => {
    const result = await extractSourceReport(async () => complete([{ad_id: "9", quality_ranking: "ABOVE_AVERAGE", results: [{indicator: "actions:purchase", values: [{value: "5"}]}]}]), query("meta_ads", {metrics: ["quality_ranking", "results"]}), "123", date);
    expect(result.rows[0].quality_ranking).toBe("ABOVE_AVERAGE");
    expect(JSON.parse(String(result.rows[0].results))[0].indicator).toBe("actions:purchase");
    expect(result.columns.find(c => c.name === "quality_ranking")?.type).toBe("string");
    for (const metric of ["quality_ranking", "results", "cost_per_result"]) {
      expect(alertConfigSchema.safeParse({name:"Ranking",account_id:"123",level:"ad",ad_id:"9",metric,comparison:"below",threshold:2,period:"last_7_complete_days"}).success).toBe(false);
    }
  });

  it.each([
    ["meta_ads", METRIC_CATALOG],
    ["google_ads", GOOGLE_ADS_METRIC_CATALOG],
    ["tiktok_ads", TIKTOK_METRIC_CATALOG],
    ["ga4", GA4_METRIC_CATALOG],
  ] as const)(
    "%s never drops a non-deprecated source metric",
    (source, fields) => {
      for (const field of fields) {
        if ("isDeprecated" in field && field.isDeprecated) continue;
        expect(REPORT_CATALOG[source]!.metrics).toContain(field.key);
        expect(NATIVE_REPORT_FIELDS[source].metrics[field.key].apiField).toBe(
          field.apiField ?? field.key,
        );
      }
    },
  );
  it("exports ad-level purchases, revenue, ROAS and CPA with explicit purchase attribution", async () => {
    const row = {
      ad_id: "9",
      spend: "100",
      actions: [
        { action_type: "omni_purchase", value: "4" },
        { action_type: "offsite_conversion.fb_pixel_purchase", value: "2" },
      ],
      action_values: [
        { action_type: "omni_purchase", value: "500" },
        { action_type: "offsite_conversion.fb_pixel_purchase", value: "300" },
      ],
    };
    const call = async (_name: string, args: Record<string, unknown>) => {
      expect(args.level).toBe("ad");
      expect(args.metrics).toEqual(
        expect.arrayContaining(["actions", "action_values", "spend"]),
      );
      return complete([row]);
    };
    const raw = query("meta_ads", {
      purchase_event: "omni_purchase",
      metrics: [
        "spend",
        "purchases",
        "purchase_value",
        "cpa",
        "roas",
        "website_purchases",
      ],
    });
    expect(
      (await extractSourceReport(call, raw, "123", date)).rows[0],
    ).toMatchObject({
      purchases: 4,
      purchase_value: 500,
      cpa: 25,
      roas: 5,
      website_purchases: 2,
    });
    expect(
      (
        await extractSourceReport(
          call,
          { ...raw, purchase_event: "offsite_conversion.fb_pixel_purchase" },
          "123",
          date,
        )
      ).rows[0],
    ).toMatchObject({ purchases: 2, purchase_value: 300, cpa: 50, roas: 3 });
    expect(
      (
        await extractSourceReport(
          async () =>
            complete([
              { ad_id: "9", spend: "0", actions: [], action_values: [] },
            ]),
          raw,
          "123",
          date,
        )
      ).rows[0],
    ).toMatchObject({ purchases: 0, purchase_value: 0, cpa: null, roas: null });
  });
  it("extracts action metrics, scalar video metrics and raw arrays without mixing events", async () => {
    const report = await extractSourceReport(
      async () =>
        complete([
          {
            ad_id: "9",
            actions: [{ action_type: "lead", value: "3" }],
            video_p100_watched_actions: [
              { action_type: "video_view", value: "7" },
            ],
          },
        ]),
      query("meta_ads", { metrics: ["actions", "video_p100"] }),
      "123",
      date,
    );
    expect(report.rows[0].actions).toBe('[{"action_type":"lead","value":"3"}]');
    expect(report.rows[0].video_p100).toBe(7);
    expect(report.columns.find((c) => c.name === "actions")?.type).toBe(
      "string",
    );
  });
  it("supports specialized Google resources and their native dimensions", async () => {
    const result = await extractSourceReport(
      async (_name, args) => {
        expect(args.resource).toBe("shopping_performance_view");
        expect(args.dimensions).toContain("productTitle");
        return {
          data: [
            {
              "segments.product_title": "Shoe",
              "metrics.conversions_value": 150,
              "metrics.cost_micros": 10000000,
            },
          ],
        };
      },
      query("google_ads", {
        level: "campaign",
        resource: "shopping_performance_view",
        dimensions: ["date", "productTitle"],
        metrics: ["spend", "conversions_value"],
      }),
      "123",
      date,
    );
    expect(result.rows[0]).toMatchObject({
      productTitle: "Shoe",
      spend: 10,
      conversions_value: 150,
    });
  });
  it("exports native GA4 ecommerce fields", async () => {
    const result = await extractSourceReport(
      async (_name, args) => {
        expect(args.metrics).toContain("itemsPurchased");
        return {
          data: [{ itemName: "Shoe", itemsPurchased: 3 }],
          totalRowCount: 1,
        };
      },
      query("ga4", {
        level: "account",
        dimensions: ["date", "itemName"],
        metrics: ["itemsPurchased"],
      }),
      "123",
      date,
    );
    expect(result.rows[0]).toMatchObject({
      itemName: "Shoe",
      itemsPurchased: 3,
    });
  });
  it("exports TikTok conversion metrics beyond delivery and rejects incomplete audience pages", async () => {
    const raw = query("tiktok_ads", {
      metrics: ["complete_payment", "total_complete_payment_value"],
    });
    const result = await extractSourceReport(
      async () => ({
        data: [
          {
            dimensions: { ad_id: "9" },
            metrics: {
              complete_payment: "4",
              total_complete_payment_value: "500",
            },
          },
        ],
      }),
      raw,
      "123",
      date,
    );
    expect(result.rows[0]).toMatchObject({
      complete_payment: 4,
      total_complete_payment_value: 500,
    });
    await expect(
      extractSourceReport(
        async () => ({ data: [], nextPage: 2 }),
        query("tiktok_ads", { level: "account", dimensions: ["date", "age"] }),
        "123",
        date,
      ),
    ).rejects.toThrow();
  });
  it("requires RTB attribution and preserves it in the extraction", async () => {
    const raw = query("rtb_house", {
      level: "account",
      dimensions: ["date", "creativeType"],
      metrics: ["conversionsCount", "roas"],
    });
    expect(() => validateReportFields(reportSchema.parse(raw))).toThrow(
      /count_convention/,
    );
    const result = await extractSourceReport(
      async (_name, args) => {
        expect(args.countConvention).toBe("ATTRIBUTED");
        return {
          rows: [{ creativeType: "VIDEO", conversionsCount: 2, roas: 4 }],
        };
      },
      { ...raw, count_convention: "ATTRIBUTED" },
      "123",
      date,
    );
    expect(result.rows[0]).toMatchObject({
      creativeType: "VIDEO",
      conversionsCount: 2,
      roas: 4,
    });
  });
  it("batches Meta creative metadata within the selected account", async () => {
    const result = await enrichMetaDimensions(
      [{ ad_id: "1" }, { ad_id: "2" }],
      ["creative_name", "ad_effective_status"],
      "ad",
      "act_123",
      async (path, args) => {
        expect(path).toBe("/act_123/ads");
        expect(args.fields).toContain("creative{name}");
        expect(JSON.parse(String(args.filtering))[0].value).toEqual(["1", "2"]);
        return {
          data: [
            { id: "1", effective_status: "ACTIVE", creative: { name: "Blue" } },
            { id: "2", effective_status: "PAUSED", creative: { name: "Red" } },
          ],
        };
      },
    );
    expect(result).toEqual([
      { ad_id: "1", creative_name: "Blue", ad_effective_status: "ACTIVE" },
      { ad_id: "2", creative_name: "Red", ad_effective_status: "PAUSED" },
    ]);
  });
});

describe("Meta entity monitoring", () => {
  const config = alertConfigSchema.parse({
    name: "All ads",
    account_id: "act_123",
    level: "ad",
    scope: "all_active",
    metric: "roas",
    period: "last_7_complete_days",
    comparison: "below",
    threshold: 3,
    min_spend: 100,
  });
  const windows = alertWindows(
    config,
    "Europe/Paris",
    new Date("2026-09-20T12:00:00Z"),
  );
  const row = (id: string, spend: number, revenue: number) => ({
    campaign_id: "10",
    adset_id: "20",
    ad_id: id,
    ad_name: `Ad ${id}`,
    spend: String(spend),
    actions: [{ action_type: "omni_purchase", value: "2" }],
    action_values: [{ action_type: "omni_purchase", value: String(revenue) }],
  });
  const evaluate = (
    data: Record<string, unknown>[],
    c = config,
    previous?: Record<string, unknown>[],
  ) =>
    evaluateMetaScope(
      c,
      complete(data),
      previous ? complete(previous) : undefined,
      alertWindows(c, "Europe/Paris", new Date("2026-09-20T12:00:00Z")),
      { currency: "EUR", timezone: "Europe/Paris" },
      date,
    );
  it("uses one rule and applies spend/ROAS per ad rather than account totals", () => {
    const result = evaluate([
      row("1", 200, 100),
      row("2", 1000, 5000),
      row("3", 10, 0),
      row("4", 0, 0),
    ]);
    expect(result).toMatchObject({
      state: "breach",
      entity_count: 3,
      breach_count: 1,
      insufficient_count: 1,
    });
    expect(result.entities!.map((e) => [e.id, e.state, e.value])).toEqual([
      ["1", "breach", 0.5],
      ["2", "ok", 5],
      ["3", "insufficient_data", 0],
    ]);
  });
  it("matches each entity to its own previous period, independently of row order", () => {
    const c = {
      ...config,
      comparison: "decrease_percent" as const,
      threshold: 20,
    };
    const result = evaluate([row("1", 100, 100), row("2", 100, 400)], c, [
      row("2", 100, 400),
      row("1", 100, 200),
    ]);
    expect(result.entities!.map((e) => [e.id, e.reference, e.state])).toEqual([
      ["1", 2, "breach"],
      ["2", 4, "ok"],
    ]);
  });
  it("never interprets missing conversions as zero; refuses oversized and duplicate reports", () => {
    expect(evaluate([{ ad_id: "1", spend: "200" }]).entities![0].state).toBe(
      "insufficient_data",
    );
    expect(() => evaluate([row("1", 100, 100), row("1", 100, 100)])).toThrow(
      /Duplicate/,
    );
    expect(() =>
      evaluate(
        Array.from({ length: 1001 }, (_, i) => row(String(i), 100, 100)),
      ),
    ).toThrow(/1,000/);
  });
  it("supports explicit ad set and ad IDs while retaining existing campaign config", () => {
    for (const [level, field] of [
      ["adset", "adset_id"],
      ["ad", "ad_id"],
    ]) {
      const c = alertConfigSchema.parse({
        ...config,
        level,
        scope: "entity",
        [field]: "20",
      });
      const result = evaluate([{ ...row("20", 100, 100), adset_id: "20" }], c);
      expect(result.state).toBe("breach");
      expect(result.current.entity_id).toBe("20");
    }
    expect(
      alertConfigSchema.safeParse({ ...config, scope: "entity" }).success,
    ).toBe(false);
  });
  it("compares three complete days with the previous three days", () => {
    expect(
      alertWindows(
        {
          ...config,
          period: "last_3_complete_days",
          comparison: "decrease_percent",
        },
        "Europe/Paris",
        new Date("2026-09-20T12:00:00Z"),
      ),
    ).toEqual({
      current: { since: "2026-09-17", until: "2026-09-19" },
      previous: { since: "2026-09-14", until: "2026-09-16" },
    });
  });
});
