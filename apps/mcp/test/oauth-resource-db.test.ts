import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { ensureOAuthResourceSchema, resetOAuthResourceSchemaCache } from "@get-mcp-ads/db/oauth";
import { authenticateBearer, handleOAuthRoute } from "../src/oauth";
import { sha256Hex, type Sql } from "../src/db";

const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
const ISS = "https://mcp.example.com";
const CALLBACK = "https://client.test/cb";

describe.skipIf(!local)("OAuth audience against PostgreSQL", () => {
  const db = new Client({ connectionString: url });
  const org = crypto.randomUUID(), owner = crypto.randomUUID(), clientId = `resource-test-${crypto.randomUUID()}`;
  let workspace: string;
  const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
    (await db.query(parts.reduce((s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""), ""), values)).rows) as unknown as Sql;

  beforeAll(async () => {
    await db.connect();
    await db.query("BEGIN");
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Resource OAuth test','enterprise')`;
    await sql`INSERT INTO users(id,clerk_user_id) VALUES(${owner},${"resource_owner_" + owner})`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${owner},'owner')`;
    [{ id: workspace }] = (await sql`INSERT INTO workspaces(org_id,name) VALUES(${org},'Client A') RETURNING id`) as { id: string }[];
    await sql`INSERT INTO mcp_clients(client_id,client_name,redirect_uris) VALUES(${clientId},'Resource test',${JSON.stringify([CALLBACK])}::jsonb)`;
  });
  afterAll(async () => { await db.query("ROLLBACK"); await db.end(); });

  const authorize = async (resource?: string | string[]) => {
    const target = new URL(`${ISS}/oauth/authorize`);
    for (const [key, value] of Object.entries({ client_id: clientId, redirect_uri: CALLBACK, code_challenge: "a".repeat(43), code_challenge_method: "S256", state: "s" })) target.searchParams.set(key, value);
    for (const value of [resource ?? []].flat()) target.searchParams.append("resource", value);
    const response = await handleOAuthRoute(new Request(target), target, { MCP_ISSUER: ISS, APP_BASE_URL: "https://app.example.com" }, sql);
    expect(response?.status).toBe(302);
    return new URL(response!.headers.get("location")!);
  };
  const code = async (resource: string | null) => {
    const verifier = `resource-verifier-${crypto.randomUUID()}`, value = `resource-code-${crypto.randomUUID()}`;
    const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
    await sql`INSERT INTO mcp_auth_codes(workspace_id,workspace_ids,org_id,user_id,code_hash,client_id,redirect_uri,code_challenge,expires_at,resource)
      VALUES(${workspace},${[workspace]}::uuid[],${org},${owner},${await sha256Hex(value)},${clientId},${CALLBACK},${challenge},now()+interval '10 minutes',${resource})`;
    return { grant_type: "authorization_code", code: value, code_verifier: verifier, client_id: clientId, redirect_uri: CALLBACK };
  };
  const token = async (form: Record<string, string>, resource?: string) => {
    const body = new URLSearchParams(form);
    if (resource) body.append("resource", resource);
    const request = new Request(`${ISS}/oauth/token`, { method: "POST", body });
    const response = (await handleOAuthRoute(request, new URL(request.url), { MCP_ISSUER: ISS }, sql))!;
    return { status: response.status, body: (await response.json()) as Record<string, string> };
  };
  const issued = async (resource: string | null) => {
    const result = await token(await code(resource));
    expect(result.status).toBe(200);
    return result.body;
  };
  const auth = (bearer: string, path: string) =>
    authenticateBearer(sql, new Request(`${ISS}${path}`, { headers: { authorization: `Bearer ${bearer}` } }), { MCP_ISSUER: ISS });
  const bound = async (bearer: string) =>
    ((await sql`SELECT resource FROM mcp_tokens WHERE token_hash=${await sha256Hex(bearer)}`) as { resource: string | null }[])[0]?.resource;

  it("adds the audience columns to a database that lacks them", async () => {
    await db.query("ALTER TABLE mcp_tokens DROP COLUMN IF EXISTS resource");
    await db.query("ALTER TABLE mcp_auth_codes DROP COLUMN IF EXISTS resource");
    resetOAuthResourceSchemaCache();
    expect(await ensureOAuthResourceSchema(sql as never)).toBe(true);
    const [{ n }] = (await sql`SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_name IN ('mcp_auth_codes','mcp_tokens') AND column_name='resource'`) as { n: number }[];
    expect(n).toBe(2);
  });

  it("carries one of our endpoints to the consent screen and refuses any other target", async () => {
    const consent = await authorize(`${ISS}/chatgpt/mcp/`);
    expect(consent.pathname).toBe("/mcp/consent");
    expect(consent.searchParams.get("resource")).toBe(`${ISS}/chatgpt/mcp`);
    expect((await authorize()).searchParams.has("resource")).toBe(false);
    expect((await authorize(ISS)).searchParams.get("resource")).toBe(ISS);
    expect((await authorize([`${ISS}/mcp`, `${ISS}/mcp/`])).searchParams.get("resource")).toBe(`${ISS}/mcp`);
    for (const foreign of ["https://foreign.audit.test/mcp", `${ISS}/unknown/mcp`, `${ISS}/mcp?x=1`, `${ISS}/mcp#x`, "not a url", [`${ISS}/mcp`, `${ISS}/ga4/mcp`]]) {
      const refused = await authorize(foreign);
      expect(`${refused.origin}${refused.pathname}`).toBe(CALLBACK);
      expect(refused.searchParams.get("error")).toBe("invalid_target");
      expect(refused.searchParams.get("state")).toBe("s");
    }
  });

  it("binds the token to the consented endpoint and refuses it on the others", async () => {
    const pair = await issued(`${ISS}/chatgpt/mcp`);
    expect(await bound(pair.access_token)).toBe(`${ISS}/chatgpt/mcp`);
    expect(await auth(pair.access_token, "/chatgpt/mcp")).not.toBeNull();
    expect(await auth(pair.access_token, "/chatgpt/mcp/")).not.toBeNull();
    expect(await auth(pair.access_token, "/mcp")).toBeNull();
    expect(await auth(pair.access_token, "/ga4/mcp")).toBeNull();
  });

  it("lets the shared endpoint's grant reach a source endpoint, never the plugin's", async () => {
    const pair = await issued(`${ISS}/mcp`);
    expect(await auth(pair.access_token, "/ga4/mcp")).not.toBeNull();
    expect(await auth(pair.access_token, "/chatgpt/mcp")).toBeNull();
    const source = await issued(`${ISS}/ga4/mcp`);
    expect(await auth(source.access_token, "/mcp")).toBeNull();
    expect(await auth(source.access_token, "/google-ads/mcp")).toBeNull();
  });

  it("refuses a recorded foreign audience, and a token request that widens or leaves the grant", async () => {
    const forged = await token(await code("https://foreign.audit.test/mcp"));
    expect(forged).toMatchObject({ status: 400, body: { error: "invalid_target" } });
    const narrow = await code(`${ISS}/ga4/mcp`);
    expect(await token(narrow, `${ISS}/mcp`)).toMatchObject({ status: 400, body: { error: "invalid_target" } });
    expect(await token(narrow, "https://foreign.audit.test/mcp")).toMatchObject({ status: 400, body: { error: "invalid_target" } });
    const exchanged = await token(narrow, `${ISS}/ga4/mcp`);
    expect(exchanged.status).toBe(200);
    expect(await bound(exchanged.body.access_token)).toBe(`${ISS}/ga4/mcp`);
  });

  it("keeps the audience through refresh, narrows it on request and never widens it", async () => {
    const first = await issued(`${ISS}/mcp`);
    const refresh = { grant_type: "refresh_token", client_id: clientId };
    const kept = await token({ ...refresh, refresh_token: first.refresh_token });
    expect(kept.status).toBe(200);
    expect(await bound(kept.body.access_token)).toBe(`${ISS}/mcp`);
    const narrowed = await token({ ...refresh, refresh_token: kept.body.refresh_token }, `${ISS}/ga4/mcp`);
    expect(narrowed.status).toBe(200);
    expect(await auth(narrowed.body.access_token, "/ga4/mcp")).not.toBeNull();
    expect(await auth(narrowed.body.access_token, "/mcp")).toBeNull();
    expect(await token({ ...refresh, refresh_token: narrowed.body.refresh_token }, `${ISS}/mcp`)).toMatchObject({ status: 400, body: { error: "invalid_target" } });
    const still = await token({ ...refresh, refresh_token: narrowed.body.refresh_token });
    expect(still.status).toBe(200);
    expect(await bound(still.body.access_token)).toBe(`${ISS}/ga4/mcp`);
  });

  it("binds a grant made without an audience to the endpoint of its first use", async () => {
    const pair = await issued(null);
    expect(await bound(pair.access_token)).toBeNull();
    expect(await auth(pair.access_token, "/chatgpt/mcp")).not.toBeNull();
    expect(await bound(pair.access_token)).toBe(`${ISS}/chatgpt/mcp`);
    expect(await auth(pair.access_token, "/mcp")).toBeNull();
    const refreshed = await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: pair.refresh_token });
    expect(await bound(refreshed.body.access_token)).toBe(`${ISS}/chatgpt/mcp`);

    await sql`INSERT INTO mcp_tokens(workspace_id,org_id,user_id,token_hash) VALUES(${workspace},${org},${owner},${await sha256Hex("legacy-resource")})`;
    expect(await auth("legacy-resource", "/ga4/mcp")).not.toBeNull();
    expect(await auth("legacy-resource", "/mcp")).toBeNull();
  });

  it("refuses expired and revoked tokens on their own endpoint", async () => {
    await sql`INSERT INTO mcp_tokens(workspace_id,org_id,user_id,token_hash,expires_at,resource) VALUES
      (${workspace},${org},${owner},${await sha256Hex("expired-resource")},now()-interval '1 minute',${`${ISS}/mcp`}),
      (${workspace},${org},${owner},${await sha256Hex("revoked-resource")},now()+interval '1 day',${`${ISS}/mcp`})`;
    await sql`UPDATE mcp_tokens SET revoked_at=now() WHERE token_hash=${await sha256Hex("revoked-resource")}`;
    expect(await auth("expired-resource", "/mcp")).toBeNull();
    expect(await auth("revoked-resource", "/mcp")).toBeNull();
  });
});
