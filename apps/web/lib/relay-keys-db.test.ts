import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { RELAY_KEY_CLIENT_ID, RELAY_KEY_LIMIT, createRelayKey, hashRelayKey, listRelayKeys, revokeRelayKey } from "./relay-keys";

const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);

describe.skipIf(!local)("relay keys against PostgreSQL", () => {
  const db = new Client({ connectionString: url });
  const org = crypto.randomUUID(), owner = crypto.randomUUID(), member = crypto.randomUUID();
  const workspaces: string[] = [];
  const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
    (await db.query(parts.reduce((s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""), ""), values)).rows) as unknown as WorkspaceSql;
  const previous = { issuer: process.env.MCP_ISSUER, publicUrl: process.env.MCP_PUBLIC_URL };

  beforeAll(async () => {
    process.env.MCP_ISSUER = "https://engine.example.com";
    process.env.MCP_PUBLIC_URL = "https://engine.example.com/mcp";
    await db.connect();
    await db.query("BEGIN");
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Relay keys','enterprise')`;
    await sql`INSERT INTO users(id,clerk_user_id) VALUES(${owner},${`relay_owner_${owner}`}),(${member},${`relay_member_${member}`})`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${owner},'owner'),(${org},${member},'member')`;
    for (const name of ["Client A", "Client B"]) workspaces.push(((await sql`INSERT INTO workspaces(org_id,name) VALUES(${org},${name}) RETURNING id`) as { id: string }[])[0].id);
    await sql`INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) VALUES(${org},${workspaces[0]},${member},'read')`;
  });
  afterEach(async () => { await sql`DELETE FROM mcp_tokens WHERE org_id = ${org}`; });
  afterAll(async () => {
    await db.query("ROLLBACK");
    await db.end();
    process.env.MCP_ISSUER = previous.issuer;
    process.env.MCP_PUBLIC_URL = previous.publicUrl;
    if (previous.issuer === undefined) delete process.env.MCP_ISSUER;
    if (previous.publicUrl === undefined) delete process.env.MCP_PUBLIC_URL;
  });

  it("creates a long-lived key bound to every workspace of its owner, stored as a hash", async () => {
    const key = await createRelayKey(sql, { orgId: org, userId: owner });
    expect(key.secret).toMatch(/^gmk_[A-Za-z0-9_-]{43}$/);
    expect(key.endpoint).toBe("https://engine.example.com/mcp");
    const [row] = (await sql`SELECT * FROM mcp_tokens WHERE id = ${key.id}`) as Record<string, unknown>[];
    expect(row).toMatchObject({ token_hash: hashRelayKey(key.secret), refresh_token_hash: null, client_id: RELAY_KEY_CLIENT_ID, label: "Cloud relay", expires_at: null, oauth_scope: "mcp", resource: "https://engine.example.com", all_workspaces: true, user_id: owner, org_id: org });
    const all = ((await sql`SELECT id FROM workspaces WHERE org_id = ${org} AND archived_at IS NULL`) as { id: string }[]).map((w) => w.id);
    expect(all).toEqual(expect.arrayContaining(workspaces));
    expect((row.workspace_ids as string[]).sort()).toEqual(all.sort());
    expect(JSON.stringify(row)).not.toContain(key.secret);
  });

  it("lists a person's relay keys only, and revokes them", async () => {
    const mine = await createRelayKey(sql, { orgId: org, userId: owner });
    const theirs = await createRelayKey(sql, { orgId: org, userId: member });
    await sql`INSERT INTO mcp_tokens(workspace_id,org_id,user_id,token_hash,client_id,label) VALUES(${workspaces[0]},${org},${owner},'other-hash','mcp_claude','Client MCP')`;
    expect((await listRelayKeys(sql, { orgId: org, userId: owner })).map((k) => k.id)).toEqual([mine.id]);
    expect(await revokeRelayKey(sql, { orgId: org, userId: owner, id: theirs.id })).toBe(false);
    expect(await revokeRelayKey(sql, { orgId: org, userId: owner, id: "not-a-uuid" })).toBe(false);
    expect(await revokeRelayKey(sql, { orgId: org, userId: owner, id: mine.id })).toBe(true);
    expect(await revokeRelayKey(sql, { orgId: org, userId: owner, id: mine.id })).toBe(false);
    const [listed] = await listRelayKeys(sql, { orgId: org, userId: owner });
    expect(listed.revokedAt).not.toBeNull();
    const [{ revoked }] = (await sql`SELECT count(*)::int AS revoked FROM mcp_tokens WHERE client_id = 'mcp_claude' AND revoked_at IS NOT NULL`) as { revoked: number }[];
    expect(revoked).toBe(0);
  });

  it("caps live keys per person", async () => {
    for (let i = 0; i < RELAY_KEY_LIMIT; i++) await createRelayKey(sql, { orgId: org, userId: owner });
    await expect(createRelayKey(sql, { orgId: org, userId: owner })).rejects.toThrow("Revoke one");
  });
});
