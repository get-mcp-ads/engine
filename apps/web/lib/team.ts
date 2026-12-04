import { validateWorkspaceGrants, type WorkspaceGrant } from "./team-access";
import { recordAudit } from "@get-mcp-ads/db/audit";
import { erasePluginData } from "@get-mcp-ads/db/plugin-data";
import { workspaceSql } from "./workspace-db";
import { hasTeam } from "@get-mcp-ads/db/workspaces";
import { createHash, randomBytes } from "node:crypto";
import { invitations, memberships, orgs, users, type MembershipRole } from "@get-mcp-ads/db/schema";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { NO_EXTRAS, effectiveLimits, type Extras, type Plan } from "@get-mcp-ads/db/plans";
import { db } from "./db";
import { firstRow, rowsOf } from "./rows";
import { assignableRoles, can, canActOn } from "./permissions";

import { APP_URL } from "./urls";

export type Member = {
  userId: string;
  email: string | null;
  name: string | null;
  role: MembershipRole;
  joinedAt: Date;
  isYou: boolean;
};

export type InvitationStatus = "pending" | "expired" | "accepted" | "revoked";

export type InvitationRow = {
  id: string;
  email: string;
  role: MembershipRole;
  invitedBy: string | null;
  status: InvitationStatus;
  expiresAt: Date;
  createdAt: Date;
  settledAt: Date | null;
  canResend: boolean;
  canRevoke: boolean;
  expired: boolean;
};

const INVITE_TTL_DAYS = 14;

const INVITES_PER_HOUR = 100;

async function reserveInvite(orgId: string, count = 1): Promise<boolean> {
  const windowStart = Math.floor(Date.now() / 3_600_000) * 3_600;
  const rows = await db().execute(sql`
    INSERT INTO rate_windows (scope, window_start, units)
    VALUES (${`invite:${orgId}:hour`}, ${windowStart}, ${count})
    ON CONFLICT (scope, window_start)
    DO UPDATE SET units = rate_windows.units + ${count}
    WHERE rate_windows.units + ${count} <= ${INVITES_PER_HOUR}
    RETURNING units
  `);
  return rowsOf(rows as never).length > 0;
}

export async function reserveBatchInvitations(
  orgId: string,
  count: number,
): Promise<void> {
  if (!Number.isInteger(count) || count < 1 || count > 50)
    throw new TeamError("Invite up to 50 people at a time.");
  if (!(await reserveInvite(orgId, count)))
    throw new TeamError(
      "This batch exceeds the limit of 100 invitations per hour. Try a smaller batch or wait for the next hour.",
    );
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export class TeamError extends Error {}

function assertCan(
  role: MembershipRole,
  capability: Parameters<typeof can>[1],
  message: string,
): void {
  if (!can(role, capability)) throw new TeamError(message);
}

export async function listMembers(
  orgId: string,
  viewerUserId: string,
): Promise<Member[]> {
  const rows = await db()
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      role: memberships.role,
      joinedAt: memberships.createdAt,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.orgId, orgId));

  const rank: Record<MembershipRole, number> = {
    owner: 0,
    admin: 1,
    member: 2,
  };
  return rows
    .map((r) => ({ ...r, isYou: r.userId === viewerUserId }))
    .sort(
      (a, b) =>
        rank[a.role] - rank[b.role] ||
        a.joinedAt.getTime() - b.joinedAt.getTime(),
    );
}

export async function listInvitations(orgId: string): Promise<InvitationRow[]> {
  const rows = await db()
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      expiresAt: invitations.expiresAt,
      createdAt: invitations.createdAt,
      acceptedAt: invitations.acceptedAt,
      revokedAt: invitations.revokedAt,
      invitedBy: users.email,
    })
    .from(invitations)
    .leftJoin(users, eq(users.id, invitations.invitedByUserId))
    .where(eq(invitations.orgId, orgId));

  const now = Date.now();
  const rank: Record<InvitationStatus, number> = {
    pending: 0,
    expired: 1,
    accepted: 2,
    revoked: 3,
  };

  return rows
    .map((r) => {
      const status: InvitationStatus = r.acceptedAt
        ? "accepted"
        : r.revokedAt
          ? "revoked"
          : r.expiresAt.getTime() < now
            ? "expired"
            : "pending";
      return {
        id: r.id,
        email: r.email,
        role: r.role,
        invitedBy: r.invitedBy,
        status,
        expiresAt: r.expiresAt,
        createdAt: r.createdAt,
        settledAt: r.acceptedAt ?? r.revokedAt ?? null,
        canResend: status !== "accepted",
        canRevoke: status === "pending" || status === "expired",
        expired: status === "expired",
      };
    })
    .sort(
      (a, b) =>
        rank[a.status] - rank[b.status] ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    );
}

