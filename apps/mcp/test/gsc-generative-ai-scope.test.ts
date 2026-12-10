import { afterEach, describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerGSCTools } from "../src/sources/search_console/platforms/gsc/tools";
import { registerGSCResources } from "../src/sources/search_console/platforms/gsc/resources";
import { planGSCQuery } from "../src/sources/search_console/platforms/gsc/queryPlanner";
import { validateGSCQuerySelection } from "../src/sources/search_console/platforms/gsc/compatibilityRules";
import { flattenSearchAnalyticsResponse } from "../src/sources/search_console/platforms/gsc/types";

const site = "sc-domain:example.com";
const range = { startDate: "2026-11-01", endDate: "2026-11-28" };
const clients: Client[] = [], servers: McpServer[] = [];

async function connection() {
  const server = new McpServer({ name: "GSC scope QA", version: "1" }); servers.push(server);
  registerGSCTools(server, { accessToken: "synthetic-gsc-token", logLevel: "error" });
  registerGSCResources(server);
  const client = new Client({ name: "GSC scope reader", version: "1" }); clients.push(client);
  const [ct, st] = InMemoryTransport.createLinkedPair(); await server.connect(st); await client.connect(ct); return client;
}

function body(result: Awaited<ReturnType<Client["callTool"]>>) {
  return JSON.parse((result.content as Array<{ text: string }>)[0]!.text) as Record<string, unknown>;
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map(c => c.close()));
  await Promise.all(servers.splice(0).map(s => s.close()));
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("Search Console generative AI scope", () => {
  it("plans a generativeAi request without position", () => {
    const plan = planGSCQuery({ siteUrl: site, dimensions: ["page"], scope: "generativeAi", dateRange: range });
    expect(plan.errors).toEqual([]);
    expect(plan.request).toMatchObject({ scope: "generativeAi", dimensions: ["page"] });
    expect(plan.requestedMetrics).toEqual(["clicks", "impressions", "ctr"]);
  });

  it("leaves the default request unchanged", () => {
    const plan = planGSCQuery({ siteUrl: site, dimensions: ["query"], dateRange: range });
    expect(plan.request).not.toHaveProperty("scope");
    expect(plan.requestedMetrics).toContain("position");
  });

  it("drops position metrics and refuses position ordering", () => {
    const plan = planGSCQuery({ siteUrl: site, metrics: ["clicks", "position", "ctrOpportunity"], scope: "generativeAi", dateRange: range, orderBy: "position" });
    expect(plan.requestedMetrics).toEqual(["clicks"]);
    expect(plan.calculatedMetrics).toEqual([]);
    expect(plan.warnings.join(" ")).toContain("position, ctrOpportunity");
    expect(plan.errors.join(" ")).toContain("orderBy 'position'");
  });

  it("enforces the search types and start date Google documents", () => {
    expect(validateGSCQuerySelection([], "image", range, "generativeAi").errors.join(" ")).toContain("'web' and 'discover'");
    expect(validateGSCQuerySelection([], "discover", range, "generativeAi").errors).toEqual([]);
    expect(validateGSCQuerySelection([], "web", { startDate: "2026-04-01", endDate: "2026-05-10" }, "generativeAi").errors.join(" ")).toContain("2026-05-18");
    expect(validateGSCQuerySelection([], "web", { startDate: "2026-05-01", endDate: "2026-06-10" }, "generativeAi").warnings.join(" ")).toContain("2026-05-18");
    expect(validateGSCQuerySelection([], "image", range).errors).toEqual([]);
  });

  it("reports a null position in flattened rows that have none", () => {
    const rows = flattenSearchAnalyticsResponse({ rows: [{ keys: ["shoes"], clicks: 3, impressions: 120, ctr: 0.025 }] }, ["query"]);
    expect(rows).toEqual([{ query: "shoes", clicks: 3, impressions: 120, ctr: 2.5, position: null }]);
  });

  it("sends scope to the API and returns rows without position", async () => {
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body))).toMatchObject({ scope: "generativeAi", type: "web", dimensions: ["page"] });
      return Response.json({ rows: [{ keys: ["https://example.com/shoes"], clicks: 4, impressions: 200, ctr: 0.02 }] });
    });
    vi.stubGlobal("fetch", f);
    const client = await connection();
    const result = body(await client.callTool({ name: "gsc_query_search_analytics", arguments: { siteUrl: site, dimensions: ["page"], scope: "generativeAi", dateRange: range } }));
    expect(f).toHaveBeenCalledOnce();
    expect(result.scope).toBe("generativeAi");
    expect(result.data).toEqual([{ page: "https://example.com/shoes", clicks: 4, impressions: 200, ctr: 2, position: null }]);
  });

  it("rejects an unsupported search type before calling Google", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    const client = await connection();
    const result = body(await client.callTool({ name: "gsc_query_search_analytics", arguments: { siteUrl: site, searchType: "image", scope: "generativeAi", dateRange: range } }));
    expect(result.error).toBe("Query validation failed");
    expect(f).not.toHaveBeenCalled();
  });

  it("compares generative AI periods with null positions", async () => {
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body)) as { scope?: string; startDate: string };
      expect(request.scope).toBe("generativeAi");
      const current = request.startDate === range.startDate;
      return Response.json({ rows: [{ keys: ["https://example.com/shoes"], clicks: current ? 9 : 2, impressions: current ? 300 : 100, ctr: current ? 0.03 : 0.02 }] });
    });
    vi.stubGlobal("fetch", f);
    const client = await connection();
    const result = body(await client.callTool({ name: "gsc_find_losses_gains", arguments: { siteUrl: site, dimension: "page", scope: "generativeAi", currentDateRange: range, previousDateRange: { startDate: "2026-10-04", endDate: "2026-10-31" } } }));
    expect(f).toHaveBeenCalledTimes(2);
    expect(result.scope).toBe("generativeAi");
    expect(result.totals).toMatchObject({ current: { clicks: 9, impressions: 300, position: null }, previous: { clicks: 2, position: null } });
    expect((result.gains as Array<{ delta: { clicks: number; position: number | null; positionDirection: string } }>)[0]!.delta).toMatchObject({ clicks: 7, position: null, positionDirection: "unknown" });
  });

  it("keeps a null total position for an empty generative AI period", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    const client = await connection();
    const result = body(await client.callTool({ name: "gsc_find_losses_gains", arguments: { siteUrl: site, dimension: "page", scope: "generativeAi", currentDateRange: range, previousDateRange: { startDate: "2026-10-04", endDate: "2026-10-31" } } }));
    expect(result.totals).toMatchObject({ current: { impressions: 0, position: null }, previous: { impressions: 0, position: null } });
  });

  it("never reports Discover at position 0 when Google returns no position", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body)) as { type: string };
      expect(request).not.toHaveProperty("scope");
      return Response.json({ rows: [request.type === "web" ? { clicks: 5, impressions: 100, ctr: 0.05, position: 4 } : { clicks: 2, impressions: 50, ctr: 0.04 }] });
    }));
    const client = await connection();
    const result = body(await client.callTool({ name: "gsc_compare_search_types", arguments: { siteUrl: site, searchTypes: ["web", "discover"], dateRange: range } }));
    expect(result.data).toEqual([
      { searchType: "web", clicks: 5, impressions: 100, ctr: 5, position: 4 },
      { searchType: "discover", clicks: 2, impressions: 50, ctr: 4, position: null },
    ]);
  });

  it("refuses the query and searchAppearance breakdowns Google rejects for this scope", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    const client = await connection();
    const byQuery = body(await client.callTool({ name: "gsc_query_search_analytics", arguments: { siteUrl: site, scope: "generativeAi", dimensions: ["query"], dateRange: range } }));
    expect(String(byQuery.errors)).toContain("query dimension");
    const byAppearance = body(await client.callTool({ name: "gsc_query_search_analytics", arguments: { siteUrl: site, scope: "generativeAi", dimensions: ["searchAppearance"], dateRange: range } }));
    expect(String(byAppearance.errors)).toContain("searchAppearance dimension");
    const filtered = body(await client.callTool({ name: "gsc_query_search_analytics", arguments: { siteUrl: site, scope: "generativeAi", dimensions: ["page"], filters: [{ field: "query", operator: "contains", value: "mcp" }], dateRange: range } }));
    expect(String(filtered.errors)).toContain("filters on query");
    const lossesByQuery = body(await client.callTool({ name: "gsc_find_losses_gains", arguments: { siteUrl: site, scope: "generativeAi", currentDateRange: range, previousDateRange: { startDate: "2026-10-04", endDate: "2026-10-31" } } }));
    expect(String(lossesByQuery.errors)).toContain("query dimension");
    expect(f).not.toHaveBeenCalled();
    const plan = planGSCQuery({ siteUrl: site, scope: "generativeAi", dimensions: ["page", "country", "device", "date"], filters: [{ field: "page", operator: "contains", value: "/blog/" }], dateRange: range });
    expect(plan.errors).toEqual([]);
  });

  it("refuses positionDelta sorting and pre-launch comparison windows", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    const client = await connection();
    const sorted = body(await client.callTool({ name: "gsc_find_losses_gains", arguments: { siteUrl: site, scope: "generativeAi", currentDateRange: range, sortBy: "positionDelta" } }));
    expect(String(sorted.errors)).toContain("positionDelta");
    const early = body(await client.callTool({ name: "gsc_find_losses_gains", arguments: { siteUrl: site, scope: "generativeAi", currentDateRange: { startDate: "2026-05-20", endDate: "2026-06-16" } } }));
    expect(String(early.errors)).toContain("2026-05-18");
    expect(f).not.toHaveBeenCalled();
  });

  it("documents the scope in gsc://compatibility", async () => {
    const client = await connection();
    const contents = (await client.readResource({ uri: "gsc://compatibility" })).contents[0] as { text: string };
    expect(JSON.parse(contents.text).scopes.generativeAi).toMatchObject({ searchTypes: ["web", "discover"], dataStartDate: "2026-05-18" });
  });
});
