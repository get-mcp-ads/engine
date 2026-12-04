import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { Pool } from "pg";
import { decryptToken, encryptToken } from "@get-mcp-ads/db/crypto";
import { appleConnection, type AppleSql } from "@get-mcp-ads/db/apple-connection";
import { saveConnection, disconnectPlatform } from "./connections";

const url = process.env.DATABASE_URL_TEST;
const enabled = Boolean(url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname));
const pool = enabled ? new Pool({ connectionString: url }) : null;
const org = crypto.randomUUID();
const key = "de".repeat(32);
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const env = { ADS_APPLE_CLIENT_ID: "SEARCHADS.test", ADS_APPLE_TEAM_ID: "SEARCHADS.team", ADS_APPLE_KEY_ID: "key", ADS_APPLE_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
const cipher = { encrypt: async (v: string) => encryptToken(v, key), decrypt: async (v: string) => decryptToken(v, key) };
const query: AppleSql = async (strings, ...values) => (await pool!.query(strings.reduce((s, part, i) => s + (i ? `$${i}` : "") + part, ""), values)).rows;
const tokens = (accessToken = "original-test-access", refreshToken: string | null = "original-test-refresh", userId = "1") => ({ accessToken, refreshToken, expiresIn: 3600, scope: "searchads", raw: { appleUserId: userId, appleOrgId: "42" } });
const accounts = [{ id: "100", label: "Account 100" }, { id: "200", label: "Account 200" }];
async function seed(expired = false) {
  await saveConnection(org, "apple_ads", tokens(), accounts);
  await pool!.query("UPDATE ad_connections SET account_ids = '[\"100\",\"200\"]'::jsonb, metadata = metadata || jsonb_build_object('expiresAt', $2::text) WHERE org_id = $1 AND platform = 'apple_ads'", [org, new Date(Date.now() + (expired ? -60_000 : 3600_000)).toISOString()]);
}
const read = async () => (await pool!.query("SELECT * FROM ad_connections WHERE org_id = $1 AND platform = 'apple_ads'", [org])).rows[0];
function deferredRefresh() {
  let release!: () => void, started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const fetcher = vi.fn(async () => { started(); await blocked; return Response.json({ access_token: "rotated-access", refresh_token: "rotated-refresh", expires_in: 3600 }); });
  vi.stubGlobal("fetch", fetcher);
  return { release, ready, fetcher };
}

describe.skipIf(!enabled)("Apple connection lifecycle against local PostgreSQL", () => {
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!); vi.stubEnv("TOKEN_ENCRYPTION_KEY", key);
    await pool!.query("INSERT INTO orgs (id, name) VALUES ($1, $2)", [org, "Apple connection acceptance test"]);
  });
  afterEach(async () => { await disconnectPlatform(org, "apple_ads"); vi.unstubAllGlobals(); });
  afterAll(async () => { await pool!.query("DELETE FROM orgs WHERE id = $1", [org]); await pool!.end(); vi.unstubAllEnvs(); });

  it("encrypts both tokens, records identity, and intersects the selection on a new user grant", async () => {
    await seed();
    const before = await read();
    expect(decryptToken(before.encrypted_access_token, key)).toBe("original-test-access");
    expect(decryptToken(before.encrypted_refresh_token, key)).toBe("original-test-refresh");
    expect(JSON.stringify(before.metadata)).not.toContain("original-test");
    expect(before.metadata.appleUserId).toBe("1");
    await saveConnection(org, "apple_ads", tokens("new-access", "new-refresh", "2"), [{ id: "200", label: "200" }, { id: "300", label: "300" }], before.id);
    const after = await read();
    expect(after.account_ids).toEqual(["200"]);
    expect(after.metadata.appleUserId).toBe("2");
    expect(decryptToken(after.encrypted_refresh_token, key)).toBe("new-refresh");
    await expect(saveConnection(org, "apple_ads", tokens("bad-access", null), accounts)).rejects.toThrow("refresh token");
    expect((await read()).encrypted_access_token).toBe(after.encrypted_access_token);
  });
  it("does not refresh a valid token and refuses an unselected account or another workspace", async () => {
    await seed(); const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect(await appleConnection(query, env, cipher, org, "100")).toEqual({ accessToken: "original-test-access" });
    await expect(appleConnection(query, env, cipher, org, "300")).rejects.toThrow("Connect Apple");
    await expect(appleConnection(query, env, cipher, crypto.randomUUID(), "100")).rejects.toThrow("Connect Apple");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("serializes refreshes across callers and atomically rotates encrypted tokens", async () => {
    await seed(true); const gate = deferredRefresh();
    const first = appleConnection(query, env, cipher, org, "100"); await gate.ready;
    await expect(appleConnection(query, env, cipher, org, "100")).rejects.toThrow("being refreshed");
    gate.release(); expect(await first).toEqual({ accessToken: "rotated-access" });
    expect(gate.fetcher).toHaveBeenCalledTimes(1);
    const row = await read();
    expect(decryptToken(row.encrypted_refresh_token, key)).toBe("rotated-refresh");
    expect(row.metadata.appleLease).toBeUndefined();
  });
  it("cannot overwrite a fresh consent while an old refresh is in flight", async () => {
    await seed(true); const gate = deferredRefresh();
    const first = appleConnection(query, env, cipher, org, "100"); await gate.ready;
    await saveConnection(org, "apple_ads", tokens("reconnected-access", "reconnected-refresh", "2"), accounts, (await read()).id);
    gate.release(); expect(await first).toEqual({ accessToken: "reconnected-access" });
    const row = await read();
    expect(decryptToken(row.encrypted_refresh_token, key)).toBe("reconnected-refresh");
    expect(row.metadata.appleUserId).toBe("2");
  });
  it("cannot resurrect a disconnected grant after refresh completes", async () => {
    await seed(true); const gate = deferredRefresh();
    const first = appleConnection(query, env, cipher, org, "100"); await gate.ready;
    await disconnectPlatform(org, "apple_ads"); gate.release();
    await expect(first).rejects.toThrow("connection or account selection changed");
    expect(await read()).toBeUndefined();
  });
  it("marks revoked grants expired, while keeping transport errors retryable", async () => {
    await seed(true);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network"); }));
    await expect(appleConnection(query, env, cipher, org, "100")).rejects.toThrow("Try again later");
    expect((await read()).status).toBe("active");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "invalid_grant" }, { status: 400 })));
    await expect(appleConnection(query, env, cipher, org, "100")).rejects.toThrow("Reconnect Apple");
    expect((await read()).status).toBe("expired");
  });
});
