import { effectiveLimits, PLANS, type Plan } from "@get-mcp-ads/db/plans";
import type { Sql } from "./db";
import { decryptToken, encryptToken } from "./crypto";
import { PLATFORM_LABELS, platformLogo } from "./cockpit";
import type { BoundAccount, Env } from "./types";
import { appBaseUrl } from "./urls";

const HANDOFF_TTL = 10 * 60_000;
const SELECTION_TTL = 60_000;

const SOURCES = ["meta_ads", "google_ads", "tiktok_ads", "pinterest_ads", "snapchat_ads", "linkedin_ads", "reddit_ads", "x_ads", "amazon_ads", "apple_ads", "bing_ads", "rtb_house", "ga4", "search_console", "adjust", "appsflyer", "openai_ads"] as const;
export type SourcePlatform = (typeof SOURCES)[number];
export const isSourcePlatform = (value: unknown): value is SourcePlatform => typeof value === "string" && (SOURCES as readonly string[]).includes(value);

function connectable(platform: SourcePlatform, env: Env): boolean {
  if (platform === "openai_ads") return env.ADS_OPENAI_ENABLED === "true";
  if (platform === "reddit_ads") return env.ADS_REDDIT_MCP_ENABLED === "true";
  if (platform === "amazon_ads") return env.ADS_AMAZON_MCP_ENABLED === "true";
  if (platform === "bing_ads") return env.ADS_BING_MCP_ENABLED === "true";
  return true;
}

type Row = Record<string, unknown>;
type Available = { id: string; manager?: boolean; label?: string; name?: string; currency?: string };

export async function memberRole(sql: Sql, account: BoundAccount): Promise<string | null> {
  if (account.dev) return "owner";
  const rows = await sql`SELECT role FROM memberships WHERE org_id::text = ${account.orgId} AND user_id::text = ${account.userId} LIMIT 1` as { role: string }[];
  return rows[0]?.role ?? null;
}

export const canManageSources = (role: string | null) => role === "owner" || role === "admin";

export type SourceAccess = { role: string | null; manage: boolean; visible: Set<string> | null; owner: string | null; workspaces: string[] };

export async function sourceScope(sql: Sql, account: BoundAccount): Promise<SourceAccess> {
  const role = await memberRole(sql, account);
  if (account.dev) return { role, manage: true, visible: null, owner: null, workspaces: [] };
  const granted = (account.workspaces ?? []).map((w) => w.id).concat(!account.workspaces && account.workspaceId ? [account.workspaceId] : []);
  const all = await sql`SELECT id::text AS id FROM workspaces WHERE org_id::text = ${account.orgId} AND archived_at IS NULL` as { id: string }[];
  const fullGrant = all.length > 0 && all.every((w) => granted.includes(w.id));
  if (canManageSources(role) && fullGrant) return { role, manage: true, visible: null, owner: null, workspaces: granted };
  const rows = granted.length
    ? await sql`SELECT platform::text AS platform, account_id FROM workspace_accounts WHERE org_id::text = ${account.orgId} AND workspace_id::text = ANY(${granted}::text[])` as { platform: string; account_id: string }[]
    : [];
  const owner = role === "member" && granted.length && account.userId ? account.userId : null;
  return { role, manage: owner !== null, visible: new Set(rows.map((r) => `${r.platform}|${r.account_id}`)), owner, workspaces: granted };
}

async function planScope(sql: Sql, account: BoundAccount) {
  const rows = await sql`SELECT extra_accounts, extra_seats FROM orgs WHERE id::text = ${account.orgId} LIMIT 1` as { extra_accounts: number; extra_seats: number }[];
  const plan = (PLANS[account.plan as Plan] ? account.plan : "free") as Plan;
  return { plan, limits: effectiveLimits(plan, { accounts: rows[0]?.extra_accounts ?? 0, seats: rows[0]?.extra_seats ?? 0 }) };
}

function createdTime(value: unknown): number {
  const time = value instanceof Date ? value.getTime() : Date.parse(String(value ?? ""));
  return Number.isNaN(time) ? 0 : time;
}

function connectionList(connections: Row[]) {
  return [...connections]
    .sort((a, b) => createdTime(a.created_at) - createdTime(b.created_at) || String(a.id).localeCompare(String(b.id)))
    .map((c, index) => {
      const names = [...new Set((((c.metadata as Row | null)?.available ?? []) as Available[]).slice(0, 2).map((a) => String(a?.label ?? a?.name ?? a?.id ?? "")).filter(Boolean))];
      return {
        id: String(c.id),
        label: (typeof c.label === "string" && c.label.trim()) || names.join(", ") || `Connection ${index + 1}`,
        status: c.status === "active" ? "active" as const : "needs_reconnect" as const,
        accounts: ((c.account_ids ?? []) as unknown[]).length,
      };
    });
}

