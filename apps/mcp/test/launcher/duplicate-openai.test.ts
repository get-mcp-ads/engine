import { describe, expect, it, vi } from "vitest";
import { planSchema, type LaunchPlan } from "../../src/launcher/schema";
import { launcherWorkspace } from "../../src/launcher/workspace";
import { executeLaunch, launchView, type ExecuteTool } from "../../src/launcher/engine";
import { duplicatePlan, openaiDuplicatePlan } from "../../src/launcher/duplicate";
import { composeMultisources } from "../media-plan/multisources";
import { memoryStore, metaPlan } from "./fixtures";

describe("duplicating a ChatGPT Ads launch", () => {
  const requestIds = (plan: LaunchPlan) => plan.targets.flatMap(t => t.steps.map(s => s.arguments.requestId)).filter((x): x is string => typeof x === "string");

  it("gives every native write of the copy its own stable request ID", async () => {
    const plan = planSchema.parse(composeMultisources(["openai_ads"]).c.proposals[0].plan) as LaunchPlan;
    const { store, launch } = await memoryStore(plan);
    const deps = { store, env: {}, account: { orgId: "x", clerkUserId: "u", plan: "enterprise" as const, orgCreatedAt: "2026-01-01", dev: true }, accessible: vi.fn(async () => {}), call: vi.fn() };
    const original = requestIds(launch.plan);
    expect(original.length).toBeGreaterThan(2);
    const requestId = crypto.randomUUID();
    const copied: any = await launcherWorkspace("duplicate_campaign_launch", { id: launch.id, requestId, title: "Copy" }, deps as never);
    const copy = requestIds((await store.read(copied.id)).plan);
    expect(copy).toHaveLength(original.length);
    expect(copy.every(id => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/.test(id))).toBe(true);
    expect(copy.filter(id => original.includes(id))).toEqual([]);
    expect(new Set(copy).size).toBe(copy.length);
  });
});

