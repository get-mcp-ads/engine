import { describe, expect, it, vi } from "vitest";
import { checkTikTokLocations } from "../../src/launcher/tiktok-locations";
import { launcherWorkspace } from "../../src/launcher/workspace";
import { planSchema, type LaunchPlan } from "../../src/launcher/schema";
import type { ExecuteTool } from "../../src/launcher/engine";
import { memoryStore, ref } from "./fixtures";

const FR = "3017382", DE = "2921044", ES = "2510769", RU = "2017370", BR = "3469034", PARIS = "2968815";
const out = (v: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(v) }], ...(isError ? { isError: true } : {}) });
const region = (location_id: string, level: string, region_code = "XX") => ({ location_id, level, name: location_id, region_code, parent_id: "0" });

function provider(options: { catalogue?: "fail" | "empty"; campaign?: Record<string, unknown> } = {}) {
  return vi.fn<ExecuteTool>(async (name, args) => {
    if (name === "tiktok_get_targeting_catalog") {
      if (options.catalogue === "fail") return out({ error: "TikTok 40100: too many requests" }, true);
      if (options.catalogue === "empty") return out({ data: { code: 0, data: { region_info: [] } } });
      const level = (args.parameters as Record<string, unknown>).level_range;
      const countries = ([[FR, "FR"], [DE, "DE"], [ES, "ES"]] as const).map(([id, code]) => region(id, "COUNTRY", code));
      return out({ data: { code: 0, data: { region_info: level === "TO_COUNTRY" ? countries : [...countries, region(PARIS, "PROVINCE")] } }, catalog: "locations", readOnly: true });
    }
    if (name === "tiktok_get_write_context") {
      const campaign = options.campaign ?? { campaign_id: "900", objective_type: "WEB_CONVERSIONS" };
      return out(args.level === "campaign" ? { entity: campaign } : { entity: { adgroup_id: args.entityId, campaign_id: "900", placement_type: "PLACEMENT_TYPE_NORMAL", placements: ["PLACEMENT_TIKTOK"], location_ids: [FR] }, parents: { campaign } });
    }
    return out({ applied: false, payload: args });
  });
}
const catalogueCalls = (call: ReturnType<typeof provider>) => call.mock.calls.filter(([n]) => n === "tiktok_get_targeting_catalog").map(([, a]) => a);

type Step = LaunchPlan["targets"][number]["steps"][number];
const campaign: Step = { id: "campaign", label: "Create campaign", tool: "tiktok_create_campaign_advanced", phase: "build", arguments: { currency: "EUR", configuration: { campaign_name: "Lumora", objective_type: "WEB_CONVERSIONS", budget: 50, budget_mode: "BUDGET_MODE_DAY" } } };
const group = (locations: string[], extra: Record<string, unknown> = {}): Step => ({ id: "group", label: "Create ad group", tool: "tiktok_create_adgroup", phase: "build", arguments: { currency: "EUR", configuration: {
  campaign_id: ref("campaign", "/result/campaign_id"), adgroup_name: "Europe", promotion_type: "WEBSITE", optimization_goal: "CONVERT", billing_event: "OCPM", pixel_id: "700", optimization_event: "SHOPPING",
  budget: 20, budget_mode: "BUDGET_MODE_DAY", pacing: "PACING_MODE_SMOOTH", location_ids: locations, schedule_type: "SCHEDULE_FROM_NOW", schedule_start_time: "2027-01-01T10:00:00Z",
  placement_type: "PLACEMENT_TYPE_NORMAL", placements: ["PLACEMENT_TIKTOK"], search_result_enabled: false, ...extra } } });
const plan = (steps: Step[]): LaunchPlan => planSchema.parse({ title: "Lumora", brief: "Paused TikTok campaign on several countries.", assets: [], targets: [{ id: "tiktok", platform: "tiktok_ads", accountId: "456", currency: "EUR", formats: ["video"], steps }] });

