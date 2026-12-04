import { readInvitation } from "@/lib/team";
import { hasLocalUsers, registrationEnabled } from "./users";

export type SignUpAllowance = { mode: "first" } | { mode: "open" } | { mode: "invite"; email: string } | { mode: "closed" };

export function inviteTokenFrom(returnTo: string | null | undefined): string | null {
  const match = /^\/invite\/([^/?#]+)/.exec(returnTo ?? "");
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export async function signUpAllowance(returnTo: string | null | undefined): Promise<SignUpAllowance> {
  if (!(await hasLocalUsers())) return { mode: "first" };
  if (registrationEnabled()) return { mode: "open" };
  const token = inviteTokenFrom(returnTo);
  if (token) {
    const invitation = await readInvitation(token);
    if (invitation && !invitation.problem) return { mode: "invite", email: invitation.email };
  }
  return { mode: "closed" };
}
