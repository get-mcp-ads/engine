import { describe, expect, it } from "vitest";
import { ALERT_TOOLS } from "../src/alert-tools";
import { COPILOT_DRAFT_TOOLS, REPORT_READS, gatewayCatalogue, listTools } from "../src/gateway";
import { directoryViolation, toolNames } from "../src/directory-policy";

const account = { orgId: "o", plan: "enterprise" } as never;
type Listed = Awaited<ReturnType<typeof listTools>>;
const annotations = (tools: Listed, name: string) =>
  (tools.find((t) => t.name === name) as { annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } } | undefined)?.annotations;

describe("Microsoft 365 Copilot profile (/mcp?host=copilot)", () => {
  it("names only tools that exist", () => {
    const known = new Set([...gatewayCatalogue(), ...ALERT_TOOLS].map((t) => t.name));
    for (const name of COPILOT_DRAFT_TOOLS) expect(known.has(name), name).toBe(true);
  });

  it("lists drafts, proposals and report reads as reads, and leaves them unchanged on /mcp", async () => {
    const shared = await listTools(null, account);
    const copilot = await listTools(null, account, undefined, {}, { copilot: true });
    let checked = 0;
    for (const name of [...COPILOT_DRAFT_TOOLS, ...REPORT_READS]) {
      if (!copilot.some((t) => t.name === name)) continue;
      checked++;
      expect(annotations(copilot, name), name).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    }
    expect(checked).toBeGreaterThan(5);
    expect(annotations(shared, "prepare_campaign_launch")?.readOnlyHint).not.toBe(true);
  });

  it("keeps every publishing, starting and platform write a write", async () => {
    const copilot = await listTools(null, account, undefined, {}, { copilot: true });
    for (const name of ["publish_campaign_launch", "launch_media_plan", "start_sheet_export", "apply_ad_rotation", "change_campaigns", "run_write_tool", "remember"]) {
      if (!copilot.some((t) => t.name === name)) continue;
      expect(annotations(copilot, name)?.readOnlyHint, name).not.toBe(true);
    }
  });

  it("keeps every card and every annotation outside the two lists", async () => {
    const shared = await listTools(null, account);
    const copilot = await listTools(null, account, undefined, {}, { copilot: true });
    const others = (tools: Listed) => tools.filter((t) => !COPILOT_DRAFT_TOOLS.has(t.name) && !REPORT_READS.has(t.name))
      .map((t) => ({ name: t.name, meta: (t as { _meta?: unknown })._meta, annotations: (t as { annotations?: unknown }).annotations }));
    const kept = new Set(copilot.map((t) => t.name));
    expect(others(copilot)).toEqual(others(shared).filter((t) => kept.has(t.name)));
  });

  it("describes every tool without addressing the assistant, so Copilot's screening keeps it", async () => {
    const copilot = await listTools(null, account, undefined, {}, { copilot: true });
    const names = toolNames([...gatewayCatalogue(), ...ALERT_TOOLS].map((t) => t.name));
    const faults = copilot
      .map((t) => [t.name, directoryViolation(String((t as { description?: unknown }).description ?? ""), t.name, names)] as const)
      .filter(([, fault]) => fault);
    expect(faults).toEqual([]);
    const sheet = copilot.find((t) => t.name === "prepare_sheet_export") as { description?: string } | undefined;
    expect(sheet?.description).not.toMatch(/call this tool|do not replace/i);
  });
});

describe("card tools on the Copilot profile", () => {
  it("knows which listed tools draw their own card", async () => {
    const { listedCardTool } = await import("../src/gateway");
    for (const name of ["prepare_sheet_export", "prepare_campaign_launch", "open_ads_cockpit", "get_creative_performance", "create_business_review"]) {
      expect(listedCardTool(name), name).toBe(true);
    }
    for (const name of ["list_accounts", "meta_get_insights", "start_sheet_export", "publish_campaign_launch", "check_campaign_names"]) {
      expect(listedCardTool(name), name).toBe(false);
    }
  });
});

