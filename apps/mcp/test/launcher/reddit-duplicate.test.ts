import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeLaunch, launchView, type ExecuteTool } from "../../src/launcher/engine";
import { launcherWorkspace } from "../../src/launcher/workspace";
import { redditDuplicatePlan } from "../../src/launcher/duplicate";
import { validatePlan } from "../../src/launcher/policy";
import { memoryStore, metaPlan } from "./fixtures";

type Row = Record<string, unknown>;
const output = (v: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(v) }], ...(isError ? { isError } : {}) });
const env = { LAUNCHER_MODE: "production" };
const user = { orgId: "x", clerkUserId: "u", plan: "enterprise" as const, orgCreatedAt: "2026-01-01", dev: true };
const ACCOUNT = "a2_demoacct01", PROFILE = "t2_demouser01";
const CBO = "2596975526873106378", FR1 = "2624152601442687572", SPRING = "2625080088503738251", LAUNCH = "2624970313384314906", AWARENESS = "2625008507582532552", SALES = "2625069865053439185";
const GROUP_A = "2596976931958710114", GROUP_B = "2596976957625570075", CLICK = "2625080111783523718", CLICK2 = "2625080111783523719", LAUNCH_GROUP = "2624970340524319153", FR1_GROUP = "2624152601442687600";
const stamps = { created_at: "2026-10-31T17:10:21.422000+00:00", modified_at: "2026-10-31T17:17:01.206000+00:00" };
const campaignRow = (id: string, name: string, objective: string, extra: Row = {}): Row => ({ id, ad_account_id: ACCOUNT, name, objective, funding_instrument_id: null, delivery_status: ["CAMPAIGN_PAUSED", "NO_ACTIVE_CHILDREN"], effective_status: "CAMPAIGN_PAUSED", configured_status: "PAUSED",
  goal_value: null, goal_type: null, ...stamps, special_ad_categories: null, spend_cap: null, app_id: null, skadnetwork_metadata: null, age_restriction: "NO_AGE_RESTRICTION", bid_strategy: null, bid_type: null, bid_value: null,
  end_time: null, is_campaign_budget_optimization: false, optimization_goal: null, start_time: null, view_through_conversion_type: null, invoice_label: null, conversion_pixel_id: "", is_max: false, use_catalog: false, schedule: [], type: "MANUAL", ...extra });
const signUp = { objective: "CONVERSIONS", is_campaign_budget_optimization: true, goal_type: "DAILY_SPEND", bid_strategy: "BIDLESS", bid_type: "CPM", optimization_goal: "SIGN_UP", view_through_conversion_type: "SEVEN_DAY_CLICKS", conversion_pixel_id: ACCOUNT };
const campaigns: Row[] = [
  campaignRow(CBO, "GMA · Test1 · Sign-up · CBO", "CONVERSIONS", { ...signUp, funding_instrument_id: "2068923", configured_status: "ACTIVE", effective_status: "ACTIVE", goal_value: 35000000, special_ad_categories: ["NONE"], spend_cap: 1000000000, start_time: "2026-09-24T00:00:00+00:00" }),
  campaignRow(FR1, "GMA · FR1 · Sign-up · CBO", "CONVERSIONS", { ...signUp, goal_value: 15000000, start_time: "2026-10-31T00:00:00+00:00", view_through_conversion_type: "SEVEN_DAY_CLICKS_ONE_DAY_VIEW" }),
  campaignRow(SPRING, "RDT|FR|GMA|TRA|SPR", "CLICKS"),
  campaignRow(LAUNCH, "FR_GMA_TRA_LNCH_RDT_202611", "CLICKS"),
  campaignRow(AWARENESS, "GMA-ES-RDT-AWA-XMAS", "IMPRESSIONS"),
  campaignRow(SALES, "RDT|FR|GMA|SAL|SPR", "CONVERSIONS"),
  campaignRow("2700000000000000001", "Catalogue", "CATALOG_SALES", { use_catalog: true }),
  campaignRow("2700000000000000002", "Leads", "LEAD_GENERATION"),
  campaignRow("2700000000000000003", "Beers", "CLICKS", { age_restriction: "AGE_21_AND_UP" }),
];
const targeting = (extra: Row = {}): Row => ({ communities: [], custom_audience_ids: [], excluded_communities: [], excluded_custom_audience_ids: [], excluded_geolocations: [], excluded_keywords: [], expand_targeting: false, geolocations: ["FR"],
  interests: [], devices: [], locations: ["FEED"], platforms: ["ALL"], view_modes: ["ALL"], suppression_event_types: [], gender: null, carriers: [], keywords: [], age_targeting: {}, languages: null, ...extra });