export type InviteResult = {
  email: string;
  role: MembershipRole;
  url: string;
  expiresAt: Date;
  emailed: boolean;
  emailProblem?: string;
};

async function seatsTaken(
  orgId: string,
  exceptEmail?: string,
): Promise<number> {
  const skip = exceptEmail ? sql`AND lower(email) <> ${exceptEmail}` : sql``;
  const rows = await db().execute<{ n: number }>(sql`
    SELECT (
      (SELECT count(*) FROM memberships WHERE org_id = ${orgId})
      + (SELECT count(*) FROM invitations
         WHERE org_id = ${orgId} AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
           ${skip})
    )::int AS n
  `);
  return Number(firstRow(rows as never as { n: number }[])?.n ?? 0);
}

async function seatCeiling(orgId: string): Promise<number | null> {
  const [row] = await db()
    .select({
      plan: orgs.plan,
      pendingPlan: orgs.pendingPlan,
      extraSeats: orgs.extraSeats,
      enterpriseSeatLimit: orgs.enterpriseSeatLimit,
      legacy: orgs.legacyProSeats,
    })
    .from(orgs)
    .where(eq(orgs.id, orgId))
    .limit(1);
  if (!row) return null;
  if (!hasTeam(row.plan, row.legacy)) return 1;
  const current = effectiveLimits(row.plan as Plan, {
    accounts: 0,
    seats: row.extraSeats,
  }, row.enterpriseSeatLimit).seats;
  if (!row.pendingPlan) return current;
  const scheduled = effectiveLimits(row.pendingPlan as Plan, NO_EXTRAS, row.enterpriseSeatLimit).seats;
  return current === null ? scheduled : scheduled === null ? current : Math.min(current, scheduled);
}

export function seatsInUse(orgId: string): Promise<number> {
  return seatsTaken(orgId);
}

export class SeatsExhausted extends TeamError {
  constructor(
    message: string,
    readonly quote: {
      count: number;
      usdEach: number;
      usdTotal: number;
      covered: number;
      wanted: number;
      planLabel: string;
    },
  ) {
    super(message);
  }
}

export async function inviteMember(...args: Parameters<typeof inviteMemberUnlocked>): Promise<InviteResult> {
  assertCan(args[1].role, "manageMembers", "Your role cannot invite people.");
  return inviteMemberUnlocked(...args);
}

async function inviteMemberUnlocked(
  orgId: string,
  actor: { userId: string; role: MembershipRole },
  rawEmail: string,
  role: MembershipRole,
  context: { orgName: string; inviterName: string },
  billing: { plan: Plan; extras: Extras } = {
    plan: "enterprise",
    extras: NO_EXTRAS,
  },
  selectedGrants?: WorkspaceGrant[],
  rateReserved = false,
): Promise<InviteResult> {
  const { plan } = billing;
  assertCan(actor.role, "manageMembers", "Your role cannot invite people.");

  const email = normaliseEmail(rawEmail);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw new TeamError(`${rawEmail} does not look like an email address.`);
  }

  if (!assignableRoles(actor.role).includes(role))
    throw new TeamError(`Your role cannot grant the ${role} role.`);
  const [existingInvite] = await workspaceSql<{
    role: string;
    workspace_grants: WorkspaceGrant[] | null;
  }>`SELECT role,workspace_grants FROM invitations WHERE org_id=${orgId} AND email=${email} AND accepted_at IS NULL AND revoked_at IS NULL`;
  if (existingInvite?.role === "admin" && actor.role !== "owner")
    throw new TeamError("Only the owner can manage administrator invitations.");
  const workspaceGrants =
    role === "member"
      ? (selectedGrants ??
        existingInvite?.workspace_grants ?? [
          { workspaceId: orgId, permission: "read" as const },
        ])
      : [];
  await validateWorkspaceGrants(orgId, plan, workspaceGrants);
  if (role === "member" && !workspaceGrants.length)
    throw new TeamError("Select at least one workspace for invited members.");

  const seats = await seatCeiling(orgId);
  if (seats !== null) {
    const taken = await seatsTaken(orgId, email);
    if (taken >= seats) {
      throw new TeamError(seats === 1
        ? "The current or scheduled plan covers 1 user. Review the scheduled plan change before inviting another person."
        : `The current or scheduled plan covers ${seats} users. Free a seat or review the scheduled plan change. Contact us about Enterprise for more users.`);
    }
  }

  if (!assignableRoles(actor.role).includes(role)) {
    throw new TeamError(`Your role cannot grant the ${role} role.`);
  }

  if (!rateReserved && !(await reserveInvite(orgId))) {
    throw new TeamError(
      `This organisation has created ${INVITES_PER_HOUR} invitations in the past hour, ` +
        "which is the limit. It resets at the top of the hour.",
    );
  }

  const already = await db()
    .select({ id: users.id })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(eq(memberships.orgId, orgId), eq(sql`lower(${users.email})`, email)),
    )
    .limit(1);
  if (already.length > 0)
    throw new TeamError(`${email} is already in this organisation.`);

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000);

  await workspaceSql`SELECT team_create_invitation(${orgId}::uuid,${actor.userId}::uuid,${email},${role},${hashToken(token)},${expiresAt.toISOString()}::timestamptz,${JSON.stringify(workspaceGrants)}::jsonb)`;

  const url = `${APP_URL}/invite/${token}`;
  return {
    email,
    role,
    url,
    expiresAt,
    emailed: false,
  };
}

