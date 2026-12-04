import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLIENT_MEMORY_TARGET_STATEMENTS,
  addEntryInput,
  applicableTargets,
  ficheTargets,
  memoryTarget,
  reportContext,
  targetLineText,
  targetText,
  type MemoryEntry,
} from "@get-mcp-ads/db/client-memory";
import { CLIENT_MEMORY_TOOLS, memorySchemas, withoutUnannouncedFields } from "../src/client-memory-tools";
import { gatewayCatalogue, withinHostBudget } from "../src/gateway";

describe("client memory targets: schema", () => {
  const sql = readFileSync(join(__dirname, "..", "..", "..", "packages", "db", "drizzle", "0066_client_memory_targets.sql"), "utf8");
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  it("keeps 0066 identical to the statements the Worker and the dashboard apply", () => {
    const body = normalize(sql);
    for (const statement of CLIENT_MEMORY_TARGET_STATEMENTS) expect(body).toContain(normalize(statement) + ";");
    const code = sql.split("\n").filter((line) => !line.startsWith("--")).join("\n");
    expect(code.match(/;/g)!.length).toBe(CLIENT_MEMORY_TARGET_STATEMENTS.length + 2);
  });
  it("stays additive and idempotent", () => {
    for (const statement of CLIENT_MEMORY_TARGET_STATEMENTS)
      expect(statement).toMatch(/^(ALTER TABLE client_memory_entries ADD COLUMN IF NOT EXISTS target jsonb |CREATE UNIQUE INDEX IF NOT EXISTS client_memory_entries_target_idx )/);
    expect(sql).not.toMatch(/^\s*(DROP|DELETE|UPDATE|TRUNCATE)\b/im);
  });
});

describe("client memory targets: validation", () => {
  it("accepts the shared vocabulary and normalises the currency", () => {
    expect(memoryTarget.parse({ metric: "cpa", value: 38, direction: "max", currency: "eur" })).toEqual({ metric: "cpa", value: 38, direction: "max", currency: "EUR" });
    expect(memoryTarget.parse({ metric: "roas", value: 4, direction: "min", platform: "meta_ads", label: "  purchase\n web " })).toMatchObject({ label: "purchase web", platform: "meta_ads" });
  });
  it("refuses what a dashboard could not read", () => {
    const bad = [
      { metric: "aov", value: 50, direction: "max" },
      { metric: "cpa", value: -1, direction: "max" },
      { metric: "cpa", value: 38, direction: "lower" },
      { metric: "roas", value: 4, direction: "min", currency: "EUR" },
      { metric: "ctr", value: 120, direction: "min" },
      { metric: "cpa", value: 38, direction: "max", currency: "euro" },
      { metric: "cpa", value: 38, direction: "max", account_id: "123" },
      { metric: "roas", value: 4000, direction: "min" },
    ];
    for (const value of bad) expect(memoryTarget.safeParse(value).success, JSON.stringify(value)).toBe(false);
  });
  it("puts a target on an objective line only, text optional", () => {
    expect(addEntryInput.safeParse({ section: "rules", target: { metric: "cpa", value: 38, direction: "max" } }).success).toBe(false);
    expect(addEntryInput.safeParse({ section: "objective", target: { metric: "cpa", value: 38, direction: "max" } }).success).toBe(true);
    expect(addEntryInput.safeParse({ section: "objective" }).success).toBe(false);
    expect(addEntryInput.safeParse({ section: "objective", platform: "meta_ads", account_id: "1", target: { metric: "cpa", value: 1, direction: "max", platform: "tiktok_ads" } }).success).toBe(false);
  });
});

describe("client memory targets: the text line", () => {
  it("writes a readable Objective line from the target", () => {
    expect(targetText({ metric: "cpa", value: 38, direction: "max", currency: "EUR" })).toBe("Target CPA: at most 38 EUR");
    expect(targetText({ metric: "roas", value: 4, direction: "min" })).toBe("Target ROAS: at least 4x");
    expect(targetText({ metric: "ctr", value: 1.2, direction: "min", platform: "meta_ads" })).toBe("Target CTR on Meta Ads: at least 1.2%");
    expect(targetText({ metric: "budget_month", value: 20000, direction: "exact", currency: "EUR" })).toBe("Monthly budget: 20000 EUR");
    expect(targetText({ metric: "cpa", value: 12.5, direction: "max", currency: "USD", label: "lead form" })).toBe("Target CPA (lead form): at most 12.5 USD");
    expect(targetText({ metric: "conversions", value: 300, direction: "min", platform: "unknown_ads" })).toBe("Target Conversions on unknown_ads: at least 300");
  });
  it("keeps the person's note after the target, once", () => {
    const target = { metric: "cpa", value: 38, direction: "max", currency: "EUR" } as const;
    expect(targetLineText(target)).toBe("Target CPA: at most 38 EUR");
    expect(targetLineText(target, "7-day click window")).toBe("Target CPA: at most 38 EUR. 7-day click window");
    expect(targetLineText(target, "target cpa: at most 38 eur")).toBe("Target CPA: at most 38 EUR");
  });
});

