import { dataSourceEnabled } from "@get-mcp-ads/data/source-availability";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { alertMetrics, alertBreakdowns } from "@get-mcp-ads/data/alerts";
import { reportSchema, SOURCES } from "@get-mcp-ads/data";
import {
  NATIVE_REPORT_FIELDS,
  NATIVE_ALERT_FIELDS,
  REPORT_CATALOG,
  validateReportFields,
} from "@get-mcp-ads/data/catalog";
import { extractSourceReport, type ReportCall } from "../src/data-reports";
import { catalogFormula, type ReportState } from "../src/data-report-sources";
import { collect, validateNativeArguments } from "../src/registry";
import { BING_METRICS, BING_DIMENSIONS } from "../src/sources/bing_ads/catalog";
import {
  REDDIT_METRICS,
  REDDIT_DIMENSIONS,
} from "../src/sources/reddit_ads/catalog";
import {
  SNAP_METRICS,
  SNAP_DIMENSIONS,
} from "../src/sources/snapchat_ads/catalog";
import { LINKEDIN_METRIC_CATALOG } from "../src/sources/linkedin_ads/platforms/linkedin/catalog/metrics";
import { LINKEDIN_DIMENSION_CATALOG, LINKEDIN_ENTITY_ATTRIBUTES } from "../src/sources/linkedin_ads/platforms/linkedin/catalog/dimensions";
import { PINTEREST_METRIC_CATALOG } from "../src/sources/pinterest_ads/platforms/pinterest/catalog/metrics";
import { PINTEREST_DIMENSION_CATALOG } from "../src/sources/pinterest_ads/platforms/pinterest/catalog/dimensions";
import { APPLE_REPORT_CATALOG } from "../src/sources/apple_ads/catalog";
import { AMAZON_REPORT_CATALOG } from "../src/sources/amazon_ads/catalog";
import { X_REPORT_CATALOG } from "../src/sources/x_ads/catalog";
const day = "2026-09-01";
const accountFor = (source: string) =>
  source === "openai_ads" ? "adacct_test123" : source === "appsflyer" ? "com.synthetic.app" : source === "amazon_ads"
    ? "EU:1234567890"
    : source === "snapchat_ads"
      ? "12345678-1234-4234-8234-123456789012"
      : "1234567890";
const query = (source: string, extra: Record<string, unknown> = {}) =>
  reportSchema.parse({
    source,
    account_ids: [accountFor(source)],
    date_range: { start: day, end: day },
    level: "campaign",
    ...REPORT_CATALOG[source as keyof typeof REPORT_CATALOG]!.defaults,
    ...extra,
  });
const saved = (state: Record<string, unknown> = {}): ReportState => ({
  state,
  async save(next) {
    this.state = next;
  },
});
function checked(source: string, call: ReportCall): ReportCall {
  return async (name, args) => {
    const tool = collect(source as any, {
      environment: "sandbox",
      identityProvider: "Google",
      accessToken: "placeholder",
      allowedAccounts: {},
    }).find((t) => t.name === name);
    expect(tool, name).toBeDefined();
    const parsed = z.object(tool!.shape).safeParse(args);
    expect(
      parsed.success,
      `${name}: ${JSON.stringify(parsed.success ? {} : parsed.error.issues)}`,
    ).toBe(true);
    return call(name, args);
  };
}
const run = (
  source: string,
  call: ReportCall,
  extra: Record<string, unknown> = {},
  state?: ReportState,
) =>
  extractSourceReport(
    checked(source, call),
    query(source, extra),
    accountFor(source),
    day,
    { currency: "EUR", timezone: "Europe/Paris" },
    state,
  );
