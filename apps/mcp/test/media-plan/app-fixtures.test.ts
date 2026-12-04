import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import { assembleView, summarizeLaunch, type LaunchSummary } from "../../src/media-plan/tools";
import type { PlanRow, VersionRow } from "../../src/media-plan/store";
import { templatePlan } from "./fixtures";
import { demoDocument, DEMO_ACCOUNTS, DEMO_WORKSPACE } from "./demo";

const DIR = join(__dirname, "..", "fixtures", "media-plan-app");
const row = (over: Partial<PlanRow> = {}): PlanRow => ({ id: "7d1f2a4e-5b6c-4d7e-8f90-1a2b3c4d5e6f", name: "Halvane FA27", kind: "period", current_version: null, draft_version: 1, revision: 3, period_start: "2027-08-30", period_end: "2027-12-31", created_by: "user_demo", created_at: "2026-10-30T18:02:00.000Z", updated_at: "2026-10-30T19:10:00.000Z", ...over });
const version = (doc: VersionRow["document"], state: VersionRow["state"], v = 1): VersionRow => ({ plan_id: row().id, version: v, state, document: doc, source: { kind: "xlsx", file_name: "media-plan-template.xlsx", importedAt: "2026-10-30T18:02:00.000Z" }, hash: null, created_by: "user_demo", created_at: "2026-10-30T18:02:00.000Z", validated_by: null, validated_at: null });
function launches(state: "draft" | "running" | "done" | "created"): LaunchSummary[] {
  const doc = demoDocument();
  const t = translate(doc, DEMO_ACCOUNTS.map(a => ({ accountRef: a.accountRef, accountId: a.accountId, currency: "EUR", timezone: "Europe/Paris" })));
  const c = compose(doc, t.campaigns, DEMO_ACCOUNTS, { planId: row().id, version: 1, name: "Halvane FA27" });
  return c.proposals.map((p, i) => {
    let n = 0;
    const targets = p.plan.targets.map(tg => ({ id: tg.id, platform: tg.platform, steps: tg.steps.map(s => {
      n++;
      const status = state === "draft" ? "pending" : state === "running" ? (n <= 7 ? "succeeded" : n === 8 ? "running" : "pending") : state === "created" ? "succeeded" : (s.id === "c1s0ads" && tg.platform === "tiktok_ads" ? "blocked" : "succeeded");
      return { ...s, status, ...(status === "blocked" ? { error: "TikTok refused the ad (40002): the cover image ratio must match the video." } : {}) };
    }) }));
    const budgets = p.plan.targets.flatMap(tg => tg.steps.flatMap(st => { const a = st.arguments as Record<string, any>; const amount = a.dailyBudget ?? a.configuration?.budget; return amount != null && (a.dailyBudget != null || a.configuration?.budget_mode === "BUDGET_MODE_DAY") ? [{ currency: "EUR", amount, period: "day" }] : []; }));
    return summarizeLaunch({ id: `54c8c9db-9fd6-4ed8-8494-0643f7aa16e${i}`, revision: 1, approvalHash: "62b6dc1b6845533d3c42f3348661ae1f50b77b4f512da98ddc30f093411ae717", title: p.plan.title, status: state === "draft" ? "draft" : state === "running" ? "in_progress" : state === "created" ? "created_paused" : "needs_attention", approvedAt: state === "draft" ? null : "2026-10-30T19:13:02.000Z", needsContinuation: state === "running", targets: p.plan.targets.map((tg, j) => ({ ...targets[j], id: tg.id })), contract: { budgets } }, p.lineIds, p.stepLines);
  });
}
export function states() {
  const full = templatePlan();
  const demo = demoDocument();
  return {
    "list": { kind: "media_plan_list", plans: [{ id: row().id, name: "Halvane FA27", kind: "period", state: "validated", period: { start: "2027-08-30", end: "2027-12-31" }, updatedAt: "2026-10-30T19:10:00.000Z", revision: 6 }, { id: "1c9e7b2a-3d4f-4a5b-8c6d-7e8f9a0b1c2d", name: "Quartelo always-on", kind: "standing", state: "draft", period: { start: "2027-01-01", end: "2027-12-31" }, updatedAt: "2026-10-28T09:12:00.000Z", revision: 2 }], nextAction: "Ask which plan to open." },
    "empty": { kind: "media_plan_list", plans: [], nextAction: "No plan yet." },
    "draft": assembleView(row(), version(full, "draft"), DEMO_WORKSPACE, []),
    "validated": assembleView(row({ current_version: 1, draft_version: null, revision: 5 }), version(demo, "validated"), DEMO_WORKSPACE, []),
    "proposed": assembleView(row({ current_version: 1, draft_version: null, revision: 6 }), version(demo, "validated"), DEMO_WORKSPACE, launches("draft")),
    "running": assembleView(row({ current_version: 1, draft_version: null, revision: 6 }), version(demo, "validated"), DEMO_WORKSPACE, launches("running")),
    "done": assembleView(row({ current_version: 1, draft_version: null, revision: 6 }), version(demo, "validated"), DEMO_WORKSPACE, launches("done")),
    "created": assembleView(row({ current_version: 1, draft_version: null, revision: 6 }), version(demo, "validated"), DEMO_WORKSPACE, launches("created")),
  };
}
describe("media plan card data", () => {
  it("keeps the fixtures the card is designed and tested on", () => {
    for (const [name, value] of Object.entries(states())) {
      const file = join(DIR, `${name}.json`), text = JSON.stringify(value, null, 1) + "\n";
      if (process.env.WRITE_FIXTURES === "1" || !existsSync(file)) writeFileSync(file, text);
      else expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(JSON.parse(text));
    }
  });
  it("tells the assistant to open the plan card when the person has to approve or follow there, since only open_media_plan draws it", () => {
    const s = states();
    expect(s.proposed.nextAction).toMatch(/call open_media_plan now/);
    expect(s.running.nextAction).toMatch(/show it with open_media_plan/);
  });
  it("counts what the proposals will create and what was created", () => {
    const s = states();
    expect(s.proposed.progress.planned).toEqual({ campaigns: 4, adSets: 4, ads: 6 });
    expect(s.running.progress.created.campaigns).toBeGreaterThan(0);
    expect(s.done.progress.failed).toBe(1);
    expect(s.created.progress.failed).toBe(0);
    expect(s.created.progress.created).toEqual(s.created.progress.planned);
    expect(s.created.progress.running).toBe(false);
    expect(s.draft.questions.some(q => q.entity.kind === "account")).toBe(true);
  });
  it("says a line the platform refused can be prepared again, rather than nothing to do", () => {
    const view = states().done;
    expect(view.nextAction).toMatch(/refused by the platform.*prepare_media_plan_launch prepares them again/);
  });
  it("leaves a cancelled proposal out of what remains to create", () => {
    const [cancelled] = launches("draft"), [again] = launches("draft");
    const view = assembleView(row({ current_version: 1, draft_version: null, revision: 6 }), version(demoDocument(), "validated"), DEMO_WORKSPACE, [{ ...cancelled, id: "54c8c9db-9fd6-4ed8-8494-0643f7aa16f0", status: "cancelled" }, again]);
    expect(view.progress.planned).toEqual({ campaigns: 4, adSets: 4, ads: 6 });
  });
});
