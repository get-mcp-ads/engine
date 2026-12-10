import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  PERSONAL_TOKEN_CLIENT,
  PERSONAL_TOKEN_PREFIX,
  READ_ONLY_SCOPE,
  ensureOAuthResourceSchema,
  hasScope,
} from "@get-mcp-ads/db/oauth";
import { grantedWorkspaceAccess, workspaceAccess, type WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import {
  TOKEN_EXPIRIES,
  tokenExpiry,
  type AccessTokenRecord,
  type TokenExpiry,
} from "./access-tokens-shared";
import { relayKeyIssuer } from "./relay-keys";

export * from "./access-tokens-shared";

export type NewAccessToken = {
  name: string;
  allWorkspaces: boolean;
  workspaceIds: string[];
  write: boolean;
  expiry: TokenExpiry;
};

export class AccessTokenError extends Error {}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NAME_MAX = 100;
const MAX_LIVE_TOKENS = 50;

export function tokenResource(issuer = relayKeyIssuer()): string {
  return `${new URL(issuer).origin}/mcp`;
}

export const PERSONAL_CLIENT_PREFIX = `${PERSONAL_TOKEN_CLIENT}:`;

export function personalClientId(): string {
  return `${PERSONAL_CLIENT_PREFIX}${randomUUID()}`;
}

export function tokenScope(write: boolean): string {
  return write ? "mcp" : `mcp ${READ_ONLY_SCOPE}`;
}

export function generateAccessToken(): { token: string; hash: string } {
  const token = `${PERSONAL_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { token, hash: createHash("sha256").update(token).digest("hex") };
}

export function parseNewAccessToken(input: {
  name: unknown;
  allWorkspaces: unknown;
  workspaceIds: unknown;
  write: unknown;
  expiry: unknown;
}): NewAccessToken {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) throw new AccessTokenError("Name the token.");
  if (name.length > NAME_MAX) throw new AccessTokenError(`Keep the name under ${NAME_MAX} characters.`);
  const expiry = TOKEN_EXPIRIES.find((value) => value === input.expiry);
  if (!expiry) throw new AccessTokenError("Choose when the token expires.");
  const allWorkspaces = input.allWorkspaces === true;
  const ids = Array.isArray(input.workspaceIds) ? input.workspaceIds.map(String) : [];
  const workspaceIds = [...new Set(ids)];
  if (workspaceIds.some((id) => !UUID.test(id))) throw new AccessTokenError("Choose available workspaces.");
  if (!allWorkspaces && !workspaceIds.length) throw new AccessTokenError("Choose at least one workspace.");
  return { name, allWorkspaces, workspaceIds: allWorkspaces ? [] : workspaceIds, write: input.write === true, expiry };
}

type TokenRow = {
  id: string;
  label: string;
  all_workspaces: boolean | null;
  workspace_ids: string[] | null;
  workspace_id: string;
  oauth_scope: string | null;
  expires_at: string | Date | null;
  last_used_at: string | Date | null;
  created_at: string | Date;
};

const iso = (value: string | Date | null) => (value === null ? null : new Date(value).toISOString());

export function accessTokenRecord(row: TokenRow): AccessTokenRecord {
  return {
    id: row.id,
    name: row.label,
    allWorkspaces: row.all_workspaces === true,
    workspaceIds: row.workspace_ids ?? [row.workspace_id],
    write: !hasScope(row.oauth_scope ?? "mcp", READ_ONLY_SCOPE),
    expiresAt: iso(row.expires_at),
    lastUsedAt: iso(row.last_used_at),
    createdAt: iso(row.created_at)!,
  };
}

export async function listAccessTokens(sql: WorkspaceSql, orgId: string, userId: string): Promise<AccessTokenRecord[]> {
  const rows = await sql<TokenRow>`
    SELECT id, label, all_workspaces, workspace_ids, workspace_id, oauth_scope, expires_at, last_used_at, created_at
    FROM mcp_tokens
    WHERE org_id = ${orgId}::uuid AND user_id = ${userId}::uuid AND starts_with(client_id, ${PERSONAL_CLIENT_PREFIX}) AND revoked_at IS NULL
    ORDER BY created_at DESC, id DESC`;
  return rows.map(accessTokenRecord);
}

export async function createAccessToken(
  sql: WorkspaceSql,
  input: NewAccessToken & { orgId: string; userId: string },
  now = new Date(),
): Promise<{ token: string; record: AccessTokenRecord }> {
  const granted = input.allWorkspaces
    ? await grantedWorkspaceAccess(sql, input.orgId, input.userId, "all")
    : await Promise.all(input.workspaceIds.map((id) => workspaceAccess(sql, input.orgId, input.userId, id)));
  if (!granted.length) throw new AccessTokenError("No workspace is available to this account.");
  const [live] = await sql<{ count: number | string }>`
    SELECT count(*) AS count FROM mcp_tokens
    WHERE org_id = ${input.orgId}::uuid AND user_id = ${input.userId}::uuid AND starts_with(client_id, ${PERSONAL_CLIENT_PREFIX}) AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > now())`;
  if (Number(live?.count ?? 0) >= MAX_LIVE_TOKENS) throw new AccessTokenError(`Revoke a token first: ${MAX_LIVE_TOKENS} is the most one person can hold.`);
  if (!(await ensureOAuthResourceSchema(sql))) throw new AccessTokenError("Tokens are temporarily unavailable. Try again in a moment.");
  const ids = granted.map((workspace) => workspace.id);
  const { token, hash } = generateAccessToken();
  const expiresAt = tokenExpiry(input.expiry, now);
  const [row] = await sql<TokenRow>`
    INSERT INTO mcp_tokens (all_workspaces, workspace_ids, workspace_id, org_id, user_id, token_hash, client_id, label, expires_at, oauth_scope, resource)
    VALUES (${input.allWorkspaces}, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid[], ${ids[0]}::uuid, ${input.orgId}::uuid, ${input.userId}::uuid, ${hash}, ${personalClientId()},
      ${input.name}, ${expiresAt ? expiresAt.toISOString() : null}::timestamptz, ${tokenScope(input.write)}, ${tokenResource()})
    RETURNING id, label, all_workspaces, workspace_ids, workspace_id, oauth_scope, expires_at, last_used_at, created_at`;
  if (!row) throw new AccessTokenError("The token could not be created. Try again.");
  return { token, record: accessTokenRecord(row) };
}

export async function revokeAccessToken(sql: WorkspaceSql, orgId: string, userId: string, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const rows = await sql<{ id: string }>`
    UPDATE mcp_tokens SET revoked_at = now()
    WHERE id = ${id}::uuid AND org_id = ${orgId}::uuid AND user_id = ${userId}::uuid
      AND starts_with(client_id, ${PERSONAL_CLIENT_PREFIX}) AND revoked_at IS NULL
    RETURNING id`;
  return rows.length > 0;
}
