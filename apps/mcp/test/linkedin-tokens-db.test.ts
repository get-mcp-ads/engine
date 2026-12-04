import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { linkedinConnection } from "@get-mcp-ads/db/linkedin-tokens";
import type { XTokenSql } from "@get-mcp-ads/db/x-ads-tokens";
import { sqlClient } from "./sql-client";
import { encryptToken, decryptToken } from "../src/crypto";
const url = process.env.DATABASE_URL_TEST;
const enabled = Boolean(url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname));
const client = enabled ? sqlClient(url!) : null, sql = client?.sql;
const orgId = crypto.randomUUID(), connectionId = crypto.randomUUID(), key = "af".repeat(32);
const options = { connectionId, clientId: "client", clientSecret: "secret", encrypt: (value: string) => encryptToken(value, key), decrypt: (value: string) => decryptToken(value, key) };
const config = () => linkedinConnection(sql as unknown as XTokenSql, orgId, options);
async function seed(expiresAt = new Date(0).toISOString(), refresh: string | null = "old-refresh") {
  await sql!`INSERT INTO ad_connections (id, org_id, platform, status, encrypted_access_token, encrypted_refresh_token, account_ids, metadata)
    VALUES (${connectionId}, ${orgId}, 'linkedin_ads', 'active', ${await encryptToken("old-access", key)}, ${refresh ? await encryptToken(refresh, key) : null}, '["1","2"]', ${JSON.stringify({ expiresAt, scope: "r_ads,rw_ads" })}::jsonb)`;
}
describe.skipIf(!enabled)("LinkedIn renewal against PostgreSQL", () => {
  beforeAll(async () => { await sql!`INSERT INTO orgs (id, name) VALUES (${orgId}, 'LinkedIn renewal test')`; });
  afterEach(async () => { vi.unstubAllGlobals(); await sql!`DELETE FROM ad_connections WHERE org_id = ${orgId}`; });
  afterAll(async () => { await sql!`DELETE FROM orgs WHERE id = ${orgId}`; await client!.close(); });
  it("renews once under concurrency and saves only encrypted tokens", async () => {
    await seed(); let renewals = 0;
    vi.stubGlobal("fetch", vi.fn(async () => { renewals++; await new Promise(resolve => setTimeout(resolve, 50)); return Response.json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 7200, refresh_token_expires_in: 86400 }); }));
    const results = await Promise.allSettled([config(), config()]);
    expect(renewals).toBe(1); expect(results.some(result => result.status === "fulfilled")).toBe(true);
    const [row] = await sql!`SELECT * FROM ad_connections WHERE id = ${connectionId}`;
    expect(await decryptToken(row.encrypted_access_token as string, key)).toBe("new-access");
    expect(await decryptToken(row.encrypted_refresh_token as string, key)).toBe("new-refresh");
    expect(row.metadata).toMatchObject({ hasRefreshToken: true, linkedinRefreshExpiresAt: expect.any(String) });
    expect(row.metadata).not.toHaveProperty("linkedinLease"); expect(JSON.stringify(row.metadata)).not.toContain("new-refresh");
    expect(row.account_ids).toEqual(["1", "2"]);
  });
  it("does not overwrite or expire a new connection during an old refresh", async () => {
    await seed(); const replacement = await encryptToken("reconnected", key);
    vi.stubGlobal("fetch", vi.fn(async () => {
      await sql!`UPDATE ad_connections SET encrypted_access_token = ${replacement}, encrypted_refresh_token = ${replacement}, metadata = '{}'::jsonb WHERE id = ${connectionId}`;
      return Response.json({ access_token: "late-access", refresh_token: "late-refresh", expires_in: 7200 });
    }));
    await expect(config()).rejects.toThrow("Reconnect");
    const [row] = await sql!`SELECT * FROM ad_connections WHERE id = ${connectionId}`;
    expect(row.encrypted_access_token).toBe(replacement); expect(row.status).toBe("active");
  });
  it("cannot resurrect a disconnected connection after refresh", async () => {
    await seed();
    vi.stubGlobal("fetch", vi.fn(async () => {
      await sql!`DELETE FROM ad_connections WHERE id = ${connectionId}`;
      return Response.json({ access_token: "late-access", refresh_token: "late-refresh", expires_in: 7200 });
    }));
    await expect(config()).rejects.toThrow("Reconnect");
    expect(await sql!`SELECT id FROM ad_connections WHERE id = ${connectionId}`).toHaveLength(0);
  });
  it("requires reconnection after an ambiguous renewal and never replays it", async () => {
    await seed(); const fetcher = vi.fn().mockRejectedValue(new Error("network private-refresh")); vi.stubGlobal("fetch", fetcher);
    await expect(config()).rejects.toThrow("Reconnect"); await expect(config()).rejects.toThrow("Connect"); expect(fetcher).toHaveBeenCalledTimes(1);
    const [row] = await sql!`SELECT status, metadata FROM ad_connections WHERE id = ${connectionId}`;
    expect(row.status).toBe("expired"); expect(row.metadata).not.toHaveProperty("linkedinLease");
  });
  it("uses the exact tenant connection and the current selected accounts", async () => {
    await seed(new Date(Date.now() + 7_200_000).toISOString()); const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect(await config()).toMatchObject({ accessToken: "old-access", allowedAccountIds: ["1", "2"] });
    await sql!`UPDATE ad_connections SET account_ids = '[]' WHERE id = ${connectionId}`;
    expect((await config()).allowedAccountIds).toEqual([]);
    await expect(linkedinConnection(sql as unknown as XTokenSql, crypto.randomUUID(), options)).rejects.toThrow("Connect");
    await expect(linkedinConnection(sql as unknown as XTokenSql, orgId, { ...options, connectionId: crypto.randomUUID() })).rejects.toThrow("Connect");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("preserves an existing refresh token if the provider does not rotate it", async () => {
    await seed();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ access_token: "new-access", expires_in: 7200 })));
    expect((await config()).accessToken).toBe("new-access");
    const [row] = await sql!`SELECT encrypted_refresh_token FROM ad_connections WHERE id = ${connectionId}`;
    expect(await decryptToken(row.encrypted_refresh_token as string, key)).toBe("old-refresh");
  });
  it("keeps a legacy grant usable until expiry and then requires reconnection", async () => {
    await seed(new Date(Date.now() + 30_000).toISOString(), null); const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect((await config()).accessToken).toBe("old-access");
    await sql!`UPDATE ad_connections SET metadata = metadata || '{"expiresAt":"2000-01-01T00:00:00Z"}'::jsonb WHERE id = ${connectionId}`;
    await expect(config()).rejects.toThrow("expired"); expect(fetcher).not.toHaveBeenCalled();
  });
  it("uses the web renewal delegate when the Worker holds no client secret", async () => {
    await seed(); const fetcher = vi.fn(), delegate = vi.fn(async () => ({ accessToken: "delegated", allowedAccountIds: ["1"], scope: "r_ads,rw_ads" })); vi.stubGlobal("fetch", fetcher);
    expect(await linkedinConnection(sql as unknown as XTokenSql, orgId, { ...options, clientSecret: undefined, delegate })).toMatchObject({ accessToken: "delegated" });
    expect(delegate).toHaveBeenCalledTimes(1); expect(fetcher).not.toHaveBeenCalled();
  });
});
