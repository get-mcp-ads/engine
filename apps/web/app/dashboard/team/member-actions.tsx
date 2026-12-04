"use client";

import type { MembershipRole } from "@get-mcp-ads/db/schema";
import { MoreHorizontalIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { removeMemberAction } from "@/app/dashboard/team-actions";

export function MemberActions({
  userId,
  who,

  mayAct,
  reason,
}: {
  userId: string;
  who: string;
  role: MembershipRole;
  assignable: MembershipRole[];
  mayAct: boolean;
  reason?: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [removeState, removeMember, removing] = useActionState(
    removeMemberAction,
    null,
  );

  useEffect(() => {
    if (!removeState) return;
    if (removeState.ok) {
      toast.success(`${who} was removed from the organisation.`);
      router.refresh();
    } else toast.error(removeState.error);
  }, [removeState, router, who]);

  const showing = confirming && removeState?.ok !== true;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
          >
            <MoreHorizontalIcon />
            <span className="sr-only">Actions for {who}</span>
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={!mayAct}
            onSelect={(event) => {
              event.preventDefault();
              setConfirming(true);
            }}
          >
            Remove from organisation
          </DropdownMenuItem>

          {!mayAct && reason ? (
            <p className="text-micro px-2 pt-1.5 pb-1 text-faint">
              {reason}
            </p>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={showing} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remove {who}?</DialogTitle>
            <DialogDescription>
              They lose access to this organisation immediately, including the
              MCP endpoint and every ad account it reaches. Nothing they
              connected is disconnected, and nothing is deleted. Getting them
              back means a new invitation.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <form action={removeMember}>
              <input type="hidden" name="userId" value={userId} />
              <Button type="submit" variant="destructive" disabled={removing}>
                {removing ? "Removing" : "Remove"}
              </Button>
            </form>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
