import {
  ensureClientMemorySchema,
  insertExternal,
  purgeJournal,
  type ExternalChange,
} from "@get-mcp-ads/db/client-memory";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { SELF_HOSTED_PLAN } from "@get-mcp-ads/db/plans";
import { callTool } from "./gateway";
import type { Sql } from "./db";
import type { BoundAccount, Env } from "./types";

const SOURCES = ["meta_ads", "google_ads"] as const;
const PER_TICK = 8;
const FIRST_WINDOW_DAYS = 30;

type Job = {
  org_id: string;
  workspace_id: string;
  platform: (typeof SOURCES)[number];
  account_id: string;
  synced_until: string | null;
  attempts: number;
};

type Org = { plan: BoundAccount["plan"]; created_at: string; extra_accounts: number | null; workspace_name: string };

export async function sweepChangeArchive(sql: Sql, env: Env, now = new Date(), options: { orgId?: string } = {}): Promise<{ archived: number; accounts: number; failed: number }> {
  const db = sql as unknown as WorkspaceSql;
  const totals = { archived: 0, accounts: 0, failed: 0 };
  if (!(await ensureClientMemorySchema(db))) return totals;

  await sql`INSERT INTO client_journal_sync(org_id, workspace_id, platform, account_id)
    SELECT DISTINCT ON (wa.org_id, wa.platform, wa.account_id) wa.org_id, wa.workspace_id, wa.platform, wa.account_id FROM workspace_accounts wa
    WHERE wa.platform = ANY(${[...SOURCES]}::text[])
      AND EXISTS (SELECT 1 FROM ad_connections c WHERE c.org_id = wa.org_id AND c.platform::text = wa.platform AND c.status = 'active' AND c.account_ids ? wa.account_id)
      AND NOT EXISTS (SELECT 1 FROM client_journal_sync s WHERE s.org_id = wa.org_id AND s.platform = wa.platform AND s.account_id = wa.account_id
        AND EXISTS (SELECT 1 FROM workspace_accounts kept WHERE kept.org_id = s.org_id AND kept.workspace_id = s.workspace_id AND kept.platform = s.platform AND kept.account_id = s.account_id))
    ORDER BY wa.org_id, wa.platform, wa.account_id, (wa.workspace_id = wa.org_id) DESC, wa.workspace_id
    ON CONFLICT (org_id, platform, account_id) DO UPDATE SET workspace_id = EXCLUDED.workspace_id
      WHERE client_journal_sync.workspace_id <> EXCLUDED.workspace_id`;
  await sql`DELETE FROM client_journal_sync s WHERE NOT EXISTS (
      SELECT 1 FROM workspace_accounts wa
      WHERE wa.org_id = s.org_id AND wa.platform = s.platform AND wa.account_id = s.account_id)`;

  const deadline = Date.now() + 40_000;
  for (let n = 0; n < PER_TICK && Date.now() < deadline; n++) {
    const lease = crypto.randomUUID();
    const [job] = (await sql`UPDATE client_journal_sync SET status = 'running', lease_id = ${lease}::uuid, lease_until = now() + interval '5 minutes', attempts = attempts + 1, updated_at = now()
      WHERE (org_id, platform, account_id) IN (
        SELECT org_id, platform, account_id FROM client_journal_sync
        WHERE next_attempt_at <= now() AND (status IN ('queued', 'unavailable') OR (status = 'running' AND lease_until < now()))
          AND (${options.orgId ?? null}::uuid IS NULL OR org_id = ${options.orgId ?? null}::uuid)
        ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING org_id::text, workspace_id::text, platform, account_id, synced_until::text, attempts`) as Job[];
    if (!job) break;
    totals.accounts++;
    try {
      const rows = await readChanges(sql, env, job, now);
      totals.archived += await insertExternal(db, { orgId: job.org_id, workspaceId: job.workspace_id, platform: job.platform, accountId: job.account_id }, rows);
      await sql`UPDATE client_journal_sync SET status = 'queued', synced_until = ${now.toISOString()}::timestamptz, next_attempt_at = now() + interval '24 hours',
          attempts = 0, error_code = NULL, lease_id = NULL, lease_until = NULL, updated_at = now()
        WHERE org_id = ${job.org_id}::uuid AND platform = ${job.platform} AND account_id = ${job.account_id} AND lease_id = ${lease}::uuid`;
    } catch (error) {
      totals.failed++;
      const code = error instanceof ArchiveError ? error.code : "SOURCE_UNAVAILABLE";
      const unavailable = ["ACCOUNT_NOT_ALLOWED", "NO_ACCOUNT_SELECTED", "PLATFORM_NOT_CONNECTED", "OVER_CAPACITY", "WORKSPACE_FORBIDDEN"].includes(code);
      const delay = unavailable ? 7 * 86_400 : Math.min(86_400, 900 * 2 ** Math.min(6, Number(job.attempts)));
      await sql`UPDATE client_journal_sync SET status = ${unavailable ? "unavailable" : "queued"}, error_code = ${code}, next_attempt_at = now() + ${delay} * interval '1 second',
          lease_id = NULL, lease_until = NULL, updated_at = now()
        WHERE org_id = ${job.org_id}::uuid AND platform = ${job.platform} AND account_id = ${job.account_id} AND lease_id = ${lease}::uuid`;
    }
  }
  await purgeJournal(db).catch(() => undefined);
  return totals;
}