describe("Export source catalogs", () => {
  it("preserves native export objects alongside numeric alert calculations", () => {
    expect(NATIVE_REPORT_FIELDS.apple_ads.metrics.localSpend.format).toBe(
      "json",
    );
    expect(NATIVE_ALERT_FIELDS.apple_ads.metrics.localSpend.format).toBe(
      "currency",
    );
    expect(alertMetrics("apple_ads")).toContain("cpa");
    expect(REPORT_CATALOG.x_ads!.metrics).toContain("conversion_purchases");
    expect(alertMetrics("x_ads")).toContain("conversion_purchases.metric");
    expect(alertMetrics("x_ads")).not.toContain("conversion_purchases");
    expect(alertBreakdowns("x_ads")).toEqual(["placement"]);
    expect(REPORT_CATALOG.pinterest_ads!.metrics).toContain("earnedMediaValue");
    expect(alertMetrics("pinterest_ads")).not.toContain("earnedMediaValue");
  });
  it("exposes every source and validates every default", () => {
    expect(Object.keys(REPORT_CATALOG).sort()).toEqual([...SOURCES].sort());
    expect(SOURCES).toHaveLength(17);
    const published = SOURCES.filter(s => dataSourceEnabled(s, {}));
    expect(published).toHaveLength(16);
    expect(published).not.toContain("openai_ads");
    expect(published).toContain("appsflyer");
    for (const source of SOURCES) {
      const c = REPORT_CATALOG[source]!;
      expect(() =>
        validateReportFields(
          query(source, {
            level: c.levels.includes("campaign") ? "campaign" : "account",
          }),
        ),
      ).not.toThrow();
    }
  });
  const catalogs = {
    bing_ads: { metrics: BING_METRICS, dimensions: BING_DIMENSIONS },
    reddit_ads: { metrics: REDDIT_METRICS, dimensions: REDDIT_DIMENSIONS },
    snapchat_ads: { metrics: SNAP_METRICS, dimensions: SNAP_DIMENSIONS },
    linkedin_ads: {
      metrics: LINKEDIN_METRIC_CATALOG,
      dimensions: [...LINKEDIN_DIMENSION_CATALOG, ...LINKEDIN_ENTITY_ATTRIBUTES],
    },
    pinterest_ads: {
      metrics: PINTEREST_METRIC_CATALOG,
      dimensions: PINTEREST_DIMENSION_CATALOG,
    },
    apple_ads: APPLE_REPORT_CATALOG,
    amazon_ads: AMAZON_REPORT_CATALOG,
    x_ads: X_REPORT_CATALOG,
  };
  for (const [source, catalog] of Object.entries(catalogs))
    it(`${source} includes every connector field`, () => {
      for (const kind of ["metrics", "dimensions"] as const) {
        const keys = catalog[kind].map((f) => f.key).sort();
        expect(Object.keys(NATIVE_REPORT_FIELDS[source][kind]).sort()).toEqual(
          keys,
        );
        for (const key of keys)
          expect(
            REPORT_CATALOG[source as keyof typeof REPORT_CATALOG]![kind],
          ).toContain(key);
      }
    });
});
describe("Native source reports through the export pipeline", () => {
  it("Microsoft persists its receipt, polls without resubmitting, and requests period totals", async () => {
    const state = saved();
    let ready = false;
    const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "bing_get_insights") {
        expect(args.aggregation).toBe("Summary");
        return { receipt: "signed", status: "Submitted" };
      }
      return ready
        ? {
            status: "Success",
            rows: [{ "Campaign ID": "9", Spend: "1,234.50", Clicks: "25" }],
          }
        : { status: "Pending" };
    });
    const extra = {
      dimensions: ["CampaignId"],
      metrics: ["Spend", "Clicks"],
      date_range: { start: day, end: "2026-09-07" },
    };
    await expect(run("bing_ads", call, extra, state)).rejects.toMatchObject({
      code: "SOURCE_REPORT_PENDING",
    });
    expect(state.state.bing).toEqual({ token: "signed" });
    await expect(run("bing_ads", call, extra, state)).rejects.toMatchObject({
      code: "SOURCE_REPORT_PENDING",
    });
    ready = true;
    const r = await run("bing_ads", call, extra, state);
    expect(r.rows[0]).toMatchObject({
      CampaignId: "9",
      Spend: 1234.5,
      Clicks: 25,
    });
    expect(
      call.mock.calls.filter(([n]) => n === "bing_get_insights"),
    ).toHaveLength(1);
  });
  it("does not repeat an ambiguous report submission", async () => {
    const call = vi.fn();
    await expect(
      run("bing_ads", call, {}, saved({ bing: { creating: true } })),
    ).rejects.toMatchObject({ code: "SOURCE_REPORT_UNCERTAIN" });
    expect(call).not.toHaveBeenCalled();
  });
  it("Amazon resumes a native report and follows every row offset with explicit attribution", async () => {
    const state = saved(),
      call = vi.fn(async (name: string, args: Record<string, unknown>) => {
        if (name === "amazon_ads_create_report") {
          expect(args).toMatchObject({
            reportType: "spAdvertisedProduct",
            attributionDays: "7",
            timeUnit: "SUMMARY",
          });
          return { jobToken: "opaque" };
        }
        return {
          status: "COMPLETED",
          reportType: "spAdvertisedProduct",
          attributionDays: "7",
          timeUnit: "SUMMARY",
          startDate: day,
          endDate: day,
          currency: "EUR",
          timezone: "Europe/Paris",
          rows: [
            { adId: args.offset ? "2" : "1", sales7d: args.offset ? 40 : 20 },
          ],
          totalRows: 2,
          nextOffset: args.offset ? null : 1,
        };
      });
    const extra = {
      level: "ad",
      dimensions: ["adId"],
      metrics: ["sales7d"],
      attribution_days: "7",
    };
    await expect(run("amazon_ads", call, extra, state)).rejects.toMatchObject({
      code: "SOURCE_REPORT_PENDING",
    });
    expect(
      (await run("amazon_ads", call, extra, state)).rows.map((r) => r.sales7d),
    ).toEqual([20, 40]);
    expect(
      call.mock.calls.filter(([n]) => n === "amazon_ads_create_report"),
    ).toHaveLength(1);
  });
  it("Amazon refuses incompatible attribution columns before submission", async () => {
    const call = vi.fn();
    await expect(
      run(
        "amazon_ads",
        call,
        { metrics: ["sales7d"], attribution_days: "14" },
        saved(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_FIELDS" });
    expect(call).not.toHaveBeenCalled();
  });
  it("Reddit paginates, reads lower-case native rows and retains native versus normalized spend", async () => {
    const r = await run(
      "reddit_ads",
      async (n, a) => {
        if (n === "reddit_get_ads") return { data: [{ id: "1", effective_status: "ACTIVE" }, { id: "2", effective_status: "PAUSED" }], next_cursor: null };
        expect(a.limit).toBe(100);
        expect(a.breakdowns).toContain("AD_ID");
        expect(a.fields).toEqual(["SPEND", "IMPRESSIONS"]);
        expect(a.startsAt).toBe("2026-09-01T00:00:00Z");
        expect(a.endsAt).toBe("2026-09-02T00:00:00Z");
        return {
          rows: [{ ad_id: a.cursor ? "2" : "1", date: "2026-09-01T00:00:00Z", spend: 12_500_000, impressions: 40 }],
          next_cursor: a.cursor ? null : "next",
          truncated: !a.cursor,
        };
      },
      { level: "ad", dimensions: ["AD_ID", "AD_EFFECTIVE_STATUS"], metrics: ["SPEND", "spend", "IMPRESSIONS"] },
    );
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({
      AD_ID: "1",
      AD_EFFECTIVE_STATUS: "ACTIVE",
      SPEND: 12500000,
      spend: 12.5,
      IMPRESSIONS: 40,
      timezone: "UTC",
    });
    expect(r.rows[1]).toMatchObject({ AD_ID: "2", AD_EFFECTIVE_STATUS: "PAUSED" });
  });
  it("Reddit offers AD_EFFECTIVE_STATUS at ad level only, as an ad list setting", () => {
    expect(() => validateReportFields(query("reddit_ads", { level: "ad", dimensions: ["AD_ID", "AD_EFFECTIVE_STATUS"] }))).not.toThrow();
    expect(REDDIT_METRICS.map((m) => m.key)).not.toContain("AD_EFFECTIVE_STATUS");
    expect(REDDIT_DIMENSIONS.filter((d) => d.key === "AD_EFFECTIVE_STATUS")).toEqual([expect.objectContaining({ requiredLevel: "entity", level: ["ad"] })]);
  });
  it("Reddit accepts lower-case field names and returns them as requested", async () => {
    const extra = { dimensions: ["campaign_id"], metrics: ["impressions", "clicks"] };
    expect(() => validateReportFields(query("reddit_ads", extra))).not.toThrow();
    const r = await run(
      "reddit_ads",
      async (_n, a) => {
        expect(a.fields).toEqual(["IMPRESSIONS", "CLICKS"]);
        expect(a.breakdowns).toEqual(["CAMPAIGN_ID", "DATE"]);
        return { rows: [{ campaign_id: "c1", date: "2026-09-01", impressions: 10, clicks: 2 }], next_cursor: null };
      },
      extra,
    );
    expect(r.rows[0]).toMatchObject({ campaign_id: "c1", impressions: 10, clicks: 2 });
    expect(r.columns.map((c) => c.name)).toEqual(expect.arrayContaining(["campaign_id", "impressions", "clicks"]));
  });
  it("Reddit reads each day from its DATE breakdown and keeps only the requested day", async () => {
    const native = [
      { ad_id: "a", date: "2026-08-31T00:00:00Z", impressions: 1, clicks: 0 },
      { ad_id: "a", date: "2026-09-01T00:00:00Z", impressions: 4, clicks: 0 },
      { ad_id: "a", date: "2026-09-02T00:00:00Z", impressions: 3711, clicks: 10 },
    ];
    const r = await run(
      "reddit_ads",
      async (_n, a) => {
        expect(a.breakdowns).toEqual(["AD_ID", "DATE"]);
        return { rows: native, next_cursor: null };
      },
      { level: "ad", dimensions: ["date", "AD_ID"], metrics: ["IMPRESSIONS", "CLICKS"] },
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ date: day, AD_ID: "a", IMPRESSIONS: 4, CLICKS: 0 });
  });
  it("Reddit reads a range without date in one call that ends on its last day", async () => {
    const r = await run(
      "reddit_ads",
      async (_n, a) => {
        expect(a.breakdowns).toEqual(["CAMPAIGN_ID"]);
        expect([a.startsAt, a.endsAt]).toEqual(["2026-09-01T00:00:00Z", "2026-09-02T00:00:00Z"]);
        return { rows: [{ campaign_id: "c", impressions: 15534, ctr: 0.0121 }], next_cursor: null };
      },
      { date_range: { start: day, end: "2026-09-02" }, dimensions: ["CAMPAIGN_ID"], metrics: ["IMPRESSIONS", "CTR"] },
    );
    expect(r.rows).toEqual([expect.objectContaining({ CAMPAIGN_ID: "c", IMPRESSIONS: 15534, CTR: 0.0121 })]);
  });
  it("Reddit fails when the day breakdown is missing from its rows", async () => {
    await expect(
      run("reddit_ads", async () => ({ rows: [{ campaign_id: "c1", impressions: 10 }], next_cursor: null }), { dimensions: ["date", "CAMPAIGN_ID"], metrics: ["IMPRESSIONS"] }),
    ).rejects.toMatchObject({ code: "SOURCE_REPORT_FAILED" });
  });
  it("Reddit fails instead of publishing nulls when every row lacks a requested field", async () => {
    await expect(
      run(
        "reddit_ads",
        async () => ({ rows: [{ campaign_id: "c1", date: day, impressions: 10 }], next_cursor: null }),
        { dimensions: ["CAMPAIGN_ID"], metrics: ["IMPRESSIONS", "CLICKS"] },
      ),
    ).rejects.toMatchObject({ code: "SOURCE_REPORT_FAILED", status: 422 });
    const r = await run(
      "reddit_ads",
      async () => ({ rows: [{ campaign_id: "c1", date: day, impressions: 10, clicks: null }, { campaign_id: "c2", date: day, impressions: 3 }], next_cursor: null }),
      { dimensions: ["CAMPAIGN_ID"], metrics: ["IMPRESSIONS", "CLICKS"] },
    );
    expect(r.rows.map((x) => x.CLICKS)).toEqual([null, null]);
    expect(r.metadata.complete).toBe(true);
  });
  it("Reddit joins names, statuses and budgets from one list per level", async () => {
    const call = vi.fn(async (n: string, a: Record<string, unknown>) => {
      if (n === "reddit_get_insights") {
        expect(a.breakdowns).toEqual(["AD_ID", "DATE"]);
        expect(a.fields).toEqual(["SPEND"]);
        return { rows: [{ ad_id: "ad1", date: day, spend: 1_000_000 }, { ad_id: "ad2", date: day, spend: 2_000_000 }], next_cursor: null };
      }
      if (n === "reddit_get_ads")
        return a.cursor
          ? { data: [{ id: "ad2", name: "Ad two", ad_group_id: "g1", campaign_id: "c1", configured_status: "PAUSED" }], next_cursor: null }
          : { data: [{ id: "ad1", name: "Ad one", ad_group_id: "g1", campaign_id: "c1", configured_status: "ACTIVE" }], next_cursor: "p2" };
      if (n === "reddit_get_ad_groups")
        return { data: [{ id: "g1", name: "Group", campaign_id: "c1", configured_status: "ACTIVE", effective_status: "ACTIVE", goal_type: "DAILY_SPEND", goal_value: 12_000_000, start_time: "2026-09-01T00:00:00Z", end_time: null }], next_cursor: null };
      if (n === "reddit_get_campaigns")
        return { data: [{ id: "c1", name: "Campaign", configured_status: "ACTIVE", effective_status: "ACTIVE", objective: "CLICKS" }], next_cursor: null };
      throw new Error(n);
    });
    const dimensions = ["AD_ID", "AD_NAME", "AD_CONFIGURED_STATUS", "AD_GROUP_NAME", "AD_GROUP_GOAL_VALUE", "AD_GROUP_START_TIME", "AD_GROUP_END_TIME", "CAMPAIGN_NAME", "campaign_effective_status", "CAMPAIGN_SPEND_CAP"];
    const r = await run("reddit_ads", call, { level: "ad", dimensions, metrics: ["SPEND"] });
    expect(r.rows[1]).toMatchObject({
      AD_ID: "ad2", AD_NAME: "Ad two", AD_CONFIGURED_STATUS: "PAUSED", AD_GROUP_NAME: "Group", AD_GROUP_GOAL_VALUE: "12000000",
      AD_GROUP_START_TIME: "2026-09-01T00:00:00Z", AD_GROUP_END_TIME: null, CAMPAIGN_NAME: "Campaign", campaign_effective_status: "ACTIVE", CAMPAIGN_SPEND_CAP: null,
    });
    expect(call.mock.calls.map(([n]) => n)).toEqual(["reddit_get_insights", "reddit_get_ads", "reddit_get_ads", "reddit_get_ad_groups", "reddit_get_campaigns"]);
    await expect(run("reddit_ads", call, { level: "campaign", dimensions: ["CAMPAIGN_ID", "AD_GROUP_NAME"], metrics: ["SPEND"] })).rejects.toMatchObject({ code: "INVALID_FIELDS" });
  });
  it("LinkedIn joins native metric batches without adding totals", async () => {
    const metrics = LINKEDIN_METRIC_CATALOG.filter(
      (m) =>
        m.type === "api" &&
        m.category !== "revenue" &&
        !m.incompatibleWith?.length,
    )
      .slice(0, 24)
      .map((m) => m.key);
    const call = vi.fn(async (_n: string, a: Record<string, unknown>) => ({
      rows: [
        {
          pivotValues: ["urn:li:sponsoredCampaign:9"],
          dateRange: { start: { year: 2026, month: 9, day: 1 } },
          ...Object.fromEntries(
            (a.metrics as string[]).map((m) => [
              NATIVE_REPORT_FIELDS.linkedin_ads.metrics[m].apiField,
              "12",
            ]),
          ),
        },
      ],
    }));
    const r = await run("linkedin_ads", call, {
      dimensions: ["campaign"],
      metrics,
    });
    expect(call).toHaveBeenCalledTimes(2);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0][metrics[23]]).toBe(12);
  });
  it("LinkedIn routes CRM metrics to the revenue endpoint", async () => {
    const r = await run(
      "linkedin_ads",
      async (n, a) => {
        expect(n).toBe("linkedin_get_revenue_attribution");
        expect(a.pivots).toEqual(["CAMPAIGN"]);
        return {
          rows: [
            {
              pivotValues: ["urn:li:sponsoredCampaign:9"],
              revenueAttributionMetrics: {
                revenueWonInUsd: "1800",
                returnOnAdSpend: "2.4",
              },
            },
          ],
        };
      },
      {
        dimensions: ["campaign"],
        metrics: ["revenueWonInUsd", "returnOnAdSpend"],
        date_range: { start: day, end: "2026-09-30" },
      },
    );
    expect(r.rows[0]).toMatchObject({
      revenueWonInUsd: 1800,
      returnOnAdSpend: 2.4,
    });
  });
  it("Pinterest maps native targeting and calculated metrics after resuming a report", async () => {
    const state = saved(),
      extra = {
        dimensions: ["campaignId", "country"],
        metrics: ["spend", "costPerPinClick"],
      };
    const call = vi.fn(async (_n: string, a: Record<string, unknown>) => {
      expect(a.targetingTypes).toEqual(["COUNTRY"]);
      expect(a.reportingTimezone).toBe("AD_ACCOUNT_TIME_ZONE");
      return a.reportToken
        ? {
            rows: [
              {
                targeting_type: "COUNTRY",
                targeting_value: "FR",
                metrics: {
                  CAMPAIGN_ID: "9",
                  SPEND_IN_DOLLAR: 12,
                  SPEND_IN_MICRO_DOLLAR: 12_000_000,
                  CLICKTHROUGH_1: 4,
                },
              },
            ],
          }
        : { reportToken: "signed" };
    });
    await expect(
      run("pinterest_ads", call, extra, state),
    ).rejects.toMatchObject({ code: "SOURCE_REPORT_PENDING" });
    expect(
      (await run("pinterest_ads", call, extra, state)).rows[0],
    ).toMatchObject({
      campaignId: "9",
      country: "FR",
      spend: 12,
      costPerPinClick: 3,
    });
  });
  it("Apple discovers campaigns and preserves money objects with a stable empty schema", async () => {
    const call = async (n: string) =>
      n === "apple_ads_get_campaigns"
        ? { result: [{ id: 9 }], pagination: { totalResults: 1 } }
        : {
            result: {
              rows: [
                {
                  metadata: { campaignId: 9, adId: 12 },
                  totalMetrics: {
                    localSpend: { amount: "12.5", currency: "EUR" },
                    tapInstalls: 3,
                  },
                },
              ],
            },
          };
    const extra = {
      level: "ad",
      dimensions: ["adId"],
      metrics: ["localSpend", "tapInstalls"],
    };
    const r = await run("apple_ads", call, extra);
    expect(JSON.parse(String(r.rows[0].localSpend))).toEqual({
      amount: "12.5",
      currency: "EUR",
    });
    expect(r.rows[0].tapInstalls).toBe(3);
    expect(
      (await run("apple_ads", async () => ({ result: [] }), extra)).columns,
    ).toEqual(r.columns);
  });
  it("Snapchat flattens native audience leaves and preserves local midnight", async () => {
    const r = await run(
      "snapchat_ads",
      async (n, a) => {
        expect(n).toBe("snapchat_get_insights");
        expect(a.startTime).toBe("2026-08-31T22:00:00.000Z");
        return {
          data: {
            total_stats: [
              {
                total_stat: {
                  breakdown_stats: {
                    ad: [
                      {
                        id: "9",
                        dimension_stats: [
                          {
                            age_bucket: "25-34",
                            spend: 12_000_000,
                            impressions: 100,
                          },
                        ],
                      },
                    ],
                  },
                },
              },
            ],
          },
        };
      },
      {
        level: "ad",
        dimensions: ["ad", "age"],
        metrics: ["spend", "impressions"],
      },
    );
    expect(r.rows[0]).toMatchObject({
      ad: "9",
      age: "25-34",
      spend: 12000000,
      impressions: 100,
    });
  });
  it("X discovers promoted posts and separately requests conversion groups without summing objects", async () => {
    const call = vi.fn(async (n: string, a: Record<string, unknown>) => {
      if (n === "x_ads_list_promoted_posts")
        return { data: [{ id: "xyz", name: "Post" }] };
      expect(a.entity).toBe("PROMOTED_TWEET");
      expect(a.end_time).toBe("2026-09-02T00:00:00Z");
      return {
        data: [
          {
            id: "xyz",
            id_data: [
              {
                segment: null,
                metrics:
                  a.metric_groups === "BILLING"
                    ? { billed_charge_local_micro: [12000000] }
                    : {
                        mobile_conversion_installs: {
                          post_view: [1],
                          post_engagement: [2],
                        },
                      },
              },
            ],
          },
        ],
      };
    });
    const r = await run("x_ads", call, {
      level: "ad",
      dimensions: ["entity_id"],
      metrics: ["billed_charge_local_micro", "mobile_conversion_installs"],
    });
    expect(call).toHaveBeenCalledTimes(3);
    expect(r.rows[0].billed_charge_local_micro).toBe(12000000);
    expect(JSON.parse(String(r.rows[0].mobile_conversion_installs))).toEqual({
      post_view: [1],
      post_engagement: [2],
    });
  });
  it("rejects truncated provider reports", async () => {
    await expect(
      run(
        "bing_ads",
        async () => ({ status: "Success", rows: [], truncated: true }),
        {},
        saved({ bing: { token: "receipt" } }),
      ),
    ).rejects.toMatchObject({ code: "INCOMPLETE_EXTRACTION" });
  });
  it("calculates trusted arithmetic without inventing missing values", () => {
    expect(catalogFormula("(A / B) * 100", { A: 4, B: 20 })).toBe(20);
    expect(catalogFormula("A / B", { A: 4, B: 0 })).toBeNull();
    expect(catalogFormula("A + B", { A: 4 })).toBeNull();
    expect(catalogFormula("process.exit()", {})).toBeNull();
  });
});
