"use server";
import { auth } from "@/lib/auth";
import { recordAudit } from "@get-mcp-ads/db/audit";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { pluginReturn, pluginReturnUrl } from "@/lib/chatgpt-plugin";
import { saveConnection } from "@/lib/connections";
import { sourceScope } from "@/lib/source-owner";
import { requireWorkspace } from "@/lib/workspace";
import { workspaceSql } from "@/lib/workspace-db";
import { checkOpenAIAds } from "@/lib/sources/credentials";

export type OpenAIAdsConnectState = { error: string } | null;
export async function connectOpenAIAds(_previous: OpenAIAdsConnectState, form: FormData): Promise<OpenAIAdsConnectState> {
  await auth.protect();
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  if (!scope) return { error: "Your role cannot connect a source in this workspace." };
  const owner = scope.all ? undefined : scope.userId;
  const token = String(form.get("token") ?? "").trim();
  const checked = await checkOpenAIAds(workspace.orgId, token, String(form.get("connectionId") ?? ""), owner);
  if (!checked.ok) return { error: checked.error };
  try {
    await saveConnection(workspace.orgId, "openai_ads", checked.tokens, checked.available, checked.connectionId, undefined, { userId: workspace.userId, scoped: Boolean(owner) });
    await recordAudit(workspaceSql, { orgId: workspace.orgId, workspaceId: workspace.workspaceId, userId: workspace.userId, action: "platform.connected", platform: "openai_ads", after: { connected: true, access: "ads-management", writesRequireApproval: true } });
  } catch {
    return { error: "ChatGPT Ads could not be connected. Try again later." };
  }
  revalidatePath("/dashboard", "layout");
  const back = pluginReturn(form.get("return"));
  if (back) redirect(pluginReturnUrl(back, { connection: "ok", platform: "openai_ads", accounts: "1" }));
  redirect("/dashboard/sources?source=openai_ads");
}
