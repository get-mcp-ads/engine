import { can } from "@/lib/permissions";
import type { Workspace } from "@/lib/workspace";
export function canTestMicrosoft(workspace: Pick<Workspace, "orgId" | "role">) {
  return (process.env.ADS_BING_ALLOWED_ORG_IDS ?? "").split(",").map(s => s.trim()).includes(workspace.orgId) && can(workspace.role, "manageConnections");
}
export function requireMicrosoftAccess(workspace: Pick<Workspace, "orgId" | "role">) {
  if (!canTestMicrosoft(workspace)) throw new Error("microsoft_preview_unavailable");
}

export function requireMicrosoftConnectionAccess(workspace: Pick<Workspace, "orgId" | "role">, environment: string, identity: string) {
  if (!["production", "sandbox"].includes(environment) || !["Microsoft", "Google"].includes(identity)) throw new Error("microsoft_invalid_connection");
  if (canTestMicrosoft(workspace)) return;
  if (environment === "production" && identity === "Microsoft" && process.env.ADS_BING_MCP_ENABLED === "true" && can(workspace.role, "connectSources")) return;
  throw new Error("microsoft_connection_unavailable");
}
