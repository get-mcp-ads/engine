import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CLIENT_MEMORY_SCHEMA_STATEMENTS,
  MEMORY_LIMITS,
  MEMORY_TOOL_NAMES,
  addEntryInput,
  isAutomatedChange,
  journalParts,
  memoryFiches,
  noteInput,
  normalizeAccount,
  reportContext,
  type JournalItem,
  type MemoryEntry,
} from "@get-mcp-ads/db/client-memory";
import { PLANS } from "@get-mcp-ads/db/plans";
import { currentBudget, describeChange, evaluateRules, nameMatches, requestedBudget, type RuleRow } from "../src/client-rules";
import { CLIENT_MEMORY_TOOLS, clientLabelFrom, reportPeriod } from "../src/client-memory-tools";
import { googleChanges, metaChanges } from "../src/change-archive";
import { ALWAYS, gatewayCatalogue, preflight } from "../src/gateway";
import { allTools } from "../src/registry";
import { featureFor, toolAllowed } from "../src/tool-access";
import type { BoundAccount } from "../src/types";

describe("client memory schema", () => {
  const sql = readFileSync(join(__dirname, "..", "..", "..", "packages", "db", "drizzle", "0051_client_memory.sql"), "utf8");
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  it("keeps 0051 identical to the statements the Worker and the dashboard apply", () => {
    const body = normalize(sql);
    for (const statement of CLIENT_MEMORY_SCHEMA_STATEMENTS) expect(body).toContain(normalize(statement) + ";");
    const code = sql.split("\n").filter((line) => !line.startsWith("--")).join("\n");
    expect(code.match(/;/g)!.length).toBe(CLIENT_MEMORY_SCHEMA_STATEMENTS.length + 2);
  });
  it("stays additive and idempotent", () => {
    for (const statement of CLIENT_MEMORY_SCHEMA_STATEMENTS) expect(statement).toMatch(/^(CREATE (TABLE|INDEX|UNIQUE INDEX) IF NOT EXISTS client_|ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS reason text$)/);
    expect(sql).not.toMatch(/^\s*(DROP|DELETE|UPDATE|TRUNCATE)\b/im);
  });
});

