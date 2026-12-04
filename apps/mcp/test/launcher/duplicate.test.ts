import { describe, expect, it, vi } from "vitest";
import { executeLaunch, launchView, type ExecuteTool } from "../../src/launcher/engine";
import { launcherWorkspace } from "../../src/launcher/workspace";
import { memoryStore, metaPlan } from "./fixtures";
import { collect } from "../../src/registry";
import { groupTikTokAds, tiktokDuplicatePlan } from "../../src/launcher/duplicate";

const output = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
const env = { LAUNCHER_MODE: "production" };
const account = { orgId: "x", clerkUserId: "u", plan: "enterprise" as const, orgCreatedAt: "2026-01-01", dev: true };

function metaAccount(options: { adsPages?: boolean } = {}) {
  let next = 900;
  const writes: { name: string; args: Record<string, unknown> }[] = [];
  const call = vi.fn<ExecuteTool>(async (name, args) => {
    switch (name) {
      case "meta_get_campaigns": return output({ data: [{ id: "100", name: "Other" }, { id: "200", name: "Summer sale", status: "ACTIVE" }] });
      case "meta_get_account_details": return output({ id: "act_123", currency: "EUR" });
      case "meta_get_campaign_structure": return output(args.campaignId === "150" ? { campaign: { id: "150", status: "ARCHIVED", effective_status: "ARCHIVED" }, adsets: [], ads: [] } : {});
      case "meta_get_adset_configuration": if (args.adSetId !== "350") throw new Error(`Ad set ${args.adSetId} is not in the selected account.`); return output({ adset: { id: "350" } });
      case "meta_get_adsets": return output({ data: [{ id: "300", name: "FR broad", status: "ACTIVE" }, { id: "301", name: "FR retargeting", status: "PAUSED" }, { id: "302", name: "Old", status: "DELETED" }] });
      case "meta_get_ads":
        if (args.adSetId === "300" && options.adsPages && !args.cursor) return output({ data: [{ id: "500", name: "Video A", status: "ACTIVE", creative: { object_story_spec: { video_data: {} } } }], paging: { next: "https://next", cursors: { after: "c1" } } });
        if (args.adSetId === "300") return output({ data: [...(options.adsPages ? [] : [{ id: "500", name: "Video A", status: "ACTIVE", creative: { object_story_spec: { video_data: {} } } }]), { id: "501", name: "Carousel B", status: "PAUSED", creative: { object_story_spec: { link_data: { child_attachments: [{}, {}] } } } }] });
        return output({ data: [{ id: "502", name: "Image C", status: "ACTIVE", creative: { object_story_spec: { link_data: { image_hash: "h" } } } }] });
    }
    if (!args.confirm) return output({ applied: false });
    writes.push({ name, args });
    const id = String(++next);
    const result = name === "meta_copy_campaign" ? { copied_campaign_id: id } : name === "meta_duplicate_adset" ? { copied_adset_id: id } : name === "meta_copy_ad" ? { copied_ad_id: id } : { success: true };
    return output({ applied: true, action: name, result, verification: { id, status: "PAUSED", account_id: "123", confirmed: true } });
  });
  return { call, writes };
}

const deps = (store: any, call: ExecuteTool) => ({ store, env, account, accessible: vi.fn(async () => {}), call });

describe("prepare_campaign_duplicate (Meta)", () => {
  it("reads the live campaign, proposes a paused copy and creates it one object at a time with the copied IDs", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = metaAccount();
    const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", campaignId: "200", name: "Summer sale copy" }, deps(store, call));
    expect(draft.status).toBe("draft");
    expect(writes).toHaveLength(0);
    const steps = draft.targets[0].steps;
    expect(steps.map((s: any) => s.tool)).toEqual(["meta_copy_campaign", "meta_rename_campaign", "meta_duplicate_adset", "meta_copy_ad", "meta_copy_ad", "meta_duplicate_adset", "meta_copy_ad"]);
    expect(draft.targets[0].currency).toBe("EUR");
    expect(draft.targets[0].formats.sort()).toEqual(["carousel", "image", "video"]);
    expect(draft.brief).toContain("2 ad sets and 3 ads");

    let launch = await store.approve(await store.read(draft.id));
    for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env, async () => {})).launch;
    expect(launchView(launch).status).toBe("created_paused");
    expect(writes.map(w => [w.name, w.name === "meta_duplicate_adset" ? w.args.adSetId : w.args.campaignId ?? w.args.adSetId])).toEqual([
      ["meta_copy_campaign", "200"], ["meta_rename_campaign", "901"],
      ["meta_duplicate_adset", "300"], ["meta_copy_ad", "903"], ["meta_copy_ad", "903"],
      ["meta_duplicate_adset", "301"], ["meta_copy_ad", "906"],
    ]);
    expect(writes[1].args.name).toBe("Summer sale copy");
    expect(writes.filter(w => w.name === "meta_duplicate_adset").every(w => w.args.campaignId === "901" && w.args.recreateIfRefused === true)).toBe(true);
    expect(writes.every(w => w.args.adAccountId === "act_123" && w.args.confirm === true)).toBe(true);
    const again = (await executeLaunch(launch, store, call, env, async () => {})).launch;
    expect(launchView(again).status).toBe("created_paused");
    expect(writes).toHaveLength(7);
  });

  it("copies only the chosen ad sets, optionally without ads, and follows every page of ads", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = metaAccount({ adsPages: true });
    const only: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", campaignId: "200", name: "Copy", adSetIds: ["300"] }, deps(store, call));
    expect(only.targets[0].steps.filter((s: any) => s.tool === "meta_copy_ad").map((s: any) => s.arguments.adId)).toEqual(["500", "501"]);
    const bare: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", campaignId: "200", name: "Copy", includeAds: false }, deps(store, call));
    expect(bare.targets[0].steps.map((s: any) => s.tool)).toEqual(["meta_copy_campaign", "meta_rename_campaign", "meta_duplicate_adset", "meta_duplicate_adset"]);
    expect(bare.brief).toContain("without their ads");
  });

  it("refuses a campaign of another account, unknown ad sets, and replays the same request without reading again", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = metaAccount();
    await expect(launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", campaignId: "999", name: "Copy" }, deps(store, call))).rejects.toThrow("not in the selected Meta account");
    await expect(launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", campaignId: "150", name: "Copy" }, deps(store, call))).rejects.toThrow("Campaign 150 is archived in Meta");
    await expect(launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", campaignId: "200", name: "Copy", adSetIds: ["777"] }, deps(store, call))).rejects.toThrow("777");
    const requestId = crypto.randomUUID(), args = { requestId, platform: "meta_ads", accountId: "act_123", campaignId: "200", name: "Copy" };
    const first: any = await launcherWorkspace("prepare_campaign_duplicate", args, deps(store, call));
    const reads = call.mock.calls.length;
    const second: any = await launcherWorkspace("prepare_campaign_duplicate", args, deps(store, call));
    expect(second.id).toBe(first.id);
    expect(call.mock.calls.length).toBe(reads);
  });
});

