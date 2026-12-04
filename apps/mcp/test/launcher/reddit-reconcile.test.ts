import { expect, it, vi } from "vitest";
import { conclusiveRejection } from "../../src/launcher/meta-destination";
import { reconcileStep } from "../../src/launcher/reconcile";
import { planSchema, type LaunchPlan } from "../../src/launcher/schema";
import { memoryStore, ref } from "./fixtures";

const out = (v: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(v) }], ...(isError ? { isError } : {}) });
const key = "reddit/group";
const redditPlan = (): LaunchPlan => planSchema.parse({ title: "Reddit sales", brief: "France, conversions, 5 EUR daily.", assets: [], targets: [{ id: "reddit", platform: "reddit_ads", accountId: "a2_demoacct01", currency: "EUR", formats: ["image"], steps: [
  { id: "campaign", label: "Campaign RDT|FR|GMA|SAL|PRT", tool: "reddit_create_campaign", arguments: { data: { name: "RDT|FR|GMA|SAL|PRT", objective: "CONVERSIONS", configured_status: "PAUSED", is_campaign_budget_optimization: false } } },
  { id: "group", label: "Ad group FR|BRD2565|CONV", tool: "reddit_create_ad_group", arguments: { data: { campaign_id: ref("campaign", "/data/id"), name: "FR|BRD2565|CONV", configured_status: "PAUSED", bid_strategy: "BIDLESS", bid_type: "CPM", optimization_goal: "PURCHASE" } } },
] }] });

async function uncertain(error: string, minutesAgo = 1) {
  const s = await memoryStore(redditPlan());
  const approved = await s.store.approve(s.launch);
  for (const [k, state] of [["reddit/campaign", { status: "succeeded", result: { data: { id: "2381" } } }], [key, { status: "unknown", result: { error }, error }]] as const) {
    await s.store.claim(approved, k, "attempt-" + k);
    await s.store.finish(approved, k, "attempt-" + k, state as any);
  }
  s.records.get(approved.id)!.steps[key].settledAt = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  return { ...s, launch: await s.store.read(approved.id) };
}

it("proves at once that a Reddit ad group refused with a 400 created nothing, so the launch can be amended", async () => {
  const s = await uncertain("Reddit API 400: Bad request view_through_conversion_type: View Through Conversion is required for this campaign objective type.");
  const call = vi.fn<ExecuteTool>(async () => out({ data: [{ id: "77", name: "FR|BRD2565|CONV", campaign_id: "9999" }, { id: "78", name: "Another group", campaign_id: "2381" }], next_cursor: null }));
  const after = await reconcileStep(s.launch, "reddit", "group", s.store, call);
  expect(call.mock.calls[0]).toEqual(["reddit_get_ad_groups", { adAccountId: "a2_demoacct01", limit: 100 }]);
  expect(after.steps[key]).toMatchObject({ status: "blocked", result: { applied: false, outcome: "rejected", reconciliation: { mode: "reddit_name_absence", found: [] } } });
  expect(conclusiveRejection(after.steps[key])).toBe(true);
});

it("reports a Reddit ad group of the planned name in its campaign without adopting it", async () => {
  const s = await uncertain("Reddit API 400: Bad request");
  const call = vi.fn<ExecuteTool>(async () => out({ data: [{ id: "77", name: "FR|BRD2565|CONV", campaign_id: "2381" }], next_cursor: null }));
  const after = await reconcileStep(s.launch, "reddit", "group", s.store, call);
  expect(after.steps[key].status).toBe("unknown");
  expect(after.steps[key].error).toContain("77");
});

it("waits ten minutes before proving anything when Reddit gave no refusal", async () => {
  const s = await uncertain("The operation was aborted due to timeout", 2);
  await expect(reconcileStep(s.launch, "reddit", "group", s.store, vi.fn<ExecuteTool>())).rejects.toThrow("too recent");
});
