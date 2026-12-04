import { describe, it, expect, vi } from "vitest";
import {
  DataError,
  reportSchema,
  type Sql,
  type Principal,
} from "@get-mcp-ads/data";
const mocks = vi.hoisted(() => ({ principal: vi.fn() }));
vi.mock("@get-mcp-ads/data/store", () => ({ jobPrincipal: mocks.principal }));
import { extractInternalSegment } from "../src/data-internal";
import { demoReport } from "@get-mcp-ads/data/format";
import type { Env } from "../src/types";
describe("Private Data source entrypoint", () => {
  const query = reportSchema.parse({
    source: "meta_ads",
    account_ids: ["act_1"],
    date_range: { start: "2026-09-01", end: "2026-09-01" },
    dimensions: ["date"],
    metrics: ["spend"],
  });
  const input = {
    job_id: crypto.randomUUID(),
    lease_token: crypto.randomUUID(),
    account_id: "act_1",
    date: "2026-09-01",
  };
  const sql = (async () => [
    { id: input.job_id, query, checkpoint: 0, total_steps: 1 },
  ]) as Sql;
  it("does not call a provider without the current active lease", async () => {
    const empty = (async () => []) as Sql,
      extract = vi.fn();
    expect(
      await extractInternalSegment(empty, {} as Env, input, extract),
    ).toMatchObject({ error: { code: "JOB_NOT_ACTIVE" } });
    expect(extract).not.toHaveBeenCalled();
  });
  it("refuses a different account or date from the immutable checkpoint", async () => {
    const extract = vi.fn();
    expect(
      await extractInternalSegment(
        sql,
        {} as Env,
        { ...input, account_id: "foreign" },
        extract,
      ),
    ).toMatchObject({ error: { code: "INVALID_SEGMENT" } });
    expect(extract).not.toHaveBeenCalled();
  });
  it("rechecks the owning identity and never returns raw provider errors", async () => {
    mocks.principal.mockRejectedValueOnce(
      new DataError("UNAUTHORIZED", "Key revoked", 401),
    );
    const extract = vi.fn();
    expect(
      await extractInternalSegment(sql, {} as Env, input, extract),
    ).toMatchObject({ error: { status: 401 } });
    expect(extract).not.toHaveBeenCalled();
    mocks.principal.mockResolvedValue({} as Principal);
    extract.mockRejectedValue(new Error("secret-token-should-never-escape"));
    expect(
      JSON.stringify(
        await extractInternalSegment(sql, {} as Env, input, extract),
      ),
    ).not.toContain("secret-token");
  });
  it("forwards only the sanitized provider details of a DataError", async () => {
    mocks.principal.mockResolvedValue({} as Principal);
    const extract = vi.fn().mockRejectedValue(
      new DataError("SOURCE_REPORT_FAILED", "Rejected", 422, undefined, {
        provider_message: "Unrecognized field",
        fields: ["spend"],
      }),
    );
    expect(await extractInternalSegment(sql, {} as Env, input, extract)).toEqual({
      error: {
        code: "SOURCE_REPORT_FAILED",
        message: "Rejected",
        status: 422,
        retry_after: undefined,
        details: { provider_message: "Unrecognized field", fields: ["spend"] },
      },
    });
  });
  it("returns the shared report for the validated checkpoint", async () => {
    mocks.principal.mockResolvedValue({} as Principal);
    const result = demoReport(query, "act_1", "2026-09-01");
    const extract = vi.fn().mockResolvedValue(result);
    expect(
      await extractInternalSegment(sql, {} as Env, input, extract),
    ).toEqual({ report: result });
    expect(extract).toHaveBeenCalledWith(
      sql,
      {},
      expect.anything(),
      query,
      "act_1",
      "2026-09-01",
      expect.objectContaining({ query }),
    );
  });
  it("authorizes only the current account's entire-period checkpoint", async () => {
    mocks.principal.mockResolvedValue({} as Principal);
    const periodQuery = reportSchema.parse({
      ...query,
      account_ids: ["act_1", "act_2"],
      dimensions: ["campaign_id"],
      date_range: { start: "2026-09-01", end: "2026-09-07" },
    });
    const scopedSql = (async () => [
      { id: input.job_id, query: periodQuery, checkpoint: 1, total_steps: 2 },
    ]) as Sql;
    const extract = vi
      .fn()
      .mockResolvedValue(demoReport(periodQuery, "act_2", "2026-09-01"));
    const correct = { ...input, account_id: "act_2" };
    expect(
      await extractInternalSegment(scopedSql, {} as Env, correct, extract),
    ).toHaveProperty("report");
    expect(extract).toHaveBeenCalledWith(
      scopedSql,
      {},
      expect.anything(),
      periodQuery,
      "act_2",
      "2026-09-01",
      expect.objectContaining({ query: periodQuery }),
    );
    for (const invalid of [
      { ...correct, date: "2026-09-02" },
      { ...correct, account_id: "act_1" },
    ])
      expect(
        await extractInternalSegment(scopedSql, {} as Env, invalid, extract),
      ).toMatchObject({ error: { code: "INVALID_SEGMENT" } });
    expect(extract).toHaveBeenCalledTimes(1);
  });
});