describe("prepare_campaign_duplicate (Meta) at the ad set and ad levels", () => {
  const run = async (store: any, call: ExecuteTool, id: string) => {
    let launch = await store.approve(await store.read(id));
    for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env, async () => {})).launch;
    return launch;
  };
  it("copies an ad set with its ads into another campaign of the account, under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = metaAccount();
    const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", level: "adset", campaignId: "200", adSetIds: ["301"], intoCampaignId: "100", name: "FR retargeting T1" }, deps(store, call));
    expect(draft.targets[0].steps.map((s: any) => s.tool)).toEqual(["meta_duplicate_adset", "meta_rename_adset", "meta_copy_ad"]);
    expect(draft.title).toBe("Copy of FR retargeting T1 from Summer sale");
    expect(draft.brief).toContain("1 ad set and 1 ad, into campaign 100");
    expect(launchView(await run(store, call, draft.id)).status).toBe("created_paused");
    expect(writes.map(w => [w.name, w.args.campaignId ?? w.args.adSetId, w.args.name ?? null])).toEqual([
      ["meta_duplicate_adset", "100", null], ["meta_rename_adset", "901", "FR retargeting T1"], ["meta_copy_ad", "901", null],
    ]);
    expect(writes[2].args.adId).toBe("502");
  });
  it("copies ad sets into their own campaign without their ads, keeping their names", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = metaAccount();
    const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", level: "adset", campaignId: "200", adSetIds: ["300", "301"], includeAds: false }, deps(store, call));
    expect(draft.targets[0].steps.map((s: any) => [s.tool, s.arguments.campaignId, s.arguments.keepName])).toEqual([["meta_duplicate_adset", "200", true], ["meta_duplicate_adset", "200", true]]);
    expect(draft.brief).toContain("2 ad sets, without their ads, into the same campaign");
  });
  it("copies ads into another ad set, and one ad under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = metaAccount();
    const two: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", level: "ad", campaignId: "200", adSetIds: ["300"], adIds: ["501", "500"], intoAdSetId: "350" }, deps(store, call));
    expect(two.targets[0].steps.map((s: any) => [s.tool, s.arguments.adId, s.arguments.adSetId])).toEqual([["meta_copy_ad", "501", "350"], ["meta_copy_ad", "500", "350"]]);
    expect(two.targets[0].formats.sort()).toEqual(["carousel", "video"]);
    const one: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", level: "ad", campaignId: "200", adSetIds: ["301"], adIds: ["502"], name: "Image C v2" }, deps(store, call));
    expect(one.targets[0].steps.map((s: any) => s.tool)).toEqual(["meta_copy_ad", "meta_rename_ad"]);
    await run(store, call, one.id);
    expect(writes.map(w => [w.name, w.args.adSetId ?? w.args.adId, w.args.name ?? null])).toEqual([["meta_copy_ad", "301", null], ["meta_rename_ad", "901", "Image C v2"]]);
  });
  it("takes a media plan's dates and budget, and its own new campaign or ad set as the receiving parent", async () => {
    const { metaDuplicatePlan } = await import("../../src/launcher/duplicate");
    const { call } = metaAccount();
    const into = { $ref: "c3#/result/id", sample: "1" };
    const sets = await metaDuplicatePlan({ platform: "meta_ads", accountId: "act_123", level: "adset", campaignId: "200", adSetIds: ["300", "301"], includeAds: false, intoRef: into, overrides: { start: "2027-01-04T00:00:00+01:00", end: "2027-03-28T23:59:59+02:00", dailyBudget: 25, budgetOn: "adsets" } }, call);
    const steps = sets.targets[0].steps;
    expect(steps.map(s => s.tool)).toEqual(["meta_duplicate_adset", "meta_update_adset_budget", "meta_duplicate_adset", "meta_update_adset_budget"]);
    expect(steps[0].arguments).toMatchObject({ campaignId: into, startTime: "2027-01-04T00:00:00+01:00", endTime: "2027-03-28T23:59:59+02:00" });
    expect(steps[1].arguments).toMatchObject({ currency: "EUR", dailyBudget: 12.5, adSetId: { $ref: "adset_1#/result/copied_adset_id" } });
    expect(sets.brief).toContain("into a campaign of this proposal");
    expect(call.mock.calls.some(([n]) => n === "meta_get_adset_configuration")).toBe(false);
    const camp = await metaDuplicatePlan({ platform: "meta_ads", accountId: "act_123", campaignId: "200", name: "T1 copy", adSetIds: ["300"], includeAds: false, overrides: { lifetimeBudget: 900, budgetOn: "campaign" } }, call);
    expect(camp.targets[0].steps.map(s => [s.tool, s.arguments.lifetimeBudget ?? null])).toEqual([["meta_copy_campaign", null], ["meta_rename_campaign", null], ["meta_update_campaign_budget", 900], ["meta_duplicate_adset", null]]);
    const ads = await metaDuplicatePlan({ platform: "meta_ads", accountId: "act_123", level: "ad", campaignId: "200", adSetIds: ["300"], adIds: ["500"], intoRef: { $ref: "c3s0#/result/id", sample: "1" }, includeAds: true }, call);
    expect(ads.targets[0].steps[0].arguments.adSetId).toEqual({ $ref: "c3s0#/result/id", sample: "1" });
    await expect(metaDuplicatePlan({ platform: "meta_ads", accountId: "act_123", campaignId: "200", name: "X", includeAds: true, intoRef: into }, call)).rejects.toThrow("belong to the adset and ad levels");
  });
  it("refuses what is not in the account or not where the request says, before any write", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = metaAccount();
    const ask = (args: Record<string, unknown>) => launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", campaignId: "200", ...args }, deps(store, call));
    await expect(ask({ level: "adset", adSetIds: ["301"], intoCampaignId: "999" })).rejects.toThrow("Campaign 999 is not in the selected Meta account");
    await expect(ask({ level: "adset", adSetIds: ["300", "301"], name: "One name" })).rejects.toThrow("renames one copied ad set");
    await expect(ask({ level: "ad", adSetIds: ["300"], adIds: ["502"] })).rejects.toThrow("Ads 502 are not in ad set 300");
    await expect(ask({ level: "ad", adSetIds: ["300"], adIds: ["500"], intoAdSetId: "999" })).rejects.toThrow("Ad set 999 is not in the selected account");
    await expect(ask({ level: "ad", adSetIds: ["300", "301"], adIds: ["500"] })).rejects.toThrow("one ad set holding the ads");
    await expect(ask({ level: "campaign" })).rejects.toThrow("name of the new campaign");
    expect(writes).toHaveLength(0);
  });
});

function tiktokAccount() {
  let next = 9000;
  const writes: { name: string; args: Record<string, any> }[] = [];
  const list = (rows: unknown[]) => output({ data: { list: rows, page_info: { page: 1, total_page: 1 } }, endpoint: "x", method: "GET", readOnly: true });
  const classic = (id: string, campaign: string, name: string, extra: Record<string, unknown> = {}) => ({ adgroup_id: id, campaign_id: campaign, adgroup_name: name, placement_type: "PLACEMENT_TYPE_NORMAL", placements: ["PLACEMENT_TIKTOK"], location_ids: ["3017382"], budget_mode: "BUDGET_MODE_DAY", budget: 30, schedule_type: "SCHEDULE_START_END", schedule_start_time: "2099-01-10 00:00:00", schedule_end_time: "2099-01-20 00:00:00", optimization_goal: "CLICK", billing_event: "CPC", bid_type: "BID_TYPE_NO_BID", pacing: "PACING_MODE_SMOOTH", operation_status: "ENABLE", ...extra });
  const call = vi.fn<ExecuteTool>(async (name, args: any) => {
    if (name === "tiktok_get_read_endpoint") {
      const { endpoint, parameters } = args, f = parameters.filtering ?? {};
      const match = (rows: Record<string, unknown>[]) => list(rows.filter(r => (!f.campaign_ids || f.campaign_ids.includes(r.campaign_id)) && (!f.adgroup_ids || f.adgroup_ids.includes(r.adgroup_id))));
      if (endpoint === "advertiser/info") return list([{ advertiser_id: "456", currency: "EUR" }]);
      if (endpoint === "smart_plus/campaign/get") return match([
        { campaign_id: "800", advertiser_id: "456", campaign_name: "Smart", objective_type: "WEB_CONVERSIONS", sales_destination: "WEBSITE", budget_optimize_on: true, budget_mode: "BUDGET_MODE_DYNAMIC_DAILY_BUDGET", budget: 50, operation_status: "ENABLE", create_time: "2026-01-01 00:00:00" },
        { campaign_id: "801", advertiser_id: "456", campaign_name: "Smart ABO", objective_type: "WEB_CONVERSIONS", sales_destination: "WEBSITE", catalog_enabled: false, budget_optimize_on: false, budget_mode: "BUDGET_MODE_INFINITE", budget: 0, operation_status: "DISABLE" },
      ]);
      if (endpoint === "campaign/get") return match([
        { campaign_id: "700", advertiser_id: "456", campaign_name: "Spring", objective_type: "TRAFFIC", budget_mode: "BUDGET_MODE_INFINITE", budget: 0, roas_bid: 0, rta_bid_enabled: false, is_search_campaign: false, operation_status: "ENABLE", secondary_status: "CAMPAIGN_STATUS_ENABLE", modify_time: "2026-02-01 00:00:00" },
        { campaign_id: "702", advertiser_id: "456", campaign_name: "Summer", objective_type: "TRAFFIC", budget_mode: "BUDGET_MODE_INFINITE", budget: 0, operation_status: "DISABLE" },
        { campaign_id: "703", advertiser_id: "456", campaign_name: "Reach", objective_type: "REACH", budget_mode: "BUDGET_MODE_INFINITE", budget: 0, operation_status: "DISABLE" },
        { campaign_id: "704", advertiser_id: "456", campaign_name: "CBO", objective_type: "TRAFFIC", budget_optimize_on: true, budget_mode: "BUDGET_MODE_DAY", budget: 100, operation_status: "DISABLE" },
        { campaign_id: "705", advertiser_id: "456", campaign_name: "Autumn", objective_type: "TRAFFIC", budget_mode: "BUDGET_MODE_INFINITE", budget: 0, operation_status: "DISABLE" },
      ]);
      if (endpoint === "adgroup/get") return match([
        { adgroup_id: "710", campaign_id: "700", adgroup_name: "FR 18-34", placement_type: "PLACEMENT_TYPE_NORMAL", placements: ["PLACEMENT_TIKTOK"], location_ids: ["3017382"], age_groups: ["AGE_18_24", "AGE_25_34"], budget_mode: "BUDGET_MODE_DAY", budget: 20, schedule_type: "SCHEDULE_START_END", schedule_start_time: "2026-01-10 00:00:00", schedule_end_time: "2026-01-20 00:00:00", optimization_goal: "CLICK", billing_event: "CPC", bid_type: "BID_TYPE_NO_BID", bid_price: 0, pacing: "PACING_MODE_SMOOTH", operation_status: "ENABLE", secondary_status: "ADGROUP_STATUS_DELIVERY_OK", create_time: "2026-01-09 00:00:00" },
        { adgroup_id: "711", campaign_id: "700", adgroup_name: "Gone", secondary_status: "ADGROUP_STATUS_DELETE" },
        classic("712", "702", "Summer FR"), classic("713", "703", "Reach FR", { optimization_goal: "REACH", billing_event: "CPM" }), classic("714", "705", "Autumn A"), classic("715", "705", "Autumn B"),
      ]);
      if (endpoint === "smart_plus/adgroup/get") return match([
        { adgroup_id: "810", campaign_id: "800", adgroup_name: "Smart group", promotion_type: "WEBSITE", product_source: "CATALOG", catalog_id: "c7", catalog_authorized_bc_id: "bc7", optimization_goal: "CONVERT", billing_event: "OCPM", pixel_id: "55", optimization_event: "SHOPPING", targeting_spec: { location_ids: ["3017382"] }, schedule_type: "SCHEDULE_FROM_NOW", schedule_start_time: "2099-01-01 00:00:00", operation_status: "ENABLE" },
        { adgroup_id: "811", campaign_id: "801", adgroup_name: "Smart ABO group", promotion_type: "WEBSITE", optimization_goal: "CONVERT", billing_event: "OCPM", pixel_id: "55", optimization_event: "SHOPPING", targeting_spec: { location_ids: ["3017382"] }, budget_mode: "BUDGET_MODE_DYNAMIC_DAILY_BUDGET", budget: 30, schedule_type: "SCHEDULE_FROM_NOW", schedule_start_time: "2099-01-01 00:00:00", operation_status: "ENABLE" },
      ]);
      if (endpoint === "ad/get") return match([
        { ad_id: "720", adgroup_id: "710", ad_name: "Video", ad_format: "SINGLE_VIDEO", video_id: "v1", ad_text: "Hello", call_to_action: "LEARN_MORE", landing_page_url: "https://example.com", identity_id: "id1", identity_type: "CUSTOMIZED_USER", tracking_pixel_id: "0", fallback_type: "UNSET", operation_status: "ENABLE", create_time: "x" },
        { ad_id: "721", adgroup_id: "710", ad_name: "Spark", ad_format: "SINGLE_VIDEO", tiktok_item_id: "post1", identity_id: "id2", identity_type: "TT_USER", call_to_action: "SHOP_NOW", landing_page_url: "https://example.com", operation_status: "DISABLE" },
        { ad_id: "722", adgroup_id: "710", ad_name: "Catalog", ad_format: "SINGLE_VIDEO", catalog_id: "c1", product_set_id: "p1" },
      ]);
      if (endpoint === "smart_plus/ad/get") return match([{ smart_plus_ad_id: "820", adgroup_id: "810", ad_name: "Smart ad", creative_list: [{ creative_info: { ad_format: "SINGLE_VIDEO", video_info: { video_id: "v9" }, image_info: [{ web_uri: "cover9" }], identity_id: "id1", identity_type: "CUSTOMIZED_USER" } }], ad_text_list: [{ ad_text: "Hi" }], landing_page_url_list: [{ landing_page_url: "https://example.com" }], ad_configuration: { dark_post_status: "ON", creative_auto_add_toggle: false, creative_auto_enhancement_strategy_list: [], product_set_id: "0", product_specific_type: "UNSET", product_info_enabled: "NON_CATALOG", identity_type: "BC_AUTH_TT", identity_id: "id1", identity_authorized_bc_id: "7215" }, operation_status: "ENABLE" },
        { smart_plus_ad_id: "821", adgroup_id: "810", ad_name: "Smart catalog", creative_list: [{ creative_info: { ad_format: "SINGLE_VIDEO", video_info: { video_id: "v8" }, image_info: [{ web_uri: "cover8" }] } }, { creative_info: { ad_format: "CATALOG_CAROUSEL", music_info: { music_id: "m1" } } }], ad_configuration: { product_info_enabled: "CATALOG", catalog_creative_toggle: true, product_specific_type: "ALL" }, operation_status: "DISABLE" }]);
      return list([]);
    }
    if (!args.confirm) return output({ applied: false });
    writes.push({ name, args });
    const id = String(++next);
    return output({ applied: true, action: name, result: /campaign/.test(name) ? { campaign_id: id } : /adgroup/.test(name) ? { adgroup_id: id } : { ad_ids: (args.configuration?.creatives ?? [0]).map((_: unknown, k: number) => `${id}${k || ""}`), smart_plus_ad_id: id }, verification: { confirmed: true } });
  });
  return { call, writes };
}

