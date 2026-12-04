"use server";
import { auth } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { disconnectSource } from "@/lib/disconnect-source";
import { sourceScope } from "@/lib/source-owner";
import type { PlatformId } from "@/lib/platforms";
import { requireWorkspace } from "@/lib/workspace";
import { applySelection, SelectionError, type SelectionState } from "@/lib/account-selection";

export type { SelectionState } from "@/lib/account-selection";

export async function saveSelection(
  _previous: SelectionState,
  formData: FormData,
): Promise<SelectionState> {
  await auth.protect();
  const workspace = await requireWorkspace();

  if (!sourceScope(workspace)) {
    return { ok: false, error: "Your role cannot change which accounts are reachable." };
  }

  if (shownWorkspace(formData, workspace.workspaceId) !== workspace.workspaceId) {
    return { ok: false, error: "You switched workspace since this screen opened. Refresh Sources and choose again. Nothing was changed." };
  }

  try {
    return await applySelection(workspace, String(formData.get("platform") ?? ""), formData.getAll("account").map(String), { confirmed: formData.get("confirm") === "1", quoteToken: String(formData.get("quoteToken") ?? ""), channel: "dashboard", perWorkspace: true, workspaceId: shownWorkspace(formData, workspace.workspaceId) });
  } catch (error) {
    if (error instanceof SelectionError) return { ok: false, error: error.message };
    console.error("[selection]", error);
    return { ok: false, error: "The account selection could not be confirmed. Refresh Sources before trying again." };
  }
}

export type DisconnectState = { ok: true; message: string } | { ok: false; error: string } | null;

export async function disconnectAction(
  _previous: DisconnectState,
  formData: FormData,
): Promise<DisconnectState> {
  try {
    await auth.protect();

    const workspace = await requireWorkspace();
    const scope = sourceScope(workspace);
    if (!scope) {
      return { ok: false, error: "Your role cannot disconnect a platform." };
    }

    const platform = String(formData.get("platform") ?? "") as PlatformId;
    if (!platform) return { ok: false, error: "No platform was given." };

    const connectionId = String(formData.get("connectionId") ?? "") || undefined;
    if(connectionId && !/^[0-9a-f-]{36}$/i.test(connectionId)) return {ok:false,error:"Invalid connection."};
    const removed = await disconnectSource(workspace, platform, connectionId, scope.all ? undefined : scope.userId);
    if (!scope.all && !removed.length) return { ok: false, error: "Only the person who connected this login, an owner or an admin can disconnect it." };

    revalidatePath("/dashboard", "layout");
    return { ok: true, message: "Disconnected. Our stored token is deleted." };
  } catch (error) {
    console.error("[disconnect]", error);
    return { ok: false, error: "Something went wrong. Try again." };
  }
}

function shownWorkspace(formData: FormData, active: string): string {
  const shown = formData.get("workspace");
  return typeof shown === "string" && shown ? shown : active;
}
