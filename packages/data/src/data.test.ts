import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import {
  accountKey,
  DataError,
  reportSchema,
  requireAccounts,
  type Principal,
  type Sql,
} from "./contracts";
import {
  authenticateKey,
  changeKey,
  createKey,
  dashboardPrincipal,
  keyPrincipal,
  listKeys,
  monthPeriod,
  reserveRequest,
  rotateKey,
} from "./keys";
import { dashboardToken, readDashboardToken } from "./crypto";
import { csvCell, demoReport } from "./format";
import { createJob, readJob, createSync, changeSync } from "./store";
import { limitsFor } from "./policy";

const sample = {
  source: "meta_ads",
  account_ids: ["act_1"],
  date_range: { start: "2026-09-01", end: "2026-09-02" },
  dimensions: ["date", "campaign_id"],
  metrics: ["spend", "clicks"],
};
describe("Data contracts", () => {
  it("rejects invalid calendar dates, inverted ranges, duplicate fields and unknown options", () => {
    expect(
      reportSchema.safeParse({
        ...sample,
        date_range: { start: "2026-02-30", end: "2026-03-01" },
      }).success,
    ).toBe(false);
    expect(
      reportSchema.safeParse({
        ...sample,
        date_range: { start: "2026-09-02", end: "2026-09-01" },
      }).success,
    ).toBe(false);
    expect(
      reportSchema.safeParse({ ...sample, dimensions: ["date", "date"] })
        .success,
    ).toBe(false);
    expect(reportSchema.safeParse({ ...sample, confirm: true }).success).toBe(
      false,
    );
  });
  it("keeps monetary values numeric while neutralizing spreadsheet formulas in text", () => {
    expect(csvCell(-1)).toBe("-1");
    expect(csvCell('=IMPORTXML("a")')).toBe('"\'=IMPORTXML(""a"")"');
    expect(csvCell("a,b\nc")).toBe('"a,b\nc"');
  });
  it("does not confuse source account namespaces", () => {
    expect(accountKey({ source: "meta_ads", account_id: "123" })).not.toBe(
      accountKey({ source: "google_ads", account_id: "123" }),
    );
  });
  it("authenticates short lived dashboard tokens and rejects tampering", async () => {
    const orgId = crypto.randomUUID(),
      userId = crypto.randomUUID();
    const token = await dashboardToken(orgId, userId, "test-secret");
    expect(await readDashboardToken(token, "test-secret")).toEqual({
      orgId,
      userId,
      workspaceId:orgId,
    });
    expect(await readDashboardToken(token, "different-secret")).toBeNull();
    expect(await readDashboardToken(token + "x", "test-secret")).toBeNull();
  });
  it("labels demo data and applies filters", () => {
    const query = reportSchema.parse({
      ...sample,
      filters: [{ field: "spend", operator: "gt", value: 200 }],
    });
    const result = demoReport(query, "demo_meta", "2026-09-01");
    expect(result.rows).toEqual([]);
    expect(result.metadata.warnings.join()).toContain("Synthetic");
  });
});

