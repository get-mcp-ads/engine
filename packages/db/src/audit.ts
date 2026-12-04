import type { WorkspaceSql } from "./workspaces";
export function auditSnapshot(value: unknown, depth = 0): unknown {
  if (depth > 7) return "[truncated]";
  if (value == null || typeof value === "boolean" || typeof value === "number")
    return value;
  if (typeof value === "string") return value.slice(0, 2000);
  if (Array.isArray(value))
    return value.slice(0, 100).map((v) => auditSnapshot(v, depth + 1));
  if (typeof value !== "object") return null;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key]) =>
          !/token|secret|password|credential|authorization|cookie|private.?key|signed.?url|redirect_uri|email|phone|rows|content|body|description|base64/i.test(
            key,
          ),
      )
      .slice(0, 100)
      .map(([key, v]) => [key, auditSnapshot(v, depth + 1)]),
  );
}
export type AuditEvent = {
  orgId: string;
  workspaceId?: string;
  userId?: string;
  actor?: string;
  action: string;
  resourceId?: string;
  platform?: string;
  accountId?: string;
  before?: unknown;
  after?: unknown;
  outcome?: string;
  reason?: string;
};
export async function recordAudit(
  sql: WorkspaceSql,
  event: AuditEvent,
): Promise<string> {
  const [row] =
    event.reason === undefined
      ? await sql<{
          id: string;
        }>`INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,before_state,after_state,outcome)
    VALUES(${event.orgId}::uuid,${event.workspaceId ?? event.orgId}::uuid,${event.userId ?? null}::uuid,${event.actor ?? event.userId ?? "system"},${event.action},${event.resourceId ?? null},${event.platform ?? null},${event.accountId ?? null},${JSON.stringify(auditSnapshot(event.before ?? null))}::jsonb,${JSON.stringify(auditSnapshot(event.after ?? null))}::jsonb,${event.outcome ?? "succeeded"}) RETURNING id`
      : await sql<{
          id: string;
        }>`INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,before_state,after_state,outcome,reason)
    VALUES(${event.orgId}::uuid,${event.workspaceId ?? event.orgId}::uuid,${event.userId ?? null}::uuid,${event.actor ?? event.userId ?? "system"},${event.action},${event.resourceId ?? null},${event.platform ?? null},${event.accountId ?? null},${JSON.stringify(auditSnapshot(event.before ?? null))}::jsonb,${JSON.stringify(auditSnapshot(event.after ?? null))}::jsonb,${event.outcome ?? "succeeded"},${event.reason.slice(0, 500)}) RETURNING id`;
  return row.id;
}
