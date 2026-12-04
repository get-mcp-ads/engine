import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DataError,
  reportSchema,
  type Principal,
  type Sql,
} from "@get-mcp-ads/data";
import type { Destination, Job } from "@get-mcp-ads/data/store";
import type { Env, Manifest } from "./types";
const mocks = vi.hoisted(() => ({ google: vi.fn(), principal: vi.fn() }));
vi.mock("@get-mcp-ads/data/google", () => ({
  googleAccessToken: async () => "private-test-token",
  googleRequest: mocks.google,
}));
vi.mock("@get-mcp-ads/data/store", () => ({ jobPrincipal: mocks.principal }));
import { deliverDestination } from "./destinations";

describe("Google destination publication and durable retries", () => {
  const query = reportSchema.parse({
    source: "meta_ads",
    account_ids: ["act_1"],
    date_range: { start: "2026-09-01", end: "2026-09-01" },
    dimensions: ["date"],
    metrics: ["spend"],
  });
  const manifest: Manifest = {
    schema_version: "1",
    columns: [
      { name: "date", type: "date" },
      { name: "spend", type: "number" },
    ],
    chunks: [{ key: "part0", rows: 1 }],
    query,
    row_count: 1,
    warnings: [],
    extracted_at: "2026-09-16T00:00:00Z",
    expires_at: "2026-09-23T00:00:00Z",
  };
  const p = { orgId: crypto.randomUUID() } as Principal;
  const env = {
    DATA_RESULTS: {
      get: async () => ({
        json: async () => ({ rows: [{ date: "2026-09-01", spend: 12.5 }] }),
      }),
    },
  } as unknown as Env;
  let job: Job;
  const sql = (async () => [{ id: job.id }]) as Sql;
  const destination = (config: Destination["config"]): Destination => ({
    id: "destination",
    org_id: p.orgId,
    name: "Validation",
    config,
    verified_at: "2026-09-16",
    google_connection_id: "connection",
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.principal.mockResolvedValue(p);
    job = {
      id: crypto.randomUUID(),
      org_id: p.orgId,
      query,
      lease_token: crypto.randomUUID(),
      expires_at: manifest.expires_at,
      delivery_checkpoint: {},
    } as Job;
  });
  function mockSheets(failWrite = false) {
    const stage = {
      sheetId: 8,
      title: "__gma_" + job.id.replaceAll("-", ""),
      gridProperties: { rowCount: 100, columnCount: 10 },
    };
    const target = {
      sheetId: 9,
      title: "Data",
      gridProperties: { rowCount: 100, columnCount: 10 },
    };
    mocks.google.mockImplementation(async (_token, service, path, init) => {
      expect(service).toBe("sheets");
      if (!init)
        return { sheets: [{ properties: stage }, { properties: target }] };
      if (failWrite && path.includes("/values/"))
        throw new DataError("GOOGLE_UNAVAILABLE", "Retry", 503);
      return {};
    });
  }
  it("stages RAW values before a single atomic replacement of the dedicated tab", async () => {
    mockSheets();
    await deliverDestination(
      sql,
      env,
      p,
      job,
      destination({
        type: "google_sheets",
        spreadsheet_id: "book",
        sheet_name: "Data",
        mode: "replace",
      }),
      manifest,
    );
    const writes = mocks.google.mock.calls.filter(
      (c) => c[3]?.method === "PUT",
    );
    expect(writes).toHaveLength(2);
    expect(writes.every((c) => c[2].includes("valueInputOption=RAW"))).toBe(
      true,
    );
    const publication = mocks.google.mock.calls.filter((c) =>
      c[2].endsWith(":batchUpdate"),
    );
    expect(publication).toHaveLength(1);
    const requests = JSON.parse(publication[0][3].body).requests;
    expect(requests[1].updateCells.range.sheetId).toBe(9);
    expect(requests[2].copyPaste.pasteType).toBe("PASTE_VALUES");
    expect(requests[2].copyPaste.destination).toEqual({
      sheetId: 9,
      startRowIndex: 0,
      endRowIndex: 2,
      startColumnIndex: 0,
      endColumnIndex: 2,
    });
    expect(job.delivery_checkpoint?.published).toBe(true);
    const before = mocks.google.mock.calls.length;
    await deliverDestination(
      sql,
      env,
      p,
      job,
      destination({
        type: "google_sheets",
        spreadsheet_id: "book",
        sheet_name: "Data",
        mode: "replace",
      }),
      manifest,
    );
    expect(mocks.google.mock.calls).toHaveLength(before);
  });
  it("preserves the published spreadsheet if a staging write fails", async () => {
    mockSheets(true);
    await expect(
      deliverDestination(
        sql,
        env,
        p,
        job,
        destination({
          type: "google_sheets",
          spreadsheet_id: "book",
          sheet_name: "Data",
          mode: "replace",
        }),
        manifest,
      ),
    ).rejects.toMatchObject({ code: "GOOGLE_UNAVAILABLE" });
    expect(
      mocks.google.mock.calls.some((c) => c[2].endsWith(":batchUpdate")),
    ).toBe(false);
  });
  it("rechecks authorization before changing a destination", async () => {
    mockSheets();
    mocks.principal.mockRejectedValue(
      new DataError("UNAUTHORIZED", "Revoked", 401),
    );
    await expect(
      deliverDestination(
        sql,
        env,
        p,
        job,
        destination({
          type: "google_sheets",
          spreadsheet_id: "book",
          sheet_name: "Data",
          mode: "replace",
        }),
        manifest,
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(mocks.google.mock.calls.some((c) => c[3]?.method === "PUT")).toBe(
      false,
    );
  });
  it("resumes large object exports and publishes the manifest only after all parts exist", async () => {
    mocks.google.mockResolvedValue({});
    const large = {
      ...manifest,
      chunks: Array.from({ length: 22 }, (_, i) => ({
        key: "part" + i,
        rows: 1,
      })),
      row_count: 22,
    };
    const dest = destination({
      type: "gcs",
      bucket: "validation",
      prefix: "reports",
      format: "jsonl",
    });
    await expect(
      deliverDestination(sql, env, p, job, dest, large),
    ).rejects.toMatchObject({ code: "DELIVERY_CONTINUE" });
    expect(job.delivery_checkpoint?.part).toBe(20);
    expect(mocks.google.mock.calls).toHaveLength(20);
    await deliverDestination(sql, env, p, job, dest, large);
    expect(mocks.google.mock.calls).toHaveLength(23);
    const last = mocks.google.mock.calls.at(-1)!;
    const published = JSON.parse(last[3].body);
    expect(published.complete).toBe(true);
    expect(published.objects).toHaveLength(22);
    expect(published.row_count).toBe(22);
    expect(new Set(mocks.google.mock.calls.map((c) => c[2])).size).toBe(23);
  });
  it("reuses a pending BigQuery job ID without submitting a duplicate load", async () => {
    mocks.google.mockImplementation(async (_token, _service, path) =>
      path.includes("/jobs/")
        ? { status: { state: "RUNNING" } }
        : { _status: 409 },
    );
    const dest = destination({
      type: "bigquery",
      project_id: "validation-project",
      dataset: "data",
      table: "report",
      location: "EU",
      mode: "merge",
    });
    await expect(
      deliverDestination(sql, env, p, job, dest, manifest),
    ).rejects.toMatchObject({ code: "BIGQUERY_PENDING" });
    await expect(
      deliverDestination(sql, env, p, job, dest, manifest),
    ).rejects.toMatchObject({ code: "BIGQUERY_PENDING" });
    expect(
      mocks.google.mock.calls.some((c) => c[2].startsWith("/upload/")),
    ).toBe(false);
    const polls = mocks.google.mock.calls.filter((c) =>
      c[2].includes("/jobs/"),
    );
    expect(polls[0][2]).toBe(polls[1][2]);
  });
  it("publishes BigQuery with a transaction limited to selected accounts and dates", async () => {
    let published = false;
    mocks.google.mockImplementation(async (_token, _service, path, init) => {
      if (path.endsWith("/tables/report"))
        return {
          schema: {
            fields: [
              { name: "date", type: "DATE" },
              { name: "spend", type: "FLOAT" },
            ],
          },
        };
      if (path.includes("_load_")) return { status: { state: "DONE" } };
      if (path.includes("_publish"))
        return published ? { status: { state: "DONE" } } : { _status: 404 };
      if (path.endsWith("/jobs")) {
        published = true;
        return {};
      }
      return { _status: 409 };
    });
    await deliverDestination(
      sql,
      env,
      p,
      job,
      destination({
        type: "bigquery",
        project_id: "validation-project",
        dataset: "data",
        table: "report",
        location: "EU",
        mode: "merge",
      }),
      manifest,
    );
    const call = mocks.google.mock.calls.find((c) => c[2].endsWith("/jobs"))!;
    const config = JSON.parse(call[3].body).configuration.query;
    expect(config.query).toContain("BEGIN TRANSACTION");
    expect(config.query).toContain("account_id IN UNNEST(@accounts)");
    expect(
      config.queryParameters.find(
        (x: { name: string }) => x.name === "accounts",
      ).parameterValue.arrayValues,
    ).toEqual([{ value: "act_1" }]);
  });
});
