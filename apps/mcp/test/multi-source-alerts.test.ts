import { describe, expect, it } from "vitest";
import {
  alertConfigSchema,
  alertMetrics,
  alertBreakdowns,
  evaluateAlert,
} from "@get-mcp-ads/data/alerts";
import { NATIVE_REPORT_FIELDS as fields } from "@get-mcp-ads/data/catalog";
import {
  createAlertSourceReader,
  googleAlertPlan,
  sourceAlertValue,
} from "../src/alert-sources";
import { evaluateMetaScope } from "../src/alert-internal";
const window = { since: "2026-09-01", until: "2026-09-07" };
const base = {
  name: "Fixture",
  account_id: "1",
  level: "campaign",
  campaign_id: "2",
  period: "last_7_complete_days",
  comparison: "above",
  threshold: 10,
  min_spend: 0,
};
const config = (source: string, metric: string, level = "campaign") =>
  alertConfigSchema.parse({
    ...base,
    source,
    metric,
    level,
    campaign_id: level === "campaign" ? "2" : undefined,
    ad_group_id: level === "ad_group" ? "3" : undefined,
    ad_id: level === "ad" ? "4" : undefined,
  });
const gValues: Record<string, string> = {
  "metrics.cost_micros": "120000000",
  "metrics.conversions": "6",
  "metrics.conversions_value": "600",
  "metrics.all_conversions": "10",
  "metrics.all_conversions_value": "800",
  "metrics.average_cpc": "2000000",
  "metrics.average_cpm": "3000000",
  "metrics.video_quartile_p25_rate": "0.8",
  "metrics.video_quartile_p50_rate": "0.4",
  "metrics.video_quartile_p100_rate": "0.2",
  "metrics.search_budget_lost_impression_share": "0.1",
  "metrics.search_rank_lost_impression_share": "0.2",
};
function googleFixture(query: string) {
  const row: any = {};
  for (const path of query
    .match(/^SELECT\s+(.*?)\s+FROM/s)![1]
    .split(",")
    .map((s) => s.trim())) {
    const parts = path
      .split(".")
      .map((s) => s.replace(/_([a-z])/g, (_, x) => x.toUpperCase()));
    let target = row;
    for (const part of parts.slice(0, -1)) target = target[part] ??= {};
    target[parts.at(-1)!] = path.endsWith(".id")
      ? (
          {
            customer: "1",
            campaign: "2",
            ad_group: "3",
            ad_group_ad: "4",
          } as any
        )[path.split(".")[0]]
      : path.startsWith("metrics.")
        ? (gValues[path] ?? "100")
        : path.endsWith(".device")
          ? "MOBILE"
          : "Fixture";
  }
  return row;
}
const tValues: Record<string, string> = {
  spend: "120",
  purchase: "6",
  total_purchase_value: "600",
  complete_payment: "2",
  total_complete_payment_rate: "100",
  total_onsite_shopping_value: "60",
  onsite_shopping: "3",
  impressions: "1000",
  video_views_p25: "200",
  video_views_p50: "100",
  video_views_p100: "40",
};
function native(options: { pages?: number; status?: string } = {}) {
  const calls: { name: string; args: any }[] = [];
  return {
    calls,
    call: async (name: string, args: any): Promise<any> => {
      calls.push({ name, args });
      if (name === "google_ads_get_account_details")
        return { currencyCode: "EUR", timeZone: "Europe/Paris" };
      if (name === "google_ads_run_gaql")
        return { data: [googleFixture(args.query)] };
      if (name === "tiktok_get_advertiser_info")
        return {
          data: {
            list: [
              { advertiser_id: "1", currency: "EUR", timezone: "Europe/Paris" },
            ],
          },
        };
      if (name === "tiktok_get_report_raw")
        return {
          data: {
            code: 0,
            data: {
              list: [
                {
                  dimensions: Object.fromEntries(
                    args.dimensions.map((d: string) => [
                      d,
                      (
                        {
                          advertiser_id: "1",
                          campaign_id: "2",
                          adgroup_id: "3",
                          ad_id: "4",
                          age: "AGE_25_34",
                        } as any
                      )[d] ?? "FR",
                    ]),
                  ),
                  metrics: Object.fromEntries(
                    args.metrics.map((m: string) => [m, tValues[m] ?? "10"]),
                  ),
                },
              ],
              page_info: {
                total_page: options.pages ?? 1,
                total_number: options.pages ? 2000 : 1,
              },
            },
          },
        };
      if (name === "tiktok_get_entities_raw")
        return {
          data: {
            code: 0,
            data: {
              list: args.filtering[args.entityType + "_ids"].map(
                (id: string) => ({
                  [args.entityType + "_id"]: id,
                  [args.entityType + "_name"]: "Fixture",
                  campaign_id: "2",
                  adgroup_id: "3",
                  operation_status: options.status ?? "ENABLE",
                }),
              ),
              page_info: { total_page: 1, total_number: 1 },
            },
          },
        };
      throw new Error("Unexpected " + name);
    },
  };
}
for (const source of ["google_ads", "tiktok_ads"] as const) {
  const metrics = Object.entries(fields[source].metrics).filter(
    ([, f]) => f.type === "calculated",
  );
  describe.each(["account", "campaign", "ad_group", "ad"])(
    `${source} pipeline at %s`,
    (level) => {
      for (const [metric, f] of metrics) {
        const resource = (
          {
            account: "customer",
            campaign: "campaign",
            ad_group: "ad_group",
            ad: "ad_group_ad",
          } as any
        )[level];
        if (f.compatibleResources && !f.compatibleResources.includes(resource))
          continue;
        it(metric, async () => {
          const c = config(source, metric, level),
            n = native(),
            reader = await createAlertSourceReader(n.call, c),
            body = await reader.read(window);
          expect(Number.isFinite(body.data[0]._alert_value), metric).toBe(true);
          expect(body.data[0].spend).toBe(120);
          expect(
            evaluateMetaScope(
              c,
              body,
              undefined,
              { current: window },
              reader.metadata,
              "2026-09-08T00:00:00Z",
            ).value,
          ).toBe(body.data[0]._alert_value);
        });
      }
    },
  );
}
it.each([
  ["roas", 5],
  ["costDollars", 120],
  ["costPerConversionDollars", 20],
  ["averageCpcDollars", 2],
  ["averageCpmDollars", 3],
  ["impressionShareLostTotal", 30],
  ["holdRate", 50],
  ["completionRate", 25],
] as const)("Google arithmetic %s", async (key, value) => {
  const r = await createAlertSourceReader(
    native().call,
    config("google_ads", key),
  );
  expect((await r.read(window)).data[0]._alert_value).toBeCloseTo(value);
});
it.each([
  ["aov", 100],
  ["aovWebsite", 50],
  ["aovShop", 20],
  ["holdRate", 50],
  ["completionRate", 20],
] as const)("TikTok arithmetic %s", async (key, value) => {
  const r = await createAlertSourceReader(
    native().call,
    config("tiktok_ads", key),
  );
  expect((await r.read(window)).data[0]._alert_value).toBeCloseTo(value);
});
it("preserves missing inputs and zero denominators", () => {
  expect(
    sourceAlertValue("tiktok_ads", "aovWebsite", { complete_payment: 2 }),
  ).toBeNull();
  expect(
    sourceAlertValue("tiktok_ads", "aovWebsite", {
      complete_payment: 0,
      total_complete_payment_rate: 100,
    }),
  ).toBeNull();
  expect(
    sourceAlertValue("tiktok_ads", "aovWebsite", {
      complete_payment: 2,
      total_complete_payment_rate: 0,
    }),
  ).toBe(0);
  expect(
    sourceAlertValue("google_ads", "roas", { "metrics.cost_micros": 100 }),
  ).toBeNull();
});
it("rejects partial TikTok reports", async () => {
  const n = native({ pages: 2 }),
    r = await createAlertSourceReader(n.call, config("tiktok_ads", "spend"));
  await expect(r.read(window)).rejects.toThrow("1,000");
  expect(n.calls.some((x) => x.name === "tiktok_get_entities_raw")).toBe(false);
});
it("checks active TikTok ads and their parents", async () => {
  const c = alertConfigSchema.parse({
    ...base,
    source: "tiktok_ads",
    metric: "spend",
    level: "ad",
    campaign_id: undefined,
    scope: "all_active",
  });
  const n = native({ status: "DISABLE" }),
    r = await createAlertSourceReader(n.call, c);
  expect((await r.read(window)).data).toEqual([]);
  expect(
    n.calls
      .filter((x) => x.name === "tiktok_get_entities_raw")
      .map((x) => x.args.entityType),
  ).toEqual(["ad", "adgroup", "campaign"]);
});
it("filters Google entities and active ancestors in GAQL", () => {
  const c = alertConfigSchema.parse({
      ...base,
      source: "google_ads",
      metric: "spend",
      level: "ad",
      scope: "all_active",
      ad_group_id: "3",
    }),
    q = googleAlertPlan(c, window).queries[0].gaql;
  for (const f of [
    "campaign.id",
    "ad_group.id",
    "campaign.status",
    "ad_group.status",
    "ad_group_ad.status",
  ])
    expect(q).toContain(f);
  expect(q).toContain("ENABLED");
  expect(q).toContain("LIMIT 1001");
});
it("validates source-specific selections and preserves Meta defaults", () => {
  expect(alertMetrics("google_ads")).toContain("roas");
  expect(alertBreakdowns("tiktok_ads")).toContain("age");
  for (const o of [
    { adset_id: "3" },
    { purchase_event: "omni_purchase" },
    { account_id: "act_1" },
  ])
    expect(
      alertConfigSchema.safeParse({
        ...base,
        source: "google_ads",
        metric: "spend",
        ...o,
      }).success,
    ).toBe(false);
  expect(
    alertConfigSchema.safeParse({
      ...base,
      source: "tiktok_ads",
      metric: "spend",
      breakdowns: ["age", "gender"],
    }).success,
  ).toBe(false);
  expect(
    alertConfigSchema.parse({ ...base, metric: "roas" }).purchase_event,
  ).toBe("omni_purchase");
});

