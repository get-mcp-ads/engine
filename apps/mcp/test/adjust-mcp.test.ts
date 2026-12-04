import { afterEach, describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { registerAdjustReads } from "../src/sources/adjust/tools";

const clients: Client[] = [];
const servers: McpServer[] = [];
async function connection(apps = ["pilot-app"]) {
  const server = new McpServer({ name: "Adjust internal QA", version: "1" }); servers.push(server);
  registerAdjustReads({
    tool: (name, description, shape, handler) => server.tool(name, description, shape,
      { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      async args => await handler(args) as CallToolResult),
    resource: (name, uri, read) => { server.resource(name, uri, async () => await read() as never); },
  }, { accessToken: "internal-adjust-test-token", allowedAppTokens: apps, environment: "sandbox" });
  const client = new Client({ name: "Adjust test reader", version: "1" }); clients.push(client);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  return client;
}
afterEach(async () => {
  await Promise.all(clients.splice(0).map(client => client.close()));
  await Promise.all(servers.splice(0).map(server => server.close()));
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});
describe("Adjust MCP protocol smoke tests using synthetic provider responses", () => {
  it("discovers the registered read-only tools and guide, then retrieves native report evidence", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({
      rows: [{ app_token: "pilot-app", day: "2026-10-01", network: "Organic", installs: "1" }],
      totals: { installs: 1 }, warnings: [], pagination: null,
    })); vi.stubGlobal("fetch", fetcher);
    const client = await connection();
    const catalog = await client.listTools();
    expect(catalog.tools.map(tool => tool.name)).toEqual(["adjust_list_apps", "adjust_list_events", "adjust_get_catalog", "adjust_run_report", "adjust_compare_periods"]);
    expect(catalog.tools.every(tool => tool.annotations?.readOnlyHint === true)).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    expect((await client.listResources()).resources.map(resource => resource.uri)).toEqual(["adjust://guide"]);
    const guide = await client.readResource({ uri: "adjust://guide" });
    expect(guide.contents).toEqual([expect.objectContaining({ uri: "adjust://guide", mimeType: "text/plain", text: expect.stringContaining("https://dev.adjust.com/en/api/rs-api/") })]);
    const result = await client.callTool({ name: "adjust_run_report", arguments: {
      appToken: "pilot-app", startDate: "2026-10-01", endDate: "2026-10-01", dimensions: ["day", "network"], metrics: ["installs"],
    } });
    expect(result.isError).not.toBe(true);
    const content = result.content as { type: string; text: string }[];
    expect(JSON.parse(content[0].text)).toMatchObject({ environment: "sandbox", totals: { installs: 1 }, partial: false,
      rows: [{ app_token: "pilot-app", installs: 1 }], attribution: { source: "dynamic" } });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("refuses a foreign application's report through the actual MCP request path", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const client = await connection(["second-app"]);
    const result = await client.callTool({ name: "adjust_run_report", arguments: { appToken: "pilot-app", startDate: "2026-10-01", endDate: "2026-10-01" } });
    expect(result.isError).toBe(true); expect(JSON.stringify(result)).toContain("not selected"); expect(fetcher).not.toHaveBeenCalled();
  });
});
