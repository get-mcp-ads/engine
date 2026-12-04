"use client";

import type { MembershipRole } from "@get-mcp-ads/db/schema";
import { XIcon } from "lucide-react";
import { useState } from "react";
import { formatDay } from "@/components/app/format";
import { Figures } from "@/components/figures";
import { CopyField } from "@/components/copy-field";
import { Panel } from "@/components/app/shell";
import { StatusDot } from "@/components/app/status";
import { Button } from "@/components/ui/button";
import { ROLE_LABEL } from "@/lib/permissions";

export type IssuedInvite = {
  email: string;
  role: MembershipRole;
  url: string;
  expiresAt: Date | string;
  emailed: boolean;
  emailProblem?: string;
};

export function InviteLink({ invite }: { invite: IssuedInvite }) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (invite.url === dismissed) return null;

  return (
    <Panel tone="loud" className="relative overflow-hidden pl-6">
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-foreground" />

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="type-label text-muted-foreground">Shown once</p>
          <p className="text-body mt-2.5 font-medium">
            Invitation link for <span className="literal text-note">{invite.email}</span>
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => setDismissed(invite.url)}
          className="-mt-1 -mr-1 shrink-0 text-muted-foreground"
        >
          <XIcon />
          <span className="sr-only">Dismiss the invitation link</span>
        </Button>
      </div>

      <CopyField value={invite.url} label="Invite link" className="mt-4" />

      <p className="text-note mt-4 flex items-start gap-2.5 text-muted-foreground">
        <StatusDot
          state={invite.emailed ? "on" : "off"}
          className="mt-[0.4em] shrink-0 text-foreground"
        />
        <span>
          {invite.emailed ? (
            <>
              <span className="text-foreground">
                Emailed to {invite.email} as {ROLE_LABEL[invite.role]}.
              </span>{" "}
              This link is the backup, in case the message never arrives. Only its hash is stored,
              so it cannot be shown again: resend to issue a new one.
            </>
          ) : (
            <>
              <span className="text-foreground">No email was sent.</span> This link is the only way
              in and it is not stored, so it cannot be shown again. Send it to {invite.email}{" "}
              yourself, over a channel you trust. Resending replaces it with a new link and
              invalidates this one.
            </>
          )}
          {invite.emailProblem ? (
            <> <span className="literal text-micro">({invite.emailProblem})</span></>
          ) : null}
        </span>
      </p>

      <p className="text-micro mt-3 text-faint">
        <Figures value={`Expires ${formatDay(new Date(invite.expiresAt))}`} />
      </p>
    </Panel>
  );
}
