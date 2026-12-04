"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { safeRedirect } from "./index";
import { MIN_PASSWORD_LENGTH, hashPassword, verifyPassword } from "./password";
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions } from "./session";
import { signUpAllowance } from "./registration";
import { createLocalUser, findLocalUserByEmail, normalizeEmail } from "./users";

export type AuthFormState = { error: string; email?: string; name?: string } | null;

const DECOY_HASH = "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function startSession(userId: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, createSessionToken(userId), sessionCookieOptions());
}

export async function signInAction(_previous: AuthFormState, form: FormData): Promise<AuthFormState> {
  const email = normalizeEmail(String(form.get("email") ?? ""));
  const password = String(form.get("password") ?? "");
  const returnTo = safeRedirect(String(form.get("redirect_url") ?? ""));
  if (!email || !password) return { error: "Enter your email and password.", email };
  const user = await findLocalUserByEmail(email);
  const valid = await verifyPassword(password, user?.passwordHash ?? DECOY_HASH);
  if (!user || !valid) return { error: "That email and password do not match an account.", email };
  await startSession(user.id);
  redirect(returnTo);
}

export async function signUpAction(_previous: AuthFormState, form: FormData): Promise<AuthFormState> {
  const email = normalizeEmail(String(form.get("email") ?? ""));
  const name = String(form.get("name") ?? "").trim().slice(0, 120);
  const password = String(form.get("password") ?? "");
  const returnTo = safeRedirect(String(form.get("redirect_url") ?? ""));
  if (!EMAIL.test(email) || email.length > 254) return { error: "Enter a valid email address.", email, name };
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`, email, name };
  }
  if (password.length > 1024) return { error: "That password is too long.", email, name };

  const allowance = await signUpAllowance(returnTo);
  if (allowance.mode === "closed") return { error: "Registration is closed on this server.", email, name };
  if (allowance.mode === "invite" && allowance.email !== email) {
    return { error: `This invitation was sent to ${allowance.email}. Register with that address.`, email, name };
  }

  const created = await createLocalUser(
    { email, name: name || null, passwordHash: await hashPassword(password) },
    { onlyIfFirst: allowance.mode === "first" },
  );
  if (!created) {
    return allowance.mode === "first"
      ? { error: "The owner account already exists. Sign in instead.", email, name }
      : { error: "An account with this email already exists. Sign in instead.", email, name };
  }
  await startSession(created.id);
  redirect(returnTo);
}

export async function signOutAction(form?: FormData): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  const target = safeRedirect(form?.get("redirect_url")?.toString(), "");
  redirect(target ? `/sign-in?redirect_url=${encodeURIComponent(target)}` : "/sign-in");
}
