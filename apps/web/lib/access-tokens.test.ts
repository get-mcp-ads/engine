import { createHash } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import {
  AccessTokenError,
  createAccessToken,
  generateAccessToken,
  listAccessTokens,
  parseNewAccessToken,
  revokeAccessToken,
  tokenExpiry,
  tokenReach,
  tokenResource,
  tokenScope,
  tokenState,
} from "./access-tokens";

const valid = { name: " Reporting agent ", allWorkspaces: true, workspaceIds: [], write: true, expiry: "90" };

describe("access token input", () => {
  it("trims the name and keeps the defaults", () => {
    expect(parseNewAccessToken(valid)).toEqual({ name: "Reporting agent", allWorkspaces: true, workspaceIds: [], write: true, expiry: "90" });
  });

  it("refuses an empty name, an unknown expiry and an empty selection", () => {
    expect(() => parseNewAccessToken({ ...valid, name: "  " })).toThrow(AccessTokenError);
    expect(() => parseNewAccessToken({ ...valid, name: "x".repeat(101) })).toThrow(AccessTokenError);
    expect(() => parseNewAccessToken({ ...valid, expiry: "7" })).toThrow(AccessTokenError);
    expect(() => parseNewAccessToken({ ...valid, allWorkspaces: false, workspaceIds: [] })).toThrow(AccessTokenError);
    expect(() => parseNewAccessToken({ ...valid, allWorkspaces: false, workspaceIds: ["not-a-uuid"] })).toThrow(AccessTokenError);
  });

  it("treats anything but true as read only", () => {
    expect(parseNewAccessToken({ ...valid, write: "true" }).write).toBe(false);
  });

  it("drops the list when every workspace is chosen", () => {
    const id = crypto.randomUUID();
    expect(parseNewAccessToken({ ...valid, workspaceIds: [id] }).workspaceIds).toEqual([]);
    expect(parseNewAccessToken({ ...valid, allWorkspaces: false, workspaceIds: [id, id] }).workspaceIds).toEqual([id]);
  });
});

describe("access token values", () => {
  it("prefixes the secret and stores only its SHA-256", () => {
    const { token, hash } = generateAccessToken();
    expect(token).toMatch(/^gma_pat_[A-Za-z0-9_-]{43}$/);
    expect(hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(generateAccessToken().token).not.toBe(token);
  });

  it("marks read only tokens in the scope", () => {
    expect(tokenScope(true)).toBe("mcp");
    expect(tokenScope(false)).toBe("mcp read_only");
  });

  it("binds the token to the gateway endpoint", () => {
    expect(tokenResource("https://mcp.example.com")).toBe("https://mcp.example.com/mcp");
    expect(tokenResource("http://localhost:8787/")).toBe("http://localhost:8787/mcp");
  });

  it("computes the expiry from the choice", () => {
    const now = new Date("2026-12-09T12:00:00Z");
    expect(tokenExpiry("30", now)?.toISOString()).toBe("2027-01-08T12:00:00.000Z");
    expect(tokenExpiry("90", now)?.toISOString()).toBe("2027-03-09T12:00:00.000Z");
    expect(tokenExpiry("365", now)?.toISOString()).toBe("2027-12-09T12:00:00.000Z");
    expect(tokenExpiry("never", now)).toBeNull();
  });

  it("describes state and reach", () => {
    const now = Date.parse("2026-12-09T12:00:00Z");
    const base = { id: "t", name: "Reporting agent", allWorkspaces: true, workspaceIds: ["a", "b"], write: true, lastUsedAt: null, createdAt: "2026-12-01T00:00:00Z" };
    expect(tokenState({ ...base, expiresAt: null }, now).text).toBe("Active");
    expect(tokenState({ ...base, expiresAt: "2026-12-12T00:00:00Z" }, now).text).toBe("Expiring soon");
    expect(tokenState({ ...base, expiresAt: "2026-12-01T00:00:00Z" }, now).text).toBe("Expired");
    expect(tokenReach(base, false)).toBe("All workspaces · Read and write");
    expect(tokenReach({ ...base, allWorkspaces: false, write: false }, false)).toBe("2 workspaces · Read only");
    expect(tokenReach(base, true)).toBe("Read and write");
  });
});

const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);