const url = process.env.DATABASE_URL_TEST;
const local = Boolean(
  url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname),
);
describe.skipIf(!local)(
  "Data isolation, metering and recovery against PostgreSQL",
  () => {
    const pool = local ? new Pool({ connectionString: url }) : null;
    const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
      (
        await pool!.query(
          parts.reduce(
            (s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""),
            "",
          ),
          values,
        )
      ).rows) as Sql;
    const orgId = crypto.randomUUID(),
      otherOrg = crypto.randomUUID(),
      userId = crypto.randomUUID();
    let admin: Principal;
    const make = (extra: Record<string, unknown> = {}) =>
      createKey(sql, admin, {
        name: "Integration test",
        accounts: [{ source: "meta_ads", account_id: "act_1" }],
        scopes: [
          "accounts:read",
          "reports:read",
          "exports:create",
          "exports:read",
          "usage:read",
        ],
        ...extra,
      });
    beforeAll(async () => {
      await sql`INSERT INTO orgs(id,name,plan) VALUES(${orgId},'Data test','enterprise'),(${otherOrg},'Other data test','enterprise')`;
      await sql`INSERT INTO users(id,clerk_user_id,email) VALUES(${userId},${"data_test_" + userId},${userId + "@example.test"})`;
      await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${orgId},${userId},'owner')`;
      await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids) VALUES(${orgId},'meta_ads','active','["act_1","act_2"]')`;
      admin = await dashboardPrincipal(sql, orgId, userId);
    });
    afterAll(async () => {
      await sql`DELETE FROM orgs WHERE id IN (${orgId},${otherOrg})`;
      await sql`DELETE FROM users WHERE id=${userId}`;
      await pool!.end();
    });
    it("stores hashes, never returns secrets from key listings and intersects account access", async () => {
      const key = await make(),
        p = await authenticateKey(sql, key.key, null);
      const [stored] =
        await sql`SELECT token_hash FROM data_keys WHERE id=${key.id}`;
      expect(stored.token_hash).not.toBe(key.key);
      expect(JSON.stringify(await listKeys(sql, admin))).not.toContain(key.key);
      expect(p.accounts).toEqual([{ source: "meta_ads", account_id: "act_1" }]);
      expect(() =>
        requireAccounts(p, [{ source: "meta_ads", account_id: "act_2" }]),
      ).toThrow(DataError);
    });
    it("refuses keys for foreign accounts and refuses management by members", async () => {
      await expect(
        make({ accounts: [{ source: "meta_ads", account_id: "foreign" }] }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        createKey(sql, { ...admin, admin: false }, {}),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        dashboardPrincipal(sql, otherOrg, userId),
      ).rejects.toMatchObject({ status: 401 });
    });
    it("enforces suspension, resume, revocation, expiry and IP restrictions", async () => {
      const key = await make({ allowed_ips: ["192.0.2.1"] });
      await expect(
        authenticateKey(sql, key.key, "192.0.2.2"),
      ).rejects.toMatchObject({ code: "IP_NOT_ALLOWED" });
      await changeKey(sql, admin, key.id, "suspend");
      await expect(
        authenticateKey(sql, key.key, "192.0.2.1"),
      ).rejects.toMatchObject({ status: 401 });
      await changeKey(sql, admin, key.id, "resume");
      expect((await authenticateKey(sql, key.key, "192.0.2.1")).keyId).toBe(
        key.id,
      );
      await sql`UPDATE data_keys SET expires_at=now()-interval '1 second' WHERE id=${key.id}`;
      await expect(keyPrincipal(sql, key.id)).rejects.toMatchObject({
        status: 401,
      });
      await changeKey(sql, admin, key.id, "revoke");
      await expect(
        changeKey(sql, admin, key.id, "resume"),
      ).rejects.toMatchObject({ status: 404 });
    });
    it("immediately removes deselected accounts from issued keys", async () => {
      const key = await make();
      await sql`UPDATE ad_connections SET account_ids='["act_2"]' WHERE org_id=${orgId}`;
      expect((await authenticateKey(sql, key.key, null)).accounts).toEqual([]);
      await sql`UPDATE ad_connections SET account_ids='["act_1","act_2"]' WHERE org_id=${orgId}`;
    });
    it("prevents cross-tenant export reads and idempotency collisions", async () => {
      const key = await make(),
        p = await authenticateKey(sql, key.key, null);
      const job = await createJob(sql, p, sample, {
        idempotencyKey: "test-job-123",
      });
      expect(
        (await createJob(sql, p, sample, { idempotencyKey: "test-job-123" }))
          .id,
      ).toBe(job.id);
      await expect(
        createJob(
          sql,
          p,
          { ...sample, metrics: ["impressions"] },
          { idempotencyKey: "test-job-123" },
        ),
      ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
      await expect(
        readJob(sql, { ...p, orgId: otherOrg }, job.id),
      ).rejects.toMatchObject({ status: 404 });
      await changeKey(sql, admin, key.id, "revoke");
      const [blocked] =
        await sql`SELECT state FROM data_jobs WHERE id=${job.id}`;
      expect(blocked.state).toBe("blocked");
    });
    it("does not overspend the last request under concurrent calls and rolls back other scopes", async () => {
      const key = await make({ requests_per_minute: 1 }),
        p = await authenticateKey(sql, key.key, null);
      const calls = await Promise.allSettled(
        Array.from({ length: 10 }, () => reserveRequest(sql, p)),
      );
      expect(calls.filter((c) => c.status === "fulfilled")).toHaveLength(1);
      const [usage] =
        await sql`SELECT requests FROM data_usage WHERE org_id=${orgId} AND scope=${"key:" + p.identityId} AND period=${new Date().toISOString().slice(0, 16)}`;
      expect(Number(usage.requests)).toBe(1);
    });
    it("commits a chunk exactly once and rolls back when its key row budget is exceeded", async () => {
      const key = await make({ rows_per_month: 2 }),
        p = await authenticateKey(sql, key.key, null);
      const job = await createJob(sql, p, sample);
      const [claimed] = await sql<{
        lease_token: string;
      }>`SELECT * FROM data_claim_job(${job.id}::uuid,8,2)`;
      const commit = (step: number, n: number) =>
        sql`SELECT data_commit_chunk(${orgId}::uuid,${job.id}::uuid,${claimed.lease_token}::uuid,${step},'test/object',${n},'[]'::jsonb,'[]'::jsonb,${monthPeriod(p)},3000000,2) done`;
      expect((await commit(0, 2))[0].done).toBe(true);
      expect((await commit(0, 2))[0].done).toBe(true);
      await expect(commit(1, 1)).rejects.toThrow("DATA_ROW_LIMIT");
      const [count] =
        await sql`SELECT row_count,checkpoint FROM data_jobs WHERE id=${job.id}`;
      expect(Number(count.row_count)).toBe(2);
      expect(count.checkpoint).toBe(1);
      await changeKey(sql, admin, key.id, "revoke");
      expect((await commit(1, 0))[0].done).toBe(false);
    });
    it("rotates without granting new scopes and expires the old key", async () => {
      const key = await make();
      const original = await authenticateKey(sql, key.key, null);
      const job = await createJob(sql, original, sample, {
        idempotencyKey: "rotation-retry-123",
      });
      const next = await rotateKey(sql, admin, key.id, 0);
      await expect(authenticateKey(sql, key.key, null)).rejects.toMatchObject({
        status: 401,
      });
      const p = await authenticateKey(sql, next.key, null);
      expect(p.scopes).not.toContain("syncs:write");
      expect(
        (
          await createJob(sql, p, sample, {
            idempotencyKey: "rotation-retry-123",
          })
        ).id,
      ).toBe(job.id);
    });
    it("admits only the available queue slots under concurrent requests", async () => {
      await sql`UPDATE data_jobs SET state='cancelled' WHERE org_id=${orgId}`;
      const capacity = limitsFor("free").concurrent * 20;
      const results = await Promise.allSettled(
        Array.from({ length: capacity + 5 }, () =>
          createJob(sql, { ...admin, plan: "free" }, sample),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(capacity);
      expect(
        results
          .filter((r) => r.status === "rejected")
          .every(
            (r) => r.status === "rejected" && r.reason.code === "QUEUE_FULL",
          ),
      ).toBe(true);
      await sql`UPDATE data_jobs SET state='cancelled' WHERE org_id=${orgId}`;
    });
    it("admits every schedule without a plan cap, serializes double starts, and cancels on pause", async () => {
      const googleId = crypto.randomUUID(),
        destinationId = crypto.randomUUID();
      await sql`INSERT INTO data_google_connections(id,org_id,label,scopes,encrypted_credentials) VALUES(${googleId},${orgId},'test','[]','not-a-real-credential')`;
      await sql`INSERT INTO data_destinations(id,org_id,name,google_connection_id,config,verified_at) VALUES(${destinationId},${orgId},'test',${googleId},'{"type":"gcs","bucket":"validation","prefix":"test","format":"jsonl"}',now())`;
      const input = {
        name: "Daily",
        query: sample,
        destination_id: destinationId,
        interval_minutes: 1440,
      };
      const created = await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          createSync(sql, { ...admin, plan: "free" }, input),
        ),
      );
      const successful = created.filter((r) => r.status === "fulfilled");
      expect(successful).toHaveLength(8);
      if (successful[0].status !== "fulfilled")
        throw new Error("Missing schedule");
      const id = successful[0].value.id;
      const started = await Promise.allSettled(
        Array.from({ length: 8 }, () => changeSync(sql, admin, id, "resume")),
      );
      expect(started.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      await changeSync(sql, admin, id, "pause");
      const jobs =
        await sql`SELECT state FROM data_jobs WHERE org_id=${orgId} AND sync_id=${id}`;
      expect(jobs).toHaveLength(1);
      expect(jobs[0].state).toBe("cancelled");
      await changeSync(sql, admin, id, "run");
      const [schedule] =
        await sql`SELECT paused_at FROM data_syncs WHERE org_id=${orgId} AND id=${id}`;
      expect(schedule.paused_at).not.toBeNull();
      for (const result of successful)
        if (result.status === "fulfilled")
          await changeSync(sql, admin, result.value.id, "archive");
    });
    it("issues keys without a plan cap and carries usage across rotation", async () => {
      await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${otherOrg},${userId},'admin')`;
      const owner = {
        ...(await dashboardPrincipal(sql, otherOrg, userId)),
        plan: "free",
      };
      const created = await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          createKey(sql, owner, {
            name: "Quota",
            environment: "test",
            accounts: [{ source: "meta_ads", account_id: "demo_meta" }],
            scopes: ["usage:read"],
            requests_per_minute: 1,
          }),
        ),
      );
      const successful = created.filter((r) => r.status === "fulfilled");
      expect(successful).toHaveLength(8);
      if (successful[0].status !== "fulfilled") throw new Error("Missing key");
      const original = successful[0].value,
        p = await authenticateKey(sql, original.key, null);
      await reserveRequest(sql, p);
      const rotated = await rotateKey(sql, owner, original.id, 24),
        replacement = await authenticateKey(sql, rotated.key, null);
      expect(replacement.identityId).toBe(p.identityId);
      await expect(reserveRequest(sql, replacement)).rejects.toMatchObject({
        code: "RATE_LIMITED",
      });
    });
  },
);
