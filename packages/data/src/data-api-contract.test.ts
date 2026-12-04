import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import {
  DataError,
  QUERY_LIMITS,
  keyInputSchema,
  reportSchema,
  type Principal,
  type Sql,
} from "./contracts";
import {
  authenticateKey,
  createKey,
  dashboardPrincipal,
  listKeys,
  rotateKey,
  updateKeyAccess,
} from "./keys";
import { catalogResponse, validateReportFields } from "./catalog";
import {
  MAX_SEGMENT_ATTEMPTS,
  createJob,
  listJobs,
  publicJob,
  readJob,
  type Job,
} from "./store";

const sample = {
  source: "meta_ads",
  account_ids: ["act_1"],
  date_range: { start: "2026-09-01", end: "2026-09-02" },
  dimensions: ["date", "campaign_id"],
  metrics: ["spend", "clicks"],
};
const job = (over: Partial<Job>): Job =>
  ({
    id: "00000000-0000-4000-8000-000000000001",
    org_id: "o",
    identity_id: "i",
    key_id: null,
    sync_id: null,
    destination_id: null,
    query: reportSchema.parse(sample),
    query_hash: "h",
    state: "queued",
    checkpoint: 1,
    total_steps: 2,
    row_count: 0,
    attempts: 3,
    result_key: null,
    lease_token: null,
    delivery_state: "pending",
    error_code: null,
    error_message: null,
    created_at: "2026-11-05T00:00:00.000Z",
    started_at: null,
    finished_at: null,
    expires_at: "2026-11-08T00:00:00.000Z",
    warnings: [],
    ...over,
  }) as Job;

describe("Export status while retrying", () => {
  const failure = {
    error_code: "SOURCE_REPORT_FAILED",
    error_message: "The source could not complete this report.",
    error_details: {
      code: "SOURCE_REPORT_FAILED",
      provider_message: "Backend error, try again",
      fields: ["spend"],
    },
  };
  it("shows a pending job's error as last_error with attempts and the next attempt", () => {
    const view = publicJob(
      job({ ...failure, next_attempt_at: "2026-11-05T01:00:00Z" }),
    );
    expect(view.state).toBe("queued");
    expect(view.error).toBeNull();
    expect(view.last_error).toEqual({
      code: "SOURCE_REPORT_FAILED",
      message: "The source could not complete this report.",
      provider_message: "Backend error, try again",
      fields: ["spend"],
    });
    expect(view.attempts).toBe(3);
    expect(view.max_attempts).toBe(MAX_SEGMENT_ATTEMPTS);
    expect(view.next_attempt_at).toBe("2026-11-05T01:00:00.000Z");
  });
  it("shows the final error only once the job has failed", () => {
    const view = publicJob(
      job({ ...failure, state: "failed", finished_at: "2026-11-05T02:00:00Z" }),
    );
    expect(view.last_error).toBeNull();
    expect(view.error?.provider_message).toBe("Backend error, try again");
    expect(view.attempts).toBeNull();
    expect(view.next_attempt_at).toBeNull();
  });
  it("never attaches provider details written for another error code", () => {
    const view = publicJob(
      job({
        ...failure,
        state: "blocked",
        error_code: "KEY_DISABLED",
        error_message: "The originating API key was disabled.",
      }),
    );
    expect(view.error).toEqual({
      code: "KEY_DISABLED",
      message: "The originating API key was disabled.",
    });
  });
});