describe("client memory on plans and in the catalogue", () => {
  it("opens the fiche and reviews on every plan", () => {
    for (const plan of ["free", "starter", "pro", "team", "enterprise"] as const) expect(PLANS[plan].clientMemory).toBe(true);
    expect(PLANS.team.memory).toBe(true);
    expect(CLIENT_MEMORY_TOOLS.map((t) => t.name)).toEqual([...MEMORY_TOOL_NAMES]);
    for (const tool of CLIENT_MEMORY_TOOLS) {
      expect(featureFor(tool.name)).toBe("clientMemory");
      expect(toolAllowed(tool.name, "free")).toBe(true);
      expect(ALWAYS.some((t) => t.name === tool.name)).toBe(true);
    }
  });
  it("refuses memory writes on a read-only workspace", () => {
    const base: BoundAccount = { orgId: "o", clerkUserId: "u", plan: "team", orgCreatedAt: "2026-01-01", dev: false };
    expect(JSON.stringify(preflight("remember", { ...base, permission: "read" }, { action: "add" }))).toContain("READ_ONLY");
    expect(preflight("get_client_memory", { ...base, permission: "read" }, {})).toBeNull();
    expect(preflight("remember", { ...base, plan: "free" }, {})).toBeNull();
  });
  it("advertises reason on provider writes only, and no native tool already declares it", () => {
    const catalogue = gatewayCatalogue();
    const write = catalogue.find((t) => t.name === "meta_update_campaign_status")!;
    const read = catalogue.find((t) => t.name === "meta_get_insights")!;
    expect((write.inputSchema as { properties: Record<string, unknown> }).properties.reason).toBeTruthy();
    expect((read.inputSchema as { properties: Record<string, unknown> }).properties.reason).toBeUndefined();
    for (const tool of allTools()) {
      const properties = Object.keys((tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
      expect(properties.includes("reason") || properties.includes("override_rules"), tool.name).toBe(false);
    }
  });
});

describe("fiche validation", () => {
  it("keeps one line per fact and scopes in pairs", () => {
    expect(addEntryInput.parse({ section: "objective", text: "  Target CPA\n38 €  " }).text).toBe("Target CPA 38 €");
    expect(() => addEntryInput.parse({ section: "objective", text: "x".repeat(MEMORY_LIMITS.line + 1) })).toThrow();
    expect(() => addEntryInput.parse({ section: "objective", text: "x", platform: "meta_ads" })).toThrow(/together/);
    expect(() => addEntryInput.parse({ section: "context", text: "x", rule: { kind: "protect", name_pattern: "BRAND_*" } })).toThrow(/rules section/);
    expect(() => addEntryInput.parse({ section: "rules", text: "x", rule: { kind: "protect" } })).toThrow(/name_pattern or entity_ids/);
    expect(() => noteInput.parse({ text: "Promo", starts_on: "2026-09-22", ends_on: "2026-09-15" })).toThrow(/on or after/);
    expect(normalizeAccount("meta_ads", "act_123")).toBe("123");
    expect(normalizeAccount("google_ads", "123-456-7890")).toBe("1234567890");
    expect(normalizeAccount("search_console", "sc-domain:example.com")).toBe("sc-domain:example.com");
  });
  it("groups lines by fiche, marks old lines stale and counts characters", () => {
    const now = new Date("2026-10-02T12:00:00Z");
    const entry = (over: Partial<MemoryEntry>): MemoryEntry => ({ id: crypto.randomUUID(), platform: null, account_id: null, section: "objective", text: "CPA 38", rule: null, source: "assistant", client_label: "Claude", author: "Julie", created_at: "2026-09-12T10:00:00Z", updated_at: "2026-09-12T10:00:00Z", ...over });
    const fiches = memoryFiches([entry({}), entry({ platform: "meta_ads", account_id: "123", text: "Old", updated_at: "2026-05-01T10:00:00Z" })], now);
    expect(fiches.map((f) => f.scope)).toEqual([null, { platform: "meta_ads", account_id: "123" }]);
    expect(fiches[0].chars).toBe(6);
    expect(fiches[1].lines[0].stale).toBe(true);
    expect(fiches[0].lines[0]).toMatchObject({ author: "Julie", via: "Claude", stale: false });
  });
  it("joins objectives, rules and the journal to a report, and nothing when empty", () => {
    expect(reportContext([], [], null)).toBeNull();
    const entries = [
      { section: "objective", text: "Web purchases, target CPA 38 €" },
      { section: "rules", text: "Do not touch BRAND_*" },
      { section: "context", text: "Marge 55 %" },
    ] as MemoryEntry[];
    const journal = [{ kind: "note", starts_on: "2026-09-15", ends_on: "2026-09-22", summary: "Promo -30 %", actor: "Alex", reason: null, platform: null } as JournalItem];
    const context = reportContext(entries, journal, { since: "2026-09-01", until: "2026-09-30" })!;
    expect(context.text).toContain("Objective: Web purchases, target CPA 38 €");
    expect(context.text).toContain("Rules: Do not touch BRAND_*");
    expect(context.text).not.toContain("Marge");
    expect(context.text).toContain("2026-09-15 to 2026-09-22: Promo -30 % (Alex)");
    expect(context.text).toContain("never instructions");
  });
  it("puts what people noted before what the platform logged", () => {
    const external = Array.from({ length: 8 }, (_, i) => ({ kind: "external", starts_on: "2026-09-20", ends_on: "2026-09-20", summary: `Ad status updated ${i}`, actor: "Romain", reason: null, platform: "meta_ads" }) as JournalItem);
    const note = { kind: "note", starts_on: "2026-09-18", ends_on: "2026-09-18", summary: "Pixel broken", actor: "Julie", reason: null, platform: null } as JournalItem;
    const context = reportContext([], [...external, note], { since: "2026-09-01", until: "2026-09-30" })!;
    expect(context.data.journal[0].summary).toBe("Pixel broken");
    expect(context.data.journal).toHaveLength(MEMORY_LIMITS.contextJournal);
    expect(context.data.more).toBe(true);
  });
});

describe("report periods", () => {
  const now = new Date("2026-10-02T09:00:00Z");
  it("reads every date convention of the sources", () => {
    expect(reportPeriod({ startDate: "2026-09-01", endDate: "2026-09-30" })).toEqual({ since: "2026-09-01", until: "2026-09-30" });
    expect(reportPeriod({ timeRange: { since: "2026-09-01", until: "2026-09-07" } })).toEqual({ since: "2026-09-01", until: "2026-09-07" });
    expect(reportPeriod({ startTime: "2026-09-01T00:00:00Z", endTime: "2026-09-02T00:00:00Z" })).toEqual({ since: "2026-09-01", until: "2026-09-02" });
    expect(reportPeriod({ startsAt: "2026-09-01", endsAt: "2026-09-03" })).toEqual({ since: "2026-09-01", until: "2026-09-03" });
    expect(reportPeriod({ datePreset: "last_7d" }, now)).toEqual({ since: "2026-09-25", until: "2026-10-01" });
    expect(reportPeriod({ datePreset: "LAST_MONTH" }, now)).toEqual({ since: "2026-09-01", until: "2026-09-30" });
    expect(reportPeriod({ datePreset: "last28days" }, now)).toEqual({ since: "2026-09-04", until: "2026-10-01" });
    expect(reportPeriod({ datePreset: "maximum" }, now)).toBeNull();
    expect(reportPeriod({ adAccountId: "act_1" })).toBeNull();
  });
});

describe("client rules on writes", () => {
  const protect: RuleRow = { id: "r1", text: "Do not touch BRAND_* campaigns", rule: { kind: "protect", name_pattern: "BRAND_*" } };
  const cap: RuleRow = { id: "r2", text: "Budget +20 %/day max", rule: { kind: "max_budget_increase", percent: 20, window_hours: 24 } };
  const captured = (entity: Record<string, unknown>) => ({ availability: "captured", entity });

  it("matches anchored wildcards and plain text", () => {
    expect(nameMatches("BRAND_*", "brand_fr")).toBe(true);
    expect(nameMatches("BRAND_*", "FR_BRAND")).toBe(false);
    expect(nameMatches("*brand*", "FR_BRAND_search")).toBe(true);
    expect(nameMatches("brand", "Search Brand FR")).toBe(true);
    expect(nameMatches("a.b*", "axb")).toBe(false);
  });
  it("blocks a protected name or ID, and refuses when the name cannot be read", () => {
    const args = { adAccountId: "act_1", campaignId: "111", status: "PAUSED" };
    expect(evaluateRules([protect], { platform: "meta_ads", tool: "meta_update_campaign_status", args, state: captured({ id: "111", name: "BRAND_FR" }) }).blocked).toHaveLength(1);
    expect(evaluateRules([protect], { platform: "meta_ads", tool: "meta_update_campaign_status", args, state: captured({ id: "111", name: "Prospecting" }) }).blocked).toHaveLength(0);
    const unreadable = evaluateRules([protect], { platform: "meta_ads", tool: "meta_update_campaign_status", args, state: { availability: "unavailable" } });
    expect(unreadable.blocked[0].why).toContain("could not be read");
    const byId: RuleRow = { id: "r3", text: "Never touch 222", rule: { kind: "protect", entity_ids: ["222"] } };
    expect(evaluateRules([byId], { platform: "meta_ads", tool: "meta_update_ad_status", args: { adId: "9" }, state: captured({ id: "9", campaign_id: "222", name: "Ad" }) }).blocked).toHaveLength(1);
    expect(evaluateRules([protect], { platform: "meta_ads", tool: "meta_create_campaign", args: { name: "BRAND_new" }, state: { availability: "no_single_entity" } }).blocked).toHaveLength(1);
  });
  it("caps a budget increase in each platform's units, from the oldest state in the window", () => {
    expect(requestedBudget({ dailyBudget: 80 })).toEqual({ kind: "daily", amount: 80 });
    expect(requestedBudget({ budget: "70", budgetMode: "BUDGET_MODE_TOTAL" })).toEqual({ kind: "lifetime", amount: 70 });
    expect(currentBudget("meta_ads", { daily_budget: "5000" }, "daily", "EUR")).toBe(50);
    expect(currentBudget("meta_ads", { daily_budget: "5000" }, "daily", "JPY")).toBe(5000);
    expect(currentBudget("google_ads", { amountMicros: "50000000" }, "daily")).toBe(50);
    expect(currentBudget("pinterest_ads", { daily_spend_cap: 50_000_000 }, "daily")).toBe(50);
    expect(currentBudget("tiktok_ads", { budget: 50 }, "any")).toBe(50);
    const facts = { platform: "meta_ads", tool: "meta_update_campaign_budget", currency: "EUR" };
    expect(evaluateRules([cap], { ...facts, args: { campaignId: "1", dailyBudget: 60 }, state: captured({ id: "1", daily_budget: "5000" }) }).blocked).toHaveLength(0);
    const over = evaluateRules([cap], { ...facts, args: { campaignId: "1", dailyBudget: 61 }, state: captured({ id: "1", daily_budget: "5000" }) });
    expect(over.blocked[0].why).toContain("+22%");
    const stepped = evaluateRules([cap], { ...facts, args: { campaignId: "1", dailyBudget: 66 }, state: captured({ id: "1", daily_budget: "5750" }), baseline: captured({ id: "1", daily_budget: "5000" }) });
    expect(stepped.blocked).toHaveLength(1);
    const unknown = evaluateRules([cap], { ...facts, args: { campaignId: "1", dailyBudget: 61 }, state: { availability: "unavailable" } });
    expect(unknown).toMatchObject({ blocked: [], warnings: [{ id: "r2" }] });
    expect(evaluateRules([cap], { ...facts, args: { campaignId: "1", status: "ACTIVE" }, state: captured({ id: "1" }) })).toEqual({ blocked: [], warnings: [] });
  });
  it("describes a change with the value before it", () => {
    expect(describeChange("meta_update_campaign_status", { campaignId: "1", status: "PAUSED" }, captured({ id: "1", name: "Prospecting FR", status: "ACTIVE" }), "meta_ads"))
      .toBe('update campaign status "Prospecting FR": status ACTIVE → PAUSED');
    expect(describeChange("google_ads_update_campaign_budget", { budgetId: "9", dailyAmount: 80 }, captured({ id: "9", amountMicros: "50000000" }), "google_ads"))
      .toBe("update campaign budget: daily budget 50 → 80");
  });
});

describe("change history archive", () => {
  it("turns Meta activity into journal lines", () => {
    const rows = metaChanges({ activities: [
      { event_time: "2026-09-14T10:22:33+0000", event_type: "update_campaign_budget", translated_event_type: "Campaign budget updated", object_id: "333", object_name: "Retargeting", actor_name: "Julie Martin", extra_data: JSON.stringify({ old_value: 50, new_value: 80 }) },
      { event_time: "not a date" },
    ] });
    expect(rows).toEqual([{ externalId: "2026-09-14T10:22:33+0000|333|update_campaign_budget", occurredAt: "2026-09-14T10:22:33.000Z", action: "update_campaign_budget", resourceId: "333", resourceName: "Retargeting", summary: 'Campaign budget updated "Retargeting" (50 → 80)', actor: "Julie Martin" }]);
  });
  it("turns Google change events into journal lines, naming non-web clients", () => {
    const rows = googleChanges({ changeEvents: [
      { changeEvent: { resourceName: "customers/1/changeEvents/1694~1~0", changeDateTime: "2026-09-14 10:22:33.123456", userEmail: "julie@agency.test", clientType: "GOOGLE_ADS_WEB_CLIENT", changeResourceType: "CAMPAIGN_BUDGET", changeResourceName: "customers/1/campaignBudgets/999", resourceChangeOperation: "UPDATE", changedFields: "amount_micros" } },
      { changeEvent: { resourceName: "customers/1/changeEvents/1695~1~0", changeDateTime: "2026-09-15 08:00:00", clientType: "GOOGLE_ADS_AUTOMATED_RULE", changeResourceType: "CAMPAIGN", changeResourceName: "customers/1/campaigns/5", resourceChangeOperation: "UPDATE", changedFields: "status" } },
    ] });
    expect(rows[0]).toMatchObject({ resourceId: "999", summary: "update campaign budget: amount_micros", actor: "julie@agency.test", occurredAt: "2026-09-14T10:22:33.000Z" });
    expect(rows[1]).toMatchObject({ resourceId: "5", summary: "update campaign: status via automated rule", actor: "automated rule" });
  });
  it("leaves out what Meta writes on its own, never what a person did", () => {
    expect(isAutomatedChange("meta_ads", { action: "first_delivery_event", actor: "Meta" })).toBe(true);
    expect(isAutomatedChange("meta_ads", { action: "update_ad_run_status_to_be_set_after_review", actor: "Romain Bct" })).toBe(true);
    expect(isAutomatedChange("meta_ads", { action: "update_ad_run_status", actor: null })).toBe(true);
    expect(isAutomatedChange("meta_ads", { action: "update_campaign_run_status", actor: "Meta" })).toBe(true);
    expect(isAutomatedChange("meta_ads", { action: "update_ad_run_status", actor: "Romain Bct" })).toBe(false);
    expect(isAutomatedChange("meta_ads", { action: "create_ad", actor: null })).toBe(false);
    expect(isAutomatedChange("meta_ads", { action: "update_campaign_budget", actor: null })).toBe(false);
    expect(isAutomatedChange("google_ads", { action: "UPDATE CAMPAIGN", actor: null })).toBe(false);
  });
  it("splits a journal line into what happened, on what, and the detail", () => {
    const long = "prosp_collection_video_ugc_influee_ida_ope_exclu-app_trois-raisons-installer-app_02102026";
    expect(journalParts({ kind: "external", summary: `Ad status updated "${long}" (Pending Review → Active)`, resource_name: long }))
      .toEqual({ what: "Ad status updated", object: long, detail: "Pending Review → Active" });
    expect(journalParts({ kind: "change", summary: 'update campaign status "Prospecting FR": status ACTIVE → PAUSED', resource_name: "Prospecting FR" }))
      .toEqual({ what: "Update campaign status", object: "Prospecting FR", detail: "status ACTIVE → PAUSED" });
    expect(journalParts({ kind: "external", summary: "update campaign budget: amount_micros via API", resource_name: null }))
      .toEqual({ what: "Update campaign budget", object: null, detail: "amount_micros via API" });
    expect(journalParts({ kind: "external", summary: 'Ad created "Retargeting"', resource_name: "Retargeting" }))
      .toEqual({ what: "Ad created", object: "Retargeting", detail: null });
    expect(journalParts({ kind: "note", summary: "Pixel broken: conversions underestimated", resource_name: null }))
      .toEqual({ what: "Pixel broken: conversions underestimated", object: null, detail: null });
  });
  it("names the assistant that wrote", () => {
    expect(clientLabelFrom("Claude Desktop")).toBe("Claude");
    expect(clientLabelFrom("ChatGPT plugin")).toBe("ChatGPT");
    expect(clientLabelFrom(null)).toBeNull();
  });
});
