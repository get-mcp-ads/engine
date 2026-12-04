"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { MembershipRole } from "@get-mcp-ads/db/schema";
import type { TeamWorkspace, WorkspaceGrant } from "@/lib/team-access";
import { StatusDot } from "@/components/app/status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { ROLE_LABEL } from "@/lib/permissions";
import { updateMemberAccessAction } from "../team-actions";
import { WorkspaceAccess } from "./workspace-access";

export function MemberAccess({
  userId,
  who,
  role,
  grants,
  workspaces,
  owner,
}: {
  userId: string;
  who: string;
  role: MembershipRole;
  grants: WorkspaceGrant[];
  workspaces: TeamWorkspace[];
  owner: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false),
    [confirm, setConfirm] = useState(false),
    [nextRole, setRole] = useState(role),
    [nextGrants, setGrants] = useState(grants),
    [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const changed =
    nextRole !== role ||
    JSON.stringify(
      [...grants].sort((a, b) => a.workspaceId.localeCompare(b.workspaceId)),
    ) !==
      JSON.stringify(
        [...nextGrants].sort((a, b) =>
          a.workspaceId.localeCompare(b.workspaceId),
        ),
      );
  function save() {
    startTransition(async () => {
      const form = new FormData();
      form.set("userId", userId);
      form.set("role", nextRole);
      form.set("expectedRole", role);
      form.set("grants", JSON.stringify(nextGrants));
      form.set("confirmed", "1");
      try {
        const result = await updateMemberAccessAction(null, form);
        if (result?.ok) {
          toast.success(result.message);
          setOpen(false);
          router.refresh();
        } else setError(result?.error ?? "Could not save access.");
      } catch {
        setError("Could not save access. Try again.");
      }
    });
  }
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setRole(role);
          setGrants(grants);
          setError(null);
          setConfirm(false);
          setOpen(true);
        }}
      >
        Manage access
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!pending) setOpen(value);
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {confirm
                ? nextRole === "owner"
                  ? "Transfer ownership?"
                  : "Confirm access change"
                : "Manage access"}
            </DialogTitle>
            <DialogDescription>{who}</DialogDescription>
          </DialogHeader>
          {confirm ? (
            <div className="text-body space-y-4">
              <p>
                {nextRole === "owner"
                  ? `${who} will become Owner, with full access including billing and administrator management. You will become an Administrator.`
                  : `Role: ${ROLE_LABEL[role]} → ${ROLE_LABEL[nextRole]}. Changes take effect immediately.`}
              </p>
              {nextRole === "member" ? (
                <>
                  <p className="font-medium">
                    Access to {nextGrants.length} workspace
                    {nextGrants.length === 1 ? "" : "s"}
                  </p>
                  <ul className="divide-y divide-border rounded-lg border border-border bg-well px-4 py-0.5 empty:hidden">
                    {nextGrants.map((g) => (
                      <li
                        key={g.workspaceId}
                        className="text-note flex justify-between gap-3 py-2"
                      >
                        <span>
                          {workspaces.find((w) => w.id === g.workspaceId)?.name}
                        </span>
                        <span className="text-muted-foreground">
                          {g.permission === "read"
                            ? "Read only"
                            : "Read + Write"}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {!nextGrants.length && (
                    <p className="text-muted-foreground">This member will have no workspace access.</p>
                  )}
                </>
              ) : (
                nextRole !== "owner" && (
                  <p className="text-muted-foreground">
                    Administrators have full access to all workspaces, without
                    billing access.
                  </p>
                )
              )}
            </div>
          ) : (
            <div className="space-y-5">
              <div className="space-y-2">
                <label
                  htmlFor={`role-${userId}`}
                  className="text-body block font-medium"
                >
                  Organization role
                </label>
                <Select
                  value={nextRole}
                  onValueChange={(r) => setRole(r as MembershipRole)}
                >
                  <SelectTrigger id={`role-${userId}`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="member">Member</SelectItem>
                    {owner && (
                      <SelectItem value="admin">Administrator</SelectItem>
                    )}
                    {owner && (
                      <SelectItem value="owner">
                        Owner — transfer ownership
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              {nextRole === "member" ? (
                <WorkspaceAccess
                  workspaces={workspaces}
                  value={nextGrants}
                  onChange={setGrants}
                />
              ) : (
                <p className="text-note rounded-lg border border-border bg-well px-4 py-3 text-muted-foreground">
                  {nextRole === "owner"
                    ? "Full access to all workspaces, billing and administrator management. Transferring ownership changes your role to Administrator."
                    : "Full access to all workspaces. Billing remains restricted to the Owner."}
                </p>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-note flex items-start gap-2 text-destructive">
              <StatusDot state="off" className="mt-[0.4em]" />
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => (confirm ? setConfirm(false) : setOpen(false))}
            >
              {confirm ? "Back" : "Cancel"}
            </Button>
            <Button
              variant="brand"
              disabled={pending || !changed}
              onClick={() => (confirm ? save() : setConfirm(true))}
            >
              {pending
                ? "Saving…"
                : confirm
                  ? nextRole === "owner"
                    ? "Transfer ownership"
                    : "Confirm changes"
                  : "Review changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
