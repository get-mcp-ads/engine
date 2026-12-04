import type { MembershipRole } from "@get-mcp-ads/db/schema";

export type ManagedWorkspace = {
  id: string;
  name: string;
  is_default: boolean;
  permission?: "read" | "write";
};
export type WorkspaceAccount = {
  platform: string;
  account_id: string;
  workspace_id: string;
  name: string | null;
  currency: string | null;
};
export type WorkspacePerson = {
  user_id: string;
  name: string | null;
  email: string | null;
  role: MembershipRole;
};
export type WorkspaceGrant = {
  workspace_id: string;
  user_id: string;
  permission: "read" | "write";
};
export type WorkspaceManagerProps = {
  workspaces: ManagedWorkspace[];
  accounts: WorkspaceAccount[];
  people: WorkspacePerson[];
  grants: WorkspaceGrant[];
  activeId: string;
  userId: string;
  role: MembershipRole;
  enterprise: boolean;
  team: boolean;
  limit: number | null;
};
export const accountKey = (
  a: Pick<WorkspaceAccount, "platform" | "account_id">,
) => JSON.stringify([a.platform, a.account_id]);
export const accountName = (a: WorkspaceAccount) =>
  a.name?.trim() || "Account name unavailable";
export const personName = (p: WorkspacePerson) =>
  p.name?.trim() || p.email || "Team member";
