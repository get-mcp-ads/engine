import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { collect } from "../../src/registry";
import { executeLaunch, launchView, type ExecuteTool } from "../../src/launcher/engine";
import { launcherWorkspace } from "../../src/launcher/workspace";
import { snapDuplicatePlan, snapSettings } from "../../src/launcher/duplicate";
import { memoryStore, metaPlan } from "./fixtures";

const output = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
const env = { LAUNCHER_MODE: "production" };
const owner = { orgId: "x", clerkUserId: "u", plan: "enterprise" as const, orgCreatedAt: "2026-01-01", dev: true };
const deps = (store: any, call: ExecuteTool) => ({ store, env, account: owner, accessible: vi.fn(async () => {}), call });

const ACCOUNT = "f9cd9107-0000-4000-8000-000000000001";
const READS = new Map(collect("snapchat_ads", { accessToken: "TEST" }).filter(t => /^snapchat_(get_|health_check$)/.test(t.name)).map(t => [t.name, z.object(t.shape)]));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CAMPAIGN = id(1), SMART = id(2), RESERVED = id(3), SMART_LIFE = id(4), SQ1 = id(11), SQ2 = id(12), SQ_OTHER = id(13), SQ_SMART = id(14), SQ_LIFE = id(15);
const INTO = id(5), AWARE = id(6), SMART2 = id(7), SMART_TRAFFIC = id(8), SQ_INTO = id(16), SQ_AWARE = id(17);
const targeting = {
  regulated_content: false, geos: [{ country_code: "fr" }], demographics: [{ min_age: "18", languages: ["fr"] }], enable_targeting_expansion: true,
  auto_expansion_options: { interest_expansion_option: { enabled: true }, custom_audience_expansion_option: { enabled: false } },
};