export async function sourcesOverview(sql: Sql, account: BoundAccount, env: Env) {
  const [access, scope, rows] = await Promise.all([
    sourceScope(sql, account),
    planScope(sql, account),
    sql`SELECT id, platform::text AS platform, status, label, account_ids, metadata, updated_at, created_at, created_by::text AS created_by FROM ad_connections WHERE org_id::text = ${account.orgId} ORDER BY updated_at DESC` as Promise<Row[]>,
  ]);
  const byPlatform = new Map<string, Row[]>();
  for (const row of rows) byPlatform.set(String(row.platform), [...(byPlatform.get(String(row.platform)) ?? []), row]);
  const { role, manage, visible, owner } = access;
  const taken = owner
    ? new Set((await sql`SELECT platform::text AS platform, account_id FROM workspace_accounts WHERE org_id::text = ${account.orgId} AND NOT (workspace_id::text = ANY(${access.workspaces}::text[]))` as { platform: string; account_id: string }[]).map((r) => `${r.platform}|${r.account_id}`))
    : null;
  const sees = (platform: string, id: string) => !visible || visible.has(`${platform}|${id}`);
  let used = 0;
  const ownedBy = (rows: Row[]) => owner ? rows.filter((c) => String(c.created_by ?? "") === owner) : rows;
  const platforms = SOURCES.filter(p => !["openai_ads"].includes(p) || connectable(p, env)).filter((p) => owner ? connectable(p, env) || ownedBy(byPlatform.get(p) ?? []).length > 0 || [...(visible ?? [])].some((key) => key.startsWith(`${p}|`)) : manage ? connectable(p, env) || byPlatform.has(p) : [...(visible ?? [])].some((key) => key.startsWith(`${p}|`))).map((platform) => {
    const all = byPlatform.get(platform) ?? [];
    const connections = ownedBy(all);
    const active = all.filter((c) => c.status === "active");
    const available = new Map<string, Available>();
    for (const c of active) for (const a of (((c.metadata as Row | null)?.available ?? []) as Available[])) if (a?.id) available.set(String(a.id), a);
    const chosen = new Set(active.flatMap((c) => ((c.account_ids ?? []) as string[]).map(String)));
    if (owner) {
      const reachable = new Set(connections.filter((c) => c.status === "active").flatMap((c) => (((c.metadata as Row | null)?.available ?? []) as Available[]).map((a) => String(a?.id ?? ""))));
      for (const id of [...available.keys()]) if (!sees(platform, id) && !(reachable.has(id) && !taken?.has(`${platform}|${id}`))) available.delete(id);
    } else if (!manage) {
      for (const id of [...available.keys()]) if (!sees(platform, id)) available.delete(id);
      for (const id of [...available.keys()]) if (!chosen.has(id)) available.delete(id);
    }
    const selected = new Set([...chosen].filter((id) => available.has(id)));
    used += selected.size;
    const status = connections.some((c) => c.status === "active") || (owner !== null && selected.size > 0) ? "connected" : connections.length ? "needs_reconnect" : "not_connected";
    return {
      platform,
      label: PLATFORM_LABELS[platform] ?? platform,
      logoUrl: platformLogo(platform, env),
      status,
      connectable: manage && connectable(platform, env),
      ...(manage && status === "needs_reconnect" ? { connectionId: String(connections[0].id) } : {}),
      ...(manage ? { connections: connectionList(connections) } : {}),
      accounts: [...available.values()].map((a) => ({
        id: String(a.id),
        name: String(a.label ?? a.name ?? a.id).slice(0, 200),
        currency: typeof a.currency === "string" ? a.currency : null,
        selected: selected.has(String(a.id)),
        manager: Boolean(a.manager),
      })),
      selectedCount: selected.size,
    };
  });
  return {
    canManage: manage,
    role,
    plan: { id: scope.plan, label: PLANS[scope.plan].label },
    accounts: { used, limit: scope.limits.adAccounts },
    platforms,
  };
}

function appBase(env: Env) {
  return appBaseUrl(env);
}

export function consentNotice(platform: SourcePlatform): string | null {
  if (platform === "appsflyer") return "Connect AppsFlyer in Get MCP Ads with your API V2 reporting token, then choose the applications to read.";
  if (platform === "adjust") return "Connect Adjust in Get MCP Ads with your reporting API token, then choose the applications to read.";
  return null;
}

