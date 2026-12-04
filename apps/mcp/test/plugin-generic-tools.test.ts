import { describe, expect, it, vi } from "vitest";
import { callTool, listTools } from "../src/gateway";
import { PLUGIN_HIDDEN_TOOLS } from "../src/plugin-policy";
import { PLATFORM_SPECS } from "../src/registry";
import SKILLS from "../src/generated/skills.json";
import worker from "../src/index";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

const account: BoundAccount = { orgId: "org", clerkUserId: "user", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true };
const sql = vi.fn(async () => Object.keys(PLATFORM_SPECS).map((platform) => ({ platform, account_ids: ["123"], metadata: null }))) as unknown as Sql;
const env = { ADS_BING_MCP_ENABLED: "true", ADS_REDDIT_MCP_ENABLED: "true", ADS_AMAZON_MCP_ENABLED: "true" } as never;
const payload = (result: { content: { type: string; text?: string }[] }) => JSON.parse(result.content.find((c) => c.type === "text")!.text!);
const plugin = { catalog: "complete" as const };
const generic = [...PLUGIN_HIDDEN_TOOLS];

describe("generic endpoint tools and the ChatGPT plugin", () => {
  it("are absent from the plugin's list, Codex's too, and present on /mcp's capabilities", async () => {
    for (const context of [plugin, { ...plugin, hostBudget: true }]) {
      const names = (await listTools(sql, account, undefined, env, context)).map((t) => t.name);
      for (const name of generic) expect(names, name).not.toContain(name);
      expect(names).toContain("tiktok_get_ads");
      expect(names).toContain("linkedin_get_campaigns");
    }
    const shared = payload(await callTool("get_capabilities", { platform: "tiktok_ads" }, account, sql, env) as never);
    expect(shared.tools.map((t: { name: string }) => t.name)).toContain("tiktok_get_read_endpoint");
  });

  it("are neither described by get_capabilities nor offered through a skill on the plugin", async () => {
    for (const platform of ["tiktok_ads", "linkedin_ads"]) {
      const capabilities = payload(await callTool("get_capabilities", { platform }, account, sql, env, undefined, { ui: false }, plugin) as never);
      const names = capabilities.tools.map((t: { name: string }) => t.name);
      for (const name of generic) expect(names).not.toContain(name);
      expect(names.length).toBeGreaterThan(5);
    }
    const probe = (SKILLS as { slug: string; procedure: { tools: string[] }[] }[]).find((s) => s.procedure.some((p) => p.tools.includes("tiktok_get_read_endpoint")))!;
    expect(probe).toBeDefined();
    const found = payload(await callTool("search_skills", { query: "" }, account, sql, env, undefined, { ui: false }, plugin) as never);
    expect(found.skills.map((s: { slug: string }) => s.slug)).not.toContain(probe.slug);
    expect((await callTool("get_skill", { slug: probe.slug }, account, sql, env, undefined, { ui: false }, plugin)).isError).toBe(true);
    expect((await callTool("get_skill", { slug: probe.slug }, account, sql, env)).isError).toBeFalsy();
  });

  it("stay reachable inside the gateway's own features", async () => {
    const inner = await callTool("tiktok_get_read_endpoint", { advertiserId: "123", endpoint: "smart_plus/ad/get", parameters: { advertiser_id: "123" } }, account, sql, env, undefined, { ui: false }, plugin);
    expect(JSON.stringify(inner)).not.toContain("Unknown tool");
  });

  it("are refused by name on /chatgpt/mcp, not on /mcp", async () => {
    const devEnv = { MCP_DEV_TOKEN: "generic-fixture", ENVIRONMENT: "test" };
    const call = (path: string, name: string) => worker.fetch(new Request(`https://mcp.test${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${devEnv.MCP_DEV_TOKEN}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { endpoint: "store/list", parameters: {} } } }),
    }), devEnv as never);
    for (const name of generic) {
      const refused = await (await call("/chatgpt/mcp", name)).json() as { result: { isError: boolean; content: { text: string }[] } };
      expect(refused.result.isError).toBe(true);
      expect(refused.result.content[0].text).toContain(`Unknown tool: ${name}`);
      const shared = await (await call("/mcp", name)).text();
      expect(shared).not.toContain(`Unknown tool: ${name}`);
    }
  });
});
