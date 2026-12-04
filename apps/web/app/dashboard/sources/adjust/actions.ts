"use server";

import { auth } from "@/lib/auth";
import { AdjustError } from "@get-mcp-ads/db/adjust";
import { recordAudit } from "@get-mcp-ads/db/audit";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { pluginReturn, pluginReturnUrl } from "@/lib/chatgpt-plugin";
import { saveConnection } from "@/lib/connections";
import { sourceScope } from "@/lib/source-owner";
import { adjustTokenProblem, checkAdjust } from "@/lib/sources/credentials";
import { requireWorkspace } from "@/lib/workspace";
import { workspaceSql } from "@/lib/workspace-db";

export type AdjustConnectState = { error: string } | null;

export async function connectAdjust(_previous: AdjustConnectState, form: FormData): Promise<AdjustConnectState> {
  await auth.protect();
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  if (!scope) return { error: "Your role cannot connect a source in this workspace." };
  const owner = scope.all ? undefined : scope.userId;
  const token = String(form.get("token") ?? "").trim();
  const problem = adjustTokenProblem(token);
  if (problem) return { error: problem };
  const checked = await checkAdjust(workspace.orgId, token, String(form.get("connectionId") ?? ""), owner);
  if (!checked.ok) {
    return { error: checked.error };
  }
  const environment = checked.tokens.raw.environment;
  try {
    await saveConnection(workspace.orgId, "adjust", checked.tokens, checked.available, checked.connectionId, undefined, { userId: workspace.userId, scoped: Boolean(owner) });
    await recordAudit(workspaceSql, { orgId: workspace.orgId, workspaceId: workspace.workspaceId, userId: workspace.userId, action: "platform.connected", platform: "adjust", after: { connected: true, environment } });
  } catch (error) {
    return { error: error instanceof AdjustError ? error.message : "Adjust could not be connected. Try again." };
  }
  revalidatePath("/dashboard", "layout");
  const back = pluginReturn(form.get("return"));
  if (back) redirect(pluginReturnUrl(back, { connection: "ok", platform: "adjust", accounts: String(checked.available.length) }));
  redirect("/dashboard/sources?source=adjust");
}
