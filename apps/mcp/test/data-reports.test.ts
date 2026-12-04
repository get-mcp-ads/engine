import { describe, expect, it } from "vitest";
import { z } from "zod";
import { reportSchema } from "@get-mcp-ads/data";
import { REPORT_CATALOG } from "@get-mcp-ads/data/catalog";
import { extractSourceReport } from "../src/data-reports";
import { collect } from "../src/registry";

describe("Data report adapters", () => {
  for (const [source, catalog] of Object.entries(REPORT_CATALOG).filter(
    ([source]) =>
      [
        "meta_ads",
        "google_ads",
        "tiktok_ads",
        "ga4",
        "search_console",
        "rtb_house",
      ].includes(source),
  )) {
    it(`${source} uses the existing tool contract and retains an empty complete result`, async () => {
      const account =
        source === "meta_ads"
          ? "act_123"
          : source === "search_console"
            ? "https://example.com/"
            : "1234567890";
      const query = reportSchema.parse({
        source,
        account_ids: [account],
        date_range: { start: "2026-09-01", end: "2026-09-01" },
        level: catalog!.levels.includes("campaign") ? "campaign" : "account",
        ...catalog!.defaults,
      });
      const result = await extractSourceReport(
        async (name, args) => {
          const tool = collect(query.source, {}).find((t) => t.name === name)!;
          expect(tool).toBeDefined();
          expect(z.object(tool.shape).safeParse(args).success).toBe(true);
          return {
            data: [],
            rows: [],
            totalRowCount: 0,
            reporting_context: { pagination_exhausted: true },
          };
        },
        query,
        account,
        "2026-09-01",
      );
      expect(result.rows).toEqual([]);
      expect(result.metadata.complete).toBe(true);
    });
  }
  it("converts Google micros exactly once and calculates weighted ratios from native counts", async () => {
    const result = await extractSourceReport(
      async () => ({
        data: [
          {
            "campaign.id": "9",
            "campaign.name": "Launch",
            "metrics.cost_micros": 12500000,
            "metrics.impressions": 1000,
            "metrics.clicks": 25,
          },
        ],
      }),
      {
        source: "google_ads",
        account_ids: ["123"],
        date_range: { start: "2026-09-01", end: "2026-09-01" },
        dimensions: ["date", "campaign_id", "campaign_name"],
        metrics: ["spend", "ctr", "cpc", "cpm"],
      },
      "123",
      "2026-09-01",
      { currency: "EUR", timezone: "Europe/Paris" },
    );
    expect(result.rows[0]).toMatchObject({
      spend: 12.5,
      ctr: 2.5,
      cpc: 0.5,
      cpm: 12.5,
      campaign_id: "9",
      currency: "EUR",
      timezone: "Europe/Paris",
    });
  });
  it("refuses incomplete reports instead of publishing a successful partial extraction", async () => {
    const query = {
      source: "meta_ads",
      account_ids: ["act_123"],
      date_range: { start: "2026-09-01", end: "2026-09-01" },
    };
    await expect(
      extractSourceReport(
        async () => ({
          data: [],
          reporting_context: { pagination_exhausted: false },
        }),
        query,
        "act_123",
        "2026-09-01",
      ),
    ).rejects.toMatchObject({ code: "INCOMPLETE_SOURCE_REPORT" });
  });
  it("does not infer zero for missing source metrics", async () => {
    const result = await extractSourceReport(
      async () => ({
        data: [{ campaign_id: "9", spend: "0" }],
        reporting_context: { pagination_exhausted: true },
      }),
      {
        source: "meta_ads",
        account_ids: ["act_123"],
        date_range: { start: "2026-09-01", end: "2026-09-01" },
        metrics: ["spend", "impressions"],
      },
      "act_123",
      "2026-09-01",
    );
    expect(result.rows[0]).toMatchObject({ spend: 0, impressions: null });
  });
});

describe("Hourly Data reports", () => {
  const query = (source: string) => ({
    source,
    account_ids: ["123"],
    level: "account",
    date_range: { start: "2026-09-16", end: "2026-09-16" },
    dimensions: ["date", "hour"],
    metrics: ["spend"],
  });
  it("requests native Meta hourly rows and preserves hours rather than daily totals", async () => {
    const result = await extractSourceReport(
      async (name, args) => {
        expect(name).toBe("meta_get_insights");
        expect(args.breakdowns).toEqual([
          "hourly_stats_aggregated_by_advertiser_time_zone",
        ]);
        expect(args.timeIncrement).toBe(1);
        return {
          data: [
            {
              hourly_stats_aggregated_by_advertiser_time_zone:
                "09:00:00 - 09:59:59",
              spend: "12.34",
            },
          ],
          reporting_context: { pagination_exhausted: true },
        };
      },
      query("meta_ads"),
      "123",
      "2026-09-16",
      { timezone: "Europe/Paris", currency: "EUR" },
    );
    expect(result.rows[0]).toMatchObject({
      date: "2026-09-16",
      hour: "09:00",
      spend: 12.34,
      timezone: "Europe/Paris",
    });
  });
  it("uses TikTok hour instead of day, includes the level ID, and maps the native timestamp", async () => {
    const result = await extractSourceReport(
      async (name, args) => {
        expect(name).toBe("tiktok_get_insights");
        expect(args.dimensions).toEqual(["advertiser_id", "stat_time_hour"]);
        expect(
          z
            .object(
              collect("tiktok_ads", {}).find((t) => t.name === name)!.shape,
            )
            .safeParse(args).success,
        ).toBe(true);
        return {
          data: [
            {
              dimensions: {
                advertiser_id: "123",
                stat_time_hour: "2026-09-16 10:00:00",
              },
              metrics: { spend: "56.78" },
            },
          ],
        };
      },
      query("tiktok_ads"),
      "123",
      "2026-09-16",
      { timezone: "Europe/Paris", currency: "EUR" },
    );
    expect(result.rows[0]).toMatchObject({
      date: "2026-09-16",
      hour: "10:00",
      spend: 56.78,
    });
  });
  it("rejects missing hour and incompatible metrics before publishing a substituted report", async () => {
    await expect(
      extractSourceReport(
        async () => ({
          data: [{ spend: "5" }],
          reporting_context: { pagination_exhausted: true },
        }),
        query("meta_ads"),
        "123",
        "2026-09-16",
      ),
    ).rejects.toMatchObject({ code: "SOURCE_REPORT_FAILED" });
    await expect(
      extractSourceReport(
        async () => {
          throw Error("must not request");
        },
        { ...query("meta_ads"), metrics: ["reach"] },
        "123",
        "2026-09-16",
      ),
    ).rejects.toMatchObject({ code: "INVALID_FIELDS" });
  });
});
