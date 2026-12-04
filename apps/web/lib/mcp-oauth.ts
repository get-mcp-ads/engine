import { canonicalResource, ensureOAuthResourceSchema, normalizeOAuthScope } from "@get-mcp-ads/db/oauth";
import { consentIdentity } from "./oidc-identity";
import { grantedWorkspaceAccess, workspaceAccess } from "@get-mcp-ads/db/workspaces";
import { workspaceSql } from "./workspace-db";
import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { firstRow } from "./rows";

const CODE_TTL_SECONDS = 600;
const MCP_ISSUER = () => process.env.MCP_ISSUER ?? new URL(process.env.MCP_PUBLIC_URL || "http://localhost:8787/mcp").origin;

export function consentResource(value: string | undefined): string | null | undefined {
  if (!value) return undefined;
  return canonicalResource(value, MCP_ISSUER());
}

export type McpClientRecord = {
  clientId: string;
  clientName: string | null;
  redirectUris: string[];
};

export async function loadClient(clientId: string): Promise<McpClientRecord | null> {
  const rows = await db().execute<{
    client_id: string;
    client_name: string | null;
    redirect_uris: string[];
  }>(sql`
    SELECT client_id, client_name, redirect_uris
    FROM mcp_clients WHERE client_id = ${clientId} LIMIT 1
  `);
  const row = firstRow(rows as never) as Record<string, never> | undefined;
  if (!row) return null;
  return {
    clientId: row.client_id,
    clientName: row.client_name,
    redirectUris: row.redirect_uris ?? [],
  };
}

export async function createAuthorizationCode(input: {
  workspaceId?: string;
  workspaceIds?: string[];
  allWorkspaces?: boolean;
  clientId: string;
  orgId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
  scope?: string;
  nonce?: string;
  resource?: string;
}): Promise<string> {
  const scope = normalizeOAuthScope(input.scope);
  if (input.nonce && input.nonce.length > 1024) throw new Error("invalid_nonce");
  if (!/^[A-Za-z0-9_-]{43}$/.test(input.codeChallenge)) throw new Error("invalid_code_challenge");
  const resource = consentResource(input.resource);
  if (resource === null) throw new Error("invalid_target");
  const identity = await consentIdentity(input.userId, scope);
  const all = input.allWorkspaces === true;
  const ids = all
    ? (await grantedWorkspaceAccess(workspaceSql, input.orgId, input.userId, "all")).map(w => w.id)
    : [...new Set(input.workspaceIds ?? [input.workspaceId ?? input.orgId])];
  if (!ids.length || ids.length > 1000 || ids.some(id => !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) throw new Error("Choose at least one available workspace.");
  await Promise.all(ids.map(id => workspaceAccess(workspaceSql, input.orgId, input.userId, id)));
  const code = randomBytes(32).toString("base64url");
  const codeHash = createHash("sha256").update(code).digest("hex");
  const expiresAt = new Date(Date.now() + CODE_TTL_SECONDS * 1000).toISOString();

  if (!(await ensureOAuthResourceSchema(workspaceSql))) throw new Error("Authorization is temporarily unavailable. Try again in a moment.");
  await db().execute(sql`
    INSERT INTO mcp_auth_codes (all_workspaces, workspace_ids, workspace_id, code_hash, client_id, org_id, user_id, redirect_uri, code_challenge, expires_at, oauth_scope, oidc_nonce, oidc_identity, resource)
    VALUES (${all}, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid[], ${ids[0]}, ${codeHash}, ${input.clientId}, ${input.orgId}, ${input.userId},
            ${input.redirectUri}, ${input.codeChallenge}, ${expiresAt}, ${scope}, ${input.nonce ?? null}, ${identity ? JSON.stringify(identity) : null}::jsonb, ${resource ?? null})
  `);

  return code;
}

export function callbackUrl(
  redirectUri: string,
  params: Record<string, string | undefined>,
): string {
  const target = new URL(redirectUri);
  target.searchParams.set("iss", MCP_ISSUER());
  for (const [key, value] of Object.entries(params)) {
    if (value) target.searchParams.set(key, value);
  }
  return target.toString();
}
