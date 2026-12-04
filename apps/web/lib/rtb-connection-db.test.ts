import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { decryptToken } from "@get-mcp-ads/db/crypto";
import { encodeRtbBasicCredentials } from "@get-mcp-ads/db/rtbhouse";
import { saveConnection, disconnectPlatform } from "./connections";

const url = process.env.DATABASE_URL_TEST;
const enabled = Boolean(url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname));
const pool = enabled ? new Pool({ connectionString: url }) : null;
const org = crypto.randomUUID();
const key = "de".repeat(32);

describe.skipIf(!enabled)("RTB House connection persistence in local PostgreSQL", () => {
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!); vi.stubEnv("TOKEN_ENCRYPTION_KEY", key);
    await pool!.query("INSERT INTO orgs (id, name) VALUES ($1, $2)", [org, "RTB connection test"]);
  });
  afterAll(async () => { await pool!.query("DELETE FROM orgs WHERE id = $1", [org]); await pool!.end(); vi.unstubAllEnvs(); });
  it("encrypts tokens, preserves only still-accessible selections and deletes credentials on disconnect", async () => {
    const tokenSet = (accessToken: string) => ({ accessToken, refreshToken: null, expiresIn: 3600, scope: null, raw: {} });
    await saveConnection(org, "rtb_house", tokenSet("first-test-token"), [{ id: "A", label: "A" }, { id: "B", label: "B" }]);
    let row = (await pool!.query("SELECT * FROM ad_connections WHERE org_id = $1", [org])).rows[0];
    expect(row.account_ids).toEqual([]);
    expect(decryptToken(row.encrypted_access_token, key)).toBe("first-test-token");
    expect(JSON.stringify(row.metadata)).not.toContain("first-test-token");
    await pool!.query("UPDATE ad_connections SET account_ids = '[\"A\",\"B\"]', encrypted_refresh_token = 'obsolete' WHERE org_id = $1", [org]);
    await saveConnection(org, "rtb_house", tokenSet("replacement-test-token"), [{ id: "B", label: "B" }, { id: "C", label: "C" }], row.id);
    row = (await pool!.query("SELECT * FROM ad_connections WHERE org_id = $1", [org])).rows[0];
    expect(row.account_ids).toEqual(["B"]); // C is discoverable, never automatically exposed.
    expect(row.encrypted_refresh_token).toBeNull();
    expect(decryptToken(row.encrypted_access_token, key)).toBe("replacement-test-token");
    const login = encodeRtbBasicCredentials("client@example.com", "secret-password");
    await saveConnection(org, "rtb_house", { ...tokenSet(login), expiresIn: null }, [{ id: "B", label: "B" }], row.id);
    row = (await pool!.query("SELECT * FROM ad_connections WHERE org_id = $1", [org])).rows[0];
    expect(decryptToken(row.encrypted_access_token, key)).toBe(login);
    expect(JSON.stringify(row)).not.toMatch(/client@example.com|secret-password/);
    expect(row.metadata).toMatchObject({ authMethod: "basic", expiresAt: null });
    expect(row.account_ids).toEqual(["B"]);
    await saveConnection(org, "rtb_house", tokenSet("back-to-token"), [{ id: "B", label: "B" }], row.id);
    row = (await pool!.query("SELECT * FROM ad_connections WHERE org_id = $1", [org])).rows[0];
    expect(row.metadata).toMatchObject({ authMethod: "api_token", expiresAt: expect.any(String) });
    expect(decryptToken(row.encrypted_access_token, key)).toBe("back-to-token");
    expect(await disconnectPlatform(org, "rtb_house")).toEqual([{ id: row.id, accountIds: ["B"] }]);
    expect((await pool!.query("SELECT id FROM ad_connections WHERE org_id = $1", [org])).rows).toEqual([]);
    expect(await disconnectPlatform(org, "rtb_house")).toEqual([]);
  });
});
