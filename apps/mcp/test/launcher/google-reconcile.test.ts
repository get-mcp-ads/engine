import { expect, it, vi } from "vitest";
import { executeLaunch, type ExecuteTool } from "../../src/launcher/engine";
import { conclusiveRejection } from "../../src/launcher/meta-destination";
import { reconcileStep } from "../../src/launcher/reconcile";
import { googlePlan, memoryStore } from "./fixtures";

const out = (v: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(v) }], ...(isError ? { isError } : {}) });
const key = "google/build";

it("blocks a Google step that Google refused, so the launch can be revised or closed", async () => {
  const { store, launch } = await memoryStore(googlePlan());
  const approved = await store.approve(launch);
  const call = vi.fn<ExecuteTool>(async (_name, args) => args.confirm
    ? out({ applied: false, outcome: "rejected", error: 'Google Ads: [{"code":{"dateError":"CANNOT_SET_DATE_TO_PAST"}}]', httpStatus: 400, retrySafe: false }, true)
    : out({ applied: false, planHash: "a".repeat(64) }));
  const after = (await executeLaunch(approved, store, call, { LAUNCHER_MODE: "production" } as any, async () => {})).launch;
  expect(after.steps[key].status).toBe("blocked");
  expect(conclusiveRejection(after.steps[key])).toBe(true);
});

it("stamps an uncertain Google step with the moment its reply was given up on", async () => {
  const { store, launch } = await memoryStore(googlePlan());
  const call = vi.fn<ExecuteTool>(async (_name, args) => {
    if (args.confirm) throw new Error("socket hang up");
    return out({ applied: false, planHash: "a".repeat(64) });
  });
  const after = (await executeLaunch(await store.approve(launch), store, call, { LAUNCHER_MODE: "production" } as any, async () => {})).launch;
  expect(after.steps[key].status).toBe("unknown");
  expect(Date.now() - Date.parse(after.steps[key].settledAt!)).toBeLessThan(60_000);
});

it("falls back to the launch's last update for an uncertain step saved before the stamp", async () => {
  const s = await uncertain(15);
  delete s.launch.steps[key].settledAt;
  delete s.records.get(s.launch.id)!.steps[key].settledAt;
  const call = vi.fn<ExecuteTool>(async () => out({ data: [] }));
  await expect(reconcileStep({ ...s.launch, updatedAt: new Date().toISOString() }, "google", "build", s.store, call)).rejects.toThrow("too recent");
  const after = await reconcileStep({ ...s.launch, updatedAt: new Date(Date.now() - 3_600_000).toISOString() }, "google", "build", s.store, call);
  expect(after.steps[key].status).toBe("blocked");
});

async function uncertain(minutesAgo: number) {
  const s = await memoryStore(googlePlan());
  const approved = await s.store.approve(s.launch);
  await s.store.claim(approved, key, "attempt");
  await s.store.finish(approved, key, "attempt", { status: "unknown", error: "Native operation could not complete." });
  s.records.get(approved.id)!.steps[key].settledAt = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  return { ...s, launch: await s.store.read(approved.id) };
}

it("proves an uncertain Google step created nothing when no live campaign carries the planned name", async () => {
  const s = await uncertain(15);
  const call = vi.fn<ExecuteTool>(async () => out({ data: [] }));
  const after = await reconcileStep(s.launch, "google", "build", s.store, call);
  expect(call).toHaveBeenCalledTimes(1);
  const [name, args] = call.mock.calls[0];
  expect(name).toBe("google_ads_run_gaql");
  expect(args).toMatchObject({ customerId: "1234567890" });
  expect(args.query).toContain("campaign.name = 'Demand Gen autumn'");
  expect(args.query).toContain("campaign.status != 'REMOVED'");
  expect(after.steps[key]).toMatchObject({ status: "blocked", result: { applied: false, outcome: "rejected", reconciliation: { mode: "google_name_absence", found: [] } } });
  expect(conclusiveRejection(after.steps[key])).toBe(true);
});

it("reports a live campaign with the planned name without adopting it", async () => {
  const s = await uncertain(15);
  const call = vi.fn<ExecuteTool>(async () => out({ data: [{ campaign: { resourceName: "customers/1234567890/campaigns/77", status: "PAUSED" } }] }));
  const after = await reconcileStep(s.launch, "google", "build", s.store, call);
  expect(after.steps[key].status).toBe("unknown");
  expect(after.steps[key].error).toContain("customers/1234567890/campaigns/77");
  expect(conclusiveRejection(after.steps[key])).toBe(false);
});

it("reconciles a Google step left running by an interruption, timed from when it was declared interrupted", async () => {
  const running = async (minutesAgo: number) => {
    const s = await memoryStore(googlePlan());
    const approved = await s.store.approve(s.launch);
    await s.store.claim(approved, key, "lost");
    s.records.get(approved.id)!.steps[key].startedAt = new Date(Date.now() - minutesAgo * 60_000).toISOString();
    return { ...s, launch: await s.store.read(approved.id) };
  };
  const recent = await running(12), none = vi.fn<ExecuteTool>(async () => out({ data: [] }));
  await expect(reconcileStep(recent.launch, "google", "build", recent.store, none)).rejects.toThrow("too recent");
  expect(none).not.toHaveBeenCalled();
  const absent = await running(15);
  const blocked = await reconcileStep(absent.launch, "google", "build", absent.store, none);
  expect(blocked.steps[key]).toMatchObject({ status: "blocked", result: { applied: false, outcome: "rejected", reconciliation: { mode: "google_name_absence", found: [] } } });
  expect(conclusiveRejection(blocked.steps[key])).toBe(true);
  const live = await running(15);
  const kept = await reconcileStep(live.launch, "google", "build", live.store, vi.fn<ExecuteTool>(async () => out({ data: [{ campaign: { resourceName: "customers/1234567890/campaigns/77" } }] })));
  expect(kept.steps[key].status).toBe("unknown");
  expect(kept.steps[key].error).toContain("customers/1234567890/campaigns/77");
  expect(none.mock.calls.every(([name]) => name === "google_ads_run_gaql")).toBe(true);
});

it("waits ten minutes before proving anything, and never writes", async () => {
  const s = await uncertain(2);
  const call = vi.fn<ExecuteTool>();
  await expect(reconcileStep(s.launch, "google", "build", s.store, call)).rejects.toThrow("too recent");
  expect(call).not.toHaveBeenCalled();
});

it("anchors on a named ad group in a real campaign and escapes quotes", async () => {
  const plan = googlePlan();
  plan.targets[0].steps[0].arguments = { currency: "EUR", operations: [{ kind: "adGroupOperation", create: { name: "Men's \\ shoes", campaign: "customers/1234567890/campaigns/55" } }] };
  const s = await memoryStore(plan);
  const approved = await s.store.approve(s.launch);
  await s.store.claim(approved, key, "attempt");
  await s.store.finish(approved, key, "attempt", { status: "unknown" });
  s.records.get(approved.id)!.steps[key].settledAt = new Date(Date.now() - 3_600_000).toISOString();
  const call = vi.fn<ExecuteTool>(async () => out({ data: [] }));
  const after = await reconcileStep(await s.store.read(approved.id), "google", "build", s.store, call);
  expect(call.mock.calls[0][1].query).toContain("ad_group.name = 'Men\\'s \\\\ shoes' AND ad_group.campaign = 'customers/1234567890/campaigns/55'");
  expect(after.steps[key].status).toBe("blocked");
});