describe("Report validation and catalog metadata", () => {
  const google = (over: Record<string, unknown>) =>
    reportSchema.parse({
      source: "google_ads",
      account_ids: ["1"],
      date_range: { start: "2026-09-01", end: "2026-09-01" },
      ...over,
    });
  it("reports every invalid field in one error", () => {
    let error: DataError | undefined;
    try {
      validateReportFields(
        google({
          level: "ad_group",
          dimensions: ["date", "ad_name", "notAField"],
          metrics: ["spend", "campaignBudgetAmount", "alsoUnknown"],
        }),
      );
    } catch (e) {
      error = e as DataError;
    }
    expect(error).toBeInstanceOf(DataError);
    expect(error!.code).toBe("INVALID_FIELDS");
    expect(error!.details?.fields).toEqual(
      expect.arrayContaining(["notAField", "alsoUnknown", "ad_name", "campaignBudgetAmount"]),
    );
    expect(error!.details?.invalid_fields).toHaveLength(4);
    expect(error!.message).toContain("notAField");
    expect(error!.message).toContain("campaignBudgetAmount");
  });
  it("keeps INVALID_LEVEL when every issue is a level issue", () => {
    expect(() =>
      validateReportFields(
        reportSchema.parse({
          ...sample,
          level: "ad",
          dimensions: ["date", "campaign_effective_status"],
        }),
      ),
    ).toThrow(expect.objectContaining({ code: "INVALID_LEVEL" }));
  });
  it("publishes per-field levels, resources and categories alongside the old lists", () => {
    const meta = catalogResponse("meta_ads")!;
    expect(meta.dimensions).toContain("campaign_effective_status");
    expect(meta.metrics).toContain("spend");
    const status = meta.fields.find((f) => f.name === "campaign_effective_status");
    expect(status).toMatchObject({ kind: "dimension", category: "campaign", levels: ["campaign"] });
    const adName = meta.fields.find((f) => f.name === "ad_name");
    expect(adName?.levels).toEqual(["ad"]);
    const googleCatalog = catalogResponse("google_ads")!;
    const budget = googleCatalog.fields.find((f) => f.name === "campaignBudgetAmount");
    expect(budget).toMatchObject({
      kind: "dimension",
      category: "budget",
      levels: ["campaign"],
      compatible_resources: ["campaign", "campaign_budget"],
    });
    expect(meta.fields.length).toBe(meta.dimensions.length + meta.metrics.length);
  });
  it("matches validation for every published field and level", () => {
    for (const source of ["meta_ads", "google_ads", "tiktok_ads"] as const) {
      const catalog = catalogResponse(source)!;
      for (const field of catalog.fields)
        for (const level of catalog.levels) {
          const dimension = field.kind === "dimension";
          const accepted = (() => {
            try {
              validateReportFields(
                reportSchema.parse({
                  source,
                  account_ids: ["1"],
                  date_range: { start: "2026-09-01", end: "2026-09-01" },
                  level,
                  dimensions: dimension ? [field.name] : ["date"],
                  metrics: dimension ? ["impressions"] : [field.name],
                }),
              );
              return true;
            } catch (e) {
              const code = (e as DataError).code;
              if (code !== "INVALID_LEVEL" && code !== "INVALID_FIELDS") return true;
              return !(e as DataError).details?.fields?.includes(field.name);
            }
          })();
          expect([source, field.name, level, accepted]).toEqual([
            source,
            field.name,
            level,
            field.levels.includes(level),
          ]);
        }
    }
  });
  it("publishes query limits that match the schema", () => {
    const meta = catalogResponse("meta_ads")!;
    expect(meta.limits).toMatchObject({ dimensions: 12, metrics: 30, account_ids: 100 });
    expect(catalogResponse("ga4")!.limits).toMatchObject({ dimensions: 9, metrics: 10 });
    expect(() =>
      reportSchema.parse({
        ...sample,
        dimensions: Array.from({ length: QUERY_LIMITS.dimensions + 1 }, (_, i) => `d${i}`),
      }),
    ).toThrow();
  });
  it("no longer lists Google quartile counts the API does not have", () => {
    const googleCatalog = catalogResponse("google_ads")!;
    for (const key of ["videoViewsP25", "videoViewsP50", "videoViewsP75", "videoViewsP100"])
      expect(googleCatalog.metrics).not.toContain(key);
    expect(googleCatalog.metrics).toContain("videoQuartileP25Rate");
    expect(() =>
      validateReportFields(google({ metrics: ["videoViewsP25"] })),
    ).toThrow(expect.objectContaining({ code: "INVALID_FIELDS" }));
  });
  it("accepts workspace-scoped keys without accounts and refuses ambiguous input", () => {
    expect(
      keyInputSchema.parse({ name: "k", account_scope: "workspace", scopes: ["exports:read"] })
        .accounts,
    ).toEqual([]);
    expect(() => keyInputSchema.parse({ name: "k", scopes: ["exports:read"] })).toThrow();
    expect(() =>
      keyInputSchema.parse({
        name: "k",
        account_scope: "workspace",
        accounts: [{ source: "meta_ads", account_id: "act_1" }],
        scopes: ["exports:read"],
      }),
    ).toThrow();
  });
});