describe("TikTok locations checked before approval", () => {
  it("refuses the locations TikTok does not offer this account, for the objective and placements of the ad group", async () => {
    const call = provider();
    const err = await checkTikTokLocations(plan([campaign, group([FR, DE, RU, ES, BR])]), call).catch(e => e);
    expect(err.code).toBe("TIKTOK_LOCATIONS_NOT_OFFERED");
    expect(err.message).toContain('TikTok ad group "Europe" (tiktok/group) targets 2 of its 5 locations that TikTok does not offer this ad account for WEB_CONVERSIONS on PLACEMENT_TIKTOK: 2017370, 3469034.');
    expect(err.message).not.toContain(FR);
    expect(catalogueCalls(call)).toEqual([
      { catalog: "locations", advertiserId: "456", parameters: { placements: ["PLACEMENT_TIKTOK"], objective_type: "WEB_CONVERSIONS", promotion_type: "WEBSITE", level_range: "TO_COUNTRY" } },
      { catalog: "locations", advertiserId: "456", parameters: { placements: ["PLACEMENT_TIKTOK"], objective_type: "WEB_CONVERSIONS", promotion_type: "WEBSITE", level_range: "ALL" } },
    ]);
  });

  it("writes a country given by its ISO code as the location ID TikTok gives for it", async () => {
    const call = provider();
    const p = plan([campaign, group(["FR", "de"])]);
    await checkTikTokLocations(p, call);
    expect((p.targets[0].steps[1].arguments.configuration as Record<string, unknown>).location_ids).toEqual([FR, DE]);
    const err = await checkTikTokLocations(plan([campaign, group(["FR", "BR"])]), call).catch(e => e);
    expect(err.code).toBe("TIKTOK_LOCATIONS_NOT_OFFERED");
    expect(err.message).toContain(": BR.");
  });

  it("accepts offered countries in one read, and a province found in the whole catalogue", async () => {
    const countries = provider();
    await checkTikTokLocations(plan([campaign, group([FR, DE, ES])]), countries);
    expect(catalogueCalls(countries)).toHaveLength(1);
    const province = provider();
    await checkTikTokLocations(plan([campaign, group([FR, PARIS])]), province);
    expect(catalogueCalls(province).map(a => (a.parameters as Record<string, unknown>).level_range)).toEqual(["TO_COUNTRY", "ALL"]);
  });

  it("reads one catalogue per setting: two ad groups of one campaign share it", async () => {
    const call = provider();
    const second = { ...group([DE]), id: "group_2" };
    await checkTikTokLocations(plan([campaign, group([FR]), second]), call);
    expect(catalogueCalls(call)).toHaveLength(1);
  });

  it("reads the objective of an existing campaign, and of the saved ad group an update edits", async () => {
    const existing = provider({ campaign: { campaign_id: "900", objective_type: "TRAFFIC" } });
    const err = await checkTikTokLocations(plan([group([FR, RU], { campaign_id: "900" })]), existing).catch(e => e);
    expect(err.message).toContain("for TRAFFIC on PLACEMENT_TIKTOK: 2017370.");
    const update = provider();
    const edit: Step = { id: "edit", label: "Add countries", tool: "tiktok_update_adgroup_configuration", phase: "build", arguments: { configuration: { adgroup_id: "800", location_ids: [FR, BR] } } };
    await expect(checkTikTokLocations(plan([edit]), update)).rejects.toThrow("for WEB_CONVERSIONS on PLACEMENT_TIKTOK: 3469034.");
    expect(update.mock.calls.find(([n]) => n === "tiktok_get_write_context")?.[1]).toEqual({ advertiserId: "456", level: "adgroup", entityId: "800", smartPlus: false });
  });

  it("checks Smart+ ad groups on targeting_spec, automatic placement read as TikTok", async () => {
    const smartCampaign: Step = { id: "campaign", label: "Create Smart+ campaign", tool: "tiktok_create_smart_plus_campaign", phase: "build", arguments: { currency: "EUR", configuration: { campaign_name: "Lumora", objective_type: "WEB_CONVERSIONS", sales_destination: "WEBSITE", budget: 50, request_id: "1770000000000001" } } };
    const smartGroup: Step = { id: "group", label: "Create Smart+ ad group", tool: "tiktok_create_smart_plus_adgroup", phase: "build", arguments: { currency: "EUR", configuration: {
      campaign_id: ref("campaign", "/result/campaign_id"), adgroup_name: "Smart Europe", request_id: "1770000000000002", promotion_type: "WEBSITE", optimization_goal: "CONVERT", billing_event: "OCPM", pixel_id: "700", optimization_event: "SHOPPING",
      schedule_type: "SCHEDULE_FROM_NOW", schedule_start_time: "2027-01-01T10:00:00Z", search_result_enabled: false, targeting_spec: { location_ids: [FR, RU] } } } };
    const call = provider();
    await expect(checkTikTokLocations(plan([smartCampaign, smartGroup]), call)).rejects.toThrow('TikTok ad group "Smart Europe" (tiktok/group) targets 1 of its 2 locations');
    expect((catalogueCalls(call)[0].parameters as Record<string, unknown>).placements).toEqual(["PLACEMENT_TIKTOK"]);
  });

  it("leaves to TikTok what it cannot read, and does not read created ad groups again", async () => {
    for (const catalogue of ["fail", "empty"] as const)
      await expect(checkTikTokLocations(plan([campaign, group([FR, RU])]), provider({ catalogue }))).resolves.toBeUndefined();
    const call = provider();
    await checkTikTokLocations(plan([campaign, group([FR, RU])]), call, (_t, s) => s.id === "group");
    expect(catalogueCalls(call)).toHaveLength(0);
  });

  it("refuses the proposal in prepare_campaign_launch before anything is saved, and in publish before approval", async () => {
    const env = { LAUNCHER_MODE: "production" }, accessible = async () => {};
    const owner = { orgId: "org", clerkUserId: "user", plan: "pro" as const, orgCreatedAt: "2026-01-01", permission: "write" as const };
    const { store, launch, records } = await memoryStore(plan([campaign, group([FR, RU])]));
    const call = provider(), before = records.size;
    await expect(launcherWorkspace("prepare_campaign_launch", { requestId: crypto.randomUUID(), plan: plan([campaign, group([FR, RU])]) }, { store, account: owner, env: env as never, accessible, call }))
      .rejects.toThrow("Remove them from this ad group before approval");
    expect(records.size).toBe(before);
    await expect(launcherWorkspace("publish_campaign_launch", { id: launch.id, revision: launch.revision, approvalHash: launch.hash, confirm: true }, { store, account: owner, env: env as never, accessible, call }))
      .rejects.toThrow("does not offer this ad account");
    expect((await store.read(launch.id)).approvedAt).toBeNull();
    expect(call.mock.calls.some(([, a]) => a.confirm === true)).toBe(false);
  });
});
