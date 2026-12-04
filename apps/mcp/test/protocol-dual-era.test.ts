import { afterEach, describe, expect, it } from "vitest";
import { Client as LegacyClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as LegacyTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker from "../src/index";
import { cockpitAppUri } from "../src/cockpit-app";

const env = { MCP_DEV_TOKEN: "dual-era-fixture", ENVIRONMENT: "test" };
const MODERN = "2026-07-28";
const meta = (version = MODERN, capabilities: Record<string, unknown> = {}) => ({
  "io.modelcontextprotocol/protocolVersion": version,
  "io.modelcontextprotocol/clientInfo": { name: "dual-era-test", version: "1" },
  "io.modelcontextprotocol/clientCapabilities": capabilities,
});

function post(method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}, options: { id?: number | null; auth?: boolean } = {}) {
  const body: Record<string, unknown> = { jsonrpc: "2.0", method, params };
  if (options.id !== null) body.id = options.id ?? 1;
  return worker.fetch(new Request("https://mcp.test/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(options.auth === false ? {} : { authorization: `Bearer ${env.MCP_DEV_TOKEN}` }), ...headers },
    body: JSON.stringify(body),
  }), env);
}
const modernHeaders = (method: string, name?: string) => ({ "mcp-protocol-version": MODERN, "mcp-method": method, ...(name ? { "mcp-name": name } : {}) });

const closers: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(closers.splice(0).map((close) => close())); });

