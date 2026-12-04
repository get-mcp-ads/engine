import { afterEach, expect, it, vi } from "vitest";
import { collect } from "../../src/registry";
import { resolveArguments, validatePlan } from "../../src/launcher/policy";
import { planSchema, type LaunchPlan } from "../../src/launcher/schema";
import { nativePayload } from "../../src/launcher/engine";
import { ref, tiktokPlan } from "./fixtures";
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function preview(plan: LaunchPlan, stepId: string, config: Record<string, unknown>) {
  validatePlan(plan);
  const target = plan.targets[0], step = target.steps.find(s => s.id === stepId)!;
  const resolved = resolveArguments(step, target, plan);
  const native = collect(target.platform, { accessToken: "fixture", ...config }).find(t => t.name === step.tool)!;
  return nativePayload(await native.handler({ ...resolved, confirm: false }) as any) as Record<string, any>;
}

it("passes TikTok audience inclusions and exclusions to the ad group unchanged", async () => {
  vi.stubGlobal("fetch", vi.fn());
  const plan = tiktokPlan();
  Object.assign(plan.targets[0].steps[2].arguments.configuration as object, { audience_ids: ["901"], excluded_audience_ids: ["902"] });
  const result = await preview(plan, "group", { tiktokEnvironment: "sandbox", sandboxAdvertiserId: "456" });
  expect(result.payload).toMatchObject({ audience_ids: ["901"], excluded_audience_ids: ["902"], operation_status: "DISABLE" });
  (plan.targets[0].steps[2].arguments.configuration as any).excluded_audience_ids = ["901"];
  await expect(preview(plan, "group", { tiktokEnvironment: "sandbox", sandboxAdvertiserId: "456" })).rejects.toThrow("included and excluded");
  expect(fetch).not.toHaveBeenCalled();
});

it("passes Pinterest AUDIENCE_INCLUDE and AUDIENCE_EXCLUDE to the ad group unchanged", async () => {
  vi.stubGlobal("fetch", vi.fn());
  const targeting = { LOCATION: ["FR"], LOCALE: ["fr"], AUDIENCE_INCLUDE: ["2542623177808"], AUDIENCE_EXCLUDE: ["2542623177809"] };
  const plan = planSchema.parse({ title: "Audiences", brief: "Test only", targets: [{ id: "pinterest", platform: "pinterest_ads", accountId: "549000000001", currency: "EUR", formats: ["image"], steps: [
    { id: "campaign", label: "Create campaign", tool: "pinterest_create_campaign", arguments: { name: "ISO_PINTEREST_audiences_20261030", objective: "CONSIDERATION", dailyBudget: 10 } },
    { id: "group", label: "Create ad group", tool: "pinterest_create_adgroup", arguments: { campaignId: ref("campaign", "/result/items/0/data/id"), configuration: { name: "Included", billable_event: "CLICKTHROUGH", targeting_spec: targeting } } },
  ] }] });
  const result = await preview(plan, "group", { environment: "sandbox" });
  expect(result.payload).toMatchObject({ targeting_spec: targeting, status: "PAUSED" });
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["EQ", "NE"])("adds an X custom audience criterion with operator_type %s", async (operator) => {
  vi.stubGlobal("fetch", vi.fn());
  const plan = planSchema.parse({ title: "Audiences", brief: "Test only", targets: [{ id: "x", platform: "x_ads", accountId: "test123", currency: "EUR", formats: ["existing_post"], steps: [
    { id: "campaign", label: "Create campaign", tool: "x_ads_create_campaign", arguments: { name: "ISO_X_audiences_20261030", funding_instrument_id: "testfund" } },
    { id: "group", label: "Create line item", tool: "x_ads_create_line_item", arguments: { campaign_id: ref("campaign", "/data/id"), name: "Audience", objective: "ENGAGEMENTS", placements: "ALL_ON_TWITTER", product_type: "PROMOTED_TWEETS", daily_budget_amount_local_micro: 1000000, start_time: "2027-01-05T10:00:00Z" } },
    { id: "audience", label: "Target audience", tool: "x_ads_add_targeting_criterion", arguments: { line_item_id: ref("group", "/data/id"), targeting_type: "CUSTOM_AUDIENCE", targeting_value: "1nmth", operator_type: operator } },
  ] }] });
  const result = await preview(plan, "audience", { allowedAccountIds: ["test123"], scope: "ads.read ads.write" });
  expect(result).toMatchObject({ applied: false, action: "x_ads_add_targeting_criterion", parameters: { targeting_type: "CUSTOM_AUDIENCE", targeting_value: "1nmth", operator_type: operator } });
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps audience creation outside the Launcher: an audience is created and reviewed on its own", () => {
  const plan = tiktokPlan();
  plan.targets[0].steps.splice(1, 0, { id: "list", label: "Create audience", tool: "tiktok_create_audience_from_file", arguments: { name: "ISO", filePaths: ["f19fa450136c460f"], calculateType: "EMAIL_SHA256" } } as any);
  expect(() => validatePlan(plan)).toThrow();
});
