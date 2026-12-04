"use client";
import Link from "next/link";
import type { MembershipRole } from "@get-mcp-ads/db/schema";
import { SendIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useState } from "react";
import { InviteLink } from "@/components/app/invite-link";
import { Panel } from "@/components/app/shell";
import { StatusDot } from "@/components/app/status";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { inviteAction } from "@/app/dashboard/team-actions";
import { ROLE_LABEL } from "@/lib/permissions";
import type { TeamWorkspace, WorkspaceGrant } from "@/lib/team-access";
import { WorkspaceAccess } from "./workspace-access";

export function InviteForm({
  roles,
  workspaces,
}: {
  roles: MembershipRole[];
  workspaces: TeamWorkspace[];
}) {
  const router = useRouter(),
    formId = useId();
  const [state, action, pending] = useActionState(inviteAction, null);
  const [role, setRole] = useState<MembershipRole>("member"),
    [emails, setEmails] = useState("");
  const [grants, setGrants] = useState<WorkspaceGrant[]>(
    workspaces.length === 1
      ? [{ workspaceId: workspaces[0].id, permission: "read" }]
      : [],
  );
  const [answered, setAnswered] = useState(state);
  const refusal = state && !state.ok ? state.error : null;
  if (answered !== state) {
    setAnswered(state);
    if (state?.ok)
      setEmails((state.failures ?? []).map((f) => f.email).join("\n"));
  }
  useEffect(() => {
    if (state?.ok) router.refresh();
  }, [state, router]);
  const count = new Set(
    emails
      .split(/[\s,;]+/)
      .filter(Boolean)
      .map((e) => e.toLowerCase()),
  ).size;
  return (
    <div className="space-y-4">
      <Panel>
        <form id={formId} action={action} className="max-w-2xl space-y-5">
          <div className="space-y-2">
            <Label htmlFor="invite-emails" className="text-body">Email addresses</Label>
            <Textarea
              id="invite-emails"
              name="email"
              value={emails}
              onChange={(e) => setEmails(e.target.value)}
              required
              disabled={pending}
              placeholder={"alex@enterprise.com\nsam@enterprise.com"}
              rows={3}
              className="text-body"
            />
            <p className="text-micro text-muted-foreground">
              Separate addresses with commas, spaces or new lines. Up to 50 people
              per invitation batch.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="invite-role" className="text-body">Organization role</Label>
            <Select
              name="role"
              value={role}
              onValueChange={(v) => setRole(v as MembershipRole)}
              disabled={pending}
            >
              <SelectTrigger id="invite-role" className="w-full sm:w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {role === "member" ? (
            <WorkspaceAccess
              workspaces={workspaces}
              value={grants}
              onChange={setGrants}
              disabled={pending}
            />
          ) : (
            <p className="text-note rounded-lg border border-border bg-well px-4 py-3 text-muted-foreground">
              Administrators can manage all workspaces and members. Billing and
              administrator management remain with the Owner.
            </p>
          )}
          <input
            type="hidden"
            name="grants"
            value={JSON.stringify(role === "member" ? grants : [])}
          />
          <Button
            type="submit"
            variant="brand"
            disabled={pending || !count || (role === "member" && !grants.length)}
          >
            <SendIcon />
            {pending
              ? "Inviting…"
              : count > 1
                ? `Invite ${count} people`
                : "Send invitation"}
          </Button>
        </form>
      </Panel>
      {refusal && (
        <p role="alert" className="text-note flex items-start gap-2 text-destructive">
          <StatusDot state="off" className="mt-[0.4em]" />
          <span>{refusal}{" "}<Link className="doc-link" href={refusal.includes("Enterprise") ? "/dashboard/enterprise?source=user-limit" : "/dashboard/plan"}>{refusal.includes("Enterprise") ? "Contact us about Enterprise" : "Upgrade to Team"}</Link></span>
        </p>
      )}
      {state?.ok && (
        <div className="space-y-3">
          <p role="status" className="text-body flex items-start gap-2 font-medium">
            <StatusDot state="on" className="mt-[0.45em]" />
            {state.message}
          </p>
          {state.failures?.map((f) => (
            <p key={f.email} role="alert" className="text-note flex items-start gap-2 text-destructive">
              <StatusDot state="off" className="mt-[0.4em]" />
              <span>{f.email}: {f.error}</span>
            </p>
          ))}
          {state.invites?.map((invite) => (
            <InviteLink key={invite.email} invite={invite} />
          ))}
        </div>
      )}

    </div>
  );
}
