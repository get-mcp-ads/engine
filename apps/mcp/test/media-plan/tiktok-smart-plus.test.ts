import { afterEach, describe, expect, it, vi } from "vitest";
import { planSchema, stepKey, type Launch, type LaunchPlan } from "../../src/launcher/schema";
import { amendedPlan } from "../../src/media-plan/amend";
import { validateTikTokLaunchStep } from "../../src/launcher/tiktok";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import { modelSchema } from "../../src/tiktok-writes";
import { validatePlan } from "./accept";
import { boundFr } from "./fixtures";

const META = { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: "Halvane FA27" };
const resolved = (v: unknown): unknown => Array.isArray(v) ? v.map(resolved)
  : v && typeof v === "object" ? ("$ref" in v || "$asset" in v ? "1" : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolved(x)]))) : v;
const build = (keys: string[], tune?: (c: ReturnType<typeof translate>["campaigns"][number]) => void) => {
  const { doc, accounts, providerFacts } = boundFr();
  const campaigns = translate(doc, providerFacts).campaigns.filter(c => keys.includes(c.campaignKey));
  if (tune) campaigns.forEach(tune);
  return compose(doc, campaigns, accounts.filter(a => a.platform === "tiktok_ads"), META);
};
afterEach(() => { vi.useRealTimers(); });

describe("TikTok conversions campaigns from a media plan", () => {
  it("are built as upgraded Smart+ with payloads the Smart+ tools accept", () => {
    const c = build(["fr-tt-sal-bf-qtl"]);
    expect(c.blocked).toEqual([]);
    const p = c.proposals[0], target = p.plan.targets[0];
    const writes = target.steps.filter(s => /^tiktok_create_/.test(s.tool));
    expect(writes.map(s => s.tool)).toEqual(["tiktok_create_smart_plus_campaign", "tiktok_create_smart_plus_adgroup", ...Array(writes.length - 2).fill("tiktok_create_smart_plus_ad")]);
    expect(writes.length).toBeGreaterThan(2);
    const [campaign, group, ...ads] = writes.map(s => (s.arguments as any).configuration);
    expect(campaign).toMatchObject({ objective_type: "WEB_CONVERSIONS", sales_destination: "WEBSITE", request_id: expect.stringMatching(/^[1-9]\d{0,18}$/) });
    expect(group).toMatchObject({ promotion_type: "WEBSITE", optimization_goal: "CONVERT", billing_event: "OCPM", targeting_optimization_mode: "MANUAL", targeting_spec: { location_ids: expect.any(Array) }, request_id: expect.stringMatching(/^[1-9]\d{0,18}$/) });
    expect(group).not.toHaveProperty("location_ids");
    expect(group).not.toHaveProperty("pacing");
    expect(group).not.toHaveProperty("brand_safety_type");
    expect(c.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "BRAND_SAFETY_SMART_PLUS", blocking: false })]));
    for (const ad of ads) expect(ad).not.toHaveProperty("call_to_action_list");
    expect(c.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "SMART_PLUS_DYNAMIC_CTA", blocking: false })]));
    for (const ad of ads) expect(ad).toMatchObject({ creative_list: [{ creative_info: { ad_format: "SINGLE_VIDEO", video_info: { video_id: expect.anything() }, image_info: [{ web_uri: expect.anything() }], identity_id: expect.any(String) } }], ad_text_list: [{ ad_text: expect.any(String) }], ad_configuration: { creative_auto_add_toggle: false, creative_auto_enhancement_strategy_list: [], product_info_enabled: "UNSET" } });
    const models = ["SmartPlusCampaignCreateBody", "SmartPlusAdgroupCreateBody", ...ads.map(() => "SmartPlusAdCreateBody")];
    writes.forEach((s, i) => expect(() => modelSchema(models[i]).parse(resolved((s.arguments as any).configuration))).not.toThrow());
    for (const s of writes) expect(() => validateTikTokLaunchStep(target, s, s.arguments as never)).not.toThrow();
    expect(() => validatePlan(planSchema.parse(p.plan) as never)).not.toThrow();
    expect(p.plan.requirements!.fields!.filter(f => f.path === "/configuration/targeting_spec/location_ids")).toHaveLength(1);
    expect(p.plan.creativeGroups!.flatMap(g => g.uses.map(u => u.path))).toEqual(ads.map(() => "/configuration/creative_list/0"));
  });
  it("keeps reach and video views campaigns classic", () => {
    const tools = build(["fr-tt-awa-rent-hlv", "fr-tt-vv-bf-hlv"]).proposals[0].plan.targets[0].steps.map(s => s.tool);
    expect(tools).toContain("tiktok_create_campaign_advanced");
    expect(tools.some(t => t.includes("smart_plus"))).toBe(false);
  });
  it("refuses more than 30 ads in a Smart+ ad group", () => {
    const c = build(["fr-tt-sal-bf-qtl"], camp => { const s = camp.adSets[0]; s.ads = Array.from({ length: 31 }, (_, i) => ({ ...s.ads[0], name: `${s.ads[0].name}_${i}` })); });
    expect(c.blocked[0].issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: "TIKTOK_ADGROUP_TOO_MANY_ADS", blocking: true })]));
  });
  it("says a daily Smart+ campaign budget is an average", () => {
    const c = build(["fr-tt-sal-bf-qtl"], camp => { camp.budget = { level: "campaign", mode: "daily", dailyBudget: 40 } as never; });
    const campaign = c.proposals[0].plan.targets[0].steps.find(s => s.tool === "tiktok_create_smart_plus_campaign")!;
    expect((campaign.arguments as any).configuration).toMatchObject({ budget_optimize_on: true, budget_mode: "BUDGET_MODE_DYNAMIC_DAILY_BUDGET", budget: 40 });
    expect(c.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "SMART_PLUS_DAILY_AVERAGE", blocking: false })]));
  });
});