describe("prepare_campaign_duplicate (TikTok)", () => {
  it("recreates a classic campaign from its own settings, moves a started schedule forward and leaves catalog ads out", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-28T12:00:00Z"));
    try {
      const { store } = await memoryStore(metaPlan());
      const { call, writes } = tiktokAccount();
      const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "tiktok_ads", accountId: "456", campaignId: "700", name: "Spring copy" }, deps(store, call));
      const steps = draft.targets[0].steps;
      expect(steps.map((s: any) => s.tool)).toEqual(["tiktok_create_campaign_advanced", "tiktok_create_adgroup", "tiktok_create_ads"]);
      expect(steps[2].arguments.configuration.creatives.map((c: any) => c.ad_name)).toEqual(["Video", "Spark"]);
      expect(draft.brief).toContain("Catalog ads not copied: Catalog");
      const [campaign, group, video] = steps.map((s: any) => s.arguments);
      expect(campaign.configuration).toEqual({ campaign_name: "Spring copy", objective_type: "TRAFFIC", budget_mode: "BUDGET_MODE_INFINITE" });
      expect(group.currency).toBe("EUR");
      expect(group.configuration).toMatchObject({ adgroup_name: "FR 18-34", location_ids: ["3017382"], budget: 20, schedule_start_time: "2026-10-28 12:30:00", schedule_end_time: "2026-11-07 12:30:00" });
      expect(group.configuration).not.toHaveProperty("operation_status");
      expect(group.configuration).not.toHaveProperty("create_time");
      expect(group.configuration).not.toHaveProperty("bid_price");
      expect(video.configuration.creatives[0]).toEqual({ ad_name: "Video", ad_format: "SINGLE_VIDEO", video_id: "v1", ad_text: "Hello", call_to_action: "LEARN_MORE", landing_page_url: "https://example.com", identity_id: "id1", identity_type: "CUSTOMIZED_USER" });
      expect(draft.targets[0].formats.sort()).toEqual(["existing_post", "video"]);

      let launch = await store.approve(await store.read(draft.id));
      for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env, async () => {})).launch;
      expect(launchView(launch).status).toBe("created_paused");
      expect(writes[1].args.configuration.campaign_id).toBe("9001");
      expect(writes.slice(2).every(w => w.args.configuration.adgroup_id === "9002")).toBe(true);
      expect(writes.every(w => w.args.advertiserId === "456")).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("recreates a Smart+ campaign with fresh request IDs", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = tiktokAccount();
    const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "tiktok_ads", accountId: "456", campaignId: "800", name: "Smart copy" }, deps(store, call));
    const steps = draft.targets[0].steps;
    expect(steps.map((s: any) => s.tool)).toEqual(["tiktok_create_smart_plus_campaign", "tiktok_create_smart_plus_adgroup", "tiktok_create_smart_plus_ad"]);
    expect(draft.brief).toContain("Smart catalog");
    expect(steps[0].arguments.configuration).toMatchObject({ campaign_name: "Smart copy", objective_type: "WEB_CONVERSIONS", sales_destination: "WEBSITE", budget: 50 });
    expect(steps[0].arguments.configuration.request_id).toMatch(/^[1-9]\d*$/);
    expect(steps[1].arguments.configuration.request_id).not.toBe(steps[0].arguments.configuration.request_id);
    for (const key of ["catalog_id", "catalog_authorized_bc_id", "product_source"]) expect(steps[1].arguments.configuration).not.toHaveProperty(key);
    expect(steps[2].arguments.configuration).toMatchObject({ ad_name: "Smart ad", creative_list: [{ creative_info: { ad_format: "SINGLE_VIDEO", video_info: { video_id: "v9" }, image_info: [{ web_uri: "cover9" }] } }] });
    expect(steps[2].arguments.configuration.ad_configuration).toEqual({ dark_post_status: "ON", creative_auto_add_toggle: false, creative_auto_enhancement_strategy_list: [], product_info_enabled: "NON_CATALOG", identity_type: "BC_AUTH_TT", identity_id: "id1", identity_authorized_bc_id: "7215" });
  });

  it("keeps a Smart+ campaign without CBO on ad group budgets instead of the Smart+ CBO default", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = tiktokAccount();
    const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "tiktok_ads", accountId: "456", campaignId: "801", name: "Smart ABO copy" }, deps(store, call));
    const campaign = draft.targets[0].steps[0].arguments;
    expect(campaign.configuration).toMatchObject({ budget_optimize_on: false, budget_mode: "BUDGET_MODE_INFINITE" });
    expect(campaign.configuration).not.toHaveProperty("catalog_enabled");
    const tool = collect("tiktok_ads", { accessToken: "fixture", tiktokEnvironment: "sandbox", sandboxAdvertiserId: "456" }).find(t => t.name === "tiktok_create_smart_plus_campaign")!;
    const preview = JSON.parse(((await tool.handler({ advertiserId: "456", ...campaign })) as any).content[0].text);
    expect(preview.error).toBeUndefined();
    expect(preview.payload).toMatchObject({ budget_optimize_on: false, budget_mode: "BUDGET_MODE_INFINITE" });
  });

  it("refuses a campaign outside the advertiser", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = tiktokAccount();
    await expect(launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "tiktok_ads", accountId: "456", campaignId: "999", name: "x" }, deps(store, call))).rejects.toThrow();
  });
});

