import { type Plan } from "./plans";

export type WorkspacePermission = "read" | "write";
export type WorkspaceRole = "owner" | "admin" | "member";
export type WorkspaceSql = <T = Record<string, unknown>>(
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<T[]>;
export type WorkspaceAccess = {
  id: string;
  org_id: string;
  name: string;
  is_default: boolean;
  role: WorkspaceRole;
  permission: WorkspacePermission;
  user_id: string;
};
export class WorkspaceError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function workspaceLimit(_plan: Plan, _extraAccounts = 0): number | null {
  return null;
}
export function hasTeam(_plan: string, _legacyProSeats = 0): boolean {
  return true;
}
export function auditRetentionDays(_plan: string): number {
  return 365;
}
export function requireWrite(access: {
  permission?: WorkspacePermission;
}): void {
  if (access.permission !== "write")
    throw new WorkspaceError(
      "READ_ONLY",
      "This workspace is read only. Ask an administrator for Read + Write access.",
    );
}
export async function workspaceAccess(
  sql: WorkspaceSql,
  orgId: string,
  userId: string,
  workspaceId = orgId,
): Promise<WorkspaceAccess> {
  const [access] = await sql<WorkspaceAccess>`
    SELECT w.id,w.org_id,w.name,w.is_default,m.role,m.user_id,
      CASE WHEN m.role IN ('owner','admin') THEN 'write' ELSE wm.permission END AS permission
    FROM workspaces w
    JOIN memberships m ON m.org_id=w.org_id AND m.user_id=${userId}::uuid
    LEFT JOIN workspace_memberships wm ON wm.workspace_id=w.id AND wm.user_id=m.user_id
    WHERE w.org_id=${orgId}::uuid AND w.id=${workspaceId}::uuid AND w.archived_at IS NULL
      AND (m.role IN ('owner','admin') OR wm.permission IS NOT NULL)`;
  if (!access)
    throw new WorkspaceError(
      "WORKSPACE_FORBIDDEN",
      "This workspace is unavailable or your access has been removed.",
    );
  return access;
}
export async function workspaceRecipients(sql: WorkspaceSql, orgId: string, workspaceId = orgId): Promise<{ user_id: string; email: string }[]> {
  return sql<{ user_id: string; email: string }>`
    SELECT m.user_id,lower(u.email) AS email
    FROM workspaces w
    JOIN memberships m ON m.org_id=w.org_id
    JOIN users u ON u.id=m.user_id
    LEFT JOIN workspace_memberships wm ON wm.workspace_id=w.id AND wm.user_id=m.user_id
    WHERE w.org_id=${orgId}::uuid AND w.id=${workspaceId}::uuid AND w.archived_at IS NULL AND u.email IS NOT NULL AND u.email<>''
      AND (m.role IN ('owner','admin') OR wm.permission IS NOT NULL)
    ORDER BY lower(u.email)`;
}
export async function workspaceAccounts(
  sql: WorkspaceSql,
  orgId: string,
  workspaceId: string,
): Promise<{ platform: string; account_id: string }[]> {
  return sql<{
    platform: string;
    account_id: string;
  }>`SELECT a.platform,a.account_id FROM workspace_accounts a JOIN workspaces w ON w.id=a.workspace_id AND w.org_id=a.org_id
    WHERE a.org_id=${orgId}::uuid AND a.workspace_id=${workspaceId}::uuid AND w.archived_at IS NULL`;
}

export async function grantedWorkspaceAccess(sql: WorkspaceSql, orgId: string, userId: string, ids: string[] | "all"): Promise<WorkspaceAccess[]> {
  if (ids === "all") return everyWorkspaceAccess(sql, orgId, userId);
  if (!ids.length) return [];
  return sql<WorkspaceAccess>`
    SELECT w.id,w.org_id,w.name,w.is_default,m.role,m.user_id,
      CASE WHEN m.role IN ('owner','admin') THEN 'write' ELSE wm.permission END AS permission
    FROM workspaces w
    JOIN memberships m ON m.org_id=w.org_id AND m.user_id=${userId}::uuid
    LEFT JOIN workspace_memberships wm ON wm.workspace_id=w.id AND wm.user_id=m.user_id
    WHERE w.org_id=${orgId}::uuid AND w.id=ANY(${ids}::uuid[]) AND w.archived_at IS NULL
      AND (m.role IN ('owner','admin') OR wm.permission IS NOT NULL)
    ORDER BY w.name,w.id`;
}

async function everyWorkspaceAccess(sql: WorkspaceSql, orgId: string, userId: string): Promise<WorkspaceAccess[]> {
  return sql<WorkspaceAccess>`
    SELECT w.id,w.org_id,w.name,w.is_default,m.role,m.user_id,
      CASE WHEN m.role IN ('owner','admin') THEN 'write' ELSE wm.permission END AS permission
    FROM workspaces w
    JOIN memberships m ON m.org_id=w.org_id AND m.user_id=${userId}::uuid
    LEFT JOIN workspace_memberships wm ON wm.workspace_id=w.id AND wm.user_id=m.user_id
    WHERE w.org_id=${orgId}::uuid AND w.archived_at IS NULL
      AND (m.role IN ('owner','admin') OR wm.permission IS NOT NULL)
    ORDER BY w.name,w.id`;
}

export async function tokenWorkspaceAccess(
  sql: WorkspaceSql,
  row: { org_id: string; user_id: string; workspace_id: string; workspace_ids?: string[] | null; all_workspaces?: boolean | string | null },
): Promise<WorkspaceAccess[]> {
  if (row.all_workspaces === true || row.all_workspaces === "true") return grantedWorkspaceAccess(sql, row.org_id, row.user_id, "all");
  if (row.workspace_ids) return grantedWorkspaceAccess(sql, row.org_id, row.user_id, row.workspace_ids);
  return [await workspaceAccess(sql, row.org_id, row.user_id, row.workspace_id)];
}