const output = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
const missing = { isError: true, content: [{ type: "text", text: JSON.stringify({ error: { code: "PROVIDER_ERROR", message: "ChatGPT Ads returned an error.", status: 404 } }) }] };
function chatgptAccount() {
  let next = 0;
  const writes: { name: string; args: Record<string, any> }[] = [];
  const base = { status: "paused", bidding_type: "clicks", objective: "clicks", billing_event_type: "click", budget: { daily_spend_limit_micros: 15000000 }, mode: null, product_feed_id: null, business_agent_id: null,
    start_time: 1806876000, end_time: 1814133599, targeting: { locations: { include: [{ id: "1000074", type: "country", country_code: "FR", name: "France", region_code: null }] } }, landing_page_configuration: null, conversion_event_setting_ids: [] };
  const campaigns: Record<string, Record<string, unknown>> = {
    cmpn_src: { ...base, id: "cmpn_src", name: "Source" },
    cmpn_dst: { ...base, id: "cmpn_dst", name: "Twin" },
    cmpn_conv: { ...base, id: "cmpn_conv", name: "Leads", bidding_type: "conversions", objective: "conversions" },
    cmpn_feed: { ...base, id: "cmpn_feed", name: "Feed", mode: "product_feed", product_feed_id: "feed_1" },
    cmpn_old: { ...base, id: "cmpn_old", name: "Old", status: "archived" },
    cmpn_target: { ...base, id: "cmpn_target", name: "Targets" },
  };
  const bidding = { billing_event_type: "click", custom_audience_bid_multipliers: [], max_bid_micros: 500000, strategy: "fixed_bid" };
  const groups = [
    { parent: "cmpn_src", id: "adgrp_a", status: "paused", name: "Group A", bidding_config: bidding, context_hints: [], description: null, hide_product_prices: false, product_set: null, landing_page_configuration: null },
    { parent: "cmpn_dst", id: "adgrp_b", status: "paused", name: "Group B", bidding_config: bidding, context_hints: [], product_set: null },
    { parent: "cmpn_feed", id: "adgrp_feed", status: "paused", name: "Feed group", bidding_config: bidding, product_set: { product_feed_id: "feed_1", filters: [] } },
    { parent: "cmpn_target", id: "adgrp_target", status: "paused", name: "Target group", bidding_config: { billing_event_type: "click", target_micros: 500000, target_strategy: "target_cpc" }, context_hints: [], product_set: null },
  ];
  const card = (id: string, name: string, file?: string) => ({ parent: "adgrp_a", id, status: "paused", name, review_status: "approved", landing_page_configuration: null,
    creative: { type: "chat_card", title: "Your campaigns", body: "Run your ad platforms", target_url: "https://www.example.com", ...file ? { file_id: file, image_crop: { x: 0, y: 0, width: 1, height: 1 } } : {} } });
  const ads = [card("ad_card", "Card", "file_1"), card("ad_two", "Second", "file_2"), card("ad_none", "No image")];
  const read = ({ parent: _parent, ...row }: { parent: string }) => row;
  const call = vi.fn<ExecuteTool>(async (name, args: any) => {
    switch (name) {
      case "openai_ads_get_account": return output({ id: "adacct_1", name: "Northpeak Media", currency_code: "EUR", timezone: "Europe/Paris" });
      case "openai_ads_get_campaign": return campaigns[args.campaignId] ? output(campaigns[args.campaignId]) : missing;
      case "openai_ads_get_ad_groups": return output({ data: groups.filter(g => g.parent === args.campaignId).map(read), has_more: false });
      case "openai_ads_get_ad_group": { const group = groups.find(g => g.id === args.adGroupId); return group ? output(read(group)) : missing; }
      case "openai_ads_get_ads": return output({ data: ads.filter(a => a.parent === args.adGroupId).map(read), has_more: false });
      case "openai_ads_get_ad": { const ad = ads.find(a => a.id === args.adId); return ad ? output(read(ad)) : missing; }
    }
    if (!args.confirm) return output({ applied: false, confirmationToken: crypto.randomUUID() });
    writes.push({ name, args });
    const prefix = name === "openai_ads_create_campaign" ? "cmpn" : name === "openai_ads_create_ad_group" ? "adgrp" : "ad";
    return output({ applied: true, action: name, result: { id: `${prefix}_new${++next}`, status: "paused" }, verification: { confirmed: true } });
  });
  return { call, writes };
}