describe("prepare_campaign_duplicate (TikTok) at the ad group and ad levels", () => {
  const ask = (store: any, call: ExecuteTool, args: Record<string, unknown>) => launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "tiktok_ads", accountId: "456", ...args }, deps(store, call));
  const run = async (store: any, call: ExecuteTool, id: string) => {
    let launch = await store.approve(await store.read(id));
    for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env, async () => {})).launch;
    return launch;
  };
  const conf = (draft: any) => draft.targets[0].steps.map((s: any) => s.arguments.configuration);
  it("copies an ad group with its ads into another campaign of the advertiser, under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = tiktokAccount();
    const draft: any = await ask(store, call, { level: "adset", campaignId: "700", adSetIds: ["710"], intoCampaignId: "702", name: "FR 18-34 T1" });
    expect(draft.targets[0].steps.map((s: any) => s.tool)).toEqual(["tiktok_create_adgroup", "tiktok_create_ads"]);
    expect(conf(draft)[0]).toMatchObject({ campaign_id: "702", adgroup_name: "FR 18-34 T1", budget: 20, location_ids: ["3017382"] });
    expect(draft.title).toBe("Copy of FR 18-34 T1 from Spring");
    expect(draft.brief).toContain("1 ad group and 2 ads, into campaign 702");
    expect(draft.brief).toContain("Catalog ads not copied: Catalog");
    expect(launchView(await run(store, call, draft.id)).status).toBe("created_paused");
    expect(writes.map(w => [w.name, w.args.configuration.campaign_id ?? w.args.configuration.adgroup_id])).toEqual([["tiktok_create_adgroup", "702"], ["tiktok_create_ads", "9001"]]);
    expect(writes[1].args.configuration.creatives).toHaveLength(2);
    expect(writes[0].args.configuration.adgroup_name).toBe("FR 18-34 T1");
  });
  it("copies ad groups into their own campaign without their ads, keeping their names, and Smart+ ones with fresh request IDs", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = tiktokAccount();
    const draft: any = await ask(store, call, { level: "adset", campaignId: "705", adSetIds: ["714", "715"], includeAds: false });
    expect(draft.targets[0].steps.map((s: any) => [s.tool, s.arguments.configuration.campaign_id, s.arguments.configuration.adgroup_name])).toEqual([["tiktok_create_adgroup", "705", "Autumn A"], ["tiktok_create_adgroup", "705", "Autumn B"]]);
    expect(draft.brief).toContain("2 ad groups, without their ads, into the same campaign");
    const smart: any = await ask(store, call, { level: "adset", campaignId: "800", adSetIds: ["810"], includeAds: false });
    expect(smart.targets[0].steps.map((s: any) => s.tool)).toEqual(["tiktok_create_smart_plus_adgroup"]);
    expect(conf(smart)[0]).toMatchObject({ campaign_id: "800", adgroup_name: "Smart group", pixel_id: "55" });
    expect(conf(smart)[0].request_id).toMatch(/^[1-9]\d*$/);
  });
  it("copies ads into another ad group, and one ad under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = tiktokAccount();
    const two: any = await ask(store, call, { level: "ad", campaignId: "700", adSetIds: ["710"], adIds: ["721", "720"], intoAdSetId: "712" });
    expect(conf(two).map((c: any) => [c.adgroup_id, c.creatives.map((x: any) => x.ad_name)])).toEqual([["712", ["Spark", "Video"]]]);
    expect(two.targets[0].formats.sort()).toEqual(["existing_post", "video"]);
    expect(two.brief).toContain("2 ads of ad group FR 18-34, into ad group 712");
    const one: any = await ask(store, call, { level: "ad", campaignId: "700", adSetIds: ["710"], adIds: ["720"], name: "Video v2" });
    expect(one.title).toBe("Copy of Video v2 from Spring");
    await run(store, call, one.id);
    expect(writes.map(w => [w.name, w.args.configuration.adgroup_id, w.args.configuration.creatives[0].ad_name])).toEqual([["tiktok_create_ads", "710", "Video v2"]]);
    const smart: any = await ask(store, call, { level: "ad", campaignId: "800", adSetIds: ["810"], adIds: ["820"], intoAdSetId: "811", name: "Smart ad v2" });
    expect(smart.targets[0].steps.map((s: any) => [s.tool, s.arguments.configuration.adgroup_id, s.arguments.configuration.ad_name])).toEqual([["tiktok_create_smart_plus_ad", "811", "Smart ad v2"]]);
  });
  it("refuses a receiving parent of another advertiser, kind, objective or budget, and unknown or catalog ads, before any write", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = tiktokAccount();
    const tries: [Record<string, unknown>, string][] = [
      [{ level: "adset", campaignId: "700", adSetIds: ["710"], intoCampaignId: "999" }, "Campaign 999 is not in the selected TikTok advertiser"],
      [{ level: "adset", campaignId: "700", adSetIds: ["710"], intoCampaignId: "800" }, "Campaign 800 is Smart+ and the copies are classic"],
      [{ level: "adset", campaignId: "700", adSetIds: ["710"], intoCampaignId: "703" }, "Campaign 703 has the objective REACH, the copies TRAFFIC"],
      [{ level: "adset", campaignId: "700", adSetIds: ["710"], intoCampaignId: "704" }, "where TikTok refuses an ad group budget"],
      [{ level: "adset", campaignId: "800", adSetIds: ["810"], intoCampaignId: "801" }, "ad group Smart group has none of its own"],
      [{ level: "adset", campaignId: "700", adSetIds: ["799"] }, "Ad groups 799 are not in campaign 700"],
      [{ level: "ad", campaignId: "700", adSetIds: ["710"], adIds: ["799"] }, "Ads 799 are not in ad group 710"],
      [{ level: "ad", campaignId: "700", adSetIds: ["710"], adIds: ["720"], intoAdSetId: "998" }, "Ad group 998 is not in the selected TikTok advertiser"],
      [{ level: "ad", campaignId: "700", adSetIds: ["710"], adIds: ["720"], intoAdSetId: "810" }, "Ad group 810 is Smart+ and the copies are classic"],
      [{ level: "ad", campaignId: "700", adSetIds: ["710"], adIds: ["720"], intoAdSetId: "713" }, "Ad group 713 has the objective REACH"],
      [{ level: "ad", campaignId: "700", adSetIds: ["710"], adIds: ["722"] }, "promote a product catalog"],
    ];
    for (const [args, message] of tries) await expect(ask(store, call, args)).rejects.toThrow(message);
    expect(writes).toHaveLength(0);
  });
  it("takes a media plan's dates and budget, and its own receiving parent without reading it", async () => {
    const { call } = tiktokAccount();
    const now = Date.parse("2026-11-01T12:00:00Z"), base = { platform: "tiktok_ads" as const, accountId: "456", includeAds: false };
    const cbo = await tiktokDuplicatePlan({ ...base, campaignId: "705", name: "Plan copy", adSetIds: ["714"], overrides: { start: "2026-12-01T09:00:00+01:00", end: "2026-12-15T09:00:00+01:00", dailyBudget: 50, budgetOn: "campaign" } }, call, now);
    const [campaign, group] = conf(cbo);
    expect(campaign).toMatchObject({ campaign_name: "Plan copy", budget_optimize_on: true, budget_mode: "BUDGET_MODE_DAY", budget: 50 });
    expect(group).toMatchObject({ schedule_type: "SCHEDULE_START_END", schedule_start_time: "2026-12-01 08:00:00", schedule_end_time: "2026-12-15 08:00:00" });
    expect(group).not.toHaveProperty("budget");
    expect(group).not.toHaveProperty("budget_mode");
    expect(cbo.brief).toContain("Their dates and budget come from the media plan.");
    const smart = conf(await tiktokDuplicatePlan({ ...base, campaignId: "801", name: "Smart plan", overrides: { dailyBudget: 80, budgetOn: "campaign" } }, call, now));
    expect(smart[0]).toMatchObject({ budget_optimize_on: true, budget_mode: "BUDGET_MODE_DYNAMIC_DAILY_BUDGET", budget: 80 });
    expect(smart[1]).toMatchObject({ budget_mode: "BUDGET_MODE_INFINITE" });
    expect(smart[1]).not.toHaveProperty("budget");
    const split = conf(await tiktokDuplicatePlan({ ...base, level: "adset", campaignId: "705", adSetIds: ["714", "715"], intoCampaignId: "702", overrides: { start: "2026-12-01T09:00:00+01:00", end: null, dailyBudget: 100.01 } }, call, now));
    for (const g of split) {
      expect(g).toMatchObject({ campaign_id: "702", budget_mode: "BUDGET_MODE_DAY", budget: 50, schedule_type: "SCHEDULE_FROM_NOW", schedule_start_time: "2026-12-01 08:00:00" });
      expect(g).not.toHaveProperty("schedule_end_time");
    }
    await expect(tiktokDuplicatePlan({ ...base, campaignId: "705", name: "x", overrides: { lifetimeBudget: 100, end: null } }, call, now)).rejects.toThrow("A lifetime budget needs an end date");
    await expect(tiktokDuplicatePlan({ ...base, level: "adset", campaignId: "705", adSetIds: ["714"], intoCampaignId: "704", overrides: { dailyBudget: 20 } }, call, now)).rejects.toThrow("where TikTok refuses an ad group budget");
    const into = { $ref: "c0#/result/campaign_id", sample: "1" }, groupRef = { $ref: "c0s0#/result/adgroup_id", sample: "1" };
    call.mockClear();
    const planned = await tiktokDuplicatePlan({ ...base, level: "adset", campaignId: "705", adSetIds: ["714"], intoRef: into, overrides: { dailyBudget: 40, budgetOn: "campaign" } }, call, now);
    expect(conf(planned)[0]).toMatchObject({ campaign_id: into, budget_mode: "BUDGET_MODE_DAY", budget: 40 });
    expect(planned.brief).toContain("into a campaign of this proposal");
    const filters = () => call.mock.calls.map(([, a]: any) => ({ endpoint: a.endpoint, ...a.parameters?.filtering }));
    expect(new Set(filters().flatMap(f => f.campaign_ids ?? []))).toEqual(new Set(["705"]));
    call.mockClear();
    const ad = await tiktokDuplicatePlan({ ...base, level: "ad", campaignId: "700", adSetIds: ["710"], adIds: ["720"], intoRef: groupRef }, call, now);
    expect(conf(ad)[0].adgroup_id).toEqual(groupRef);
    expect(filters().filter(f => f.adgroup_ids).map(f => f.endpoint)).toEqual(["ad/get"]);
    await expect(tiktokDuplicatePlan({ ...base, campaignId: "705", name: "x", intoRef: into }, call, now)).rejects.toThrow("intoRef");
  });
});

