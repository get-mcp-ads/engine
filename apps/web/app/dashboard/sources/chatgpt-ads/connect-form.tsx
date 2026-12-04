"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldError, fieldInput, fieldLabel } from "../connect-parts";
import { connectOpenAIAds } from "./actions";

export function OpenAIAdsConnectForm({ connectionId, returnTo }: { connectionId?: string; returnTo?: string }) {
  const [state, action, pending] = useActionState(connectOpenAIAds, null);
  return <form action={action} className="space-y-5">
    {connectionId ? <input type="hidden" name="connectionId" value={connectionId} /> : null}
    {returnTo ? <input type="hidden" name="return" value={returnTo} /> : null}
    <div className="space-y-2">
      <label htmlFor="openai-ads-key" className={fieldLabel}>Ads Management API key</label>
      <Input id="openai-ads-key" name="token" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={4096} placeholder="Paste your Ads Management key" aria-describedby={state ? "openai-ads-error" : "openai-ads-help"} aria-invalid={Boolean(state)} className={fieldInput} />
      <p id="openai-ads-help" className="text-note text-muted-foreground">In <a href="https://ads.openai.com/settings" target="_blank" rel="noreferrer" className="doc-link">OpenAI Ads Manager ↗</a>, choose your ad account and open Settings → API Keys. Each key connects one ad account.</p>
    </div>
    <p className="text-note text-faint">Your key is stored encrypted. Choose the account your assistant may access on the next screen. Reading and campaign management remain subject to your workspace permissions; writes require an approved preview.</p>
    {state ? <FieldError id="openai-ads-error">{state.error}</FieldError> : null}
    <Button type="submit" variant="brand" size="lg" disabled={pending} className="h-12 w-full sm:h-11">{pending ? "Checking your account…" : "Continue to account"}</Button>
  </form>;
}
