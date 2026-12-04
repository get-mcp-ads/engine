import type { XTokenSql } from "@get-mcp-ads/db/x-ads-tokens";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { amazonAdsConnection } from "@get-mcp-ads/db/amazon-ads-tokens";
import { sqlClient } from "./sql-client";
import { decryptToken, encryptToken } from "../src/crypto";
const url = process.env.DATABASE_URL_TEST;
const enabled = Boolean(url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname));
const client = enabled ? sqlClient(url!) : null;
const sql = client?.sql;
const org = crypto.randomUUID();
const key = "af".repeat(32);
const options = { clientId: "client", clientSecret: "secret", encrypt: (s: string) => encryptToken(s, key), decrypt: (s: string) => decryptToken(s, key) };
const config = () => amazonAdsConnection(sql as unknown as XTokenSql, org, options);
async function seed(expiresAt = new Date(0).toISOString()) {
  await sql!`INSERT INTO ad_connections (org_id, platform, status, encrypted_access_token, encrypted_refresh_token, account_ids, metadata)
    VALUES (${org}, 'amazon_ads', 'active', ${await encryptToken("old-access", key)}, ${await encryptToken("old-refresh", key)}, '["EU:123"]', ${JSON.stringify({ expiresAt, scope: "advertising::campaign_management" })}::jsonb)`;
}
describe.skipIf(!enabled)("Amazon refresh token rotation against PostgreSQL", () => {
  beforeAll(async () => { await sql!`INSERT INTO orgs (id, name) VALUES (${org}, 'Amazon Ads token test')`; });
  afterEach(async () => { vi.unstubAllGlobals(); await sql!`DELETE FROM ad_connections WHERE org_id = ${org}`; });
  afterAll(async () => { await sql!`DELETE FROM orgs WHERE id = ${org}`; await client!.close(); });
  it("rotates once under concurrency and saves both encrypted tokens", async () => {
    await seed(); let rotations = 0;
    vi.stubGlobal("fetch", vi.fn(async () => { rotations++; await new Promise(r => setTimeout(r, 50)); return Response.json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 7200 }); }));
    const results = await Promise.allSettled([config(), config()]);
    expect(rotations).toBe(1); expect(results.some(r => r.status === "fulfilled")).toBe(true);
    const [row] = await sql!`SELECT * FROM ad_connections WHERE org_id = ${org}`;
    expect(await decryptToken(row.encrypted_access_token as string, key)).toBe("new-access");
    expect(await decryptToken(row.encrypted_refresh_token as string, key)).toBe("new-refresh");
    expect(row.account_ids).toEqual(["EU:123"]); expect(row.metadata).not.toHaveProperty("amazonLease");
    expect(JSON.stringify(row.metadata)).not.toContain("new-refresh");
  });
  it("does not overwrite or expire a new connection during an old refresh", async () => {
    await seed(); const replacement = await encryptToken("reconnected", key);
    vi.stubGlobal("fetch", vi.fn(async () => {
      await sql!`UPDATE ad_connections SET encrypted_access_token = ${replacement}, encrypted_refresh_token = ${replacement}, metadata = '{}'::jsonb WHERE org_id = ${org}`;
      return Response.json({ access_token: "late-access", refresh_token: "late-refresh", expires_in: 7200 });
    }));
    await expect(config()).rejects.toThrow("Reconnect");
    const [row] = await sql!`SELECT * FROM ad_connections WHERE org_id = ${org}`;
    expect(row.encrypted_access_token).toBe(replacement); expect(row.status).toBe("active");
  });
  it("requires reconnection after an ambiguous refresh without replaying it", async () => {
    await seed(); const fetcher = vi.fn().mockRejectedValue(new Error("network")); vi.stubGlobal("fetch", fetcher);
    await expect(config()).rejects.toThrow("Reconnect");
    await expect(config()).rejects.toThrow("Connect"); expect(fetcher).toHaveBeenCalledTimes(1);
    const [row] = await sql!`SELECT status, metadata FROM ad_connections WHERE org_id = ${org}`;
    expect(row.status).toBe("expired"); expect(row.metadata).not.toHaveProperty("amazonLease");
  });
  it("uses current selected accounts and isolates organizations", async () => {
    await seed(new Date(Date.now() + 7_200_000).toISOString()); const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect(await config()).toMatchObject({ accessToken: "old-access", allowedAccountIds: ["EU:123"] });
    await sql!`UPDATE ad_connections SET account_ids = '[]' WHERE org_id = ${org}`;
    expect((await config()).allowedAccountIds).toEqual([]);
    await expect(amazonAdsConnection(sql as unknown as XTokenSql, crypto.randomUUID(), options)).rejects.toThrow("Connect");
    expect(fetcher).not.toHaveBeenCalled();
  });
});
