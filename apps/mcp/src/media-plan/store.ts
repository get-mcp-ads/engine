import type { Sql } from "../db";
import type { BoundAccount } from "../types";
import type { PlanDocument } from "./document";

export type PlanRow = { id: string; name: string; kind: "period" | "standing" | "launches"; current_version: number | null; draft_version: number | null; revision: number; period_start: string | null; period_end: string | null; created_by: string; created_at: string; updated_at: string };
export type VersionRow = { plan_id: string; version: number; state: "draft" | "validated" | "superseded"; document: PlanDocument; source: Record<string, unknown>; hash: string | null; created_by: string; created_at: string; validated_by: string | null; validated_at: string | null };
export type LaunchRow = { plan_id: string; version: number; launch_id: string; platform: string; account_id: string; line_ids: string[]; campaign_keys: string[]; step_lines: Record<string, string[]>; created_by: string; created_at: string; cancelled_at: string | null };
export class PlanConflict extends Error { constructor(message: string) { super(message); this.name = "PlanConflict"; } }
const ws = (o: BoundAccount) => o.workspaceId ?? o.orgId;
const day = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d as string | null));
const norm = <T extends { period_start?: unknown; period_end?: unknown }>(r: T) => ({ ...r, period_start: day(r.period_start), period_end: day(r.period_end) });

export async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
export const canonicalJson = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x));

