import { describe, expect, it } from "vitest";
import { checkTikTokBudgets } from "../../src/launcher/tiktok-budgets";
import { planSchema, type LaunchPlan } from "../../src/launcher/schema";
import { ref } from "./fixtures";

type Step = LaunchPlan["targets"][number]["steps"][number];
const campaign: Step = { id: "campaign", label: "Create campaign", tool: "tiktok_create_campaign_advanced", phase: "build", arguments: { currency: "EUR", configuration: { campaign_name: "Check", objective_type: "TRAFFIC" } } };
const group = (extra: Record<string, unknown>): Step => ({ id: "group", label: "Create ad group", tool: "tiktok_create_adgroup", phase: "build", arguments: { currency: "EUR", configuration: {
  campaign_id: ref("campaign", "/result/campaign_id"), adgroup_name: "France", promotion_type: "WEBSITE", optimization_goal: "CLICK", billing_event: "CPC",
  location_ids: ["3017382"], schedule_type: "SCHEDULE_FROM_NOW", schedule_start_time: "2027-01-01T10:00:00Z", placement_type: "PLACEMENT_TYPE_NORMAL", placements: ["PLACEMENT_TIKTOK"], ...extra } } });
const plan = (steps: Step[], currency = "EUR"): LaunchPlan => planSchema.parse({ title: "Check", brief: "Paused TikTok traffic campaign.", assets: [], targets: [{ id: "tiktok", platform: "tiktok_ads", accountId: "456", currency, formats: ["video"], steps }] });

describe("TikTok ad group daily budget minimum, before approval", () => {
  it("refuses a daily ad group budget under 20 EUR, as TikTok does at creation", () => {
    let err: any;
    try { checkTikTokBudgets(plan([campaign, group({ budget: 15, budget_mode: "BUDGET_MODE_DAY" })])); } catch (e) { err = e; }
    expect(err.code).toBe("TIKTOK_BUDGET_BELOW_MINIMUM");
    expect(err.message).toContain('TikTok ad group "France" (tiktok/group) has a daily budget of 15 EUR; TikTok requires at least 20 EUR a day per ad group');
  });
  it("accepts 20 a day, a lifetime budget, a currency without a known minimum, and a step already created", () => {
    expect(() => checkTikTokBudgets(plan([campaign, group({ budget: 20, budget_mode: "BUDGET_MODE_DAY" })]))).not.toThrow();
    expect(() => checkTikTokBudgets(plan([campaign, group({ budget: 15, budget_mode: "BUDGET_MODE_TOTAL" })]))).not.toThrow();
    expect(() => checkTikTokBudgets(plan([campaign, group({ budget: 15, budget_mode: "BUDGET_MODE_DAY" })], "JPY"))).not.toThrow();
    expect(() => checkTikTokBudgets(plan([campaign, group({ budget: 15, budget_mode: "BUDGET_MODE_DAY" })]), (_t, s) => s.id === "group")).not.toThrow();
  });
});
