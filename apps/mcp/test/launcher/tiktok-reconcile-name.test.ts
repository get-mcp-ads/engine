import { expect, it, vi } from "vitest";
import type { ExecuteTool } from "../../src/launcher/engine";
import { conclusiveRejection } from "../../src/launcher/meta-destination";
import { reconcileStep } from "../../src/launcher/reconcile";
import { planSchema, type LaunchPlan } from "../../src/launcher/schema";
import { memoryStore, ref } from "./fixtures";

const out = (v: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(v) }], ...(isError ? { isError } : {}) });
const key = "tiktok/adgroup";
const plan = (): LaunchPlan => planSchema.parse({ title: "TikTok Traffic", brief: "France, traffic, 20 EUR daily.", assets: [], targets: [{ id: "tiktok", platform: "tiktok_ads", accountId: "7990000000000000001", currency: "EUR", formats: ["video"], steps: [
  { id: "campaign", label: "Campaign", tool: "tiktok_create_campaign_advanced", arguments: { advertiserId: "7990000000000000001", currency: "EUR", configuration: { campaign_name: "GMA | Traffic | FR | €20 day", objective_type: "TRAFFIC", budget_mode: "BUDGET_MODE_INFINITE" } } },
  { id: "adgroup", label: "Ad group", tool: "tiktok_create_adgroup", arguments: { advertiserId: "7990000000000000001", currency: "EUR", configuration: { campaign_id: ref("campaign", "/campaign_id"), adgroup_name: "France | Traffic | €20 day", budget: 20, budget_mode: "BUDGET_MODE_DAY", location_ids: ["3017382"], optimization_goal: "CLICK", billing_event: "CPC" } } },
] }] });

async function uncertain(minutesAgo = 12) {
  const s = await memoryStore(plan());
  const approved = await s.store.approve(s.launch);
  for (const [k, state] of [["tiktok/campaign", { status: "succeeded", result: { campaign_id: "1882757491187090" } }], [key, { status: "unknown", result: { error: "TikTok HTTP 500" }, error: "TikTok HTTP 500" }]] as const) {
    await s.store.claim(approved, k, "attempt-" + k);
    await s.store.finish(approved, k, "attempt-" + k, state as any);
  }
  s.records.get(approved.id)!.steps[key].settledAt = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  return { ...s, launch: await s.store.read(approved.id) };
}
const list = (rows: unknown[]) => out({ data: { code: 0, data: { list: rows, page_info: { page: 1, total_page: rows.length ? 1 : 0 } } } });

it("proves a TikTok ad group without receipt created nothing when its campaign has no group of that name", async () => {
  const s = await uncertain();
  const call = vi.fn<ExecuteTool>(async () => list([{ adgroup_id: "9", adgroup_name: "Another group", operation_status: "DISABLE" }]));
  const after = await reconcileStep(s.launch, "tiktok", "adgroup", s.store, call);
  expect(call.mock.calls[0]).toEqual(["tiktok_get_read_endpoint", { endpoint: "adgroup/get", parameters: { advertiser_id: "7990000000000000001", filtering: { campaign_ids: ["1882757491187090"] }, page: 1, page_size: 100 } }]);
  expect(after.steps[key]).toMatchObject({ status: "blocked", result: { applied: false, outcome: "rejected", reconciliation: { mode: "tiktok_name_absence", found: [] } } });
  expect(conclusiveRejection(after.steps[key])).toBe(true);
});

it("reports a TikTok ad group of the planned name without adopting it", async () => {
  const s = await uncertain();
  const call = vi.fn<ExecuteTool>(async () => list([{ adgroup_id: "77", adgroup_name: "France | Traffic | €20 day", operation_status: "DISABLE" }]));
  const after = await reconcileStep(s.launch, "tiktok", "adgroup", s.store, call);
  expect(after.steps[key].status).toBe("unknown");
  expect(after.steps[key].error).toContain("77");
});

it("waits ten minutes before proving a TikTok create did nothing", async () => {
  const s = await uncertain(2);
  await expect(reconcileStep(s.launch, "tiktok", "adgroup", s.store, vi.fn<ExecuteTool>())).rejects.toThrow("too recent");
});

it("ignores a deleted TikTok ad group of the planned name, which TikTok shows only in secondary_status", async () => {
  const s = await uncertain();
  const call = vi.fn<ExecuteTool>(async () => list([{ adgroup_id: "77", adgroup_name: "France | Traffic | €20 day", operation_status: "DISABLE", secondary_status: "ADGROUP_STATUS_DELETE" }]));
  const after = await reconcileStep(s.launch, "tiktok", "adgroup", s.store, call);
  expect(after.steps[key]).toMatchObject({ status: "blocked", result: { reconciliation: { found: [] } } });
});
