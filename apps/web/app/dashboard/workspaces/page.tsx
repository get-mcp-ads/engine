import { requireWorkspace, listClientWorkspaces } from "@/lib/workspace";
import { workspaceSql as sql } from "@/lib/workspace-db";
import { hasTeam, workspaceLimit } from "@get-mcp-ads/db/workspaces";
import { WorkspaceManager } from "./workspace-manager";
import type {
  ManagedWorkspace,
  WorkspacePerson,
  WorkspaceGrant,
} from "./model";

import { readWorkspaceAccounts } from "./queries";

export const metadata = { title: "Workspaces" };

export default async function WorkspacesPage() {
  const actor = await requireWorkspace();
  const manage = actor.role !== "member";
  const workspaces = manage
    ? await sql<ManagedWorkspace>`SELECT id,name,is_default FROM workspaces WHERE org_id=${actor.orgId} AND archived_at IS NULL ORDER BY is_default DESC,created_at`
    : await listClientWorkspaces(actor.orgId, actor.userId);

  const [accounts, people, grants] = await Promise.all([
    readWorkspaceAccounts(
      sql,
      actor.orgId,
      workspaces.map((w) => w.id),
    ),
    manage
      ? sql<WorkspacePerson>`SELECT m.user_id,u.name,u.email,m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=${actor.orgId} ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,u.name,u.email`
      : Promise.resolve([]),
    manage
      ? sql<WorkspaceGrant>`SELECT workspace_id,user_id,permission FROM workspace_memberships WHERE org_id=${actor.orgId}`
      : Promise.resolve([]),
  ]);

  return (
    <WorkspaceManager
      workspaces={workspaces}
      accounts={accounts}
      people={people}
      grants={grants}
      activeId={actor.workspaceId}
      userId={actor.userId}
      role={actor.role}
      enterprise={actor.plan === "enterprise"}
      team={hasTeam(actor.plan, actor.legacyProSeats)}
      limit={workspaceLimit(actor.plan, actor.extras.accounts)}
    />
  );
}