describe("prepare_campaign_duplicate (ChatGPT Ads) at the ad group and ad levels", () => {
  const env = { LAUNCHER_MODE: "production" };
  const deps = (store: any, call: ExecuteTool) => ({ store, env, account: { orgId: "x", clerkUserId: "u", plan: "enterprise" as const, orgCreatedAt: "2026-01-01", dev: true }, accessible: vi.fn(async () => {}), call });
  const run = async (store: any, call: ExecuteTool, id: string) => {
    let launch = await store.approve(await store.read(id));
    for (let i = 0; i < 10 && launchView(launch).status !== "created_paused"; i++) launch = (await executeLaunch(launch, store, call, env as any, async () => {})).launch;
    return launch;
  };
  const ask = (store: any, call: ExecuteTool, args: Record<string, unknown>) =>
    launcherWorkspace("prepare_campaign_duplicate", { requestId: crypto.randomUUID(), platform: "openai_ads", accountId: "adacct_1", campaignId: "cmpn_src", ...args }, deps(store, call)) as Promise<any>;
  const card = { type: "chat_card", title: "Your campaigns", body: "Run your ad platforms", target_url: "https://www.example.com", image_crop: { x: 0, y: 0, width: 1, height: 1 } };

  it("copies an ad group with its ads into another campaign of the account, under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = chatgptAccount();
    const draft = await ask(store, call, { level: "adset", adSetIds: ["adgrp_a"], intoCampaignId: "cmpn_dst", name: "Group A T1" });
    const steps = draft.targets[0].steps;
    expect(steps.map((s: any) => s.tool)).toEqual(["openai_ads_create_ad_group", "openai_ads_create_ad", "openai_ads_create_ad"]);
    expect(steps[0].arguments.body).toEqual({ campaign_id: "cmpn_dst", name: "Group A T1", status: "paused", bidding_config: { billing_event_type: "click", max_bid_micros: 500000, strategy: "fixed_bid" } });
    expect(new Set(steps.map((s: any) => s.arguments.requestId)).size).toBe(3);
    expect(draft.title).toBe("Copy of Group A T1 from Source");
    expect(draft.brief).toContain("1 ad group and 2 ads, into campaign cmpn_dst");
    expect(draft.brief).toContain("Ads without a readable image not copied: No image");
    expect(launchView(await run(store, call, draft.id)).status).toBe("created_paused");
    expect(writes.map(w => [w.name, w.args.body.campaign_id ?? w.args.body.ad_group_id, w.args.body.name])).toEqual([
      ["openai_ads_create_ad_group", "cmpn_dst", "Group A T1"], ["openai_ads_create_ad", "adgrp_new1", "Card"], ["openai_ads_create_ad", "adgrp_new1", "Second"],
    ]);
  });
  it("copies an ad group created since the cost targets with the bid it was created with", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = chatgptAccount();
    const draft = await ask(store, call, { campaignId: "cmpn_target", level: "adset", adSetIds: ["adgrp_target"], includeAds: false });
    expect(draft.targets[0].steps[0].arguments.body.bidding_config).toEqual({ billing_event_type: "click", max_bid_micros: 500000, strategy: "fixed_bid" });
  });

  it("copies an ad group into its own campaign without its ads, keeping its name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call } = chatgptAccount();
    const draft = await ask(store, call, { level: "adset", adSetIds: ["adgrp_a"], includeAds: false });
    expect(draft.targets[0].steps.map((s: any) => [s.tool, s.arguments.body.campaign_id, s.arguments.body.name])).toEqual([["openai_ads_create_ad_group", "cmpn_src", "Group A"]]);
    expect(draft.brief).toContain("1 ad group, without their ads, into the same campaign");
    expect(call.mock.calls.map(([n]) => n)).not.toContain("openai_ads_get_ads");
  });
  it("copies ads into another ad group, and one ad under a new name", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = chatgptAccount();
    const two = await ask(store, call, { level: "ad", adSetIds: ["adgrp_a"], adIds: ["ad_two", "ad_card"], intoAdSetId: "adgrp_b" });
    expect(two.targets[0].steps.map((s: any) => [s.tool, s.arguments.body.ad_group_id, s.arguments.body.name])).toEqual([["openai_ads_create_ad", "adgrp_b", "Second"], ["openai_ads_create_ad", "adgrp_b", "Card"]]);
    expect(two.brief).toContain("2 ads of ad group Group A, into ad group adgrp_b");
    const one = await ask(store, call, { level: "ad", adSetIds: ["adgrp_a"], adIds: ["ad_card"], name: "Card v2" });
    expect(one.targets[0].steps[0].arguments.body).toEqual({ ad_group_id: "adgrp_a", name: "Card v2", status: "paused", creative: { ...card, file_id: "file_1" } });
    await run(store, call, one.id);
    expect(writes.map(w => [w.name, w.args.body.ad_group_id, w.args.body.name])).toEqual([["openai_ads_create_ad", "adgrp_a", "Card v2"]]);
  });
  it("refuses what is not in the account or cannot take the copy, before any write", async () => {
    const { store } = await memoryStore(metaPlan());
    const { call, writes } = chatgptAccount();
    const refused = (args: Record<string, unknown>) => expect(ask(store, call, args)).rejects;
    await refused({ level: "adset", adSetIds: ["adgrp_a"], intoCampaignId: "cmpn_conv" }).toThrow("differs from campaign cmpn_src on bidding_type");
    await refused({ level: "adset", adSetIds: ["adgrp_a"], intoCampaignId: "cmpn_feed" }).toThrow("on mode, product_feed_id");
    await refused({ level: "adset", adSetIds: ["adgrp_a"], intoCampaignId: "cmpn_old" }).toThrow("archived");
    await refused({ level: "adset", adSetIds: ["adgrp_a"], intoCampaignId: "cmpn_gone" }).toThrow("Campaign cmpn_gone could not be read");
    await refused({ level: "adset", adSetIds: ["adgrp_zz"] }).toThrow("Ad groups adgrp_zz are not in campaign cmpn_src");
    await refused({ level: "ad", adSetIds: ["adgrp_a"], adIds: ["ad_none"], intoAdSetId: "adgrp_b" }).toThrow("Ads without a readable image are not copied: No image");
    await refused({ level: "ad", adSetIds: ["adgrp_a"], adIds: ["ad_zz"] }).toThrow("Ads ad_zz are not in ad group adgrp_a");
    await refused({ level: "ad", adSetIds: ["adgrp_a"], adIds: ["ad_card"], intoAdSetId: "adgrp_feed" }).toThrow("serves product feed feed_1");
    await refused({ level: "ad", adSetIds: ["adgrp_a"], adIds: ["ad_card"], intoAdSetId: "adgrp_gone" }).toThrow("Ad group adgrp_gone could not be read");
    await refused({ level: "ad", adSetIds: ["adgrp_a"], adIds: ["x1"] }).toThrow("ad IDs with ad_");
    await refused({ level: "adset", adSetIds: ["adgrp_a"], intoCampaignId: "123" }).toThrow("start with cmpn_");
    await refused({ level: "ad", adSetIds: ["adgrp_a"], adIds: ["ad_card"], intoAdSetId: "grp1" }).toThrow("start with cmpn_");
    expect(writes).toHaveLength(0);
  });
  it("takes a media plan's dates and budget on the campaign, and its own new campaign or ad group as the receiving parent", async () => {
    const dates = { start: "2027-01-04T00:00:00+01:00", end: "2027-03-28T23:59:59+02:00" };
    const camp = await openaiDuplicatePlan({ platform: "openai_ads", accountId: "adacct_1", campaignId: "cmpn_src", name: "T1 copy", includeAds: false, overrides: { ...dates, dailyBudget: 20, budgetOn: "adsets" } }, chatgptAccount().call);
    expect(camp.targets[0].steps[0].arguments.body).toMatchObject({ name: "T1 copy", status: "paused", start_time: 1799017200, end_time: 1806271199, budget: { daily_spend_limit_micros: 20000000 } });
    expect(camp.brief).toContain("The campaign takes the media plan's dates and budget");
    expect(camp.brief).not.toContain("Schedules already started");

    const into = { $ref: "c5#/result/id", sample: "1" }, sets = chatgptAccount();
    const groups = await openaiDuplicatePlan({ platform: "openai_ads", accountId: "adacct_1", level: "adset", campaignId: "cmpn_src", adSetIds: ["adgrp_a"], includeAds: false, intoRef: into, overrides: { ...dates, lifetimeBudget: 300 } }, sets.call);
    expect(groups.targets[0].steps.map(s => (s.arguments.body as Record<string, unknown>).campaign_id)).toEqual([into]);
    expect(groups.brief).toContain("into a campaign of this proposal");
    expect(groups.brief).toContain("the copies follow the receiving campaign's dates and budget");
    expect(sets.call.mock.calls.filter(([n]) => n === "openai_ads_get_campaign").map(([, a]) => a.campaignId)).toEqual(["cmpn_src"]);

    const ads = chatgptAccount();
    const copy = await duplicatePlan({ platform: "openai_ads", accountId: "adacct_1", level: "ad", campaignId: "cmpn_src", adSetIds: ["adgrp_a"], adIds: ["ad_card"], intoRef: { $ref: "c5s0#/result/id", sample: "1" }, includeAds: true }, ads.call);
    expect((copy.targets[0].steps[0].arguments.body as Record<string, unknown>).ad_group_id).toEqual({ $ref: "c5s0#/result/id", sample: "1" });
    expect(copy.brief).toContain("into an ad group of this proposal");
    expect(ads.call.mock.calls.map(([n]) => n)).not.toContain("openai_ads_get_ad_group");
  });
});
