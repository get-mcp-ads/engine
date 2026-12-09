import { describe, expect, it, vi } from "vitest";
import { minifyJson, structuredResult } from "../src/tool-quality";
import { metaChanges, metaValue } from "../src/change-archive";
import { reportContext, withoutTruncatedValues, type JournalItem, type MemoryEntry } from "@get-mcp-ads/db/client-memory";
import { inventoryMemory } from "../src/client-memory-tools";
import * as memoryDb from "@get-mcp-ads/db/client-memory";
import * as planSheets from "../src/plan-sheets/view";
import type { Sql } from "../src/db";

describe("model text is compact JSON with the same value", () => {
  it("keeps every string byte, escapes included", () => {
    const value = { name: "A  b\n\"c\" \\ d", nested: [1, 2.5, -3e-7, null, true, { " key ": "  x  " }], big: "120249287720190372" };
    const pretty = JSON.stringify(value, null, 2);
    const compact = minifyJson(pretty);
    expect(compact).toBe(JSON.stringify(value));
    expect(JSON.parse(compact)).toEqual(value);
  });
  it("never rewrites numbers beyond double precision", () => {
    const raw = '{\n  "id": 120249287720190372123,\n  "x": 1.10\n}';
    expect(minifyJson(raw)).toBe('{"id":120249287720190372123,"x":1.10}');
  });
  it("compacts only a single JSON text block and leaves plain text alone", () => {
    const json = structuredResult({ content: [{ type: "text", text: JSON.stringify({ a: [1, 2] }, null, 2) }] });
    expect(json.content[0]).toEqual({ type: "text", text: '{"a":[1,2]}' });
    expect(json.structuredContent).toEqual({ result: { a: [1, 2] } });
    const plain = structuredResult({ content: [{ type: "text", text: "No active connection.  Try again." }] });
    expect(plain.content[0]).toEqual({ type: "text", text: "No active connection.  Try again." });
    const scalar = structuredResult({ content: [{ type: "text", text: " 42 " }] });
    expect(scalar.content[0]).toEqual({ type: "text", text: " 42 " });
  });
});

describe("Meta change history keeps exact amounts", () => {
  const budget = (key: string, amount: number, extra: Record<string, unknown> = {}) => ({ type: "payment_amount", currency: "EUR", [key]: amount, additional_type: "status_string", ...extra });
  it("writes budgets in currency units, never cut", () => {
    const rows = metaChanges({ activities: [{ event_time: "2026-12-07T10:01:00+0000", event_type: "update_ad_set_budget", translated_event_type: "Ad set budget updated", object_id: "1", object_name: "Prospecting & Retargeting", extra_data: JSON.stringify({ old_value: budget("old_value", 140000, { additional_value: "" }), new_value: budget("new_value", 175000, { additional_value: "Per day" }), type: "composite_data" }) }] });
    expect(rows[0].summary).toBe('Ad set budget updated "Prospecting & Retargeting" (1400.00 EUR → 1750.00 EUR per day)');
  });
  it("uses each currency's own minor unit", () => {
    expect(metaValue({ type: "payment_amount", currency: "JPY", new_value: 5000 }, "new_value")).toBe("5000 JPY");
    expect(metaValue({ type: "payment_amount", currency: "usd", old_value: 1999 }, "old_value")).toBe("19.99 USD");
  });
  it("keeps scalars and unknown objects as before", () => {
    expect(metaValue(50, "old_value")).toBe("50");
    expect(metaValue("Active", "new_value")).toBe("Active");
    expect(metaValue({ status: "x" }, "new_value")).toBe('{"status":"x"}');
    expect(metaValue(undefined, "old_value")).toBe("none");
  });
  it("hides only budget amounts an older archive cut, keeping every other detail", () => {
    const cut = 'Campaign budget updated "Spring sale" ({"type":"payment_amount","currency":"EUR","old_value":14000… → {"type":"payment_amount","currency":"EUR","new_value":15000…)';
    expect(withoutTruncatedValues(cut)).toBe('Campaign budget updated "Spring sale"');
    for (const kept of ['Ad status updated "y" (Pending Review → Active)', 'Targeting updated "z" (none → {"geo_locations":{"countries":["FR"]…)', 'Campaign budget updated "R" (1400.00 EUR → 1500.00 EUR per day)'])
      expect(withoutTruncatedValues(kept)).toBe(kept);
  });
});

const entry = (id: string, platform: string | null, account: string | null, text: string, target: MemoryEntry["target"]): MemoryEntry & { workspace_id: string } => ({ workspace_id: "w1", id, platform, account_id: account, section: "objective", text, rule: null, target, source: "assistant", client_label: null, author: "a", created_at: "2026-12-05 10:00:00+00", updated_at: "2026-12-05 10:00:00+00", plan_link_id: null });
const ENTRIES = [
  entry("e1", null, null, "Monthly budget in 2026-12: 150000 EUR, planned over 2 periods.", { metric: "budget_month", value: 150000, direction: "exact", currency: "EUR", month: "2026-12", phasing: [{ from: "2026-12-01", to: "2026-12-15", amount: 70000 }, { from: "2026-12-16", to: "2026-12-31", amount: 80000 }] }),
  entry("e2", "meta_ads", "123", "Target Revenue in 2026-12: at least 120000 EUR.", { metric: "revenue", value: 120000, direction: "min", currency: "EUR", month: "2026-12" }),
];

describe("client memory says each thing once", () => {
  it("reports carry the objective sentence once, targets keep every number", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const ctx = reportContext(ENTRIES, [] as JournalItem[], { since: "2026-12-01", until: "2026-12-07" }, { platform: "meta_ads", accountId: "123" }, now)!;
    expect(ctx.data.objective).toEqual(ENTRIES.map((e) => e.text));
    expect(ctx.data.targets).toHaveLength(2);
    for (const target of ctx.data.targets!) {
      expect(target).not.toHaveProperty("text");
      const source = ENTRIES.find((e) => e.id === target.id)!;
      expect(target).toMatchObject({ metric: source.target!.metric, value: source.target!.value, direction: source.target!.direction });
      if (source.target!.phasing) expect(target.phasing).toEqual(source.target!.phasing);
    }
  });
  it("list_accounts keeps each target once, in targets, linked to its line by id", async () => {
    vi.spyOn(memoryDb, "ensureClientMemorySchema").mockResolvedValue(true);
    vi.spyOn(memoryDb, "listEntries").mockResolvedValue(ENTRIES);
    vi.spyOn(planSheets, "planLinksOf").mockResolvedValue([]);
    const out = await inventoryMemory({} as Sql, { orgId: "o", clerkUserId: "u", plan: "enterprise", orgCreatedAt: "2026-01-01", dev: false }, [{ id: "w1", connections: [] }]);
    const memory = out.get("w1") as { fiches: { lines: { id: string; text: string; target?: unknown }[] }[]; targets: { id: string; text: string; phasing?: unknown }[] };
    const lines = memory.fiches.flatMap((f) => f.lines);
    expect(lines.map((l) => l.text)).toEqual(ENTRIES.map((e) => e.text));
    expect(lines.some((l) => "target" in l)).toBe(false);
    expect(memory.targets.map((t) => t.id).sort()).toEqual(["e1", "e2"]);
    expect(memory.targets.find((t) => t.id === "e1")!.phasing).toEqual(ENTRIES[0].target!.phasing);
    vi.restoreAllMocks();
  });
});
