import { workspaceSql } from "@/lib/workspace-db";
import type { TeamWorkspace, WorkspaceGrant } from "@/lib/team-access";
import { MemberAccess } from "./member-access";
import type { MembershipRole } from "@get-mcp-ads/db/schema";
import { MailIcon } from "lucide-react";
import Link from "next/link";
import { Cell, Cells, Empty, Page, PageHeader, Panel, Rows, Section, StatusLine } from "@/components/app/shell";
import { formatDay, formatDays, roleInProse } from "@/components/app/format";
import { StatusDot } from "@/components/app/status";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CAPABILITIES, ROLE_BLURB, ROLE_LABEL, assignableRoles, can, canActOn, type Capability } from "@/lib/permissions";
import { listInvitations, listMembers, type Member } from "@/lib/team";
import { limitsOf, requireWorkspace } from "@/lib/workspace";
import { InviteForm } from "./invite-form";
import { InvitationActions } from "./invitation-actions";
import { LeaveOrg } from "./leave-org";
import { MemberActions } from "./member-actions";
import { RenameOrg } from "./rename-org";

export const metadata = { title: "Team" };

const ROLES: MembershipRole[] = ["owner", "admin", "member"];

function initials(member: Member): string {
  const source = member.name?.trim() || member.email?.trim() || "?";
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return (
    parts.length > 1 ? parts[0][0] + parts[1][0] : source.slice(0, 2)
  ).toUpperCase();
}

function blockedReason(
  actor: MembershipRole,
  target: MembershipRole,
): string | undefined {
  if (target === "owner") {
    return "The owner cannot be changed from here. Ownership is transferred, not revoked.";
  }
  if (actor === "admin" && target === "admin") {
    return "An administrator cannot act on another administrator. Two who disagree would otherwise be able to remove each other, and the first to click would win. Ask the owner.";
  }
  return undefined;
}