function snapAccount() {
  const entities: Record<string, Record<string, unknown>> = {
    [ACCOUNT]: { id: ACCOUNT, currency: "EUR" },
    [CAMPAIGN]: { id: CAMPAIGN, ad_account_id: ACCOUNT, name: "Back to School", status: "ACTIVE", start_time: "2026-10-01T08:00:00.000Z", end_time: "2026-10-15T08:00:00.000Z", objective: "BRAND_AWARENESS", objective_v2_properties: { objective_v2_type: "TRAFFIC" }, buy_model: "AUCTION", daily_budget_micro: 0, lifetime_spend_cap_micro: null, created_at: "x", delivery_status: ["INVALID_NOT_ACTIVE"] },
    [SMART]: { id: SMART, ad_account_id: ACCOUNT, name: "Smart", start_time: "2099-01-01T08:00:00.000Z", objective_v2_properties: { objective_v2_type: "AWARENESS_AND_ENGAGEMENT" }, pacing_level: "CAMPAIGN", daily_budget_micro: 20_000_000, shared_properties: { shared_optimization_goal: "IMPRESSIONS", shared_ad_squad_bid_strategy: "AUTO_BID", target_cost_in_micro: null, shared_pixel_id: null }, campaign_budget_optimization_shared_properties: { shared_optimization_goal: "IMPRESSIONS" }, auto_bid_max_bid_micro: 57872579 },
    [RESERVED]: { id: RESERVED, ad_account_id: ACCOUNT, name: "R&F", buy_model: "RESERVED" },
    [SMART_LIFE]: { id: SMART_LIFE, ad_account_id: ACCOUNT, name: "Smart lifetime", start_time: "2099-01-01T08:00:00.000Z", end_time: "2099-01-15T08:00:00.000Z", objective_v2_properties: { objective_v2_type: "AWARENESS_AND_ENGAGEMENT" }, pacing_level: "CAMPAIGN", lifetime_spend_cap_micro: 20_000_000, shared_properties: { shared_optimization_goal: "IMPRESSIONS", shared_ad_squad_bid_strategy: "LOWEST_COST_WITH_MAX_BID" } },
    [SQ_LIFE]: { id: SQ_LIFE, campaign_id: SMART_LIFE, name: "Lifetime squad", type: "SNAP_ADS", start_time: "2099-01-01T08:00:00.000Z", end_time: "2099-01-05T08:00:00.000Z", targeting: { geos: [{ country_code: "fr" }] }, placement_v2: { config: "AUTOMATIC" }, billing_event: "IMPRESSION", optimization_goal: "IMPRESSIONS", bid_strategy: "LOWEST_COST_WITH_MAX_BID", bid_micro: 1_000_000, lifetime_budget_micro: 20_000_000, delivery_constraint: "LIFETIME_BUDGET" },
    [SQ1]: { id: SQ1, campaign_id: CAMPAIGN, name: "FR swipes", status: "ACTIVE", type: "SNAP_ADS", start_time: "2026-10-02T08:00:00.000Z", end_time: "2026-10-12T08:00:00.000Z", targeting, placement: "UNSUPPORTED", placement_v2: { config: "CUSTOM", platforms: ["SNAPCHAT"], snapchat_positions: ["INSTREAM"] }, billing_event: "IMPRESSION", optimization_goal: "SWIPES", bid_strategy: "AUTO_BID", bid_micro: 410000, daily_budget_micro: 5_000_000, lifetime_budget_micro: 0, delivery_constraint: "DAILY_BUDGET", pacing_type: "STANDARD", child_ad_type: "REMOTE_WEBPAGE", forced_view_setting: "NONE", skadnetwork_properties: { status: "NEVER_ENROLLED" } },
    [SQ2]: { id: SQ2, campaign_id: CAMPAIGN, name: "FR max bid", type: "SNAP_ADS", start_time: "2026-10-03T08:00:00.000Z", targeting: { geos: [{ country_code: "fr" }] }, placement_v2: { config: "AUTOMATIC" }, billing_event: "IMPRESSION", optimization_goal: "VIDEO_VIEWS", bid_strategy: "LOWEST_COST_WITH_MAX_BID", bid_micro: 1_000_000, lifetime_budget_micro: 70_000_000, delivery_constraint: "LIFETIME_BUDGET" },
    [SQ_SMART]: { id: SQ_SMART, campaign_id: SMART, name: "Smart squad", type: "SNAP_ADS", start_time: "2099-01-01T08:00:00.000Z", targeting: { geos: [{ country_code: "fr" }] }, placement_v2: { config: "AUTOMATIC" }, billing_event: "IMPRESSION", optimization_goal: "IMPRESSIONS", bid_strategy: "AUTO_BID", daily_budget_micro: 20_000_000, delivery_constraint: "DAILY_BUDGET" },
    [INTO]: { id: INTO, ad_account_id: ACCOUNT, name: "Winter", start_time: "2026-11-01T08:00:00.000Z", end_time: "2099-01-01T08:00:00.000Z", objective_v2_properties: { objective_v2_type: "TRAFFIC" }, buy_model: "AUCTION" },
    [AWARE]: { id: AWARE, ad_account_id: ACCOUNT, name: "Awareness", objective_v2_properties: { objective_v2_type: "AWARENESS_AND_ENGAGEMENT" }, buy_model: "AUCTION" },
    [SMART2]: { id: SMART2, ad_account_id: ACCOUNT, name: "Smart swipes", objective_v2_properties: { objective_v2_type: "AWARENESS_AND_ENGAGEMENT" }, pacing_level: "CAMPAIGN", daily_budget_micro: 30_000_000, shared_properties: { shared_optimization_goal: "SWIPES", shared_ad_squad_bid_strategy: "AUTO_BID" } },
    [SMART_TRAFFIC]: { id: SMART_TRAFFIC, ad_account_id: ACCOUNT, name: "Smart traffic", objective_v2_properties: { objective_v2_type: "TRAFFIC" }, pacing_level: "CAMPAIGN", daily_budget_micro: 30_000_000, shared_properties: { shared_optimization_goal: "SWIPES", shared_ad_squad_bid_strategy: "AUTO_BID" } },
    [SQ_INTO]: { id: SQ_INTO, campaign_id: INTO, name: "Winter squad", type: "SNAP_ADS" },
    [SQ_AWARE]: { id: SQ_AWARE, campaign_id: AWARE, name: "Awareness squad", type: "SNAP_ADS" },
    [id(21)]: { id: id(21), ad_account_id: ACCOUNT, type: "WEB_VIEW", top_snap_media_id: id(31) },
    [id(22)]: { id: id(22), ad_account_id: ACCOUNT, type: "SNAP_AD", top_snap_media_id: id(32) },
    [id(23)]: { id: id(23), ad_account_id: ACCOUNT, type: "COMPOSITE", composite_properties: { creative_ids: [id(21), id(22)] } },
    [id(24)]: { id: id(24), ad_account_id: ACCOUNT, type: "WEB_VIEW", render_type: "DYNAMIC", dynamic_render_properties: { dynamic_template_id: "t" } },
    [id(31)]: { id: id(31), ad_account_id: ACCOUNT, type: "IMAGE" },
    [id(32)]: { id: id(32), ad_account_id: ACCOUNT, type: "VIDEO" },
  };
  const squads = [SQ1, SQ2, SQ_OTHER, SQ_SMART, SQ_LIFE].map(s => ({ sub_request_status: "SUCCESS", adsquad: s === SQ_OTHER ? { id: s, campaign_id: id(9) } : { id: s, campaign_id: entities[s].campaign_id, name: entities[s].name } }));
  const ads = [
    { id: id(41), ad_squad_id: SQ1, name: "Image", type: "REMOTE_WEBPAGE", creative_id: id(21), status: "ACTIVE", review_status: "APPROVED" },
    { id: id(42), ad_squad_id: SQ1, name: "Video", type: "SNAP_AD", creative_id: id(22) },
    { id: id(43), ad_squad_id: SQ2, name: "Story", type: "STORY", creative_id: id(23) },
    { id: id(44), ad_squad_id: SQ2, name: "Catalogue", type: "REMOTE_WEBPAGE", creative_id: id(24) },
    { id: id(45), ad_squad_id: SQ_SMART, name: "Smart ad", type: "SNAP_AD", creative_id: id(22) },
  ].map(ad => ({ sub_request_status: "SUCCESS", ad }));
  let next = 900;
  const writes: { name: string; args: Record<string, any> }[] = [];
  const call = vi.fn<ExecuteTool>(async (name, args: any) => {
    if (READS.has(name) && !READS.get(name)!.safeParse(args).success) return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: `Invalid ${name} arguments.` }) }] };
    if (name === "snapchat_health_check") return output(entities[ACCOUNT]);
    if (name === "snapchat_get_entity") {
      const entity = entities[args.entityId];
      if (!entity || entity.ad_account_id && entity.ad_account_id !== args.adAccountId) return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: "Snap entity does not belong to the selected ad account." }) }] };
      return output(entity);
    }
    if (name === "snapchat_get_adsquads") return output(args.cursor ? { adsquads: squads.slice(2) } : { adsquads: squads.slice(0, 2), paging: { next_link: `https://adsapi.snapchat.com/v1/adaccounts/${ACCOUNT}/adsquads?cursor=c2&limit=1000` } });
    if (name === "snapchat_get_ads") return output({ ads });
    if (!args.confirm) return output({ preview: true, providerValidated: false });
    writes.push({ name, args });
    const kind = name.slice("snapchat_create_".length), entity = { id: id(++next), ...args.spec, status: "PAUSED" };
    return output({ applied: true, [kind + "s"]: [{ [kind]: entity }], verification: { confirmed: true, entityId: entity.id } });
  });
  return { call, writes };
}

