import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogueVersion, toolsVersion } from "../src/tools-version";
import { ALWAYS, gatewayCatalogue, listTools, preflight } from "../src/gateway";
import { catalogueStream } from "../src/catalog-stream";
import { createClientSession, readClientSession } from "../src/client-session";
import { clientSupport, UI_EXTENSION, UI_MIME_TYPE } from "../src/client";
import { creativeAppContents } from "../src/creative-app";
import type { BoundAccount } from "../src/types";
const account: BoundAccount = { orgId: "org_test", clerkUserId: "user_test", plan: "free", orgCreatedAt: "2026-01-01", dev: true };
afterEach(() => vi.useRealTimers());

describe("catalogue fingerprint and discovery", () => {
  it("is stable and includes gateway-owned features", () => {
    expect(catalogueVersion()).toBe(catalogueVersion());
    expect(catalogueVersion()).toMatch(/^[0-9a-z]{1,12}$/);
    expect(gatewayCatalogue().map((t) => t.name)).toEqual(expect.arrayContaining(ALWAYS.map((t) => t.name)));
  });
  it("tracks the actual endpoint scope, ignoring connection order", () => {
    expect(toolsVersion("free", ["meta_ads"])).toBe(toolsVersion("pro", ["meta_ads"]));
    expect(toolsVersion("free", ["meta_ads"])).not.toBe(toolsVersion("free", ["meta_ads", "tiktok_ads"]));
    expect(toolsVersion("free", ["tiktok_ads", "meta_ads"])).toBe(toolsVersion("free", ["meta_ads", "tiktok_ads"]));
    expect(toolsVersion("free", ["meta_ads", "tiktok_ads"], "meta_ads")).toBe(toolsVersion("free", ["meta_ads"], "meta_ads"));
    expect(toolsVersion("free", ["meta_ads"], "meta_ads")).not.toBe(toolsVersion("free", ["meta_ads"]));
  });
  it("every announced gateway tool passes preflight", async () => {
    for (const tool of await listTools(null, account)) expect(preflight(tool.name, account, ["run_tool", "run_write_tool"].includes(tool.name) ? { name: "list_accounts", arguments: {} } : {}), tool.name).toBeNull();
  });
});

describe("catalogue GET event stream", () => {
  it("notifies changed catalogues and closes for automatic reconnect without a tool response", async () => {
    vi.useFakeTimers();
    const response = catalogueStream("new-version", "old-version", {});
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const text = response.text();
    await vi.advanceTimersByTimeAsync(25_000);
    const stream = await text;
    expect(stream).toContain("retry: 1000");
    expect(stream).toContain('"method":"notifications/tools/list_changed"');
    expect(stream).not.toContain('"result":');
  });
  it("does not repeatedly notify a resumed unchanged catalogue", async () => {
    vi.useFakeTimers();
    const response = catalogueStream("same", "same", {});
    const text = response.text();
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await text).not.toContain("list_changed");
  });
  it("cleans up when a client disconnects", async () => {
    vi.useFakeTimers();
    const response = catalogueStream("a", null, {});
    const reader = response.body!.getReader();
    await reader.read(); await reader.cancel();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("MCP Apps capabilities across stateless requests", () => {
  const env = { TOKEN_ENCRYPTION_KEY: "a".repeat(64) };
  it("remembers initialize-only clients and lets explicit request capabilities override", async () => {
    const support = clientSupport({ capabilities: { extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME_TYPE] } } } });
    expect(support.ui).toBe(true);
    const session = await createClientSession(support, account, env);
    const recovered = await readClientSession(session!, account, env);
    expect(clientSupport({}, recovered!).ui).toBe(true);
    expect(clientSupport({ _meta: { "io.modelcontextprotocol/clientCapabilities": {} } }, recovered!).ui).toBe(false);
  });
  it("rejects forged/cross-account sessions and incompatible MIME declarations", async () => {
    const session = await createClientSession({ ui: true }, account, env);
    expect(await readClientSession(session!.replace(".ui.", ".text."), account, env)).toBeNull();
    expect(await readClientSession(session!, { ...account, orgId: "another" }, env)).toBeNull();
    expect(clientSupport({ capabilities: { extensions: { [UI_EXTENSION]: { mimeTypes: ["text/html"] } } } }).ui).toBe(false);
  });
  it("answers legacy cached resource URIs with the exact requested identifier", () => {
    expect(creativeAppContents("ui://getmcpads/creatives/old").contents[0].uri).toBe("ui://getmcpads/creatives/old");
  });
});
