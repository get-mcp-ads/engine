import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { sqlClient } from "./sql-client";
import { encryptToken, decryptToken } from "../src/crypto";
import { maintainRtbConnections, maintainRtbToken, rtbConfig } from "../src/rtb-house-tokens";
import { encodeRtbBasicCredentials } from "@get-mcp-ads/db/rtbhouse";
import type { Sql } from "../src/db";

const url = process.env.DATABASE_URL_TEST;
const enabled = Boolean(url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname));
const client = enabled ? sqlClient(url!) : null;
const sql = client?.sql;
const org = crypto.randomUUID();
const otherOrg = crypto.randomUUID();
const env = { TOKEN_ENCRYPTION_KEY: "ac".repeat(32) };
const oldToken = "old-test-token";
const newToken = "new-test-token";
const expiry = () => new Date(Date.now() + 30 * 86_400_000).toISOString();
const response = (data: unknown) => Response.json({ status: "ok", data });

describe.skipIf(!enabled)("RTB House rotation against PostgreSQL", () => {
  beforeAll(async () => {
    expect(readFileSync(new URL("../../../packages/db/drizzle/0020_rtb_house.sql", import.meta.url), "utf8")).toContain("ADD VALUE IF NOT EXISTS");
    await sql!`INSERT INTO orgs (id, name) VALUES (${org}, 'RTB test'), (${otherOrg}, 'RTB other org')`;
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await sql!`DELETE FROM ad_connections WHERE org_id IN (${org}, ${otherOrg})`;
  });
  afterAll(async () => { await sql!`DELETE FROM orgs WHERE id IN (${org}, ${otherOrg})`; await client!.close(); });

  async function seed() {
    const encrypted = await encryptToken(oldToken, env.TOKEN_ENCRYPTION_KEY);
    await sql!`INSERT INTO ad_connections (org_id, platform, encrypted_access_token, status, account_ids, metadata)
      VALUES (${org}, 'rtb_house', ${encrypted}, 'active', '["advA"]', ${JSON.stringify({ expiresAt: new Date(Date.now() + 100_000).toISOString(), available: [{ id: "advA" }] })}::jsonb)`;
  }

  it("rotates once across concurrent isolates and persists the encrypted replacement", async () => {
    await seed();
    let rotations = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => {
      if (url.pathname.endsWith("/rotate")) { rotations++; return response({ token: newToken, expiresAt: expiry() }); }
      await new Promise(resolve => setTimeout(resolve, 20));
      return response({ expiresAt: new Date(Date.now() + 100_000).toISOString() });
    }));
    await Promise.all([maintainRtbToken(sql as Sql, env, org), maintainRtbToken(sql as Sql, env, org)]);
    expect(rotations).toBe(1);
    const [row] = await sql!`SELECT * FROM ad_connections WHERE org_id = ${org}`;
    expect(await decryptToken(row.encrypted_access_token as string, env.TOKEN_ENCRYPTION_KEY)).toBe(newToken);
    expect(JSON.stringify(row.metadata)).not.toContain(newToken);
    expect(row.account_ids).toEqual(["advA"]);
    expect(row.metadata).not.toHaveProperty("rtbLease");
  });
  it("does not overwrite a reconnection made during rotation", async () => {
    await seed();
    const replacement = await encryptToken("reconnected-token", env.TOKEN_ENCRYPTION_KEY);
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => {
      if (url.pathname.endsWith("/rotate")) {
        await sql!`UPDATE ad_connections SET encrypted_access_token = ${replacement}, metadata = '{}'::jsonb WHERE org_id = ${org}`;
        return response({ token: newToken, expiresAt: expiry() });
      }
      return response({ expiresAt: new Date(Date.now() + 100_000).toISOString() });
    }));
    await maintainRtbToken(sql as Sql, env, org);
    const [row] = await sql!`SELECT encrypted_access_token FROM ad_connections WHERE org_id = ${org}`;
    expect(row.encrypted_access_token).toBe(replacement);
  });
  it("marks revoked credentials expired without storing provider response bodies", async () => {
    await seed(); vi.stubGlobal("fetch", vi.fn(async () => new Response(oldToken, { status: 401 })));
    await expect(maintainRtbToken(sql as Sql, env, org)).rejects.toThrow("Reconnect");
    const [row] = await sql!`SELECT status, metadata FROM ad_connections WHERE org_id = ${org}`;
    expect(row.status).toBe("expired"); expect(JSON.stringify(row.metadata)).not.toContain(oldToken);
  });
  it("keeps transient failures retryable and releases the lease", async () => {
    await seed(); vi.stubGlobal("fetch", vi.fn(async () => new Response("unavailable", { status: 503 })));
    await expect(maintainRtbToken(sql as Sql, env, org)).rejects.toThrow("later");
    const [row] = await sql!`SELECT status, metadata FROM ad_connections WHERE org_id = ${org}`;
    expect(row.status).toBe("active"); expect(row.metadata).not.toHaveProperty("rtbLease");
  });
  it("enforces organisation and current account selection when resolving credentials", async () => {
    await seed();
    await sql!`UPDATE ad_connections SET metadata = jsonb_build_object('expiresAt', ${expiry()}::text) WHERE org_id = ${org}`;
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(rtbConfig(sql as Sql, env, otherOrg, "advA")).rejects.toThrow("Reconnect");
    await expect(rtbConfig(sql as Sql, env, org, "foreign")).rejects.toThrow("no longer selected");
    expect(await rtbConfig(sql as Sql, env, org, "advA")).toEqual({ accessToken: oldToken });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("resolves a Basic login with account isolation and never rotates it, including from cron", async () => {
    await seed();
    const credential = encodeRtbBasicCredentials("client@example.com", "secret-password");
    const encrypted = await encryptToken(credential, env.TOKEN_ENCRYPTION_KEY);
    await sql!`UPDATE ad_connections SET encrypted_access_token = ${encrypted}, metadata = '{"authMethod":"basic","expiresAt":null}'::jsonb WHERE org_id = ${org}`;
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await maintainRtbToken(sql as Sql, env, org);
    const cronSql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const rows = await (sql as Sql)(strings, ...values);
      return strings.join("").includes("SELECT org_id") ? rows.filter(row => row.org_id === org) : rows;
    }) as Sql;
    await maintainRtbConnections(cronSql, env);
    expect(await rtbConfig(sql as Sql, env, org, "advA")).toEqual({ accessToken: credential });
    await expect(rtbConfig(sql as Sql, env, org, "foreign")).rejects.toThrow("no longer selected");
    await expect(rtbConfig(sql as Sql, env, otherOrg, "advA")).rejects.toThrow("Reconnect");
    expect(fetcher).not.toHaveBeenCalled();
    const [row] = await sql!`SELECT metadata, status FROM ad_connections WHERE org_id = ${org}`;
    expect(row.status).toBe("active"); expect(row.metadata).toEqual({ authMethod: "basic", expiresAt: null });
  });
});
