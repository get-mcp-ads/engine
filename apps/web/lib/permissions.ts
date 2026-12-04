import type { MembershipRole } from "@get-mcp-ads/db/schema";

export const CAPABILITIES = {
  view: "Read the dashboard, the connected sources and the usage.",
  useGateway: "Use the MCP endpoint from an assistant.",
  connectSources: "Connect platforms and choose ad accounts for the workspaces they can open.",
  manageConnections: "Connect and disconnect advertising platforms for every workspace.",
  manageAccounts: "Choose which ad accounts every workspace may reach.",
  manageMembers: "Invite people, change their role, and remove them.",
  manageAdmins: "Promote someone to administrator.",
  manageBilling: "Change the plan and manage payment.",
  renameOrganisation: "Rename the organisation.",
  manageOrganisation: "Delete the organisation and transfer ownership.",
} as const;

export type Capability = keyof typeof CAPABILITIES;

const GRANTS: Record<MembershipRole, readonly Capability[]> = {
  member: ["view", "useGateway", "connectSources"],
  admin: ["view", "useGateway", "connectSources", "manageConnections", "manageAccounts", "manageMembers", "renameOrganisation"],
  owner: [
    "view",
    "useGateway",
    "connectSources",
    "manageConnections",
    "manageAccounts",
    "manageMembers",
    "manageAdmins",
    "manageBilling",
    "manageOrganisation",
    "renameOrganisation",
  ],
};

export function can(role: MembershipRole, capability: Capability): boolean {
  return GRANTS[role].includes(capability);
}

export function capabilitiesOf(role: MembershipRole): readonly Capability[] {
  return GRANTS[role];
}

export const ROLE_LABEL: Record<MembershipRole, string> = {
  owner: "Owner",
  admin: "Administrator",
  member: "Member",
};

export const ROLE_BLURB: Record<MembershipRole, string> = {
  owner:
    "Everything, including the plan and payment. There is exactly one owner, and ownership is transferred rather than shared.",
  admin:
    "Connects platforms, decides which ad accounts are reachable, and manages people. Cannot change the plan.",
  member:
    "Accesses assigned workspaces with Read only or Read + Write permissions, and connects sources for them. Cannot manage people or billing.",
};

export function assignableRoles(role: MembershipRole): MembershipRole[] {
  if (role === "owner") return ["admin", "member"];
  if (role === "admin") return ["member"];
  return [];
}

export function canActOn(actor: MembershipRole, target: MembershipRole): boolean {
  if (!can(actor, "manageMembers")) return false;
  if (target === "owner") return false;
  if (actor === "admin" && target === "admin") return false;
  return true;
}