describe("compact Copilot list", () => {
  it("lists discovery, the routers, client memory and every tool that opens a card, and nothing else", async () => {
    const { COPILOT_CORE_TOOLS } = await import("../src/gateway");
    const shared = await listTools(null, account);
    const copilot = await listTools(null, account, undefined, {}, { copilot: true });
    const opensCard = (t: Listed[number]) => typeof (t as { _meta?: { ui?: { resourceUri?: unknown } } })._meta?.ui?.resourceUri === "string";
    expect(copilot.map((t) => t.name).sort()).toEqual(shared.filter((t) => COPILOT_CORE_TOOLS.has(t.name) || opensCard(t)).map((t) => t.name).sort());
    for (const name of ["search_tools", "describe_tool", "run_tool", "run_write_tool", "list_accounts", "prepare_sheet_export", "prepare_campaign_launch", "open_media_plan", "open_ads_cockpit", "publish_campaign_launch", "continue_campaign_launch", "launch_media_plan", "continue_landing_page_review", "list_business_clients", "save_business_client"]) {
      expect(copilot.some((t) => t.name === name), name).toBe(true);
    }
    expect(copilot.length).toBeLessThan(60);
  });
});

describe("Sheets export on the Copilot profile", () => {
  it("lists the export config as an open object and keeps the strict schema elsewhere", async () => {
    const copilot = await listTools(null, account, undefined, {}, { copilot: true });
    const shared = await listTools(null, account);
    const config = (tools: Listed) => ((tools.find((t) => t.name === "prepare_sheet_export") as { inputSchema?: { properties?: Record<string, { additionalProperties?: unknown; properties?: unknown }> } })?.inputSchema?.properties?.config);
    expect(config(copilot)).toMatchObject({ type: "object", additionalProperties: true });
    expect(config(copilot)?.properties).toBeUndefined();
    expect(config(shared)?.properties).toBeDefined();
  });
});

describe("routed calls on the Copilot profile", () => {
  it("names the arguments a tool does not declare, so a guessed date range is never silently ignored", async () => {
    const { undeclaredArguments } = await import("../src/gateway");
    const wrong = undeclaredArguments("meta_get_insights", { accountId: "act_1", since: "2026-11-17", until: "2026-11-23" });
    expect(wrong?.unknown).toEqual(["accountId", "since", "until"]);
    expect(wrong?.accepted).toEqual(expect.arrayContaining(["adAccountId", "timeRange", "datePreset"]));
    expect(undeclaredArguments("meta_get_insights", { adAccountId: "act_1", level: "campaign", metrics: ["spend"], timeRange: { since: "2026-11-17", until: "2026-11-23" }, workspace_id: "w", reason: "r" })).toBeNull();
  });
});

describe("tool search on the Copilot profile", () => {
  it("returns the best matches only, with short descriptions, and leaves /mcp whole", async () => {
    const { callTool } = await import("../src/gateway");
    const search = async (copilot: boolean) => JSON.parse(((await callTool("search_tools", { query: "duplicate campaign" }, account, null, {} as never, undefined, undefined, copilot ? { copilot: true } : undefined)) as { content: { text: string }[] }).content[0].text);
    const compact = await search(true);
    const whole = await search(false);
    expect(compact.tools.length).toBeLessThanOrEqual(20);
    expect(compact.total).toBe(whole.tools.length);
    expect(compact.tools.slice(0, 2).map((t: { name: string }) => t.name)).toEqual(["duplicate_campaign_launch", "prepare_campaign_duplicate"]);
    expect(compact.more).toMatch(/describe_tool/);
    for (const t of compact.tools) expect(t.description.length).toBeLessThanOrEqual(401);
    expect(JSON.stringify(compact).length).toBeLessThan(40_000);
    expect(whole.tools.length).toBeGreaterThan(20);
  });
});