class ArchiveError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

async function principal(sql: Sql, job: Job): Promise<BoundAccount> {
  const [org] = (await sql`SELECT o.plan::text AS plan, o.created_at::text AS created_at, o.extra_accounts, w.name AS workspace_name
    FROM orgs o JOIN workspaces w ON w.org_id = o.id AND w.id = ${job.workspace_id}::uuid
    WHERE o.id = ${job.org_id}::uuid AND w.archived_at IS NULL`) as Org[];
  if (!org) throw new ArchiveError("WORKSPACE_FORBIDDEN", "The workspace is no longer available.");
  return {
    orgId: job.org_id,
    workspaceId: job.workspace_id,
    workspaces: [{ id: job.workspace_id, name: org.workspace_name, permission: "read" }],
    permission: "read",
    clerkUserId: "journal_archive",
    plan: SELF_HOSTED_PLAN,
    orgCreatedAt: new Date(org.created_at).toISOString(),
    extraAccounts: Number(org.extra_accounts ?? 0),
    dev: false,
  };
}

async function read(sql: Sql, env: Env, account: BoundAccount, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await callTool(tool, { ...args, workspace_id: account.workspaceId }, account, sql, env, undefined, { ui: false }, { systemRead: true });
  const blocks = result.content.filter((b): b is { type: "text"; text: string } => b.type === "text");
  if (result.isError) {
    let code = "SOURCE_UNAVAILABLE";
    for (const block of blocks) {
      try {
        const parsed = JSON.parse(block.text) as { error?: { code?: string } };
        if (parsed.error?.code) code = parsed.error.code;
      } catch { /* the sentence block */ }
    }
    throw new ArchiveError(code, blocks[0]?.text.slice(0, 200) ?? "Read failed.");
  }
  try {
    return JSON.parse(blocks[0]?.text ?? "{}") as Record<string, unknown>;
  } catch {
    throw new ArchiveError("INVALID_RESPONSE", "The change history was unreadable.");
  }
}

async function readChanges(sql: Sql, env: Env, job: Job, now: Date): Promise<ExternalChange[]> {
  const account = await principal(sql, job);
  const since = job.synced_until ? new Date(Math.min(Date.parse(job.synced_until), now.getTime())) : new Date(now.getTime() - FIRST_WINDOW_DAYS * 86_400_000);
  if (job.platform === "meta_ads") {
    const rows: ExternalChange[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 3; page++) {
      const payload = await read(sql, env, account, "meta_get_ad_activity", {
        adAccountId: job.account_id,
        since: String(Math.floor(since.getTime() / 1000)),
        until: String(Math.floor(now.getTime() / 1000)),
        limit: 500,
        ...(cursor ? { cursor } : {}),
      });
      rows.push(...metaChanges(payload));
      const paging = payload.paging as { next?: string | null; cursors?: { after?: string } } | undefined;
      cursor = paging?.next ? paging.cursors?.after : undefined;
      if (!cursor) break;
    }
    return rows;
  }
  const payload = await read(sql, env, account, "google_ads_get_change_events", {
    customerId: job.account_id,
    startDate: since.toISOString().slice(0, 10),
    endDate: now.toISOString().slice(0, 10),
    limit: 2000,
  });
  return googleChanges(payload);
}

