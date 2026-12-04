import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import worker from "../src/index";
import * as database from "../src/db";
import { authenticateBearer } from "../src/oauth";
import { createRelayKey, revokeRelayKey } from "../../web/lib/relay-keys";

const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
const ISS = "https://engine.example.com";
const ENV = { MCP_ISSUER: ISS, MCP_PUBLIC_URL: `${ISS}/mcp`, TOKEN_ENCRYPTION_KEY: "c".repeat(64) };

describe.skipIf(!local)("a relay key at the MCP endpoint", () => {
  const db = new Client({ connectionString: url });
  const org = crypto.randomUUID(), owner = crypto.randomUUID();
  const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
    (await db.query(parts.reduce((s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""), ""), values)).rows) as unknown as database.Sql;
  const previous = { issuer: process.env.MCP_ISSUER, publicUrl: process.env.MCP_PUBLIC_URL };

  beforeAll(async () => {
    process.env.MCP_ISSUER = ENV.MCP_ISSUER;
    process.env.MCP_PUBLIC_URL = ENV.MCP_PUBLIC_URL;
    await db.connect();
    await db.query("BEGIN");
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Relay key org','enterprise')`;
    await sql`INSERT INTO users(id,clerk_user_id) VALUES(${owner},${`relay_key_${owner}`})`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${owner},'owner')`;
    await sql`INSERT INTO workspaces(org_id,name) VALUES(${org},'Client A')`;
    vi.spyOn(database, "sqlFor").mockReturnValue(sql);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await db.query("ROLLBACK");
    await db.end();
    if (previous.issuer === undefined) delete process.env.MCP_ISSUER; else process.env.MCP_ISSUER = previous.issuer;
    if (previous.publicUrl === undefined) delete process.env.MCP_PUBLIC_URL; else process.env.MCP_PUBLIC_URL = previous.publicUrl;
  });

  const bearer = (secret: string, path: string) => authenticateBearer(sql, new Request(`${ISS}${path}`, { headers: { authorization: `Bearer ${secret}` } }), ENV);
  const rpc = (secret: string, method: string, params: Record<string, unknown> = {}, path = "/mcp") =>
    worker.fetch(new Request(`${ISS}${path}`, { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), ENV as never);

  it("authenticates on every MCP endpoint of the instance, for every workspace of its owner", async () => {
    const key = await createRelayKey(sql as unknown as WorkspaceSql, { orgId: org, userId: owner });
    for (const path of ["/mcp", "/chatgpt/mcp", "/claude/mcp", "/meta-ads/mcp"]) {
      const account = await bearer(key.secret, path);
      expect(account).toMatchObject({ orgId: org, userId: owner, clientId: "get-mcp-ads-cloud-relay" });
      expect(account?.workspaces?.length).toBeGreaterThan(0);
    }
  });

  it("answers initialize, tools/list and a tool call at /mcp, then stops after revocation", async () => {
    const key = await createRelayKey(sql as unknown as WorkspaceSql, { orgId: org, userId: owner });
    const init = await rpc(key.secret, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Get MCP Ads Cloud", version: "1" } });
    expect(init.status).toBe(200);
    const listed = (await (await rpc(key.secret, "tools/list")).json()) as { result: { tools: { name: string }[] } };
    const names = listed.result.tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["list_accounts", "get_capabilities"]));
    const called = (await (await rpc(key.secret, "tools/call", { name: "list_workspaces", arguments: {} })).json()) as { result: { isError?: boolean; content: { text: string }[] } };
    expect(called.result.isError).not.toBe(true);
    expect(JSON.stringify(called.result)).toContain("Client A");
    expect(await revokeRelayKey(sql as unknown as WorkspaceSql, { orgId: org, userId: owner, id: key.id })).toBe(true);
    expect(await bearer(key.secret, "/mcp")).toBeNull();
    expect((await rpc(key.secret, "tools/list")).status).toBe(401);
  });
});
