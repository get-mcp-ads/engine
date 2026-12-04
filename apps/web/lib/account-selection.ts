import { recordAudit } from "@get-mcp-ads/db/audit";
import { workspaceSql } from "@/lib/workspace-db";
import { requireRedditSelection } from "@/lib/reddit/access";
import { verifyAllRedditConnections } from "@/lib/reddit/connection";
import { verifyMicrosoftSelectedConnection } from "@/lib/microsoft/connection";
import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { sourceScope, type SourceScope } from "@/lib/source-owner";
import { listConnections, type requireWorkspace } from "@/lib/workspace";

export type SelectionState =
  | null
  | { ok: true }
  | { ok: false; error: string };

type Workspace = Awaited<ReturnType<typeof requireWorkspace>>;
export type SelectionChannel = "dashboard" | "plugin";

export class SelectionError extends Error {}

const NAMED_REFUSALS = 5;

export function refusedAccounts(available: { id: string; label?: string; manager?: boolean }[], chosen: string[]): string | null {
  const byId = new Map(available.map((a) => [a.id, a]));
  const managers: string[] = [];
  const missing: string[] = [];
  for (const id of chosen) {
    const account = byId.get(id);
    if (!account) missing.push(id);
    else if (account.manager) managers.push(account.label && account.label !== id ? `${account.label} (${id})` : id);
  }
  if (!managers.length && !missing.length) return null;
  const list = (ids: string[]) => ids.length > NAMED_REFUSALS ? `${ids.slice(0, NAMED_REFUSALS).join(", ")} and ${ids.length - NAMED_REFUSALS} more` : ids.join(", ");
  const parts: string[] = [];
  if (managers.length) parts.push(`${list(managers)} ${managers.length === 1 ? "is a manager account" : "are manager accounts"}: ${managers.length === 1 ? "it holds" : "they hold"} other accounts and cannot be exposed itself. Tick the accounts under ${managers.length === 1 ? "it" : "them"} instead.`);
  if (missing.length) parts.push(`${list(missing)} ${missing.length === 1 ? "is" : "are"} no longer reachable with this login. Refresh Sources, or check the account is fully set up on the platform.`);
  return `${parts.join(" ")} Untick ${managers.length + missing.length === 1 ? "it" : "them"} and save again. Nothing was changed.`;
}

type ConnectionRow = { created_by: string | null; account_ids: string[] | null; available: { id?: unknown; manager?: unknown }[] | null };

async function memberSelection(orgId: string, platform: string, scope: Extract<SourceScope, { all: false }>, wanted: string[]): Promise<string[]> {
  const rows = await workspaceSql<ConnectionRow>`SELECT created_by::text AS created_by,account_ids,coalesce(metadata->'available','[]'::jsonb) AS available FROM ad_connections WHERE org_id=${orgId}::uuid AND platform::text=${platform} AND status='active'`;
  const placed = await workspaceSql<{ account_id: string; workspace_id: string }>`SELECT account_id,workspace_id::text AS workspace_id FROM workspace_accounts WHERE org_id=${orgId}::uuid AND platform::text=${platform}`;
  const where = new Map(placed.map((row) => [row.account_id, row.workspace_id]));
  const selected = new Set(rows.flatMap((row) => row.account_ids ?? []));
  const own = new Set(rows.filter((row) => row.created_by === scope.userId)
    .flatMap((row) => (row.available ?? []).filter((a) => a?.id && String(a.manager) !== "true").map((a) => String(a.id))));
  const mine = new Set([...selected].filter((id) => where.get(id) === scope.workspaceId));
  for (const id of wanted) {
    if (mine.has(id)) continue;
    if (!own.has(id)) throw new SelectionError("Choose only accounts from a login you connected. Nothing was changed.");
    if (selected.has(id)) throw new SelectionError("One of these accounts is already used by another workspace. Ask an owner or admin to move it. Nothing was changed.");
  }
  return [...new Set([...[...selected].filter((id) => where.get(id) !== scope.workspaceId), ...wanted])];
}

