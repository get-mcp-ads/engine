import { afterEach, it, expect, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import worker from "../src/index";
import * as db from "../src/db";
import * as oauth from "../src/oauth";
import * as credentials from "../src/credentials";
import * as rate from "../src/rate-limit";
import { UI_EXTENSION, UI_MIME_TYPE } from "../src/client";
import type { Sql } from "../src/db";
const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it.each([false, true])(
  "discovers and previews extended Pinterest writes over real MCP transport (UI=%s)",
  async (ui) => {
    const sql = vi.fn(async (s: TemplateStringsArray) =>
      s.join("").includes("FROM ad_connections")
        ? [{ platform: "pinterest_ads", account_ids: ["123"] }]
        : [],
    ) as unknown as Sql;
    vi.spyOn(db, "sqlFor").mockReturnValue(sql);
    vi.spyOn(oauth, "authenticateBearer").mockResolvedValue({
      orgId: "pinterest-fixture",
      clerkUserId: "user",
      plan: "enterprise",
      orgCreatedAt: "2026-01-01",
      dev: true,
    });
    vi.spyOn(oauth, "touchToken").mockResolvedValue();
    vi.spyOn(credentials, "configFor").mockResolvedValue({
      accessToken: "fixture",
    });
    vi.spyOn(rate, "reserveRate").mockResolvedValue({ ok: true });
    const graph = vi.fn(() => {
      throw new Error("A preview must not call Graph");
    });
    vi.stubGlobal("fetch", graph);
    const client = new Client(
      { name: "Pinterest host fixture", version: "1" },
      {
        capabilities: ui
          ? { extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME_TYPE] } } }
          : {},
      },
    );
    clients.push(client);
    await client.connect(
      new StreamableHTTPClientTransport(new URL("https://mcp.test/mcp"), {
        requestInit: { headers: { authorization: "Bearer fixture" } },
        fetch: (input, init) =>
          worker.fetch(new Request(input, init), {
            TOKEN_ENCRYPTION_KEY: "fixture-session",
          }),
      }),
    );
    expect(
      (await client.listTools()).tools.some(
        (t) => t.name === "pinterest_create_adgroup",
      ),
    ).toBe(false);
    const found = await client.callTool({
      name: "search_tools",
      arguments: { query: "pinterest_create_adgroup" },
    });
    expect(JSON.stringify(found.content)).toContain("pinterest_create_adgroup");
    expect(
      JSON.parse((found.content as any)[0].text).tools.find(
        (t: any) => t.name === "pinterest_create_adgroup",
      ).listed,
    ).toBe(false);
    const schema = await client.callTool({
      name: "describe_tool",
      arguments: { name: "pinterest_create_adgroup" },
    });
    expect(schema.isError).not.toBe(true);
    expect(JSON.stringify(schema.content)).toContain("configuration");
    const args = {
      adAccountId: "123",
      campaignId: "200",
      configuration: {
        name: "Sandbox fixture",
        billable_event: "CLICKTHROUGH",
        budget_in_micro_currency: 10000000,
        bid_in_micro_currency: 1000000,
      },
    };
    const preview = await client.callTool({
      name: "run_write_tool",
      arguments: { name: "pinterest_create_adgroup", arguments: args },
    });
    expect(preview.isError).not.toBe(true);
    expect(JSON.stringify(preview.content)).toContain("PAUSED");
    expect(graph).not.toHaveBeenCalled();
    const foreign = await client.callTool({
      name: "run_write_tool",
      arguments: {
        name: "pinterest_create_adgroup",
        arguments: { ...args, adAccountId: "999", confirm: true },
      },
    });
    expect(foreign.isError).toBe(true);
    expect(JSON.stringify(foreign)).toContain("ACCOUNT_NOT_ALLOWED");
    expect(graph).not.toHaveBeenCalled();
  },
);

it.each([true, false])(
  "persists a rotated Pinterest token before allowing a write (saved=%s)",
  async (saved) => {
    const { decryptToken } = await import("../src/crypto");
    const key = "ab".repeat(32);
    let rotatedValues: unknown[] = [];
    const sql = vi.fn(async (s: TemplateStringsArray, ...values: unknown[]) => {
      const query = s.join("");
      if (query.includes("FROM ad_connections"))
        return [
          {
            platform: "pinterest_ads",
            account_ids: ["123"],
            encrypted_refresh_token: "old-encrypted",
          },
        ];
      if (query.includes("UPDATE ad_connections")) {
        rotatedValues = values;
        return saved ? [{ platform: "pinterest_ads" }] : [];
      }
      return [];
    }) as unknown as Sql;
    vi.spyOn(db, "sqlFor").mockReturnValue(sql);
    vi.spyOn(oauth, "authenticateBearer").mockResolvedValue({
      orgId: "pinterest-fixture",
      clerkUserId: "user",
      plan: "enterprise",
      orgCreatedAt: "2026-01-01",
      dev: true,
    });
    vi.spyOn(oauth, "touchToken").mockResolvedValue();
    vi.spyOn(credentials, "configFor").mockResolvedValue({
      accessToken: "expired",
      refreshToken: "old-refresh",
      appId: "app",
      appSecret: "secret",
      environment: "sandbox",
    });
    vi.spyOn(rate, "reserveRate").mockResolvedValue({ ok: true });
    const network = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/oauth/token"))
        return Response.json({
          access_token: "fresh-access",
          refresh_token: "fresh-refresh",
          expires_in: 100,
        });
      if (new Headers(init?.headers).get("authorization") === "Bearer expired")
        return Response.json({}, { status: 401 });
      return Response.json(
        init?.method === "POST"
          ? { items: [{ data: { id: "500" } }] }
          : { id: "123" },
      );
    });
    vi.stubGlobal("fetch", network);
    const client = new Client(
      { name: "Pinterest rotation fixture", version: "1" },
      { capabilities: {} },
    );
    clients.push(client);
    await client.connect(
      new StreamableHTTPClientTransport(new URL("https://mcp.test/mcp"), {
        requestInit: { headers: { authorization: "Bearer fixture" } },
        fetch: (input, init) =>
          worker.fetch(new Request(input, init), { TOKEN_ENCRYPTION_KEY: key }),
      }),
    );
    const response = await client.callTool({
      name: "pinterest_create_campaign",
      arguments: {
        adAccountId: "123",
        name: "QA",
        objective: "CONSIDERATION",
        dailyBudget: 10,
        confirm: true,
      },
    });
    expect(await decryptToken(String(rotatedValues[0]), key)).toBe(
      "fresh-access",
    );
    expect(await decryptToken(String(rotatedValues[1]), key)).toBe(
      "fresh-refresh",
    );
    expect(
      network.mock.calls.filter(
        ([url, init]) => url.endsWith("/campaigns") && init?.method === "POST",
      ),
    ).toHaveLength(saved ? 1 : 0);
    expect(response.isError === true).toBe(!saved);
  },
);
