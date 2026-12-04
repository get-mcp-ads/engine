import { afterEach, describe, expect, it, vi } from "vitest";
import { reportSchema } from "@get-mcp-ads/data";
import { NATIVE_REPORT_FIELDS } from "@get-mcp-ads/data/catalog";
import { extractSourceReport, type ReportCall } from "../src/data-reports";
import { z } from "zod";
import { collect } from "../src/registry";

const day = "2026-09-01";
const query = (source: string, account: string, extra: Record<string, unknown>) =>
  reportSchema.parse({ source, account_ids: [account], date_range: { start: day, end: day }, ...extra });
const viaTools = (source: string, config: Record<string, unknown>): ReportCall => async (name, args) => {
  const tool = collect(source as never, config as never).find((t) => t.name === name);
  if (!tool) throw new Error(`unknown tool ${name}`);
  const result = (await tool.handler(args)) as { isError?: boolean; content: { text: string }[] };
  const body = JSON.parse(result.content[0].text);
  if (result.isError) throw new Error(JSON.stringify(body));
  return body;
};
const shaped = (source: string, handlers: Record<string, (a: Record<string, unknown>) => unknown>, config: Record<string, unknown> = { environment: "sandbox", identityProvider: "Google", accessToken: "t", allowedAccounts: {} }) =>
  vi.fn(async (n: string, a: Record<string, unknown>) => {
    const tool = collect(source as never, config as never).find((t) => t.name === n);
    expect(tool, n).toBeDefined();
    const parsed = z.object(tool!.shape).strict().safeParse(a);
    expect(parsed.success, `${n}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
    if (!handlers[n]) throw new Error(`unexpected ${n}`);
    return handlers[n](a) as Record<string, unknown>;
  });
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
afterEach(() => vi.unstubAllGlobals());

describe("TikTok parent names and settings", () => {
  it("fills campaign and ad group names, statuses, budgets and schedule on ad rows in one batched pass per level", async () => {
    const paths: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = new URL(String(input)), path = url.pathname.replace(/.*\/v1\.3\//, "");
      paths.push(path);
      const fields = JSON.parse(url.searchParams.get("fields") ?? "[]");
      if (path === "report/integrated/get/")
        return json({ code: 0, data: { list: [
          { dimensions: { ad_id: "a1" }, metrics: { spend: "10" } },
          { dimensions: { ad_id: "a2" }, metrics: { spend: "5" } },
        ], page_info: { total_page: 1 } } });
      if (path === "ad/get/")
        return json({ code: 0, data: { list: [
          { ad_id: "a1", ad_name: "Ad one", adgroup_id: "g1", campaign_id: "c1", operation_status: "ENABLE", secondary_status: "AD_STATUS_DELIVERY_OK" },
          { ad_id: "a2", ad_name: "Ad two", adgroup_id: "g2", campaign_id: "c1", operation_status: "DISABLE" },
        ] } });
      if (path === "adgroup/get/") {
        expect(fields).toEqual(expect.arrayContaining(["budget", "schedule_start_time", "schedule_end_time"]));
        expect(JSON.parse(url.searchParams.get("filtering")!).adgroup_ids.sort()).toEqual(["g1", "g2"]);
        return json({ code: 0, data: { list: [
          { adgroup_id: "g1", adgroup_name: "Group one", campaign_id: "c1", operation_status: "ENABLE", budget: 20, budget_mode: "BUDGET_MODE_DAY", schedule_start_time: "2026-09-01 00:00:00", schedule_end_time: "2026-09-30 23:59:59" },
          { adgroup_id: "g2", adgroup_name: "Group two", campaign_id: "c1", operation_status: "DISABLE" },
        ] } });
      }
      if (path === "campaign/get/") {
        expect(JSON.parse(url.searchParams.get("filtering")!).campaign_ids).toEqual(["c1"]);
        return json({ code: 0, data: { list: [{ campaign_id: "c1", campaign_name: "Campaign", operation_status: "ENABLE", budget: 0, budget_mode: "BUDGET_MODE_INFINITE" }] } });
      }
      throw new Error(`unexpected ${path}`);
    }));
    const dimensions = ["ad_id", "ad_name", "campaign_name", "ad_group_name", "campaign_operation_status", "campaign_budget_mode", "adgroup_operation_status", "adgroup_budget", "adgroup_schedule_start_time", "adgroup_schedule_end_time", "ad_operation_status", "ad_secondary_status"];
    const r = await extractSourceReport(
      viaTools("tiktok_ads", { accessToken: "test-token" }),
      query("tiktok_ads", "123", { level: "ad", dimensions, metrics: ["spend"] }),
      "123", day, { currency: "EUR", timezone: "Europe/Paris" },
    );
    const byAd = Object.fromEntries(r.rows.map((row) => [row.ad_id, row]));
    expect(byAd.a1).toMatchObject({
      ad_name: "Ad one", campaign_name: "Campaign", ad_group_name: "Group one", campaign_operation_status: "ENABLE", campaign_budget_mode: "BUDGET_MODE_INFINITE",
      adgroup_operation_status: "ENABLE", adgroup_budget: "20", adgroup_schedule_start_time: "2026-09-01 00:00:00", adgroup_schedule_end_time: "2026-09-30 23:59:59",
      ad_operation_status: "ENABLE", ad_secondary_status: "AD_STATUS_DELIVERY_OK", spend: 10,
    });
    expect(byAd.a2).toMatchObject({ ad_group_name: "Group two", adgroup_operation_status: "DISABLE", adgroup_budget: null, campaign_name: "Campaign" });
    expect(paths.filter((p) => p !== "report/integrated/get/").sort()).toEqual(["ad/get/", "adgroup/get/", "campaign/get/"]);
    for (const key of dimensions.filter((d) => !["ad_id", "ad_name", "ad_group_name"].includes(d)))
      expect(NATIVE_REPORT_FIELDS.tiktok_ads.dimensions[key]?.description, key).toMatch(/Current setting|resolved/);
  });
  it("leaves ordinary ad-level reads without parent lookups", async () => {
    const paths: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const path = new URL(String(input)).pathname.replace(/.*\/v1\.3\//, "");
      paths.push(path);
      if (path === "report/integrated/get/") return json({ code: 0, data: { list: [{ dimensions: { ad_id: "a1" }, metrics: { spend: "1" } }], page_info: { total_page: 1 } } });
      return json({ code: 0, data: { list: [{ ad_id: "a1", ad_name: "Ad", adgroup_id: "g1", campaign_id: "c1" }] } });
    }));
    const r = await extractSourceReport(viaTools("tiktok_ads", { accessToken: "test-token" }), query("tiktok_ads", "123", { level: "ad", dimensions: ["ad_id", "ad_name"], metrics: ["spend"] }), "123", day, { currency: "EUR" });
    expect(r.rows[0]).toMatchObject({ ad_name: "Ad" });
    expect(paths).toEqual(["report/integrated/get/", "ad/get/"]);
  });
});

describe("X names, statuses and budgets", () => {
  const stats = (a: Record<string, unknown>) => ({
    data: String(a.entity_ids).split(",").map((id) => ({ id, id_data: [{ segment: null, metrics: { impressions: [7], billed_charge_local_micro: [1_000_000] } }] })),
  });
  const x = (handlers: Record<string, (a: Record<string, unknown>) => unknown>) =>
    shaped("x_ads", handlers, { accessToken: "t", allowedAccountIds: ["9xdemo"], scope: "ads.read" });
  const run = (call: ReportCall, extra: Record<string, unknown>) =>
    extractSourceReport(call, query("x_ads", "9xdemo", { metrics: ["impressions", "billed_charge_local_micro"], ...extra }), "9xdemo", day, { currency: "USD" });
  it("names promoted posts by their text and joins line item and campaign settings, also with entity_ids", async () => {
    const call = x({
      x_ads_list_promoted_posts: (a) => {
        expect(a.promoted_tweet_ids).toBe("p1,p2");
        return { data: [{ id: "p1", line_item_id: "l1", tweet_id: "2116092669047013719", entity_status: "ACTIVE", approval_status: "ACCEPTED" }, { id: "p2", line_item_id: "l1", tweet_id: "2116092680153550891", entity_status: "PAUSED" }], next_cursor: null };
      },
      x_ads_list_line_items: (a) => {
        expect(a.line_item_ids).toBe("l1");
        return { data: [{ id: "l1", name: "Group", campaign_id: "c1", entity_status: "PAUSED", start_time: "2026-09-01T00:00:00Z", end_time: null, total_budget_amount_local_micro: 50_000_000 }], next_cursor: null };
      },
      x_ads_list_campaigns: (a) => {
        expect(a.campaign_ids).toBe("c1");
        return { data: [{ id: "c1", name: "Launch", entity_status: "ACTIVE", daily_budget_amount_local_micro: 20_000_000 }], next_cursor: null };
      },
      x_ads_list_account_posts: (a) => {
        expect(a).toMatchObject({ tweet_ids: "2116092669047013719,2116092680153550891", tweet_type: "PUBLISHED", timeline_type: "ALL" });
        return { data: [{ id: 2116092669047013719, id_str: "2116092669047013719", full_text: "Spring sale is live" }, { id_str: "2116092680153550891", name: "Promo B", full_text: "Second post" }], next_cursor: null };
      },
      x_ads_get_account_stats: stats,
    });
    const dimensions = ["entity_id", "entity_name", "tweet_id", "post_text", "promoted_post_status", "promoted_post_approval_status", "line_item_name", "line_item_status", "campaign_id", "campaign_name", "campaign_status", "campaign_daily_budget_local_micro"];
    const r = await run(call, { level: "ad", entity_ids: ["p1", "p2"], dimensions });
    const byId = Object.fromEntries(r.rows.map((row) => [row.entity_id, row]));
    expect(byId.p1).toMatchObject({
      entity_name: "Spring sale is live", tweet_id: "2116092669047013719", post_text: "Spring sale is live", promoted_post_status: "ACTIVE", promoted_post_approval_status: "ACCEPTED",
      line_item_name: "Group", line_item_status: "PAUSED", campaign_id: "c1", campaign_name: "Launch", campaign_status: "ACTIVE", campaign_daily_budget_local_micro: "20000000", impressions: 7,
    });
    expect(byId.p2).toMatchObject({ entity_name: "Promo B", promoted_post_status: "PAUSED", campaign_name: "Launch" });
    expect(call.mock.calls.filter(([n]) => n !== "x_ads_get_account_stats").map(([n]) => n)).toEqual(["x_ads_list_promoted_posts", "x_ads_list_line_items", "x_ads_list_campaigns", "x_ads_list_account_posts"]);
    const schedule = await run(call, { level: "ad", entity_ids: ["p1", "p2"], dimensions: ["entity_id", "line_item_id", "line_item_start_time", "line_item_end_time", "line_item_total_budget_local_micro"] });
    expect(schedule.rows[0]).toMatchObject({ line_item_id: "l1", line_item_start_time: "2026-09-01T00:00:00Z", line_item_end_time: null, line_item_total_budget_local_micro: "50000000" });
  });
  it("names the account and entities passed by entity_ids at campaign level", async () => {
    const account = await run(x({ x_ads_list_ads_accounts: () => ({ data: [{ id: "9xdemo", name: "Corvel" }] }), x_ads_get_account_stats: stats }), { level: "account", dimensions: ["entity_id", "entity_name"], metrics: ["impressions"] });
    expect(account.rows[0]).toMatchObject({ entity_id: "9xdemo", entity_name: "Corvel" });
    const campaign = await run(x({ x_ads_list_campaigns: () => ({ data: [{ id: "c1", name: "Launch", entity_status: "PAUSED" }] }), x_ads_get_account_stats: stats }), { level: "campaign", entity_ids: ["c1"], dimensions: ["entity_id", "entity_name", "campaign_status"] });
    expect(campaign.rows[0]).toMatchObject({ entity_name: "Launch", campaign_status: "PAUSED" });
  });
  it("discovers line items with their names and only reads parents that are asked for", async () => {
    const call = x({ x_ads_list_line_items: () => ({ data: [{ id: "l1", name: "Group", campaign_id: "c1", entity_status: "ACTIVE" }], next_cursor: null }), x_ads_get_account_stats: stats });
    const r = await run(call, { level: "ad_group", dimensions: ["entity_id", "entity_name", "line_item_status", "campaign_id"] });
    expect(r.rows[0]).toMatchObject({ entity_name: "Group", line_item_status: "ACTIVE", campaign_id: "c1" });
    expect(call.mock.calls.map(([n]) => n)).toEqual(["x_ads_list_line_items", "x_ads_get_account_stats", "x_ads_get_account_stats"]);
    await expect(run(call, { level: "campaign", dimensions: ["entity_id", "line_item_name"] })).rejects.toMatchObject({ code: "INVALID_FIELDS" });
  });
});

describe("LinkedIn statuses, budgets and run schedules", () => {
  const li = (handlers: Record<string, (a: Record<string, unknown>) => unknown>) => shaped("linkedin_ads", handlers);
  const run = (call: ReportCall, extra: Record<string, unknown>) =>
    extractSourceReport(call, query("linkedin_ads", "1234567890", { metrics: ["impressions"], ...extra }), "1234567890", day, { currency: "EUR" });
  const report = (pivotValues: string[][]) => () => ({ rows: pivotValues.map((p) => ({ pivotValues: p, impressions: 5 })) });
  it("joins creative, campaign and campaign group settings on the creative pivot from one list each", async () => {
    const call = li({
      linkedin_run_statistics_report: report([["urn:li:sponsoredCreative:11"], ["urn:li:sponsoredCreative:12"]]),
      linkedin_get_creatives: (a) => {
        expect(a.intendedStatuses).toContain("ARCHIVED");
        return a.pageToken
          ? { creatives: [{ id: "urn:li:sponsoredCreative:12", campaign: "urn:li:sponsoredCampaign:9", intendedStatus: "PAUSED", isServing: false }], nextPageToken: null }
          : { creatives: [{ id: "urn:li:sponsoredCreative:11", campaign: "urn:li:sponsoredCampaign:9", intendedStatus: "ACTIVE", isServing: true, review: { status: "APPROVED" } }], nextPageToken: "p2" };
      },
      linkedin_get_campaigns: (a) => {
        expect(a.status).toContain("COMPLETED");
        return { campaigns: [{ id: 9, urn: "urn:li:sponsoredCampaign:9", name: "Q4 leads", status: "ACTIVE", dailyBudget: { amount: "50", currencyCode: "EUR" }, campaignGroup: "urn:li:sponsoredCampaignGroup:3", runSchedule: { start: "2026-09-01T00:00:00.000Z", end: null } }], nextPageToken: null };
      },
      linkedin_get_campaign_groups: () => ({ campaignGroups: [{ id: 3, urn: "urn:li:sponsoredCampaignGroup:3", name: "Brand", status: "PAUSED", totalBudget: { amount: "1000", currencyCode: "EUR" } }], nextPageToken: null }),
    });
    const dimensions = ["creative", "creative_status", "creative_serving", "creative_review_status", "campaign_name", "campaign_status", "campaign_daily_budget", "campaign_start", "campaign_end", "campaign_group_name", "campaign_group_status", "campaign_group_total_budget"];
    const r = await run(call, { level: "ad", dimensions });
    const byCreative = Object.fromEntries(r.rows.map((row) => [row.creative, row]));
    expect(byCreative["urn:li:sponsoredCreative:11"]).toMatchObject({
      creative_status: "ACTIVE", creative_serving: "true", creative_review_status: "APPROVED", campaign_name: "Q4 leads", campaign_status: "ACTIVE", campaign_daily_budget: "50",
      campaign_start: "2026-09-01T00:00:00.000Z", campaign_end: null, campaign_group_name: "Brand", campaign_group_status: "PAUSED", campaign_group_total_budget: "1000", impressions: 5,
    });
    expect(byCreative["urn:li:sponsoredCreative:12"]).toMatchObject({ creative_status: "PAUSED", creative_review_status: null, campaign_name: "Q4 leads" });
    expect(call.mock.calls.map(([n]) => n)).toEqual(["linkedin_run_statistics_report", "linkedin_get_creatives", "linkedin_get_creatives", "linkedin_get_campaigns", "linkedin_get_campaign_groups"]);
  });
  it("reads campaign settings with the default campaign pivot and refuses attributes without their pivot", async () => {
    const call = li({
      linkedin_run_statistics_report: (a) => {
        expect(a.pivots).toEqual(["CAMPAIGN"]);
        return report([["urn:li:sponsoredCampaign:9"]])();
      },
      linkedin_get_campaigns: () => ({ campaigns: [{ urn: "urn:li:sponsoredCampaign:9", name: "Q4 leads", status: "PAUSED" }], nextPageToken: null }),
    });
    expect((await run(call, { level: "campaign", dimensions: ["campaign_name", "campaign_status"] })).rows[0]).toMatchObject({ campaign_name: "Q4 leads", campaign_status: "PAUSED" });
    await expect(run(call, { level: "campaign", dimensions: ["campaign", "creative_status"] })).rejects.toMatchObject({ code: "INVALID_FIELDS" });
  });
});

describe("Snapchat names, statuses and budgets", () => {
  it("joins ad, ad squad and campaign settings on ad rows from one list per level", async () => {
    const account = "12345678-1234-4234-8234-123456789012";
    const call = shaped("snapchat_ads", Object.fromEntries(["snapchat_get_insights", "snapchat_get_ads", "snapchat_get_adsquads", "snapchat_get_campaigns"].map((n) => [n, (a: Record<string, unknown>) => answer(n, a)])));
    const answer = (n: string, a: Record<string, unknown>) => {
      if (n === "snapchat_get_insights")
        return { data: { total_stats: [{ total_stat: { breakdown_stats: { ad: [{ id: "ad1", stats: { spend: 1_000_000 } }, { id: "ad2", stats: { spend: 2_000_000 } }] } } }] } };
      if (n === "snapchat_get_ads")
        return a.cursor
          ? { ads: [{ sub_request_status: "SUCCESS", ad: { id: "ad2", name: "Ad two", status: "PAUSED", ad_squad_id: "sq1" } }], paging: {} }
          : { ads: [{ sub_request_status: "SUCCESS", ad: { id: "ad1", name: "Ad one", status: "ACTIVE", review_status: "APPROVED", ad_squad_id: "sq1" } }], paging: { next_link: `https://adsapi.snapchat.com/v1/adaccounts/${account}/ads?cursor=c2` } };
      if (n === "snapchat_get_adsquads")
        return { adsquads: [{ sub_request_status: "SUCCESS", adsquad: { id: "sq1", name: "Squad", status: "ACTIVE", campaign_id: "cp1", daily_budget_micro: 20_000_000, start_time: "2026-09-01T00:00:00.000Z" } }], paging: {} };
      if (n === "snapchat_get_campaigns")
        return { campaigns: [{ sub_request_status: "SUCCESS", campaign: { id: "cp1", name: "Launch", status: "PAUSED" } }], paging: {} };
      throw new Error(n);
    };
    const r = await extractSourceReport(call, query("snapchat_ads", account, { level: "ad", dimensions: ["ad", "ad_name", "ad_status", "ad_review_status", "adsquad_name", "adsquad_daily_budget_micro", "adsquad_start_time", "adsquad_end_time", "campaign_name", "campaign_status"], metrics: ["spend"] }), account, day, { timezone: "UTC", currency: "EUR" });
    const byAd = Object.fromEntries(r.rows.map((row) => [row.ad, row]));
    expect(byAd.ad1).toMatchObject({ ad_name: "Ad one", ad_status: "ACTIVE", ad_review_status: "APPROVED", adsquad_name: "Squad", adsquad_daily_budget_micro: "20000000", adsquad_start_time: "2026-09-01T00:00:00.000Z", adsquad_end_time: null, campaign_name: "Launch", campaign_status: "PAUSED", spend: 1000000 });
    expect(byAd.ad2).toMatchObject({ ad_name: "Ad two", ad_review_status: null, campaign_name: "Launch" });
    expect(call.mock.calls.map(([n]) => n)).toEqual(["snapchat_get_insights", "snapchat_get_ads", "snapchat_get_ads", "snapchat_get_adsquads", "snapchat_get_campaigns"]);
    await expect(extractSourceReport(call, query("snapchat_ads", account, { level: "campaign", dimensions: ["campaign", "adsquad_name"], metrics: ["spend"] }), account, day, { timezone: "UTC" })).rejects.toMatchObject({ code: "INVALID_FIELDS" });
  });
});