async function memberWorkspaceSelection(orgId: string, platform: string, scope: Extract<SourceScope, { all: false }>, workspaceId: string, wanted: string[]): Promise<void> {
  const rows = await workspaceSql<ConnectionRow>`SELECT created_by::text AS created_by,account_ids,coalesce(metadata->'available','[]'::jsonb) AS available FROM ad_connections WHERE org_id=${orgId}::uuid AND platform::text=${platform} AND status='active'`;
  const here = new Set((await workspaceSql<{ account_id: string }>`SELECT account_id FROM workspace_accounts WHERE org_id=${orgId}::uuid AND workspace_id=${workspaceId}::uuid AND platform=${platform}`).map((r) => r.account_id));
  const own = new Set(rows.filter((row) => row.created_by === scope.userId)
    .flatMap((row) => (row.available ?? []).filter((a) => a?.id && String(a.manager) !== "true").map((a) => String(a.id))));
  for (const id of wanted) if (!here.has(id) && !own.has(id)) throw new SelectionError("Choose only accounts from a login you connected. Nothing was changed.");
}

export function organisationSelection(ticked: string[], placements: { workspace_id: string; account_id: string }[], workspaceId: string, wanted: string[]): string[] {
  const keep = new Set(wanted);
  const elsewhere = new Set(placements.filter((p) => p.workspace_id !== workspaceId).map((p) => p.account_id));
  const hereOnly = new Set(placements.filter((p) => p.workspace_id === workspaceId && !elsewhere.has(p.account_id)).map((p) => p.account_id));
  return [...new Set([...ticked.filter((id) => keep.has(id) || !hereOnly.has(id)), ...wanted])];
}

