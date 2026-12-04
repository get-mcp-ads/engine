"use server";

import { currentUser } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { acceptInvitation } from "@/lib/team";
import { provisionUser, setActiveWorkspace } from "@/lib/workspace";

export type AcceptState = { ok: false; error: string } | null;

export async function acceptInviteAction(
  _previous: AcceptState,
  form: FormData,
): Promise<AcceptState> {
  const token = String(form.get("token") ?? "");
  const user = await currentUser();
  if (!user) return { ok: false, error: "Your session expired. Sign in again to accept." };

  const email =
    user.primaryEmailAddress?.emailAddress ?? user.emailAddresses[0]?.emailAddress ?? null;

  const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim()
    || email?.split("@")[0] || "Nouvelle organisation";
  const userId = await provisionUser(user.id, email, name);

  const result = await acceptInvitation(token, { userId, email });
  if ("error" in result) return { ok: false, error: result.error };

  await setActiveWorkspace(userId, result.orgId);
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard");
}
