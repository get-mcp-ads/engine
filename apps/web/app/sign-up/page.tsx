import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { SignUpForm } from "@/components/auth/credentials-form";
import { Button } from "@/components/ui/button";
import { auth, safeRedirect } from "@/lib/auth";
import { signUpAllowance } from "@/lib/auth/registration";

export const metadata: Metadata = {
  title: "Create account",
  robots: { index: false, follow: false },
};

export default async function SignUpPage({ searchParams }: { searchParams: Promise<{ redirect_url?: string }> }) {
  const { redirect_url } = await searchParams;
  const target = safeRedirect(redirect_url);
  if ((await auth()).userId) redirect(target);
  const allowance = await signUpAllowance(target);
  const signInHref = allowance.mode === "first" ? null : `/sign-in?redirect_url=${encodeURIComponent(target)}`;
  return (
    <AuthShell statement="Your ad accounts, in your assistant." note="Connect your ad platforms once, then use them from any MCP client.">
      <div className="flex flex-col gap-2.5">
        <h1 className="type-form-title text-balance">{allowance.mode === "first" ? "Create the owner account" : "Create an account"}</h1>
        <p className="text-body text-pretty text-muted-foreground">
          {allowance.mode === "first"
            ? "This is the first account on this server. It owns the organization and can invite the rest of the team."
            : allowance.mode === "closed"
              ? "Registration is closed on this server. Ask its owner for an invitation."
              : "Choose a password for this server. Nothing is sent by email."}
        </p>
      </div>
      {allowance.mode === "closed" ? (
        <Button variant="outline" size="lg" asChild className="mt-8 w-full">
          <Link href={signInHref ?? "/sign-in"}>Back to sign in</Link>
        </Button>
      ) : (
        <SignUpForm redirectUrl={target} email={allowance.mode === "invite" ? allowance.email : undefined} signInHref={signInHref} />
      )}
    </AuthShell>
  );
}
