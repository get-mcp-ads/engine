import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { saveConnection } from "./connections";

const url = process.env.DATABASE_URL_TEST;
const enabled = Boolean(url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname));
const pool = enabled ? new Pool({ connectionString: url }) : null;
const org = crypto.randomUUID();
const tokens = (accessToken: string) => ({ accessToken, refreshToken: "refresh", expiresIn: 3600, scope: "ads_read", raw: {} });
const rows = async () => (await pool!.query("SELECT id, metadata FROM ad_connections WHERE org_id = $1 AND platform = 'meta_ads' ORDER BY created_at", [org])).rows;

describe.skipIf(!enabled)("adding a login that is already connected", () => {
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!); vi.stubEnv("TOKEN_ENCRYPTION_KEY", "ab".repeat(32));
    await pool!.query("INSERT INTO orgs (id, name) VALUES ($1, $2)", [org, "Same login test"]);
  });
  afterAll(async () => { await pool!.query("DELETE FROM orgs WHERE id = $1", [org]); await pool!.end(); vi.unstubAllEnvs(); });

  it("refreshes the connection that sees the same accounts, and adds one that sees others", async () => {
    const first = await saveConnection(org, "meta_ads", tokens("a1"), [{ id: "act_2", label: "UK" }, { id: "act_1", label: "FR" }]);
    const again = await saveConnection(org, "meta_ads", tokens("a2"), [{ id: "act_1", label: "FR" }, { id: "act_2", label: "UK" }]);
    expect(again).toBe(first);
    expect(await rows()).toHaveLength(1);
    const other = await saveConnection(org, "meta_ads", tokens("b1"), [{ id: "act_9", label: "DE" }]);
    expect(other).not.toBe(first);
    expect(await rows()).toHaveLength(2);
    await saveConnection(org, "meta_ads", tokens("c1"), [{ id: "act_1", label: "FR" }, { id: "act_2", label: "UK" }, { id: "act_3", label: "IT" }]);
    expect(await rows()).toHaveLength(3);
  });
});
