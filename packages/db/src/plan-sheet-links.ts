import { cleanLine, normalizeAccount, targetLineText, type MemoryActor, type MemoryScope, type MemoryTarget } from "./client-memory";
import type { WorkspaceSql } from "./workspaces";

export const PLAN_LINK_LIMITS = {
  perWorkspace: 10,
  targets: 400,
  refreshMinutes: 60,
  slowAfterFailures: 24,
} as const;

export type PlanProvider = "google_drive" | "sharepoint";
export type PlanTargetRow = { platform: string | null; account_id: string | null; target: MemoryTarget };

export type PlanLink = {
  id: string;
  org_id: string;
  workspace_id: string;
  provider: PlanProvider;
  connection_id: string;
  url: string;
  file_id: string;
  namespace: string | null;
  resource_key: string | null;
  file_name: string | null;
  tab: string | null;
  mapping: Record<string, unknown>;
  version: string | null;
  digest: string | null;
  status: "ok" | "failing";
  error_code: string | null;
  error_message: string | null;
  warnings: string[];
  targets: number;
  failures: number;
  last_checked_at: string | null;
  last_read_at: string | null;
  last_changed_at: string | null;
  next_check_at: string;
  created_by: string;
  created_by_user_id: string | null;
  client_label: string | null;
  created_at: string;
};

const LINK_COLUMNS = `l.id::text AS id, l.org_id::text AS org_id, l.workspace_id::text AS workspace_id, l.provider, l.connection_id::text AS connection_id, l.url, l.file_id,
  l.namespace, l.resource_key, l.file_name, l.tab, l.mapping, l.version, l.digest, l.status, l.error_code, l.error_message, l.warnings, l.targets, l.failures,
  l.last_checked_at::text AS last_checked_at, l.last_read_at::text AS last_read_at, l.last_changed_at::text AS last_changed_at, l.next_check_at::text AS next_check_at,
  l.created_by, l.created_by_user_id::text AS created_by_user_id, l.client_label, l.created_at::text AS created_at`;

function raw<T>(sql: WorkspaceSql, text: string, values: unknown[] = []): Promise<T[]> {
  const parts = text.split(/\$\d+/);
  const order = [...text.matchAll(/\$(\d+)/g)].map((m) => values[Number(m[1]) - 1]);
  return sql<T>(Object.assign([...parts], { raw: [...parts] }) as unknown as TemplateStringsArray, ...order);
}

function linkOf(row: Record<string, unknown>): PlanLink {
  const parse = <T>(value: unknown, fallback: T): T => (typeof value === "string" ? (JSON.parse(value) as T) : ((value as T) ?? fallback));
  return { ...(row as unknown as PlanLink), mapping: parse(row.mapping, {}), warnings: parse(row.warnings, []), targets: Number(row.targets ?? 0), failures: Number(row.failures ?? 0) };
}

export function planTargetKey(platform: string | null, accountId: string | null, target: MemoryTarget): string {
  const account = platform && accountId ? normalizeAccount(platform, accountId) : "";
  return [platform ?? "", account, target.platform ?? "", target.metric, target.group?.field ?? "", (target.group?.value ?? "").toLowerCase(), target.month ?? ""].join("|");
}

export function planLineText(target: MemoryTarget, fileName: string | null): string {
  const name = cleanLine(fileName ?? "").slice(0, 80);
  return targetLineText(target, name ? `From the linked plan sheet "${name}"` : "From a linked plan sheet").slice(0, 300);
}

export async function listPlanLinks(sql: WorkspaceSql, scope: { orgId: string; workspaceIds: string[] }): Promise<PlanLink[]> {
  const rows = await raw<Record<string, unknown>>(sql,
    `SELECT ${LINK_COLUMNS} FROM plan_sheet_links l WHERE l.org_id = $1::uuid AND l.workspace_id = ANY($2::uuid[]) AND l.deleted_at IS NULL ORDER BY l.created_at, l.id`,
    [scope.orgId, scope.workspaceIds]);
  return rows.map(linkOf);
}

