import { afterEach, describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { registerAppsFlyerReads } from "../src/sources/appsflyer/tools";
const clients: Client[] = [], servers: McpServer[] = [];
const app = "com.example.app";
async function connection(apps = [app]) {
  const server = new McpServer({ name: "AppsFlyer contract QA", version: "1" }); servers.push(server);
  registerAppsFlyerReads({
    tool: (name, description, shape, handler) => server.tool(name, description, shape,
      { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }, async args => await handler(args) as CallToolResult),
    resource: (name, uri, read) => { server.resource(name, uri, async () => await read() as never); },
  }, { accessToken: "synthetic-appsflyer-token", allowedAppIds: apps });
  const client = new Client({ name: "AppsFlyer contract reader", version: "1" }); clients.push(client);
  const [ct, st] = InMemoryTransport.createLinkedPair(); await server.connect(st); await client.connect(ct); return client;
}
afterEach(async () => { await Promise.all(clients.splice(0).map(c => c.close())); await Promise.all(servers.splice(0).map(s => s.close())); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("AppsFlyer through the MCP protocol, synthetic provider", () => {
  it("discovers all analytics tools and the guide, then executes Master and Cohort reads", async () => {
    const f = vi.fn(async (url: URL, init: RequestInit) => url.pathname.includes("cohorts")
      ? Response.json({ query: JSON.parse(String(init.body)), results: [{ pid: "organic", users: 1, cost: null, measures: [{ period: 0, sessions_count: 1, sessions_rate: null }] }] })
      : Response.json([{ app_id: app, installs: 1, revenue: 19.98 }])); vi.stubGlobal("fetch", f);
    const client = await connection(), tools = (await client.listTools()).tools;
    expect(tools).toHaveLength(13); expect(tools.every(t => t.annotations?.readOnlyHint && t.annotations?.destructiveHint === false)).toBe(true); expect(f).not.toHaveBeenCalled();
    expect((await client.listResources()).resources.map(r => r.uri)).toEqual(["appsflyer://guide"]);
    expect((await client.readResource({ uri: "appsflyer://guide" })).contents[0]).toMatchObject({ text: expect.stringContaining("API V2") });
    const dates = { appId: app, startDate: "2026-10-14", endDate: "2026-10-14" };
    const master = await client.callTool({ name: "appsflyer_run_report", arguments: { ...dates, groupings: ["app_id"], kpis: ["installs", "revenue"] } });
    expect(master.isError).not.toBe(true); expect(JSON.parse((master.content as { text: string }[])[0].text)).toMatchObject({ totals: { installs: 1, revenue: 19.98 }, totalsSource: "native_app_grouping" });
    const cohort = await client.callTool({ name: "appsflyer_get_cohort_report", arguments: { ...dates, kpi: "sessions", groupings: ["pid"], periods: [0] } });
    expect(cohort.isError).not.toBe(true); expect(f.mock.calls[1][1].method).toBe("POST");
  });
  it("rejects foreign apps and arbitrary app URLs before any native request", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f); const client = await connection();
    for (const args of [{ appId: "foreign-app" }, { appId: "https://evil.example" }]) {
      const result = await client.callTool({ name: "appsflyer_run_report", arguments: { startDate: "2026-10-14", endDate: "2026-10-14", ...args } }); expect(result.isError).toBe(true);
    }
    expect(f).not.toHaveBeenCalled();
  });
  it("never lets an extra endpoint parameter replace the fixed reporting destination", async () => {
    const f = vi.fn(async () => Response.json([{ app_id: app, installs: 1 }])); vi.stubGlobal("fetch", f);
    const client = await connection();
    const result = await client.callTool({ name: "appsflyer_run_report", arguments: { appId: app, startDate: "2026-10-14", endDate: "2026-10-14", groupings: ["app_id"], kpis: ["installs"], endpoint: "https://evil.example" } });
    expect(result.isError).not.toBe(true); expect(new URL(String(f.mock.calls[0][0])).origin).toBe("https://hq1.appsflyer.com");
  });
});
