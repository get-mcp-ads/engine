import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  alertConfigSchema,
  alertMetrics,
  alertBreakdowns,
  bingAlertResource,
  BING_PRODUCT_BREAKDOWNS,
  type AlertConfig,
} from "@get-mcp-ads/data/alerts";
import { NATIVE_ALERT_FIELDS as fields } from "@get-mcp-ads/data/catalog";
import { createAlertSourceReader } from "../src/alert-sources";
import {
  createBingAlertReader,
  bingAlertNumber,
  bingAlertValue,
} from "../src/alert-bing";
import { pinterestAlertValue } from "../src/alert-pinterest";
import { evaluateMetaScope } from "../src/alert-internal";
import { collect } from "../src/registry";
import {
  PINTEREST_METRIC_CATALOG,
  isPinterestMetricSyncSupported,
} from "../src/sources/pinterest_ads/platforms/pinterest/catalog/metrics";
import { BING_METRICS } from "../src/sources/bing_ads/catalog";
const window = { since: "2026-09-01", until: "2026-09-07" };
const base = {
  name: "Fixture",
  account_id: "1",
  level: "campaign",
  campaign_id: "2",
  metric: "spend",
  period: "last_7_complete_days",
  comparison: "above",
  threshold: 100,
};
const config = (source: string, extra: Record<string, unknown> = {}) =>
  alertConfigSchema.parse({ ...base, source, ...extra });
