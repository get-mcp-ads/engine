import { hasTeam } from "@get-mcp-ads/db/workspaces";
import type { MembershipRole } from "@get-mcp-ads/db/schema";
import { readPluginToken } from "@/lib/chatgpt-plugin";
import { assignableRoles, can } from "@/lib/permissions";
import { TeamError, inviteMember } from "@/lib/team";
import { validateWorkspaceGrants } from "@/lib/team-access";
import { workspaceFor } from "@/lib/workspace";
import { workspaceSql } from "@/lib/workspace-db";

export const runtime = "nodejs";
export const maxDuration = 30;

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function neutral(message: string): string {
  if (/upgrade|enterprise|user limit|more than \d+ users?/i.test(message)) return "This organisation has no free seat left in its current Get MCP Ads plan.";
  return message;
}

export async function POST(request: Request) {
  let token: unknown;
  try { token = (await request.json() as { token?: unknown }).token; } catch { return reply({ ok: false, error: "Invalid request." }, 400); }
  const claim = readPluginToken(typeof token === "string" ? token : null, "invite-member");
  const invite = claim?.invite;
  if (!claim || !invite || typeof invite.email !== "string" || !["member", "admin"].includes(invite.role)) return reply({ ok: false, error: "This request expired. Try again from ChatGPT." }, 401);
  const workspace = await workspaceFor(claim.userId, null, claim.orgId, undefined, "", true);
  if (!workspace) return reply({ ok: false, error: "You no longer have access to this organisation." }, 403);
  if (!hasTeam(workspace.plan, workspace.legacyProSeats)) return reply({ ok: false, error: "Inviting people is not included in this organisation's current Get MCP Ads plan." }, 409);
  if (!can(workspace.role, "manageMembers")) return reply({ ok: false, error: "Only owners and admins can invite people." }, 403);
  const role = invite.role as MembershipRole;
  if (!assignableRoles(workspace.role).includes(role)) return reply({ ok: false, error: `Your role cannot grant the ${role} role.` }, 403);
  try {
    const grants = role === "member"
      ? (invite.workspaceIds?.length ? invite.workspaceIds : [workspace.orgId]).map((workspaceId) => ({ workspaceId, permission: invite.permission === "write" ? "write" as const : "read" as const }))
      : [];
    await validateWorkspaceGrants(workspace.orgId, workspace.plan, grants);
    const [inviter] = await workspaceSql<{ name: string | null }>`SELECT name FROM users WHERE id=${claim.userId}`;
    const result = await inviteMember(workspace.orgId, { userId: workspace.userId, role: workspace.role }, invite.email, role,
      { orgName: workspace.orgName, inviterName: inviter?.name || "Your teammate" }, undefined, grants);
    return reply({ ok: true, email: result.email, role: result.role, emailed: result.emailed, expiresAt: result.expiresAt, ...(result.emailed ? {} : { inviteUrl: result.url }) });
  } catch (error) {
    if (error instanceof TeamError) return reply({ ok: false, error: neutral(error.message) }, 409);
    console.error("[plugin-team]", error);
    return reply({ ok: false, error: "The invitation could not be created. Nothing was sent." }, 500);
  }
}
