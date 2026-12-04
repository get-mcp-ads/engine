"use client";

import { useActionState } from "react";
import { StatusDot } from "@/components/app/status";
import { Button } from "@/components/ui/button";
import { signOutAction } from "@/lib/auth/actions";
import { acceptInviteAction } from "./actions";

export function AcceptForm({ token, orgName }: { token: string; orgName: string }) {
  const [state, formAction, pending] = useActionState(acceptInviteAction, null);

  return (
    <form action={formAction} className="mt-8">
      <input type="hidden" name="token" value={token} />
      <Button type="submit" variant="brand" size="lg" disabled={pending} className="w-full">
        {pending ? "Joining" : `Join ${orgName}`}
      </Button>

      {state && !state.ok ? (
        <p role="alert" className="text-note mt-5 flex items-start gap-2.5 text-destructive">
          <StatusDot state="off" className="mt-[0.45em] shrink-0" />
          {state.error}
        </p>
      ) : null}
    </form>
  );
}

export function SwitchAccount({ token }: { token: string }) {
  return (
    <form action={signOutAction}>
      <input type="hidden" name="redirect_url" value={`/invite/${token}`} />
      <Button type="submit" variant="outline" size="lg" className="mt-7 w-full">
        Sign out and use the invited address
      </Button>
    </form>
  );
}
