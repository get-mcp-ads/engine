"use server";

import { recordAudit } from "@get-mcp-ads/db/audit";
import { workspaceSql } from "@/lib/workspace-db";
import { auth } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { checkRtbHouse, rtbCredential } from "@/lib/sources/credentials";
import { saveConnection } from "@/lib/connections";
import { sourceScope } from "@/lib/source-owner";
import { requireWorkspace } from "@/lib/workspace";
import { pluginReturn, pluginReturnUrl } from "@/lib/chatgpt-plugin";

export type RtbConnectState = { error: string } | null;

export async function connectRtbHouse(_previous: RtbConnectState, form: FormData): Promise<RtbConnectState> {
  await auth.protect();
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  if (!scope) return { error: "Your role cannot connect a source in this workspace." };
  const owner = scope.all ? undefined : scope.userId;
  const parsed = rtbCredential(form);
  if ("error" in parsed) return { error: parsed.error };
  const checked = await checkRtbHouse(workspace.orgId, parsed.method, parsed.credential, String(form.get("connectionId") ?? ""), owner);
  if (!checked.ok) {
    return { error: checked.error };
  }
  try {
    await saveConnection(workspace.orgId, "rtb_house", checked.tokens, checked.available, checked.connectionId, undefined, { userId: workspace.userId, scoped: Boolean(owner) });
    await recordAudit(workspaceSql, { orgId: workspace.orgId, workspaceId: workspace.workspaceId, userId: workspace.userId, action: "platform.connected", platform: "rtb_house", after: { connected: true } });
  } catch {
    return { error: "Connection could not be saved. Try again." };
  }
  revalidatePath("/dashboard", "layout");
  const back = pluginReturn(form.get("return"));
  if (back) redirect(pluginReturnUrl(back, { connection: "ok", platform: "rtb_house", accounts: String(checked.available.length) }));
  redirect("/dashboard/sources?source=rtb_house");
}
