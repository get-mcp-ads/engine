import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { PATH_HEADER } from "./paths";
import { findLocalUserById } from "./users";
import { SESSION_COOKIE, readSessionToken } from "./session";

export { PATH_HEADER };

export type AuthState = { userId: string | null };

export type SessionUser = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  primaryEmailAddress: { emailAddress: string } | null;
  emailAddresses: { emailAddress: string }[];
  imageUrl: string;
  hasImage: boolean;
};

export function safeRedirect(target: string | null | undefined, fallback = "/dashboard"): string {
  if (!target || !target.startsWith("/") || target.startsWith("//") || target.startsWith("/\\")) return fallback;
  return target;
}

export function signInUrl(returnTo?: string | null): string {
  const target = safeRedirect(returnTo, "");
  return target ? `/sign-in?redirect_url=${encodeURIComponent(target)}` : "/sign-in";
}

async function readAuth(): Promise<AuthState> {
  const store = await cookies();
  return { userId: readSessionToken(store.get(SESSION_COOKIE)?.value) };
}

async function protect(): Promise<{ userId: string }> {
  const state = await readAuth();
  if (state.userId) return { userId: state.userId };
  const path = (await headers()).get(PATH_HEADER);
  redirect(signInUrl(path));
}

export const auth = Object.assign(readAuth, { protect });

export async function currentUser(): Promise<SessionUser | null> {
  const { userId } = await readAuth();
  if (!userId) return null;
  const user = await findLocalUserById(userId);
  if (!user) return null;
  const name = user.name?.trim() || null;
  return {
    id: user.id,
    firstName: name,
    lastName: null,
    fullName: name,
    primaryEmailAddress: { emailAddress: user.email },
    emailAddresses: [{ emailAddress: user.email }],
    imageUrl: "",
    hasImage: false,
  };
}