describe("prepare_campaign_duplicate (Snapchat)", () => {
  it("recreates the campaign and its squads from their own settings, moves the started window forward and reuses the creatives", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-30T12:00:00Z"));
    try {
      const { store } = await memoryStore(metaPlan());
      const { call, writes } = snapAccount();
      const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "snapchat_ads", accountId: ACCOUNT, campaignId: CAMPAIGN, name: "ISO copy" }, deps(store, call));
      const steps = draft.targets[0].steps;
      expect(steps.map((s: any) => s.id)).toEqual(["campaign", "adsquad_1", "ad_1_1", "ad_1_2", "adsquad_2", "ad_2_1"]);
      expect(draft.brief).toContain("Catalog ads not copied: Catalogue");
      expect(draft.targets[0]).toMatchObject({ platform: "snapchat_ads", accountId: ACCOUNT, currency: "EUR" });
      expect(draft.targets[0].formats.sort()).toEqual(["image", "story", "video"]);
      const [campaign, squad, image, , lifetime] = steps.map((s: any) => s.arguments);
      expect(campaign.spec).toEqual({ name: "ISO copy", start_time: "2026-10-30T12:30:00.000Z", end_time: "2026-11-13T12:30:00.000Z", objective_v2_properties: { objective_v2_type: "TRAFFIC" }, buy_model: "AUCTION" });
      expect(squad.spec).toEqual({
        name: "FR swipes", type: "SNAP_ADS", start_time: "2026-10-31T12:30:00.000Z", end_time: "2026-11-10T12:30:00.000Z",
        targeting: { regulated_content: false, geos: [{ country_code: "fr" }], demographics: [{ min_age: "18", languages: ["fr"] }], enable_targeting_expansion: true, auto_expansion_options: { custom_audience_expansion_option: { enabled: false } } },
        placement_v2: { config: "CUSTOM", platforms: ["SNAPCHAT"], snapchat_positions: ["INSTREAM"] }, billing_event: "IMPRESSION", optimization_goal: "SWIPES", bid_strategy: "AUTO_BID",
        daily_budget_micro: 5_000_000, delivery_constraint: "DAILY_BUDGET", pacing_type: "STANDARD", forced_view_setting: "NONE",
      });
      expect(lifetime.spec).toMatchObject({ bid_strategy: "LOWEST_COST_WITH_MAX_BID", bid_micro: 1_000_000, lifetime_budget_micro: 70_000_000, delivery_constraint: "LIFETIME_BUDGET" });
      expect(image.spec).toEqual({ name: "Image", type: "REMOTE_WEBPAGE", creative_id: id(21) });

      let launch = await store.approve(await store.read(draft.id));
      for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env, async () => {})).launch;
      expect(launchView(launch).status).toBe("created_paused");
      expect(writes.map(w => w.name)).toEqual(["snapchat_create_campaign", "snapchat_create_adsquad", "snapchat_create_ad", "snapchat_create_ad", "snapchat_create_adsquad", "snapchat_create_ad"]);
      expect(writes[1].args.parentId).toBe(id(901));
      expect(writes.slice(2, 4).every(w => w.args.parentId === id(902))).toBe(true);
      expect(writes[5].args.parentId).toBe(id(905));
      expect(writes.every(w => w.args.adAccountId === ACCOUNT && !("status" in w.args.spec))).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("keeps Smart Budgets on the campaign and copies only the chosen squads", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = snapAccount();
    const draft: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "snapchat_ads", accountId: ACCOUNT, campaignId: SMART, name: "Smart copy", adSetIds: [SQ_SMART], includeAds: false }, deps(store, call));
    const [campaign, squad] = draft.targets[0].steps.map((s: any) => s.arguments);
    expect(draft.targets[0].steps).toHaveLength(2);
    expect(campaign.spec).toEqual({ name: "Smart copy", pacing_level: "CAMPAIGN", daily_budget_micro: 20_000_000, shared_properties: { shared_optimization_goal: "IMPRESSIONS", shared_ad_squad_bid_strategy: "AUTO_BID" }, start_time: "2099-01-01T08:00:00.000Z", objective_v2_properties: { objective_v2_type: "AWARENESS_AND_ENGAGEMENT" } });
    expect(squad.spec).not.toHaveProperty("daily_budget_micro");
    expect(squad.spec).not.toHaveProperty("delivery_constraint");
    expect(draft.brief).toContain("Smart Budgets");
    const life: any = await launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "snapchat_ads", accountId: ACCOUNT, campaignId: SMART_LIFE, name: "Life copy", includeAds: false }, deps(store, call));
    expect(life.targets[0].steps[1].arguments.spec).toMatchObject({ delivery_constraint: "LIFETIME_BUDGET", bid_micro: 1_000_000 });
    expect(life.targets[0].steps[1].arguments.spec).not.toHaveProperty("lifetime_budget_micro");
  });

  it("refuses a campaign outside the account, reserved buying and unknown squads before preparing anything", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = snapAccount();
    const ask = (campaignId: string, extra: Record<string, unknown> = {}) => launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "snapchat_ads", accountId: ACCOUNT, campaignId, name: "x", ...extra }, deps(store, call));
    await expect(ask(id(99))).rejects.toThrow("not in the selected Snapchat account");
    await expect(ask(RESERVED)).rejects.toThrow("Reserved");
    await expect(ask(CAMPAIGN, { adSetIds: [SQ_OTHER] })).rejects.toThrow(SQ_OTHER);
    expect(writes).toHaveLength(0);
  });

  it("drops only Snap's own defaults from read settings", () => {
    expect(snapSettings({ daily_budget_micro: 0, lifetime_budget_micro: null, bid_micro: 0, name: "", targeting: { auto_expansion_options: { interest_expansion_option: { enabled: true } } } }, ["daily_budget_micro", "lifetime_budget_micro", "bid_micro", "name", "targeting"]))
      .toEqual({ targeting: {} });
  });
});