export async function revokeInvitation(
  orgId: string,
  actor: { role: MembershipRole; userId?: string },
  invitationId: string,
): Promise<void> {
  assertCan(
    actor.role,
    "manageMembers",
    "Your role cannot revoke invitations.",
  );
  const [invitation] = await db()
    .select({ role: invitations.role })
    .from(invitations)
    .where(and(eq(invitations.orgId, orgId), eq(invitations.id, invitationId)))
    .limit(1);
  if (invitation?.role === "admin" && actor.role !== "owner")
    throw new TeamError("Only the owner can manage administrator invitations.");
  await db()
    .update(invitations)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(invitations.id, invitationId),
        eq(invitations.orgId, orgId),
        isNull(invitations.acceptedAt),
      ),
    );
  await recordAudit(workspaceSql, {
    orgId,
    userId: actor.userId,
    action: "invitation.revoked",
    resourceId: invitationId,
  });
}

async function roleOf(
  orgId: string,
  userId: string,
): Promise<MembershipRole | null> {
  const [row] = await db()
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
    .limit(1);
  return row?.role ?? null;
}

export async function changeRole(
  orgId: string,
  actor: { userId: string; role: MembershipRole },
  targetUserId: string,
  role: MembershipRole,
): Promise<void> {
  assertCan(actor.role, "manageMembers", "Your role cannot change members.");
  const target = await roleOf(orgId, targetUserId);
  if (!target) throw new TeamError("That person is not in this organisation.");
  try {
    await workspaceSql`SELECT team_change_member(${orgId}::uuid,${actor.userId}::uuid,${targetUserId}::uuid,${role},${target},NULL)`;
  } catch {
    throw new TeamError(
      "The role could not be changed. Refresh the page and check your permissions.",
    );
  }
}

export async function removeMember(
  orgId: string,
  actor: { userId: string; role: MembershipRole },
  targetUserId: string,
): Promise<void> {
  if (targetUserId === actor.userId)
    throw new TeamError("Use Leave organisation to remove yourself.");
  const target = await roleOf(orgId, targetUserId);
  if (!target) return;
  if (!canActOn(actor.role, target))
    throw new TeamError("Your role cannot remove that person.");
  const removed = await db()
    .delete(memberships)
    .where(
      and(
        eq(memberships.orgId, orgId),
        eq(memberships.userId, targetUserId),
        eq(memberships.role, target),
      ),
    )
    .returning({ userId: memberships.userId });
  if (!removed.length)
    throw new TeamError("This role changed. Refresh the page and try again.");
  await erasePluginData(workspaceSql, { orgId, userId: targetUserId });
  await recordAudit(workspaceSql, {
    orgId,
    userId: actor.userId,
    action: "member.removed",
    resourceId: targetUserId,
    before: { role: target },
    after: null,
  });
}

export async function leaveOrg(
  orgId: string,
  actor: { userId: string; role: MembershipRole },
): Promise<void> {
  if (actor.role === "owner") {
    throw new TeamError(
      "The owner cannot leave. Transfer ownership first, or delete the organisation.",
    );
  }
  const removed = await db()
    .delete(memberships)
    .where(
      and(
        eq(memberships.orgId, orgId),
        eq(memberships.userId, actor.userId),
        eq(memberships.role, actor.role),
      ),
    )
    .returning({ userId: memberships.userId });
  if (!removed.length)
    throw new TeamError("This role changed. Refresh the page and try again.");
  await erasePluginData(workspaceSql, { orgId, userId: actor.userId });
  await recordAudit(workspaceSql, {
    orgId,
    userId: actor.userId,
    action: "member.left",
    resourceId: actor.userId,
    before: { role: actor.role },
    after: null,
  });
}

