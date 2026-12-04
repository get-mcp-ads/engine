"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { Panel } from "@/components/app/shell";
import { StatusDot } from "@/components/app/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { renameOrgAction } from "@/app/dashboard/team-actions";

export function RenameOrg({ name }: { name: string }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(renameOrgAction, null);

  useEffect(() => {
    if (state?.ok) router.refresh();
  }, [state, router]);

  return (
    <Panel>
      <form action={formAction} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <Label htmlFor="org-name" className="text-body">
            Organisation name
          </Label>
          <Input
            id="org-name"
            name="name"
            required
            maxLength={80}
            defaultValue={name}
            autoComplete="organization"
            placeholder="Your enterprise"
            className="text-body mt-2"
          />
        </div>
        <Button type="submit" variant="outline" size="sm" disabled={pending} className="h-9">
          {pending ? "Saving" : "Save"}
        </Button>
      </form>

      {state ? (
        <p
          role="status"
          className="text-note mt-3 flex items-start gap-2 text-muted-foreground"
        >
          <StatusDot
            state={state.ok ? "on" : "off"}
            className={state.ok ? "mt-[0.4em] text-foreground" : "mt-[0.4em] text-destructive"}
          />
          <span>{state.ok ? state.message : state.error}</span>
        </p>
      ) : (
        <p className="text-note mt-3 text-faint">
          Shown in the rail, on every invitation and to everyone you invite. Only the owner can
          change it.
        </p>
      )}
    </Panel>
  );
}
