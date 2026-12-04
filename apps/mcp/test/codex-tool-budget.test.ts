import { describe, expect, it, vi } from "vitest";
import { HOST_INSTRUCTIONS, HOST_TOOL_BUDGET, hostToolBytes, listTools, withinHostBudget } from "../src/gateway";
import { ALERT_TOOLS } from "../src/alert-tools";
import { allTools, PLATFORM_SPECS } from "../src/registry";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";

const CODEX_TOTAL = 64_000;
const CODEX_PER_TOOL = 8_000;
const CLOUD_SELECTION_IMPORT = ["get_launcher_media_selection", "import_launcher_media", "get_launcher_media_import"];
const CLOUD_DISCOVERY = ["list_launcher_media_sources", "list_launcher_source_files", "preview_launcher_source_file"];

const account: BoundAccount = { orgId: "org", clerkUserId: "user", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: true };
const everySource = vi.fn(async () => Object.keys(PLATFORM_SPECS).map((platform) => ({ platform, account_ids: ["123"], metadata: null }))) as unknown as Sql;
const env = {
  ADS_BING_MCP_ENABLED: "true", ADS_REDDIT_MCP_ENABLED: "true", ADS_AMAZON_MCP_ENABLED: "true",
  ADS_OPENAI_ENABLED: "true", ADS_OPENAI_WRITES_ENABLED: "true", ADS_OPENAI_ACTIVATION_ENABLED: "true",
} as never;
const appOnly = (t: { _meta?: unknown }) => JSON.stringify((t._meta as { ui?: { visibility?: unknown } } | undefined)?.ui?.visibility) === '["app"]';

function codexKeeps(tools: { name: string; description?: string; inputSchema?: unknown }[]) {
  let used = 0;
  return [...tools].sort((a, b) => a.name.localeCompare(b.name)).filter((t) => {
    const bytes = hostToolBytes(t);
    if (bytes > CODEX_PER_TOOL || used + bytes > CODEX_TOTAL) return false;
    used += bytes;
    return true;
  }).map((t) => t.name);
}

