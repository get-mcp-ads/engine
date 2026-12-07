import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLIENT_MEMORY_TARGET_INDEX_STATEMENTS, applicableTargets, ficheTargets, memoryTarget, targetText } from "@get-mcp-ads/db/client-memory";
import { memorySchemas } from "../src/client-memory-tools";
import { namingSchema } from "../src/media-plan/document";
import { readName } from "../src/launcher/naming-check";

const NAMING = namingSchema.parse({
  campaign: "{market}_{phase}_{free}", adSet: "{market}_{free}", ad: "{free}", separator: "_", case: "keep", enforcement: "warn",
  fields: { phase: { values: ["BF", "XMAS"] }, free: { keepSeparator: true, optional: true } },
});

const entry = (id: string, platform: string | null, account_id: string | null, target: unknown) =>
  ({ id, platform, account_id, section: "objective" as const, text: id, target: memoryTarget.parse(target), updated_at: "2026-11-20T00:00:00Z" });

describe("a monthly budget for a group of campaigns", () => {
  it("is a monthly budget only, and says its group in the fiche", () => {
    const t = memoryTarget.parse({ metric: "budget_month", value: 6000, direction: "exact", currency: "eur", group: { field: "phase", value: "BF" } });
    expect(targetText(t)).toBe("Monthly budget for phase BF: 6000 EUR");
    expect(() => memoryTarget.parse({ metric: "cpa", value: 30, direction: "max", group: { field: "phase", value: "BF" } })).toThrow(/monthly budget/);
    expect(() => memoryTarget.parse({ metric: "budget_month", value: 1, direction: "exact", group: { field: "phase BF", value: "BF" } })).toThrow(/naming field/);
  });

  it("is accepted by remember", () => {
    const parsed = memorySchemas.remember.safeParse({ action: "add", target: { metric: "budget_month", value: 6000, direction: "exact", group: { field: "phase", value: "BF" } } });
    expect(parsed.success).toBe(true);
  });

  it("does not compete with the account's own monthly budget", () => {
    const found = applicableTargets([
      entry("account", "meta_ads", "1", { metric: "budget_month", value: 20000, direction: "exact" }),
      entry("bf", null, null, { metric: "budget_month", value: 6000, direction: "exact", group: { field: "phase", value: "BF" } }),
      entry("client", null, null, { metric: "budget_month", value: 50000, direction: "exact" }),
    ], { platform: "meta_ads", accountId: "1" }, new Date("2026-11-21"));
    expect(found.map((t) => t.id).sort()).toEqual(["account", "bf"]);
    expect(found.find((t) => t.id === "bf")!.group).toEqual({ field: "phase", value: "BF" });
    expect(found.find((t) => t.id === "account")).not.toHaveProperty("group");
  });

  it("shows its group among the fiche's targets", () => {
    const [t] = ficheTargets([entry("bf", null, null, { metric: "budget_month", value: 6000, direction: "exact", group: { field: "market", value: "UK" } })], new Date("2026-11-21"));
    expect(t).toMatchObject({ scope: "client", group: { field: "market", value: "UK" } });
  });

  it("keeps 0093 identical to the statements applied on first use", () => {
    const sql = readFileSync(join(__dirname, "..", "..", "..", "packages", "db", "drizzle", "0093_client_memory_target_index_lock.sql"), "utf8").replace(/\s+/g, " ");
    for (const statement of CLIENT_MEMORY_TARGET_INDEX_STATEMENTS) expect(sql).toContain(statement.replace(/\s+/g, " ") + ";");
  });

  it("reads each field's value out of a name", () => {
    expect(readName(NAMING, "meta_ads", "campaign", "FR_BF_Prospecting").values).toMatchObject({ market: "FR", phase: "BF" });
    expect(readName(NAMING, "meta_ads", "campaign", "Holiday Promo").values).toBeUndefined();
  });
});
