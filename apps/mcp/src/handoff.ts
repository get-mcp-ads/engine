import { appUrl } from "./urls";
import { encryptToken } from "./crypto";
import type { BoundAccount, Env } from "./types";

export const HANDOFF_PATHS = ["/launcher/connect", "/dashboard/exports", "/dashboard/sources"] as const;
const TTL = 15 * 60_000;

export async function handoffLink(env: Env, account: BoundAccount, path: string, workspaceId?: string, now = Date.now()): Promise<string> {
  const base = appUrl(env, "");
  if (base === undefined) return path;
  const allowed = HANDOFF_PATHS.some((p) => path === p || path.startsWith(`${p}?`) || path.startsWith(`${p}/`));
  if (!env.TOKEN_ENCRYPTION_KEY || account.dev || !allowed) return `${base}${path}`;
  const token = await encryptToken(JSON.stringify({ v: 1, purpose: "handoff", to: "path", path, orgId: account.orgId, userId: account.userId, ...(workspaceId ? { workspaceId } : {}), exp: now + TTL }), env.TOKEN_ENCRYPTION_KEY);
  return `${base}/chatgpt/go?t=${encodeURIComponent(token)}`;
}
