"use server";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace, listClientWorkspaces } from "@/lib/workspace";
import { applyWorkspaceChange, workspaceChange } from "@/lib/workspace-admin";
export type WorkspaceFormState = { error?: string; message?: string } | null;
export async function workspaceAction(
  _state: WorkspaceFormState,
  form: FormData,
): Promise<WorkspaceFormState> {
  try {
    const actor = await requireWorkspace();
    const action = String(form.get("action"));
    let id =
      action === "create"
        ? crypto.randomUUID()
        : z.string().guid().parse(form.get("workspaceId"));
    if (action === "switch") {
      if (
        !(await listClientWorkspaces(actor.orgId, actor.userId)).some(
          (w) => w.id === id,
        )
      )
        throw new Error("This workspace is unavailable.");
    } else {
      const change = workspaceChange.parse(
        action === "create" ? { action, name: form.get("name") }
        : action === "rename" ? { action, workspaceId: id, name: form.get("name") }
        : action === "archive" ? { action, workspaceId: id }
        : action === "move_accounts" ? { action, workspaceId: id, accounts: JSON.parse(String(form.get("accounts") ?? "[]")) }
        : action === "assign" ? { action, workspaceId: id, platform: form.get("platform"), accountId: form.get("accountId") }
        : action === "grant" ? { action, workspaceId: id, userId: form.get("userId"), permission: form.get("permission") }
        : { action },
      );
      id = (await applyWorkspaceChange(actor, change)).id;
    }
    if (action === "switch" || action === "create") {
      (await cookies()).set("gma_workspace", id, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 31536000,
      });
    }
    revalidatePath("/dashboard", "layout");
    return { message: "Saved." };
  } catch (e) {
    return {
      error:
        e instanceof z.ZodError
          ? "Check the form fields."
          : e instanceof Error
            ? e.message
            : "Could not save this change.",
    };
  }
}