const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
describe.skipIf(!local)("Key replacement and workspace keys against PostgreSQL", () => {
  const pool = local ? new Pool({ connectionString: url }) : null;
  const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
    (
      await pool!.query(
        parts.reduce((s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""), ""),
        values,
      )
    ).rows) as Sql;
  const orgId = crypto.randomUUID(),
    otherOrg = crypto.randomUUID(),
    userId = crypto.randomUUID(),
    otherUser = crypto.randomUUID(),
    memberId = crypto.randomUUID();
  const scopes = ["accounts:read", "reports:read", "exports:create", "exports:read"];
  let admin: Principal, otherAdmin: Principal;
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${orgId},'Acme Retail test','enterprise'),(${otherOrg},'Other Acme Retail test','enterprise')`;
    await sql`INSERT INTO users(id,clerk_user_id,email) VALUES(${userId},${"acme_" + userId},${userId + "@example.test"}),(${otherUser},${"acme_" + otherUser},${otherUser + "@example.test"}),(${memberId},${"acme_" + memberId},${memberId + "@example.test"})`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${orgId},${userId},'owner'),(${otherOrg},${otherUser},'owner'),(${orgId},${memberId},'member')`;
    await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids) VALUES(${orgId},'meta_ads','active','["act_1"]'),(${otherOrg},'meta_ads','active','["act_1"]')`;
    admin = await dashboardPrincipal(sql, orgId, userId);
    otherAdmin = await dashboardPrincipal(sql, otherOrg, otherUser);
  });
  afterAll(async () => {
    await sql`DELETE FROM orgs WHERE id IN (${orgId},${otherOrg})`;
    await sql`DELETE FROM users WHERE id IN (${userId},${otherUser},${memberId})`;
    await pool!.end();
  });
  const make = (owner: Principal, extra: Record<string, unknown> = {}) =>
    createKey(sql, owner, {
      name: "Acme Retail",
      accounts: [{ source: "meta_ads", account_id: "act_1" }],
      scopes,
      ...extra,
    });
  it("lets a replacement key of the same workspace read a running export", async () => {
    const first = await make(admin),
      p = await authenticateKey(sql, first.key, null);
    const created = await createJob(sql, p, sample);
    await sql`UPDATE data_jobs SET state='running' WHERE id=${created.id}`;
    const replacement = await authenticateKey(sql, (await make(admin, { name: "New" })).key, null);
    expect(replacement.identityId).not.toBe(p.identityId);
    expect((await readJob(sql, replacement, created.id)).id).toBe(created.id);
    expect((await listJobs(sql, replacement)).map((j) => j.id)).toContain(created.id);
  });
  it("never lets another organization read the export", async () => {
    const first = await authenticateKey(sql, (await make(admin)).key, null);
    const created = await createJob(sql, first, sample);
    const foreign = await authenticateKey(sql, (await make(otherAdmin)).key, null);
    await expect(readJob(sql, foreign, created.id)).rejects.toMatchObject({ status: 404 });
    expect((await listJobs(sql, foreign)).map((j) => j.id)).not.toContain(created.id);
    await expect(
      readJob(sql, { ...first, workspaceId: crypto.randomUUID() }, created.id),
    ).rejects.toMatchObject({ status: 404 });
  });
  it("still requires the reader to hold every account of the export", async () => {
    await sql`UPDATE ad_connections SET account_ids='["act_1","act_2"]' WHERE org_id=${orgId}`;
    admin = await dashboardPrincipal(sql, orgId, userId);
    const wide = await authenticateKey(
      sql,
      (await make(admin, { accounts: [{ source: "meta_ads", account_id: "act_2" }] })).key,
      null,
    );
    const created = await createJob(sql, wide, { ...sample, account_ids: ["act_2"] });
    const narrow = await authenticateKey(sql, (await make(admin)).key, null);
    await expect(readJob(sql, narrow, created.id)).rejects.toMatchObject({
      code: "ACCOUNT_NOT_ALLOWED",
    });
  });
  it("follows the workspace selection with a workspace-scoped key, also after rotation", async () => {
    await sql`UPDATE ad_connections SET account_ids='["act_1"]' WHERE org_id=${orgId}`;
    admin = await dashboardPrincipal(sql, orgId, userId);
    const key = await createKey(sql, admin, { name: "All", account_scope: "workspace", scopes });
    expect((await authenticateKey(sql, key.key, null)).accounts).toEqual([
      { source: "meta_ads", account_id: "act_1" },
    ]);
    await sql`UPDATE ad_connections SET account_ids='["act_1","act_9"]' WHERE org_id=${orgId}`;
    expect((await authenticateKey(sql, key.key, null)).accounts).toHaveLength(2);
    const rotated = await rotateKey(sql, admin, key.id, 1);
    expect((await authenticateKey(sql, rotated.key, null)).accounts).toHaveLength(2);
    await sql`UPDATE ad_connections SET account_ids='["act_9"]' WHERE org_id=${orgId}`;
    expect((await authenticateKey(sql, rotated.key, null)).accounts).toEqual([
      { source: "meta_ads", account_id: "act_9" },
    ]);
    const listed = (await listKeys(sql, admin)) as { id: string; account_scope: string }[];
    expect(listed.find((k) => k.id === rotated.id)?.account_scope).toBe("workspace");
  });
  it("lets only an owner or admin edit a key's accounts", async () => {
    await sql`UPDATE ad_connections SET account_ids='["act_1","act_2"]' WHERE org_id=${orgId}`;
    admin = await dashboardPrincipal(sql, orgId, userId);
    const key = await make(admin);
    const member = { ...admin, userId: memberId, admin: false };
    await expect(
      updateKeyAccess(sql, member, key.id, { account_scope: "workspace" }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      updateKeyAccess(sql, otherAdmin, key.id, { account_scope: "workspace" }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      updateKeyAccess(sql, admin, key.id, {
        accounts: [{ source: "meta_ads", account_id: "foreign" }],
      }),
    ).rejects.toMatchObject({ code: "ACCOUNT_NOT_ALLOWED" });
    const updated = await updateKeyAccess(sql, admin, key.id, {
      accounts: [
        { source: "meta_ads", account_id: "act_1" },
        { source: "meta_ads", account_id: "act_2" },
      ],
    });
    expect(updated.account_scope).toBe("listed");
    expect((await authenticateKey(sql, key.key, null)).accounts).toHaveLength(2);
    await updateKeyAccess(sql, admin, key.id, { account_scope: "workspace" });
    await sql`UPDATE ad_connections SET account_ids='["act_1","act_2","act_3"]' WHERE org_id=${orgId}`;
    expect((await authenticateKey(sql, key.key, null)).accounts).toHaveLength(3);
    await expect(
      updateKeyAccess(sql, admin, key.id, { account_scope: "listed" }),
    ).rejects.toMatchObject({ code: "ACCOUNTS_REQUIRED" });
  });
});
