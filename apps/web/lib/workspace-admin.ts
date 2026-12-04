import { z } from "zod";
import { recordAudit } from "@get-mcp-ads/db/audit";
import { workspaceSql as sql } from "@/lib/workspace-db";
import { moveAccounts } from "@/app/dashboard/workspaces/move-accounts";

export type WorkspaceActor = { orgId: string; userId: string; role: string; plan: string };

const account = z.object({ platform: z.string().min(1).max(60), account_id: z.string().min(1).max(300), workspace_id: z.string().guid() }).strict();
export const workspaceChange = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(100) }).strict(),
  z.object({ action: z.literal("rename"), workspaceId: z.string().guid(), name: z.string().trim().min(1).max(100) }).strict(),
  z.object({ action: z.literal("archive"), workspaceId: z.string().guid() }).strict(),
  z.object({ action: z.literal("move_accounts"), workspaceId: z.string().guid(), accounts: z.array(account).min(1).max(100) }).strict(),
  z.object({ action: z.literal("assign"), workspaceId: z.string().guid(), platform: z.string().min(1).max(60), accountId: z.string().min(1).max(300) }).strict(),
  z.object({ action: z.literal("grant"), workspaceId: z.string().guid(), userId: z.string().guid(), permission: z.enum(["none", "read", "write"]) }).strict(),
]);
export type WorkspaceChange = z.infer<typeof workspaceChange>;

export class WorkspaceAdminError extends Error {}

export async function applyWorkspaceChange(actor: WorkspaceActor, change: WorkspaceChange): Promise<{ id: string }> {
  if (!["owner", "admin"].includes(actor.role)) throw new WorkspaceAdminError("An owner or administrator must manage workspaces.");
  if (change.action === "create") {
    if (actor.plan !== "enterprise") throw new WorkspaceAdminError("Available on Enterprise.");
    const [created] = await sql<{ id: string }>`SELECT create_client_workspace(${actor.orgId}::uuid,${actor.userId}::uuid,${change.name}) AS id`;
    return { id: created.id };
  }
  const id = change.workspaceId;
  const [before] = await sql<{ id: string; name: string; is_default: boolean }>`SELECT id,name,is_default FROM workspaces WHERE org_id=${actor.orgId} AND id=${id} AND archived_at IS NULL`;
  if (!before) throw new WorkspaceAdminError("This workspace is unavailable.");
  let after: unknown = null;
  if (change.action === "rename") {
    await sql`UPDATE workspaces SET name=${change.name} WHERE org_id=${actor.orgId} AND id=${id}`;
    after = { name: change.name };
  } else if (change.action === "archive") {
    if (before.is_default) throw new WorkspaceAdminError("The default workspace cannot be archived.");
    const result = await sql`WITH archived AS (UPDATE workspaces SET archived_at=now() WHERE org_id=${actor.orgId} AND id=${id}
      AND NOT EXISTS(SELECT 1 FROM workspace_accounts WHERE workspace_id=${id}) RETURNING id), paused_syncs AS (
      UPDATE data_syncs SET paused_at=now() WHERE workspace_id IN (SELECT id FROM archived)), paused_sheets AS (
      UPDATE data_sheet_exports SET state='paused',next_run_at=NULL WHERE workspace_id IN (SELECT id FROM archived) AND state='active'), stopped_jobs AS (
      UPDATE data_jobs SET state='blocked',lease_token=NULL,lease_until=NULL,error_code='WORKSPACE_ARCHIVED' WHERE workspace_id IN (SELECT id FROM archived) AND state IN ('queued','running'))
      SELECT id FROM archived`;
    if (!result.length) throw new WorkspaceAdminError("Move this workspace's ad accounts before archiving it. Its jobs and credentials will stop working.");
  } else if (change.action === "move_accounts") {
    if (actor.plan !== "enterprise" && !before.is_default) throw new WorkspaceAdminError("Available on Enterprise.");
    if (new Set(change.accounts.map((a) => JSON.stringify([a.platform, a.account_id]))).size !== change.accounts.length) throw new WorkspaceAdminError("Select each account only once.");
    const moved = await moveAccounts(sql, { orgId: actor.orgId, userId: actor.userId, targetId: id, accounts: change.accounts });
    if (moved !== change.accounts.length) throw new WorkspaceAdminError("These accounts have changed. Refresh and try again. No accounts were moved.");
  } else if (change.action === "assign") {
    if (actor.plan !== "enterprise" && id !== actor.orgId) throw new WorkspaceAdminError("Available on Enterprise.");
    const placed = await sql<{ workspace_id: string }>`SELECT workspace_id::text AS workspace_id FROM workspace_accounts WHERE org_id=${actor.orgId} AND platform=${change.platform} AND account_id=${change.accountId} ORDER BY workspace_id`;
    if (!placed.length) throw new WorkspaceAdminError("Select the account in Sources first.");
    await sql`INSERT INTO workspace_accounts(org_id,workspace_id,platform,account_id) VALUES(${actor.orgId},${id},${change.platform},${change.accountId}) ON CONFLICT DO NOTHING`;
    await sql`DELETE FROM workspace_accounts WHERE org_id=${actor.orgId} AND platform=${change.platform} AND account_id=${change.accountId} AND workspace_id<>${id}`;
    await recordAudit(sql, { orgId: actor.orgId, workspaceId: id, userId: actor.userId, action: "account.assigned", platform: change.platform, accountId: change.accountId, before: placed.length === 1 ? placed[0] : { workspace_ids: placed.map((p) => p.workspace_id) }, after: { workspace_id: id } });
  } else if (change.action === "grant") {
    const [member] = await sql`SELECT role FROM memberships WHERE org_id=${actor.orgId} AND user_id=${change.userId}`;
    if (member?.role !== "member") throw new WorkspaceAdminError("Only Members need workspace grants. Owners and Admins already have access.");
    const [previous] = await sql`SELECT permission FROM workspace_memberships WHERE workspace_id=${id} AND user_id=${change.userId}`;
    if (change.permission === "none") await sql`DELETE FROM workspace_memberships WHERE org_id=${actor.orgId} AND workspace_id=${id} AND user_id=${change.userId}`;
    else await sql`INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) VALUES(${actor.orgId},${id},${change.userId},${change.permission}) ON CONFLICT(workspace_id,user_id) DO UPDATE SET permission=EXCLUDED.permission`;
    await recordAudit(sql, { orgId: actor.orgId, workspaceId: id, userId: actor.userId, action: "member.workspace_access", resourceId: change.userId, before: previous ?? null, after: { permission: change.permission } });
  }
  if (change.action === "rename" || change.action === "archive")
    await recordAudit(sql, { orgId: actor.orgId, workspaceId: id, userId: actor.userId, action: `workspace.${change.action}`, resourceId: id, before, after });
  return { id };
}