const groupRow = (id: string, campaign_id: string, name: string, extra: Row = {}): Row => ({ ad_account_id: ACCOUNT, bid_strategy: "BIDLESS", bid_type: "CPC", bid_value: null, campaign_id, configured_status: "PAUSED", delivery_status: ["CAMPAIGN_PAUSED", "AD_GROUP_PAUSED"],
  effective_status: "CAMPAIGN_PAUSED", end_time: null, goal_type: "DAILY_SPEND", goal_value: 5000000, id, name, optimization_goal: null, start_time: null, targeting: targeting(), ...stamps, app_id: null, skadnetwork_metadata: null,
  campaign_objective_type: null, view_through_conversion_type: null, is_campaign_budget_optimization: false, product_set_id: null, shopping_type: null, conversion_pixel_id: ACCOUNT, schedule: [], saved_audience_id: null, ...extra });
const cboGroup = { bid_type: "CPM", goal_value: null, optimization_goal: "SIGN_UP", start_time: "2026-09-24T00:00:00+00:00", view_through_conversion_type: "SEVEN_DAY_CLICKS", is_campaign_budget_optimization: true };
const groups: Row[] = [
  groupRow(GROUP_A, CBO, "A · Media buyers · US-UK-CA-AU · All devices", { ...cboGroup, configured_status: "ACTIVE", targeting: targeting({ communities: ["googleads", "FacebookAds"], excluded_geolocations: ["PK", "IN"], geolocations: [], platforms: ["MOBILE_WEB", "MOBILE_NATIVE", "DESKTOP"], languages: ["EN"] }) }),
  groupRow(GROUP_B, CBO, "B · AI builders · US-UK-CA-AU-DE-NL-FR · All devices", { ...cboGroup, targeting: targeting({ communities: ["ClaudeAI", "mcp"], age_targeting: { min_age: 25 } }) }),
  groupRow("2596976957625570099", CBO, "Old", { ...cboGroup, configured_status: "DELETED" }),
  groupRow(CLICK, SPRING, "FR|BRD2565|CLICK", { start_time: "2026-11-15T23:00:00+00:00", end_time: "2027-01-31T23:00:00+00:00" }),
  groupRow(CLICK2, SPRING, "FR|BRD2565|CLICK|RT", { bid_strategy: "MANUAL_BIDDING", bid_value: 400000, start_time: "2026-11-15T23:00:00+00:00", end_time: "2027-01-31T23:00:00+00:00" }),
  groupRow(LAUNCH_GROUP, LAUNCH, "FR_BRD2565_CLICK_AUTO_FR", { start_time: "2026-11-15T23:00:00+00:00", end_time: "2026-12-13T23:00:00+00:00" }),
  groupRow(FR1_GROUP, FR1, "FR1 · Builders", { ...cboGroup, view_through_conversion_type: "SEVEN_DAY_CLICKS_ONE_DAY_VIEW", start_time: "2026-10-31T00:00:00+00:00" }),
  groupRow("2625008543103404090", AWARENESS, "ES-BRD1865-REACH", { bid_type: "CPM", end_time: "2026-10-24T23:00:00+00:00", start_time: "2026-10-01T23:00:00+00:00" }),
];
const adRow = (id: string, ad_group_id: string, campaign_id: string, name: string, post_id: string, extra: Row = {}): Row => ({ id, ad_account_id: ACCOUNT, ad_group_id, campaign_id, click_url: `https://www.example.com/?utm_source=reddit&utm_content=${id}`, name,
  post_url: `https://www.reddit.com/comments/${post_id.slice(3)}`, preview_expiry: null, preview_url: null, profile_id: PROFILE, rejection_reason: null, delivery_status: ["AD_PAUSED"], effective_status: "PAUSED", configured_status: "PAUSED", event_trackers: [],
  ...stamps, skadnetwork_metadata: null, campaign_objective_type: null, products: null, shopping_creative: null, click_url_query_parameters: [], extensions: null, post_id, ...extra });