describe("the plugin catalogue in Codex", () => {
  it("lost every tool but Microsoft Ads with the complete catalogue", async () => {
    const complete = (await listTools(everySource, account, undefined, env, { catalog: "complete" })).filter((t) => !appOnly(t));
    const kept = codexKeeps(complete);
    expect(kept).not.toContain("get_creative_performance");
    expect(kept).not.toContain("list_accounts");
  });

  it("fits whole within Codex's budget, with what people ask for first", async () => {
    const tools = await listTools(everySource, account, undefined, env, { catalog: "complete", hostBudget: true });
    const shown = tools.filter((t) => !appOnly(t));
    const total = shown.reduce((sum, t) => sum + hostToolBytes(t), 0);
    expect(HOST_TOOL_BUDGET).toBeLessThanOrEqual(60_000);
    expect(total).toBeLessThanOrEqual(HOST_TOOL_BUDGET);
    expect(codexKeeps(shown)).toHaveLength(shown.length);
    for (const name of ["list_accounts", "get_creative_performance", "open_ads_cockpit", "change_campaigns", "get_sources", "select_ad_accounts", "connect_source",
      "meta_get_insights", "google_ads_get_insights", "tiktok_get_insights", "ga4_run_report", "gsc_query_search_analytics", "get_connection_status", "update_plugin_settings"]) {
      expect(shown.map((t) => t.name), name).toContain(name);
    }
    expect(shown.length).toBeGreaterThanOrEqual(28);
    expect(shown.map((t) => t.name)).not.toContain("get_capabilities");
  });

  it("offers creating a launch to the model only when its core tools all fit", async () => {
    const tools = await listTools(everySource, account, undefined, env, { catalog: "complete", hostBudget: true });
    const names = tools.filter((t) => !appOnly(t)).map((t) => t.name);
    const creating = ["get_launcher_options", "prepare_campaign_launch", "publish_campaign_launch"];
    expect(creating.every((n) => names.includes(n)) || creating.every((n) => !names.includes(n))).toBe(true);
  });

  it.each(["pro", "team", "enterprise"] as const)("keeps saved cloud selections, launch approval and recovery callable in Codex for %s, with one or every source", async plan => {
    for (const platforms of [["meta_ads"], Object.keys(PLATFORM_SPECS)]) {
      const sql = vi.fn(async () => platforms.map(platform => ({ platform, account_ids: ["123"], metadata: null }))) as unknown as Sql;
      const complete = await listTools(sql, { ...account, plan }, undefined, env, { catalog: "complete" });
      const tools = withinHostBudget([...complete, ...(plan === "pro" ? [] : ALERT_TOOLS.map(t => ({ ...t, inputSchema: { ...(t.inputSchema as Record<string, unknown>),
        properties: { ...((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}), workspace_id: { type: "string", description: "Authorized workspace ID from list_accounts." } } } }))) ] as typeof complete);
      const shown = tools.filter(t => !appOnly(t));
      const names = shown.map(t => t.name);
      for (const name of [...CLOUD_SELECTION_IMPORT, "get_launcher_options", "prepare_campaign_launch", "publish_campaign_launch", "continue_campaign_launch", "retry_campaign_launch_step"])
        expect(names, `${plan}/${platforms.length} sources: ${name}`).toContain(name);
      for (const name of ["prepare_campaign_launch", "publish_campaign_launch", "continue_campaign_launch", "retry_campaign_launch_step"])
        expect(shown.find(tool => tool.name === name)?.description, name).toBe(complete.find(tool => tool.name === name)?.description);
      if (plan !== "pro") expect(names).toContain("remember");
      expect(shown.reduce((sum, t) => sum + hostToolBytes(t), 0)).toBeLessThanOrEqual(HOST_TOOL_BUDGET);
      expect(shown.every(tool => hostToolBytes(tool) <= CODEX_PER_TOOL)).toBe(true);
      expect(codexKeeps(shown)).toHaveLength(shown.length);
    }
  });

  it("never offers only part of a saved cloud selection import when the host budget is smaller", async () => {
    const complete = await listTools(everySource, account, undefined, env, { catalog: "complete" });
    const cloud = complete.filter(tool => CLOUD_SELECTION_IMPORT.includes(tool.name));
    expect(cloud).toHaveLength(CLOUD_SELECTION_IMPORT.length);
    for (const budget of [500, 1_500, 3_000, 6_000]) {
      const tools = withinHostBudget(cloud, budget);
      const shown = tools.filter(tool => !appOnly(tool));
      expect([0, CLOUD_SELECTION_IMPORT.length], `${budget} bytes`).toContain(shown.length);
      expect(shown.reduce((sum, tool) => sum + hostToolBytes(tool), 0)).toBeLessThanOrEqual(budget);
      expect(tools.map(tool => tool.name).sort()).toEqual([...CLOUD_SELECTION_IMPORT].sort());
    }
  });

  it.each([["default", undefined], ["complete", "complete"]] as const)("keeps cloud discovery and import model-visible without host budgeting in the %s catalogue", async (_label, catalog) => {
    const tools = await listTools(everySource, account, undefined, env, catalog ? { catalog } : undefined);
    const shown = tools.filter(tool => !appOnly(tool)).map(tool => tool.name);
    for (const name of [...CLOUD_DISCOVERY, ...CLOUD_SELECTION_IMPORT])
      expect(shown, name).toContain(name);
  });

  it("keeps a saved launch recoverable when a smaller budget cannot fit the creation workflow", async () => {
    const complete = await listTools(everySource, account, undefined, env, { catalog: "complete" });
    const names = ["open_campaign_launch", "continue_campaign_launch", "retry_campaign_launch_step", "get_launcher_options", "prepare_campaign_launch", "publish_campaign_launch"];
    const tools = withinHostBudget(complete.filter(tool => names.includes(tool.name)), 4_000);
    const shown = tools.filter(tool => !appOnly(tool)).map(tool => tool.name);
    expect(shown).toEqual(expect.arrayContaining(["open_campaign_launch", "continue_campaign_launch", "retry_campaign_launch_step"]));
    expect(shown).not.toContain("prepare_campaign_launch");
    expect(shown).not.toContain("publish_campaign_launch");
  });

  it("keeps every tool listed, for the Apps' own buttons, and the cockpit's open tools for the model", async () => {
    const complete = await listTools(everySource, account, undefined, env, { catalog: "complete" });
    const tools = await listTools(everySource, account, undefined, env, { catalog: "complete", hostBudget: true });
    expect(tools.map((t) => t.name).sort()).toEqual(complete.map((t) => t.name).sort());
    const shown = tools.filter((t) => !appOnly(t)).map((t) => t.name);
    for (const name of ["open_creative_review", "open_business_review", "open_landing_page_review", "open_campaign_launch", "open_sheet_export"]) expect(shown, name).toContain(name);
    expect(tools.find((t) => t.name === "save_creative_view")).toMatchObject({ _meta: { ui: { visibility: ["app"] } } });
    expect(tools.find((t) => t.name === "disconnect_source")).toMatchObject({ _meta: { ui: { visibility: ["app"] } } });
  });

  it("shows a Sheets export whole or not at all, and whole for a Meta organisation", async () => {
    const sheets = ["get_sheet_export_options", "prepare_sheet_export"];
    for (const platforms of [Object.keys(PLATFORM_SPECS), ["meta_ads", "google_ads", "tiktok_ads", "ga4"], ["meta_ads"]]) {
      const sql = vi.fn(async () => platforms.map((platform) => ({ platform, account_ids: ["123"], metadata: null }))) as unknown as Sql;
      const shown = (await listTools(sql, account, undefined, env, { catalog: "complete", hostBudget: true })).filter((t) => !appOnly(t)).map((t) => t.name);
      const count = sheets.filter((n) => shown.includes(n)).length;
      expect([0, sheets.length], platforms.join(",")).toContain(count);
      if (platforms.length === 1) expect(count).toBe(sheets.length);
    }
  });

  it("keeps the cockpit's app-only tools and drops output schemas", async () => {
    const tools = await listTools(everySource, account, undefined, env, { catalog: "complete", hostBudget: true });
    expect(tools.filter(appOnly).map((t) => t.name)).toEqual(expect.arrayContaining(["get_account_snapshot", "meta_get_video_sources"]));
    expect(tools.every((t) => !("outputSchema" in t))).toBe(true);
  });

  async function worstCase() {
    const complete = await listTools(everySource, account, undefined, env, { catalog: "complete" });
    const alerts = ALERT_TOOLS.map((t) => ({ ...t, inputSchema: { ...(t.inputSchema as Record<string, unknown>),
      properties: { ...((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}), workspace_id: { type: "string", description: "Authorized workspace ID from list_accounts." } } } }));
    const tools = withinHostBudget([...complete, ...alerts] as typeof complete);
    const shown = tools.filter((t) => !appOnly(t));
    return { known: new Set(tools.map((t) => t.name)), shown: new Set(shown.map((t) => t.name)), bytes: shown.reduce((sum, t) => sum + hostToolBytes(t), 0) };
  }
  it("keeps the instructions Codex repeats in every tool short", () => {
    expect(new TextEncoder().encode(HOST_INSTRUCTIONS).length).toBeLessThan(500);
    expect(HOST_INSTRUCTIONS).toContain("list_accounts");
  });
});

it("never sends the tuple form of items, which Codex cannot read", () => {
  const tuples: string[] = [];
  const walk = (schema: unknown, name: string): void => {
    if (!schema || typeof schema !== "object") return;
    if (Array.isArray((schema as { items?: unknown }).items)) tuples.push(name);
    for (const value of Object.values(schema)) walk(value, name);
  };
  for (const tool of allTools()) walk(tool.inputSchema, tool.name);
  expect(tuples).toEqual([]);
});