export default async function TeamPage() {
  const workspace = await requireWorkspace();
  const mayManage = can(workspace.role, "manageMembers");
  const limits = limitsOf(workspace);
  const [teamWorkspaces, workspaceGrants] = mayManage
    ? await Promise.all([
        workspaceSql<TeamWorkspace>`SELECT id,name FROM workspaces WHERE org_id=${workspace.orgId} AND archived_at IS NULL AND (${workspace.plan}='enterprise' OR is_default) ORDER BY is_default DESC,name`,
        workspaceSql<
          WorkspaceGrant & { userId: string }
        >`SELECT wm.workspace_id AS "workspaceId",wm.permission,wm.user_id AS "userId" FROM workspace_memberships wm JOIN workspaces w ON w.id=wm.workspace_id AND w.org_id=wm.org_id WHERE wm.org_id=${workspace.orgId} AND w.archived_at IS NULL AND (${workspace.plan}='enterprise' OR w.is_default)`,
      ])
    : [[], []];

  const [members, invitations] = await Promise.all([
    listMembers(workspace.orgId, workspace.userId),
    mayManage ? listInvitations(workspace.orgId) : Promise.resolve([]),
  ]);
  const assignable = assignableRoles(workspace.role);
  const outstanding = invitations.filter(
    (i) => i.status === "pending" || i.status === "expired",
  );
  const pending = invitations.filter((i) => i.status === "pending").length;

  const seats = limits.seats;
  const taken = members.length + pending;
  const full = seats !== null && taken >= seats;

  return (
    <Page>
      <div className="space-y-5">
        <div className="text-note">
          <Link
            href="/dashboard/workspaces"
            className="doc-link rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Manage workspace access and permissions
          </Link>
        </div>
        <PageHeader
          eyebrow="Organisation"
          title="Team"
          lede={`Owners and Admins manage the organization. Members reach only their assigned workspaces, with Read only or Read + Write access. You are ${roleInProse(workspace.role)} of ${workspace.orgName}.`}
          actions={
            workspace.role !== "owner" ? (
              <LeaveOrg orgName={workspace.orgName} />
            ) : null
          }
        />
      </div>

      {can(workspace.role, "renameOrganisation") ? (
        <Section
          id="organisation"
          title="Organisation"
          description="Sign-up named it after you, which is right for one person and wrong for an enterprise."
        >
          <RenameOrg name={workspace.orgName} />
        </Section>
      ) : null}

      {mayManage ? (
        <Section
          title="Invite people"
          description={full ? `Every seat is taken (${seats}).` : "Invite one or more people. Choose their role and the workspaces they can access. Share the invitation link with them yourself."}
        >
          {full ? null : <InviteForm roles={assignable} workspaces={teamWorkspaces} />}
        </Section>
      ) : null}

      {mayManage ? null : (
        <Panel className="py-4">
          <StatusLine state="idle">
            Your role can read this list. Inviting someone, changing a role
            and removing a member are administrator actions, so those controls
            are not on this screen for you.
          </StatusLine>
        </Panel>
      )}

      <Section
        title="Members"
        description={`${members.length} ${members.length === 1 ? "person" : "people"} in ${workspace.orgName}. ${
          seats === null ? "" : `${seats === 1 ? "One seat" : `${seats} seats`} available.`
        }`}
      >
        <Rows>
          {members.map((member) => {
            const mayAct =
              !member.isYou && canActOn(workspace.role, member.role);
            const reason = member.isYou
              ? "You cannot change your own role. Ask another administrator, or leave the organisation."
              : blockedReason(workspace.role, member.role);

            return (
              <div
                key={member.userId}
                className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4"
              >
                <Avatar className="mt-0.5 size-8 shrink-0 self-start">
                  <AvatarFallback className="text-micro bg-raise-2 font-medium tracking-[0.02em] text-muted-foreground">
                    {initials(member)}
                  </AvatarFallback>
                </Avatar>

                <div className="min-w-0 flex-1 basis-48">
                  <p className="text-body flex items-center gap-2 font-medium">
                    <span className="truncate">
                      {member.name ?? member.email ?? "Unnamed"}
                    </span>
                    {member.isYou ? <Badge variant="soft">you</Badge> : null}
                  </p>
                  <p className="literal text-note mt-0.5 truncate text-muted-foreground">
                    {member.email ?? "no address on file"}
                  </p>
                  {mayManage ? (
                    <p className="text-note mt-1 text-faint">
                      {member.role !== "member"
                        ? "All workspaces · Full access"
                        : workspaceGrants
                            .filter((g) => g.userId === member.userId)
                            .map(
                              (g) =>
                                teamWorkspaces.find(
                                  (w) => w.id === g.workspaceId,
                                )?.name,
                            )
                            .filter(Boolean)
                            .join(", ") || "No workspace access"}
                    </p>
                  ) : null}
                </div>

                <Badge variant="soft" className="shrink-0">
                  {ROLE_LABEL[member.role]}
                </Badge>

                <p className="text-note hidden w-36 shrink-0 text-right text-faint lg:block">
                  joined{" "}
                  <span className="num">{formatDay(member.joinedAt)}</span>
                </p>

                {mayAct ? (
                  <MemberAccess
                    userId={member.userId}
                    who={member.name ?? member.email ?? "this person"}
                    role={member.role}
                    grants={workspaceGrants
                      .filter((g) => g.userId === member.userId)
                      .map(({ workspaceId, permission }) => ({
                        workspaceId,
                        permission,
                      }))}
                    workspaces={teamWorkspaces}
                    owner={workspace.role === "owner"}
                  />
                ) : null}
                <div className="w-8 shrink-0 text-right">
                  {mayManage ? (
                    <MemberActions
                      userId={member.userId}
                      who={member.name ?? member.email ?? "this person"}
                      role={member.role}
                      assignable={assignable}
                      mayAct={mayAct}
                      reason={reason}
                    />
                  ) : null}
                </div>
              </div>
            );
          })}
        </Rows>
      </Section>

      {mayManage && (outstanding.length > 0 || !full) ? (
        <Section
          title="Pending invitations"
          description={
            pending === 0
              ? "Nobody has an outstanding invitation."
              : "Not yet accepted. Revoking one invalidates its link immediately."
          }
        >
          <Rows>
            {outstanding.length === 0 ? (
              <Empty>No invitation is waiting. Invite someone above.</Empty>
            ) : (
              outstanding.map((invitation) => (
                <div
                  key={invitation.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4"
                >
                  <span
                    aria-hidden="true"
                    className="mt-0.5 flex size-8 shrink-0 items-center justify-center self-start rounded-full bg-raise-2 text-muted-foreground"
                  >
                    <MailIcon className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1 basis-28">
                    <p className="literal text-body truncate font-medium">
                      {invitation.email}
                    </p>
                    <p className="text-note mt-0.5 truncate text-faint">
                      {invitation.invitedBy
                        ? `invited by ${invitation.invitedBy}`
                        : "invited"}
                    </p>
                  </div>

                  <Badge variant="soft" className="shrink-0">
                    {ROLE_LABEL[invitation.role]}
                  </Badge>

                  <p className="text-note hidden w-36 shrink-0 text-right text-faint sm:block">
                    {invitation.expired ? (
                      <span className="inline-flex items-center gap-2 text-muted-foreground">
                        <StatusDot state="off" />
                        expired
                      </span>
                    ) : (
                      <span>expires {formatDays(invitation.expiresAt)}</span>
                    )}
                  </p>

                  <InvitationActions
                    id={invitation.id}
                    email={invitation.email}
                    role={invitation.role}
                  />
                </div>
              ))
            )}
          </Rows>
        </Section>
      ) : null}

      <Section
        title="What each role can do"
        description="Read from the same table the server checks. A capability added without a role decision does not compile, and this screen shows it rather than describing it."
      >
        <Cells className="grid-cols-1 sm:grid-cols-3 lg:grid-cols-3">
          {ROLES.map((role) => (
            <Cell
              key={role}
              label={
                <>
                  {ROLE_LABEL[role]}
                  {role === workspace.role ? <Badge variant="soft">you</Badge> : null}
                </>
              }
              note={ROLE_BLURB[role]}
            />
          ))}
        </Cells>

        <Panel flush className="mt-2 sm:hidden">
          <ul className="divide-y divide-border">
            {(Object.entries(CAPABILITIES) as [Capability, string][]).map(
              ([key, description]) => (
                <li key={key} className="px-5 py-3.5">
                  <p className="text-note">{description}</p>
                  <p className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    {ROLES.map((role) => (
                      <span
                        key={role}
                        className={
                          can(role, key)
                            ? "type-label inline-flex items-center gap-2 text-foreground"
                            : "type-label inline-flex items-center gap-2 text-faint"
                        }
                      >
                        <StatusDot state={can(role, key) ? "on" : "off"} />
                        {ROLE_LABEL[role]}
                        <span className="sr-only">
                          {can(role, key) ? "allowed" : "not allowed"}
                        </span>
                      </span>
                    ))}
                  </p>
                </li>
              ),
            )}
          </ul>
        </Panel>

        <Panel className="mt-2 hidden overflow-x-auto p-0 sm:block">
          <table className="w-full min-w-[44rem] table-fixed border-collapse text-left">
            <caption className="sr-only">
              Capabilities granted to each role in this organisation
            </caption>
            <colgroup>
              <col style={{ width: "46%" }} />
              <col span={3} style={{ width: "18%" }} />
            </colgroup>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col" className="h-11 pl-5">
                  Capability
                </TableHead>
                {ROLES.map((role) => (
                  <TableHead key={role} scope="col" className="h-11 text-center">
                    {ROLE_LABEL[role]}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {(Object.entries(CAPABILITIES) as [Capability, string][]).map(
                ([key, description]) => (
                  <TableRow key={key} className="hover:bg-transparent">
                    <th
                      scope="row"
                      className="text-note py-3 pr-4 pl-5 align-middle font-normal text-foreground"
                    >
                      {description}
                    </th>
                    {ROLES.map((role) => {
                      const allowed = can(role, key);
                      return (
                        <TableCell
                          key={role}
                          className={
                            allowed
                              ? "py-3 text-center text-foreground"
                              : "py-3 text-center text-faint"
                          }
                        >
                          <span className="flex items-center justify-center">
                            <StatusDot state={allowed ? "on" : "off"} />
                            <span className="sr-only">
                              {allowed ? "Allowed" : "Not allowed"} for{" "}
                              {ROLE_LABEL[role]}
                            </span>
                          </span>
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ),
              )}
            </TableBody>
          </table>
        </Panel>
      </Section>
    </Page>
  );
}