const scope = (level: string) => ({
  level,
  campaign_id: level === "campaign" ? "2" : undefined,
  ad_group_id: level === "ad_group" ? "3" : undefined,
  ad_id: level === "ad" ? "4" : undefined,
});
const pinterestValues = {
  SPEND_IN_DOLLAR: 120,
  SPEND_IN_MICRO_DOLLAR: 120000000,
  TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR: 600000000,
  TOTAL_CHECKOUT: 6,
  IMPRESSION_1: 1000,
  CLICKTHROUGH_1: 40,
};
function pinterestFixture(
  patch: Record<string, unknown> = {},
  entityPatch: Record<string, unknown> = {},
) {
  return vi.fn(async (name: string, args: any): Promise<any> => {
    if (name === "pinterest_get_account_entities") {
      const e = (
        {
          AD_ACCOUNT: { id: "1", currency: "EUR", name: "Account" },
          CAMPAIGN: { id: "2", status: "ACTIVE", name: "Campaign" },
          AD_GROUP: {
            id: "3",
            campaign_id: "2",
            status: "ACTIVE",
            name: "Group",
          },
          AD: {
            id: "4",
            campaign_id: "2",
            ad_group_id: "3",
            status: "ACTIVE",
            name: "Ad",
          },
        } as any
      )[args.entity];
      const row = { ...e, ...(args.entity === "CAMPAIGN" ? entityPatch : {}) };
      return args.entityId || args.entity === "AD_ACCOUNT"
        ? { data: row }
        : { items: [row], hasMore: false, bookmark: null };
    }
    if (name === "pinterest_run_report") {
      const metrics = {
        ...pinterestValues,
        CAMPAIGN_ID: "2",
        AD_GROUP_ID: "3",
        AD_ID: "4",
      };
      const row = args.targetingTypes?.length
        ? {
            targeting_type: args.targetingTypes[0],
            targeting_value: "sample",
            metrics,
          }
        : metrics;
      return {
        success: true,
        rows: [row],
        rowCount: 1,
        truncated: false,
        ...patch,
      };
    }
    throw new Error(name);
  });
}
function bingFixture(
  patch: Record<string, unknown> = {},
  dataPatch: Record<string, unknown> = {},
) {
  let requested: any;
  return vi.fn(async (name: string, args: any): Promise<any> => {
    if (name === "bing_health_check")
      return {
        Account: {
          Id: "1",
          Number: "0123A",
          CurrencyCode: "EUR",
          Name: "Account",
        },
      };
    if (name === "bing_get_insights") {
      requested = args;
      return { status: "Submitted", receipt: "receipt" };
    }
    if (name === "bing_get_campaigns")
      return {
        Campaigns:
          args.campaignType === "Search" ? [{ Id: "2", Status: "Active" }] : [],
      };
    if (name === "bing_get_ad_groups")
      return { AdGroups: [{ Id: "3", Status: "Active" }] };
    if (name === "bing_get_report") {
      const fixture: Record<string, string> = {
        AccountId: "1",
        AccountNumber: "0123A",
        CampaignId: "2",
        AdGroupId: "3",
        AdId: "4",
        Spend: "120",
        Clicks: "40",
        Impressions: "1000",
        Revenue: "600",
        Conversions: "6",
        CurrencyCode: "EUR",
        AccountStatus: "Active",
        CampaignStatus: "Active",
        AdGroupStatus: "Active",
        AdStatus: "Active",
        DeviceType: "Computer",
        MerchantProductId: "000-Sku",
        Brand: "Brand",
      };
      const row = {
        ...Object.fromEntries(
          requested.columns.map((key: string) => [key, fixture[key] ?? "10"]),
        ),
        ...(requested.reportType === "ProductDimensionPerformanceReportRequest"
          ? { AccountNumber: "0123A" }
          : { AccountId: "1" }),
        ...dataPatch,
      };
      return {
        status: "Success",
        rows: [row],
        rowCount: 1,
        truncated: false,
        ...patch,
      };
    }
    throw new Error(name);
  });
}
describe("Pinterest alert pipeline", () => {
  it.each(["account", "campaign", "ad_group", "ad"])(
    "evaluates %s totals in UTC with explicit attribution",
    async (level) => {
      const c = config("pinterest_ads", scope(level)),
        call = pinterestFixture();
      const reader = await createAlertSourceReader(call, c),
        body = await reader.read(window);
      expect(reader.metadata).toEqual({ currency: "EUR", timezone: "UTC" });
      expect(
        evaluateMetaScope(
          c,
          body,
          undefined,
          { current: window },
          reader.metadata,
          "2026-09-08T10:00:00Z",
        ),
      ).toMatchObject({ state: "breach", value: 120 });
      expect(call).toHaveBeenLastCalledWith(
        "pinterest_run_report",
        expect.objectContaining({
          granularity: "TOTAL",
          reportingTimezone: "PINTEREST_TIME_ZONE",
          clickWindowDays: 30,
          engagementWindowDays: 30,
          viewWindowDays: 1,
          conversionReportTime: "TIME_OF_AD_ACTION",
        }),
      );
    },
  );
  it.each(alertBreakdowns("pinterest_ads"))(
    "keeps native %s targeting separate",
    async (key) => {
      const c = config("pinterest_ads", { breakdowns: [key] });
      const reader = await createAlertSourceReader(pinterestFixture(), c),
        body = await reader.read(window);
      expect(body.data[0][key]).toBe("sample");
      expect(
        evaluateMetaScope(
          c,
          body,
          undefined,
          { current: window },
          reader.metadata,
          "2026-09-08T10:00:00Z",
        ).breach_count,
      ).toBe(1);
    },
  );
  it("requires active ancestors, not just an active ad", async () => {
    const c = config("pinterest_ads", {
      level: "ad",
      scope: "all_active",
      campaign_id: undefined,
    });
    const call = pinterestFixture({}, { status: "PAUSED" });
    const reader = await createAlertSourceReader(call, c);
    expect((await reader.read(window)).data).toEqual([]);
    expect(call.mock.calls.some(([n]) => n === "pinterest_run_report")).toBe(
      false,
    );
  });
  it.each([
    { truncated: true },
    { rowCount: 2 },
    { rows: [{ AD_ID: "4" }] },
    { rows: [{ CAMPAIGN_ID: Number.MAX_SAFE_INTEGER + 1 }] },
  ])("refuses incomplete or unscoped report %j", async (patch) => {
    const reader = await createAlertSourceReader(
      pinterestFixture(patch),
      config("pinterest_ads"),
    );
    await expect(reader.read(window)).rejects.toThrow();
  });
  it("converts monetary micros once and distinguishes missing from zero", () => {
    expect(pinterestAlertValue("aov", pinterestValues)).toBe(100);
    expect(pinterestAlertValue("spendMicro", pinterestValues)).toBe(120000000);
    expect(
      pinterestAlertValue("aov", { ...pinterestValues, TOTAL_CHECKOUT: 0 }),
    ).toBeNull();
    expect(pinterestAlertValue("aov", { TOTAL_CHECKOUT: 2 })).toBeNull();
    expect(pinterestAlertValue("spend", { SPEND_IN_DOLLAR: 0 })).toBe(0);
    expect(pinterestAlertValue("spend", {})).toBeNull();
  });
  it.each(
    Object.entries(fields.pinterest_ads.metrics).filter(
      ([, f]) => f.type === "calculated",
    ),
  )("has a safe evaluator for calculated %s", (key, f) => {
    expect(f.requiredFields).toHaveLength(2);
    const row = Object.fromEntries(
      f.requiredFields!.map((k, i) => [k, i === 0 ? 600000000 : 6]),
    );
    const expected =
      100000000 *
      (f.format === "percentage" ? 100 : f.format === "currency" ? 1e-6 : 1);
    expect(pinterestAlertValue(key, row)).toBe(expected);
    delete row[f.requiredFields![0]];
    expect(pinterestAlertValue(key, row)).toBeNull();
  });
});
describe("Microsoft alert pipeline", () => {
  it.each(["account", "campaign", "ad_group", "ad"])(
    "evaluates %s period totals instead of averaging daily ratios",
    async (level) => {
      const c = config("bing_ads", {
          ...scope(level),
          metric: "cpa",
          threshold: 15,
        }),
        call = bingFixture();
      const reader = await createAlertSourceReader(call, c),
        body = await reader.read(window);
      expect(
        evaluateMetaScope(
          c,
          body,
          undefined,
          { current: window },
          reader.metadata,
          "2026-09-08T10:00:00Z",
        ),
      ).toMatchObject({ state: "breach", value: 20 });
      expect(call).toHaveBeenCalledWith(
        "bing_get_insights",
        expect.objectContaining({
          aggregation: "Summary",
          reportTimeZone: "PacificTimeUSCanadaTijuana",
          returnOnlyCompleteData: true,
        }),
      );
      expect(reader.metadata.timezone).toBe("America/Los_Angeles");
    },
  );
  it("uses the account Paris timezone consistently for windows and submitted reports", async () => {
    const baseCall = bingFixture();
    const call = vi.fn(async (name: string, args: any) => {
      const body = await baseCall(name, args);
      if (name === "bing_health_check")
        body.Account.TimeZone = "BrusselsCopenhagenMadridParis";
      return body;
    });
    const reader = await createAlertSourceReader(call, config("bing_ads"));
    expect(reader.metadata.timezone).toBe("Europe/Paris");
    await reader.read(window);
    expect(call).toHaveBeenCalledWith(
      "bing_get_insights",
      expect.objectContaining({
        reportTimeZone: "BrusselsCopenhagenMadridParis",
      }),
    );
  });
  it.each(["campaign", "ad_group", "ad"])(
    "checks %s active membership",
    async (level) => {
      const c = config("bing_ads", {
        level,
        scope: "all_active",
        campaign_id: undefined,
      });
      const reader = await createAlertSourceReader(bingFixture(), c);
      expect((await reader.read(window)).data).toHaveLength(1);
      const paused = await createAlertSourceReader(
        bingFixture({}, { CampaignStatus: "Paused" }),
        c,
      );
      expect((await paused.read(window)).data).toEqual([]);
    },
  );
  it("polls the same signed receipt; pending never means recovery", async () => {
    const call = bingFixture({ status: "Pending", rows: null }),
      sleep = vi.fn(async () => {});
    const reader = await createBingAlertReader(call, config("bing_ads"), sleep);
    await expect(reader.read(window)).rejects.toThrow(/pending/);
    expect(
      call.mock.calls.filter(([n]) => n === "bing_get_insights"),
    ).toHaveLength(1);
    expect(
      call.mock.calls.filter(([n]) => n === "bing_get_report"),
    ).toHaveLength(8);
    expect(sleep).toHaveBeenCalledTimes(7);
  });
  it("resumes the saved provider job on the next run attempt without resubmitting", async () => {
    const jobs = {
      get: vi.fn(async () => "saved-receipt"),
      put: vi.fn(async () => {}),
    };
    const call = vi.fn(async (name: string) =>
      name === "bing_health_check"
        ? { Account: { Id: "1", Number: "0123A", CurrencyCode: "EUR" } }
        : { status: "Success", rows: [], rowCount: 0, noData: true },
    );
    const reader = await createBingAlertReader(
      call,
      config("bing_ads"),
      async () => {},
      jobs,
    );
    expect((await reader.read(window)).data).toEqual([]);
    expect(call.mock.calls.some(([n]) => n === "bing_get_insights")).toBe(
      false,
    );
    expect(call).toHaveBeenLastCalledWith("bing_get_report", {
      accountId: "1",
      receipt: "saved-receipt",
    });
    expect(jobs.put).not.toHaveBeenCalled();
  });
  it.each([
    { truncated: true },
    { rowCount: 2 },
    { status: "Error" },
    { rows: Array(1001).fill({}), rowCount: 1001 },
  ])("refuses incomplete jobs %j", async (patch) => {
    const reader = await createAlertSourceReader(
      bingFixture(patch),
      config("bing_ads"),
    );
    await expect(reader.read(window)).rejects.toThrow();
  });
  it.each([
    { AccountId: "999" },
    { CurrencyCode: "USD" },
    { CampaignId: 2 },
    { CampaignId: "2e3" },
  ])("rejects scope/currency loss %j", async (patch) => {
    const reader = await createAlertSourceReader(
      bingFixture({}, patch),
      config("bing_ads"),
    );
    await expect(reader.read(window)).rejects.toThrow();
  });
  it.each([
    ["1,234.50", 1234.5],
    ["12.5%", 12.5],
    ["0", 0],
    ["--", null],
    ["", null],
    ["<10%", null],
    ["1,2", null],
    [null, null],
  ])("parses native %j without manufacturing precision", (input, expected) =>
    expect(bingAlertNumber(input)).toBe(expected),
  );
  it("normalizes Microsoft display headers with uppercase ID while preserving values", async () => {
    const call = bingFixture({
      rows: [
        {
          "Account ID": "1",
          "Campaign ID": "2",
          Spend: "120",
          "Currency Code": "EUR",
        },
      ],
    });
    const reader = await createAlertSourceReader(call, config("bing_ads"));
    expect((await reader.read(window)).data[0]).toMatchObject({
      campaign_id: "2",
      spend: 120,
    });
  });
  it("does not resolve an incident when Microsoft returns an unknown entity status", async () => {
    const c = config("bing_ads", {
      campaign_id: undefined,
      scope: "all_active",
    });
    const reader = await createAlertSourceReader(
      bingFixture({}, { CampaignStatus: "UnrecognizedStatus" }),
      c,
    );
    await expect(reader.read(window)).rejects.toThrow(/membership/);
    expect(() =>
      config("bing_ads", {
        catalog_filters: [{ field: "invented", values: ["x"] }],
      }),
    ).toThrow();
  });
  it("uses per-segment spend guards and compares exactly matching segments", async () => {
    const c = config("bing_ads", {
      metric: "roas",
      comparison: "decrease_percent",
      threshold: 20,
      min_spend: 100,
      breakdowns: ["DeviceType"],
    });
    const reader = await createAlertSourceReader(bingFixture(), c),
      body = await reader.read(window);
    const previous = { ...body, data: [{ ...body.data[0], _alert_value: 10 }] };
    const result = evaluateMetaScope(
      c,
      body,
      previous,
      { current: window, previous: window },
      reader.metadata,
      "2026-09-08T10:00:00Z",
    );
    expect(result).toMatchObject({ state: "breach", breach_count: 1 });
    const unmatched = {
      ...body,
      data: [{ ...previous.data[0], DeviceType: "Smartphone" }],
    };
    expect(
      evaluateMetaScope(
        c,
        body,
        unmatched,
        { current: window, previous: window },
        reader.metadata,
        "2026-09-08T10:00:00Z",
      ).state,
    ).toBe("insufficient_data");
    expect(bingAlertValue("cpa", { Spend: "20", Conversions: "0" })).toBeNull();
  });
  it.each(BING_PRODUCT_BREAKDOWNS)(
    "supports catalogue dimension %s without adding PMAX-excluding ad-group columns",
    async (key) => {
      const c = config("bing_ads", { breakdowns: [key] }),
        call = bingFixture();
      expect(bingAlertResource(c)).toBe(
        "ProductDimensionPerformanceReportRequest",
      );
      const reader = await createAlertSourceReader(call, c),
        body = await reader.read(window);
      expect(body.data[0][key]).toBeDefined();
      const args = call.mock.calls.find(([n]) => n === "bing_get_insights")![1];
      expect(args.columns).not.toContain("AdGroupId");
      expect(args.columns).not.toContain("AdId");
    },
  );
  it("preserves SKU case/leading zeros and filters only complete product totals", async () => {
    const c = config("bing_ads", {
      breakdowns: ["MerchantProductId"],
      catalog_filters: [{ field: "MerchantProductId", values: ["000-Sku"] }],
    });
    const reader = await createAlertSourceReader(bingFixture(), c);
    expect((await reader.read(window)).data[0].MerchantProductId).toBe(
      "000-Sku",
    );
    const other = await createAlertSourceReader(
      bingFixture({}, { MerchantProductId: "000-sku" }),
      c,
    );
    expect((await other.read(window)).data).toEqual([]);
  });
});
describe("extended alert schema and catalogue parity", () => {
  it("shares only the supported Pinterest sync catalogue and native Microsoft columns", () => {
    expect(Object.keys(fields.pinterest_ads.metrics)).toEqual(
      PINTEREST_METRIC_CATALOG.filter(isPinterestMetricSyncSupported)
        .filter((f) => !["earnedMediaValue", "totalMediaValue"].includes(f.key))
        .map((f) => f.key),
    );
    expect(Object.keys(fields.bing_ads.metrics)).toEqual(
      BING_METRICS.map((f) => f.key),
    );
  });
  it.each(["pinterest_ads", "bing_ads"] as const)(
    "rejects cross-source options for %s",
    (source) => {
      expect(() => config(source, { account_id: "act_1" })).toThrow();
      expect(() =>
        config(source, { purchase_event: "omni_purchase" }),
      ).toThrow();
      expect(() => config(source, { level: "adset", adset_id: "4" })).toThrow();
      expect(() => config(source, { metric: "invented" })).toThrow();
      expect(alertMetrics(source)).toContain("spend");
    },
  );
  it("refuses impossible dimension/resource/level combinations", () => {
    for (const [source, extra] of [
      ["pinterest_ads", { breakdowns: ["age", "gender"] }],
      ["pinterest_ads", { breakdowns: ["MerchantProductId"] }],
      ["bing_ads", { breakdowns: ["AgeGroup", "Brand"] }],
      ["bing_ads", { level: "ad", ad_id: "4", breakdowns: ["AgeGroup"] }],
      ["bing_ads", { resource: "shopping_performance_view" }],
      [
        "bing_ads",
        {
          breakdowns: ["Brand"],
          catalog_filters: [{ field: "MerchantProductId", values: ["x"] }],
        },
      ],
    ] as const)
      expect(() => config(source, extra)).toThrow();
  });
});
it("preserves Pinterest MetricsResponse targeting rows through the native tool", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        data: [
          {
            targeting_type: "GENDER",
            targeting_value: "female",
            metrics: { CAMPAIGN_ID: "2", SPEND_IN_DOLLAR: 120 },
          },
        ],
      }),
    ),
  );
  try {
    const tool = collect("pinterest_ads", { accessToken: "fixture" }).find(
      (t) => t.name === "pinterest_run_report",
    )!;
    const r: any = await tool.handler(
      z.object(tool.shape).parse({
        adAccountId: "1",
        level: "CAMPAIGN",
        entityIds: ["2"],
        columns: ["SPEND_IN_DOLLAR"],
        granularity: "TOTAL",
        targetingTypes: ["GENDER"],
        executionMode: "sync",
        startDate: "2026-09-01",
        endDate: "2026-09-07",
      }),
    );
    expect(r.isError).not.toBe(true);
    const body = JSON.parse(r.content[0].text);
    expect(body.rowCount).toBe(1);
    expect(body.rows[0].targeting_value).toBe("female");
  } finally {
    vi.unstubAllGlobals();
  }
});