describe("prepare_campaign_duplicate (Snapchat) at the ad squad and ad levels", () => {
  const ask = (store: any, call: ExecuteTool, args: Record<string, unknown>) => launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "snapchat_ads", accountId: ACCOUNT, ...args }, deps(store, call));
  const run = async (store: any, call: ExecuteTool, draftId: string) => {
    let launch = await store.approve(await store.read(draftId));
    for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env, async () => {})).launch;
    return launch;
  };
  const at = async <T>(iso: string, f: () => Promise<T>) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(iso)); try { return await f(); } finally { vi.useRealTimers(); } };
  it("copies an ad squad with its ads into another campaign of the account, under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = snapAccount();
    const draft: any = await at("2026-10-30T12:00:00Z", () => ask(store, call, { level: "adset", campaignId: CAMPAIGN, adSetIds: [SQ1], intoCampaignId: INTO, name: "FR swipes T1" }));
    expect(draft.targets[0].steps.map((s: any) => s.id)).toEqual(["adsquad_1", "ad_1_1", "ad_1_2"]);
    expect(draft.targets[0].steps[0].arguments).toMatchObject({ parentId: INTO, spec: { name: "FR swipes T1", start_time: "2026-10-30T12:30:00.000Z", end_time: "2026-11-09T12:30:00.000Z", daily_budget_micro: 5_000_000 } });
    expect(draft.title).toBe("Copy of FR swipes T1 from Back to School");
    expect(draft.brief).toContain(`1 ad squad and 2 ads, into campaign ${INTO}`);
    expect(launchView(await run(store, call, draft.id)).status).toBe("created_paused");
    expect(writes.map(w => [w.name, w.args.parentId])).toEqual([["snapchat_create_adsquad", INTO], ["snapchat_create_ad", id(901)], ["snapchat_create_ad", id(901)]]);
    expect(writes[0].args.spec.name).toBe("FR swipes T1");
  });
  it("copies ad squads into their own campaign without their ads, keeping their names", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = snapAccount();
    const draft: any = await at("2026-10-05T12:00:00Z", () => ask(store, call, { level: "adset", campaignId: CAMPAIGN, adSetIds: [SQ1, SQ2], includeAds: false }));
    expect(draft.targets[0].steps.map((s: any) => [s.tool, s.arguments.parentId, s.arguments.spec.name])).toEqual([["snapchat_create_adsquad", CAMPAIGN, "FR swipes"], ["snapchat_create_adsquad", CAMPAIGN, "FR max bid"]]);
    expect(draft.brief).toContain("2 ad squads, without their ads, into the same campaign");
  });
  it("copies ads into another ad squad, and one ad under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = snapAccount();
    const two: any = await ask(store, call, { level: "ad", campaignId: CAMPAIGN, adSetIds: [SQ1], adIds: [id(42), id(41)], intoAdSetId: SQ_INTO });
    expect(two.targets[0].steps.map((s: any) => [s.id, s.arguments.parentId, s.arguments.spec])).toEqual([
      ["ad_1", SQ_INTO, { name: "Video", type: "SNAP_AD", creative_id: id(22) }], ["ad_2", SQ_INTO, { name: "Image", type: "REMOTE_WEBPAGE", creative_id: id(21) }],
    ]);
    expect(two.targets[0].formats.sort()).toEqual(["image", "video"]);
    expect(two.brief).toContain(`2 ads of ad squad FR swipes, into ad squad ${SQ_INTO}`);
    const one: any = await ask(store, call, { level: "ad", campaignId: CAMPAIGN, adSetIds: [SQ1], adIds: [id(41)], name: "Image v2" });
    await run(store, call, one.id);
    expect(writes.map(w => [w.name, w.args.parentId, w.args.spec.name])).toEqual([["snapchat_create_ad", SQ1, "Image v2"]]);
  });
  it("refuses a receiving parent of another account, objective, buying or budget, and unknown or catalog ads, before any write", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = snapAccount();
    const tries: [Record<string, unknown>, string][] = [
      [{ level: "adset", campaignId: CAMPAIGN, adSetIds: [SQ1], intoCampaignId: id(99) }, `Campaign ${id(99)} is not in the selected Snapchat account`],
      [{ level: "adset", campaignId: CAMPAIGN, adSetIds: [SQ1], intoCampaignId: AWARE }, "has the objective AWARENESS_AND_ENGAGEMENT and the copied ad squads TRAFFIC"],
      [{ level: "adset", campaignId: CAMPAIGN, adSetIds: [SQ1], intoCampaignId: RESERVED }, "reserved or catalog campaign"],
      [{ level: "adset", campaignId: CAMPAIGN, adSetIds: [SQ1], intoCampaignId: SMART_TRAFFIC }, "runs on a daily Smart Budget and the copied ad squads come from a campaign on ad squad budgets"],
      [{ level: "adset", campaignId: SMART, adSetIds: [SQ_SMART], intoCampaignId: SMART2 }, "shares shared_optimization_goal SWIPES across its ad squads (Smart Budgets), and ad squad Smart squad has optimization_goal IMPRESSIONS"],
      [{ level: "adset", campaignId: CAMPAIGN, adSetIds: [SQ1] }, "ends 2026-10-15T08:00:00.000Z, before the copied ad squads would start"],
      [{ level: "ad", campaignId: CAMPAIGN, adSetIds: [SQ1], adIds: [id(43)] }, `Ads ${id(43)} are not in ad squad ${SQ1}`],
      [{ level: "ad", campaignId: CAMPAIGN, adSetIds: [SQ1], adIds: [id(41)], intoAdSetId: id(98) }, `Ad squad ${id(98)} is not in the selected Snapchat account`],
      [{ level: "ad", campaignId: CAMPAIGN, adSetIds: [SQ1], adIds: [id(41)], intoAdSetId: SQ_AWARE }, "belongs to a campaign with the objective AWARENESS_AND_ENGAGEMENT"],
      [{ level: "ad", campaignId: CAMPAIGN, adSetIds: [SQ2], adIds: [id(44)] }, "are catalog ads"],
    ];
    await at("2026-10-30T12:00:00Z", async () => { for (const [args, message] of tries) await expect(ask(store, call, args)).rejects.toThrow(message); });
    expect(writes).toHaveLength(0);
  });
  it("takes a media plan's dates and budget, and its own receiving parent without reading it", async () => {
    const { call } = snapAccount();
    const now = Date.parse("2026-10-30T12:00:00Z"), base = { platform: "snapchat_ads" as const, accountId: ACCOUNT, includeAds: false };
    const dates = { start: "2026-12-01T09:00:00+01:00", end: "2026-12-11T09:00:00+01:00" }, start_time = "2026-12-01T08:00:00.000Z", end_time = "2026-12-11T08:00:00.000Z";
    const specs = (plan: any) => plan.targets[0].steps.map((s: any) => s.arguments.spec);
    await expect(snapDuplicatePlan({ ...base, campaignId: CAMPAIGN, name: "Plan", overrides: { ...dates, dailyBudget: 50, budgetOn: "campaign" } }, call, now)).rejects.toThrow("shares one optimization goal and one bid strategy");
    const [campaign, squad] = specs(await snapDuplicatePlan({ ...base, campaignId: CAMPAIGN, name: "Plan", adSetIds: [SQ1], overrides: { ...dates, dailyBudget: 50, budgetOn: "campaign" } }, call, now));
    expect(campaign).toMatchObject({ name: "Plan", pacing_level: "CAMPAIGN", shared_properties: { shared_optimization_goal: "SWIPES", shared_ad_squad_bid_strategy: "AUTO_BID" }, daily_budget_micro: 50_000_000, start_time, end_time });
    expect(squad).toMatchObject({ start_time, end_time, delivery_constraint: "DAILY_BUDGET" });
    expect(squad).not.toHaveProperty("daily_budget_micro");
    const split = await snapDuplicatePlan({ ...base, campaignId: CAMPAIGN, name: "Plan", overrides: { ...dates, lifetimeBudget: 100.01 } }, call, now);
    expect(specs(split)[0]).not.toHaveProperty("pacing_level");
    for (const sq of specs(split).slice(1)) {
      expect(sq).toMatchObject({ lifetime_budget_micro: 50_000_000, delivery_constraint: "LIFETIME_BUDGET", start_time, end_time });
      expect(sq).not.toHaveProperty("daily_budget_micro");
    }
    expect(split.brief).toContain("Their dates and budget come from the media plan.");
    await expect(snapDuplicatePlan({ ...base, campaignId: CAMPAIGN, name: "x", overrides: { lifetimeBudget: 100, end: null } }, call, now)).rejects.toThrow("A lifetime budget needs an end date");
    await expect(snapDuplicatePlan({ ...base, level: "adset", campaignId: CAMPAIGN, adSetIds: [SQ1], intoCampaignId: SMART_TRAFFIC, overrides: { dailyBudget: 20 } }, call, now)).rejects.toThrow("where Snap refuses ad squads with a budget of their own");
    const into = { $ref: "c0#/campaigns/0/campaign/id", sample: id(0) }, squadRef = { $ref: "c0s0#/adsquads/0/adsquad/id", sample: id(0) };
    const entities = () => call.mock.calls.filter(([n]) => n === "snapchat_get_entity").map(([, a]: any) => [a.kind, a.entityId]).filter(([k]) => k === "campaign" || k === "adsquad");
    call.mockClear();
    const planned = await snapDuplicatePlan({ ...base, level: "adset", campaignId: CAMPAIGN, adSetIds: [SQ1], intoRef: into, overrides: { dailyBudget: 20 } }, call, now);
    expect(planned.targets[0].steps[0].arguments).toMatchObject({ parentId: into, spec: { daily_budget_micro: 20_000_000, delivery_constraint: "DAILY_BUDGET" } });
    expect(planned.brief).toContain("into a campaign of this proposal");
    expect(entities()).toEqual([["campaign", CAMPAIGN], ["adsquad", SQ1]]);
    call.mockClear();
    const ad = await snapDuplicatePlan({ ...base, level: "ad", campaignId: CAMPAIGN, adSetIds: [SQ1], adIds: [id(41)], intoRef: squadRef }, call, now);
    expect(ad.targets[0].steps.map((s: any) => s.arguments.parentId)).toEqual([squadRef]);
    expect(entities()).toEqual([["campaign", CAMPAIGN], ["adsquad", SQ1]]);
    await expect(snapDuplicatePlan({ ...base, campaignId: CAMPAIGN, name: "x", intoRef: into }, call, now)).rejects.toThrow("intoRef");
  });
});