it("refuses a capped Google result instead of evaluating the first 1,000 rows", async () => {
  const n = native();
  const r = await createAlertSourceReader(
    async (name, args) =>
      name === "google_ads_run_gaql"
        ? {
            data: Array.from({ length: 1001 }, () => googleFixture(args.query)),
          }
        : n.call(name, args),
    config("google_ads", "spend"),
  );
  await expect(r.read(window)).rejects.toThrow("1,000");
});
it("matches Google device segments across comparison periods and refuses missing segments", async () => {
  const c = alertConfigSchema.parse({
    ...base,
    source: "google_ads",
    metric: "spend",
    breakdowns: ["device"],
    comparison: "decrease_percent",
    threshold: 20,
  });
  const r = await createAlertSourceReader(native().call, c),
    current = await r.read(window);
  const previous = {
    ...current,
    data: current.data.map((row) => ({
      ...row,
      spend: 240,
      _alert_value: 240,
    })),
  };
  const result = evaluateMetaScope(
    c,
    current,
    previous,
    { current: window, previous: { since: "2026-08-25", until: "2026-08-31" } },
    r.metadata,
    "2026-09-08T00:00:00Z",
  );
  expect(result.state).toBe("breach");
  expect(result.entities?.[0].reference).toBe(240);
  expect(result.entities?.[0].threshold).toBe(192);
  await expect(
    Promise.resolve().then(() =>
      evaluateMetaScope(
        c,
        {
          ...current,
          data: current.data.map((row) => ({ ...row, device: undefined })),
        },
        previous,
        { current: window },
        r.metadata,
        "2026-09-08T00:00:00Z",
      ),
    ),
  ).rejects.toThrow("omitted a requested segment");
});
it("refuses malformed TikTok pagination and skips zero-spend inactive-scope lookups", async () => {
  const c = alertConfigSchema.parse({
    ...base,
    source: "tiktok_ads",
    metric: "spend",
    level: "ad",
    campaign_id: undefined,
    scope: "all_active",
  });
  const n = native();
  const r = await createAlertSourceReader(async (name, args) => {
    const body = await n.call(name, args);
    if (name === "tiktok_get_report_raw") body.data.data.page_info = {};
    return body;
  }, c);
  await expect(r.read(window)).rejects.toThrow("pagination totals");
  const zero = native();
  const z = await createAlertSourceReader(async (name, args) => {
    const body = await zero.call(name, args);
    if (name === "tiktok_get_report_raw")
      body.data.data.list[0].metrics.spend = "0";
    return body;
  }, c);
  expect((await z.read(window)).data).toEqual([]);
  expect(
    zero.calls.filter((x) => x.name === "tiktok_get_entities_raw"),
  ).toHaveLength(0);
});