function xAccount() {
  let next = 0;
  const writes: { name: string; args: Record<string, unknown> }[] = [];
  const line = (id: string, extra: Record<string, unknown>) => ({ id, campaign_id: "pjgz7", deleted: false, entity_status: "PAUSED", currency: "EUR", product_type: "PROMOTED_TWEETS", objective: "WEBSITE_CLICKS",
    advertiser_domain: null, android_app_store_identifier: null, ios_app_store_identifier: null, audience_expansion: null, bid_amount_local_micro: null, categories: [], duration_in_days: null, frequency_cap: null,
    primary_web_event_tag: null, standard_delivery: true, total_budget_amount_local_micro: null, target_cpa_local_micro: null, created_at: "2026-10-30T08:59:12Z", ...extra });
  const campaign = (id: string, name: string) => ({ id, name, currency: "EUR", funding_instrument_id: "1dkp6b", entity_status: "PAUSED", deleted: false, purchase_order_number: null });
  const campaigns: Record<string, unknown> = { pjgz7: campaign("pjgz7", "ISO"), pk2: campaign("pk2", "Other"), pkapp: campaign("pkapp", "App") };
  const other = { goal: "LINK_CLICKS", bid_strategy: "AUTO", daily_budget_amount_local_micro: 1000000, placements: ["ALL_ON_TWITTER"], start_time: "2026-11-09T08:00:00Z" };
  const items = [
    line("y1", { name: "Clicks", goal: "LINK_CLICKS", bid_strategy: "MAX", bid_amount_local_micro: 500000, pay_by: "LINK_CLICK", daily_budget_amount_local_micro: 1000000, total_budget_amount_local_micro: 5000000, placements: ["TWITTER_SEARCH", "TWITTER_TIMELINE"], categories: ["IAB3", "IAB19"], advertiser_domain: "example.com", frequency_cap: 3, duration_in_days: 7, start_time: "2026-10-20T08:00:00Z", end_time: "2026-10-27T08:00:00Z" }),
    line("y2", { name: "Visits", goal: "SITE_VISITS", bid_strategy: "AUTO", pay_by: "IMPRESSION", daily_budget_amount_local_micro: 1000000, placements: ["ALL_ON_TWITTER"], start_time: "2026-11-09T08:00:00Z", end_time: null }),
    line("y3", { name: "Gone", deleted: true, goal: "LINK_CLICKS", placements: ["ALL_ON_TWITTER"], daily_budget_amount_local_micro: 1000000, start_time: "2026-11-09T08:00:00Z" }),
    line("z1", { ...other, campaign_id: "pk2", name: "Paused clicks" }),
    line("z2", { ...other, campaign_id: "pkapp", name: "Installs", objective: "APP_INSTALLS", goal: "APP_INSTALLS" }),
    line("z3", { ...other, campaign_id: "pk2", name: "Live clicks", entity_status: "ACTIVE" }),
  ];
  const call = vi.fn<ExecuteTool>(async (name, args) => {
    switch (name) {
      case "x_ads_get_campaign": return campaigns[String(args.campaign_id)] ? output({ data: campaigns[String(args.campaign_id)] }) : { isError: true, content: [{ type: "text", text: JSON.stringify({ errors: [{ code: "NOT_FOUND" }] }) }] };
      case "x_ads_get_line_item": { const item = items.find(l => l.id === args.line_item_id && !l.deleted); return item ? output({ data: item }) : { isError: true, content: [{ type: "text", text: JSON.stringify({ errors: [{ code: "NOT_FOUND" }] }) }] }; }
      case "x_ads_list_line_items": return output({ next_cursor: null, data: items });
      case "x_ads_list_targeting_criteria": return output({ next_cursor: null, data: [
        { id: "t1", line_item_id: "y1", targeting_type: "LOCATION", targeting_value: "f3bfc7dcc928977f", operator_type: "EQ", name: "France", deleted: false },
        { id: "t2", line_item_id: "y2", targeting_type: "LANGUAGE", targeting_value: "fr", operator_type: "EQ", name: "French", deleted: false },
        { id: "t3", line_item_id: "y2", targeting_type: "GENDER", targeting_value: "1", operator_type: "EQ", deleted: true },
      ] });
      case "x_ads_list_promoted_posts": return output({ next_cursor: null, data: [
        { id: "p1", line_item_id: "y1", tweet_id: "2116092669047013719", deleted: false, entity_status: "ACTIVE" },
        { id: "p2", line_item_id: "y2", tweet_id: "2116092680153550891", deleted: false, entity_status: "ACTIVE" },
        { id: "p3", line_item_id: "z1", tweet_id: "2116092680153550891", deleted: false, entity_status: "ACTIVE" },
      ] });
    }
    if (!args.confirm) return output({ applied: false });
    writes.push({ name, args });
    return output({ data: name === "x_ads_promote_post" ? [{ id: `b${++next}` }] : { id: `n${++next}`, entity_status: "PAUSED" } });
  });
  return { call, writes };
}

function pinterestAccount(options: { keywordsUnreadable?: boolean } = {}) {
  let next = 7000;
  const writes: { name: string; args: Record<string, any> }[] = [];
  const page = (items: unknown[]) => output({ source: "pinterest_ads", items, rowCount: items.length, bookmark: null, hasMore: false });
  const campaigns: Record<string, unknown> = {
    "600": { id: "600", ad_account_id: "123", name: "Awareness", status: "PAUSED", objective_type: "AWARENESS", daily_spend_cap: 1000000, lifetime_spend_cap: 0, is_campaign_budget_optimization: true, is_flexible_daily_budgets: false, start_time: 4102444800, end_time: null, tracking_urls: null, intended_promotion_type: "STANDARD_AD", summary_status: "ADVERTISER_DISABLED", is_performance_plus: false },
    "610": { id: "610", ad_account_id: "123", name: "Old ABO", status: "PAUSED", objective_type: "CONSIDERATION", daily_spend_cap: 0, lifetime_spend_cap: 0, is_campaign_budget_optimization: false, start_time: 1793000000, end_time: 1793086400, is_performance_plus: false },
    "620": { id: "620", ad_account_id: "123", name: "P+", objective_type: "CONSIDERATION", is_performance_plus: true },
    "630": { id: "630", ad_account_id: "123", name: "Awareness 2", status: "PAUSED", objective_type: "AWARENESS", daily_spend_cap: 2000000, is_campaign_budget_optimization: true, is_performance_plus: false },
    "640": { id: "640", ad_account_id: "123", name: "Consideration", status: "PAUSED", objective_type: "CONSIDERATION", is_campaign_budget_optimization: false, is_performance_plus: false },
    "650": { id: "650", ad_account_id: "123", name: "Awareness ABO", status: "PAUSED", objective_type: "AWARENESS", is_campaign_budget_optimization: false, is_performance_plus: false },
  };
  const groups = [
    { id: "700", campaign_id: "600", name: "FR auto", status: "PAUSED", billable_event: "IMPRESSION", bid_strategy_type: "AUTOMATIC_BID", bid_in_micro_currency: null, budget_in_micro_currency: null, budget_type: "CBO_ADGROUP", start_time: null, end_time: null, lifetime_frequency_cap: -1, optimization_goal_metadata: {}, placement_group: "ALL", targeting_spec: { LOCATION: ["FR"], LOCALE: ["fr"] }, auto_targeting_enabled: true, summary_status: "ADVERTISER_DISABLED", type: "adgroup" },
    { id: "701", campaign_id: "610", name: "Lifetime", billable_event: "CLICKTHROUGH", bid_strategy_type: "MAX_BID", bid_in_micro_currency: 100000, budget_in_micro_currency: 5000000, budget_type: "LIFETIME", start_time: 1793000000, end_time: 1793086400, pacing_delivery_type: "ACCELERATED", targeting_spec: { GEO: ["FR"] } },
    { id: "730", campaign_id: "630", ad_account_id: "123", name: "Awareness 2 group", billable_event: "IMPRESSION", budget_type: "CBO_ADGROUP", targeting_spec: { GEO: ["FR"] } },
    { id: "740", campaign_id: "640", ad_account_id: "123", name: "Consideration group", billable_event: "CLICKTHROUGH", budget_type: "DAILY", budget_in_micro_currency: 1000000, targeting_spec: { GEO: ["FR"] } },
    { id: "750", campaign_id: "620", ad_account_id: "123", name: "P+ group", billable_event: "CLICKTHROUGH", targeting_spec: { GEO: ["FR"] } },
  ];
  const ads = [
    { id: "800", ad_group_id: "700", name: "Image", status: "PAUSED", creative_type: "REGULAR", pin_id: "900", destination_url: "https://example.com", grid_click_type: "CLOSEUP", is_removable: true, quiz_pin_data: null, review_status: "PENDING" },
    { id: "801", ad_group_id: "700", name: "Video", status: "PAUSED", creative_type: "MAX_VIDEO", pin_id: "901", destination_url: "https://example.com", carousel_destination_urls: null },
    { id: "802", ad_group_id: "700", name: "Collection", status: "PAUSED", creative_type: "COLLECTION", pin_id: "902" },
  ];
  const keywords = [
    { id: "950", parent_id: "600", parent_type: "CAMPAIGN", type: "KEYWORD", match_type: "EXACT_NEGATIVE", value: "free", archived: false, bid: null },
    { id: "951", parent_id: "700", parent_type: "AD_GROUP", type: "KEYWORD", match_type: "BROAD", value: "running shoes", archived: false, bid: null },
    { id: "952", parent_id: "700", parent_type: "AD_GROUP", type: "KEYWORD", match_type: "PHRASE_NEGATIVE", value: "second hand", archived: false, bid: 200000 },
    { id: "953", parent_id: "700", parent_type: "AD_GROUP", type: "KEYWORD", match_type: "EXACT", value: "old trainers", archived: true, bid: null },
  ];
  const call = vi.fn<ExecuteTool>(async (name, args: any) => {
    if (name === "pinterest_get_keyword_intelligence") {
      if (options.keywordsUnreadable) return output({ success: false, error: "Pinterest HTTP 403: Missing ['ads:read']", statusCode: 403 });
      return page(keywords.filter(k => args.campaignId ? ["600", "700"].includes(k.parent_id) && args.campaignId === "600" : k.parent_id === args.adGroupId));
    }
    if (name === "pinterest_get_account_entities") {
      if (args.entity === "AD_ACCOUNT") return output({ data: { id: "123", currency: "EUR" } });
      if (args.entity === "CAMPAIGN") return campaigns[args.entityId] ? output({ data: campaigns[args.entityId] }) : output({ success: false, error: "Not found", statusCode: 404 });
      if (args.entity === "AD_GROUP" && args.entityId) { const group = groups.find(g => g.id === args.entityId); return group ? output({ data: group }) : output({ success: false, error: "Request contains invalid gids", statusCode: 404 }); }
      if (args.entity === "AD_GROUP") return page(groups.filter(g => args.campaignIds.includes(g.campaign_id)));
      if (args.entity === "AD") return page(ads.filter(a => args.adGroupIds.includes(a.ad_group_id)));
    }
    if (!args.confirm) return output({ applied: false });
    writes.push({ name, args });
    return output({ applied: true, action: name, outcome: "applied", result: { items: [{ data: { id: String(++next) } }] }, verification: { confirmed: true } });
  });
  return { call, writes };
}

