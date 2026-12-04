import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { additive, foldCampaignBreakdown, needsCampaignBreakdown } from "../src/sources/snapchat_ads/account-stats";
import { snapReportRows } from "../src/sources/snapchat_ads/report";

const ACCOUNT = "e2388280-0000-4000-8000-000000000001";
const FIELDS = ["spend", "impressions", "swipes", "conversion_purchases", "conversion_purchases_value"];

const total = (campaigns: unknown[]) => ({ request_status: "SUCCESS", total_stats: [{ sub_request_status: "SUCCESS", total_stat: {
  id: ACCOUNT, type: "AD_ACCOUNT", granularity: "TOTAL", start_time: "2026-11-01T00:00:00.000+01:00", end_time: "2026-11-13T00:00:00.000+01:00",
  breakdown_stats: { campaign: campaigns } } }] });
const series = (campaigns: unknown[]) => ({ request_status: "SUCCESS", timeseries_stats: [{ sub_request_status: "SUCCESS", timeseries_stat: {
  id: ACCOUNT, type: "AD_ACCOUNT", start_time: "2026-11-10T00:00:00.000+01:00", end_time: "2026-11-12T00:00:00.000+01:00",
  breakdown_stats: { campaign: campaigns } } }] });
const day = (date: string, stats: Record<string, number>) => ({ start_time: `${date}T00:00:00.000+01:00`, end_time: `${date}T23:59:59.000+01:00`, stats });

describe("an ad account's Snapchat stats read by campaign", () => {
  it("is used only for account stats beyond spend, without a breakdown of their own", () => {
    expect(needsCampaignBreakdown("adaccounts", undefined, ["spend", "impressions"])).toBe(true);
    expect(needsCampaignBreakdown("adaccounts", undefined, ["spend"])).toBe(false);
    expect(needsCampaignBreakdown("adaccounts", "ad", ["spend", "impressions"])).toBe(false);
    expect(needsCampaignBreakdown("campaigns", undefined, ["spend", "impressions"])).toBe(false);
    expect(["spend", "impressions", "swipes", "conversion_purchases", "conversion_purchases_value", "video_views"].every(additive)).toBe(true);
    expect(["uniques", "frequency", "ecpm", "ecpsu", "swipe_up_percent", "conversion_purchases_rate", "impression_composition"].some(additive)).toBe(false);
  });

  it("adds the campaigns' totals up into the account's own stats", () => {
    const out = foldCampaignBreakdown(total([
      { id: "c1", type: "CAMPAIGN", granularity: "TOTAL", stats: { spend: 10_000_000, impressions: 700, swipes: 20, conversion_purchases: 2, conversion_purchases_value: 80_000_000 } },
      { id: "c2", type: "CAMPAIGN", granularity: "TOTAL", stats: { spend: 2_500_000, impressions: 200, swipes: 10, conversion_purchases: 0, conversion_purchases_value: 0 } },
    ]), FIELDS, "TOTAL") as any;
    const stat = out.total_stats[0].total_stat;
    expect(stat).not.toHaveProperty("breakdown_stats");
    expect(stat).toMatchObject({ id: ACCOUNT, type: "AD_ACCOUNT", granularity: "TOTAL" });
    expect(stat.stats).toEqual({ spend: 12_500_000, impressions: 900, swipes: 30, conversion_purchases: 2, conversion_purchases_value: 80_000_000 });
  });

  it("gives zero totals when no campaign delivered, and no point to a series", () => {
    expect((foldCampaignBreakdown(total([]), ["spend", "impressions"], "TOTAL") as any).total_stats[0].total_stat.stats).toEqual({ spend: 0, impressions: 0 });
    expect((foldCampaignBreakdown(series([]), ["spend", "impressions"], "DAY") as any).timeseries_stats[0].timeseries_stat.timeseries).toEqual([]);
  });

  it("adds each day or hour up across campaigns, in order, and keeps the account series readable as before", () => {
    const out = foldCampaignBreakdown(series([
      { id: "c1", timeseries: [day("2026-11-11", { spend: 1_000_000, impressions: 50, swipes: 1, conversion_purchases: 0, conversion_purchases_value: 0 }),
        day("2026-11-10", { spend: 10_000_000, impressions: 700, swipes: 20, conversion_purchases: 2, conversion_purchases_value: 80_000_000 })] },
      { id: "c2", timeseries: [day("2026-11-10", { spend: 2_500_000, impressions: 200, swipes: 10, conversion_purchases: 1, conversion_purchases_value: 5_000_000 })] },
    ]), FIELDS, "DAY") as any;
    const points = out.timeseries_stats[0].timeseries_stat.timeseries;
    expect(points.map((p: any) => [p.start_time.slice(0, 10), p.stats.spend, p.stats.impressions, p.stats.conversion_purchases])).toEqual([
      ["2026-11-10", 12_500_000, 900, 3], ["2026-11-11", 1_000_000, 50, 0]]);
    expect(snapReportRows(out).map((r) => [r.date, r.spend, r.swipes])).toEqual([["2026-11-10", 12_500_000, 30], ["2026-11-11", 1_000_000, 1]]);
  });

  it("merges a dimension's rows across campaigns by their value", () => {
    const out = foldCampaignBreakdown(total([
      { id: "c1", dimension_stats: [{ age_bucket: "18-24", spend: 3_000_000, impressions: 300, swipes: 3 }, { age_bucket: "25-34", spend: 1_000_000, impressions: 100, swipes: 1 }] },
      { id: "c2", dimension_stats: [{ age_bucket: "18-24", spend: 2_000_000, impressions: 200, swipes: 2 }] },
    ]), ["spend", "impressions", "swipes"], "TOTAL") as any;
    const rows = out.total_stats[0].total_stat.dimension_stats;
    expect(rows).toEqual([
      { age_bucket: "18-24", spend: 5_000_000, impressions: 500, swipes: 5 },
      { age_bucket: "25-34", spend: 1_000_000, impressions: 100, swipes: 1 },
    ]);
  });

  it("never adds up reach, frequency or rates: they come back empty", () => {
    const out = foldCampaignBreakdown(total([
      { id: "c1", stats: { spend: 1_000_000, uniques: 400, frequency: 1.5 } },
      { id: "c2", stats: { spend: 1_000_000, uniques: 300, frequency: 2 } },
    ]), ["spend", "uniques", "frequency"], "TOTAL") as any;
    expect(out.total_stats[0].total_stat.stats).toEqual({ spend: 2_000_000, uniques: null, frequency: null });
  });

  it("refuses an answer in several pages rather than add up part of it", () => {
    expect(() => foldCampaignBreakdown({ ...total([]), paging: { next_link: "https://adsapi.snapchat.com/next" } }, FIELDS, "TOTAL")).toThrow(/more than one page/);
  });
});

