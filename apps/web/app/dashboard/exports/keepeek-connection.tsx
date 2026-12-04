"use client";
import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldError } from "../sources/connect-parts";

type Refusal = { code: string; message: string };
const UNREACHABLE = "The connection could not be completed. Please try again.";
const ON_ADDRESS = new Set(["INSTANCE_INVALID", "INSTANCE_UNREADABLE"]);
const ON_ACCOUNT = new Set(["CREDENTIALS_REFUSED"]);

export function KeepeekConnection({
  firstField,
  onConnected,
  onCancel,
}: {
  firstField: RefObject<HTMLInputElement | null>;
  onConnected: (label: string) => void;
  onCancel?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const address = firstField;
  const password = useRef<HTMLInputElement>(null);
  const onAddress = refusal !== null && ON_ADDRESS.has(refusal.code);
  const onAccount = refusal !== null && ON_ACCOUNT.has(refusal.code);
  useEffect(() => {
    if (onAddress) address.current?.focus();
    else if (onAccount) password.current?.focus();
  }, [refusal, onAddress, onAccount, address]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setRefusal(null);
    try {
      const response = await fetch("/api/launcher-sources/keepeek/connect", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          instance: String(form.get("instance") ?? ""),
          login: String(form.get("login") ?? ""),
          password: String(form.get("password") ?? ""),
        }),
      });
      const body = (await response.json().catch(() => null)) as
        | { connected?: boolean; label?: string; error?: Partial<Refusal> }
        | null;
      if (response.ok && body?.connected) {
        onConnected(body.label ?? "Keepeek");
        return;
      }
      setRefusal({
        code: body?.error?.code ?? (response.status === 401 ? "SIGN_IN" : "FAILED"),
        message:
          body?.error?.message ??
          (response.status === 401 ? "Sign in before connecting your account." : UNREACHABLE),
      });
    } catch {
      setRefusal({ code: "FAILED", message: UNREACHABLE });
    } finally {
      if (password.current) password.current.value = "";
      setBusy(false);
    }
  }

  return (
    <form className="space-y-5" onSubmit={(e) => void submit(e)} aria-busy={busy}>
      <p className="text-note text-muted-foreground">
        Use an API account of your Keepeek, which your Keepeek administrator creates. It needs read
        access and permalinks on the media you want to import.
      </p>
      <div className="space-y-2">
        <Label htmlFor="keepeek-instance">Keepeek address</Label>
        <Input
          ref={address}
          id="keepeek-instance"
          name="instance"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={300}
          placeholder="yourcompany.keepeek.com"
          disabled={busy}
          aria-invalid={onAddress || undefined}
          aria-describedby={onAddress ? "keepeek-instance-error" : "keepeek-instance-help"}
        />
        {onAddress ? (
          <FieldError id="keepeek-instance-error">{refusal.message}</FieldError>
        ) : (
          <p id="keepeek-instance-help" className="text-micro text-faint">
            The address you open Keepeek at, or your company’s own domain for it.
          </p>
        )}
      </div>
      <div className="space-y-2">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="keepeek-login">API login</Label>
            <Input
              id="keepeek-login"
              name="login"
              type="text"
              autoComplete="section-keepeek username"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={200}
              disabled={busy}
              aria-invalid={onAccount || undefined}
              aria-describedby={onAccount ? "keepeek-account-error" : undefined}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="keepeek-password">Password</Label>
            <Input
              ref={password}
              id="keepeek-password"
              name="password"
              type="password"
              autoComplete="section-keepeek current-password"
              required
              maxLength={500}
              disabled={busy}
              aria-invalid={onAccount || undefined}
              aria-describedby={onAccount ? "keepeek-account-error" : "keepeek-secret-help"}
            />
          </div>
        </div>
        {onAccount ? <FieldError id="keepeek-account-error">{refusal.message}</FieldError> : null}
      </div>
      <p id="keepeek-secret-help" className="text-note text-faint">
        The login and password are stored encrypted and the password is never shown again.
      </p>
      {refusal && !onAddress && !onAccount ? (
        <FieldError id="keepeek-error">{refusal.message}</FieldError>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="brand" disabled={busy}>
          {busy ? "Checking your Keepeek…" : "Connect Keepeek"}
        </Button>
        {onCancel ? (
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