describe("prepare_campaign_duplicate (X Ads)", () => {
  it("recreates the campaign, line items and targeting, promotes the same posts and moves a started flight forward", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-30T12:00:00Z"));
    try {
      const { store } = await memoryStore(metaPlan());
      const { call, writes } = xAccount();
      const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "x_ads", accountId: "9xdemo1abcd", campaignId: "pjgz7", name: "ISO copy" }, deps(store, call));
      const steps = draft.targets[0].steps;
      expect(steps.map((s: any) => s.tool)).toEqual(["x_ads_create_campaign", "x_ads_create_line_item", "x_ads_add_targeting_criterion", "x_ads_promote_post", "x_ads_create_line_item", "x_ads_add_targeting_criterion", "x_ads_promote_post"]);
      expect(draft.targets[0]).toMatchObject({ currency: "EUR", formats: ["existing_post"] });
      expect(draft.brief).toContain("2 line items and 2 promoted posts");
      const [campaign, clicks, , , visits] = steps.map((s: any) => s.arguments);
      expect(campaign).toEqual({ funding_instrument_id: "1dkp6b", name: "ISO copy" });
      expect(clicks).toEqual({ campaign_id: { $ref: "campaign#/data/id", sample: "1" }, name: "Clicks", objective: "WEBSITE_CLICKS", product_type: "PROMOTED_TWEETS", bid_strategy: "MAX", bid_amount_local_micro: 500000, goal: "LINK_CLICKS",
        pay_by: "LINK_CLICK", daily_budget_amount_local_micro: 1000000, total_budget_amount_local_micro: 5000000, standard_delivery: true, advertiser_domain: "example.com", frequency_cap: 3, duration_in_days: 7,
        placements: "TWITTER_SEARCH,TWITTER_TIMELINE", categories: "IAB3,IAB19", start_time: "2026-10-30T12:30:00Z", end_time: "2026-11-06T12:30:00Z" });
      expect(visits).toHaveProperty("pay_by", "IMPRESSION");
      expect(visits).not.toHaveProperty("end_time");
      expect(visits.start_time).toBe("2026-11-09T08:00:00Z");

      let launch = await store.approve(await store.read(draft.id));
      for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env, async () => {})).launch;
      expect(launchView(launch).status).toBe("created_paused");
      expect(writes.map(w => [w.name, w.args.campaign_id ?? w.args.line_item_id])).toEqual([
        ["x_ads_create_campaign", undefined], ["x_ads_create_line_item", "n1"], ["x_ads_add_targeting_criterion", "n2"], ["x_ads_promote_post", "n2"],
        ["x_ads_create_line_item", "n1"], ["x_ads_add_targeting_criterion", "n5"], ["x_ads_promote_post", "n5"],
      ]);
      expect(writes.filter(w => w.name === "x_ads_promote_post").map(w => w.args.tweet_ids)).toEqual(["2116092669047013719", "2116092680153550891"]);
      expect(writes.every(w => w.args.account_id === "9xdemo1abcd" && w.args.confirm === true)).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("copies chosen line items only, optionally without posts, and refuses foreign IDs", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = xAccount();
    const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "x_ads", accountId: "9xdemo1abcd", campaignId: "pjgz7", name: "Only visits", adSetIds: ["y2"], includeAds: false }, deps(store, call));
    expect(draft.targets[0].steps.map((s: any) => s.tool)).toEqual(["x_ads_create_campaign", "x_ads_create_line_item", "x_ads_add_targeting_criterion"]);
    expect(call.mock.calls.map(c => c[0])).not.toContain("x_ads_list_promoted_posts");
    await expect(launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "x_ads", accountId: "9xdemo1abcd", campaignId: "pjgz7", name: "x", adSetIds: ["y3"] }, deps(store, call))).rejects.toThrow("not in campaign");
    await expect(launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "x_ads", accountId: "9xdemo1abcd", campaignId: "other", name: "x" }, deps(store, call))).rejects.toThrow();
    await expect(launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "meta_ads", accountId: "act_123", campaignId: "pjgz7", name: "x" }, deps(store, call))).rejects.toThrow("numeric");
  });
});

describe("prepare_campaign_duplicate (X Ads) at the line item and promoted post levels", () => {
  const run = async (store: any, call: ExecuteTool, id: string) => {
    let launch = await store.approve(await store.read(id));
    for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env, async () => {})).launch;
    return launch;
  };
  const ask = (store: any, call: ExecuteTool, args: Record<string, unknown>) =>
    launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "x_ads", accountId: "9xdemo1abcd", campaignId: "pjgz7", ...args }, deps(store, call)) as Promise<any>;
  it("copies a line item with its targeting and posts into another campaign of the account, under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = xAccount();
    const draft = await ask(store, call, { level: "adset", adSetIds: ["y1"], intoCampaignId: "pk2", name: "Clicks T1" });
    expect(draft.targets[0].steps.map((s: any) => s.tool)).toEqual(["x_ads_create_line_item", "x_ads_add_targeting_criterion", "x_ads_promote_post"]);
    expect(draft.targets[0].steps[0].arguments).toMatchObject({ campaign_id: "pk2", name: "Clicks T1", objective: "WEBSITE_CLICKS", daily_budget_amount_local_micro: 1000000 });
    expect(draft.title).toBe("Copy of Clicks T1 from ISO");
    expect(draft.brief).toContain("1 line item and 1 promoted post, into campaign pk2");
    expect(launchView(await run(store, call, draft.id)).status).toBe("created_paused");
    expect(writes.map(w => [w.name, w.args.campaign_id ?? w.args.line_item_id])).toEqual([["x_ads_create_line_item", "pk2"], ["x_ads_add_targeting_criterion", "n1"], ["x_ads_promote_post", "n1"]]);
    expect(writes[2].args.tweet_ids).toBe("2116092669047013719");
  });
  it("copies line items into their own campaign without their posts, keeping their names", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = xAccount();
    const draft = await ask(store, call, { level: "adset", adSetIds: ["y1", "y2"], includeAds: false });
    expect(draft.targets[0].steps.map((s: any) => [s.tool, s.arguments.campaign_id ?? null, s.arguments.name ?? null])).toEqual([
      ["x_ads_create_line_item", "pjgz7", "Clicks"], ["x_ads_add_targeting_criterion", null, null], ["x_ads_create_line_item", "pjgz7", "Visits"], ["x_ads_add_targeting_criterion", null, null],
    ]);
    expect(draft.brief).toContain("2 line items, without their posts, into the same campaign");
    expect(call.mock.calls.map(c => c[0])).not.toContain("x_ads_list_promoted_posts");
  });
  it("promotes posts again on another line item, which X gives no name to set", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = xAccount();
    const draft = await ask(store, call, { level: "ad", adSetIds: ["y1"], adIds: ["p1"], intoAdSetId: "z1" });
    expect(draft.targets[0].steps.map((s: any) => [s.tool, s.arguments.line_item_id, s.arguments.tweet_ids])).toEqual([["x_ads_promote_post", "z1", "2116092669047013719"]]);
    expect(draft.brief).toContain("1 promoted post of line item Clicks, promoted again on line item z1");
    await run(store, call, draft.id);
    expect(writes.map(w => [w.name, w.args.line_item_id, w.args.tweet_ids])).toEqual([["x_ads_promote_post", "z1", "2116092669047013719"]]);
    await expect(ask(store, call, { level: "ad", adSetIds: ["y1"], adIds: ["p1"], intoAdSetId: "z1", name: "Post v2" })).rejects.toThrow("no name of their own");
  });
  it("refuses what is not in the account or cannot take the copy, before any write", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = xAccount();
    const refused = (args: Record<string, unknown>) => expect(ask(store, call, args)).rejects;
    await refused({ level: "adset", adSetIds: ["y1"], intoCampaignId: "nope" }).toThrow("Campaign nope could not be read");
    await refused({ level: "adset", adSetIds: ["y1"], intoCampaignId: "pkapp" }).toThrow("same objective");
    await refused({ level: "adset", adSetIds: ["y1", "y2"], name: "One name" }).toThrow("renames one copied ad set");
    await refused({ level: "ad", adSetIds: ["y1"], adIds: ["p9"], intoAdSetId: "z1" }).toThrow("Promoted posts p9 are not in line item y1");
    await refused({ level: "ad", adSetIds: ["y1"], adIds: ["p1"] }).toThrow("once per line item");
    await refused({ level: "ad", adSetIds: ["y2"], adIds: ["p2"], intoAdSetId: "z1" }).toThrow("already promotes post 2116092680153550891");
    await refused({ level: "ad", adSetIds: ["y1"], adIds: ["p1"], intoAdSetId: "z2" }).toThrow("same objective");
    await refused({ level: "ad", adSetIds: ["y1"], adIds: ["p1"], intoAdSetId: "z3" }).toThrow("is active");
    await refused({ level: "ad", adSetIds: ["y1"], adIds: ["p1"], intoAdSetId: "zz" }).toThrow("Line item zz could not be read");
    expect(writes).toHaveLength(0);
  });
  it("takes a media plan's dates and budget, and its own new campaign or line item as the receiving parent", async () => {
    const { xDuplicatePlan } = await import("../../src/launcher/duplicate");
    const into = { $ref: "c2#/data/id", sample: "1" };
    const sets = xAccount();
    const plan = await xDuplicatePlan({ platform: "x_ads", accountId: "9xdemo1abcd", level: "adset", campaignId: "pjgz7", adSetIds: ["y1", "y2"], includeAds: false, intoRef: into, overrides: { start: "2027-01-04T00:00:00+01:00", end: "2027-03-28T23:59:59+02:00", dailyBudget: 25, budgetOn: "adsets" } }, sets.call);
    const items = plan.targets[0].steps.filter(s => s.tool === "x_ads_create_line_item").map(s => s.arguments);
    expect(items).toHaveLength(2);
    for (const item of items) expect(item).toMatchObject({ campaign_id: into, start_time: "2027-01-03T23:00:00Z", end_time: "2027-03-28T21:59:59Z", daily_budget_amount_local_micro: 12500000 });
    expect(items[0]).not.toHaveProperty("total_budget_amount_local_micro");
    expect(plan.brief).toContain("into a campaign of this proposal");
    expect(plan.brief).toContain("Each line item takes the media plan's dates and an equal share of its budget.");
    expect(sets.call.mock.calls.filter(([n]) => n === "x_ads_get_campaign").map(([, a]) => a.campaign_id)).toEqual(["pjgz7"]);

    const camp = await xDuplicatePlan({ platform: "x_ads", accountId: "9xdemo1abcd", campaignId: "pjgz7", name: "T1 copy", adSetIds: ["y1"], includeAds: false, overrides: { lifetimeBudget: 900, end: null, budgetOn: "campaign" } }, xAccount().call);
    const line = camp.targets[0].steps[1].arguments;
    expect(line).toMatchObject({ total_budget_amount_local_micro: 900000000, daily_budget_amount_local_micro: 1000000 });
    expect(line).not.toHaveProperty("end_time");
    expect(camp.brief).toContain("X campaigns carry no budget");

    const posts = xAccount();
    const ads = await xDuplicatePlan({ platform: "x_ads", accountId: "9xdemo1abcd", level: "ad", campaignId: "pjgz7", adSetIds: ["y1"], adIds: ["p1"], intoRef: { $ref: "c2s0#/data/id", sample: "1" }, includeAds: true }, posts.call);
    expect(ads.targets[0].steps.map(s => s.arguments)).toEqual([{ line_item_id: { $ref: "c2s0#/data/id", sample: "1" }, tweet_ids: "2116092669047013719" }]);
    expect(ads.brief).toContain("promoted again on a line item of this proposal");
    expect(posts.call.mock.calls.map(([n]) => n)).not.toContain("x_ads_get_line_item");
    expect(posts.call.mock.calls.filter(([n]) => n === "x_ads_list_promoted_posts").map(([, a]) => a.line_item_ids)).toEqual(["y1"]);
  });
});

