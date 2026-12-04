import { decryptToken } from "@get-mcp-ads/db/crypto";

export const CHATGPT_RETURN_VALUE = "chatgpt";
export const CLOSE_RETURN_VALUE = "close";
export type PluginReturn = typeof CHATGPT_RETURN_VALUE | typeof CLOSE_RETURN_VALUE;

export function pluginReturn(value: unknown): PluginReturn | null {
  return value === CHATGPT_RETURN_VALUE || value === CLOSE_RETURN_VALUE ? value : null;
}

export function pluginReturnUrl(back: PluginReturn, params: Record<string, string>): string {
  if (back === CLOSE_RETURN_VALUE) return `/oauth/done?${new URLSearchParams(params)}`;
  return `/chatgpt/connected?${new URLSearchParams(params)}`;
}

export type PluginClaim = {
  v: 1;
  purpose: "handoff" | "select-accounts" | "invite-member" | "workspace-change" | "disconnect-source";
  orgId: string;
  userId: string;
  exp: number;
  workspaceId?: string;
  to?: "connect" | "sources" | "path";
  path?: string;
  platform?: string;
  connectionId?: string;
  accountIds?: string[];
  invite?: { email: string; role: "member" | "admin"; workspaceIds?: string[]; permission?: "read" | "write" };
  change?: unknown;
  finish?: "close";
};

const MAX_AGE = { handoff: 15 * 60_000, "select-accounts": 2 * 60_000, "invite-member": 2 * 60_000, "workspace-change": 2 * 60_000, "disconnect-source": 2 * 60_000 } as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PARTNER_FIELDS = ["via", "partner", "redeemed", "returnTo", "state", "attempt"];

export function readPluginToken(token: string | null | undefined, purpose: PluginClaim["purpose"], now = Date.now()): PluginClaim | null {
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  if (!token || !key || token.length > 4096) return null;
  let claim: PluginClaim;
  try { claim = JSON.parse(decryptToken(token, key)) as PluginClaim; } catch { return null; }
  if (!claim || claim.v !== 1 || claim.purpose !== purpose) return null;
  if (PARTNER_FIELDS.some((field) => field in claim)) return null;
  if (!uuid.test(String(claim.orgId)) || !uuid.test(String(claim.userId))) return null;
  if (claim.workspaceId !== undefined && !uuid.test(String(claim.workspaceId))) return null;
  if (claim.connectionId !== undefined && !uuid.test(String(claim.connectionId))) return null;
  if (claim.invite?.workspaceIds?.some((id) => !uuid.test(String(id)))) return null;
  if (claim.finish !== undefined && (claim.finish !== "close" || purpose !== "handoff")) return null;
  if (claim.to === "path" && !safeHandoffPath(claim.path)) return null;
  if (!Number.isFinite(claim.exp) || claim.exp < now || claim.exp > now + MAX_AGE[purpose]) return null;
  return claim;
}

const HANDOFF_PATHS = ["/launcher/connect", "/dashboard/exports", "/dashboard/sources"];
export function safeHandoffPath(path: unknown): path is string {
  if (typeof path !== "string" || path.length > 512 || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return false;
  return HANDOFF_PATHS.some((p) => path === p || path.startsWith(`${p}?`) || path.startsWith(`${p}/`));
}