const ads: Row[] = [
  adRow("2600342296181336201", GROUP_A, CBO, "A1 · CPA analysis · v2 · home", "t3_1wrkwzz"),
  adRow("2600342324185219419", GROUP_A, CBO, "A2 · Sheet · home", "t3_1wrkx0y", { click_url_query_parameters: [{ name: "utm_medium", value: "cpc" }] }),
  adRow("2600342589781907850", GROUP_B, CBO, "B1 · CPA analysis · v2 · home", "t3_1wrkwzz", { configured_status: "ACTIVE" }),
  adRow("2600342589781907851", GROUP_B, CBO, "B9 · Gone", "t3_1wrkwzz", { configured_status: "DELETED" }),
  adRow("2625080290113665758", CLICK, SPRING, "CAR|CAR|11", "t3_1xkfnhq"),
  adRow("2625080290113665759", CLICK2, SPRING, "CAR|CAR|12", "t3_1xkfnhq"),
  adRow("2625080290113665760", CLICK2, SPRING, "Shop|Catalog", "t3_1xkfnhq", { shopping_creative: { allow_comments: false } }),
  adRow("2624970520581388906", LAUNCH_GROUP, LAUNCH, "STATIC_IMG_11_FR_V1", "t3_1xkac1t"),
];
const posts: Record<string, string> = { t3_1wrkwzz: "IMAGE", t3_1wrkx0y: "VIDEO", t3_1xkfnhq: "CAROUSEL", t3_1xkac1t: "IMAGE" };

function redditAccount() {
  let next = 900;
  const writes: { name: string; args: Record<string, any> }[] = [];
  const call = vi.fn<ExecuteTool>(async (name, args: any) => {
    const one = (list: Row[]) => {
      const found = list.find(r => r.id === args.id);
      return found ? output(found) : output({ error: "Reddit entity does not belong to the selected ad account.", noAutomaticRetry: "x" }, true);
    };
    switch (name) {
      case "reddit_health_check": return output({ account: { id: ACCOUNT, currency: "EUR", time_zone_id: "Europe/Amsterdam" }, mode: "real account" });
      case "reddit_get_campaign": return one(campaigns);
      case "reddit_get_ad_group": return one(groups);
      case "reddit_get_post": return posts[args.id] ? output({ id: args.id, profile_id: PROFILE, creative: { type: posts[args.id], headline: "Run your ad platforms" } }) : output({ error: "Reddit profile is not attached to the selected account." }, true);
      case "reddit_get_ad_groups": return output({ data: groups, next_cursor: null, truncated: false });
      case "reddit_get_ads": return args.cursor === "p2" ? output({ data: ads.slice(4), next_cursor: null, truncated: false }) : output({ data: ads.slice(0, 4), next_cursor: "p2", truncated: true });
    }
    if (!args.confirm) return output({ preview: true, method: "POST", data: args.data, providerValidation: false });
    writes.push({ name, args });
    return output({ data: { ...args.data, id: String(++next), ad_account_id: ACCOUNT } });
  });
  return { call, writes };
}
const deps = (store: any, call: ExecuteTool) => ({ store, env, account: user, accessible: vi.fn(async () => {}), call });
const ask = (store: any, call: ExecuteTool, args: Row) => launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "reddit_ads", accountId: ACCOUNT, ...args }, deps(store, call)) as Promise<any>;
async function run(store: any, call: ExecuteTool, id: string) {
  let launch = await store.approve(await store.read(id));
  for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env, async () => {})).launch;
  return launch;
}
const data = (step: any) => step.arguments.data;
const reads = (call: ReturnType<typeof redditAccount>["call"], tool: string) => call.mock.calls.filter(([name]) => name === tool).map(([, args]) => args.id);

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-01T10:20:00Z")); });
afterEach(() => { vi.useRealTimers(); });

