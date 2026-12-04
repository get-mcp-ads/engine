import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import worker from "../src/index";
import { ADAPTERS } from "../src/creative-performance";
import { UI_EXTENSION, UI_MIME_TYPE } from "../src/client";
import { creativeAppUri } from "../src/creative-app";
const env = { MCP_DEV_TOKEN: "integration-test-only", ENVIRONMENT: "development" };
const clients: Client[] = [];
afterEach(async () => { await Promise.all(clients.splice(0).map((c) => c.close())); vi.restoreAllMocks(); });

describe("official MCP SDK against the Worker", () => {
  it("loads every advertised UI and serves the updated picker at a previously cached URI", async () => {
    const client = new Client({ name: "UI resource regression", version: "1" });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL("https://mcp.test/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${env.MCP_DEV_TOKEN}` } },
      fetch: (input, init) => worker.fetch(new Request(input, init), env),
    }));
    const { tools } = await client.listTools();
    for (const name of ["get_launcher_media_selection", "list_launcher_source_files"]) {
      const tool = tools.find(t => t.name === name);
      expect(tool?._meta?.ui, name).toMatchObject({ resourceUri: expect.stringContaining("launcher-sources/") });
    }
    const uris = new Set(tools.flatMap(t => {
      const uri = (t._meta?.ui as { resourceUri?: string } | undefined)?.resourceUri;
      return uri ? [uri] : [];
    }));
    expect([...uris].some(uri => uri.includes("launcher-sources/"))).toBe(true);
    uris.add("ui://getmcpads/launcher-sources/xug87v1psaip");
    for (const uri of uris) {
      const resource = await client.readResource({ uri });
      expect(resource.contents[0]).toMatchObject({ uri, mimeType: UI_MIME_TYPE });
      if (uri.includes("launcher-sources/")) {
        expect(resource.contents[0].text).toContain("get_launcher_media_import");
        expect(resource.contents[0].text).toContain("nativePreview(card,f)");
      }
    }
  });
  it("negotiates Apps once, preserves it across calls, validates KPI payloads and reads the resource", async () => {
    const requests: Request[] = [];
    const client = new Client({ name: "Test App Host", version: "1" }, { capabilities: { extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME_TYPE] } } } });
    clients.push(client);
    const transport = new StreamableHTTPClientTransport(new URL("https://mcp.test/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${env.MCP_DEV_TOKEN}` } },
      fetch: async (input, init) => {
        const request = new Request(input, init); requests.push(request);
        return worker.fetch(request, env);
      },
    });
    await client.connect(transport);
    const listed = await client.listTools();
    const tool = listed.tools.find((t) => t.name === "get_creative_performance")!;
    expect((tool._meta?.ui as { resourceUri: string }).resourceUri).toBe(creativeAppUri());
    vi.spyOn(ADAPTERS, "tiktok_ads").mockResolvedValue({
      creatives: [{ id: "v1", name: "July creative", platform: "tiktok_ads", kind: "video", thumbnail: null, link: null, metrics: { spend: 42, cpa: null }, ads: 1, adIds: ["a1"], sharesAdWith: 0 }],
      currency: "EUR", warnings: [], coverage: { scope: "Ads", reportedAds: 1, matchedAds: 1, matchedAssets: 1, returnedAssets: 1, partial: false },
    });
    const result = await client.callTool({ name: "get_creative_performance", arguments: { platform: "tiktok_ads", account_id: "123", since: "2026-07-01", until: "2026-07-31", metrics: ["spend", "cpa"] } });
    expect(result.isError).not.toBe(true);
    expect(result._meta?.ui).toBeDefined();
    expect(result.structuredContent).toMatchObject({ currency: "EUR", query: { account_id: "123" }, creatives: [{ metrics: { spend: 42, cpa: null } }] });
    const gallery = await client.callTool({name:"get_creative_gallery",arguments:{platform:"tiktok_ads",account_id:"123",since:"2026-07-01",until:"2026-07-31"}});
    expect(gallery.isError).not.toBe(true);
    expect(gallery._meta?.ui).toBeDefined();
    expect(gallery.structuredContent).toMatchObject({displayMode:"gallery",galleryQuery:{since:"2026-07-01"},creatives:[{name:"July creative"}]});
    expect(gallery.structuredContent).not.toHaveProperty("metrics");
    expect(gallery.structuredContent).not.toHaveProperty("query");
    expect((gallery.structuredContent?.creatives as Record<string,unknown>[])[0]).not.toHaveProperty("metrics");
    expect(requests.filter((r) => r.headers.has("mcp-session-id")).length).toBeGreaterThan(1);
    const resource = await client.readResource({ uri: creativeAppUri() });
    expect(resource.contents[0].mimeType).toBe(UI_MIME_TYPE);
    expect((resource.contents[0] as { text: string }).text.includes('protocolVersion: "2026-01-26"')).toBe(true);
  });
  it("keeps JSON tool responses for clients accepting SSE, and refuses unauthenticated streams", async () => {
    const response = await worker.fetch(new Request("https://mcp.test/mcp", { method: "POST", headers: { authorization: `Bearer ${env.MCP_DEV_TOKEN}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_tools", arguments: { query: "creative performance" } } }) }), env);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = await response.json() as { result: { content: { text: string }[] } };
    expect(JSON.parse(body.result.content[0].text).tools[0].name).toBe("get_creative_performance");
    const denied = await worker.fetch(new Request("https://mcp.test/mcp", { headers: { accept: "text/event-stream" } }), env);
    expect(denied.status).toBe(401);
  });
});
