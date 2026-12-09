"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldError, fieldInput, fieldLabel } from "../connect-parts";
import { connectAppsFlyer } from "./actions";

export function AppsFlyerConnectForm({ connectionId, returnTo }: { connectionId?: string; returnTo?: string }) {
  const [state, action, pending] = useActionState(connectAppsFlyer, null);
  return <form action={action} className="space-y-5">
    {connectionId ? <input type="hidden" name="connectionId" value={connectionId} /> : null}
    {returnTo ? <input type="hidden" name="return" value={returnTo} /> : null}
    <div className="space-y-2">
      <label htmlFor="appsflyer-token" className={fieldLabel}>AppsFlyer API V2 token</label>
      <Input id="appsflyer-token" name="token" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={16384} placeholder="Paste your AppsFlyer API V2 token" aria-describedby={state ? "appsflyer-error" : "appsflyer-help"} aria-invalid={Boolean(state)} className={fieldInput} />
      <p id="appsflyer-help" className="text-note text-muted-foreground">In <a href="https://hq1.appsflyer.com/security-center/api-tokens" target="_blank" rel="noreferrer" className="doc-link">AppsFlyer ↗</a>, an administrator opens Security center → API tokens and copies the token of type API. SDK dev keys, S2S and OneLink tokens serve other purposes.</p>
    </div>
    <div className="space-y-2">
      <label htmlFor="appsflyer-mcp-token" className={fieldLabel}>AppsFlyer MCP token (optional)</label>
      <Input id="appsflyer-mcp-token" name="mcpToken" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={16384} placeholder="Paste a separate token of type MCP" aria-describedby="appsflyer-mcp-help" className={fieldInput} />
      <p id="appsflyer-mcp-help" className="text-note text-muted-foreground">A token of type MCP from the same page adds native dashboard analytics: Activity, LTV and cohort periods. Read only.</p>
    </div>
    <p className="text-note text-faint">Your tokens are stored encrypted. Only the applications you select will be accessible to your assistant. iOS and Android applications have separate app IDs.</p>
    {state ? <FieldError id="appsflyer-error">{state.error}</FieldError> : null}
    <Button type="submit" variant="brand" size="lg" disabled={pending} className="h-12 w-full sm:h-11">{pending ? "Checking your applications…" : "Continue to applications"}</Button>
  </form>;
}