describe("prepare_campaign_duplicate (Reddit)", () => {
  it("recreates a CBO campaign, its ad groups and ads on the same posts, paused, then creates them once with the new IDs", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = redditAccount();
    const draft = await ask(store, call, { campaignId: CBO, name: "GMA · Test1 · Sign-up · CBO · copy" });
    expect(writes).toHaveLength(0);
    const steps = draft.targets[0].steps;
    expect(steps.map((s: any) => [s.id, s.tool])).toEqual([["campaign", "reddit_create_campaign"], ["ad_group_1", "reddit_create_ad_group"], ["ad_1_1", "reddit_create_ad"], ["ad_1_2", "reddit_create_ad"], ["ad_group_2", "reddit_create_ad_group"], ["ad_2_1", "reddit_create_ad"]]);
    expect(draft.targets[0]).toMatchObject({ platform: "reddit_ads", accountId: ACCOUNT, currency: "EUR" });
    expect(draft.targets[0].formats.sort()).toEqual(["image", "video"]);
    expect(data(steps[0])).toEqual({ name: "GMA · Test1 · Sign-up · CBO · copy", configured_status: "PAUSED", objective: "CONVERSIONS", funding_instrument_id: "2068923", is_campaign_budget_optimization: true, goal_type: "DAILY_SPEND", goal_value: 35000000,
      bid_strategy: "BIDLESS", bid_type: "CPM", optimization_goal: "SIGN_UP", view_through_conversion_type: "SEVEN_DAY_CLICKS", conversion_pixel_id: ACCOUNT, spend_cap: 1000000000, start_time: "2026-11-01T11:00:00+00:00" });
    expect(data(steps[1])).toEqual({ name: "A · Media buyers · US-UK-CA-AU · All devices", configured_status: "PAUSED", bid_strategy: "BIDLESS", bid_type: "CPM", goal_type: "DAILY_SPEND", optimization_goal: "SIGN_UP",
      view_through_conversion_type: "SEVEN_DAY_CLICKS", conversion_pixel_id: ACCOUNT, start_time: "2026-11-01T11:00:00+00:00", campaign_id: { $ref: "campaign#/data/id", sample: "1" },
      targeting: { communities: ["googleads", "FacebookAds"], excluded_geolocations: ["PK", "IN"], expand_targeting: false, locations: ["FEED"], platforms: ["MOBILE_WEB", "MOBILE_NATIVE", "DESKTOP"], view_modes: ["ALL"], languages: ["EN"] } });
    expect(data(steps[2])).toEqual({ name: "A1 · CPA analysis · v2 · home", configured_status: "PAUSED", post_id: "t3_1wrkwzz", profile_id: PROFILE, click_url: "https://www.example.com/?utm_source=reddit&utm_content=2600342296181336201", ad_group_id: { $ref: "ad_group_1#/data/id", sample: "1" } });
    expect(data(steps[3]).click_url_query_parameters).toEqual([{ name: "utm_medium", value: "cpc" }]);
    expect(reads(call, "reddit_get_post")).toEqual(["t3_1wrkwzz", "t3_1wrkx0y"]);
    expect(draft.brief).toContain("2 ad groups and 3 ads");
    expect(draft.brief).toContain("the ads promote the same posts again");
    expect(draft.brief).toContain("billed to the source campaign's payment method, funding instrument 2068923");
    expect(draft.brief).toContain("the age targeting of ad group B · AI builders");
    expect(draft.brief).not.toContain("Old");

    const launch = await run(store, call, draft.id);
    expect(launchView(launch).status).toBe("created_paused");
    expect(writes.map(w => [w.name, w.args.data.campaign_id ?? w.args.data.ad_group_id ?? null])).toEqual([
      ["reddit_create_campaign", null], ["reddit_create_ad_group", "901"], ["reddit_create_ad", "902"], ["reddit_create_ad", "902"], ["reddit_create_ad_group", "901"], ["reddit_create_ad", "905"],
    ]);
    expect(writes.every(w => w.args.adAccountId === ACCOUNT && w.args.confirm === true && w.args.data.configured_status === "PAUSED")).toBe(true);
    expect(writes.filter(w => w.name === "reddit_create_ad").map(w => w.args.data.post_id)).toEqual(["t3_1wrkwzz", "t3_1wrkx0y", "t3_1wrkwzz"]);
    await executeLaunch(launch, store, call, env, async () => {});
    expect(writes).toHaveLength(6);
  });

  it("copies only the chosen ad groups, optionally without ads, and leaves catalog ads out by name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = redditAccount();
    const spring = await ask(store, call, { campaignId: SPRING, name: "RDT|FR|GMA|TRA|SPR v2", adSetIds: [CLICK2] });
    const steps = spring.targets[0].steps;
    expect(steps.map((s: any) => s.tool)).toEqual(["reddit_create_campaign", "reddit_create_ad_group", "reddit_create_ad"]);
    expect(data(steps[0])).toEqual({ name: "RDT|FR|GMA|TRA|SPR v2", configured_status: "PAUSED", objective: "CLICKS", is_campaign_budget_optimization: false });
    expect(data(steps[1])).toMatchObject({ bid_strategy: "MANUAL_BIDDING", bid_value: 400000, goal_type: "DAILY_SPEND", goal_value: 5000000, start_time: "2026-11-15T23:00:00+00:00", end_time: "2027-01-31T23:00:00+00:00" });
    expect(spring.targets[0].formats).toEqual(["carousel"]);
    expect(spring.brief).toContain("Ads not copied: Shop|Catalog (a catalog ad)");
    const listed = call.mock.calls.length;
    const bare = await ask(store, call, { campaignId: CBO, name: "Bare copy", includeAds: false });
    expect(call.mock.calls.slice(listed).map(([name]) => name)).toEqual(["reddit_health_check", "reddit_get_campaign", "reddit_get_ad_groups"]);
    expect(bare.targets[0].steps.map((s: any) => s.tool)).toEqual(["reddit_create_campaign", "reddit_create_ad_group", "reddit_create_ad_group"]);
    expect(bare.brief).toContain("without their ads");
  });

  it("refuses what the copy cannot keep or does not own, before any write, and replays a request without reading again", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = redditAccount();
    await expect(ask(store, call, { campaignId: "2999999999999999999", name: "Copy" })).rejects.toThrow("Campaign 2999999999999999999 is not in the selected Reddit account a2_demoacct01 (Reddit entity does not belong");
    await expect(ask(store, call, { campaignId: CBO, name: "Copy", adSetIds: [CLICK] })).rejects.toThrow(`Ad groups ${CLICK} are not in campaign ${CBO}`);
    await expect(ask(store, call, { campaignId: "2700000000000000001", name: "Copy" })).rejects.toThrow("Catalog campaigns are not copied");
    await expect(ask(store, call, { campaignId: "2700000000000000002", name: "Copy" })).rejects.toThrow("Lead generation campaigns are not copied");
    await expect(ask(store, call, { campaignId: "2700000000000000003", name: "Copy" })).rejects.toThrow("age restricted (AGE_21_AND_UP)");
    await expect(ask(store, call, { campaignId: SPRING, name: "AB" })).rejects.toThrow("does not fit Reddit's create schema (data.name: invalid string length)");
    await expect(ask(store, call, { campaignId: "t31wrkwzz", name: "Copy" })).rejects.toThrow("Reddit campaign, ad group and ad IDs are numeric");
    expect(writes).toHaveLength(0);
    const args = { requestId: crypto.randomUUID(), platform: "reddit_ads", accountId: ACCOUNT, campaignId: SPRING, name: "Spring copy" };
    const first: any = await launcherWorkspace("prepare_campaign_duplicate", args, deps(store, call));
    const count = call.mock.calls.length;
    const second: any = await launcherWorkspace("prepare_campaign_duplicate", args, deps(store, call));
    expect(second.id).toBe(first.id);
    expect(call.mock.calls.length).toBe(count);
  });
});

