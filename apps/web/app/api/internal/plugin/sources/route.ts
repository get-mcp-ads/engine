import { readPluginToken } from "@/lib/chatgpt-plugin";
import { disconnectSource } from "@/lib/disconnect-source";
import { sourceScope } from "@/lib/source-owner";
import type { PlatformId } from "@/lib/platforms";
import { workspaceFor } from "@/lib/workspace";

export const runtime = "nodejs";
export const maxDuration = 30;

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  let token: unknown;
  try { token = (await request.json() as { token?: unknown }).token; } catch { return reply({ ok: false, error: "Invalid request." }, 400); }
  const claim = readPluginToken(typeof token === "string" ? token : null, "disconnect-source");
  if (!claim || !claim.platform) return reply({ ok: false, error: "This request expired. Try again from ChatGPT." }, 401);
  const workspace = await workspaceFor(claim.userId, null, claim.orgId, undefined, "", true);
  if (!workspace) return reply({ ok: false, error: "You no longer have access to this organisation." }, 403);
  const scope = sourceScope(workspace);
  if (!scope) return reply({ ok: false, error: "Your role cannot disconnect a source in this workspace." }, 403);
  try {
    const removed = await disconnectSource(workspace, claim.platform as PlatformId, claim.connectionId, scope.all ? undefined : scope.userId);
    if (!scope.all && !removed.length) return reply({ ok: false, error: "Only the person who connected this login, an owner or an admin can disconnect it." }, 403);
    return reply({ ok: true, removed });
  } catch (error) {
    console.error("[plugin-sources]", error);
    return reply({ ok: false, error: "Something went wrong. Nothing was removed." }, 500);
  }
}
