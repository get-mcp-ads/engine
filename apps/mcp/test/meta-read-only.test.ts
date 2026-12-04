import { describe, expect, it, vi } from "vitest";
import { callTool, listTools, preflight } from "../src/gateway";
import { allTools } from "../src/registry";
import type { BoundAccount, Env } from "../src/types";
import type { Sql } from "../src/db";
import { toolsVersion } from "../src/tools-version";

const account: BoundAccount = { orgId: "review", clerkUserId: "owner", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: false };
const env: Env = { ADS_META_READ_ONLY: "true" };

describe("Meta deployment read-only access", () => {
  it("refreshes the advertised catalogue when Meta write availability changes", () => {
    expect(toolsVersion("enterprise",["meta_ads"],undefined,env)).not.toBe(toolsVersion("enterprise",["meta_ads"]));
    expect(toolsVersion("enterprise",["meta_ads","ga4"],"ga4",env)).toBe(toolsVersion("enterprise",["meta_ads","ga4"],"ga4"));
  });
  it("blocks every Meta write, including calls through run_tool, before any provider call", () => {
    const writes = allTools().filter(t => t.platform === "meta_ads" && t.write);
    expect(writes.length).toBeGreaterThan(0);
    for (const tool of writes) {
      expect(JSON.stringify(preflight(tool.name, account, {}, env))).toContain("META_READ_ONLY");
      expect(JSON.stringify(preflight("run_tool", account, { name: tool.name }, env))).toContain("META_READ_ONLY");
      expect(preflight(tool.name, account, {}, {})).toBeNull();
    }
    expect(preflight("meta_get_account_details", account, {}, env)).toBeNull();
    expect(preflight("google_ads_run_gaql", account, {}, env)).toBeNull();
  });

  it("hides writes from tools/list and marks them unavailable in discovery", async () => {
    const sql = vi.fn(async () => [{ platform: "meta_ads", account_ids: ["123"] }]) as unknown as Sql;
    const writes = new Set(allTools().filter(t => t.platform === "meta_ads" && t.write).map(t => t.name));
    const listed = await listTools(sql, account, "meta_ads", env);
    expect(listed.some(t => writes.has(t.name))).toBe(false);
    expect(listed.some(t => t.name === "meta_get_insights")).toBe(true);
    for (const [name, args] of [["search_tools", {query: "meta_create_campaign"}], ["describe_tool", {name:"meta_create_campaign"}]] as const) {
      const result = await callTool(name, args, account, null, env);
      const payload = JSON.parse((result.content[0] as { text:string }).text);
      const target = name === "search_tools" ? payload.tools.find((t: {name:string}) => t.name === "meta_create_campaign") : payload;
      expect(target.available).toBe(false);
      if(name === "search_tools") expect(target.listed).toBe(false);
    }
    const denied = await callTool("run_tool", {name:"meta_create_campaign",arguments:{confirm:true}},account,null,env);
    expect(denied.isError).toBe(true);
    expect(JSON.stringify(denied)).toContain("META_READ_ONLY");
  });
});
