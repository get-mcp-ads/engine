import { can } from "@/lib/permissions";
import type { Workspace } from "@/lib/workspace";

const NO_WORKSPACE = "00000000-0000-0000-0000-000000000000";

export type SourceScope = { all: true } | { all: false; userId: string; workspaceId: string };

export class SourceScopeError extends Error {}

export function sourceScope(workspace: Pick<Workspace, "role" | "userId" | "workspaceId">): SourceScope | null {
  if (can(workspace.role, "manageConnections") && can(workspace.role, "manageAccounts")) return { all: true };
  if (!can(workspace.role, "connectSources") || !workspace.workspaceId || workspace.workspaceId === NO_WORKSPACE) return null;
  return { all: false, userId: workspace.userId, workspaceId: workspace.workspaceId };
}

export function canConnectSources(workspace: Pick<Workspace, "role" | "userId" | "workspaceId">): boolean {
  return sourceScope(workspace) !== null;
}

export function sourceOwner(workspace: Pick<Workspace, "role" | "userId" | "workspaceId">): string | undefined {
  const scope = sourceScope(workspace);
  if (!scope) throw new SourceScopeError("Your role cannot connect a source.");
  return scope.all ? undefined : scope.userId;
}
