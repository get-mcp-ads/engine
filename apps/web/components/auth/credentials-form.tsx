"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { signInAction, signUpAction, type AuthFormState } from "@/lib/auth/actions";

export function SignInForm({ redirectUrl, signUpHref }: { redirectUrl: string; signUpHref: string | null }) {
  const [state, action, pending] = useActionState<AuthFormState, FormData>(signInAction, null);
  return (
    <form action={action} className="mt-7 space-y-5" aria-busy={pending}>
      <input type="hidden" name="redirect_url" value={redirectUrl} />
      <EmailField defaultValue={state?.email} invalid={Boolean(state)} />
      <PasswordField autoComplete="current-password" invalid={Boolean(state)} />
      {state ? <p id="auth-error" role="alert" className="text-note text-destructive">{state.error}</p> : null}
      <Button type="submit" size="lg" disabled={pending} className="w-full">{pending ? "Signing in" : "Sign in"}</Button>
      {signUpHref ? (
        <p className="text-note text-center text-muted-foreground">
          No account yet?{" "}
          <Link href={signUpHref} className="text-foreground underline underline-offset-4">Create one</Link>
        </p>
      ) : null}
    </form>
  );
}

export function SignUpForm({ redirectUrl, email, signInHref }: { redirectUrl: string; email?: string; signInHref: string | null }) {
  const [state, action, pending] = useActionState<AuthFormState, FormData>(signUpAction, null);
  return (
    <form action={action} className="mt-7 space-y-5" aria-busy={pending}>
      <input type="hidden" name="redirect_url" value={redirectUrl} />
      <div className="space-y-2">
        <label htmlFor="auth-name" className="text-body font-medium">Name</label>
        <Input id="auth-name" name="name" autoComplete="name" maxLength={120} defaultValue={state?.name} className="h-11" />
      </div>
      <EmailField defaultValue={state?.email ?? email} invalid={Boolean(state)} readOnly={Boolean(email)} />
      <PasswordField autoComplete="new-password" invalid={Boolean(state)} hint="At least 10 characters." />
      {state ? <p id="auth-error" role="alert" className="text-note text-destructive">{state.error}</p> : null}
      <Button type="submit" size="lg" disabled={pending} className="w-full">{pending ? "Creating the account" : "Create account"}</Button>
      {signInHref ? (
        <p className="text-note text-center text-muted-foreground">
          Already registered?{" "}
          <Link href={signInHref} className="text-foreground underline underline-offset-4">Sign in</Link>
        </p>
      ) : null}
    </form>
  );
}

function EmailField({ defaultValue, invalid, readOnly }: { defaultValue?: string; invalid: boolean; readOnly?: boolean }) {
  return (
    <div className="space-y-2">
      <label htmlFor="auth-email" className="text-body font-medium">Email</label>
      <Input id="auth-email" name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required
        maxLength={254} defaultValue={defaultValue} readOnly={readOnly} className="h-11"
        aria-invalid={invalid} aria-describedby={invalid ? "auth-error" : undefined} />
    </div>
  );
}

function PasswordField({ autoComplete, invalid, hint }: { autoComplete: string; invalid: boolean; hint?: string }) {
  return (
    <div className="space-y-2">
      <label htmlFor="auth-password" className="text-body font-medium">Password</label>
      <Input id="auth-password" name="password" type="password" autoComplete={autoComplete} required maxLength={1024} className="h-11"
        aria-invalid={invalid} aria-describedby={[hint ? "auth-password-hint" : "", invalid ? "auth-error" : ""].filter(Boolean).join(" ") || undefined} />
      {hint ? <p id="auth-password-hint" className="text-note text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
