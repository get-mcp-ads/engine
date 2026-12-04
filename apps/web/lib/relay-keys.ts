import { createHash, randomBytes } from "node:crypto";
import { ensureOAuthResourceSchema } from "@get-mcp-ads/db/oauth";
import { grantedWorkspaceAccess, type WorkspaceSql } from "@get-mcp-ads/db/workspaces";

export const RELAY_KEY_CLIENT_ID = "get-mcp-ads-cloud-relay";
export const RELAY_KEY_LABEL = "Cloud relay";
export const RELAY_KEY_PREFIX = "gmk_";
export const RELAY_KEY_LIMIT = 10;

export type RelayKey = {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export class RelayKeyError extends Error {}

export function relayKeyIssuer(): string {
  const configured = process.env.MCP_ISSUER || new URL(process.env.MCP_PUBLIC_URL || "http://localhost:8787/mcp").origin;
  return new URL(configured).origin;
}

export function relayKeyEndpoint(): string {
  return (process.env.MCP_PUBLIC_URL || `${relayKeyIssuer()}/mcp`).replace(/\/+$/, "");
}

export function hashRelayKey(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export async function createRelayKey(
  sql: WorkspaceSql,
  input: { orgId: string; userId: string },
): Promise<{ id: string; secret: string; endpoint: string }> {
  const workspaces = await grantedWorkspaceAccess(sql, input.orgId, input.userId, "all");
  if (!workspaces.length) throw new RelayKeyError("You have no workspace to share through Get MCP Ads Cloud.");
  const [{ live }] = await sql<{ live: number }>`
    SELECT count(*)::int AS live FROM mcp_tokens
    WHERE org_id = ${input.orgId}::uuid AND user_id = ${input.userId}::uuid
      AND client_id = ${RELAY_KEY_CLIENT_ID} AND revoked_at IS NULL`;
  if (live >= RELAY_KEY_LIMIT) throw new RelayKeyError(`You already have ${RELAY_KEY_LIMIT} relay keys. Revoke one you no longer use first.`);
  if (!(await ensureOAuthResourceSchema(sql as never))) throw new RelayKeyError("Relay keys are temporarily unavailable. Try again in a moment.");
  const secret = `${RELAY_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  const ids = workspaces.map((w) => w.id);
  const [row] = await sql<{ id: string }>`
    INSERT INTO mcp_tokens (all_workspaces, workspace_ids, workspace_id, org_id, user_id, token_hash, refresh_token_hash, client_id, label, expires_at, oauth_scope, resource)
    VALUES (true, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid[], ${ids[0]}::uuid, ${input.orgId}::uuid, ${input.userId}::uuid,
      ${hashRelayKey(secret)}, NULL, ${RELAY_KEY_CLIENT_ID}, ${RELAY_KEY_LABEL}, NULL, 'mcp', ${relayKeyIssuer()})
    RETURNING id`;
  return { id: row.id, secret, endpoint: relayKeyEndpoint() };
}

export async function listRelayKeys(sql: WorkspaceSql, input: { orgId: string; userId: string }): Promise<RelayKey[]> {
  const rows = await sql<{ id: string; label: string; created_at: Date | string; last_used_at: Date | string | null; revoked_at: Date | string | null }>`
    SELECT id, label, created_at, last_used_at, revoked_at FROM mcp_tokens
    WHERE org_id = ${input.orgId}::uuid AND user_id = ${input.userId}::uuid AND client_id = ${RELAY_KEY_CLIENT_ID}
      AND (revoked_at IS NULL OR revoked_at > now() - interval '30 days')
    ORDER BY revoked_at IS NOT NULL, created_at DESC
    LIMIT 50`;
  const iso = (value: Date | string | null) => (value === null ? null : new Date(value).toISOString());
  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    createdAt: new Date(row.created_at).toISOString(),
    lastUsedAt: iso(row.last_used_at),
    revokedAt: iso(row.revoked_at),
  }));
}

export async function revokeRelayKey(sql: WorkspaceSql, input: { orgId: string; userId: string; id: string }): Promise<boolean> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.id)) return false;
  const rows = await sql<{ id: string }>`
    UPDATE mcp_tokens SET revoked_at = now()
    WHERE id = ${input.id}::uuid AND org_id = ${input.orgId}::uuid AND user_id = ${input.userId}::uuid
      AND client_id = ${RELAY_KEY_CLIENT_ID} AND revoked_at IS NULL
    RETURNING id`;
  return rows.length > 0;
}