export async function connectLink(env: Env, account: BoundAccount, platform: SourcePlatform, connectionId?: string, now = Date.now(), options: { finish?: "close" } = {}) {
  if (["openai_ads"].includes(platform) && !connectable(platform, env)) throw new Error(`${PLATFORM_LABELS[platform]} is not enabled on this deployment.`);
  if (!env.TOKEN_ENCRYPTION_KEY) throw new Error("Connecting from the conversation is unavailable right now. Connect the source from the dashboard.");
  const label = PLATFORM_LABELS[platform] ?? platform;
  const exp = now + HANDOFF_TTL;
  const finish = options.finish === "close" ? { finish: "close" as const } : {};
  const token = await encryptToken(JSON.stringify({ v: 1, purpose: "handoff", to: "connect", orgId: account.orgId, userId: account.userId, platform, ...(connectionId ? { connectionId } : {}), ...finish, exp }), env.TOKEN_ENCRYPTION_KEY);
  const url = `${appBase(env)}/chatgpt/go?t=${encodeURIComponent(token)}${finish.finish ? "&finish=close" : ""}`;
  const notice = finish.finish ? null : consentNotice(platform);
  return { url, platform, label, expiresAt: new Date(exp).toISOString(), ...finish, ...(notice ? { notice } : {}) };
}

export function pickRepair(connections: { id: string; status: string }[], wanted: string | null, reconnect: boolean): { connectionId?: string } | { error: string } {
  if (wanted === null && !reconnect) return {};
  const target = wanted !== null ? connections.find((c) => c.id === wanted) : connections.find((c) => c.status !== "active");
  if (wanted !== null && !target) return { error: "This connection is not one of this organisation's connections for that platform. Call get_sources for the current list." };
  return target ? { connectionId: target.id } : {};
}

export async function repairTarget(sql: Sql, orgId: string, platform: SourcePlatform, wanted: string | null, reconnect: boolean) {
  if (wanted === null && !reconnect) return {};
  const rows = await sql`SELECT id, status, label, account_ids, metadata, created_at FROM ad_connections WHERE org_id::text = ${orgId} AND platform::text = ${platform}` as Row[];
  return pickRepair(connectionList(rows), wanted, reconnect);
}

export type Poster = (url: string, init: RequestInit) => Promise<Response>;

