"use server";

import { parseInviteEmails, validateWorkspaceGrants, workspaceGrantsSchema } from "@/lib/team-access";
import { workspaceSql } from "@/lib/workspace-db";
import { assignableRoles } from "@/lib/permissions";

import { ZodError } from "zod";
import { currentUser } from "@/lib/auth";
import type { MembershipRole } from "@get-mcp-ads/db/schema";
import type { Extras, Plan } from "@get-mcp-ads/db/plans";
import { revalidatePath } from "next/cache";
import { TeamError, changeRole, inviteMember, leaveOrg, removeMember, renameOrg, revokeInvitation, reserveBatchInvitations, type InviteResult } from "@/lib/team";
import { can } from "@/lib/permissions";
import { requireWorkspace, setActiveWorkspace } from "@/lib/workspace";

export type SeatPrompt = {
  planLabel: string;
  covered: number;
  wanted: number;
  count: number;
  usdEach: number;
  usdTotal: number;
};

export type ActionState =
  | {
      ok: true;
      message: string;
      invite?: InviteResult;
      invites?: InviteResult[];
      failures?: { email: string; error: string }[];
    }
  | { ok: false; error: string; purchase?: SeatPrompt }
  | null;

function fail(error: unknown): ActionState {
  if (error instanceof ZodError)
    return {
      ok: false,
      error: error.issues[0]?.message ?? "Check your input.",
    };
  if (error instanceof TeamError) return { ok: false, error: error.message };
  console.error("[team]", error);
  return { ok: false, error: "Something went wrong. Try again." };
}

const SELF_HOSTED: { plan: Plan; extras: Extras } = { plan: "enterprise", extras: { accounts: 0, seats: 0 } };

async function inviteOrQuote(
  workspace: Awaited<ReturnType<typeof requireWorkspace>>,
  form: FormData,
  invite: (billing: { plan: Plan; extras: Extras }) => Promise<InviteResult>,
): Promise<ActionState | InviteResult> {
  void form;
  return invite(SELF_HOSTED);
}

function isState(value: ActionState | InviteResult): value is ActionState {
  return value === null || "ok" in value;
}

export async function inviteAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  try {
    const actor = await requireWorkspace();
    if (!can(actor.role, "manageMembers"))
      throw new TeamError("Your role cannot invite people.");
    const emails = parseInviteEmails(String(form.get("email") ?? ""));
    const role = String(form.get("role") ?? "member") as MembershipRole;
    if (!assignableRoles(actor.role).includes(role))
      throw new TeamError("Your role cannot grant this role.");
    const grants =
      role === "member"
        ? workspaceGrantsSchema.parse(
            JSON.parse(String(form.get("grants") ?? "[]")),
          )
        : [];
    if (role === "member" && !grants.length)
      throw new TeamError("Choose at least one workspace.");
    await validateWorkspaceGrants(actor.orgId, actor.plan, grants);
    const existing = await workspaceSql<{
      email: string;
    }>`SELECT lower(u.email) AS email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=${actor.orgId} AND lower(u.email)=ANY(${emails}::text[])`;
    if (existing.length)
      throw new TeamError(
        `Already members: ${existing.map((m) => m.email).join(", ")}. Remove these addresses and try again.`,
      );
    const pending = await workspaceSql<{
      email: string;
      role: string;
    }>`SELECT email,role FROM invitations WHERE org_id=${actor.orgId} AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>now() AND email=ANY(${emails}::text[])`;
    if (actor.role !== "owner" && pending.some((i) => i.role === "admin"))
      throw new TeamError(
        "Only the owner can change administrator invitations.",
      );
    const billing = SELF_HOSTED;
    await reserveBatchInvitations(actor.orgId, emails.length);
    const user = await currentUser();
    const context = {
      orgName: actor.orgName,
      inviterName:
        [user?.firstName, user?.lastName].filter(Boolean).join(" ") ||
        "Your teammate",
    };
    const invites: InviteResult[] = [];
    const failures: { email: string; error: string }[] = [];
    for (const email of emails) {
      try {
        invites.push(
          await inviteMember(
            actor.orgId,
            { userId: actor.userId, role: actor.role },
            email,
            role,
            context,
            billing,
            grants,
            true,
          ),
        );
      } catch (error) {
        failures.push({
          email,
          error:
            error instanceof TeamError
              ? error.message
              : "Invitation could not be created. Try again.",
        });
      }
    }
    revalidatePath("/dashboard", "layout");
    return {
      ok: true,
      message: `${invites.length} invitation${invites.length === 1 ? "" : "s"} created.`,
      invites,
      failures,
    };
  } catch (error) {
    return fail(error);
  }
}

