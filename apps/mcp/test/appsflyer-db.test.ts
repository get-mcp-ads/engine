import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { encryptToken, decryptToken } from "@get-mcp-ads/db/crypto";
import { workspaceAccounts } from "@get-mcp-ads/db/workspaces";
import { sqlClient } from "./sql-client";
const url = process.env.DATABASE_URL_TEST;
const db = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname) ? sqlClient(url) : null;
const org = randomUUID(), other = randomUUID(), app = "com.example.qa", second = "com.example.second", key = "a".repeat(64);
let id: string;
describe.skipIf(!db)("AppsFlyer connections and selection against disposable PostgreSQL", () => {
  const sql = db?.sql!;
  beforeAll(async () => { await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Owned AppsFlyer QA','enterprise'),(${other},'Foreign QA organization','enterprise')`; });
  afterAll(async () => { await sql`DELETE FROM orgs WHERE id IN (${org},${other})`; await db!.close(); });
  it("saves encrypted credentials without granting discovered applications", async () => {
    const ciphertext = encryptToken("synthetic-appsflyer-token", key);
    const encryptedMcpToken = encryptToken("synthetic-appsflyer-mcp-token", key);
    const metadata = JSON.stringify({ available: [{ id: app, label: "Owned QA", currency: "EUR" }], scope: null, encryptedMcpToken });
    const saved = await sql<{ id: string }>`SELECT ad_save_connection(${org}::uuid,'appsflyer',NULL,${ciphertext},NULL,${metadata}::jsonb,'active',NULL) AS id`; id = saved[0].id;
    const [row] = await sql<{ encrypted_access_token: string; account_ids: string[]; metadata: unknown }>`SELECT encrypted_access_token,account_ids,metadata FROM ad_connections WHERE id=${id}`;
    expect(decryptToken(row.encrypted_access_token, key)).toBe("synthetic-appsflyer-token"); expect(row.encrypted_access_token).not.toBe("synthetic-appsflyer-token"); expect(JSON.stringify(row.metadata)).not.toContain("synthetic-appsflyer-token");
    expect(JSON.stringify(row.metadata)).not.toContain("synthetic-appsflyer-mcp-token"); expect(decryptToken((row.metadata as { encryptedMcpToken: string }).encryptedMcpToken, key)).toBe("synthetic-appsflyer-mcp-token");
    expect(row.account_ids).toEqual([]); expect(await workspaceAccounts(sql, org, org)).toEqual([]);
  });
  it("retains opaque selected app IDs and rejects undiscovered apps", async () => {
    await sql`SELECT ad_select_accounts(${org}::uuid,'appsflyer',${JSON.stringify([app])}::jsonb,NULL)`;
    expect(await workspaceAccounts(sql, org, org)).toEqual([{ platform: "appsflyer", account_id: app }]);
    await expect(sql`SELECT ad_select_accounts(${org}::uuid,'appsflyer','["foreign-app"]'::jsonb,NULL)`).rejects.toThrow("Accounts changed");
    expect(await workspaceAccounts(sql, org, org)).toEqual([{ platform: "appsflyer", account_id: app }]);
  });
  it("prevents reconnection across organizations and removes lost access on a valid reconnect", async () => {
    const ciphertext = encryptToken("synthetic-reconnected-token", key), metadata = JSON.stringify({ available: [{ id: second, label: "Second owned QA" }] });
    await expect(sql`SELECT ad_save_connection(${other}::uuid,'appsflyer',${id}::uuid,${ciphertext},NULL,${metadata}::jsonb,'active',NULL)`).rejects.toThrow("Connection no longer exists");
    await sql`SELECT ad_save_connection(${org}::uuid,'appsflyer',${id}::uuid,${ciphertext},NULL,${metadata}::jsonb,'active',NULL)`;
    const [row] = await sql<{ account_ids: string[]; encrypted_access_token: string }>`SELECT account_ids,encrypted_access_token FROM ad_connections WHERE id=${id}`;
    expect(row.account_ids).toEqual([]); expect(decryptToken(row.encrypted_access_token, key)).toBe("synthetic-reconnected-token"); expect(await workspaceAccounts(sql, org, org)).toEqual([]);
  });
});