describe("prepare_campaign_duplicate (Reddit) at the ad group and ad levels", () => {
  it("copies an ad group with its ads into another campaign of the account, under a new name, after reading that campaign", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = redditAccount();
    const draft = await ask(store, call, { level: "adset", campaignId: SPRING, adSetIds: [CLICK], intoCampaignId: LAUNCH, name: "FR|BRD2565|CLICK|LNCH" });
    expect(reads(call, "reddit_get_campaign")).toEqual([SPRING, LAUNCH]);
    expect(draft.title).toBe("Copy of FR|BRD2565|CLICK|LNCH from RDT|FR|GMA|TRA|SPR");
    expect(draft.brief).toContain(`1 ad group and 1 ad, into campaign ${LAUNCH}`);
    const steps = draft.targets[0].steps;
    expect(steps.map((s: any) => [s.tool, data(s).campaign_id ?? data(s).ad_group_id, data(s).name])).toEqual([
      ["reddit_create_ad_group", LAUNCH, "FR|BRD2565|CLICK|LNCH"], ["reddit_create_ad", { $ref: "ad_group_1#/data/id", sample: "1" }, "CAR|CAR|11"],
    ]);
    expect(launchView(await run(store, call, draft.id)).status).toBe("created_paused");
    expect(writes.map(w => [w.name, w.args.data.campaign_id ?? w.args.data.ad_group_id, w.args.data.name])).toEqual([["reddit_create_ad_group", LAUNCH, "FR|BRD2565|CLICK|LNCH"], ["reddit_create_ad", "901", "CAR|CAR|11"]]);
  });

  it("copies ad groups into their own campaign without ads, and into another CBO campaign with its bidding", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = redditAccount();
    const own = await ask(store, call, { level: "adset", campaignId: CBO, adSetIds: [GROUP_A, GROUP_B], includeAds: false });
    expect(own.targets[0].steps.map((s: any) => [s.tool, data(s).campaign_id, data(s).name])).toEqual([["reddit_create_ad_group", CBO, String(groups[0].name)], ["reddit_create_ad_group", CBO, String(groups[1].name)]]);
    expect(own.brief).toContain("2 ad groups, without their ads, into the same campaign");
    expect(data(own.targets[0].steps[0]).start_time).toBe("2026-11-01T11:00:00+00:00");
    const other = await ask(store, call, { level: "adset", campaignId: CBO, adSetIds: [GROUP_A], intoCampaignId: FR1, includeAds: false });
    expect(data(other.targets[0].steps[0])).toMatchObject({ campaign_id: FR1, view_through_conversion_type: "SEVEN_DAY_CLICKS_ONE_DAY_VIEW", goal_type: "DAILY_SPEND", optimization_goal: "SIGN_UP" });
    expect(data(other.targets[0].steps[0])).not.toHaveProperty("goal_value");
    expect(other.brief).toContain(`A · Media buyers · US-UK-CA-AU · All devices takes the bidding of campaign ${FR1}`);
  });

  it("copies ads into another ad group of the campaign, and one ad under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = redditAccount();
    const two = await ask(store, call, { level: "ad", campaignId: CBO, adSetIds: [GROUP_A], adIds: ["2600342324185219419", "2600342296181336201"], intoAdSetId: GROUP_B });
    expect(reads(call, "reddit_get_ad_group")).toEqual([GROUP_B]);
    expect(two.targets[0].steps.map((s: any) => [s.id, data(s).ad_group_id, data(s).post_id])).toEqual([["ad_1", GROUP_B, "t3_1wrkx0y"], ["ad_2", GROUP_B, "t3_1wrkwzz"]]);
    expect(two.targets[0].formats.sort()).toEqual(["image", "video"]);
    expect(two.brief).toContain(`2 ads of ad group A · Media buyers · US-UK-CA-AU · All devices, into ad group ${GROUP_B}`);
    const one = await ask(store, call, { level: "ad", campaignId: SPRING, adSetIds: [CLICK], adIds: ["2625080290113665758"], name: "CAR|CAR|11 v2" });
    expect(one.targets[0].steps.map((s: any) => [s.tool, data(s).ad_group_id, data(s).name])).toEqual([["reddit_create_ad", CLICK, "CAR|CAR|11 v2"]]);
    expect(one.title).toBe("Copy of CAR|CAR|11 v2 from RDT|FR|GMA|TRA|SPR");
    await run(store, call, one.id);
    expect(writes.map(w => [w.name, w.args.data.ad_group_id, w.args.data.name, w.args.data.post_id])).toEqual([["reddit_create_ad", CLICK, "CAR|CAR|11 v2", "t3_1xkfnhq"]]);
  });

  it("refuses a parent that is not in the account or that the copies cannot live under, before any write", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = redditAccount();
    const copy = (args: Row) => ask(store, call, args);
    await expect(copy({ level: "adset", campaignId: SPRING, adSetIds: [CLICK], intoCampaignId: "2999999999999999999" })).rejects.toThrow("Campaign 2999999999999999999 is not in the selected Reddit account");
    await expect(copy({ level: "adset", campaignId: SPRING, adSetIds: [CLICK], intoCampaignId: AWARENESS })).rejects.toThrow(`Campaign ${AWARENESS} has the objective IMPRESSIONS and campaign ${SPRING} CLICKS`);
    await expect(copy({ level: "adset", campaignId: CBO, adSetIds: [GROUP_A], intoCampaignId: SALES })).rejects.toThrow(`Campaign ${SALES} does not use campaign budget optimization and campaign ${CBO} does`);
    await expect(copy({ level: "adset", campaignId: SALES, adSetIds: ["1"], intoCampaignId: FR1 })).rejects.toThrow("Ad groups 1 are not in campaign");
    await expect(copy({ level: "adset", campaignId: SPRING, adSetIds: [CLICK, CLICK2], name: "One name" })).rejects.toThrow("renames one copied ad set");
    await expect(copy({ level: "ad", campaignId: CBO, adSetIds: [GROUP_A], adIds: ["2600342589781907850"] })).rejects.toThrow(`Ads 2600342589781907850 are not in ad group ${GROUP_A}`);
    await expect(copy({ level: "ad", campaignId: CBO, adSetIds: [GROUP_A], adIds: ["2600342296181336201"], intoAdSetId: "2999999999999999999" })).rejects.toThrow("Ad group 2999999999999999999 is not in the selected Reddit account");
    await expect(copy({ level: "ad", campaignId: CBO, adSetIds: [GROUP_A], adIds: ["2600342296181336201"], intoAdSetId: LAUNCH_GROUP })).rejects.toThrow(`Ad group ${LAUNCH_GROUP} is in a campaign with the objective CLICKS and these ads in one with CONVERSIONS`);
    await expect(copy({ level: "ad", campaignId: AWARENESS, adSetIds: ["2625008543103404090"], adIds: ["2625008707718638966"] })).rejects.toThrow("ended on 2026-10-24T23:00:00+00:00");
    await expect(copy({ level: "ad", campaignId: SPRING, adSetIds: [CLICK2], adIds: ["2625080290113665760"] })).rejects.toThrow("Ad 2625080290113665760 cannot be copied: a catalog ad");
    expect(writes).toHaveLength(0);
  });
});

