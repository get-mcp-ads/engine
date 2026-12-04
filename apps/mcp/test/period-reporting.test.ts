import { describe, expect, it, vi } from "vitest";
import { extractSourceReport } from "../src/data-reports";
import { collect } from "../src/registry";
import { z } from "zod";
const range = { start: "2026-09-14", end: "2026-09-20" };
const query = {
  source: "meta_ads",
  account_ids: ["act_1"],
  level: "ad",
  date_range: range,
  dimensions: [
    "campaign_name",
    "adset_name",
    "ad_id",
    "ad_name",
    "ad_effective_status",
  ],
  metrics: [
    "spend",
    "impressions",
    "clicks",
    "ctr",
    "cpm",
    "purchases",
    "purchase_value",
    "roas",
    "cpa",
    "reach",
  ],
  purchase_event: "omni_purchase",
  filters: [
    { field: "spend", operator: "gte", value: 200 },
    { field: "ad_effective_status", operator: "eq", value: "ACTIVE" },
  ],
};
const rows = [
  {
    ad_id: "1",
    ad_name: "Seven days",
    ad_effective_status: "ACTIVE",
    spend: "210",
    impressions: "1000",
    clicks: "30",
    reach: "120",
    actions: [{ action_type: "omni_purchase", value: "3" }],
    action_values: [{ action_type: "omni_purchase", value: "1050" }],
  },
  { ad_id: "2", ad_effective_status: "ACTIVE", spend: "140" },
  { ad_id: "3", ad_effective_status: "PAUSED", spend: "300" },
];
describe("Native period aggregation", () => {
  it("filters on the whole seven-day spend and computes ratios from native totals, preserving native reach", async () => {
    const call = vi.fn(async (_name, args) => {
      expect(args.timeRange).toEqual({ since: range.start, until: range.end });
      expect(args.timeIncrement).toBe("all_days");
      expect(args.dimensions).toContain("ad_effective_status");
      return { data: rows, reporting_context: { pagination_exhausted: true } };
    });
    const result = await extractSourceReport(call, query, "act_1", range.start);
    expect(call).toHaveBeenCalledTimes(1);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      ad_id: "1",
      spend: 210,
      roas: 5,
      cpa: 70,
      ctr: 3,
      cpm: 210,
      reach: 120,
      purchases: 3,
      purchase_value: 1050,
    });
    expect(result.columns.some((c) => c.name === "date")).toBe(false);
    expect(result.metadata.date_range).toEqual(range);
  });
  it("keeps daily extraction and daily filters when date is selected", async () => {
    const call = vi.fn(async (_name, args) => {
      expect(args.timeRange).toEqual({
        since: range.start,
        until: range.start,
      });
      expect(args.timeIncrement).toBe(1);
      return {
        data: [{ ...rows[0], spend: "30" }],
        reporting_context: { pagination_exhausted: true },
      };
    });
    const result = await extractSourceReport(
      call,
      { ...query, dimensions: ["date", ...query.dimensions] },
      "act_1",
      range.start,
    );
    expect(result.rows).toEqual([]);
    expect(result.metadata.date_range).toEqual({
      start: range.start,
      end: range.start,
    });
  });
  it("rejects a second day as a period checkpoint before making a provider call", async () => {
    const call = vi.fn();
    await expect(
      extractSourceReport(call, query, "act_1", "2026-09-15"),
    ).rejects.toMatchObject({ code: "INVALID_SEGMENT" });
    expect(call).not.toHaveBeenCalled();
  });
  it.each([
    ["google_ads", "campaign", "campaign_name", "spend"],
    ["tiktok_ads", "ad", "ad_id", "spend"],
    ["ga4", "account", "sessionSource", "sessions"],
    ["search_console", "account", "query", "clicks"],
    ["rtb_house", "campaign", "campaign_id", "spend"],
  ])(
    "passes the full native range to %s without adding a daily dimension",
    async (source, level, dimension, metric) => {
      const account =
        source === "search_console" ? "https://example.com" : "123";
      const call = vi.fn(async (name, args) => {
        const tool = collect(source as any, {}).find((t) => t.name === name)!;
        expect(z.object(tool.shape).safeParse(args).success).toBe(true);
        const dates = source === "search_console" ? args.dateRange : args;
        expect(dates).toMatchObject(
          source === "rtb_house"
            ? { dayFrom: range.start, dayTo: range.end }
            : { startDate: range.start, endDate: range.end },
        );
        if (source === "tiktok_ads") expect(args.dimensions).toEqual(["ad_id"]);
        return { data: [], rows: [], totalRowCount: 0 };
      });
      const result = await extractSourceReport(
        call,
        {
          source,
          account_ids: [account],
          level,
          date_range: range,
          dimensions: [dimension],
          metrics: [metric],
        },
        account,
        range.start,
      );
      expect(result.metadata.date_range).toEqual(range);
    },
  );
});
