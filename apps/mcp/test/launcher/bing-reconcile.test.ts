import { expect, it, vi } from "vitest";
import { executeLaunch, type ExecuteTool } from "../../src/launcher/engine";
import { conclusiveRejection } from "../../src/launcher/meta-destination";
import { reconcileStep } from "../../src/launcher/reconcile";
import { planSchema, type LaunchPlan } from "../../src/launcher/schema";
import { memoryStore, ref } from "./fixtures";

const out = (v: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(v) }], ...(isError ? { isError } : {}) });
const key = "bing/group";
const bingPlan = (): LaunchPlan => planSchema.parse({ title: "Microsoft Search", brief: "France, French, Search, 5 EUR daily.", assets: [], targets: [{ id: "bing", platform: "bing_ads", accountId: "180000001", currency: "EUR", formats: ["text"], steps: [
  { id: "campaign", label: "Campaign FR_GMA_TRA_AO_MSA_202611", tool: "bing_create_campaign", arguments: { data: { Name: "FR_GMA_TRA_AO_MSA_202611", Status: "Paused", TimeZone: "BrusselsCopenhagenMadridParis", Languages: ["French"], BudgetType: "DailyBudgetStandard", DailyBudget: 5, CampaignType: "Search", BiddingScheme: { Type: "MaxClicks" } } } },
  { id: "group", label: "Ad group FR_BRD2565_CLIC_AUTO_FR", tool: "bing_create_ad_group", arguments: { data: { Name: "FR_BRD2565_CLIC_AUTO_FR", Status: "Paused", AdGroupType: "SearchStandard" }, campaignId: ref("campaign", "/CampaignIds/0"), campaignType: "Search" } },
] }] });

it("blocks a step the gateway sent to no platform, so the launch can be revised after it", async () => {
  const { store, launch } = await memoryStore(bingPlan());
  const call = vi.fn<ExecuteTool>(async name => name === "bing_create_campaign"
    ? out({ CampaignIds: ["571882593"], PartialErrors: [] })
    : { ...out("bing_ads was disconnected or replaced during token refresh. Reconnect it, then retry.", true), _meta: { gatewayNotDispatched: true } });
  const after = (await executeLaunch(await store.approve(launch), store, call, { LAUNCHER_MODE: "production" } as any, async () => {})).launch;
  expect(after.steps["bing/campaign"].status).toBe("succeeded");
  expect(after.steps[key]).toMatchObject({ status: "blocked", result: { applied: false, outcome: "rejected", notDispatched: true } });
  expect(conclusiveRejection(after.steps[key])).toBe(true);
});

async function uncertain(minutesAgo: number) {
  const s = await memoryStore(bingPlan());
  const approved = await s.store.approve(s.launch);
  for (const [k, state] of [["bing/campaign", { status: "succeeded", result: { CampaignIds: ["571882593"], PartialErrors: [] } }], [key, { status: "unknown", result: { error: "bing_ads connection changed during token refresh. Retry with the current connection." }, error: "bing_ads connection changed during token refresh." }]] as const) {
    await s.store.claim(approved, k, "attempt-" + k);
    await s.store.finish(approved, k, "attempt-" + k, state as any);
  }
  s.records.get(approved.id)!.steps[key].settledAt = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  return { ...s, launch: await s.store.read(approved.id) };
}

it("proves an uncertain Microsoft ad group created nothing when its campaign has none of that name", async () => {
  const s = await uncertain(15);
  const call = vi.fn<ExecuteTool>(async () => out({ AdGroups: [{ Id: "9", Name: "Another group", Status: "Paused" }, { Id: "8", Name: "FR_BRD2565_CLIC_AUTO_FR", Status: "Deleted" }] }));
  const after = await reconcileStep(s.launch, "bing", "group", s.store, call);
  expect(call).toHaveBeenCalledTimes(1);
  expect(call.mock.calls[0]).toEqual(["bing_get_ad_groups", { accountId: "180000001", campaignId: "571882593", campaignType: "Search" }]);
  expect(after.steps[key]).toMatchObject({ status: "blocked", result: { applied: false, outcome: "rejected", reconciliation: { mode: "bing_name_absence", found: [] } } });
  expect(conclusiveRejection(after.steps[key])).toBe(true);
});

it("reports a live Microsoft ad group of the planned name without adopting it", async () => {
  const s = await uncertain(15);
  const call = vi.fn<ExecuteTool>(async () => out({ AdGroups: [{ Id: "1347", Name: "FR_BRD2565_CLIC_AUTO_FR", Status: "Paused" }] }));
  const after = await reconcileStep(s.launch, "bing", "group", s.store, call);
  expect(after.steps[key].status).toBe("unknown");
  expect(after.steps[key].error).toContain("1347");
  expect(conclusiveRejection(after.steps[key])).toBe(false);
});

it("waits ten minutes before proving anything", async () => {
  const s = await uncertain(2);
  const call = vi.fn<ExecuteTool>(async () => out({ AdGroups: [] }));
  await expect(reconcileStep(s.launch, "bing", "group", s.store, call)).rejects.toThrow("too recent");
  expect(call).not.toHaveBeenCalled();
});