export async function createPlan(sql: Sql, owner: BoundAccount, input: { name: string; kind: PlanRow["kind"]; document: PlanDocument; source: Record<string, unknown> }) {
  const id = crypto.randomUUID();
  await sql`INSERT INTO media_plans(id,org_id,workspace_id,name,kind,draft_version,period_start,period_end,created_by) VALUES(${id},${owner.orgId},${ws(owner)},${input.name},${input.kind},1,${input.document.frame.period.start},${input.document.frame.period.end},${owner.clerkUserId})`;
  await sql`INSERT INTO media_plan_versions(plan_id,version,document,source,created_by) VALUES(${id},1,${JSON.stringify(input.document)}::jsonb,${JSON.stringify(input.source)}::jsonb,${owner.clerkUserId})`;
  return id;
}
export async function listPlans(sql: Sql, owner: BoundAccount) {
  const rows = await sql`SELECT id,name,kind,current_version,draft_version,revision,period_start,period_end,created_by,created_at,updated_at FROM media_plans WHERE org_id=${owner.orgId} AND workspace_id=${ws(owner)} AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 50`;
  return (rows as PlanRow[]).map(norm);
}
export async function readPlan(sql: Sql, owner: BoundAccount, planId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(planId)) return null;
  const [plan] = await sql`SELECT id,name,kind,current_version,draft_version,revision,period_start,period_end,created_by,created_at,updated_at FROM media_plans WHERE id=${planId} AND org_id=${owner.orgId} AND workspace_id=${ws(owner)} AND archived_at IS NULL`;
  if (!plan) return null;
  const versions = await sql`SELECT plan_id,version,state,document,source,hash,created_by,created_at,validated_by,validated_at FROM media_plan_versions WHERE plan_id=${planId} AND version IN (${(plan as PlanRow).current_version ?? -1},${(plan as PlanRow).draft_version ?? -1})`;
  const v = versions as VersionRow[];
  return { plan: norm(plan as PlanRow), validated: v.find(x => x.state === "validated") ?? null, draft: v.find(x => x.state === "draft") ?? null };
}
export async function writeDraft(sql: Sql, owner: BoundAccount, planId: string, revision: number, document: PlanDocument, source?: Record<string, unknown>, name?: string) {
  const current = await readPlan(sql, owner, planId);
  if (!current) throw new PlanConflict("This plan does not exist in this workspace.");
  if (current.plan.revision !== revision) throw new PlanConflict(`The plan changed (revision ${current.plan.revision}, not ${revision}). Read it again before editing.`);
  const version = current.plan.draft_version ?? (current.plan.current_version ?? 0) + 1;
  const rows = await sql`UPDATE media_plans SET draft_version=${version},revision=revision+1,updated_at=now(),name=coalesce(${name ?? null},name),period_start=${document.frame.period.start},period_end=${document.frame.period.end} WHERE id=${planId} AND org_id=${owner.orgId} AND revision=${revision} RETURNING revision`;
  if (!rows.length) throw new PlanConflict("The plan changed while saving. Read it again before editing.");
  if (current.plan.draft_version) await sql`UPDATE media_plan_versions SET document=${JSON.stringify(document)}::jsonb,source=coalesce(${source ? JSON.stringify(source) : null}::jsonb,source) WHERE plan_id=${planId} AND version=${version} AND state='draft'`;
  else await sql`INSERT INTO media_plan_versions(plan_id,version,document,source,created_by) VALUES(${planId},${version},${JSON.stringify(document)}::jsonb,${JSON.stringify(source ?? current.validated?.source ?? {})}::jsonb,${owner.clerkUserId})`;
  return { version, revision: (rows[0] as { revision: number }).revision };
}
export async function writeBindings(sql: Sql, owner: BoundAccount, planId: string, revision: number, version: number, document: PlanDocument) {
  const rows = await sql`UPDATE media_plans SET revision=revision+1,updated_at=now() WHERE id=${planId} AND org_id=${owner.orgId} AND workspace_id=${ws(owner)} AND revision=${revision} RETURNING revision`;
  if (!rows.length) throw new PlanConflict("The plan changed while saving. Read it again before editing.");
  await sql`UPDATE media_plan_versions SET document=${JSON.stringify(document)}::jsonb WHERE plan_id=${planId} AND version=${version}`;
  return (rows[0] as { revision: number }).revision;
}
export async function validateDraft(sql: Sql, owner: BoundAccount, planId: string, revision: number) {
  const current = await readPlan(sql, owner, planId);
  if (!current?.draft) throw new PlanConflict("There is no draft to validate.");
  if (current.plan.revision !== revision) throw new PlanConflict(`The plan changed (revision ${current.plan.revision}, not ${revision}). Read it again before validating.`);
  const hash = await sha256(canonicalJson(current.draft.document));
  const rows = await sql`UPDATE media_plans SET current_version=${current.draft.version},draft_version=NULL,revision=revision+1,updated_at=now() WHERE id=${planId} AND org_id=${owner.orgId} AND revision=${revision} RETURNING revision`;
  if (!rows.length) throw new PlanConflict("The plan changed while validating. Read it again.");
  if (current.validated) await sql`UPDATE media_plan_versions SET state='superseded' WHERE plan_id=${planId} AND version=${current.validated.version}`;
  await sql`UPDATE media_plan_versions SET state='validated',hash=${hash},validated_by=${owner.clerkUserId},validated_at=now() WHERE plan_id=${planId} AND version=${current.draft.version}`;
  return { version: current.draft.version, hash, revision: (rows[0] as { revision: number }).revision };
}
export async function archivePlan(sql: Sql, owner: BoundAccount, planId: string, revision: number) {
  const rows = await sql`UPDATE media_plans SET archived_at=now(),revision=revision+1 WHERE id=${planId} AND org_id=${owner.orgId} AND workspace_id=${ws(owner)} AND revision=${revision} AND archived_at IS NULL RETURNING id`;
  if (!rows.length) throw new PlanConflict("The plan changed or is already archived.");
}
export async function recordLaunch(sql: Sql, owner: BoundAccount, row: Omit<LaunchRow, "created_by" | "created_at" | "cancelled_at">) {
  await sql`INSERT INTO media_plan_launches(plan_id,version,launch_id,platform,account_id,line_ids,campaign_keys,step_lines,created_by) VALUES(${row.plan_id},${row.version},${row.launch_id},${row.platform},${row.account_id},${row.line_ids},${row.campaign_keys},${JSON.stringify(row.step_lines)}::jsonb,${owner.clerkUserId}) ON CONFLICT DO NOTHING`;
}
export async function updateStepLines(sql: Sql, planId: string, launchId: string, stepLines: Record<string, string[]>) {
  await sql`UPDATE media_plan_launches SET step_lines=${JSON.stringify(stepLines)}::jsonb WHERE plan_id=${planId} AND launch_id=${launchId} AND cancelled_at IS NULL`;
}
export async function listLaunches(sql: Sql, planId: string) {
  return (await sql`SELECT plan_id,version,launch_id,platform,account_id,line_ids,campaign_keys,step_lines,created_by,created_at,cancelled_at FROM media_plan_launches WHERE plan_id=${planId} AND cancelled_at IS NULL ORDER BY created_at`) as LaunchRow[];
}
export async function cancelLaunch(sql: Sql, planId: string, launchId: string) {
  await sql`UPDATE media_plan_launches SET cancelled_at=now() WHERE plan_id=${planId} AND launch_id=${launchId} AND cancelled_at IS NULL`;
}
export async function plansCovering(sql: Sql, owner: BoundAccount, today: string) {
  const rows = await sql`SELECT p.id,p.name,p.current_version,v.document FROM media_plans p JOIN media_plan_versions v ON v.plan_id=p.id AND v.version=p.current_version WHERE p.org_id=${owner.orgId} AND p.workspace_id=${ws(owner)} AND p.archived_at IS NULL AND p.current_version IS NOT NULL AND (p.period_end IS NULL OR p.period_end>=${today}::date) LIMIT 20`;
  return rows as { id: string; name: string; current_version: number; document: PlanDocument }[];
}
