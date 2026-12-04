import { readPluginToken } from "@/lib/chatgpt-plugin";
import { workspaceFor } from "@/lib/workspace";
import { applyWorkspaceChange, workspaceChange, WorkspaceAdminError } from "@/lib/workspace-admin";

export const runtime = "nodejs";
export const maxDuration = 30;

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const neutral = (message: string) =>
  /enterprise/i.test(message) ? "This is not included in this organisation's current Get MCP Ads plan."
    : message.replace(/\bworkspaces\b/g, "clients").replace(/\bworkspace\b/g, "client").replace(/\bWorkspace\b/g, "Client");

export async function POST(request: Request) {
  let token: unknown;
  try { token = (await request.json() as { token?: unknown }).token; } catch { return reply({ ok: false, error: "Invalid request." }, 400); }
  const claim = readPluginToken(typeof token === "string" ? token : null, "workspace-change");
  if (!claim) return reply({ ok: false, error: "This request expired. Try again from ChatGPT." }, 401);
  const parsed = workspaceChange.safeParse(claim.change);
  if (!parsed.success) return reply({ ok: false, error: "Check the change and try again." }, 400);
  const actor = await workspaceFor(claim.userId, null, claim.orgId, undefined, "", true);
  if (!actor) return reply({ ok: false, error: "You no longer have access to this organisation." }, 403);
  try {
    const { id } = await applyWorkspaceChange(actor, parsed.data);
    return reply({ ok: true, action: parsed.data.action, workspaceId: id });
  } catch (error) {
    if (error instanceof WorkspaceAdminError) return reply({ ok: false, error: neutral(error.message) }, 409);
    console.error("[plugin-workspaces]", error);
    return reply({ ok: false, error: "This change could not be saved. Nothing was changed." }, 500);
  }
}
