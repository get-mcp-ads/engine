import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { SignInForm } from "@/components/auth/credentials-form";
import { auth, safeRedirect } from "@/lib/auth";
import { signUpAllowance } from "@/lib/auth/registration";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ redirect_url?: string }> }) {
  const { redirect_url } = await searchParams;
  const target = safeRedirect(redirect_url);
  if ((await auth()).userId) redirect(target);
  const allowance = await signUpAllowance(target);
  if (allowance.mode === "first") redirect("/sign-up");
  const signUpHref = allowance.mode === "closed" ? null : `/sign-up?redirect_url=${encodeURIComponent(target)}`;
  return (
    <AuthShell statement="Your ad accounts, in your assistant." note="Connect your ad platforms once, then use them from any MCP client.">
      <div className="flex flex-col gap-2.5">
        <h1 className="type-form-title text-balance">Sign in</h1>
        <p className="text-body text-pretty text-muted-foreground">Use the email and password of your account on this server.</p>
      </div>
      <SignInForm redirectUrl={target} signUpHref={signUpHref} />
    </AuthShell>
  );
}