export async function readPlanLink(sql: WorkspaceSql, scope: MemoryScope, id: string): Promise<PlanLink | null> {
  const [row] = await raw<Record<string, unknown>>(sql,
    `SELECT ${LINK_COLUMNS} FROM plan_sheet_links l WHERE l.id = $1::uuid AND l.org_id = $2::uuid AND l.workspace_id = $3::uuid AND l.deleted_at IS NULL`,
    [id, scope.orgId, scope.workspaceId]);
  return row ? linkOf(row) : null;
}

export async function findPlanLink(sql: WorkspaceSql, scope: MemoryScope, fileId: string, tab: string | null): Promise<PlanLink | null> {
  const [row] = await raw<Record<string, unknown>>(sql,
    `SELECT ${LINK_COLUMNS} FROM plan_sheet_links l WHERE l.org_id = $1::uuid AND l.workspace_id = $2::uuid AND l.file_id = $3 AND coalesce(l.tab,'') = $4 AND l.deleted_at IS NULL`,
    [scope.orgId, scope.workspaceId, fileId, tab ?? ""]);
  return row ? linkOf(row) : null;
}

export async function countPlanLinks(sql: WorkspaceSql, scope: MemoryScope): Promise<number> {
  const [row] = await raw<{ n: number }>(sql, `SELECT count(*)::int AS n FROM plan_sheet_links WHERE org_id = $1::uuid AND workspace_id = $2::uuid AND deleted_at IS NULL`, [scope.orgId, scope.workspaceId]);
  return Number(row?.n ?? 0);
}

export type NewPlanLink = {
  provider: PlanProvider;
  connectionId: string;
  url: string;
  fileId: string;
  namespace?: string | null;
  resourceKey?: string | null;
  fileName?: string | null;
  tab?: string | null;
  mapping: Record<string, unknown>;
};

export async function savePlanLink(sql: WorkspaceSql, actor: MemoryActor, input: NewPlanLink): Promise<PlanLink> {
  const [row] = await raw<Record<string, unknown>>(sql,
    `INSERT INTO plan_sheet_links AS l (org_id, workspace_id, provider, connection_id, url, file_id, namespace, resource_key, file_name, tab, mapping, created_by_user_id, created_by, client_label)
     VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::uuid, $13, $14)
     ON CONFLICT (org_id, workspace_id, file_id, coalesce(tab,'')) WHERE deleted_at IS NULL DO UPDATE SET
       provider = EXCLUDED.provider, connection_id = EXCLUDED.connection_id, url = EXCLUDED.url, namespace = EXCLUDED.namespace, resource_key = EXCLUDED.resource_key,
       file_name = EXCLUDED.file_name, mapping = EXCLUDED.mapping, updated_at = now()
     RETURNING ${LINK_COLUMNS}`,
    [actor.orgId, actor.workspaceId, input.provider, input.connectionId, input.url, input.fileId, input.namespace ?? null, input.resourceKey ?? null,
      input.fileName ? cleanLine(input.fileName).slice(0, 200) : null, input.tab ?? null, JSON.stringify(input.mapping), actor.userId ?? null, actor.author, actor.clientLabel ?? null]);
  return linkOf(row!);
}

type CurrentLine = { id: string; platform: string | null; account_id: string | null; target: MemoryTarget; plan_link_id: string | null; text: string };

export type PlanConflict = { key: string; id: string; text: string; owner: "person" | "other_sheet" };
export type PlanApplyPlan = {
  inserts: (PlanTargetRow & { text: string })[];
  updates: { id: string; text: string; target: MemoryTarget; key: string }[];
  removes: string[];
  conflicts: PlanConflict[];
  unchanged: number;
};