export async function applySelection(
  workspace: Workspace,
  platform: string,
  requested: string[],
  options: { confirmed: boolean; channel: SelectionChannel; quoteToken?: string; workspaceId?: string; perWorkspace?: boolean },
): Promise<SelectionState> {
  const access = sourceScope(workspace);
  if (!access) throw new SelectionError("Your role cannot change which accounts are reachable in this workspace.");
  let chosen = [...new Set(requested.map(String).filter(Boolean))];
  let targetWorkspace = options.workspaceId;
  const perWorkspace = options.perWorkspace === true && options.channel === "dashboard";
  let workspaceWanted: string[] | null = null;
  if (perWorkspace) {
    targetWorkspace = options.workspaceId ?? workspace.workspaceId;
    if (!access.all && targetWorkspace !== access.workspaceId) throw new SelectionError("You can choose accounts only for a workspace you can open. Nothing was changed.");
    if (!access.all) await memberWorkspaceSelection(workspace.orgId, platform, access, targetWorkspace, chosen);
  } else if (!access.all) {
    if (targetWorkspace && targetWorkspace !== access.workspaceId) throw new SelectionError("You can choose accounts only for a workspace you can open. Nothing was changed.");
    chosen = await memberSelection(workspace.orgId, platform, access, chosen);
    targetWorkspace = access.workspaceId;
  }
  const connection = (await listConnections(workspace.orgId)).find(c => c.platform === platform && c.status === "active");
  if (!connection) throw new SelectionError("Choose only currently available advertising accounts. Refresh Sources if access changed.");
  const refused = refusedAccounts(connection.available, chosen);
  if (refused) throw new SelectionError(refused);
  if (perWorkspace && targetWorkspace) {
    const placements = await workspaceSql<{ workspace_id: string; account_id: string }>`SELECT workspace_id::text AS workspace_id,account_id FROM workspace_accounts WHERE org_id=${workspace.orgId}::uuid AND platform=${platform}`;
    workspaceWanted = chosen;
    chosen = organisationSelection(connection.accountIds, placements, targetWorkspace, chosen);
  }
  const previousSelection = workspaceWanted && targetWorkspace
    ? (await workspaceSql<{ account_id: string }>`SELECT account_id FROM workspace_accounts WHERE org_id=${workspace.orgId}::uuid AND workspace_id=${targetWorkspace}::uuid AND platform=${platform}`).map((r) => r.account_id)
    : connection.accountIds;
  const reachableBefore = new Set((await listConnections(workspace.orgId)).filter((c) => c.platform === platform && c.status === "active").flatMap((c) => c.accountIds));
  let target: { id: string; is_default: boolean } | null = null;
  if (targetWorkspace) {
    const [row] = await workspaceSql<{ id: string; is_default: boolean }>`SELECT id,is_default FROM workspaces WHERE org_id=${workspace.orgId} AND id=${targetWorkspace} AND archived_at IS NULL`;
    if (!row) throw new SelectionError("This workspace is unavailable. Nothing was changed.");
    target = row;
  }
  if (platform === "reddit_ads") {
    try { requireRedditSelection(workspace); }
    catch { throw new SelectionError("Reddit account selection is not available for this workspace role."); }
    const available = await verifyAllRedditConnections(workspace);
    if (chosen.some(id => !available.some(a => a.id === id))) throw new SelectionError("Select only a verified Reddit ad account.");
  }
  if (platform === "bing_ads") {
    const available = await verifyMicrosoftSelectedConnection(workspace);
    if (chosen.some(id => !available.some(a => a.id === id))) throw new SelectionError("Select only a verified Microsoft account.");
  }

  await db().execute(sql`SELECT ad_select_accounts(${workspace.orgId}::uuid,${platform}::platform,${JSON.stringify(chosen)}::jsonb,${null}::integer)`);

  await recordAudit(workspaceSql,{orgId:workspace.orgId,...(workspaceWanted && targetWorkspace ? { workspaceId: targetWorkspace } : {}),userId:workspace.userId,action:"accounts.selected",platform,before:{accounts:previousSelection},after:{accounts:workspaceWanted ?? chosen}});
  const added = chosen.filter((id) => !reachableBefore.has(id));
  if (workspaceWanted && target) {
    const ticked = new Set((await listConnections(workspace.orgId)).filter((c) => c.platform === platform && c.status === "active").flatMap((c) => c.accountIds));
    const holds = workspaceWanted.filter((id) => ticked.has(id));
    await workspaceSql`DELETE FROM workspace_accounts WHERE org_id=${workspace.orgId}::uuid AND workspace_id=${target.id}::uuid AND platform=${platform} AND NOT (account_id = ANY(${holds}::text[]))`;
    await workspaceSql`INSERT INTO workspace_accounts(org_id,workspace_id,platform,account_id) SELECT ${workspace.orgId}::uuid,${target.id}::uuid,${platform},id FROM unnest(${holds}::text[]) AS s(id) ON CONFLICT DO NOTHING`;
    const fresh = added.filter((id) => ticked.has(id));
    if (!target.is_default && fresh.length) await workspaceSql`DELETE FROM workspace_accounts WHERE org_id=${workspace.orgId}::uuid AND workspace_id=${workspace.orgId}::uuid AND platform=${platform} AND account_id = ANY(${fresh}::text[])`;
  } else if (target && !target.is_default && added.length) {
    const moved = await workspaceSql<{ account_id: string }>`UPDATE workspace_accounts SET workspace_id=${target.id} WHERE org_id=${workspace.orgId} AND platform=${platform} AND account_id = ANY(${added}::text[]) RETURNING account_id`;
    for (const row of moved) await recordAudit(workspaceSql, { orgId: workspace.orgId, workspaceId: target.id, userId: workspace.userId, action: "account.assigned", platform, accountId: row.account_id, before: { workspace_id: workspace.orgId }, after: { workspace_id: target.id } });
  }

  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

