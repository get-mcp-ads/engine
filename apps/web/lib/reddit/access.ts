import { can } from "@/lib/permissions";
import { OAuthError } from "@/lib/oauth/flow";
import type { Workspace } from "@/lib/workspace";

export const REDDIT_WORKSPACE_COOKIE = "gma_reddit_workspace";

export function canTestReddit(workspace: Pick<Workspace, "orgId" | "role">): boolean {
  const allowed = (process.env.ADS_REDDIT_ALLOWED_ORG_IDS ?? "")
    .split(",").map((id) => id.trim()).filter(Boolean);
  return allowed.includes(workspace.orgId) && can(workspace.role, "manageConnections");
}

export function requireRedditAccess(workspace: Pick<Workspace, "orgId" | "role">): void {
  if (!canTestReddit(workspace)) {
    throw new OAuthError("reddit_preview_unavailable", "Reddit private preview is not enabled for this workspace.", 403);
  }
}

export function requireRedditConnectionAccess(workspace: Pick<Workspace, "orgId" | "role">): void {
  if (canSelectReddit(workspace) || canTestReddit(workspace)) return;
  throw new OAuthError("reddit_preview_unavailable", "Reddit connection is not available for this workspace role.", 403);
}

export function canSelectReddit(workspace: Pick<Workspace, "orgId" | "role">): boolean {
  return process.env.ADS_REDDIT_MCP_ENABLED === "true" && can(workspace.role, "connectSources");
}
export function requireRedditSelection(workspace: Pick<Workspace, "orgId" | "role">): void {
  if (!canSelectReddit(workspace)) throw new OAuthError("reddit_mcp_unavailable", "Reddit account selection is not available for this workspace role.", 403);
}
