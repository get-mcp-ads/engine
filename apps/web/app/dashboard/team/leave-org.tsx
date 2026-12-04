"use client";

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
import { leaveOrgAction } from "@/app/dashboard/team-actions";

export function LeaveOrg({ orgName }: { orgName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(leaveOrgAction, null);

  useEffect(() => {
    if (!state) return;
    if (state.ok) {
      toast.success(`You left ${orgName}.`);
      router.push("/dashboard");
      router.refresh();
    } else toast.error(state.error);
  }, [state, orgName, router]);

  const showing = open && state?.ok !== true;

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Leave organisation
      </Button>

      <Dialog open={showing} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Leave {orgName}?</DialogTitle>
            <DialogDescription>
              You lose access to this organisation and to every ad account its gateway reaches.
              Your own organisation, its connections and its ticked accounts are untouched. Coming
              back means a new invitation from an administrator.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Stay
            </Button>
            <form action={formAction}>
              <Button type="submit" variant="destructive" disabled={pending}>
                {pending ? "Leaving" : "Leave"}
              </Button>
            </form>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