export type InvitationPreview = {
  orgId: string;
  orgName: string;
  email: string;
  role: MembershipRole;
  problem: string | null;
};

export async function readInvitation(
  token: string,
): Promise<InvitationPreview | null> {
  const rows = await db().execute(sql`
    SELECT i.org_id, o.name AS org_name, i.email, i.role, i.expires_at, i.accepted_at, i.revoked_at
    FROM invitations i JOIN orgs o ON o.id = i.org_id
    WHERE i.token_hash = ${hashToken(token)}
    LIMIT 1
  `);
  const row = firstRow(rows as never) as Record<string, unknown> | undefined;
  if (!row) return null;

  const problem = row.revoked_at
    ? "This invitation was revoked."
    : row.accepted_at
      ? "This invitation has already been used."
      : new Date(row.expires_at as string).getTime() < Date.now()
        ? "This invitation has expired. Ask for a new one."
        : null;

  return {
    orgId: String(row.org_id),
    orgName: String(row.org_name),
    email: String(row.email),
    role: row.role as MembershipRole,
    problem,
  };
}

export async function acceptInvitation(
  token: string,
  user: { userId: string; email: string | null },
): Promise<{ orgId: string } | { error: string }> {
  const preview = await readInvitation(token);
  if (!preview) return { error: "This invitation link is not valid." };
  if (preview.problem) return { error: preview.problem };

  if (!user.email || normaliseEmail(user.email) !== preview.email) {
    return {
      error:
        `This invitation was sent to ${preview.email}. You are signed in with ` +
        `${user.email ?? "no email address"}. Sign in with the invited address, or ask for a new invitation.`,
    };
  }
  const email = normaliseEmail(user.email);

  try {
    return await (async () => {
      const ceiling = await seatCeiling(preview.orgId);
      if (ceiling !== null) {
        const [row] = await db()
          .select({ n: count() })
          .from(memberships)
          .where(eq(memberships.orgId, preview.orgId));
        if ((row?.n ?? 0) >= ceiling) {
          return {
            error:
              `${preview.orgName} has no seat left, so this invitation cannot be used. ` +
              `Its current or scheduled plan covers ${ceiling} seat${ceiling > 1 ? "s" : ""} and they are all taken. ` +
              `Ask whoever invited you to review the plan or free a seat, then use this link again.`,
          };
        }
      }

      try {
        const [row] = await workspaceSql<{
          org_id: string;
        }>`SELECT team_accept_invitation(${hashToken(token)},${user.userId}::uuid,${email},${ceiling}::integer) AS org_id`;
        return { orgId: row.org_id };
      } catch {
        return {
          error:
            "This invitation could not be accepted. It may have been used, its workspaces changed, or the organization has no seat left. Ask for a new invitation.",
        };
      }
    })();
  } catch {
    return { error: "A team update is already in progress, or could not be checked. Retry this invitation in a moment." };
  }
}

export async function renameOrg(
  orgId: string,
  actor: { role: MembershipRole; userId?: string },
  rawName: string,
): Promise<string> {
  assertCan(
    actor.role,
    "renameOrganisation",
    "An owner or administrator must rename the organisation.",
  );

  const name = rawName.trim().replace(/\s+/g, " ");
  if (name.length < 2)
    throw new TeamError("The name needs at least two characters.");
  if (name.length > 60)
    throw new TeamError("Keep the name under sixty characters.");

  const [before] = await db()
    .select({ name: orgs.name })
    .from(orgs)
    .where(eq(orgs.id, orgId))
    .limit(1);
  await db()
    .update(orgs)
    .set({ name, updatedAt: new Date() })
    .where(eq(orgs.id, orgId));
  await recordAudit(workspaceSql, {
    orgId,
    userId: actor.userId,
    action: "organization.renamed",
    resourceId: orgId,
    before,
    after: { name },
  });
  return name;
}

export async function deleteOrg(
  orgId: string,
  actor: { role: MembershipRole },
  confirmation: string,
  orgName: string,
): Promise<void> {
  assertCan(
    actor.role,
    "manageOrganisation",
    "Only the owner can delete the organisation.",
  );

  if (confirmation.trim() !== orgName.trim()) {
    throw new TeamError(
      `Type the organisation name exactly to confirm. Expected ${orgName}.`,
    );
  }

  await db().execute(sql`DELETE FROM ad_connections WHERE org_id = ${orgId}`);
  await db().execute(sql`DELETE FROM mcp_tokens WHERE org_id = ${orgId}`);
  await erasePluginData(workspaceSql, { orgId });
  await db().delete(orgs).where(eq(orgs.id, orgId));
}
