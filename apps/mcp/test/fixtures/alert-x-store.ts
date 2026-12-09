import { vi } from "vitest";
import { parseNativeArguments } from "../../src/registry";
export function xFixture(
  patch: (name: string, body: any, args: any) => any = (n, b) => b,
) {
  return vi.fn(async (name: string, args: any): Promise<any> => {
    parseNativeArguments(name, args);
    const list = (data: any[]) => ({ data, next_cursor: null });
    const bodies: Record<string, any> = {
      x_ads_list_ads_accounts: list([{ id: "abc1", name: "Account" }]),
      x_ads_list_funding_instruments: list([
        { id: "f1", account_id: "abc1", currency: "EUR" },
      ]),
      x_ads_list_campaigns: list([
        { id: "cmp2", entity_status: "ACTIVE", currency: "EUR" },
      ]),
      x_ads_list_line_items: list([
        { id: "grp3", campaign_id: "cmp2", entity_status: "ACTIVE" },
      ]),
      x_ads_list_promoted_posts: list([
        {
          id: "ad4",
          line_item_id: "grp3",
          entity_status: "ACTIVE",
          tweet_id: "900000000000000001",
        },
      ]),
      x_ads_get_active_entities: {
        data: [
          {
            entity_id: "cmp2",
            activity_start_time: args.start_time,
            activity_end_time: args.end_time,
            placements: ["ALL_ON_TWITTER"],
          },
        ],
        request: {},
      },
      x_ads_get_account_stats: {
        time_series_length: 1,
        data: (args.entity_ids ?? "")
          .split(",")
          .map((id: string) => ({
            id,
            id_data: [
              {
                segment: null,
                metrics: {
                  ...(args.entity === "ACCOUNT"
                    ? {}
                    : { billed_charge_local_micro: [120000000] }),
                  impressions: [1000],
                  clicks: [40],
                  engagements: [100],
                  conversion_purchases: {
                    metric: [6],
                    post_engagement: [4],
                    post_view: [2],
                  },
                },
              },
            ],
          })),
      },
    };
    if (!bodies[name]) throw Error(name);
    return patch(name, bodies[name], args);
  });
}
export function appleFixture(
  patch: (name: string, body: any, args: any) => any = (n, b) => b,
) {
  return vi.fn(async (name: string, args: any): Promise<any> => {
    parseNativeArguments(name, args);
    const campaign = {
      id: 2,
      adAccountId: 1,
      name: "Campaign",
      status: "ENABLED",
    };
    const page = (list: any[], report = false) => ({
      result: report ? { rows: list } : list,
      pagination: {
        offset: args.offset ?? 0,
        pageSize: list.length,
        totalCount: list.length,
      },
    });
    const metadata =
      args.level === "adgroups"
        ? { ...campaign, id: 3, campaignId: 2 }
        : args.level === "ads"
          ? { ...campaign, id: -1, campaignId: 2, adGroupId: 3 }
          : campaign;
    const metrics = {
      localSpend: { amount: "120", currency: "EUR" },
      impressions: 1000,
      taps: 40,
      tapInstalls: 6,
      viewInstalls: 4,
      totalInstalls: 10,
    };
    const bodies: Record<string, any> = {
      apple_ads_get_account: {
        result: { id: 1, currency: "EUR", timezone: "Europe/Paris" },
      },
      apple_ads_get_campaigns: page([campaign]),
      apple_ads_get_campaign: campaign,
      apple_ads_get_adgroups: page([
        { id: 3, campaignId: 2, status: "ENABLED" },
      ]),
      apple_ads_get_report: page(
        [
          {
            metadata: {
              ...metadata,
              ...Object.fromEntries(
                (args.groupBy ?? []).map((k: string) => [k, "sample"]),
              ),
            },
            totalMetrics: metrics,
          },
        ],
        true,
      ),
    };
    if (!bodies[name]) throw Error(name);
    return patch(name, bodies[name], args);
  });
}