export function planApply(current: CurrentLine[], linkId: string, targets: PlanTargetRow[], fileName: string | null, takeOver: ReadonlySet<string> = new Set()): PlanApplyPlan {
  const owned = new Map<string, CurrentLine>();
  const extra: string[] = [];
  const others = new Map<string, CurrentLine>();
  for (const line of current) {
    const key = planTargetKey(line.platform, line.account_id, line.target);
    if (line.plan_link_id === linkId) {
      if (owned.has(key)) extra.push(line.id);
      else owned.set(key, line);
    } else if (!others.has(key) || (others.get(key)!.plan_link_id && !line.plan_link_id)) others.set(key, line);
  }
  const out: PlanApplyPlan = { inserts: [], updates: [], removes: [...extra], conflicts: [], unchanged: 0 };
  const seen = new Set<string>();
  for (const row of targets) {
    const key = planTargetKey(row.platform, row.account_id, row.target);
    if (seen.has(key)) continue;
    seen.add(key);
    const text = planLineText(row.target, fileName);
    const mine = owned.get(key);
    const other = others.get(key);
    if (other && !(takeOver.has(other.id) && !other.plan_link_id)) {
      out.conflicts.push({ key, id: other.id, text: other.text, owner: other.plan_link_id ? "other_sheet" : "person" });
      continue;
    }
    if (mine) {
      if (mine.text === text && JSON.stringify(mine.target) === JSON.stringify(row.target)) out.unchanged++;
      else out.updates.push({ id: mine.id, text, target: row.target, key });
      if (other) out.removes.push(other.id);
    } else if (other) out.updates.push({ id: other.id, text, target: row.target, key });
    else out.inserts.push({ ...row, text });
  }
  for (const [key, line] of owned) if (!seen.has(key) || out.conflicts.some((c) => c.key === key)) out.removes.push(line.id);
  return out;
}

export async function currentTargetLines(sql: WorkspaceSql, scope: MemoryScope): Promise<CurrentLine[]> {
  const rows = await raw<CurrentLine>(sql,
    `SELECT id::text AS id, platform, account_id, target, plan_link_id::text AS plan_link_id, text FROM client_memory_entries
     WHERE org_id = $1::uuid AND workspace_id = $2::uuid AND deleted_at IS NULL AND target IS NOT NULL AND section = 'objective' ORDER BY created_at, id`,
    [scope.orgId, scope.workspaceId]);
  return rows.map((r) => ({ ...r, target: (typeof r.target === "string" ? JSON.parse(r.target) : r.target) as MemoryTarget }));
}

export type PlanApplyResult = { applied: boolean; inserted: number; updated: number; removed: number; unchanged: number; conflicts: PlanConflict[] };