export async function resendInvitationAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  try {
    const workspace = await requireWorkspace();
    const user = await currentUser();
    const result = await inviteOrQuote(workspace, form, (billing) =>
      inviteMember(
        workspace.orgId,
        { userId: workspace.userId, role: workspace.role },
        String(form.get("email") ?? ""),
        String(form.get("role") ?? "member") as MembershipRole,
        {
          orgName: workspace.orgName,
          inviterName:
            [user?.firstName, user?.lastName].filter(Boolean).join(" ") ||
            user?.primaryEmailAddress?.emailAddress ||
            "Someone",
        },
        billing,
      ),
    );
    if (isState(result)) return result;
    const invite = result;

    revalidatePath("/dashboard/team");
    return {
      ok: true,
      message: invite.emailed
        ? `New invitation sent to ${invite.email}. The previous link no longer works.`
        : `New link for ${invite.email}. The previous one no longer works.`,
      invite,
    };
  } catch (error) {
    return fail(error);
  }
}

export async function revokeInvitationAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  try {
    const workspace = await requireWorkspace();
    await revokeInvitation(
      workspace.orgId,
      { role: workspace.role, userId: workspace.userId },
      String(form.get("invitationId") ?? ""),
    );
    revalidatePath("/dashboard/team");
    return { ok: true, message: "Invitation revoked." };
  } catch (error) {
    return fail(error);
  }
}

export async function changeRoleAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  try {
    if (form.get("confirmed") !== "1")
      return { ok: false, error: "Confirm the role change first." };
    const workspace = await requireWorkspace();
    await changeRole(
      workspace.orgId,
      { userId: workspace.userId, role: workspace.role },
      String(form.get("userId") ?? ""),
      String(form.get("role") ?? "member") as MembershipRole,
    );
    revalidatePath("/dashboard/team");
    return { ok: true, message: "Role updated." };
  } catch (error) {
    return fail(error);
  }
}

export async function removeMemberAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  try {
    const workspace = await requireWorkspace();
    await removeMember(
      workspace.orgId,
      { userId: workspace.userId, role: workspace.role },
      String(form.get("userId") ?? ""),
    );
    revalidatePath("/dashboard/team");
    return { ok: true, message: "Removed from the organisation." };
  } catch (error) {
    return fail(error);
  }
}

export async function leaveOrgAction(
  _previous: ActionState,
): Promise<ActionState> {
  try {
    const workspace = await requireWorkspace();
    await leaveOrg(workspace.orgId, {
      userId: workspace.userId,
      role: workspace.role,
    });
    revalidatePath("/dashboard");
    return { ok: true, message: "You left the organisation." };
  } catch (error) {
    return fail(error);
  }
}

export async function renameOrgAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  try {
    const workspace = await requireWorkspace();
    const name = await renameOrg(
      workspace.orgId,
      { role: workspace.role, userId: workspace.userId },
      String(form.get("name") ?? ""),
    );
    revalidatePath("/dashboard", "layout");
    return { ok: true, message: `Renamed to ${name}.` };
  } catch (error) {
    return fail(error);
  }
}

export async function switchWorkspaceAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  try {
    const workspace = await requireWorkspace();
    const orgId = String(form.get("orgId") ?? "");
    const moved = await setActiveWorkspace(workspace.userId, orgId);
    if (!moved)
      return { ok: false, error: "You are not a member of that organisation." };
    revalidatePath("/dashboard");
    return { ok: true, message: "Switched organisation." };
  } catch (error) {
    return fail(error);
  }
}

export async function updateMemberAccessAction(
  _previous: ActionState,
  form: FormData,
): Promise<ActionState> {
  try {
    const actor = await requireWorkspace();
    if (!can(actor.role, "manageMembers"))
      throw new TeamError("Your role cannot manage members.");
    const { workspaceGrantsSchema } = await import("@/lib/team-access");
    const { workspaceSql } = await import("@/lib/workspace-db");
    const { z } = await import("zod");
    const target = z.string().guid().parse(form.get("userId"));
    const role = z.enum(["owner", "admin", "member"]).parse(form.get("role"));
    const expected = z
      .enum(["owner", "admin", "member"])
      .parse(form.get("expectedRole"));
    const grants =
      role === "member"
        ? workspaceGrantsSchema.parse(
            JSON.parse(String(form.get("grants") ?? "[]")),
          )
        : null;
    if (form.get("confirmed") !== "1")
      return { ok: false, error: "Confirm this access change first." };
    await workspaceSql`SELECT team_change_member(${actor.orgId}::uuid,${actor.userId}::uuid,${target}::uuid,${role},${expected},${JSON.stringify(grants)}::jsonb)`;
    revalidatePath("/dashboard", "layout");
    return {
      ok: true,
      message:
        role === "owner"
          ? "Ownership transferred. You are now an administrator."
          : "Member access updated.",
    };
  } catch {
    return {
      ok: false,
      error:
        "Access could not be updated. Refresh and check your permissions and workspace selection, then try again.",
    };
  }
}