describe("MCP 2026-07-28 (stateless) on the shared endpoint", () => {
  it("keeps the OAuth challenge for an unauthenticated modern request", async () => {
    const response = await post("tools/list", { _meta: meta() }, modernHeaders("tools/list"), { auth: false });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("oauth-protected-resource");
  });

  it("answers server/discover with the modern version, events and the OpenAI settings extension", async () => {
    const response = await post("server/discover", { _meta: meta() }, modernHeaders("server/discover"));
    expect(response.status).toBe(200);
    const { result } = await response.json() as { result: Record<string, any> };
    expect(result.resultType).toBe("complete");
    expect(result.supportedVersions).toEqual([MODERN]);
    expect(result.capabilities.events).toBeDefined();
    expect(result.capabilities.tools).toBeDefined();
    expect(result.capabilities.extensions["openai/settings"]).toEqual({ readTool: "get_plugin_settings", updateTool: "update_plugin_settings" });
    expect(result.capabilities.extensions["io.modelcontextprotocol/ui"]).toEqual({});
    expect(result._meta["io.modelcontextprotocol/serverInfo"]).toMatchObject({ name: "Get MCP Ads", version: expect.any(String) });
    expect(result.instructions).toContain("open_ads_cockpit");
    expect(result).toMatchObject({ ttlMs: expect.any(Number), cacheScope: "private" });
    expect(response.headers.get("mcp-session-id")).toBeNull();
  });

  it("serves tools/list statelessly with cache hints and the cockpit entry points", async () => {
    const response = await post("tools/list", { _meta: meta() }, modernHeaders("tools/list"));
    const { result } = await response.json() as { result: Record<string, any> };
    expect(result.resultType).toBe("complete");
    expect(result.cacheScope).toBe("private");
    expect(result.ttlMs).toBeGreaterThan(0);
    const cockpit = result.tools.find((t: any) => t.name === "open_ads_cockpit");
    expect(cockpit._meta.ui.resourceUri).toBe(cockpitAppUri());
    expect(cockpit._meta["openai/ui"].entrypoints).toContainEqual({ type: "global" });
    expect(cockpit.icons[0]).toMatchObject({ mimeType: "image/svg+xml" });
    const panel = result.tools.find((t: any) => t.name === "open_ads_panel");
    expect(panel._meta["openai/ui"].entrypoints).toEqual([{ type: "thread" }]);
    expect(panel._meta.ui.visibility).toEqual(["app"]);
    const mentions = result.tools.find((t: any) => t.name === "search_mentions");
    expect(mentions._meta).toMatchObject({ "openai/extensions": { "mentions/search": {} }, ui: { visibility: ["app"] } });
    const profile = result.tools.find((t: any) => t.name === "get_profile");
    expect(profile._meta["openai/profile"]).toBe(true);
  });

  it("serves UI resources as public cacheable results", async () => {
    const response = await post("resources/read", { uri: cockpitAppUri(), _meta: meta() }, modernHeaders("resources/read", cockpitAppUri()));
    const { result } = await response.json() as { result: Record<string, any> };
    expect(result.resultType).toBe("complete");
    expect(result.cacheScope).toBe("public");
    expect(result.contents[0]._meta["openai/ui"]).toMatchObject({ preferredDisplayMode: "fullscreen" });
  });

  it("rejects an unsupported version with the supported list", async () => {
    const response = await post("tools/list", { _meta: meta("2099-01-01") }, { "mcp-protocol-version": "2099-01-01" });
    expect(response.status).toBe(400);
    const { error } = await response.json() as { error: { code: number; data: Record<string, unknown> } };
    expect(error.code).toBe(-32022);
    expect(error.data).toEqual({ supported: [MODERN], requested: "2099-01-01" });
  });

  it.each([
    ["version header", { "mcp-protocol-version": "2025-06-18" }],
    ["method header", { "mcp-protocol-version": MODERN, "mcp-method": "tools/call" }],
  ])("rejects a %s that contradicts the body", async (_label, headers) => {
    const response = await post("tools/list", { _meta: meta() }, headers as Record<string, string>);
    expect(response.status).toBe(400);
    expect((await response.json() as { error: { code: number } }).error.code).toBe(-32020);
  });

  it("decodes a base64 Mcp-Name header before comparing it", async () => {
    const encoded = `=?base64?${btoa("search_tools")}?=`;
    const ok = await post("tools/call", { name: "search_tools", arguments: { query: "cockpit" }, _meta: meta() }, modernHeaders("tools/call", encoded));
    expect(ok.status).toBe(200);
    const wrong = await post("tools/call", { name: "search_tools", arguments: { query: "cockpit" }, _meta: meta() }, modernHeaders("tools/call", "list_accounts"));
    expect(wrong.status).toBe(400);
  });

  it("returns 404 for an unknown modern method and 202 for a notification", async () => {
    const unknown = await post("sampling/whatever", { _meta: meta() }, modernHeaders("sampling/whatever"));
    expect(unknown.status).toBe(404);
    expect((await unknown.json() as { error: { code: number } }).error.code).toBe(-32601);
    const notification = await post("notifications/cancelled", { _meta: meta() }, modernHeaders("notifications/cancelled"), { id: null });
    expect(notification.status).toBe(202);
  });

  it("acknowledges subscriptions/listen on an event stream", async () => {
    const response = await post("subscriptions/listen", { notifications: { toolsListChanged: true, promptsListChanged: true }, _meta: meta() }, modernHeaders("subscriptions/listen"), { id: 7 });
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const reader = response.body!.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    expect(text).toContain("notifications/subscriptions/acknowledged");
    expect(text).toContain('"toolsListChanged":true');
    expect(text).not.toContain("promptsListChanged");
    await reader.cancel();
  });

  it("lists no events for a development token", async () => {
    const response = await post("events/list", { _meta: meta() }, modernHeaders("events/list"));
    const { result } = await response.json() as { result: Record<string, any> };
    expect(result).toMatchObject({ resultType: "complete", events: [] });
  });
});

