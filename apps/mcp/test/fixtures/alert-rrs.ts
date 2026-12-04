import { vi } from "vitest";
import { parseNativeArguments } from "../../src/registry";
export const snapIds = [
  "10000000-0000-4000-8000-000000000001",
  "20000000-0000-4000-8000-000000000002",
  "30000000-0000-4000-8000-000000000003",
  "40000000-0000-4000-8000-000000000004",
];
export const rrsAccount = (s: string) =>
  s === "snapchat_ads"
    ? snapIds[0]
    : s === "rtb_house"
      ? "advertiser1"
      : "a2_account1";
export const rrsCampaign = (s: string) =>
  s === "snapchat_ads" ? snapIds[1] : s === "rtb_house" ? "campaign2" : "200";
export function rrsFixture(
  patch: (name: string, body: any, args: any) => any = (_n, b) => b,
) {
  return vi.fn(async (name: string, args: any): Promise<any> => {
    parseNativeArguments(name, args);
    const a = rrsAccount("reddit_ads"),
      page = (data: any[]) => ({ data, next_cursor: null, truncated: false });
    const wrap = (kind: string, rows: any[]) => ({
      request_status: "SUCCESS",
      paging: {},
      [kind + "s"]: rows.map((r) => ({
        sub_request_status: "SUCCESS",
        [kind]: r,
      })),
    });
    const stats = {
      spend: 120000000,
      impressions: 1000,
      swipes: 40,
      conversion_purchases: 6,
      conversion_purchases_value: 360000000,
      video_views: 500,
      view_completion: 250,
    };
    const snapType = args.breakdown ?? "account",
      sid =
        snapType === "campaign"
          ? snapIds[1]
          : snapType === "adsquad"
            ? snapIds[2]
            : snapType === "ad"
              ? snapIds[3]
              : snapIds[0];
    const report = {
      id: sid,
      granularity: "TOTAL",
      stats,
      ...(args.reportDimension
        ? {
            dimension_stats: [
              {
                ...stats,
                [args.reportDimension === "device_os"
                  ? "operating_system"
                  : args.reportDimension === "interest"
                    ? "interest_category_id"
                    : args.reportDimension === "age"
                      ? "age_bucket"
                      : args.reportDimension]: "sample",
              },
            ],
          }
        : {}),
    };
    const root = {
      id: snapIds[0],
      granularity: "TOTAL",
      finalized_data_end_time: "2026-10-01T00:00:00Z",
      ...(args.breakdown
        ? { breakdown_stats: { [args.breakdown]: [report] } }
        : { stats }),
    };
    const redditRow = {
      spend: 120000000,
      impressions: 1000,
      clicks: 40,
      conversion_purchase_clicks: 6,
      campaign_id: "200",
      ad_group_id: "300",
      ad_id: "400",
      ...Object.fromEntries(
        (args.breakdowns ?? [])
          .filter((k: string) => !k.endsWith("_ID"))
          .map((k: string) => [k.toLowerCase(), "sample"]),
      ),
    };
    const bodies: Record<string, any> = {
      rtb_house_get_advertiser: {
        hash: "advertiser1",
        name: "Account",
        status: "ACTIVE",
        currency: "EUR",
        features: { countConvention: { RTB: [{ value: "ATTRIBUTED" }] } },
      },
      rtb_house_get_campaigns: [
        { hash: "campaign2", name: "Campaign", status: "ACTIVE" },
      ],
      rtb_house_get_creatives: [{ hash: "creative4", status: "ACTIVE" }],
      rtb_house_get_insights: {
        advertiserId: "advertiser1",
        currency: "EUR",
        utcOffsetHours: 0,
        partial: false,
        truncated: false,
        unavailableMetrics: [],
        totalRows: 1,
        countConvention: args.countConvention ?? null,
        rows: [
          {
            subcampaign: "Campaign",
            subcampaignHash: "campaign2",
            creative: "creative4",
            campaignCost: 120,
            impsCount: 1000,
            clicksCount: 40,
            ctr: 0.04,
            ecpc: 3,
            ecpa: 20,
            roas: 3,
            ...Object.fromEntries(
              (args.groupBy ?? [])
                .filter(
                  (k: string) =>
                    !["advertiser", "subcampaign", "creative"].includes(k),
                )
                .map((k: string) => [k, "sample"]),
            ),
          },
        ],
      },
      reddit_health_check: {
        account: { id: a, currency: "EUR", name: "Account" },
      },
      reddit_get_campaigns: page([
        {
          id: "200",
          ad_account_id: a,
          configured_status: "ACTIVE",
          name: "Campaign",
        },
      ]),
      reddit_get_ad_groups: page([
        {
          id: "300",
          ad_account_id: a,
          campaign_id: "200",
          configured_status: "ACTIVE",
        },
      ]),
      reddit_get_ads: page([
        {
          id: "400",
          ad_account_id: a,
          ad_group_id: "300",
          configured_status: "ACTIVE",
        },
      ]),
      reddit_get_insights: {
        rows: [redditRow],
        next_cursor: null,
        truncated: false,
      },
      snapchat_health_check: {
        id: snapIds[0],
        name: "Account",
        currency: "EUR",
        timezone: "Europe/Paris",
      },
      snapchat_get_campaigns: wrap("campaign", [
        {
          id: snapIds[1],
          ad_account_id: snapIds[0],
          name: "Campaign",
          status: "ACTIVE",
        },
      ]),
      snapchat_get_adsquads: wrap("adsquad", [
        { id: snapIds[2], campaign_id: snapIds[1], status: "ACTIVE" },
      ]),
      snapchat_get_ads: wrap("ad", [
        { id: snapIds[3], ad_squad_id: snapIds[2], status: "ACTIVE" },
      ]),
      snapchat_get_insights: {
        data: {
          request_status: "SUCCESS",
          total_stats: [{ sub_request_status: "SUCCESS", total_stat: root }],
        },
      },
    };
    if (!bodies[name]) throw Error(name);
    return patch(name, bodies[name], args);
  });
}
