"use client";

import type { MembershipRole } from "@get-mcp-ads/db/schema";
import { MoreHorizontalIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { InviteLink } from "@/components/app/invite-link";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { resendInvitationAction, revokeInvitationAction } from "@/app/dashboard/team-actions";

export function InvitationActions({
  id,
  email,
  role,
}: {
  id: string;
  email: string;
  role: MembershipRole;
}) {
  const router = useRouter();
  const [revoked, revoke, revoking] = useActionState(revokeInvitationAction, null);
  const [resent, resend, resending] = useActionState(resendInvitationAction, null);

  useEffect(() => {
    if (!revoked) return;
    if (revoked.ok) {
      toast.success(`The invitation for ${email} was revoked.`);
      router.refresh();
    } else toast.error(revoked.error);
  }, [revoked, email, router]);

  useEffect(() => {
    if (!resent) return;
    if (resent.ok) router.refresh();
    else toast.error(resent.error);
  }, [resent, router]);

  const invite = resent?.ok ? resent.invite : null;
  const busy = revoking || resending;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" disabled={busy} className="text-muted-foreground">
            <MoreHorizontalIcon />
            <span className="sr-only">Actions for the invitation to {email}</span>
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="min-w-56">
          <form action={resend}>
            <input type="hidden" name="email" value={email} />
            <input type="hidden" name="role" value={role} />
            <DropdownMenuItem asChild disabled={resending}>
              <button type="submit" className="w-full cursor-pointer text-left">
                Resend, with a new link
              </button>
            </DropdownMenuItem>
          </form>

          <DropdownMenuSeparator />

          <form action={revoke}>
            <input type="hidden" name="invitationId" value={id} />
            <DropdownMenuItem asChild variant="destructive" disabled={revoking}>
              <button type="submit" className="w-full cursor-pointer text-left">
                Revoke invitation
              </button>
            </DropdownMenuItem>
          </form>
        </DropdownMenuContent>
      </DropdownMenu>

      {invite ? (
        <div className="w-full pt-1">
          <InviteLink invite={invite} />
        </div>
      ) : null}
    </>
  );
}