describe.skipIf(!local)("access tokens on a real database", () => {
  const db = new Client({ connectionString: url });
  const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
    (await db.query(parts.reduce((s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""), ""), values)).rows) as unknown as WorkspaceSql;
  let org = "", owner = "", member = "", main = "", client = "", other = "";

  beforeAll(async () => {
    process.env.MCP_ISSUER = "https://mcp.example.com";
    await db.connect();
    await db.query("BEGIN");
    org = crypto.randomUUID();
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Tokens','enterprise')`;
    main = String((await sql<{ id: string }>`UPDATE workspaces SET name='Main' WHERE org_id=${org} AND is_default RETURNING id`)[0]?.id
      ?? (await sql<{ id: string }>`INSERT INTO workspaces(org_id,name,is_default) VALUES(${org},'Main',true) RETURNING id`)[0].id);
    client = (await sql<{ id: string }>`INSERT INTO workspaces(org_id,name) VALUES(${org},'Client A') RETURNING id`)[0].id;
    other = (await sql<{ id: string }>`INSERT INTO workspaces(org_id,name) VALUES(${org},'Client B') RETURNING id`)[0].id;
    owner = crypto.randomUUID();
    member = crypto.randomUUID();
    await sql`INSERT INTO users(id,clerk_user_id) VALUES(${owner},${"tok_" + owner}),(${member},${"tok_" + member})`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${owner},'owner'),(${org},${member},'member')`;
    await sql`INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) VALUES(${org},${client},${member},'read')`;
  });
  afterAll(async () => {
    await db.query("ROLLBACK");
    await db.end();
  });

  it("creates a token over every workspace and lists it", async () => {
    const { token, record } = await createAccessToken(sql, { ...parseNewAccessToken(valid), orgId: org, userId: owner });
    expect(token.startsWith("gma_pat_")).toBe(true);
    expect(record).toMatchObject({ name: "Reporting agent", allWorkspaces: true, write: true, lastUsedAt: null });
    expect(new Set(record.workspaceIds)).toEqual(new Set([main, client, other]));
    const [row] = await sql<Record<string, unknown>>`SELECT token_hash, client_id, oauth_scope, resource, refresh_token_hash FROM mcp_tokens WHERE id=${record.id}`;
    expect(String(row.client_id)).toMatch(/^personal_access_token:[0-9a-f-]{36}$/);
    expect({ ...row, client_id: undefined }).toEqual({
      client_id: undefined,
      token_hash: createHash("sha256").update(token).digest("hex"),
      oauth_scope: "mcp",
      resource: "https://mcp.example.com/mcp",
      refresh_token_hash: null,
    });
    expect((await listAccessTokens(sql, org, owner)).map((t) => t.id)).toContain(record.id);
    expect(await listAccessTokens(sql, org, member)).toEqual([]);
  });

  it("keeps a chosen list, read only and without expiry", async () => {
    const { record } = await createAccessToken(sql, {
      ...parseNewAccessToken({ ...valid, allWorkspaces: false, workspaceIds: [client], write: false, expiry: "never" }),
      orgId: org,
      userId: owner,
    });
    expect(record).toMatchObject({ allWorkspaces: false, workspaceIds: [client], write: false, expiresAt: null });
  });

  it("refuses a workspace the person cannot open", async () => {
    await expect(createAccessToken(sql, {
      ...parseNewAccessToken({ ...valid, allWorkspaces: false, workspaceIds: [other] }),
      orgId: org,
      userId: member,
    })).rejects.toThrow("unavailable");
  });

  it("gives every token its own client", async () => {
    const first = await createAccessToken(sql, { ...parseNewAccessToken(valid), orgId: org, userId: owner });
    const second = await createAccessToken(sql, { ...parseNewAccessToken(valid), orgId: org, userId: owner });
    const rows = await sql<{ client_id: string }>`SELECT client_id FROM mcp_tokens WHERE id = ANY(${[first.record.id, second.record.id]}::uuid[])`;
    expect(new Set(rows.map((r) => r.client_id)).size).toBe(2);
  });

  it("does not count expired tokens against the limit", async () => {
    const user = crypto.randomUUID();
    await sql`INSERT INTO users(id,clerk_user_id) VALUES(${user},${"tok_" + user})`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${user},'admin')`;
    for (let i = 0; i < 50; i++) await createAccessToken(sql, { ...parseNewAccessToken(valid), orgId: org, userId: user });
    await expect(createAccessToken(sql, { ...parseNewAccessToken(valid), orgId: org, userId: user })).rejects.toThrow("Revoke a token first");
    await sql`UPDATE mcp_tokens SET expires_at = now() - interval '1 day' WHERE user_id = ${user}::uuid`;
    await expect(createAccessToken(sql, { ...parseNewAccessToken(valid), orgId: org, userId: user })).resolves.toBeTruthy();
  });

  it("revokes only the person's own token", async () => {
    const { record } = await createAccessToken(sql, { ...parseNewAccessToken(valid), orgId: org, userId: owner });
    expect(await revokeAccessToken(sql, org, member, record.id)).toBe(false);
    expect(await revokeAccessToken(sql, org, owner, record.id)).toBe(true);
    expect(await revokeAccessToken(sql, org, owner, record.id)).toBe(false);
    expect((await listAccessTokens(sql, org, owner)).map((t) => t.id)).not.toContain(record.id);
  });
});
