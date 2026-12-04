"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { RelayKeyError, createRelayKey, revokeRelayKey } from "@/lib/relay-keys";
import { workspaceSql } from "@/lib/workspace-db";
import { requireWorkspace } from "@/lib/workspace";

export type CreateRelayKeyState =
  | { ok: true; secret: string; endpoint: string; id: string }
  | { ok: false; error: string }
  | null;

export type RevokeRelayKeyState = { ok: true } | { ok: false; error: string } | null;

export async function createRelayKeyAction(_previous: CreateRelayKeyState, _form: FormData): Promise<CreateRelayKeyState> {
  await auth.protect();
  const workspace = await requireWorkspace();
  try {
    const key = await createRelayKey(workspaceSql, { orgId: workspace.orgId, userId: workspace.userId });
    revalidatePath("/dashboard/cloud");
    return { ok: true, secret: key.secret, endpoint: key.endpoint, id: key.id };
  } catch (error) {
    if (error instanceof RelayKeyError) return { ok: false, error: error.message };
    console.error("[relay-key]", error);
    return { ok: false, error: "The key could not be created. Try again." };
  }
}

export async function revokeRelayKeyAction(_previous: RevokeRelayKeyState, form: FormData): Promise<RevokeRelayKeyState> {
  await auth.protect();
  const workspace = await requireWorkspace();
  try {
    const revoked = await revokeRelayKey(workspaceSql, { orgId: workspace.orgId, userId: workspace.userId, id: String(form.get("id") ?? "") });
    if (!revoked) return { ok: false, error: "This key is already revoked or does not exist." };
    revalidatePath("/dashboard/cloud");
    return { ok: true };
  } catch (error) {
    console.error("[relay-key]", error);
    return { ok: false, error: "The key could not be revoked. Try again." };
  }
}
