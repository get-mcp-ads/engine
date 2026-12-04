"use client";

import { useActionState, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PlusIcon } from "lucide-react";
import {
  workspaceAction,
  type WorkspaceFormState,
} from "@/app/dashboard/workspaces/actions";
import { FeatureLockContent, PlanLock } from "@/components/app/feature-lock";
import { StatusDot } from "@/components/app/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { WorkspaceRef } from "@/lib/workspace";

export function WorkspaceCreateLabel({ enterprise }: { enterprise: boolean }) {
  return (
    <>
      <PlusIcon className="size-4" />
      <span>Create workspace</span>
      {!enterprise ? (
        <>
          <span className="sr-only">, available on Enterprise</span>
          <PlanLock plan="Enterprise" className="ml-auto" />
        </>
      ) : null}
    </>
  );
}

export function WorkspaceCreateDialog({
  enterprise,
  role,
  children,
  open,
  onOpenChange,
  onCloseAutoFocus,
  onCreated,
}: {
  enterprise: boolean;
  role: WorkspaceRef["role"];
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onCreated?: () => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const changeOpen = onOpenChange ?? setInternalOpen;
  const router = useRouter();
  return (
    <Dialog open={open ?? internalOpen} onOpenChange={changeOpen}>
      {children ? <DialogTrigger asChild>{children}</DialogTrigger> : null}
      {!enterprise ? (
        <FeatureLockContent
          feature="Managing multiple workspaces"
          owner={role === "owner"}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : (
        <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
          <DialogHeader>
            <DialogTitle>Create workspace</DialogTitle>
            <DialogDescription>
              {role === "member"
                ? "Ask an Owner or Admin to create a workspace and give you access."
                : "Keep a client's ad accounts and destinations together. You'll switch to the new workspace after creating it."}
            </DialogDescription>
          </DialogHeader>
          {role !== "member" ? (
            <WorkspaceCreateForm
              onCreated={() => {
                changeOpen(false);
                onCreated?.();
                router.push("/dashboard/workspaces");
                router.refresh();
              }}
            />
          ) : null}
        </DialogContent>
      )}
    </Dialog>
  );
}

function WorkspaceCreateForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [state, action, pending] = useActionState(
    async (previous: WorkspaceFormState, form: FormData) => {
      try {
        const result = await workspaceAction(previous, form);
        if (result?.message) onCreated();
        return result;
      } catch {
        return { error: "Could not create this workspace. Please try again." };
      }
    },
    null,
  );
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="action" value="create" />
      <div className="space-y-2">
        <label htmlFor="new-workspace-name" className="text-body block font-medium">
          Workspace name
        </label>
        <Input
          id="new-workspace-name"
          name="name"
          placeholder="Client or brand name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={100}
          required
        />
      </div>
      {state?.error ? (
        <p role="alert" className="text-note flex items-start gap-2 text-destructive">
          <StatusDot state="off" className="mt-[0.4em]" />
          {state.error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="submit" variant="brand" disabled={pending || !name.trim()}>
          {pending ? "Creating…" : "Create workspace"}
        </Button>
      </DialogFooter>
    </form>
  );
}
