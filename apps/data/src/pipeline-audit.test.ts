import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  principal: vi.fn(),
  validate: vi.fn(),
}));
vi.mock("@get-mcp-ads/data/keys", async (original) => ({
  ...(await original<object>()),
  audit: mocks.audit,
}));
vi.mock("@get-mcp-ads/data/store", async (original) => ({
  ...(await original<object>()),
  jobPrincipal: mocks.principal,
}));
vi.mock("@get-mcp-ads/data/catalog", async (original) => ({
  ...(await original<object>()),
  validateReportFields: mocks.validate,
}));
vi.mock("@get-mcp-ads/data/policy", async (original) => ({
  ...(await original<object>()),
  validateBudget: vi.fn(),
}));
import { DataError, type Sql } from "@get-mcp-ads/data";
import { processJob } from "./pipeline";
import type { Env } from "./types";
const principal = {
  orgId: "org",
  workspaceId: "workspace",
  userId: "user",
  plan: "enterprise",
  maxConcurrent: 2,
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.principal.mockResolvedValue(principal);
  mocks.audit.mockResolvedValue(undefined);
});
const sources = [
  "meta_ads",
  "tiktok_ads",
  "google_ads",
  "bing_ads",
  "amazon_ads",
  "apple_ads",
  "linkedin_ads",
  "reddit_ads",
  "snapchat_ads",
  "pinterest_ads",
  "x_ads",
  "rtb_house",
  "ga4",
  "search_console",
];
function fixture(source: string) {
  const job = {
    id: "job",
    org_id: "org",
    workspace_id: "workspace",
    identity_id: "identity",
    key_id: null,
    destination_id: null,
    state: "queued",
    query: {
      source,
      account_ids: ["one", "two"],
      dimensions: ["date"],
      date_range: { start: "2026-09-01", end: "2026-09-01" },
    },
    checkpoint: 2,
    total_steps: 2,
    expires_at: "2099-01-01",
    attempts: 1,
    lease_token: "lease",
  };
  const sql = (async (parts: TemplateStringsArray) => {
    const q = parts.join("?");
    if (q.includes("SELECT * FROM data_jobs") || q.includes("data_claim_job"))
      return [job];
    if (q.includes("FROM data_chunks"))
      return [
        { object_key: "a", row_count: 1, columns: [], warnings: [] },
        { object_key: "b", row_count: 1, columns: [], warnings: [] },
      ];
    if (q.includes("UPDATE data_jobs")) return [{ id: "job" }];
    throw new Error(q);
  }) as Sql;
  const env = {
    DATA_RESULTS: { put: vi.fn().mockResolvedValue(undefined) },
  } as unknown as Env;
  return { job, sql, env };
}
describe("export audit attribution", () => {
  it.each(sources)("keeps %s and every account on success", async (source) => {
    const { sql, env, job } = fixture(source);
    await processJob(sql, env, "job");
    expect(mocks.audit).toHaveBeenCalledWith(
      sql,
      principal,
      "export.succeeded",
      "job",
      expect.objectContaining({
        source,
        after: expect.objectContaining({ query: job.query }),
      }),
    );
  });
  it("records a terminal failure with source, accounts and outcome", async () => {
    mocks.validate.mockImplementationOnce(() => {
      throw new DataError("FORBIDDEN", "Denied", 403);
    });
    const { sql, env, job } = fixture("meta_ads");
    await processJob(sql, env, "job");
    expect(mocks.audit).toHaveBeenCalledWith(
      sql,
      principal,
      "export.blocked",
      "job",
      expect.objectContaining({
        source: "meta_ads",
        outcome: "blocked",
        after: expect.objectContaining({
          query: job.query,
          error_code: "FORBIDDEN",
        }),
      }),
    );
  });
  it("does not duplicate terminal audit events when another worker already settled the job", async () => {
    const { sql, env } = fixture("meta_ads");
    const raced = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.join("").includes("UPDATE data_jobs")
        ? []
        : sql(parts, ...values)) as Sql;
    await processJob(raced, env, "job");
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("asynchronous source reports", () => {
  it("queues a pending report without publishing a partial result or exhausting retries", async () => {
    const { job, sql, env } = fixture("amazon_ads");
    job.checkpoint = 0;
    job.attempts = 20;
    const calls: { text: string; values: unknown[] }[] = [];
    const tracked = (async (
      parts: TemplateStringsArray,
      ...values: unknown[]
    ) => {
      calls.push({ text: parts.join("?"), values });
      return sql(parts, ...values);
    }) as Sql;
    await processJob(tracked, env, "job", async () => {
      throw new DataError("SOURCE_REPORT_PENDING", "Preparing", 503, 30);
    });
    expect(env.DATA_RESULTS.put).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    const settled = calls.find((c) => c.text.includes("next_attempt_at"))!;
    expect(settled.text).toContain("GREATEST(attempts-1,0)");
    expect(settled.values).toContain("queued");
    expect(settled.values).toContain(30);
  });
});

describe("provider failures", () => {
  const settle = async (error: DataError, attempts = 1) => {
    const { job, sql, env } = fixture("google_ads");
    job.checkpoint = 0;
    job.attempts = attempts;
    const calls: { text: string; values: unknown[] }[] = [];
    const tracked = (async (parts: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ text: parts.join("?"), values });
      return sql(parts, ...values);
    }) as Sql;
    await processJob(tracked, env, "job", async () => {
      throw error;
    });
    return calls.find((c) => c.text.includes("error_details"))!;
  };
  it("fails a deterministic rejection at once and keeps the sanitized provider message", async () => {
    const settled = await settle(
      new DataError("SOURCE_REPORT_FAILED", "The source rejected this report.", 422, undefined, {
        provider_message: "Unrecognized field in the query: 'metrics.video_quartile_p25'.",
        fields: ["videoViewsP25"],
      }),
    );
    expect(settled.values).toContain("failed");
    const details = settled.values.find((v) => typeof v === "string" && v.includes("provider_message"));
    expect(JSON.parse(details as string)).toEqual({
      code: "SOURCE_REPORT_FAILED",
      provider_message: "Unrecognized field in the query: 'metrics.video_quartile_p25'.",
      fields: ["videoViewsP25"],
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "export.failed",
      "job",
      expect.anything(),
    );
  });
  it("retries a transient failure, then fails after the last attempt", async () => {
    const transient = new DataError("SOURCE_REPORT_FAILED", "Could not complete.", 502);
    expect((await settle(transient, 1)).values).toContain("queued");
    expect(mocks.audit).not.toHaveBeenCalled();
    expect((await settle(transient, 8)).values).toContain("failed");
  });
});