export async function applyPlanTargets(
  sql: WorkspaceSql,
  link: Pick<PlanLink, "id" | "org_id" | "workspace_id" | "file_name" | "created_by" | "created_by_user_id" | "client_label">,
  targets: PlanTargetRow[],
  state: { version: string | null; digest: string; warnings: string[]; lease?: string | null; takeOver?: ReadonlySet<string>; journal?: { action: string; summary: string; reason: string | null; actor: string; actorUserId?: string | null; clientLabel?: string | null } | null },
): Promise<PlanApplyResult> {
  const scope = { orgId: link.org_id, workspaceId: link.workspace_id };
  const plan = planApply(await currentTargetLines(sql, scope), link.id, targets, link.file_name, state.takeOver);
  const conflictNotes = plan.conflicts.map((c) => `Not written: "${c.text.slice(0, 120)}" is already ${c.owner === "person" ? "saved by a person" : "written by another linked sheet"} for this scope and month, and it wins.`);
  const warnings = [...state.warnings, ...conflictNotes].slice(0, 50);
  const written = targets.length - plan.conflicts.length;
  const changed = plan.inserts.length + plan.updates.length + plan.removes.length > 0;
  const journal = changed && state.journal ? state.journal : null;
  const [row] = await raw<{ updated: number; removed: number; inserted: number; linked: number }>(sql,
    `WITH lock AS (
       SELECT id FROM plan_sheet_links WHERE id = $1::uuid AND org_id = $2::uuid AND workspace_id = $3::uuid AND deleted_at IS NULL
         AND ($4::timestamptz IS NULL OR lease_until = $4::timestamptz) FOR UPDATE),
     upd AS (
       UPDATE client_memory_entries e SET text = u.text, target = u.target, plan_link_id = $1::uuid, rule = NULL,
         author_user_id = $5::uuid, author = $6, source = 'assistant', client_label = $7, updated_at = now()
       FROM jsonb_to_recordset($8::jsonb) AS u(id uuid, text text, target jsonb)
       WHERE e.id = u.id AND e.org_id = $2::uuid AND e.workspace_id = $3::uuid AND e.deleted_at IS NULL AND EXISTS (SELECT 1 FROM lock)
       RETURNING e.id),
     del AS (
       UPDATE client_memory_entries SET deleted_at = now()
       WHERE id = ANY($9::uuid[]) AND org_id = $2::uuid AND workspace_id = $3::uuid AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM lock)
       RETURNING id),
     ins AS (
       INSERT INTO client_memory_entries (org_id, workspace_id, platform, account_id, section, text, target, author_user_id, author, source, client_label, plan_link_id)
       SELECT $2::uuid, $3::uuid, i.platform, i.account_id, 'objective', i.text, i.target, $5::uuid, $6, 'assistant', $7, $1::uuid
       FROM jsonb_to_recordset($10::jsonb) AS i(platform text, account_id text, text text, target jsonb)
       WHERE EXISTS (SELECT 1 FROM lock)
       RETURNING id),
     jrn AS (
       INSERT INTO client_journal (org_id, workspace_id, kind, starts_on, ends_on, occurred_at, action, resource_id, resource_name, summary, reason, outcome, actor_user_id, actor, client_label)
       SELECT $2::uuid, $3::uuid, 'change', (now() AT TIME ZONE 'UTC')::date, (now() AT TIME ZONE 'UTC')::date, now(), $16, $1::text, $17, $18, $19, 'succeeded', $20::uuid, $21, $22
       WHERE $16::text IS NOT NULL AND EXISTS (SELECT 1 FROM lock)
       RETURNING id),
     link AS (
       UPDATE plan_sheet_links SET version = $11, digest = $12, status = 'ok', error_code = NULL, error_message = NULL, warnings = $13::jsonb, targets = $14::int,
         failures = 0, last_checked_at = now(), last_read_at = now(), last_changed_at = CASE WHEN $15::boolean THEN now() ELSE last_changed_at END,
         next_check_at = now() + make_interval(mins => ${PLAN_LINK_LIMITS.refreshMinutes}), lease_until = NULL, updated_at = now()
       WHERE id IN (SELECT id FROM lock)
       RETURNING id)
     SELECT (SELECT count(*) FROM upd)::int AS updated, (SELECT count(*) FROM del)::int AS removed, (SELECT count(*) FROM ins)::int AS inserted,
       (SELECT count(*) FROM link)::int AS linked, (SELECT count(*) FROM jrn)::int AS journaled`,
    [link.id, link.org_id, link.workspace_id, state.lease ?? null, link.created_by_user_id, link.created_by, link.client_label,
      JSON.stringify(plan.updates.map(({ id, text, target }) => ({ id, text, target }))), plan.removes,
      JSON.stringify(plan.inserts.map((i) => ({ platform: i.platform, account_id: i.platform && i.account_id ? normalizeAccount(i.platform, i.account_id) : null, text: i.text, target: i.target }))),
      state.version, state.digest, JSON.stringify(warnings), written, changed,
      journal?.action ?? null, link.file_name ? cleanLine(link.file_name).slice(0, 200) : null, journal ? cleanLine(journal.summary).slice(0, 300) : null,
      journal?.reason ? cleanLine(journal.reason).slice(0, 500) : null, journal?.actorUserId ?? null, journal?.actor ?? null, journal?.clientLabel ?? null]);
  const applied = Number(row?.linked ?? 0) === 1;
  return {
    applied,
    inserted: applied ? Number(row!.inserted) : 0,
    updated: applied ? Number(row!.updated) : 0,
    removed: applied ? Number(row!.removed) : 0,
    unchanged: plan.unchanged,
    conflicts: plan.conflicts,
  };
}

export async function recordPlanCheck(sql: WorkspaceSql, id: string, state: { version: string | null; lease?: string | null }): Promise<boolean> {
  const rows = await raw<{ id: string }>(sql,
    `UPDATE plan_sheet_links SET version = coalesce($2, version), status = 'ok', error_code = NULL, error_message = NULL, failures = 0, last_checked_at = now(),
       next_check_at = now() + make_interval(mins => ${PLAN_LINK_LIMITS.refreshMinutes}), lease_until = NULL, updated_at = now()
     WHERE id = $1::uuid AND deleted_at IS NULL AND ($3::timestamptz IS NULL OR lease_until = $3::timestamptz) RETURNING id::text AS id`,
    [id, state.version, state.lease ?? null]);
  return rows.length === 1;
}

