import { expect, it, vi } from "vitest";
import {
  alertConfigSchema,
  alertMetrics,
  alertWindows,
  alertSummary,
} from "@get-mcp-ads/data/alerts";
import { createAlertSourceReader } from "../src/alert-sources";
import { xAlertValue } from "../src/alert-x";
import { appleAdId, appleAlertValue, appleMetrics } from "../src/alert-apple";
import { evaluateMetaScope } from "../src/alert-internal";
import { xFixture, appleFixture } from "./fixtures/alert-x-store";
import { X_ALERT_METRICS } from "../src/sources/x_ads/alert-catalog";
import { APPLE_ALERT_METRICS } from "../src/sources/apple_ads/alert-catalog";
const w = { since: "2026-09-01", until: "2026-09-07" };
const config = (source: string, extra: Record<string, unknown> = {}) =>
  alertConfigSchema.parse({
    name: "Fixture",
    source,
    account_id: source === "x_ads" ? "abc1" : "1",
    level: "campaign",
    campaign_id: source === "x_ads" ? "cmp2" : "2",
    metric: "spend",
    period: "last_7_complete_days",
    comparison: "above",
    threshold: 100,
    ...extra,
  });
it.each(["account", "campaign", "ad_group", "ad"])(
  "reads and evaluates X %s with native IDs/schema",
  async (level) => {
    const c = config("x_ads", {
      level,
      campaign_id: level === "account" ? undefined : "cmp2",
      ...(level === "ad_group" ? { ad_group_id: "grp3" } : {}),
      ...(level === "ad" ? { ad_id: "ad4" } : {}),
      metric: "cpa",
      threshold: 10,
    });
    const call = xFixture(),
      reader = await createAlertSourceReader(call, c),
      body = await reader.read(w);
    const result = evaluateMetaScope(
      c,
      body,
      undefined,
      { current: w },
      reader.metadata,
      "2026-09-21T12:00:00Z",
    );
    expect(result).toMatchObject({ state: "breach", value: 20 });
    expect(call).toHaveBeenLastCalledWith(
      "x_ads_get_account_stats",
      expect.objectContaining({
        end_time: "2026-09-08T00:00:00Z",
        metric_groups: "BILLING,WEB_CONVERSION",
      }),
    );
  },
);
it("sums X account totals from every campaign active in each window", async () => {
  const c = config("x_ads", {
    level: "account",
    campaign_id: undefined,
    comparison: "increase_percent",
    threshold: 30,
  });
  const call = xFixture((name, body, args) => {
    if (name === "x_ads_get_active_entities")
      return {
        data: [{ entity_id: "cmp2" }, { entity_id: "cmp7" }, { entity_id: "cmp8" }],
      };
    if (name !== "x_ads_get_account_stats") return body;
    const spend: Record<string, number[] | null> = {
      cmp2: [500000000],
      cmp7: [250000000],
      cmp8: null,
    };
    return {
      time_series_length: 1,
      data: args.entity_ids.split(",").map((id: string) => ({
        id,
        id_data: [
          {
            segment: null,
            metrics: { billed_charge_local_micro: spend[id], impressions: [1] },
          },
        ],
      })),
    };
  });
  const reader = await createAlertSourceReader(call, c),
    body = await reader.read({ since: "2026-12-01", until: "2026-12-07" });
  expect(body.data).toHaveLength(1);
  expect(body.data[0]).toMatchObject({ account_id: "abc1", campaign_id: undefined });
  expect(body.data[0].spend).toBe(750);
  expect(call).toHaveBeenCalledWith(
    "x_ads_get_active_entities",
    expect.objectContaining({
      entity: "CAMPAIGN",
      start_time: "2026-12-01T00:00:00Z",
      end_time: "2026-12-08T00:00:00Z",
    }),
  );
  expect(call).toHaveBeenCalledWith(
    "x_ads_get_account_stats",
    expect.objectContaining({ entity: "CAMPAIGN", entity_ids: "cmp2,cmp7,cmp8" }),
  );
  expect(call).not.toHaveBeenCalledWith(
    "x_ads_get_account_stats",
    expect.objectContaining({ entity: "ACCOUNT" }),
  );
});
it("sums X account totals across 7-day chunks and 20-campaign batches", async () => {
  const c = config("x_ads", { level: "account", campaign_id: undefined });
  const ids = Array.from({ length: 25 }, (_, i) => `c${i}`);
  const call = xFixture((name, body, args) => {
    if (name === "x_ads_get_active_entities")
      return {
        data: (args.start_time.startsWith("2026-11-01") ? ids : ids.slice(0, 3)).map(
          (entity_id) => ({ entity_id }),
        ),
      };
    if (name !== "x_ads_get_account_stats") return body;
    return {
      time_series_length: 1,
      data: args.entity_ids.split(",").map((id: string) => ({
        id,
        id_data: [
          { segment: null, metrics: { billed_charge_local_micro: [1000000] } },
        ],
      })),
    };
  });
  const reader = await createAlertSourceReader(call, c),
    body = await reader.read({ since: "2026-11-01", until: "2026-11-10" });
  expect(body.data[0].spend).toBe(28);
  const stats = call.mock.calls.filter(([n]) => n === "x_ads_get_account_stats");
  expect(stats.map(([, a]) => [a.start_time, a.end_time, a.entity_ids.split(",").length])).toEqual([
    ["2026-11-01T00:00:00Z", "2026-11-08T00:00:00Z", 20],
    ["2026-11-01T00:00:00Z", "2026-11-08T00:00:00Z", 5],
    ["2026-11-08T00:00:00Z", "2026-11-11T00:00:00Z", 3],
  ]);
});
it("reports zero X account spend when no campaign was active", async () => {
  const c = config("x_ads", { level: "account", campaign_id: undefined });
  const call = xFixture((name, body) =>
    name === "x_ads_get_active_entities" ? { data: [] } : body,
  );
  const reader = await createAlertSourceReader(call, c),
    body = await reader.read(w);
  expect(body.data[0].spend).toBe(0);
  expect(call).not.toHaveBeenCalledWith("x_ads_get_account_stats", expect.anything());
});
it.each(["account", "campaign", "ad_group", "ad"])(
  "reads and evaluates Apple %s with native envelopes",
  async (level) => {
    const c = config("apple_ads", {
      level,
      campaign_id: level === "account" ? undefined : "2",
      ...(level === "ad_group" ? { ad_group_id: "3" } : {}),
      ...(level === "ad" ? { ad_group_id: "3", ad_id: "default_ad_2_3" } : {}),
      metric: "cpa",
      threshold: 10,
    });
    const call = appleFixture(),
      reader = await createAlertSourceReader(call, c),
      body = await reader.read(w);
    expect(
      evaluateMetaScope(
        c,
        body,
        undefined,
        { current: w },
        reader.metadata,
        "2026-09-21T12:00:00Z",
      ),
    ).toMatchObject({ state: "breach", value: 12 });
  },
);
it.each(["x_ads", "apple_ads"])(
  "evaluates all_active %s entities and excludes paused parents",
  async (source) => {
    const c = config(source, {
      level: "ad",
      campaign_id: undefined,
      scope: "all_active",
    });
    const factory = source === "x_ads" ? xFixture : appleFixture;
    let reader = await createAlertSourceReader(factory(), c),
      body = await reader.read(w);
    expect(
      evaluateMetaScope(
        c,
        body,
        undefined,
        { current: w },
        reader.metadata,
        "2026-09-21T12:00:00Z",
      ),
    ).toMatchObject({ state: "breach", entity_count: 1 });
    reader = await createAlertSourceReader(
      factory((name, b) => {
        if (name.endsWith("get_campaigns")) b.result[0].status = "PAUSED";
        if (name.endsWith("list_campaigns")) b.data[0].entity_status = "PAUSED";
        return b;
      }),
      c,
    );
    expect((await reader.read(w)).data).toEqual([]);
  },
);
it("separates X placements and splits long windows before calculating ratios", async () => {
  const c = config("x_ads", {
    breakdowns: ["placement"],
    metric: "cpc",
    period: "last_14_complete_days",
  });
  const call = xFixture((n, b, a) => {
    if (n.endsWith("stats") && a.placement === "PUBLISHER_NETWORK")
      b.data[0].id_data[0].metrics.clicks = [20];
    return b;
  });
  const reader = await createAlertSourceReader(call, c),
    body = await reader.read({ since: "2026-09-01", until: "2026-09-14" });
  expect(
    body.data.map((r: any) => [r.placement, r.spend, r._alert_value]),
  ).toEqual([
    ["ALL_ON_TWITTER", 240, 3],
    ["PUBLISHER_NETWORK", 240, 6],
  ]);
  expect(call.mock.calls.filter(([n]) => n.endsWith("stats"))).toHaveLength(4);
});
it("keeps X missing fields/nulls unknown across daily chunks", async () => {
  const reader = await createAlertSourceReader(
    xFixture((n, b) => {
      if (n.endsWith("stats"))
        b.data[0].id_data[0].metrics.billed_charge_local_micro = null;
      return b;
    }),
    config("x_ads"),
  );
  expect((await reader.read(w)).data[0].spend).toBeNull();
  expect(
    xAlertValue("cpa", {
      billed_charge_local_micro: 10,
      "conversion_purchases.metric": 0,
    }),
  ).toBeNull();
});
it.each(["duplicate", "foreign", "missing", "multi_bucket", "segmented"])(
  "rejects invalid X report: %s",
  async (kind) => {
    const reader = await createAlertSourceReader(
      xFixture((n, b) => {
        if (n.endsWith("stats")) {
          const r = b.data[0];
          if (kind === "duplicate") b.data.push(r);
          if (kind === "foreign") r.id = "alien";
          if (kind === "missing") b.data = [];
          if (kind === "multi_bucket")
            r.id_data[0].metrics.billed_charge_local_micro = [1, 2];
          if (kind === "segmented") r.id_data[0].segment = "US";
        }
        return b;
      }),
      config("x_ads"),
    );
    await expect(reader.read(w)).rejects.toThrow();
  },
);
it.each([
  "pagination",
  "duplicate",
  "foreign",
  "currency",
  "missing_dimension",
  "unsafe_id",
])("rejects invalid Apple report: %s", async (kind) => {
  const reader = await createAlertSourceReader(
    appleFixture((n, b) => {
      if (n.endsWith("get_report")) {
        const r = b.result.rows[0];
        if (kind === "pagination") delete b.pagination;
        if (kind === "duplicate") {
          b.result.rows.push(r);
          b.pagination.pageSize = 2;
          b.pagination.totalCount = 2;
        }
        if (kind === "foreign") r.metadata.adAccountId = 9;
        if (kind === "currency") r.totalMetrics.localSpend.currency = "USD";
        if (kind === "missing_dimension") delete r.metadata.deviceClass;
        if (kind === "unsafe_id") r.metadata.id = Number.MAX_SAFE_INTEGER + 1;
      }
      return b;
    }),
    config("apple_ads", { breakdowns: ["deviceClass"] }),
  );
  await expect(reader.read(w)).rejects.toThrow();
});
it("sums Apple additive metrics across campaigns and recomputes weighted ratios", async () => {
  const call = appleFixture((n, b) => {
    if (n.endsWith("get_campaigns")) {
      b.result.push({ ...b.result[0], id: 4 });
      b.pagination.totalCount = b.pagination.pageSize = 2;
    }
    if (n.endsWith("get_report")) {
      b.result.rows.push({
        metadata: { ...b.result.rows[0].metadata, id: 4 },
        totalMetrics: {
          localSpend: { amount: "80", currency: "EUR" },
          impressions: 100,
          taps: 10,
          totalInstalls: 10,
        },
      });
      b.pagination.totalCount = b.pagination.pageSize = 2;
    }
    return b;
  });
  const reader = await createAlertSourceReader(
    call,
    config("apple_ads", {
      campaign_id: undefined,
      level: "account",
      metric: "cpc",
    }),
  );
  expect((await reader.read(w)).data[0]).toMatchObject({
    spend: 200,
    _alert_value: 4,
  });
});
it("keeps Apple missing values/zero denominators unknown and default ad identities unique", () => {
  expect(appleAdId(-1, "2", "3")).not.toBe(appleAdId(-1, "2", "4"));
  expect(
    appleAlertValue(
      "cpa",
      appleMetrics(
        { localSpend: { amount: "10", currency: "EUR" }, totalInstalls: 0 },
        "EUR",
      ),
    ),
  ).toBeNull();
  expect(appleAlertValue("cpa", appleMetrics({}, "EUR"))).toBeNull();
  expect(appleAlertValue("ttr", { taps: 20, impressions: 100 })).toBe(0.2);
  expect(appleAlertValue("ctr", { taps: 20, impressions: 100 })).toBe(20);
});
it.each(X_ALERT_METRICS.map((f) => f.key))(
  "exposes and validates X catalog metric %s",
  (key) => {
    expect(config("x_ads", { metric: key }).metric).toBe(key);
    expect(alertMetrics("x_ads")).toContain(key);
  },
);
it.each(APPLE_ALERT_METRICS.map((f) => f.key))(
  "exposes and validates Apple catalog metric %s",
  (key) => {
    expect(config("apple_ads", { metric: key }).metric).toBe(key);
    expect(alertMetrics("apple_ads")).toContain(key);
  },
);
it("rejects incompatible source IDs, dimensions, resources and periods", () => {
  for (const [source, extra] of [
    ["x_ads", { period: "today" }],
    ["x_ads", { breakdowns: ["device"] }],
    ["apple_ads", { level: "ad", ad_id: "4", breakdowns: ["deviceClass"] }],
    ["apple_ads", { campaign_id: "abc" }],
    ["google_ads", { account_id: "abc" }],
    ["apple_ads", { x_placement: "PUBLISHER_NETWORK" }],
    ["x_ads", { x_placement: "PUBLISHER_NETWORK", breakdowns: ["placement"] }],
    ["apple_ads", { ad_id: "default_ad_2_3", level: "ad" }],
  ] as const)
    expect(() => config(source, extra)).toThrow();
  expect(() =>
    config("apple_ads", {
      level: "ad",
      ad_id: "default_ad_2_3",
      ad_group_id: "3",
    }),
  ).not.toThrow();
  expect(
    alertSummary(config("x_ads", { x_placement: "PUBLISHER_NETWORK" })),
  ).toContain("PUBLISHER_NETWORK");
  expect(
    alertWindows(
      config("apple_ads"),
      "Europe/Paris",
      new Date("2026-09-20T23:00:00Z"),
    ).current,
  ).toEqual({ since: "2026-09-14", until: "2026-09-20" });
});

it("accepts Apple's native zero-row envelope only with complete zero pagination", async () => {
  const c = config("apple_ads");
  const reader = await createAlertSourceReader(
    appleFixture((n, b) =>
      n.endsWith("get_report")
        ? { result: {}, pagination: { offset: 0, pageSize: 0, totalCount: 0 } }
        : b,
    ),
    c,
  );
  const body = await reader.read(w);
  expect(body.data).toEqual([]);
  expect(
    evaluateMetaScope(
      c,
      body,
      undefined,
      { current: w },
      reader.metadata,
      "2026-09-21T12:00:00Z",
    ).state,
  ).toBe("insufficient_data");
  const invalid = await createAlertSourceReader(
    appleFixture((n, b) =>
      n.endsWith("get_report")
        ? { result: {}, pagination: { offset: 0, pageSize: 0, totalCount: 1 } }
        : b,
    ),
    c,
  );
  await expect(invalid.read(w)).rejects.toThrow(/pagination/);
});