describe("Reddit copies for a media plan", () => {
  const now = Date.parse("2026-11-01T10:20:00Z");
  it("writes the plan's dates and splits its daily budget over the copied ad groups, in Reddit's units", async () => {
    const { call } = redditAccount();
    const plan = await redditDuplicatePlan({ platform: "reddit_ads", accountId: ACCOUNT, campaignId: SPRING, name: "RDT|FR|GMA|TRA|WTR", includeAds: true,
      overrides: { start: "2026-12-01T00:00:00+01:00", end: "2026-12-31T23:59:59+01:00", dailyBudget: 25.01, budgetOn: "adsets" } }, call, now);
    validatePlan(plan);
    const groupData = plan.targets[0].steps.filter(s => s.tool === "reddit_create_ad_group").map(s => (s.arguments as any).data);
    expect(groupData.map(d => [d.start_time, d.end_time, d.goal_type, d.goal_value])).toEqual([
      ["2026-11-30T23:00:00+00:00", "2026-12-31T23:00:00+00:00", "DAILY_SPEND", 12500000], ["2026-11-30T23:00:00+00:00", "2026-12-31T23:00:00+00:00", "DAILY_SPEND", 12500000],
    ]);
    expect(plan.brief).toContain("Dates and budget come from the media plan.");
    const cbo = await redditDuplicatePlan({ platform: "reddit_ads", accountId: ACCOUNT, campaignId: CBO, name: "Sign-up winter", includeAds: false,
      overrides: { start: "2026-12-01T00:00:00+01:00", end: "2027-01-01T00:00:00+01:00", lifetimeBudget: 900, budgetOn: "campaign" } }, call, now);
    const [campaign, ...cboGroups] = cbo.targets[0].steps.map(s => (s.arguments as any).data);
    expect(campaign).toMatchObject({ goal_type: "LIFETIME_SPEND", goal_value: 900000000, start_time: "2026-11-30T23:00:00+00:00", end_time: "2026-12-31T23:00:00+00:00" });
    expect(campaign).not.toHaveProperty("spend_cap");
    expect(cboGroups.every(d => d.goal_type === "LIFETIME_SPEND" && !("goal_value" in d) && d.end_time === "2026-12-31T23:00:00+00:00")).toBe(true);
    const copy = (overrides: Record<string, unknown>, campaignId = SPRING) => redditDuplicatePlan({ platform: "reddit_ads", accountId: ACCOUNT, campaignId, name: "Plan copy", includeAds: false, overrides }, call, now);
    await expect(copy({ start: "2026-12-01T00:00:00+01:00", end: null, lifetimeBudget: 100 })).rejects.toThrow("lifetime budget needs an end date");
    await expect(copy({ dailyBudget: 20, budgetOn: "campaign" })).rejects.toThrow("has no campaign budget");
    await expect(copy({ dailyBudget: 20, budgetOn: "adsets" }, CBO)).rejects.toThrow("put the plan's budget on the campaign");
    const open = await copy({ start: "2026-12-01T00:00:00+01:00", end: null });
    expect(open.targets[0].steps.filter(s => s.tool === "reddit_create_ad_group").every(s => !("end_time" in (s.arguments as any).data))).toBe(true);
  });

  it("puts copies under the campaign or ad group the plan creates, by reference, without reading it", async () => {
    const { call } = redditAccount();
    const intoRef = { $ref: "c0#/data/id", sample: "1" };
    const plan = await redditDuplicatePlan({ platform: "reddit_ads", accountId: ACCOUNT, level: "adset", campaignId: SPRING, adSetIds: [CLICK, CLICK2], includeAds: true, intoRef, overrides: { dailyBudget: 10 } }, call, now);
    expect(reads(call, "reddit_get_campaign")).toEqual([SPRING]);
    const steps = plan.targets[0].steps;
    expect(steps.filter(s => s.tool === "reddit_create_ad_group").map(s => [(s.arguments as any).data.campaign_id, (s.arguments as any).data.goal_value])).toEqual([[intoRef, 5000000], [intoRef, 5000000]]);
    expect(plan.brief).toContain("into the campaign this proposal creates");
    validatePlan({ ...plan, targets: [{ ...plan.targets[0], steps: [{ id: "c0", label: "Campaign RDT|FR|GMA|TRA|WTR", tool: "reddit_create_campaign", phase: "build", arguments: { data: { name: "RDT|FR|GMA|TRA|WTR", objective: "CLICKS", configured_status: "PAUSED", is_campaign_budget_optimization: false } } }, ...steps] }] });
    call.mockClear();
    const adRef = { $ref: "c0s0#/data/id", sample: "1" };
    const adsPlan = await redditDuplicatePlan({ platform: "reddit_ads", accountId: ACCOUNT, level: "ad", campaignId: SPRING, adSetIds: [CLICK], adIds: ["2625080290113665758"], includeAds: true, intoRef: adRef, overrides: { dailyBudget: 10 } }, call, now);
    expect(reads(call, "reddit_get_ad_group")).toEqual([]);
    expect(adsPlan.targets[0].steps.map(s => [s.tool, (s.arguments as any).data.ad_group_id])).toEqual([["reddit_create_ad", adRef]]);
    await expect(redditDuplicatePlan({ platform: "reddit_ads", accountId: ACCOUNT, campaignId: SPRING, name: "Copy", includeAds: true, intoRef }, call, now)).rejects.toThrow("belong to the adset and ad levels");
    await expect(redditDuplicatePlan({ platform: "reddit_ads", accountId: ACCOUNT, level: "adset", campaignId: SPRING, adSetIds: [CLICK], intoCampaignId: LAUNCH, includeAds: true, intoRef }, call, now)).rejects.toThrow("intoRef replaces intoCampaignId");
  });
});