describe("prepare_campaign_duplicate (Pinterest)", () => {
  it("recreates a CBO campaign, its groups and ads on their own Pins, and leaves collections out", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = pinterestAccount();
    const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "pinterest_ads", accountId: "123", campaignId: "600", name: "Awareness copy" }, deps(store, call));
    const steps = draft.targets[0].steps;
    expect(steps.map((s: any) => s.tool)).toEqual(["pinterest_create_campaign", "pinterest_create_keywords", "pinterest_create_adgroup", "pinterest_create_keywords", "pinterest_create_ad", "pinterest_create_ad"]);
    expect(draft.targets[0]).toMatchObject({ platform: "pinterest_ads", accountId: "123", currency: "EUR" });
    expect(draft.brief).toContain("Catalog and collection ads not copied: Collection");
    const [campaign, negatives, group, groupKeywords, image, video] = steps.map((s: any) => s.arguments);
    expect(negatives).toEqual({ level: "campaign", campaignId: { $ref: "campaign#/result/items/0/data/id", sample: "1" }, keywords: [{ value: "free", matchType: "EXACT_NEGATIVE" }] });
    expect(groupKeywords).toEqual({ level: "ad_group", adGroupId: { $ref: "adgroup_1#/result/items/0/data/id", sample: "1" }, keywords: [{ value: "running shoes", matchType: "BROAD" }, { value: "second hand", matchType: "PHRASE_NEGATIVE" }] });
    expect(draft.brief).toContain("3 keywords copied with their match types. Custom keyword bids are not copied");
    expect(campaign).toEqual({ name: "Awareness copy", objective: "AWARENESS", configuration: { daily_spend_cap: 1000000, is_campaign_budget_optimization: true, is_flexible_daily_budgets: false, start_time: 4102444800, intended_promotion_type: "STANDARD_AD" } });
    expect(group.configuration).toEqual({ name: "FR auto", billable_event: "IMPRESSION", bid_strategy_type: "AUTOMATIC_BID", placement_group: "ALL", targeting_spec: { LOCATION: ["FR"], LOCALE: ["fr"] }, auto_targeting_enabled: true });
    expect(image).toEqual({ adGroupId: { $ref: "adgroup_1#/result/items/0/data/id", sample: "1" }, pinId: "900", configuration: { name: "Image", creative_type: "REGULAR", destination_url: "https://example.com" } });
    expect(video.configuration.creative_type).toBe("MAX_VIDEO");
    expect(draft.targets[0].formats.sort()).toEqual(["image", "video"]);

    let launch = await store.approve(await store.read(draft.id));
    for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env, async () => {})).launch;
    expect(launchView(launch).status).toBe("created_paused");
    expect(writes.map(w => w.name)).toEqual(["pinterest_create_campaign", "pinterest_create_keywords", "pinterest_create_adgroup", "pinterest_create_keywords", "pinterest_create_ad", "pinterest_create_ad"]);
    expect(writes[1].args).toMatchObject({ level: "campaign", campaignId: "7001" });
    expect(writes[2].args.campaignId).toBe("7001");
    expect(writes.slice(3).every(w => w.args.adGroupId === "7003")).toBe(true);
    expect(writes.every(w => w.args.adAccountId === "123")).toBe(true);
  });

  it("splits a long keyword list into requests of 200 and prepares nothing when the keywords cannot be read", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = pinterestAccount({ keywordsUnreadable: true });
    await expect(launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "pinterest_ads", accountId: "123", campaignId: "600", name: "x" }, deps(store, call))).rejects.toThrow();
    expect(call.mock.calls.map(c => c[0])).not.toContain("pinterest_create_campaign");

    const many = Array.from({ length: 450 }, (_, i) => ({ id: String(10_000 + i), parent_id: "700", match_type: "BROAD", value: `term ${i}`, archived: false, bid: null }));
    const listing = vi.fn<ExecuteTool>(async (name, args: any) => name === "pinterest_get_keyword_intelligence" && args.adGroupId === "700"
      ? output({ items: args.bookmark ? many.slice(250) : many.slice(0, 250), bookmark: args.bookmark ? null : "b1" })
      : pinterestAccount().call(name, args));
    const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "pinterest_ads", accountId: "123", campaignId: "600", name: "Many keywords", includeAds: false }, deps(store, listing));
    const batches = draft.targets[0].steps.filter((s: any) => s.id.startsWith("keywords_1"));
    expect(batches.map((s: any) => [s.id, s.arguments.keywords.length])).toEqual([["keywords_1", 200], ["keywords_1_2", 200], ["keywords_1_3", 50]]);
    expect(batches[2].arguments.keywords.at(-1)).toEqual({ value: "term 449", matchType: "BROAD" });
  });

  it("moves a started schedule forward with the group dates and keeps the duration", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = pinterestAccount();
    const now = Date.now();
    const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "pinterest_ads", accountId: "123", campaignId: "610", name: "ABO copy", includeAds: false }, deps(store, call));
    const [campaign, group] = draft.targets[0].steps.map((s: any) => s.arguments.configuration);
    expect(campaign.start_time).toBeGreaterThan(Math.floor(now / 1000) + 1700);
    expect(campaign.end_time - campaign.start_time).toBe(86400);
    expect(group).toMatchObject({ budget_type: "LIFETIME", budget_in_micro_currency: 5000000, pacing_delivery_type: "ACCELERATED", start_time: campaign.start_time, end_time: campaign.end_time });
    expect(campaign).not.toHaveProperty("daily_spend_cap");
    expect(draft.targets[0].steps).toHaveLength(2);
  });

  it("refuses Performance+ and campaigns of another advertiser", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = pinterestAccount();
    await expect(launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "pinterest_ads", accountId: "123", campaignId: "620", name: "x" }, deps(store, call))).rejects.toThrow("4073");
    await expect(launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "pinterest_ads", accountId: "123", campaignId: "999", name: "x" }, deps(store, call))).rejects.toThrow();
  });
});