export async function recordPlanFailure(sql: WorkspaceSql, id: string, failure: { code: string; message: string; retryMinutes?: number; lease?: string | null; version?: string | null }): Promise<boolean> {
  const rows = await raw<{ id: string }>(sql,
    `UPDATE plan_sheet_links SET status = 'failing', error_code = $2, error_message = $3, failures = failures + 1, last_checked_at = now(),
       version = CASE WHEN $6::text IS NULL THEN version ELSE $6 END,
       next_check_at = now() + make_interval(mins => CASE WHEN failures + 1 >= ${PLAN_LINK_LIMITS.slowAfterFailures} THEN 1440 ELSE $4::int END), lease_until = NULL, updated_at = now()
     WHERE id = $1::uuid AND deleted_at IS NULL AND ($5::timestamptz IS NULL OR lease_until = $5::timestamptz) RETURNING id::text AS id`,
    [id, failure.code.slice(0, 60), cleanLine(failure.message).slice(0, 500), failure.retryMinutes ?? PLAN_LINK_LIMITS.refreshMinutes, failure.lease ?? null, failure.version ?? null]);
  return rows.length === 1;
}

export async function claimDuePlanLink(sql: WorkspaceSql, now: Date, leaseMinutes = 10): Promise<(PlanLink & { lease_until: string }) | null> {
  const lease = new Date(now.getTime() + leaseMinutes * 60_000).toISOString();
  const [row] = await raw<Record<string, unknown>>(sql,
    `UPDATE plan_sheet_links l SET lease_until = $2::timestamptz
     WHERE l.id = (SELECT id FROM plan_sheet_links WHERE deleted_at IS NULL AND next_check_at <= $1::timestamptz AND (lease_until IS NULL OR lease_until < $1::timestamptz)
       ORDER BY next_check_at LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING ${LINK_COLUMNS}, l.lease_until::text AS lease_until`,
    [now.toISOString(), lease]);
  return row ? { ...linkOf(row), lease_until: lease } : null;
}

export async function removePlanLink(
  sql: WorkspaceSql,
  scope: MemoryScope,
  id: string,
  options: { keepTargets: boolean; journal: { summary: string; reason: string | null; actor: string; actorUserId?: string | null; clientLabel?: string | null } },
): Promise<{ removed: boolean; targets: number }> {
  const [row] = await raw<{ linked: number; targets: number }>(sql,
    `WITH link AS (
       UPDATE plan_sheet_links SET deleted_at = now(), lease_until = NULL, updated_at = now()
       WHERE id = $1::uuid AND org_id = $2::uuid AND workspace_id = $3::uuid AND deleted_at IS NULL RETURNING id, file_name),
     lines AS (
       UPDATE client_memory_entries SET plan_link_id = NULL, deleted_at = CASE WHEN $4::boolean THEN NULL ELSE now() END, updated_at = now()
       WHERE plan_link_id = $1::uuid AND org_id = $2::uuid AND workspace_id = $3::uuid AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM link)
       RETURNING id),
     jrn AS (
       INSERT INTO client_journal (org_id, workspace_id, kind, starts_on, ends_on, occurred_at, action, resource_id, resource_name, summary, reason, outcome, actor_user_id, actor, client_label)
       SELECT $2::uuid, $3::uuid, 'change', (now() AT TIME ZONE 'UTC')::date, (now() AT TIME ZONE 'UTC')::date, now(), 'unlink_plan_sheet', $1::text, link.file_name, $5, $6, 'succeeded', $7::uuid, $8, $9
       FROM link RETURNING id)
     SELECT (SELECT count(*) FROM link)::int AS linked, (SELECT count(*) FROM lines)::int AS targets, (SELECT count(*) FROM jrn)::int AS journaled`,
    [id, scope.orgId, scope.workspaceId, options.keepTargets, cleanLine(options.journal.summary).slice(0, 300),
      options.journal.reason ? cleanLine(options.journal.reason).slice(0, 500) : null, options.journal.actorUserId ?? null, options.journal.actor, options.journal.clientLabel ?? null]);
  return { removed: Number(row?.linked ?? 0) === 1, targets: Number(row?.targets ?? 0) };
}
