import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { decryptToken } from "@get-mcp-ads/db/crypto";
import { saveConnection, autoSelectSingleAccount } from "./connections";

const url = process.env.DATABASE_URL_TEST;
const enabled = Boolean(url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname));
const pool = enabled ? new Pool({ connectionString: url }) : null;
const org = crypto.randomUUID();
const key = "ad".repeat(32);
const tokens = (environment: string) => ({ accessToken: "adjust-private-test-token", refreshToken: null, expiresIn: null, scope: null, raw: { environment, ignored: "not-metadata" } });

describe.skipIf(!enabled)("Adjust encrypted application connections in local PostgreSQL", () => {
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!); vi.stubEnv("TOKEN_ENCRYPTION_KEY", key);
    await pool!.query("INSERT INTO orgs (id, name, plan) VALUES ($1, $2, 'enterprise')", [org, "Adjust connection QA"]);
  });
  afterAll(async () => { await pool!.query("DELETE FROM orgs WHERE id = $1", [org]); await pool!.end(); vi.unstubAllEnvs(); });
  it("encrypts the reporting token and requires explicit selection even for a single app", async () => {
    const apps = [{ id: "opaque-app", label: "QA application" }];
    const id = await saveConnection(org, "adjust", tokens("sandbox"), apps);
    expect(await autoSelectSingleAccount(org, "adjust", apps, id)).toBeNull();
    const row = (await pool!.query("SELECT * FROM ad_connections WHERE id = $1", [id])).rows[0];
    expect(row.account_ids).toEqual([]);
    expect(decryptToken(row.encrypted_access_token, key)).toBe("adjust-private-test-token");
    expect(JSON.stringify(row.metadata)).not.toMatch(/adjust-private-test-token|not-metadata/);
    expect(row.metadata.environment).toBe("sandbox");
    await pool!.query("SELECT ad_select_accounts($1, 'adjust', $2::jsonb, 100)", [org, JSON.stringify(["opaque-app"])]);
    const updated = await saveConnection(org, "adjust", tokens("sandbox"), apps, id);
    expect(updated).toBe(id);
    const live = (await pool!.query("SELECT * FROM ad_connections WHERE id = $1", [id])).rows[0];
    expect(live.account_ids).toEqual(["opaque-app"]); expect(live.metadata.environment).toBe("sandbox");
    await expect(saveConnection(org, "adjust", tokens("production"), apps, id)).rejects.toMatchObject({ cause: { message: "Connection environment cannot be changed." } });
    const other = await saveConnection(org, "adjust", tokens("production"), apps);
    expect(other).not.toBe(id);
    expect((await pool!.query("SELECT account_ids FROM ad_connections WHERE id = $1", [other])).rows[0].account_ids).toEqual([]);
  });
  it("refuses an absent or invalid environment before storing a connection", async () => {
    await expect(saveConnection(org, "adjust", tokens("typo"), [{ id: "new-app", label: "New" }])).rejects.toThrow("explicit reporting environment");
  });
});