describe("legacy initialize sessions keep working", () => {
  it("negotiates a legacy version, advertises settings and serves tools", async () => {
    const initialized = await post("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "legacy", version: "1" } });
    expect(initialized.status).toBe(200);
    const { result } = await initialized.json() as { result: Record<string, any> };
    expect(result.protocolVersion).toBe("2025-06-18");
    expect(result.capabilities.extensions["openai/settings"]).toBeDefined();
    expect(result.capabilities.experimental["openai/settings"]).toBeDefined();
    expect(result.resultType).toBeUndefined();
    const tools = await post("tools/list", {}, { "mcp-protocol-version": "2025-06-18" });
    const listed = await tools.json() as { result: { tools: unknown[]; resultType?: string } };
    expect(listed.result.tools.length).toBeGreaterThan(0);
    expect(listed.result.resultType).toBeUndefined();
  });

  it("works with the official 1.x SDK client", async () => {
    const client = new LegacyClient({ name: "legacy-sdk", version: "1" });
    closers.push(() => client.close());
    await client.connect(new LegacyTransport(new URL("https://mcp.test/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${env.MCP_DEV_TOKEN}` } },
      fetch: (input, init) => worker.fetch(new Request(input, init), env),
    }));
    const { tools } = await client.listTools();
    expect(tools.some((t) => t.name === "open_ads_cockpit")).toBe(true);
  });
});

describe("official 2.x SDK client", () => {
  it("negotiates 2026-07-28 automatically and calls tools", async () => {
    const client = new Client({ name: "modern-sdk", version: "1" }, { versionNegotiation: { mode: "auto" } } as never);
    closers.push(() => client.close());
    await client.connect(new StreamableHTTPClientTransport(new URL("https://mcp.test/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${env.MCP_DEV_TOKEN}` } },
      fetch: (input: RequestInfo | URL, init?: RequestInit) => worker.fetch(new Request(input, init), env),
    } as never));
    expect(client.getNegotiatedProtocolVersion()).toBe(MODERN);
    expect(client.getServerCapabilities()?.extensions?.["openai/settings"]).toBeDefined();
    const { tools } = await client.listTools();
    expect(tools.some((t) => t.name === "search_tools")).toBe(true);
    const result = await client.callTool({ name: "search_tools", arguments: { query: "creative performance" } });
    expect(result.isError).not.toBe(true);
    const resource = await client.readResource({ uri: cockpitAppUri() });
    expect(resource.contents[0]).toMatchObject({ uri: cockpitAppUri() });
  });
});

describe("complete catalogue for the ChatGPT plugin (/chatgpt/mcp)", () => {
  const call = (method: string, params: Record<string, unknown>, headers: Record<string, string> = {}) => worker.fetch(new Request("https://mcp.test/chatgpt/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.MCP_DEV_TOKEN}`, ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }), env);

  it("lists every operation individually, without the generic router", async () => {
    const response = await call("tools/list", { _meta: meta() }, modernHeaders("tools/list"));
    const { result } = await response.json() as { result: { tools: { name: string }[] } };
    const names = result.tools.map((t) => t.name);
    for (const router of ["run_tool", "describe_tool", "search_tools"]) expect(names).not.toContain(router);
    expect(names).toContain("open_ads_cockpit");
    expect(names).toContain("get_capabilities");
  });

  it("refuses the router even when called by name, and adapts the guidance", async () => {
    const refused = await call("tools/call", { name: "run_tool", arguments: { name: "list_accounts" }, _meta: meta() }, modernHeaders("tools/call", "run_tool"));
    const { result } = await refused.json() as { result: { isError: boolean; content: { text: string }[] } };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("not available on this endpoint");
    const discover = await call("server/discover", { _meta: meta() }, modernHeaders("server/discover"));
    const described = await discover.json() as { result: { instructions: string } };
    expect(described.result.instructions).toContain("Every available operation is listed as its own tool");
    expect(described.result.instructions).not.toContain("run_tool can execute");
  });

  it("publishes its own protected-resource metadata", async () => {
    const response = await worker.fetch(new Request("https://mcp.test/.well-known/oauth-protected-resource/chatgpt/mcp"), env);
    expect((await response.json() as { resource: string }).resource).toMatch(/\/chatgpt\/mcp$/);
  });
});
