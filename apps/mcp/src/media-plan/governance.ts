import type { Sql } from "../db";
import type { BoundAccount } from "../types";
import { lineDates } from "./translate";
import { ensureMediaPlanSchema } from "./schema-sql";
import { listLaunches, plansCovering } from "./store";

export type PlanChoice = { code: "PLAN_CHOICE_REQUIRED"; message: string; plans: { planId: string; name: string; version: number; account: { platform: string; accountId: string }; lines: { id: string; label: string; start: string; end: string; budget: number; currency: string }[] }[]; options: string[] };
export async function planChoiceRequired(sql: Sql, owner: BoundAccount, targets: { platform: string; accountId: string }[], today: string): Promise<PlanChoice | null> {
  if (!targets.length || !(await ensureMediaPlanSchema(sql))) return null;
  const plans = await plansCovering(sql, owner, today);
  const out: PlanChoice["plans"] = [];
  for (const p of plans) {
    const launched = new Set((await listLaunches(sql, p.id)).filter(r => !r.cancelled_at).flatMap(r => r.line_ids));
    for (const t of targets) {
      const refs = new Set(p.document.accounts.filter(a => a.platform === t.platform && a.accountId === t.accountId).map(a => a.id));
      if (!refs.size) continue;
      const lines = p.document.lines.filter(l => l.scope === "launch" && l.status === "planned" && l.accountRef && refs.has(l.accountRef) && !launched.has(l.id) && lineDates(p.document, l).end >= today);
      if (lines.length) out.push({ planId: p.id, name: p.name, version: p.current_version, account: t, lines: lines.slice(0, 3).map(l => ({ id: l.id, label: l.label, ...lineDates(p.document, l), budget: l.budget.amount, currency: l.budget.currency })) });
    }
  }
  if (!out.length) return null;
  const first = out[0];
  return {
    code: "PLAN_CHOICE_REQUIRED",
    message: `This account follows the media plan ${first.name} (version ${first.version}), which still has ${first.lines.length > 1 ? `${first.lines.length} lines` : "a line"} not launched on it (${first.lines.map(l => l.label).join("; ")}). Nothing was saved. Ask the person in one sentence: start from a line of the plan, or create outside the plan?`,
    plans: out,
    options: [
      "From the plan: call prepare_media_plan_launch with plan_id and the chosen line_ids (names, dates, budgets and UTM come from the plan).",
      "Outside the plan: call prepare_campaign_launch again with the same arguments plus media_plan {choice: \"off_plan\", plan_id}.",
    ],
  };
}
