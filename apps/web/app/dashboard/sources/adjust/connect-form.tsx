"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldError, fieldInput, fieldLabel } from "../connect-parts";
import { connectAdjust } from "./actions";

export function AdjustConnectForm({ connectionId, returnTo }: { connectionId?: string; returnTo?: string }) {
  const [state, action, pending] = useActionState(connectAdjust, null);
  return <form action={action} className="space-y-5">
    {connectionId ? <input type="hidden" name="connectionId" value={connectionId} /> : null}
    {returnTo ? <input type="hidden" name="return" value={returnTo} /> : null}
    <div className="space-y-2">
      <label htmlFor="adjust-token" className={fieldLabel}>Adjust API token</label>
      <Input id="adjust-token" name="token" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={4096} placeholder="Paste your Adjust API token" aria-describedby={state ? "adjust-error" : "adjust-help"} aria-invalid={Boolean(state)} className={fieldInput} />
      <p id="adjust-help" className="text-note text-muted-foreground">In <a href="https://suite.adjust.com/" target="_blank" rel="noreferrer" className="doc-link">Adjust ↗</a>, open Account settings → My profile and copy your API token. This is your account&apos;s reporting token; choose your applications on the next screen. With SSO, request the token from your Adjust administrator or representative.</p>
    </div>
    <p className="text-note text-faint">Your token is stored encrypted. Only the applications you select will be accessible to your assistant. The same connection reads iOS and Android data.</p>
    {state ? <FieldError id="adjust-error">{state.error}</FieldError> : null}
    <Button type="submit" variant="brand" size="lg" disabled={pending} className="h-12 w-full sm:h-11">{pending ? "Checking your applications…" : "Continue to applications"}</Button>
  </form>;
}
