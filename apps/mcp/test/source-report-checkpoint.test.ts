import { beforeEach, expect, it, vi } from "vitest";
import { reportSchema, type Principal, type Sql } from "@get-mcp-ads/data";
import { publicJob, type Job } from "@get-mcp-ads/data/store";
const mock = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../src/gateway", () => ({ callTool: mock.call }));
import { runDataReport } from "../src/data-reports";
const query = reportSchema.parse({
  source: "bing_ads",
  account_ids: ["123"],
  date_range: { start: "2026-09-01", end: "2026-09-01" },
  dimensions: ["CampaignId"],
  metrics: ["Spend"],
});
const principal = {
  accounts: [{ source: "bing_ads", account_id: "123" }],
  orgId: "org",
  workspaceId: "workspace",
  plan: "enterprise",
} as Principal;
const job = { id: "job", lease_token: "lease", checkpoint: 0, query } as Job;
beforeEach(() => mock.call.mockReset());
it("persists a private receipt under the active lease, then resumes it after a worker restart", async () => {
  let checkpoint: Job["source_checkpoint"];
  const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) => {
    const statement = parts.join("?");
    if (statement.includes("SELECT metadata"))
      return [{ metadata: { available: [] } }];
    expect(statement).toContain("lease_until>now()");
    expect(statement).toContain("state='running'");
    expect(statement).toContain("checkpoint=");
    expect(values).toContain("lease");
    checkpoint = JSON.parse(String(values[0]));
    return [{ id: "job" }];
  }) as Sql;
  mock.call.mockResolvedValue({
    content: [
      { type: "text", text: JSON.stringify({ receipt: "private-receipt" }) },
    ],
  });
  await expect(
    runDataReport(sql, {}, principal, query, "123", "2026-09-01", job),
  ).rejects.toMatchObject({ code: "SOURCE_REPORT_PENDING" });
  expect(checkpoint).toEqual({
    step: 0,
    state: { bing: { token: "private-receipt" } },
  });
  mock.call.mockResolvedValue({
    content: [
      { type: "text", text: JSON.stringify({ status: "Success", rows: [] }) },
    ],
  });
  const restarted = { ...job, source_checkpoint: checkpoint };
  expect(
    (
      await runDataReport(
        sql,
        {},
        principal,
        query,
        "123",
        "2026-09-01",
        restarted,
      )
    ).rows,
  ).toEqual([]);
  expect(mock.call.mock.calls.map((c) => c[0])).toEqual([
    "bing_get_insights",
    "bing_get_report",
  ]);
  expect(JSON.stringify(publicJob(restarted))).not.toContain("private-receipt");
});
it("does not submit a provider job if its lease was lost before saving intent", async () => {
  const sql = (async (parts: TemplateStringsArray) =>
    parts.join("").includes("SELECT metadata")
      ? [{ metadata: { available: [] } }]
      : []) as Sql;
  await expect(
    runDataReport(sql, {}, principal, query, "123", "2026-09-01", job),
  ).rejects.toMatchObject({ code: "JOB_NOT_ACTIVE" });
  expect(mock.call).not.toHaveBeenCalled();
});
it("does not reuse a receipt from another account/date checkpoint", async () => {
  const sql = (async (parts: TemplateStringsArray) =>
    parts.join("").includes("SELECT metadata")
      ? [{ metadata: { available: [] } }]
      : [{ id: "job" }]) as Sql;
  mock.call.mockResolvedValue({
    content: [
      { type: "text", text: JSON.stringify({ receipt: "new-receipt" }) },
    ],
  });
  await expect(
    runDataReport(sql, {}, principal, query, "123", "2026-09-01", {
      ...job,
      checkpoint: 1,
      source_checkpoint: { step: 0, state: { bing: { token: "old-receipt" } } },
    }),
  ).rejects.toMatchObject({ code: "SOURCE_REPORT_PENDING" });
  expect(mock.call.mock.calls[0][0]).toBe("bing_get_insights");
});
