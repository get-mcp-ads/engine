import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { reserveRate } from "../src/rate-limit";
import { windowStart } from "../src/limits";
import type { Sql } from "../src/db";

const url = process.env.RATE_DATABASE_URL_TEST;
describe.skipIf(!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname))("pooled rate limits on PostgreSQL", () => {
  const schema = `rate_test_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ connectionString: url });
  const pool = new Pool({ connectionString: url, options: `-c search_path=${schema}`, max: 20 });
  const now = new Date("2026-09-27T20:20:00Z");
  const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
    (await pool.query(parts.map((p, i) => p + (i < values.length ? `$${i + 1}` : "")).join(""), values)).rows
  ) as unknown as Sql;
  const call = (platform: "reddit_ads" | "meta_ads" = "reddit_ads", org = "org", at = now, options = {}) =>
    reserveRate(sql, platform, org, `${platform === "reddit_ads" ? "reddit" : "meta"}_get_insights`, { account_id: "account" }, "account_id", at, options);
  const units = async (scope: string) => Number((await pool.query("SELECT coalesce(sum(units),0) AS n FROM rate_windows WHERE scope=$1", [scope])).rows[0].n);
  const seed = async (scope: string, n: number, at = now, unit: "hour" | "day" = "hour") =>
    pool.query("INSERT INTO rate_windows VALUES($1,$2,$3)", [scope, windowStart(unit, at), n]);
  beforeAll(async () => {
    await admin.query(`CREATE SCHEMA ${schema}`);
    await pool.query("CREATE TABLE rate_windows(scope text, window_start integer, units integer NOT NULL, PRIMARY KEY(scope,window_start))");
  });
  beforeEach(async () => { await pool.query("TRUNCATE rate_windows"); });
  afterAll(async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });

  it("never refuses a customer, far past the old burst and hourly caps, and counts every unit for the Usage page", async () => {
    const results = await Promise.all(Array.from({ length: 100 }, () => call("meta_ads")));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await units("pool:org:hour")).toBe(500);
    expect(await units("usage:org:meta_ads:hour")).toBe(500);
    expect(await units("burst:org:meta_ads:minute")).toBe(0);
    expect(await units("app:meta_ads:hour")).toBe(0);
    await seed("pool:busy:hour", 50_000);
    expect(await call("reddit_ads", "busy")).toEqual({ ok: true });
    expect(await units("pool:busy:hour")).toBe(50_005);
  });

  it("keeps organisations apart in the counts", async () => {
    await call("meta_ads", "org-a");
    await call("meta_ads", "org-b");
    await call("meta_ads", "org-b");
    expect(await units("pool:org-a:hour")).toBe(5);
    expect(await units("pool:org-b:hour")).toBe(10);
  });
});