describe("prepare_campaign_duplicate (Pinterest) at the ad group and ad levels", () => {
  const run = async (store: any, call: ExecuteTool, id: string) => {
    let launch = await store.approve(await store.read(id));
    for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env, async () => {})).launch;
    return launch;
  };
  const ask = (store: any, call: ExecuteTool, args: Record<string, unknown>) =>
    launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "pinterest_ads", accountId: "123", campaignId: "600", ...args }, deps(store, call)) as Promise<any>;
  const campaignReads = (call: ReturnType<typeof pinterestAccount>["call"]) => call.mock.calls.filter(([, a]: any) => a.entity === "CAMPAIGN").map(([, a]: any) => a.entityId);
  it("copies an ad group with its keywords and ads into another campaign of the advertiser, under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = pinterestAccount();
    const draft = await ask(store, call, { level: "adset", adSetIds: ["700"], intoCampaignId: "630", name: "FR auto T1" });
    expect(draft.targets[0].steps.map((s: any) => s.tool)).toEqual(["pinterest_create_adgroup", "pinterest_create_keywords", "pinterest_create_ad", "pinterest_create_ad"]);
    expect(draft.targets[0].steps[0].arguments).toEqual({ campaignId: "630", configuration: { name: "FR auto T1", billable_event: "IMPRESSION", bid_strategy_type: "AUTOMATIC_BID", placement_group: "ALL", targeting_spec: { LOCATION: ["FR"], LOCALE: ["fr"] }, auto_targeting_enabled: true } });
    expect(draft.title).toBe("Copy of FR auto T1 from Awareness");
    expect(draft.brief).toContain("1 ad group and 2 ads on their own Pins, into campaign 630");
    expect(draft.brief).toContain("Campaign negative keywords stay with their campaign.");
    expect(draft.brief).toContain("Catalog and collection ads not copied: Collection");
    expect(launchView(await run(store, call, draft.id)).status).toBe("created_paused");
    expect(writes.map(w => [w.name, w.args.campaignId ?? w.args.adGroupId])).toEqual([["pinterest_create_adgroup", "630"], ["pinterest_create_keywords", "7001"], ["pinterest_create_ad", "7001"], ["pinterest_create_ad", "7001"]]);
  });
  it("copies an ad group into its own campaign without its ads, keeping its name and moving its started schedule", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = pinterestAccount();
    const now = Date.now();
    const draft = await ask(store, call, { level: "adset", campaignId: "610", adSetIds: ["701"], includeAds: false });
    expect(draft.targets[0].steps.map((s: any) => [s.tool, s.arguments.campaignId])).toEqual([["pinterest_create_adgroup", "610"]]);
    const group = draft.targets[0].steps[0].arguments.configuration;
    expect(group).toMatchObject({ name: "Lifetime", budget_type: "LIFETIME", budget_in_micro_currency: 5000000 });
    expect(group.start_time).toBeGreaterThan(Math.floor(now / 1000) + 1700);
    expect(group.end_time - group.start_time).toBe(86400);
    expect(draft.brief).toContain("1 ad group, without their ads, into the same campaign");
    expect(campaignReads(call)).toEqual(["610"]);
  });
  it("copies ads into another ad group, and one ad under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = pinterestAccount();
    const two = await ask(store, call, { level: "ad", adSetIds: ["700"], adIds: ["801", "800"], intoAdSetId: "730" });
    expect(two.targets[0].steps.map((s: any) => [s.tool, s.arguments.adGroupId, s.arguments.pinId])).toEqual([["pinterest_create_ad", "730", "901"], ["pinterest_create_ad", "730", "900"]]);
    expect(two.targets[0].formats.sort()).toEqual(["image", "video"]);
    expect(two.brief).toContain("2 ads of ad group FR auto on their own Pins, into ad group 730");
    const one = await ask(store, call, { level: "ad", adSetIds: ["700"], adIds: ["800"], name: "Image v2" });
    expect(one.targets[0].steps[0].arguments).toEqual({ adGroupId: "700", pinId: "900", configuration: { name: "Image v2", creative_type: "REGULAR", destination_url: "https://example.com" } });
    await run(store, call, one.id);
    expect(writes.map(w => [w.name, w.args.adGroupId, w.args.configuration.name])).toEqual([["pinterest_create_ad", "700", "Image v2"]]);
  });
  it("refuses what is not in the advertiser or cannot take the copy, before any write", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = pinterestAccount();
    const refused = (args: Record<string, unknown>) => expect(ask(store, call, args)).rejects;
    await refused({ level: "adset", adSetIds: ["700"], intoCampaignId: "640" }).toThrow("CONSIDERATION objective");
    await refused({ level: "adset", adSetIds: ["700"], intoCampaignId: "650" }).toThrow("copy them into a CBO campaign");
    await refused({ level: "adset", adSetIds: ["700"], intoCampaignId: "620" }).toThrow("Performance+");
    await refused({ level: "adset", adSetIds: ["700"], intoCampaignId: "999" }).toThrow("Campaign 999 could not be read");
    await refused({ level: "ad", adSetIds: ["700"], adIds: ["802"] }).toThrow("Catalog and collection ads are not copied: Collection");
    await refused({ level: "ad", adSetIds: ["700"], adIds: ["999"] }).toThrow("Ads 999 are not in ad group 700");
    await refused({ level: "ad", adSetIds: ["700"], adIds: ["800"], intoAdSetId: "740" }).toThrow("objective");
    await refused({ level: "ad", adSetIds: ["700"], adIds: ["800"], intoAdSetId: "750" }).toThrow("Performance+");
    await refused({ level: "ad", adSetIds: ["700"], adIds: ["800"], intoAdSetId: "999" }).toThrow("Ad group 999 could not be read");
    expect(writes).toHaveLength(0);
  });
  it("takes a media plan's dates and budget, and its own new campaign or ad group as the receiving parent", async () => {
    const { pinterestDuplicatePlan } = await import("../../src/launcher/duplicate");
    const dates = { start: "2027-01-04T00:00:00+01:00", end: "2027-03-28T23:59:59+02:00" };
    const into = { $ref: "c4#/result/items/0/data/id", sample: "1" };
    const sets = pinterestAccount();
    const plan = await pinterestDuplicatePlan({ platform: "pinterest_ads", accountId: "123", level: "adset", campaignId: "600", adSetIds: ["700"], includeAds: false, intoRef: into, overrides: { ...dates, dailyBudget: 30, budgetOn: "adsets" } }, sets.call);
    expect(plan.targets[0].steps[0].arguments).toMatchObject({ campaignId: into, configuration: { name: "FR auto", start_time: 1799017200, end_time: 1806271199, budget_in_micro_currency: 30000000, budget_type: "DAILY" } });
    expect(plan.brief).toContain("into a campaign of this proposal");
    expect(plan.brief).toContain("Each ad group takes an equal share of the media plan's budget. Each ad group takes the media plan's dates.");
    expect(campaignReads(sets.call)).toEqual(["600"]);

    const cbo = await pinterestDuplicatePlan({ platform: "pinterest_ads", accountId: "123", campaignId: "610", name: "ABO to CBO", includeAds: false, overrides: { ...dates, lifetimeBudget: 900, budgetOn: "campaign" } }, pinterestAccount().call);
    const [campaign, group] = cbo.targets[0].steps.map(s => s.arguments.configuration as Record<string, unknown>);
    expect(campaign).toMatchObject({ is_campaign_budget_optimization: true, lifetime_spend_cap: 900000000, start_time: 1799017200, end_time: 1806271199 });
    expect(campaign).not.toHaveProperty("daily_spend_cap");
    for (const key of ["budget_in_micro_currency", "budget_type", "start_time", "end_time"]) expect(group).not.toHaveProperty(key);
    expect(cbo.brief).toContain("optimizes it over its ad groups (CBO)");

    const split = await pinterestDuplicatePlan({ platform: "pinterest_ads", accountId: "123", campaignId: "600", name: "CBO to groups", includeAds: false, overrides: { dailyBudget: 10 } }, pinterestAccount().call);
    const [plain, own] = split.targets[0].steps.filter(s => s.tool !== "pinterest_create_keywords").map(s => s.arguments.configuration as Record<string, unknown>);
    expect(plain).toMatchObject({ is_campaign_budget_optimization: false });
    expect(plain).not.toHaveProperty("daily_spend_cap");
    expect(own).toMatchObject({ budget_in_micro_currency: 10000000, budget_type: "DAILY" });
    await expect(pinterestDuplicatePlan({ platform: "pinterest_ads", accountId: "123", level: "adset", campaignId: "610", adSetIds: ["701"], includeAds: false, overrides: { lifetimeBudget: 50, end: null } }, pinterestAccount().call)).rejects.toThrow("end date for a lifetime ad group budget");

    const ads = pinterestAccount();
    const copy = await pinterestDuplicatePlan({ platform: "pinterest_ads", accountId: "123", level: "ad", campaignId: "600", adSetIds: ["700"], adIds: ["800"], intoRef: { $ref: "c4s0#/result/items/0/data/id", sample: "1" }, includeAds: true }, ads.call);
    expect(copy.targets[0].steps[0].arguments.adGroupId).toEqual({ $ref: "c4s0#/result/items/0/data/id", sample: "1" });
    expect(ads.call.mock.calls.some(([, a]: any) => a.entity === "AD_GROUP" && a.entityId)).toBe(false);
  });
});

describe("TikTok ads of a copy", () => {
  const ad = (group: string, k: number) => ({ id: `ad_${group}_${k}`, label: `Create ad ${k}`, phase: "build" as const, tool: "tiktok_create_ads", arguments: { configuration: { adgroup_id: group, creatives: [{ ad_name: `${group}-${k}` }] } } });
  it("sends the ads of one ad group in one call of 20 at most, never mixing ad groups", () => {
    const steps: any[] = [...Array.from({ length: 25 }, (_, k) => ad("g1", k + 1)), ad("g2", 1), ad("g2", 2)];
    groupTikTokAds(steps);
    expect(steps.map(s => [s.arguments.configuration.adgroup_id, s.arguments.configuration.creatives.length])).toEqual([["g1", 20], ["g1", 5], ["g2", 2]]);
    expect(steps[0].arguments.configuration.creatives.map((c: any) => c.ad_name)).toEqual(Array.from({ length: 20 }, (_, k) => `g1-${k + 1}`));
    expect(steps[0].label).toBe("Create 20 ads");
  });
});
