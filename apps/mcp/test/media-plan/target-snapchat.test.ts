import { describe, expect, it, vi, afterEach } from "vitest";
import { collect } from "../../src/registry";
import { planSchema } from "../../src/launcher/schema";
import { resolveArguments } from "../../src/launcher/policy";
import type { PlanDocument } from "../../src/media-plan/document";
import { composeMultisources } from "./multisources";

const LINE = "fr-snap-awa-lnch", ACCOUNT = "f9cd9107-0000-4000-8000-000000000001";
const PROFILE = "6b7336d8-0000-4000-8000-000000000001";

type Edit = (doc: PlanDocument) => void;
const snapIdentity = (doc: PlanDocument) => doc.brands.find(b => b.id === "gma")!.identities.find(i => i.platform === "snapchat_ads") as { profileId?: string };
const noProfile: Edit = doc => { delete snapIdentity(doc).profileId; };
const heroFile = (doc: PlanDocument) => doc.creatives.find(c => c.id === "cr-hero-9x16")!.files!.find(x => (x.role ?? "main") === "main")!;
const size = (bytes: number): Edit => doc => { heroFile(doc).byteLength = bytes; };
const noSize: Edit = doc => { delete heroFile(doc).byteLength; };
const line = (change: (l: PlanDocument["lines"][number]) => void): Edit => doc => change(doc.lines.find(l => l.id === LINE)!);
const snap = (...edits: Edit[]) => composeMultisources(["snapchat_ads"], doc => edits.forEach(e => e(doc)));
const demo = () => snap();
const codes = (c: ReturnType<typeof snap>["c"]) => c.blocked.flatMap(b => b.issues.map(i => i.code));
const step = (steps: { id: string; tool: string; arguments: Record<string, any> }[], tool: string) => steps.find(s => s.tool === tool)!;

afterEach(() => vi.unstubAllGlobals());

