import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleOAuthRoute, authenticateBearer, oauthMetadata } from "../src/oauth";
import { sha256Hex } from "../src/db";
import { oidcJwks, signIdToken } from "../src/oidc";
import { normalizeOAuthScope } from "@get-mcp-ads/db/oauth";
import type { Sql } from "../src/db";
import type { Env } from "../src/types";
const { access } = vi.hoisted(() => ({ access: vi.fn() }));
vi.mock("@get-mcp-ads/db/workspaces", () => ({ workspaceAccess: access, grantedWorkspaceAccess: access, tokenWorkspaceAccess: access }));
let env: Env;
const identity = { sub: "review-user", email: "review@example.com", email_verified: true };
let row: Record<string, unknown>;
const query = vi.fn(async (parts: TemplateStringsArray) => {
  const q = parts.join("?");
  if (q.includes("SELECT email FROM users")) return [{ email: "review@example.com" }];
  if (q.includes("INSERT INTO mcp_tokens")) return [{ id: "issued" }];
  return [row];
});
const sql = query as unknown as Sql;
async function route(path: string, form?: Record<string, string>, bearer?: string) {
  const req = new Request(`https://mcp.example.com${path}`, {
    method: form ? "POST" : "GET", body: form ? new URLSearchParams(form) : undefined,
    headers: bearer ? { authorization: `Bearer ${bearer}` } : undefined,
  });
  return (await handleOAuthRoute(req, new URL(req.url), env, sql))!;
}
beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  env = { MCP_ISSUER: "https://mcp.example.com", APP_BASE_URL: "https://app.example.com", OIDC_SIGNING_JWK: JSON.stringify({ ...await crypto.subtle.exportKey("jwk", pair.privateKey), kid: "test" }) };
});
beforeEach(() => {
  query.mockClear(); access.mockReset().mockResolvedValue([{ id: "workspace", permission: "write" }]);
  row = { id: "credential", user_id: identity.sub, org_id: "org", workspace_id: "workspace", workspace_ids: ["workspace"],
    oauth_scope: "mcp openid email", oidc_identity: identity, email: identity.email, client_id: "client", label: "Test" };
});
describe("OpenID Connect", () => {
  it("publishes discovery and only the public signing key; legacy metadata remains MCP only without a key", async () => {
    expect(oauthMetadata({ MCP_ISSUER: "https://mcp.example.com" }).scopes_supported).toEqual(["mcp"]);
    const doc = await (await route("/.well-known/openid-configuration")).json();
    expect(doc).toMatchObject({ issuer: env.MCP_ISSUER, scopes_supported: ["mcp", "openid", "email"], id_token_signing_alg_values_supported: ["RS256"] });
    const jwks = await (await route("/.well-known/jwks.json")).json();
    expect(Object.keys(jwks.keys[0]).sort()).toEqual(["alg", "e", "kid", "kty", "n", "use"]);
  });
  it("issues a verifiable ID token bound to issuer, client, subject and nonce with a short lifetime", async () => {
    const jwt = await signIdToken(env, { identity, scope: "openid email", clientId: "client", nonce: "unique" });
    const [header, payload, signature] = jwt.split(".");
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(claims).toMatchObject({ ...identity, iss: env.MCP_ISSUER, aud: "client", nonce: "unique" });
    expect(claims.exp - claims.iat).toBe(300);
    const key = await crypto.subtle.importKey("jwk", oidcJwks(env).keys[0], { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    expect(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, Buffer.from(signature, "base64url"), new TextEncoder().encode(`${header}.${payload}`))).toBe(true);
  });
  it("carries PKCE, scopes and nonce to the consent page; rejects invalid requests", async () => {
    row = { redirect_uris: ["https://client.test/cb"], client_name: "Client" };
    const params = new URLSearchParams({ client_id: "client", redirect_uri: "https://client.test/cb", code_challenge: "a".repeat(43), code_challenge_method: "S256", scope: "mcp openid email", nonce: "nonce", state: "state" });
    const response = await route(`/oauth/authorize?${params}`);
    const target = new URL(response.headers.get("location")!);
    expect(target.pathname).toBe("/mcp/consent"); expect(target.searchParams.get("scope")).toBe("mcp openid email"); expect(target.searchParams.get("nonce")).toBe("nonce");
    params.set("scope", "mcp admin");
    const error = new URL((await route(`/oauth/authorize?${params}`)).headers.get("location")!);
    expect(error.searchParams.get("error")).toBe("invalid_scope"); expect(error.searchParams.get("iss")).toBe(env.MCP_ISSUER);
  });
  it("accepts Muse's OAuth-only login hint without promising OIDC reauthentication", async () => {
    row = { redirect_uris: ["https://client.test/cb"], client_name: "Muse" };
    const params = new URLSearchParams({ client_id: "client", redirect_uri: "https://client.test/cb", code_challenge: "a".repeat(43), code_challenge_method: "S256", scope: "mcp", prompt: "login", resource: "https://mcp.example.com/mcp" });
    const target = new URL((await route(`/oauth/authorize?${params}`)).headers.get("location")!);
    expect(target.pathname).toBe("/mcp/consent");
    expect(target.searchParams.get("code_challenge")).toBe("a".repeat(43));
    expect(target.searchParams.get("resource")).toBe("https://mcp.example.com/mcp");
    for (const [key, value, error] of [
      ["scope", "mcp openid", "invalid_request"],
      ["prompt", "none", "interaction_required"],
      ["code_challenge_method", "plain", "invalid_request"],
      ["resource", "https://unrelated.test/mcp", "invalid_target"],
    ]) {
      const invalid = new URLSearchParams(params); invalid.set(key, value);
      const rejected = new URL((await route(`/oauth/authorize?${invalid}`)).headers.get("location")!);
      expect(rejected.origin).toBe("https://client.test");
      expect(rejected.searchParams.get("error")).toBe(error);
    }
  });
  it("returns the consented identity; email verification is not fabricated", async () => {
    expect(await (await route("/oauth/userinfo", undefined, "token")).json()).toEqual(identity);
    row.oidc_identity = { ...identity, email_verified: false };
    expect((await (await route("/oauth/userinfo", undefined, "token")).json()).email_verified).toBe(false);
    row.oauth_scope = "openid";
    expect(await (await route("/oauth/userinfo", undefined, "token")).json()).toEqual({ sub: identity.sub });
  });
  it("rejects missing credentials, MCP-only identity access, changed email, mismatched subject and revoked workspace access", async () => {
    expect((await route("/oauth/userinfo")).status).toBe(401);
    row.oauth_scope = "mcp"; expect((await route("/oauth/userinfo", undefined, "token")).status).toBe(403);
    row.oauth_scope = "openid email"; row.email = "changed@example.com"; expect((await route("/oauth/userinfo", undefined, "token")).status).toBe(401);
    row.email = identity.email; row.oidc_identity = { ...identity, sub: "other" }; expect((await route("/oauth/userinfo", undefined, "token")).status).toBe(401);
    row.oidc_identity = identity; access.mockResolvedValue([]); expect((await route("/oauth/userinfo", undefined, "token")).status).toBe(401);
  });
  it("denies MCP tools to identity-only tokens", async () => {
    row.oauth_scope = "openid email";
    expect(await authenticateBearer(sql, new Request("https://mcp.example.com/mcp", { headers: { authorization: "Bearer token" } }), env)).toBeNull();
  });
  it("refresh binds the client, forbids scope escalation and preserves granted identity", async () => {
    const form = { grant_type: "refresh_token", refresh_token: "refresh", client_id: "client" };
    expect((await route("/oauth/token", { ...form, client_id: "other" })).status).toBe(400);
    row.oauth_scope = "mcp";
    expect((await (await route("/oauth/token", { ...form, scope: "mcp openid email" })).json()).error).toBe("invalid_scope");
    row.oauth_scope = "mcp openid email";
    const refreshed = await (await route("/oauth/token", form)).json();
    expect(refreshed.scope).toBe("mcp openid email"); expect(refreshed.id_token).toBeTypeOf("string");
    const narrowed = await (await route("/oauth/token", { ...form, scope: "mcp" })).json();
    expect(narrowed.scope).toBe("mcp"); expect(narrowed.id_token).toBeUndefined();
  });
  it("exchanges a PKCE code once with its consented identity and nonce", async () => {
    const verifier = "v".repeat(64);
    row = { ...row, redirect_uri: "https://client.test/cb", code_challenge: Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url"), expires_at: new Date(Date.now() + 60_000).toISOString(), consumed_at: null, oidc_nonce: "original" };
    const form = { grant_type: "authorization_code", code: "code", code_verifier: verifier, client_id: "client", redirect_uri: "https://client.test/cb" };
    expect((await route("/oauth/token", { ...form, code_verifier: "wrong" })).status).toBe(400);
    expect(query.mock.calls.some(([q]) => q.join("").includes("INSERT INTO mcp_tokens"))).toBe(false);
    const body = await (await route("/oauth/token", form)).json();
    expect(JSON.parse(Buffer.from(body.id_token.split(".")[1], "base64url").toString()).nonce).toBe("original");
    query.mockImplementationOnce(async () => [row]).mockImplementationOnce(async () => [row]).mockImplementationOnce(async () => [{ email: identity.email }]).mockImplementationOnce(async () => []);
    expect((await route("/oauth/token", form)).status).toBe(400);
  });
  it("confidential clients still require PKCE and preserve scope through code exchange and refresh", async () => {
    const verifier="v".repeat(64);
    row={...row,token_endpoint_auth_method:"client_secret_post",client_secret_hash:await sha256Hex("secret"),redirect_uri:"https://client.test/cb",code_challenge:Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))).toString("base64url"),expires_at:new Date(Date.now()+60000).toISOString(),consumed_at:null};
    const form={grant_type:"authorization_code",client_id:"client",client_secret:"secret",code:"code",code_verifier:verifier,redirect_uri:"https://client.test/cb"};
    expect((await route("/oauth/token",{...form,code_verifier:"wrong"})).status).toBe(400);
    expect((await route("/oauth/token",form)).status).toBe(200);
    expect((await route("/oauth/token",{grant_type:"refresh_token",client_id:"client",client_secret:"secret",refresh_token:"refresh"})).status).toBe(200);
  });
  it("does not consume credentials when signing is unavailable", async () => {
    const saved = env; env = { ...env, OIDC_SIGNING_JWK: "invalid" };
    expect((await route("/oauth/token", { grant_type: "refresh_token", refresh_token: "refresh", client_id: "client" })).status).toBe(503);
    expect(query.mock.calls.some(([q]) => q.join("").includes("INSERT INTO mcp_tokens"))).toBe(false); env = saved;
  });
  it.each(["email", "openid admin", "", "mcp email"])("rejects invalid scopes %s", scope => expect(() => normalizeOAuthScope(scope)).toThrow());
});