describe("snapchat_get_insights on an ad account", () => {
  const tools = collect("snapchat_ads", { accessToken: "TEST_TOKEN" });
  const run = async (args: Record<string, unknown>) => {
    const r = (await tools.find((t) => t.name === "snapchat_get_insights")!.handler({ adAccountId: ACCOUNT, startTime: "2026-11-01T00:00:00Z", endTime: "2026-11-02T00:00:00Z", ...args })) as any;
    return { error: r.isError, data: JSON.parse(r.content[0].text) };
  };
  afterEach(() => vi.unstubAllGlobals());

  it("reads fields beyond spend by campaign and answers in the account's shape, saying so", async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify(total([{ id: "c1", stats: { spend: 4_000_000, impressions: 40, uniques: 30 } }]))));
    vi.stubGlobal("fetch", f);
    const out = await run({ fields: ["spend", "impressions", "uniques"] });
    expect(new URL(f.mock.calls[0][0]).searchParams.get("breakdown")).toBe("campaign");
    expect(out.data.data.total_stats[0].total_stat.stats).toEqual({ spend: 4_000_000, impressions: 40, uniques: null });
    expect(out.data.accountStats).toMatchObject({ readBy: "campaign", notAvailable: ["uniques"] });
  });

  it("leaves spend alone, and a breakdown the caller chose", async () => {
    const f = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ request_status: "SUCCESS", total_stats: [] })));
    vi.stubGlobal("fetch", f);
    const spend = await run({ fields: ["spend"] });
    expect(new URL(f.mock.calls[0][0]).searchParams.has("breakdown")).toBe(false);
    expect(spend.data).not.toHaveProperty("accountStats");
    await run({ fields: ["spend", "impressions"], breakdown: "ad" });
    expect(new URL(f.mock.calls[1][0]).searchParams.get("breakdown")).toBe("ad");
  });
});