export async function selectAccounts(env: Env, account: BoundAccount, platform: SourcePlatform, accountIds: string[], post: Poster = fetch, now = Date.now(), workspaceId?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (["openai_ads"].includes(platform) && !connectable(platform, env)) return { ok: false, error: `${PLATFORM_LABELS[platform]} is not enabled on this deployment.` };
  if (!env.TOKEN_ENCRYPTION_KEY) return { ok: false, error: "Choosing accounts from the conversation is unavailable right now. Use the dashboard's sources page." };
  const token = await encryptToken(JSON.stringify({ v: 1, purpose: "select-accounts", orgId: account.orgId, userId: account.userId, platform, accountIds: [...new Set(accountIds.map(String))], ...(workspaceId ? { workspaceId } : {}), exp: now + SELECTION_TTL }), env.TOKEN_ENCRYPTION_KEY);
  let response: Response;
  try {
    response = await post(`${appBase(env)}/api/internal/plugin/accounts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
      redirect: "manual",
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    return { ok: false, error: "Get MCP Ads could not save the selection. Nothing was changed. Try again." };
  }
  const body = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
  if (response.ok && body?.ok) return { ok: true };
  return { ok: false, error: body?.error ?? "Nothing was changed. Try again." };
}

export async function disconnectSource(env: Env, account: BoundAccount, platform: SourcePlatform, connectionId: string | undefined, post: Poster = fetch, now = Date.now()): Promise<{ ok: true; removed: { connection_id: string; accounts: number }[] } | { ok: false; error: string }> {
  if (!env.TOKEN_ENCRYPTION_KEY) return { ok: false, error: "Disconnecting from the conversation is unavailable right now. Use the dashboard's sources page." };
  const token = await encryptToken(JSON.stringify({ v: 1, purpose: "disconnect-source", orgId: account.orgId, userId: account.userId, platform, ...(connectionId ? { connectionId } : {}), exp: now + SELECTION_TTL }), env.TOKEN_ENCRYPTION_KEY);
  let response: Response;
  try {
    response = await post(`${appBase(env)}/api/internal/plugin/sources`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }), redirect: "manual", signal: AbortSignal.timeout(25_000),
    });
  } catch {
    return { ok: false, error: "Get MCP Ads could not confirm the disconnection. Call get_sources to see what is still connected, then try again." };
  }
  const body = await response.json().catch(() => null) as { ok?: boolean; error?: string; removed?: { connectionId?: unknown; accounts?: unknown }[] } | null;
  if (response.ok && body?.ok && Array.isArray(body.removed)) {
    return { ok: true, removed: body.removed.map((r) => ({ connection_id: String(r.connectionId), accounts: Number(r.accounts ?? 0) })) };
  }
  return { ok: false, error: body?.error ?? "Nothing was removed. Try again." };
}

export async function teamOverview(sql: Sql, account: BoundAccount) {
  const role = await memberRole(sql, account);
  const members = await sql`SELECT u.id::text AS user_id, u.name, u.email, m.role,
      coalesce((SELECT json_agg(json_build_object('workspaceId', wm.workspace_id::text, 'permission', wm.permission)) FROM workspace_memberships wm
        WHERE wm.org_id = m.org_id AND wm.user_id = m.user_id), '[]'::json) AS grants
    FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.org_id::text = ${account.orgId} ORDER BY (m.role = 'owner') DESC, u.name NULLS LAST LIMIT 200` as Row[];
  const invitations = await sql`SELECT email, role, expires_at FROM invitations WHERE org_id::text = ${account.orgId}
    AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 100` as Row[];
  return {
    canInvite: canManageSources(role),
    role,
    members: members.map((m) => ({ userId: String(m.user_id), name: m.name ? String(m.name).slice(0, 120) : null, email: String(m.email ?? ""), role: String(m.role),
      ...(String(m.role) === "member" ? { workspaces: (Array.isArray(m.grants) ? m.grants : []).map((g: Row) => ({ id: String(g.workspaceId), permission: String(g.permission) })) } : {}) })),
    invitations: invitations.map((i) => ({ email: String(i.email), role: String(i.role), expiresAt: new Date(String(i.expires_at)).toISOString() })),
  };
}

export async function inviteTeammate(env: Env, account: BoundAccount, invite: { email: string; role: "member" | "admin"; workspaceIds?: string[]; permission?: "read" | "write" }, post: Poster = fetch, now = Date.now()): Promise<{ ok: true; email: string; role: string; emailed: boolean; inviteUrl?: string } | { ok: false; error: string }> {
  if (!env.TOKEN_ENCRYPTION_KEY) return { ok: false, error: "Inviting from the conversation is unavailable right now. Use the dashboard's team page." };
  const token = await encryptToken(JSON.stringify({ v: 1, purpose: "invite-member", orgId: account.orgId, userId: account.userId, invite, exp: now + SELECTION_TTL }), env.TOKEN_ENCRYPTION_KEY);
  let response: Response;
  try {
    response = await post(`${appBase(env)}/api/internal/plugin/team`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }), redirect: "manual", signal: AbortSignal.timeout(25_000),
    });
  } catch {
    return { ok: false, error: "The invitation could not be created. Nothing was sent. Try again." };
  }
  const body = await response.json().catch(() => null) as { ok?: boolean; error?: string; email?: string; role?: string; emailed?: boolean; inviteUrl?: string } | null;
  if (response.ok && body?.ok) return { ok: true, email: String(body.email), role: String(body.role), emailed: Boolean(body.emailed), ...(body.inviteUrl ? { inviteUrl: body.inviteUrl } : {}) };
  return { ok: false, error: body?.error ?? "The invitation could not be created. Nothing was sent." };
}

export type WorkspaceChange =
  | { action: "create"; name: string }
  | { action: "rename"; workspaceId: string; name: string }
  | { action: "archive"; workspaceId: string }
  | { action: "move_accounts"; workspaceId: string; accounts: { platform: string; account_id: string; workspace_id: string }[] }
  | { action: "assign"; workspaceId: string; platform: string; accountId: string }
  | { action: "grant"; workspaceId: string; userId: string; permission: "none" | "read" | "write" };

export async function changeWorkspace(env: Env, account: BoundAccount, change: WorkspaceChange, post: Poster = fetch, now = Date.now()): Promise<{ ok: true; action: string; workspaceId: string } | { ok: false; error: string }> {
  if (!env.TOKEN_ENCRYPTION_KEY) return { ok: false, error: "Managing clients from the conversation is unavailable right now. Use the dashboard's workspaces page." };
  const token = await encryptToken(JSON.stringify({ v: 1, purpose: "workspace-change", orgId: account.orgId, userId: account.userId, change, exp: now + SELECTION_TTL }), env.TOKEN_ENCRYPTION_KEY);
  let response: Response;
  try {
    response = await post(`${appBase(env)}/api/internal/plugin/workspaces`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }), redirect: "manual", signal: AbortSignal.timeout(25_000),
    });
  } catch {
    return { ok: false, error: "This change could not be saved. Nothing was changed. Try again." };
  }
  const body = await response.json().catch(() => null) as { ok?: boolean; error?: string; action?: string; workspaceId?: string } | null;
  if (response.ok && body?.ok) return { ok: true, action: String(body.action), workspaceId: String(body.workspaceId) };
  return { ok: false, error: body?.error ?? "This change could not be saved. Nothing was changed." };
}
