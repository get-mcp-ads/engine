import { describe, it, expect, vi } from "vitest";
import { extractFromGateway } from "./extract";
import { reportSchema, type Principal, type Sql } from "@get-mcp-ads/data";
import { demoReport } from "@get-mcp-ads/data/format";
import type { Env } from "./types";
describe("Data source service binding", () => {
  const query = reportSchema.parse({
      source: "meta_ads",
      account_ids: ["act_1"],
      date_range: { start: "2026-09-01", end: "2026-09-01" },
    }),
    job = { id: crypto.randomUUID(), lease_token: crypto.randomUUID() };
  const sql = (async () => []) as Sql;
  it("sends only a job lease and segment identifiers to the private gateway", async () => {
    const result = demoReport(query, "act_1", "2026-09-01"),
      extract = vi.fn().mockResolvedValue({ report: result });
    expect(
      await extractFromGateway(
        sql,
        { SOURCE_GATEWAY: { extract } } as unknown as Env,
        {} as Principal,
        query,
        "act_1",
        "2026-09-01",
        job,
      ),
    ).toEqual(result);
    expect(extract).toHaveBeenCalledWith({
      job_id: job.id,
      lease_token: job.lease_token,
      account_id: "act_1",
      date: "2026-09-01",
    });
  });
  it("preserves rate limits and refuses a missing lease", async () => {
    const env = {
      SOURCE_GATEWAY: {
        extract: async () => ({
          error: {
            code: "SOURCE_RATE_LIMITED",
            message: "Retry",
            status: 429,
            retry_after: 60,
          },
        }),
      },
    } as unknown as Env;
    await expect(
      extractFromGateway(
        sql,
        env,
        {} as Principal,
        query,
        "act_1",
        "2026-09-01",
        job,
      ),
    ).rejects.toMatchObject({ code: "SOURCE_RATE_LIMITED", retryAfter: 60 });
    await expect(
      extractFromGateway(
        sql,
        env,
        {} as Principal,
        query,
        "act_1",
        "2026-09-01",
      ),
    ).rejects.toMatchObject({ code: "SOURCE_GATEWAY_UNAVAILABLE" });
  });
  it("keeps the sanitized provider reason across the binding", async () => {
    const env = {
      SOURCE_GATEWAY: {
        extract: async () => ({
          error: {
            code: "SOURCE_REPORT_FAILED",
            message: "Rejected",
            status: 422,
            details: { provider_message: "Unrecognized field", fields: ["videoViewsP25"] },
          },
        }),
      },
    } as unknown as Env;
    await expect(
      extractFromGateway(sql, env, {} as Principal, query, "act_1", "2026-09-01", job),
    ).rejects.toMatchObject({
      status: 422,
      details: { provider_message: "Unrecognized field", fields: ["videoViewsP25"] },
    });
  });
});
