import { tokenWorkspaceAccess, type WorkspaceAccess, type WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { sha256Hex, type Sql } from "./db";
import type { BoundAccount, Env } from "./types";
import { OAUTH_SCOPES, READ_ONLY_SCOPE, canonicalResource, ensureOAuthResourceSchema, normalizeOAuthScope, hasScope, oidcClaims, type OidcIdentity } from "@get-mcp-ads/db/oauth";
import { oidcEnabled, oidcJwks, signIdToken } from "./oidc";
import { PLATFORM_SPECS } from "./registry";
import { SELF_HOSTED_PLAN } from "@get-mcp-ads/db/plans";
import { appBaseUrl as configuredAppBaseUrl, mcpIssuer } from "./urls";

const ACCESS_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;

function issuer(env: Env): string {
  return mcpIssuer(env);
}

export function appBaseUrl(env: Env): string {
  return configuredAppBaseUrl(env);
}

function resource(env: Env): string {
  return env.MCP_PUBLIC_URL ?? `${issuer(env)}/mcp`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomToken(byteLength = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

function safeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function oauthMetadata(env: Env) {
  const iss = issuer(env);
  return {
    issuer: iss,
    authorization_endpoint: `${iss}/oauth/authorize`,
    token_endpoint: `${iss}/oauth/token`,
    revocation_endpoint: `${iss}/oauth/revoke`,
    registration_endpoint: `${iss}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
    scopes_supported: oidcEnabled(env) ? [...OAUTH_SCOPES] : ["mcp"],
    authorization_response_iss_parameter_supported: true,
    ...(oidcEnabled(env) ? {
      userinfo_endpoint: `${iss}/oauth/userinfo`,
      jwks_uri: `${iss}/.well-known/jwks.json`,
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      claims_supported: ["sub", "iss", "aud", "exp", "iat", "nonce", "email", "email_verified"],
    } : {}),
  };
}

export function mcpResourcePaths(): string[] {
  return ["/mcp", "/chatgpt/mcp", "/claude/mcp", ...Object.keys(PLATFORM_SPECS).map((k) => `/${k.replace(/_/g, "-")}/mcp`)];
}

function requestedResource(values: string[], env: Env): { resource: string | null } | null {
  if (!values.length) return { resource: null };
  const found = new Set(values.map((value) => canonicalResource(value, issuer(env), mcpResourcePaths())));
  return found.size === 1 && !found.has(null) ? { resource: [...found][0] } : null;
}

export function resourceCovers(bound: string | null, target: string, env: Env): boolean {
  if (bound === null || bound === target) return true;
  const origin = new URL(issuer(env)).origin;
  if (bound === origin) return target.startsWith(`${origin}/`);
  const path = target.startsWith(`${origin}/`) ? target.slice(origin.length) : "";
  return bound === `${origin}/mcp` && path !== "/chatgpt/mcp" && /^\/[a-z0-9-]+\/mcp$/.test(path);
}

export function protectedResourceMetadata(env: Env, path = "/mcp") {
  const known = mcpResourcePaths().includes(path) ? path : "/mcp";
  return {
    resource: `${issuer(env)}${known}`,
    authorization_servers: [issuer(env)],
    bearer_methods_supported: ["header"],
    scopes_supported: ["mcp"],
  };
}

export function wwwAuthenticate(env: Env, path = "/mcp"): string {
  const known = mcpResourcePaths().includes(path) ? path : "/mcp";
  return (
    `Bearer realm="get-mcp-ads", ` +
    `resource_metadata="${issuer(env)}/.well-known/oauth-protected-resource${known}"`
  );
}

async function handleRegister(request: Request, sql: Sql | null): Promise<Response> {
  if (!sql) return json({ error: "server_error", error_description: "Database unavailable." }, 503);

  let body: { redirect_uris?: unknown; client_name?: unknown; token_endpoint_auth_method?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: "invalid_client_metadata", error_description: "Unreadable JSON body." }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) return json({error:"invalid_client_metadata"},400);

  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((u): u is string => typeof u === "string" && u.length > 0)
    : [];

  if (redirectUris.length === 0) {
    return json(
      { error: "invalid_redirect_uri", error_description: "At least one redirect_uri is required." },
      400,
    );
  }

  const authMethod = body.token_endpoint_auth_method ?? "none";
  if (typeof authMethod !== "string" || !["none", "client_secret_basic", "client_secret_post"].includes(authMethod)) return json({error:"invalid_client_metadata"},400);
  if (authMethod !== "none" && redirectUris.some(uri => {
    try { const u = new URL(uri); return u.protocol !== "https:" || !!u.hash || !!u.username || !!u.password; }
    catch { return true; }
  })) return json({error:"invalid_redirect_uri",error_description:"Confidential clients require an HTTPS callback without credentials or fragments."},400);
  const secret = authMethod === "none" ? null : randomToken(32);
  const secretHash = secret ? await sha256Hex(secret) : null;
  const clientId = `mcp_${randomToken(18)}`;
  const clientName = typeof body.client_name === "string" ? body.client_name.slice(0, 120) : null;

  await sql`
    INSERT INTO mcp_clients (client_id, client_name, redirect_uris, token_endpoint_auth_method, client_secret_hash)
    VALUES (${clientId}, ${clientName}, ${JSON.stringify(redirectUris)}::jsonb, ${authMethod}, ${secretHash})
  `;

  return json(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: authMethod,
      ...(secret ? {client_secret:secret,client_secret_expires_at:0} : {}),
    },
    201,
  );
}

async function handleAuthorize(url: URL, sql: Sql | null, env: Env): Promise<Response> {
  if (!sql) return json({ error: "server_error", error_description: "Database unavailable." }, 503);

  const clientId = url.searchParams.get("client_id") ?? "";
  const redirectUri = url.searchParams.get("redirect_uri") ?? "";
  const challenge = url.searchParams.get("code_challenge") ?? "";
  const method = url.searchParams.get("code_challenge_method") ?? "";
  const state = url.searchParams.get("state") ?? "";

  const rows = (await sql`
    SELECT redirect_uris, client_name FROM mcp_clients WHERE client_id = ${clientId} LIMIT 1
  `) as { redirect_uris: string[]; client_name: string | null }[];
  const client = rows[0];

  if (!client) {
    return json({ error: "invalid_client", error_description: "Unknown client." }, 400);
  }
  if (!client.redirect_uris.includes(redirectUri)) {
    return json(
      { error: "invalid_request", error_description: "redirect_uri is not registered for this client." },
      400,
    );
  }

  const fail = (code: string, description: string) => {
    const target = new URL(redirectUri);
    target.searchParams.set("error", code);
    target.searchParams.set("error_description", description);
    if (state) target.searchParams.set("state", state);
    target.searchParams.set("iss", issuer(env));
    return Response.redirect(target.toString(), 302);
  };

  let scope: string;
  try { scope = normalizeOAuthScope(url.searchParams.get("scope")); }
  catch { return fail("invalid_scope", "Unsupported scopes requested."); }
  if (hasScope(scope, "openid") && !oidcEnabled(env)) return fail("invalid_scope", "OpenID Connect is not enabled.");
  if ((url.searchParams.get("response_type") ?? "code") !== "code") return fail("unsupported_response_type", "Only the authorization code flow is supported.");
  const nonce = url.searchParams.get("nonce");
  if (nonce && nonce.length > 1024) return fail("invalid_request", "Nonce is too long.");
  if (url.searchParams.has("max_age")) return fail("invalid_request", "max_age is not supported.");
  const prompt = url.searchParams.get("prompt");
  if (prompt === "none") return fail("interaction_required", "Interactive consent is required.");
  const oauthLoginHint = prompt === "login" && !hasScope(scope, "openid");
  if (prompt && prompt !== "consent" && !oauthLoginHint) return fail("invalid_request", "Unsupported prompt value.");

  if (method !== "S256") return fail("invalid_request", "code_challenge_method S256 required.");
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) return fail("invalid_request", "Valid S256 code_challenge required.");
  const target = requestedResource(url.searchParams.getAll("resource"), env);
  if (!target) return fail("invalid_target", "Request a token for one of this server's MCP endpoints.");

  const consent = new URL("/mcp/consent", appBaseUrl(env));
  consent.searchParams.set("client_id", clientId);
  consent.searchParams.set("redirect_uri", redirectUri);
  consent.searchParams.set("code_challenge", challenge);
  consent.searchParams.set("scope", scope);
  if (nonce) consent.searchParams.set("nonce", nonce);
  if (target.resource) consent.searchParams.set("resource", target.resource);
  if (state) consent.searchParams.set("state", state);
  if (client.client_name) consent.searchParams.set("client_name", client.client_name);

  return Response.redirect(consent.toString(), 302);
}

type TokenGrant = {
  workspaceIds?: string[] | null; workspaceId?: string; orgId: string; userId: string;
  allWorkspaces?: boolean;
  clientId: string; label: string; scope?: string; identity?: OidcIdentity | null;
  nonce?: string | null; consume: { kind: "code" | "refresh"; id: string };
  resource: string | null;
};

async function issueTokens(sql: Sql, env: Env, input: TokenGrant): Promise<Response> {
  if (!(await ensureOAuthResourceSchema(sql as never))) {
    return json({ error: "server_error", error_description: "Token issuance temporarily unavailable." }, 503);
  }
  const scope = normalizeOAuthScope(input.scope);
  if (hasScope(scope, "openid") && (!input.identity || input.identity.sub !== input.userId)) {
    return json({ error: "invalid_grant", error_description: "Identity consent is missing. Reconnect the client." }, 400);
  }
  let idToken: string | undefined;
  if (hasScope(scope, "openid")) {
    const [user] = await sql`SELECT email FROM users WHERE id = ${input.userId} LIMIT 1`;
    if (!user || (hasScope(scope, "email") && user.email !== input.identity!.email)) {
      return json({ error: "invalid_grant", error_description: "Identity changed. Reconnect the client." }, 400);
    }
    try { idToken = await signIdToken(env, { identity: input.identity!, scope, clientId: input.clientId, nonce: input.nonce }); }
    catch { return json({ error: "server_error", error_description: "Identity signing temporarily unavailable." }, 503); }
  }
  const accessToken = `gma_${randomToken(32)}`;
  const refreshToken = `gmr_${randomToken(32)}`;
  const expiresAt = new Date(Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString();
  const tokenHash = await sha256Hex(accessToken), refreshHash = await sha256Hex(refreshToken);
  const identity = input.identity ? JSON.stringify(input.identity) : null;
  const inserted = input.consume.kind === "code" ? await sql`
    WITH consumed AS (
      UPDATE mcp_auth_codes SET consumed_at = now()
      WHERE id = ${input.consume.id} AND consumed_at IS NULL AND expires_at > now() RETURNING id
    )
    INSERT INTO mcp_tokens (workspace_ids, workspace_id, org_id, user_id, token_hash, refresh_token_hash, client_id, label, expires_at, oauth_scope, oidc_identity, resource)
    SELECT ${input.workspaceIds ?? null}::uuid[], ${input.workspaceId ?? input.orgId}, ${input.orgId}, ${input.userId},
      ${tokenHash}, ${refreshHash}, ${input.clientId}, ${input.label}, ${expiresAt}, ${scope}, ${identity}::jsonb, ${input.resource}
    FROM consumed RETURNING id
  ` : await sql`
    WITH consumed AS (
      UPDATE mcp_tokens SET revoked_at = now()
      WHERE id = ${input.consume.id} AND revoked_at IS NULL RETURNING id
    )
    INSERT INTO mcp_tokens (workspace_ids, workspace_id, org_id, user_id, token_hash, refresh_token_hash, client_id, label, expires_at, oauth_scope, oidc_identity, resource)
    SELECT ${input.workspaceIds ?? null}::uuid[], ${input.workspaceId ?? input.orgId}, ${input.orgId}, ${input.userId},
      ${tokenHash}, ${refreshHash}, ${input.clientId}, ${input.label}, ${expiresAt}, ${scope}, ${identity}::jsonb, ${input.resource}
    FROM consumed RETURNING id
  `;
  if (!inserted.length) return json({ error: "invalid_grant", error_description: "Credential already consumed or expired." }, 400);
  if (input.allWorkspaces === true) {
    try { await sql`UPDATE mcp_tokens SET all_workspaces = true WHERE id = ${(inserted[0] as { id: string }).id}`; }
    catch (error) { console.error("[oauth] all-workspaces grant not recorded", error instanceof Error ? error.message : String(error)); }
  }
  return json({ access_token: accessToken, token_type: "Bearer", expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken, scope, ...(idToken ? { id_token: idToken } : {}) });
}

async function clientAuthenticated(request: Request, form: URLSearchParams, sql: Sql): Promise<boolean> {
  const authorization = request.headers.get("authorization");
  if (["client_id","client_secret"].some(key => form.getAll(key).length > 1)) return false;
  let presentedMethod = form.has("client_secret") ? "client_secret_post" : "none";
  if (authorization) {
    if (!/^Basic /i.test(authorization) || form.has("client_secret") || form.has("client_id")) return false;
    try {
      const decoded = atob(authorization.slice(6)), colon = decoded.indexOf(":");
      if (colon < 1) throw new Error();
      const decode = (s:string) => decodeURIComponent(s.replace(/\+/g," "));
      form.set("client_id",decode(decoded.slice(0,colon)));
      form.set("client_secret",decode(decoded.slice(colon+1)));
      presentedMethod = "client_secret_basic";
    } catch { return false; }
  }
  const [registered] = await sql`SELECT token_endpoint_auth_method, client_secret_hash FROM mcp_clients WHERE client_id=${form.get("client_id") ?? ""} LIMIT 1`;
  if (!registered) return false;
  const expectedMethod = registered.token_endpoint_auth_method ?? "none";
  return !(expectedMethod !== presentedMethod || (expectedMethod !== "none" &&
      (!registered.client_secret_hash || !safeEquals(await sha256Hex(form.get("client_secret") ?? ""),String(registered.client_secret_hash)))));
}

async function handleRevoke(request: Request, sql: Sql | null): Promise<Response> {
  if (!sql) return json({ error: "server_error" }, 503);
  const form = new URLSearchParams(await request.text());
  if (!(await clientAuthenticated(request, form, sql))) return json({ error: "invalid_client" }, 401);
  const token = form.get("token") ?? "";
  if (!token) return json({ error: "invalid_request", error_description: "token is required." }, 400);
  const hash = await sha256Hex(token);
  await sql`UPDATE mcp_tokens SET revoked_at = now()
    WHERE (token_hash = ${hash} OR refresh_token_hash = ${hash}) AND client_id = ${form.get("client_id") ?? ""} AND revoked_at IS NULL`;
  return new Response(null, { status: 200, headers: { "cache-control": "no-store" } });
}

async function handleToken(request: Request, sql: Sql | null, env: Env): Promise<Response> {
  const rejectToken = (body: { error: string; error_description?: string }, status: number) => {
    console.warn("[oauth-token-rejected]", { status, error: body.error, reason: body.error_description ?? body.error });
    return json(body, status);
  };
  if (!sql) return rejectToken({ error: "server_error", error_description: "Database unavailable." }, 503);

  const form = new URLSearchParams(await request.text());
  if (!(await clientAuthenticated(request, form, sql))) return rejectToken({ error: "invalid_client" }, 401);
  const grantType = form.get("grant_type") ?? "";

  if (grantType === "refresh_token") {
    const presented = form.get("refresh_token") ?? "";
    if (!presented) return rejectToken({ error: "invalid_request" }, 400);

    const rows = (await sql`
      SELECT t.id, t.workspace_ids, t.workspace_id, t.org_id, t.user_id, t.client_id, t.label, t.oauth_scope, t.oidc_identity,
        to_jsonb(t)->>'resource' AS resource, to_jsonb(t)->>'all_workspaces' AS all_workspaces, u.clerk_user_id
      FROM mcp_tokens t LEFT JOIN users u ON u.id = t.user_id
      WHERE t.refresh_token_hash = ${await sha256Hex(presented)} AND t.revoked_at IS NULL
      LIMIT 1
    `) as { workspace_ids?: string[] | null; all_workspaces?: string | null; workspace_id: string; id: string; org_id: string; user_id: string; client_id: string | null; label: string; oauth_scope: string; oidc_identity: OidcIdentity | null; resource: string | null; clerk_user_id: string | null }[];

    const row = rows[0];
    if (!row) return rejectToken({ error: "invalid_grant", error_description: "Invalid refresh token." }, 400);
    const asked = requestedResource(form.getAll("resource"), env);
    if (!asked || (asked.resource && !resourceCovers(row.resource ?? null, asked.resource, env))) {
      return rejectToken({ error: "invalid_target", error_description: "The refresh grant does not cover this resource." }, 400);
    }

    if (!form.get("client_id") || form.get("client_id") !== row.client_id) {
      return rejectToken({ error: "invalid_grant", error_description: "Client does not match the refresh grant." }, 400);
    }
    let scope = row.oauth_scope ?? "mcp";
    if (form.has("scope")) {
      try { scope = normalizeOAuthScope(form.get("scope")); }
      catch { return rejectToken({ error: "invalid_scope" }, 400); }
      if (scope.split(" ").some(s => !hasScope(row.oauth_scope ?? "mcp", s))) return rejectToken({ error: "invalid_scope" }, 400);
    }
    try {
      const grants = await tokenWorkspaceAccess(sql as unknown as WorkspaceSql, row);
      if (!grants.length) throw new Error("Workspace access revoked");
    } catch { return rejectToken({ error: "invalid_grant", error_description: "Workspace access revoked." }, 400); }
    return issueTokens(sql, env, {
      workspaceIds: row.workspace_ids,
      allWorkspaces: row.all_workspaces === "true",
      workspaceId: row.workspace_id,
      orgId: row.org_id,
      userId: row.user_id,
      clientId: row.client_id ?? "",
      label: row.label,
      scope, identity: row.oidc_identity, consume: { kind: "refresh", id: row.id },
      resource: asked.resource ?? row.resource ?? null,
    });
  }

  if (grantType !== "authorization_code") {
    return rejectToken({ error: "unsupported_grant_type" }, 400);
  }

  const code = form.get("code") ?? "";
  const verifier = form.get("code_verifier") ?? "";
  const clientId = form.get("client_id") ?? "";
  const redirectUri = form.get("redirect_uri") ?? "";

  if (!code || !verifier) {
    return rejectToken({ error: "invalid_request", error_description: "code and code_verifier are required." }, 400);
  }

  const rows = (await sql`
    SELECT id, workspace_ids, workspace_id, client_id, org_id, user_id, redirect_uri, code_challenge, expires_at, consumed_at, oauth_scope, oidc_nonce, oidc_identity,
      to_jsonb(c)->>'resource' AS resource, to_jsonb(c)->>'all_workspaces' AS all_workspaces
    FROM mcp_auth_codes c
    WHERE code_hash = ${await sha256Hex(code)}
    LIMIT 1
  `) as {
    workspace_ids?: string[] | null;
    all_workspaces?: string | null;
    workspace_id: string;
    id: string;
    client_id: string;
    org_id: string;
    user_id: string;
    redirect_uri: string;
    code_challenge: string;
    expires_at: string;
    consumed_at: string | null;
    oauth_scope: string;
    oidc_nonce: string | null;
    oidc_identity: OidcIdentity | null;
    resource: string | null;
  }[];

  const row = rows[0];
  if (!row) return rejectToken({ error: "invalid_grant", error_description: "Unknown code." }, 400);

  if (new Date(row.expires_at).getTime() < Date.now()) {
    return rejectToken({ error: "invalid_grant", error_description: "Code expired." }, 400);
  }
  if (!clientId || clientId !== row.client_id) {
    return rejectToken({ error: "invalid_grant", error_description: "Client does not match." }, 400);
  }
  if (!redirectUri || redirectUri !== row.redirect_uri) {
    return rejectToken({ error: "invalid_grant", error_description: "redirect_uri does not match." }, 400);
  }

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  if (!safeEquals(base64url(new Uint8Array(digest)), row.code_challenge)) {
    return rejectToken({ error: "invalid_grant", error_description: "Invalid PKCE." }, 400);
  }

  const asked = requestedResource(form.getAll("resource"), env);
  const recorded = row.resource == null ? null : canonicalResource(row.resource, issuer(env), mcpResourcePaths());
  if (!asked || (row.resource != null && recorded !== row.resource) || (asked.resource && !resourceCovers(recorded, asked.resource, env))) {
    return rejectToken({ error: "invalid_target", error_description: "The authorization does not cover this resource." }, 400);
  }

  if (row.consumed_at) {
    await sql`UPDATE mcp_tokens SET revoked_at = now() WHERE client_id = ${row.client_id} AND user_id = ${row.user_id} AND revoked_at IS NULL`;
    return rejectToken({ error: "invalid_grant", error_description: "Code already used." }, 400);
  }

  try {
    const grants = await tokenWorkspaceAccess(sql as unknown as WorkspaceSql, row);
    if (!grants.length) throw new Error("Workspace access revoked");
  } catch { return rejectToken({ error: "invalid_grant", error_description: "Workspace access revoked." }, 400); }

  return issueTokens(sql, env, {
    workspaceIds: row.workspace_ids,
    allWorkspaces: row.all_workspaces === "true",
    workspaceId: row.workspace_id,
    orgId: row.org_id,
    userId: row.user_id,
    clientId: row.client_id,
    label: "Client MCP",
    scope: row.oauth_scope, identity: row.oidc_identity, nonce: row.oidc_nonce, consume: { kind: "code", id: row.id },
    resource: asked.resource ?? recorded,
  });
}

async function handleUserinfo(request: Request, sql: Sql | null): Promise<Response> {
  const invalid = () => new Response(JSON.stringify({ error: "invalid_token" }), {
    status: 401, headers: { "content-type": "application/json", "cache-control": "no-store",
      "www-authenticate": 'Bearer error="invalid_token"' },
  });
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return invalid();
  if (!sql) return json({ error: "server_error" }, 503);
  const [row] = await sql`
    SELECT t.user_id, t.org_id, t.workspace_id, t.workspace_ids, to_jsonb(t)->>'all_workspaces' AS all_workspaces, t.oauth_scope, t.oidc_identity, u.email
    FROM mcp_tokens t JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = ${await sha256Hex(token)} AND t.revoked_at IS NULL
      AND (t.expires_at IS NULL OR t.expires_at > now()) LIMIT 1
  ` as { user_id: string; org_id: string; workspace_id: string; workspace_ids: string[] | null; all_workspaces?: string | null;
    oauth_scope: string; oidc_identity: OidcIdentity | null; email: string | null }[];
  if (!row) return invalid();
  if (!hasScope(row.oauth_scope, "openid")) return new Response(JSON.stringify({ error: "insufficient_scope" }), {
    status: 403, headers: { "content-type": "application/json", "cache-control": "no-store",
      "www-authenticate": 'Bearer error="insufficient_scope", scope="openid"' },
  });
  if (!row.oidc_identity || row.oidc_identity.sub !== row.user_id ||
      (hasScope(row.oauth_scope, "email") && row.oidc_identity.email !== row.email)) return invalid();
  try {
    const grants = await tokenWorkspaceAccess(sql as unknown as WorkspaceSql, row);
    if (!grants.length) return invalid();
  } catch { return invalid(); }
  return json(oidcClaims(row.oidc_identity, row.oauth_scope));
}

export async function handleOAuthRoute(
  request: Request,
  url: URL,
  env: Env,
  sql: Sql | null,
): Promise<Response | null> {
  if (url.pathname === "/.well-known/openid-configuration" && request.method === "GET") {
    return oidcEnabled(env) ? json(oauthMetadata(env)) : json({ error: "not_found" }, 404);
  }
  if (url.pathname === "/.well-known/jwks.json" && request.method === "GET") {
    return oidcEnabled(env) ? json(oidcJwks(env)) : json({ error: "not_found" }, 404);
  }
  if (url.pathname === "/oauth/userinfo" && ["GET", "POST"].includes(request.method)) {
    return oidcEnabled(env) ? handleUserinfo(request, sql) : json({ error: "not_found" }, 404);
  }
  if (url.pathname === "/.well-known/oauth-authorization-server") {
    return json(oauthMetadata(env));
  }
  if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
    const suffix = url.pathname.slice("/.well-known/oauth-protected-resource".length);
    return json(protectedResourceMetadata(env, suffix || "/mcp"));
  }
  if (url.pathname === "/oauth/register" && request.method === "POST") {
    return handleRegister(request, sql);
  }
  if (url.pathname === "/oauth/authorize" && request.method === "GET") {
    return handleAuthorize(url, sql, env);
  }
  if (url.pathname === "/oauth/token" && request.method === "POST") {
    return handleToken(request, sql, env);
  }
  if (url.pathname === "/oauth/revoke" && request.method === "POST") {
    return handleRevoke(request, sql);
  }
  return null;
}

const CONNECTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function authenticateBearer(
  sql: Sql | null,
  request: Request,
  env: Env,
): Promise<BoundAccount | null> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  const token = match[1].trim();

  if (env.MCP_DEV_TOKEN && token === env.MCP_DEV_TOKEN && env.ENVIRONMENT !== "production") {
    return {
      orgId: "org_dev",
      clerkUserId: "user_dev",
      plan: SELF_HOSTED_PLAN,
      orgCreatedAt: new Date(0).toISOString(),
      dev: true,
    };
  }

  if (!sql) return null;

  const rows = (await sql`
    SELECT t.id, t.workspace_ids, to_jsonb(t)->>'all_workspaces' AS all_workspaces, t.workspace_id, t.user_id, t.org_id, t.client_id, t.tools_version, t.oauth_scope, o.created_at, o.extra_accounts, u.clerk_user_id,
      to_jsonb(t)->>'resource' AS resource,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'org_id', w.org_id, 'name', w.name, 'is_default', w.is_default, 'role', m.role, 'user_id', m.user_id,
          'permission', CASE WHEN m.role IN ('owner','admin') THEN 'write' ELSE wm.permission END) ORDER BY w.name, w.id), '[]'::jsonb)
        FROM workspaces w
        JOIN memberships m ON m.org_id=w.org_id AND m.user_id=t.user_id
        LEFT JOIN workspace_memberships wm ON wm.workspace_id=w.id AND wm.user_id=m.user_id
        WHERE w.org_id=t.org_id AND w.archived_at IS NULL
          AND CASE WHEN (to_jsonb(t)->>'all_workspaces')='true' THEN true WHEN t.workspace_ids IS NOT NULL THEN w.id=ANY(t.workspace_ids) ELSE w.id=t.workspace_id END
          AND (m.role IN ('owner','admin') OR wm.permission IS NOT NULL)
      ) AS grants
    FROM mcp_tokens t
    JOIN orgs o ON o.id = t.org_id
    JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = ${await sha256Hex(token)}
      AND t.revoked_at IS NULL
      AND (t.expires_at IS NULL OR t.expires_at > now())
    LIMIT 1
  `) as {
    id: string;
    org_id: string;
    workspace_ids?: string[] | null;
    all_workspaces?: string | null;
    workspace_id: string;
    user_id: string;
    client_id: string | null;
    tools_version: string | null;
    oauth_scope: string;
    created_at: string;
    extra_accounts: number | null;
    clerk_user_id: string;
    resource: string | null;
    grants?: WorkspaceAccess[] | string | null;
  }[];

  const row = rows[0];
  if (!row || !hasScope(row.oauth_scope ?? "mcp", "mcp")) return null;
  const target = `${new URL(issuer(env)).origin}${new URL(request.url).pathname.replace(/\/+$/, "")}`;
  if (!resourceCovers(row.resource ?? null, target, env)) return null;

  let grants: WorkspaceAccess[];
  try {
    const joined = typeof row.grants === "string" ? JSON.parse(row.grants) as WorkspaceAccess[] : row.grants;
    grants = Array.isArray(joined) ? joined : await tokenWorkspaceAccess(sql as unknown as WorkspaceSql, row);
  } catch { return null; }
  if (!grants.length) return null;
  const readOnly = hasScope(row.oauth_scope ?? "mcp", READ_ONLY_SCOPE);
  const writableMember = readOnly && grants.some((grant) => grant.permission === "write");
  if (readOnly) grants = grants.map((grant) => ({ ...grant, permission: "read" as const }));
  if (row.resource == null) await bindLegacyResource(sql, row.id, target, env);
  return {
    workspaces: grants.map(w => ({id: w.id, name: w.name, permission: w.permission})),
    workspaceId: grants.length === 1 ? grants[0].id : undefined,
    userId: row.user_id,
    permission: grants.length === 1 ? grants[0].permission : undefined,
    orgId: row.org_id,
    clerkUserId: row.clerk_user_id,
    plan: SELF_HOSTED_PLAN,
    orgCreatedAt: String(row.created_at),
    extraAccounts: Number(row.extra_accounts ?? 0),
    dev: false,
    tokenId: row.id,
    ...(row.client_id ? { clientId: row.client_id } : {}),
    ...(readOnly ? { readOnly: true } : {}),
    ...(writableMember ? { writableMember: true } : {}),
    toolsSeen: row.tools_version,
  };
}

async function bindLegacyResource(sql: Sql, tokenId: string, target: string, env: Env): Promise<void> {
  if (canonicalResource(target, issuer(env), mcpResourcePaths()) !== target) return;
  try {
    if (!(await ensureOAuthResourceSchema(sql as never))) return;
    await sql`UPDATE mcp_tokens SET resource = ${target} WHERE id = ${tokenId} AND resource IS NULL`;
  } catch (error) {
    console.error("[oauth-resource] bind", error instanceof Error ? error.message : String(error));
  }
}

export async function rememberToolsVersion(
  sql: Sql | null,
  tokenId: string | undefined,
  version: string,
): Promise<void> {
  if (!sql || !tokenId) return;
  try {
    await sql`UPDATE mcp_tokens SET tools_version = ${version} WHERE id = ${tokenId}`;
  } catch (error) {
    console.error("[tools-version]", error);
  }
}

export async function touchToken(sql: Sql | null, tokenId: string | undefined): Promise<void> {
  if (!sql || !tokenId) return;
  try {
    await sql`UPDATE mcp_tokens SET last_used_at = now() WHERE id = ${tokenId}`;
  } catch {
  }
}