describe("Snapchat target", () => {
  it("composes the Demo line as the plan stands into paused native steps the Launcher accepts", () => {
    const { t, c } = demo();
    expect(c.blocked).toEqual([]);
    expect(c.proposals).toHaveLength(1);
    const p = c.proposals[0], target = p.plan.targets[0];
    expect(p.lineIds).toEqual([LINE]);
    expect(target).toMatchObject({ platform: "snapchat_ads", accountId: ACCOUNT, currency: "EUR", formats: ["video"] });
    expect(target.steps.map(s => s.tool)).toEqual(["snapchat_create_media", "snapchat_prepare_frozen_upload", "snapchat_upload_frozen_part", "snapchat_finalize_frozen_upload", "snapchat_get_media_status", "snapchat_create_campaign", "snapchat_create_adsquad", "snapchat_create_creative", "snapchat_create_ad"]);
    expect(target.steps.find(s => s.tool === "snapchat_get_media_status")).toMatchObject({ phase: "check", ready: { path: "/ready", equals: true } });
    const steps = target.steps as { id: string; tool: string; arguments: Record<string, any> }[];
    const fin = step(steps, "snapchat_finalize_frozen_upload");
    expect(step(steps, "snapchat_upload_frozen_part").arguments).toMatchObject({ partNumber: 1, sourceUrl: { field: "url" } });
    expect(fin.arguments.partReceipts).toHaveLength(1);
    expect(JSON.stringify(target.steps)).not.toMatch(/"status"/);

    const name = t.campaigns.find(x => x.lineIds.includes(LINE))!.campaignName;
    const campaign = step(steps, "snapchat_create_campaign").arguments.spec;
    expect(campaign).toEqual({ name, start_time: "2026-11-16T00:00:00+01:00", end_time: "2026-12-13T23:59:59+01:00", buy_model: "AUCTION", objective_v2_properties: { objective_v2_type: "AWARENESS_AND_ENGAGEMENT" } });

    const squad = step(steps, "snapchat_create_adsquad");
    expect(squad.arguments.parentId).toMatchObject({ $ref: "c0#/campaigns/0/campaign/id" });
    expect(squad.arguments.spec).toMatchObject({
      type: "SNAP_ADS", start_time: "2026-11-16T00:00:00+01:00", end_time: "2026-12-13T23:59:59+01:00",
      optimization_goal: "IMPRESSIONS", billing_event: "IMPRESSION", bid_strategy: "AUTO_BID", placement_v2: { config: "AUTOMATIC" },
      daily_budget_micro: 5_000_000, delivery_constraint: "DAILY_BUDGET",
      targeting: { geos: [{ country_code: "fr" }], demographics: [{ min_age: 25, max_age: 44 }] },
      cap_and_exclusion_config: { frequency_cap_config: [{ frequency_cap_count: 3, frequency_cap_type: "IMPRESSIONS", time_interval: 7, frequency_cap_interval: "DAYS" }] },
    });
    expect(squad.arguments.spec.name).toBe(t.campaigns.find(x => x.lineIds.includes(LINE))!.adSets[0].name);

    const creative = step(steps, "snapchat_create_creative").arguments.spec;
    expect(creative).toMatchObject({ type: "WEB_VIEW", headline: "Your campaigns in the conversation", brand_name: "Northpeak", call_to_action: "MORE", profile_properties: { profile_id: PROFILE }, top_snap_media_id: { $ref: `${fin.id}#/result/mediaId` } });
    const url = new URL(creative.web_view_properties.url);
    expect(url.origin + url.pathname).toBe("https://www.example.com/");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ utm_source: "snapchat", utm_medium: "paid_social", utm_campaign: name.toLowerCase() });

    const ad = step(steps, "snapchat_create_ad").arguments;
    expect(ad.spec).toMatchObject({ type: "REMOTE_WEBPAGE", creative_id: { $ref: `${step(steps, "snapchat_create_creative").id}#/creatives/0/creative/id` } });
    expect(ad.parentId).toMatchObject({ $ref: `${squad.id}#/adsquads/0/adsquad/id` });
    expect(creative.name).toBe(ad.spec.name);

    expect(p.plan.requirements?.dailyBudget).toEqual({ currency: "EUR", maximum: 5 });
    expect(p.plan.requirements?.fields?.map(f => f.path)).toEqual(expect.arrayContaining(["/spec/name", "/spec/targeting/geos/0/country_code", "/spec/web_view_properties/url"]));
    expect(p.plan.creativeGroups).toEqual([expect.objectContaining({ format: "video", media: [{ assetId: expect.any(String), role: "variant" }] })]);
    expect(p.plan.assets).toEqual([expect.objectContaining({ name: "GMA_Hero_9x16.mp4", mimeType: "video/mp4", mediaId: expect.any(String) })]);
    expect(p.ads).toBe(1);
  });

  it("passes each creation step through the Snapchat tool itself in preview, without any provider call", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const plan = planSchema.parse(demo().c.proposals[0].plan) as never as Parameters<typeof resolveArguments>[2];
    const target = plan.targets[0], tools = collect("snapchat_ads", { accessToken: "TEST" });
    for (const s of target.steps.filter(x => /^snapchat_create_/.test(x.tool))) {
      const handler = tools.find(x => x.name === s.tool)!.handler;
      const r = await handler({ ...resolveArguments(s, target, plan), confirm: false }) as { isError?: boolean; content: { text: string }[] };
      expect(r.isError, `${s.tool}: ${r.content[0].text}`).toBeUndefined();
      expect(JSON.parse(r.content[0].text)).toMatchObject({ preview: true, providerValidated: false });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uploads a 9:16 image in one frozen step and splits a long video in 8 MiB parts", () => {
    const image = snap(line(l => { l.creativeIds = ["cr-static-9x16"]; })).c;
    expect(image.blocked).toEqual([]);
    const steps = image.proposals[0].plan.targets[0].steps;
    expect(steps.slice(0, 3).map(s => s.tool)).toEqual(["snapchat_create_media", "snapchat_upload_frozen_image", "snapchat_get_media_status"]);
    expect(image.proposals[0].plan.targets[0].formats).toEqual(["image"]);
    const video = snap(size(20_000_000)).c;
    const parts = video.proposals[0].plan.targets[0].steps.filter(s => s.tool === "snapchat_upload_frozen_part");
    expect(parts.map(s => s.arguments.partNumber)).toEqual([1, 2, 3]);
    expect(video.proposals[0].plan.targets[0].steps.find(s => s.tool === "snapchat_finalize_frozen_upload")!.arguments.partReceipts).toHaveLength(3);
  });

  it("names every missing prerequisite of a line at once: the public profile and the video's size", () => {
    const { c } = snap(noProfile, noSize);
    expect(c.proposals).toEqual([]);
    expect(codes(c)).toEqual(["IDENTITY_MISSING", "MEDIA_SIZE_UNKNOWN"]);
  });

  it("prepares a traffic line as swipes or landing page views under a TRAFFIC campaign, and limited inventory", () => {
    const traffic = (goal: "link_clicks" | "landing_page_views") => snap(line(l => { l.objectiveId = "obj-tra"; l.optimizationGoal = goal; }), doc => { doc.rules.push({ id: "r-bs", text: "Snapchat: limited inventory.", kind: "brand_safety", scope: { platforms: ["snapchat_ads"] }, params: { inventoryFilter: "limited" }, enforcement: "block" }); }).c;
    for (const [goal, native] of [["link_clicks", "SWIPES"], ["landing_page_views", "LANDING_PAGE_VIEW"]] as const) {
      const c = traffic(goal);
      expect(c.blocked).toEqual([]);
      const steps = c.proposals[0].plan.targets[0].steps;
      expect((steps.find(s => s.tool === "snapchat_create_campaign")!.arguments.spec as any).objective_v2_properties).toEqual({ objective_v2_type: "TRAFFIC" });
      expect(steps.find(s => s.tool === "snapchat_create_adsquad")!.arguments.spec).toMatchObject({ optimization_goal: native, bid_strategy: "AUTO_BID", brand_safety_config: { inventory_option: "LIMITED_INVENTORY" } });
    }
    const standard = snap(doc => { doc.rules.push({ id: "r-bs", text: "Snapchat : inventaire standard.", kind: "brand_safety", scope: { platforms: ["snapchat_ads"] }, params: { inventoryFilter: "standard" }, enforcement: "block" }); }).c;
    expect(codes(standard)).toEqual(["BRAND_SAFETY_NOT_PREPARED"]);
  });

  it("refuses a line without an authorized Snapchat public profile", () => {
    const { c } = snap(noProfile);
    expect(c.proposals).toEqual([]);
    expect(codes(c)).toEqual(["IDENTITY_MISSING"]);
    expect(c.blocked[0].issues[0].message).toMatch(/profile_properties\.profile_id/);
  });

  it("refuses non-9:16 Snapchat Top Snaps", () => {
    const { c } = snap(line(l => { l.creativeIds = ["cr-hero-4x5"]; }));
    expect(c.proposals).toEqual([]);
    expect(codes(c)).toEqual(["SNAP_TOP_SNAP_NOT_9_16"]);
  });

  it("refuses a video whose size the plan does not give, rather than guessing its parts", () => {
    const { c } = snap(noSize);
    expect(codes(c)).toEqual(["MEDIA_SIZE_UNKNOWN"]);
  });

  it("refuses goals and bids it does not prepare on Snapchat", () => {
    expect(codes(snap(line(l => { l.optimizationGoal = "conversions"; })).c)).toEqual(["GOAL_NOT_PREPARED"]);
    expect(codes(snap(line(l => { l.optimizationGoal = "link_clicks"; })).c)).toEqual(["GOAL_NOT_PREPARED"]);
    expect(codes(snap(line(l => { l.bid = { strategy: "cost_cap", amount: 2 }; })).c)).toEqual(["BID_NOT_PREPARED"]);
  });

  it("puts a campaign budget on the campaign as Smart Budgets, its squads mirroring the shared goal and bid (746b13b5)", async () => {
    const { c } = snap(line(l => { l.budget = { ...l.budget, period: "flight", level: "campaign", mode: "lifetime", amount: 140 }; }));
    expect(c.blocked).toEqual([]);
    const steps = c.proposals[0].plan.targets[0].steps;
    expect(steps.find(s => s.tool === "snapchat_create_campaign")!.arguments.spec).toMatchObject({ pacing_level: "CAMPAIGN", lifetime_spend_cap_micro: 140_000_000, shared_properties: { shared_optimization_goal: "IMPRESSIONS", shared_ad_squad_bid_strategy: "AUTO_BID" } });
    const squad = steps.find(s => s.tool === "snapchat_create_adsquad")!.arguments.spec as Record<string, unknown>;
    expect(squad).toMatchObject({ optimization_goal: "IMPRESSIONS", bid_strategy: "AUTO_BID", delivery_constraint: "LIFETIME_BUDGET" });
    expect(squad.daily_budget_micro ?? squad.lifetime_budget_micro).toBeUndefined();
    const plan = planSchema.parse(c.proposals[0].plan) as never as Parameters<typeof resolveArguments>[2], target = plan.targets[0], tools = collect("snapchat_ads", { accessToken: "TEST" });
    for (const s of target.steps.filter(x => /^snapchat_create_(campaign|adsquad)$/.test(x.tool))) {
      const r = await tools.find(x => x.name === s.tool)!.handler({ ...resolveArguments(s, target, plan), confirm: false }) as { isError?: boolean; content: { text: string }[] };
      expect(r.isError, r.content[0].text).toBeUndefined();
    }
  });

  it("refuses budgets under Snapchat's minimum, daily and lifetime (5 per day of flight, E2762)", () => {
    const daily = snap(line(l => { l.budget.amount = 4; })).c;
    expect(codes(daily)).toEqual(["BUDGET_BELOW_PLATFORM_MIN"]);
    const lifetime = snap(line(l => { l.budget = { ...l.budget, period: "flight", mode: "lifetime", amount: 100 }; })).c;
    expect(codes(lifetime)).toEqual(["BUDGET_BELOW_PLATFORM_MIN"]);
    expect(lifetime.blocked[0].issues[0].message).toMatch(/28 days/);
    const enough = snap(line(l => { l.budget = { ...l.budget, period: "flight", mode: "lifetime", amount: 140 }; })).c;
    expect(enough.blocked).toEqual([]);
    expect(enough.proposals[0].plan.targets[0].steps.find(s => s.tool === "snapchat_create_adsquad")!.arguments.spec).toMatchObject({ lifetime_budget_micro: 140_000_000, delivery_constraint: "LIFETIME_BUDGET" });
  });
});