describe("TikTok lead and app campaigns from a media plan", () => {
  const lead = (camp: ReturnType<typeof translate>["campaigns"][number]) => { camp.objective = "LEAD_GENERATION"; };
  it("stay classic with a warning before 2027-01-01", () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-10T09:00:00Z"));
    const c = build(["fr-tt-sal-bf-qtl"], lead);
    expect(c.blocked).toEqual([]);
    expect(c.proposals[0].plan.targets[0].steps.map(s => s.tool)).toContain("tiktok_create_campaign_advanced");
    expect(c.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "TIKTOK_LEGACY_FLOW", blocking: false })]));
  });
  it("are blocked with their reason after", () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-02T09:00:00Z"));
    const c = build(["fr-tt-sal-bf-qtl"], lead);
    expect(c.proposals).toEqual([]);
    expect(c.blocked[0].issues).toEqual([expect.objectContaining({ code: "TIKTOK_LEGACY_FLOW", blocking: true })]);
  });
});

describe("a refused Smart+ plan launch prepared again", () => {
  it("keeps the created Smart+ campaign and ad group instead of creating them twice", () => {
    const first = build(["fr-tt-sal-bf-qtl"]).proposals[0].plan;
    const plan = planSchema.parse(first) as LaunchPlan, target = plan.targets[0];
    const last = target.steps.length - 1;
    const steps = Object.fromEntries(target.steps.map((st, i) => [stepKey(target, st), i < last ? { status: "succeeded", result: { id: `n${i}` } } : { status: "blocked" }]));
    const launch = { id: "00000000-0000-4000-8000-0000000000bb", revision: 1, hash: "b".repeat(64), requestId: "r", plan, approvedAt: "2026-12-09T10:00:00Z", createdAt: "2026-12-09T09:59:00Z", steps } as unknown as Launch;
    const next = build(["fr-tt-sal-bf-qtl"]).proposals[0].plan;
    const { plan: amended, renamed } = amendedPlan(launch, next, () => true);
    const kept = amended.targets[0].steps;
    for (const tool of ["tiktok_create_smart_plus_campaign", "tiktok_create_smart_plus_adgroup"]) {
      const mine = kept.filter(st => st.tool === tool);
      expect(mine).toHaveLength(1);
      expect((mine[0].arguments as any).configuration.request_id).toBe((target.steps.find(st => st.tool === tool)!.arguments as any).configuration.request_id);
    }
    expect(renamed.size).toBe(0);
  });
});

describe("Smart+ ads from a plan with a custom identity", () => {
  it("keep the plan's button", () => {
    const { doc, accounts, providerFacts } = boundFr();
    for (const b of doc.brands) for (const i of (b.identities ?? []) as any[]) if (i.platform === "tiktok_ads") { i.identityType = "CUSTOMIZED_USER"; delete i.authorizedBcId; }
    const camp = translate(doc, providerFacts).campaigns.find(x => x.campaignKey === "fr-tt-sal-bf-qtl")!;
    const c = compose(doc, [camp], accounts.filter(a => a.platform === "tiktok_ads"), META);
    const ads = c.proposals[0].plan.targets[0].steps.filter(s => s.tool === "tiktok_create_smart_plus_ad");
    for (const ad of ads) expect((ad.arguments as any).configuration.call_to_action_list).toEqual([{ call_to_action: expect.any(String) }]);
    expect(c.warnings.some(w => w.code === "SMART_PLUS_DYNAMIC_CTA")).toBe(false);
  });
});