function short(value: unknown, max = 60): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function minorUnits(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export function metaValue(value: unknown, key: string): string {
  if (value === undefined || value === null || value === "") return "none";
  if (typeof value !== "object" || Array.isArray(value)) return short(value);
  const v = value as Record<string, unknown>;
  const inner = v[key] ?? v.value;
  const unit = typeof v.additional_value === "string" && v.additional_value.trim() ? ` ${v.additional_value.trim().toLowerCase()}` : "";
  if (v.type === "payment_amount" && typeof v.currency === "string" && /^[A-Za-z]{3}$/.test(v.currency) && typeof inner === "number" && Number.isFinite(inner)) {
    const digits = minorUnits(v.currency.toUpperCase());
    return `${(inner / 10 ** digits).toFixed(digits)} ${v.currency.toUpperCase()}${unit}`;
  }
  if (inner !== undefined && inner !== null && typeof inner !== "object") return `${short(inner)}${unit}`;
  return short(value);
}

export function metaChanges(payload: Record<string, unknown>): ExternalChange[] {
  const activities = Array.isArray(payload.activities) ? (payload.activities as Record<string, unknown>[]) : [];
  return activities.flatMap((a) => {
    const at = typeof a.event_time === "string" ? new Date(a.event_time.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")) : null;
    if (!at || !Number.isFinite(at.getTime())) return [];
    const event = String(a.translated_event_type ?? a.event_type ?? "Change");
    let detail = "";
    if (typeof a.extra_data === "string" && a.extra_data) {
      try {
        const extra = JSON.parse(a.extra_data) as { old_value?: unknown; new_value?: unknown };
        if (extra.old_value !== undefined || extra.new_value !== undefined) detail = ` (${metaValue(extra.old_value, "old_value")} → ${metaValue(extra.new_value, "new_value")})`;
      } catch { /* free text, left out */ }
    }
    const name = typeof a.object_name === "string" && a.object_name ? a.object_name : null;
    return [{
      externalId: `${a.event_time}|${a.object_id ?? ""}|${a.event_type ?? ""}`,
      occurredAt: at.toISOString(),
      action: typeof a.event_type === "string" ? a.event_type : null,
      resourceId: a.object_id === undefined || a.object_id === null ? null : String(a.object_id),
      resourceName: name,
      summary: `${event}${name ? ` "${name}"` : ""}${detail}`,
      actor: typeof a.actor_name === "string" && a.actor_name ? a.actor_name : null,
    }];
  });
}

const GOOGLE_CLIENTS: Record<string, string> = {
  GOOGLE_ADS_WEB_CLIENT: "Google Ads web",
  GOOGLE_ADS_AUTOMATED_RULE: "automated rule",
  GOOGLE_ADS_SCRIPTS: "script",
  GOOGLE_ADS_BULK_UPLOAD: "bulk upload",
  GOOGLE_ADS_API: "API",
  GOOGLE_ADS_EDITOR: "Google Ads Editor",
  GOOGLE_ADS_MOBILE_APP: "mobile app",
  GOOGLE_ADS_RECOMMENDATIONS: "recommendation",
  SEARCH_ADS_360_SYNC: "Search Ads 360",
  SEARCH_ADS_360_POST: "Search Ads 360",
  INTERNAL_TOOL: "Google",
  OTHER: "other",
};

export function googleChanges(payload: Record<string, unknown>): ExternalChange[] {
  const rows = Array.isArray(payload.changeEvents) ? (payload.changeEvents as Record<string, unknown>[]) : [];
  return rows.flatMap((row) => {
    const event = (row.changeEvent ?? row.change_event ?? row) as Record<string, unknown>;
    const when = String(event.changeDateTime ?? event.change_date_time ?? "");
    const at = new Date(`${when.replace(" ", "T").slice(0, 19)}Z`);
    const id = String(event.resourceName ?? event.resource_name ?? "");
    if (!id || !Number.isFinite(at.getTime())) return [];
    const operation = String(event.resourceChangeOperation ?? event.resource_change_operation ?? "CHANGE");
    const type = String(event.changeResourceType ?? event.change_resource_type ?? "RESOURCE");
    const fields = String(event.changedFields ?? event.changed_fields ?? "").split(",").map((f) => f.trim().split(".").pop()).filter(Boolean).slice(0, 4);
    const client = String(event.clientType ?? event.client_type ?? "");
    const email = typeof (event.userEmail ?? event.user_email) === "string" ? String(event.userEmail ?? event.user_email) : "";
    const resource = String(event.changeResourceName ?? event.change_resource_name ?? "");
    const resourceId = resource.split("/").pop()?.split("~").pop() ?? null;
    const via = GOOGLE_CLIENTS[client] && client !== "GOOGLE_ADS_WEB_CLIENT" ? ` via ${GOOGLE_CLIENTS[client]}` : "";
    return [{
      externalId: id,
      occurredAt: at.toISOString(),
      action: `${operation} ${type}`,
      resourceId: resourceId || null,
      resourceName: null,
      summary: `${operation.toLowerCase()} ${type.toLowerCase().replace(/_/g, " ")}${fields.length ? `: ${fields.join(", ")}` : ""}${via}`,
      actor: email || (GOOGLE_CLIENTS[client] ?? null),
    }];
  });
}
