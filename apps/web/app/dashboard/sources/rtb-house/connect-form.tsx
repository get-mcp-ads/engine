"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldError, fieldInput, fieldLabel } from "../connect-parts";
import { connectRtbHouse } from "./actions";

export function RtbConnectForm({ reconnecting,connectionId,returnTo }: { reconnecting: boolean;connectionId?:string;returnTo?:string }) {
  const [method, setMethod] = useState<"basic" | "api_token">("basic");
  return <RtbCredentialForm key={method} method={method} connectionId={connectionId} returnTo={returnTo} reconnecting={reconnecting} onSwitch={() => setMethod(method === "basic" ? "api_token" : "basic")} />;
}

function RtbCredentialForm({ method, reconnecting, onSwitch,connectionId,returnTo }: { connectionId?:string; returnTo?:string; method: "basic" | "api_token"; reconnecting: boolean; onSwitch: () => void }) {
  const [state, action, pending] = useActionState(connectRtbHouse, null);
  return <form action={action} className="space-y-5">
    {connectionId?<input type="hidden" name="connectionId" value={connectionId}/>:null}
    {returnTo?<input type="hidden" name="return" value={returnTo}/>:null}
    <input type="hidden" name="authMethod" value={method} />
    {method === "basic" ? <>
      <div className="space-y-2">
        <label htmlFor="rtb-email" className={fieldLabel}>Email</label>
        <Input id="rtb-email" name="email" type="email" autoComplete="section-rtb username" autoCapitalize="none" spellCheck={false} required maxLength={254}
          placeholder="Your RTB House email" aria-describedby={state ? "rtb-error" : undefined} aria-invalid={Boolean(state)} className={fieldInput} />
      </div>
      <div className="space-y-2">
        <label htmlFor="rtb-password" className={fieldLabel}>Password</label>
        <Input id="rtb-password" name="password" type="password" autoComplete="section-rtb current-password" required maxLength={4096}
          placeholder="Your RTB House password" aria-describedby={state ? "rtb-error" : "rtb-help"} aria-invalid={Boolean(state)} className={fieldInput} />
      </div>
    </> : <div className="space-y-2">
      <label htmlFor="rtb-token" className={fieldLabel}>API token</label>
      <Input id="rtb-token" name="token" type="password" autoComplete="off" spellCheck={false} required minLength={43} maxLength={43}
        placeholder="Paste your RTB House token" aria-describedby={state ? "rtb-error" : "rtb-help"} aria-invalid={Boolean(state)} className={fieldInput} />
      <p className="text-note text-muted-foreground">Create a dedicated token in <a href="https://panel.rtbhouse.com/user/api-tokens" target="_blank" rel="noreferrer" className="doc-link">RTB House → API Tokens ↗</a>, then paste it here.</p>
    </div>}
    <p id="rtb-help" className="text-note text-faint">Your {method === "basic" ? "credentials are" : "token is"} stored encrypted. You choose which advertisers to connect next.</p>
    {state ? <FieldError id="rtb-error">{state.error}</FieldError> : null}
    {reconnecting ? <p className="text-note text-muted-foreground">This reconnects only the selected RTB House connection. Other connections stay unchanged. Selected advertisers are kept if they are still accessible.</p> : null}
    <Button type="submit" variant="brand" size="lg" disabled={pending} className="h-12 w-full sm:h-11">{pending ? "Checking your accounts…" : "Continue"}</Button>
    <div className="text-note text-center text-faint">
      {method === "basic" ? <p className="mb-1">Two-factor authentication enabled?</p> : null}
      <button type="button" onClick={onSwitch} disabled={pending} className="doc-link disabled:opacity-45">
        {method === "basic" ? "Use an API token instead" : "Use email and password"}
      </button>
    </div>
  </form>;
}
