"use server";

import { auth } from "@/lib/auth";
import { AppsFlyerError } from "@get-mcp-ads/db/appsflyer";
import { recordAudit } from "@get-mcp-ads/db/audit";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { pluginReturn, pluginReturnUrl } from "@/lib/chatgpt-plugin";
import { saveConnection } from "@/lib/connections";
import { sourceScope } from "@/lib/source-owner";
import { appsFlyerTokenProblem, checkAppsFlyer } from "@/lib/sources/credentials";
import { requireWorkspace } from "@/lib/workspace";
import { workspaceSql } from "@/lib/workspace-db";

export type AppsFlyerConnectState = { error: string } | null;

export async function connectAppsFlyer(_previous: AppsFlyerConnectState, form: FormData): Promise<AppsFlyerConnectState> {
  await auth.protect();
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  if (!scope) return { error: "Your role cannot connect a source in this workspace." };
  const owner = scope.all ? undefined : scope.userId;
  const token = String(form.get("token") ?? "").trim();
  const mcpToken = String(form.get("mcpToken") ?? "").trim();
  const problem = appsFlyerTokenProblem(token, mcpToken);
  if (problem) return { error: problem };
  const checked = await checkAppsFlyer(workspace.orgId, token, mcpToken, String(form.get("connectionId") ?? ""), owner);
  if (!checked.ok) {
    return { error: checked.error };
  }
  try {
    await saveConnection(workspace.orgId, "appsflyer", checked.tokens, checked.available, checked.connectionId, undefined, { userId: workspace.userId, scoped: Boolean(owner) });
    await recordAudit(workspaceSql, { orgId: workspace.orgId, workspaceId: workspace.workspaceId, userId: workspace.userId, action: "platform.connected", platform: "appsflyer", after: { connected: true } });
  } catch (error) {
    return { error: error instanceof AppsFlyerError ? error.message : "AppsFlyer could not be connected. Try again." };
  }
  revalidatePath("/dashboard", "layout");
  const back = pluginReturn(form.get("return"));
  if (back) redirect(pluginReturnUrl(back, { connection: "ok", platform: "appsflyer", accounts: String(checked.available.length) }));
  redirect("/dashboard/sources?source=appsflyer");
}
