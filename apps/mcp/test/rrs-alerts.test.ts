import { expect, it } from "vitest";
import {
  alertConfigSchema,
  alertMetrics,
  RTB_CONVERSION_METRICS,
} from "@get-mcp-ads/data/alerts";
import { createAlertSourceReader } from "../src/alert-sources";
import { evaluateMetaScope } from "../src/alert-internal";
import { redditAlertValue } from "../src/alert-reddit";
import { snapAlertValue } from "../src/alert-snap";
import {
  rrsFixture,
  rrsAccount,
  rrsCampaign,
  snapIds,
} from "./fixtures/alert-rrs";
const sources = ["rtb_house", "reddit_ads", "snapchat_ads"];
const w = { since: "2026-09-01", until: "2026-09-07" };
const config = (source: string, extra: Record<string, unknown> = {}) =>
  alertConfigSchema.parse({
    source,
    name: "Fixture",
    account_id: rrsAccount(source),
    campaign_id: rrsCampaign(source),
    level: "campaign",
    metric: "spend",
    period: "last_7_complete_days",
    comparison: "above",
    threshold: 100,
    ...extra,
  });
for (const source of sources) {
  it.each(
    source === "rtb_house"
      ? ["account", "campaign", "ad"]
      : ["account", "campaign", "ad_group", "ad"],
  )(
    `evaluates ${source} %s with native schema and envelopes`,
    async (level) => {
      const c = config(source, {
        level,
        campaign_id: level === "account" ? undefined : rrsCampaign(source),
        ...(level === "ad_group"
          ? { ad_group_id: source === "snapchat_ads" ? snapIds[2] : "300" }
          : {}),
        ...(level === "ad"
          ? {
              ad_id:
                source === "snapchat_ads"
                  ? snapIds[3]
                  : source === "rtb_house"
                    ? "creative4"
                    : "400",
            }
          : {}),
      });
      const call = rrsFixture(),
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
      ).toMatchObject({ state: "breach", value: 120 });
      if (source === "reddit_ads" && level !== "account")
        expect(call).toHaveBeenLastCalledWith(
          "reddit_get_insights",
          expect.objectContaining({
            filter:
              level === "ad"
                ? "ad:id==400"
                : level === "ad_group"
                  ? "ad_group:id==300"
                  : "campaign:id==200",
            endsAt: "2026-09-07T00:00:00Z",
          }),
        );
      if (source === "snapchat_ads")
        expect(call).toHaveBeenLastCalledWith(
          "snapchat_get_insights",
          expect.objectContaining({
            startTime: "2026-08-31T22:00:00.000Z",
            endTime: "2026-09-07T22:00:00.000Z",
            granularity: "TOTAL",
            ...(level === "account" ? { fields: ["spend"] } : {}),
          }),
        );
    },
  );
  it(`excludes paused ${source} parents for all_active while allowing historical entity reads`, async () => {
    const c = config(source, {
      level: "ad",
      scope: "all_active",
      campaign_id: source === "rtb_house" ? rrsCampaign(source) : undefined,
    });
    const factory = () =>
      rrsFixture((n, b) => {
        if (n === "rtb_house_get_campaigns") b[0].status = "PAUSED";
        if (n === "reddit_get_campaigns")
          b.data[0].configured_status = "PAUSED";
        if (n === "snapchat_get_campaigns")
          b.campaigns[0].campaign.status = "PAUSED";
        return b;
      });
    const r = await createAlertSourceReader(factory(), c);
    expect((await r.read(w)).data).toEqual([]);
    const historical = await createAlertSourceReader(factory(), config(source));
    expect((await historical.read(w)).data[0].spend).toBe(120);
  });
  it.each(alertMetrics(source))(
    `validates ${source} catalogue metric %s`,
    (metric) => {
      expect(
        config(source, {
          metric,
          ...(source === "rtb_house" && RTB_CONVERSION_METRICS.includes(metric)
            ? { count_convention: "ATTRIBUTED" }
            : {}),
        }).metric,
      ).toBe(metric);
    },
  );
  it(`keeps empty complete ${source} reports insufficient`, async () => {
    const c = config(source),
      r = await createAlertSourceReader(
        rrsFixture((n, b) => {
          if (n === "rtb_house_get_insights") {
            b.rows = [];
            b.totalRows = 0;
          }
          if (n === "reddit_get_insights") b.rows = [];
          if (n === "snapchat_get_insights")
            b.data.total_stats[0].total_stat.breakdown_stats.campaign = [];
          return b;
        }),
        c,
      );
    expect(
      evaluateMetaScope(
        c,
        await r.read(w),
        undefined,
        { current: w },
        r.metadata,
        "2026-09-21T12:00:00Z",
      ).state,
    ).toBe("insufficient_data");
  });
  it.each(["duplicate", "foreign", "partial"])(
    `rejects ${source} %s totals`,
    async (kind) => {
      const r = await createAlertSourceReader(
        rrsFixture((n, b) => {
          if (n === "rtb_house_get_insights") {
            if (kind === "duplicate") {
              b.rows.push(b.rows[0]);
              b.totalRows++;
            }
            if (kind === "foreign") b.rows[0].subcampaignHash = "alien";
            if (kind === "partial") b.partial = true;
          }
          if (n === "reddit_get_insights") {
            if (kind === "duplicate") b.rows.push(b.rows[0]);
            if (kind === "foreign") b.rows[0].campaign_id = "alien";
            if (kind === "partial") b.truncated = true;
          }
          if (n === "snapchat_get_insights") {
            const root = b.data.total_stats[0].total_stat;
            if (kind === "duplicate")
              root.breakdown_stats.campaign.push(
                root.breakdown_stats.campaign[0],
              );
            if (kind === "foreign")
              root.breakdown_stats.campaign[0].id = snapIds[3];
            if (kind === "partial")
              root.breakdown_stats.campaign[0].split_results = [{}];
          }
          return b;
        }),
        config(source),
      );
      await expect(r.read(w)).rejects.toThrow();
    },
  );
}
it("RTB uses stable subcampaign hashes, explicit enabled attribution and native fractional rates", async () => {
  const c = config("rtb_house", { metric: "ctr" }),
    call = rrsFixture(),
    r = await createAlertSourceReader(call, c);
  expect((await r.read(w)).data[0]).toMatchObject({
    campaign_id: "campaign2",
    _alert_value: 0.04,
  });
  const conversion = await createAlertSourceReader(
    call,
    config("rtb_house", { metric: "cpa", count_convention: "ATTRIBUTED" }),
  );
  expect((await conversion.read(w)).data[0]._alert_value).toBe(20);
  expect(call).toHaveBeenLastCalledWith(
    "rtb_house_get_insights",
    expect.objectContaining({
      countConvention: "ATTRIBUTED",
      metrics: ["campaignCost", "ecpa"],
      groupBy: ["subcampaign"],
    }),
  );
  await expect(
    createAlertSourceReader(
      rrsFixture(),
      config("rtb_house", { metric: "cpa", count_convention: "POST_VIEW" }),
    ),
  ).rejects.toThrow(/convention/);
  const mismatch = await createAlertSourceReader(
    rrsFixture((n, b) => {
      if (n === "rtb_house_get_insights") b.countConvention = "POST_VIEW";
      return b;
    }),
    config("rtb_house", { metric: "cpa", count_convention: "ATTRIBUTED" }),
  );
  await expect(mismatch.read(w)).rejects.toThrow(/attribution/);
});
it("Reddit consumes all cursor pages before evaluating and rejects repeated cursors", async () => {
  const r = await createAlertSourceReader(
    rrsFixture((n, b, a) => {
      if (n === "reddit_get_insights") {
        b.rows[0].country = a.cursor ? "FR" : "US";
        b.next_cursor = a.cursor ? null : "second";
        b.truncated = !a.cursor;
      }
      return b;
    }),
    config("reddit_ads", { breakdowns: ["COUNTRY"] }),
  );
  expect((await r.read(w)).data).toHaveLength(2);
  const bad = await createAlertSourceReader(
    rrsFixture((n, b) => {
      if (n === "reddit_get_insights") {
        b.next_cursor = "same";
        b.truncated = true;
      }
      return b;
    }),
    config("reddit_ads"),
  );
  await expect(bad.read(w)).rejects.toThrow(/cursor/);
});
it("preserves null buckets, unavailable values and zero denominators; converts money once", async () => {
  expect(redditAlertValue("spend", { spend: 120000000 })).toBe(120);
  expect(redditAlertValue("SPEND", { spend: 120000000 })).toBe(120000000);
  expect(redditAlertValue("ctr", { clicks: 4, impressions: 100 })).toBe(4);
  expect(redditAlertValue("cpc", { spend: 120, clicks: 0 })).toBeNull();
  expect(redditAlertValue("spend", { spend: null })).toBeNull();
  expect(
    snapAlertValue("roas", {
      spend: 120000000,
      conversion_purchases_value: 360000000,
    }),
  ).toBe(3);
  expect(snapAlertValue("cpc", { spend: 100, swipes: 0 })).toBeNull();
  expect(snapAlertValue("spend", {})).toBeNull();
  const r = await createAlertSourceReader(
    rrsFixture((n, b) => {
      if (n === "reddit_get_insights") b.rows[0].country = null;
      return b;
    }),
    config("reddit_ads", { breakdowns: ["COUNTRY"] }),
  );
  expect((await r.read(w)).data[0].COUNTRY).toBeNull();
});
it("Snap account ratios use complete campaign sums rather than averages", async () => {
  const extra = "50000000-0000-4000-8000-000000000005";
  const call = rrsFixture((n, b) => {
    if (n === "snapchat_get_campaigns")
      b.campaigns.push({
        sub_request_status: "SUCCESS",
        campaign: { ...b.campaigns[0].campaign, id: extra, status: "PAUSED" },
      });
    if (n === "snapchat_get_insights")
      b.data.total_stats[0].total_stat.breakdown_stats.campaign.push({
        id: extra,
        granularity: "TOTAL",
        stats: { spend: 80000000, swipes: 10 },
      });
    return b;
  });
  const r = await createAlertSourceReader(
    call,
    config("snapchat_ads", {
      level: "account",
      campaign_id: undefined,
      metric: "cpc",
    }),
  );
  expect((await r.read(w)).data[0]).toMatchObject({
    spend: 200,
    _alert_value: 4,
  });
  expect(call).toHaveBeenLastCalledWith(
    "snapchat_get_insights",
    expect.objectContaining({
      breakdown: "campaign",
      fields: ["spend", "swipes"],
    }),
  );
});
it.each(["country", "os", "age", "lifestyle_category"])(
  "reads Snap %s native dimension totals",
  async (dim) => {
    const r = await createAlertSourceReader(
      rrsFixture(),
      config("snapchat_ads", { breakdowns: [dim], metric: "ctr" }),
    );
    expect((await r.read(w)).data[0]).toMatchObject({
      [dim]: "sample",
      _alert_value: 4,
    });
  },
);
it("Snap refuses incomplete finalized delivery windows and foreign cursor origins", async () => {
  const c = config("snapchat_ads");
  const r = await createAlertSourceReader(
    rrsFixture((n, b) => {
      if (n === "snapchat_get_insights")
        b.data.total_stats[0].total_stat.finalized_data_end_time =
          "2026-09-07T12:00:00Z";
      return b;
    }),
    c,
  );
  await expect(r.read(w)).rejects.toThrow(/finalized/);
  await expect(
    createAlertSourceReader(
      rrsFixture((n, b) => {
        if (n === "snapchat_get_campaigns")
          b.paging.next_link =
            "https://evil.example/v1/adaccounts/" +
            snapIds[0] +
            "/campaigns?cursor=x";
        return b;
      }),
      c,
    ),
  ).rejects.toThrow(/scope/);
});
it("rejects incompatible source level, attribution, identity and dimension combinations", () => {
  for (const [source, extra] of [
    ["rtb_house", { level: "ad_group", ad_group_id: "group3" }],
    ["rtb_house", { metric: "roas" }],
    ["rtb_house", { level: "ad", campaign_id: undefined, ad_id: "creative4" }],
    [
      "rtb_house",
      {
        level: "ad",
        ad_id: "creative4",
        breakdowns: ["country", "deviceType", "userSegment"],
      },
    ],
    ["reddit_ads", { count_convention: "ATTRIBUTED" }],
    ["reddit_ads", { breakdowns: ["COUNTRY", "KEYWORD"] }],
    ["reddit_ads", { breakdowns: ["INTEREST", "LANGUAGE"] }],
    ["reddit_ads", { breakdowns: ["COUNTRY", "REGION", "GENDER"] }],
    ["snapchat_ads", { breakdowns: ["country", "gender"] }],
    ["snapchat_ads", { account_id: "123" }],
  ] as const)
    expect(() => config(source, extra)).toThrow();
});

it('keeps native export fields and alert calculations separate across merged releases',async()=>{
 const {NATIVE_REPORT_FIELDS,NATIVE_ALERT_FIELDS,REPORT_CATALOG}=await import('@get-mcp-ads/data/catalog');
 expect(NATIVE_REPORT_FIELDS.snapchat_ads.metrics.spend.format).toBe('micro_currency');
 expect(NATIVE_ALERT_FIELDS.snapchat_ads.metrics.spend.format).toBe('currency');
 expect(NATIVE_REPORT_FIELDS.reddit_ads.metrics.cpc).toBeUndefined();
 expect(NATIVE_ALERT_FIELDS.reddit_ads.metrics.cpc.requiredFields).toEqual(['SPEND','CLICKS']);
 expect(Object.keys(REPORT_CATALOG)).toHaveLength(17);
 expect(alertMetrics('x_ads')).toHaveLength(79);
 expect(alertMetrics('apple_ads')).toHaveLength(28);
 expect(alertMetrics('snapchat_ads')).toHaveLength(18);
});
