import { applySelection, SelectionError } from "@/lib/account-selection";
import { readPluginToken } from "@/lib/chatgpt-plugin";
import { sourceScope } from "@/lib/source-owner";
import { workspaceFor } from "@/lib/workspace";

export const runtime = "nodejs";
export const maxDuration = 30;

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  let token: unknown;
  try { token = (await request.json() as { token?: unknown }).token; } catch { return reply({ ok: false, error: "Invalid request." }, 400); }
  const claim = readPluginToken(typeof token === "string" ? token : null, "select-accounts");
  if (!claim || !claim.platform || !Array.isArray(claim.accountIds) || claim.accountIds.length > 500) return reply({ ok: false, error: "This request expired. Try again from ChatGPT." }, 401);
  const workspace = await workspaceFor(claim.userId, null, claim.orgId, claim.workspaceId, "", true);
  if (!workspace) return reply({ ok: false, error: "You no longer have access to this organisation." }, 403);
  if (!sourceScope(workspace)) return reply({ ok: false, error: "Your role cannot choose ad accounts in this workspace." }, 403);
  try {
    const result = await applySelection(workspace, claim.platform!, claim.accountIds!, { confirmed: false, channel: "plugin", workspaceId: claim.workspaceId });
    if (result && result.ok) return reply({ ok: true });
    return reply({ ok: false, error: result && "error" in result ? result.error : "Nothing was changed." }, 409);
  } catch (error) {
    if (error instanceof SelectionError) return reply({ ok: false, error: error.message }, 409);
    console.error("[plugin-accounts]", error);
    return reply({ ok: false, error: "Something went wrong. Nothing was changed." }, 500);
  }
}
