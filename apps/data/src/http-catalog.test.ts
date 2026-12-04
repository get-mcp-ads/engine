import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ principal: vi.fn(), update: vi.fn() }));
vi.mock("@get-mcp-ads/data/keys", async (original) => ({
  ...(await original<object>()),
  dashboardPrincipal: mocks.principal,
  updateKeyAccess: mocks.update,
}));
import { SCOPES, type Sql } from "@get-mcp-ads/data";
import { dashboardToken } from "@get-mcp-ads/data/crypto";
import { handleDataRequest } from "./http";
import type { Env } from "./types";

const env = { DATA_PUBLIC_URL: "https://api.example.com", DATA_INTERNAL_SECRET: "test" } as Env;
const sql = (async () => {
  throw new Error("Unexpected database access");
}) as Sql;
const principal = {
  orgId: "00000000-0000-4000-8000-00000000000a",
  workspaceId: "00000000-0000-4000-8000-00000000000a",
  userId: "00000000-0000-4000-8000-00000000000b",
  permission: "write",
  plan: "enterprise",
  scopes: [...SCOPES],
  accounts: [{ source: "google_ads", account_id: "1" }],
  destinationIds: [],
  environment: "live",
  admin: true,
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.principal.mockResolvedValue(principal);
});
async function call(path: string, init: RequestInit = {}) {
  const token = await dashboardToken(principal.orgId, principal.userId, "test");
  const response = await handleDataRequest(
    new Request("https://api.example.com" + path, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers },
    }),
    env,
    sql,
  );
  return { status: response.status, body: (await response.json()) as any };
}

describe("Data API catalog and validation errors", () => {
  it("keeps the name lists and adds per-field metadata and limits", async () => {
    const { status, body } = await call("/v1/catalog/google_ads");
    expect(status).toBe(200);
    expect(body.metrics).toContain("spend");
    expect(body.dimensions).toContain("campaignBudgetAmount");
    expect(body.fields.find((f: any) => f.name === "campaignBudgetAmount")).toMatchObject({
      kind: "dimension",
      levels: ["campaign"],
      compatible_resources: ["campaign", "campaign_budget"],
    });
    expect(body.limits).toMatchObject({ dimensions: 12, metrics: 30 });
    expect((await call("/v1/catalog/__proto__")).status).toBe(404);
  });
  it("returns every invalid field of a query in one error", async () => {
    const { status, body } = await call("/v1/exports", {
      method: "POST",
      body: JSON.stringify({
        query: {
          source: "google_ads",
          account_ids: ["1"],
          date_range: { start: "2026-09-01", end: "2026-09-01" },
          level: "ad_group",
          dimensions: ["date", "nope", "campaignBudgetAmount"],
          metrics: ["spend", "videoViewsP25"],
        },
      }),
    });
    expect(status).toBe(422);
    expect(body.error.code).toBe("INVALID_FIELDS");
    expect(body.error.fields).toEqual(["nope", "videoViewsP25", "campaignBudgetAmount"]);
    expect(body.error.invalid_fields).toHaveLength(3);
  });
  it("routes PATCH /v1/admin/keys/{id} to the access update", async () => {
    mocks.update.mockResolvedValue({ id: "k", account_scope: "workspace", accounts: [] });
    const id = "00000000-0000-4000-8000-0000000000cc";
    const { status, body } = await call(`/v1/admin/keys/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ account_scope: "workspace" }),
    });
    expect(status).toBe(200);
    expect(body.account_scope).toBe("workspace");
    expect(mocks.update).toHaveBeenCalledWith(sql, principal, id, { account_scope: "workspace" });
  });
  it("documents the query limits in OpenAPI", async () => {
    const { body } = await call("/v1/openapi.json");
    const query = body.components.schemas.ReportQuery.properties;
    expect(query.dimensions.maxItems).toBe(12);
    expect(query.metrics.maxItems).toBe(30);
    expect(query.account_ids.maxItems).toBe(100);
    expect(body.components.schemas.Export.properties.last_error).toBeDefined();
    expect(body.paths["/v1/admin/keys/{id}"]).toBeUndefined(); // Dashboard only.
  });
});