function entry(id: string, target: MemoryEntry["target"], scope: { platform?: string; account_id?: string } = {}, section: MemoryEntry["section"] = "objective"): MemoryEntry {
  return {
    id, platform: scope.platform ?? null, account_id: scope.account_id ?? null, section, text: target ? targetText(target) : "free text",
    rule: null, target, source: "assistant", client_label: null, author: "Julie", created_at: "2026-10-01 10:00:00+00", updated_at: "2026-10-20 10:00:00+00",
  };
}

describe("client memory targets: scope precedence", () => {
  const now = new Date("2026-10-25T00:00:00Z");
  const entries = [
    entry("client-cpa", { metric: "cpa", value: 40, direction: "max", currency: "EUR" }),
    entry("client-roas", { metric: "roas", value: 4, direction: "min" }),
    entry("meta-cpa", { metric: "cpa", value: 38, direction: "max", currency: "EUR", platform: "meta_ads" }),
    entry("account-cpa", { metric: "cpa", value: 35, direction: "max", currency: "EUR" }, { platform: "meta_ads", account_id: "123" }),
    entry("other-account-cpa", { metric: "cpa", value: 20, direction: "max", currency: "EUR" }, { platform: "meta_ads", account_id: "999" }),
    entry("spend-min", { metric: "spend", value: 10000, direction: "min", currency: "EUR" }),
    entry("spend-max", { metric: "spend", value: 12000, direction: "max", currency: "EUR" }),
    entry("free", null),
    entry("context", null, {}, "context"),
  ];
  const pick = (scope: Parameters<typeof applicableTargets>[1]) => applicableTargets(entries, scope, now).map((t) => `${t.id}:${t.scope}`);

  it("account overrides platform overrides client, metric by metric", () => {
    expect(pick({ platform: "meta_ads", accountId: "act_123" })).toEqual(["spend-max:client", "spend-min:client", "account-cpa:account", "client-roas:client"]);
    expect(pick({ platform: "meta_ads" })).toEqual(["spend-max:client", "spend-min:client", "meta-cpa:platform", "client-roas:client"]);
    expect(pick({})).toEqual(["spend-max:client", "spend-min:client", "client-cpa:client", "client-roas:client"]);
    expect(pick({ platform: "tiktok_ads", accountId: "555" })).toEqual(["spend-max:client", "spend-min:client", "client-cpa:client", "client-roas:client"]);
  });
  it("returns the structured target with its effective scope", () => {
    const [cpa] = applicableTargets(entries, { platform: "meta_ads", accountId: "123" }, now).filter((t) => t.metric === "cpa");
    expect(cpa).toEqual({
      id: "account-cpa", metric: "cpa", value: 35, direction: "max", currency: "EUR", label: null, platform: "meta_ads", account_id: "123",
      scope: "account", text: "Target CPA: at most 35 EUR", updated_on: "2026-10-20", stale: false,
    });
    expect(ficheTargets(entries, now).map((t) => `${t.id}:${t.scope}`)).toEqual([
      "client-cpa:client", "client-roas:client", "meta-cpa:platform", "account-cpa:account", "other-account-cpa:account", "spend-min:client", "spend-max:client",
    ]);
  });
  it("joins the applicable targets to a report's memory", () => {
    const context = reportContext(entries.filter((e) => !e.platform || e.account_id === "123"), [], null, { platform: "meta_ads", accountId: "123" });
    expect(context?.data.targets?.map((t) => t.id)).toEqual(["spend-max", "spend-min", "account-cpa", "client-roas"]);
    expect(context?.text).toContain("Target CPA: at most 35 EUR");
    expect(reportContext([entry("free", null)], [], null, { platform: "meta_ads", accountId: "123" })?.data).not.toHaveProperty("targets");
  });
});

describe("client memory targets: plans and catalogues", () => {
  it("announces target on remember, except to Codex", async () => {
    const remember = CLIENT_MEMORY_TOOLS.find((t) => t.name === "remember")!;
    const announced = JSON.stringify((remember.inputSchema as { properties: Record<string, unknown> }).properties.target);
    expect(announced).toContain(JSON.stringify(["spend", "budget_month", "cpa", "roas", "ctr", "cpc", "cpm", "conversions", "revenue", "cvr"]));
    expect(announced).toContain(JSON.stringify(["max", "min", "exact"]));
    expect(withoutUnannouncedFields(remember).inputSchema).not.toHaveProperty("properties.target");
    expect(withoutUnannouncedFields(remember).inputSchema).toHaveProperty("properties.rule");
    const [codex] = withinHostBudget([remember]);
    expect(codex.inputSchema).not.toHaveProperty("properties.target");
    expect(memorySchemas.remember.safeParse({ action: "add", target: { metric: "cpa", value: 38, direction: "max" } }).success).toBe(true);
  });
});
