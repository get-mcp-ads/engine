import { describe, expect, it } from "vitest";
import { applicableTargets, memoryTarget, phasingIssues, phasingShares, targetText } from "@get-mcp-ads/db/client-memory";
import { memorySchemas } from "../src/client-memory-tools";

type Payload = Record<string, unknown>;

const DECEMBER = [
  { from: "2026-12-01", to: "2026-12-06", share: 0.18 },
  { from: "2026-12-07", to: "2026-12-13", share: 0.26 },
  { from: "2026-12-14", to: "2026-12-20", share: 0.3 },
  { from: "2026-12-21", to: "2026-12-27", share: 0.16 },
  { from: "2026-12-28", to: "2026-12-31", share: 0.1 },
];
const plan = (extra: Payload = {}) => ({ metric: "budget_month", value: 200000, direction: "max", currency: "EUR", month: "2026-12", phasing: DECEMBER, ...extra });

describe("a monthly budget planned by period", () => {
  it("accepts the December plan and says it in the fiche", () => {
    const t = memoryTarget.parse(plan());
    expect(t.phasing).toHaveLength(5);
    expect(targetText(t)).toBe("Monthly budget in 2026-12: at most 200000 EUR, planned over 5 periods");
    expect(targetText(memoryTarget.parse({ metric: "budget_month", value: 50000, direction: "max", currency: "EUR", month: "2026-12" }))).toBe("Monthly budget in 2026-12: at most 50000 EUR");
    const amounts = DECEMBER.map(({ from, to, share }) => ({ from, to, amount: share * 200000 }));
    expect(memoryTarget.parse(plan({ phasing: amounts })).phasing![0]).toEqual({ from: "2026-12-01", to: "2026-12-06", amount: 36000 });
  });

  it("refuses a plan that is not one clean month", () => {
    const refused = (extra: Payload) => {
      const r = memoryTarget.safeParse(plan(extra));
      expect(r.success, JSON.stringify(extra)).toBe(false);
      return r.success ? "" : r.error.issues.map((i) => i.message).join(" | ");
    };
    expect(refused({ month: undefined })).toMatch(/pass month/);
    expect(refused({ month: "2026-13" })).toMatch(/YYYY-MM/);
    expect(refused({ metric: "cpa", phasing: undefined })).toMatch(/Only a monthly budget or a revenue target can be dated/);
    expect(refused({ phasing: [{ ...DECEMBER[0], to: "2026-12-32" }, ...DECEMBER.slice(1)] })).toMatch(/does not exist/);
    expect(refused({ phasing: [{ ...DECEMBER[0], from: "2026-11-30" }, ...DECEMBER.slice(1)] })).toMatch(/outside 2026-12/);
    expect(refused({ phasing: [{ ...DECEMBER[0], from: "2026-12-06", to: "2026-12-01" }, ...DECEMBER.slice(1)] })).toMatch(/before it starts/);
    expect(refused({ phasing: DECEMBER.slice(1).map((p, i) => (i === 0 ? { ...p, share: 0.44 } : p)) })).toMatch(/must start on 2026-12-01/);
    expect(refused({ phasing: [DECEMBER[0], { ...DECEMBER[1], from: "2026-12-08" }, ...DECEMBER.slice(2)] })).toMatch(/Nothing is planned between 2026-12-06 and 2026-12-08/);
    expect(refused({ phasing: [DECEMBER[0], { ...DECEMBER[1], from: "2026-12-05" }, ...DECEMBER.slice(2)] })).toMatch(/overlap/);
    expect(refused({ phasing: [{ ...DECEMBER[0], share: 0.17 }, ...DECEMBER.slice(1)] })).toMatch(/add up to 99%/);
    expect(refused({ phasing: [{ from: "2026-12-01", to: "2026-12-15", amount: 100000 }, { from: "2026-12-16", to: "2026-12-31", amount: 90000 }] })).toMatch(/add up to 190000, not the monthly budget of 200000/);
    expect(refused({ phasing: [{ from: "2026-12-01", to: "2026-12-15", share: 0.5 }, { from: "2026-12-16", to: "2026-12-31", amount: 100000 }] })).toMatch(/not a mix/);
    expect(refused({ phasing: [{ from: "2026-12-01", to: "2026-12-31", share: 1, amount: 200000 }] })).toMatch(/not both/);
  });

  it("allows a rounding of half a percent", () => {
    expect(phasingIssues("2026-12", [{ from: "2026-12-01", to: "2026-12-15", share: 0.5 }, { from: "2026-12-16", to: "2026-12-31", share: 0.504 }], 1000)).toEqual([]);
    expect(phasingIssues("2028-02", [{ from: "2028-02-01", to: "2028-02-29", share: 1 }], 1000)).toEqual([]);
  });
});

describe("which monthly budget applies to the month read", () => {
  const entry = (id: string, platform: string | null, account_id: string | null, target: unknown) =>
    ({ id, platform, account_id, section: "objective" as const, text: id, target: memoryTarget.parse(target), updated_at: "2026-12-01T00:00:00Z" });
  const recurring = { metric: "budget_month", value: 150000, direction: "max", currency: "EUR" };
  const entries = [
    entry("recurring", "meta_ads", "1", recurring),
    entry("december", "meta_ads", "1", plan()),
    entry("client", null, null, { ...recurring, value: 1000000 }),
    entry("client-nov", null, null, { ...recurring, value: 900000, month: "2026-11" }),
  ];
  const scope = { platform: "meta_ads", accountId: "1" };

  it("takes the dated budget over the recurring one of the same scope, for its month only", () => {
    expect(applicableTargets(entries, { ...scope, month: "2026-12" }).map((t) => t.id)).toEqual(["december"]);
    expect(applicableTargets(entries, { ...scope, month: "2027-01" }).map((t) => t.id)).toEqual(["recurring"]);
    expect(applicableTargets(entries, { month: "2026-11" }).map((t) => t.id)).toEqual(["client-nov"]);
    expect(applicableTargets(entries, { month: "2026-12" }).map((t) => t.id)).toEqual(["client"]);
  });

  it("never lets another month's plan hide a broader recurring budget", () => {
    const only = [entry("november-account", "meta_ads", "1", { ...recurring, month: "2026-11" }), entry("platform", null, null, { ...recurring, platform: "meta_ads", value: 120000 })];
    expect(applicableTargets(only, { ...scope, month: "2026-12" }).map((t) => t.id)).toEqual(["platform"]);
  });

  it("without a month, lists the recurring and the dated budgets side by side, each month on its own", () => {
    expect(applicableTargets(entries, scope).map((t) => t.id).sort()).toEqual(["client-nov", "december", "recurring"]);
    expect(applicableTargets(entries, scope).find((t) => t.id === "december")).toMatchObject({ month: "2026-12", phasing: DECEMBER });
  });
});

describe("the plan's shares", () => {
  it("reads amounts as shares of their total, in date order", () => {
    const amounts = [{ from: "2026-12-16", to: "2026-12-31", amount: 50000 }, { from: "2026-12-01", to: "2026-12-15", amount: 150000 }];
    expect(phasingShares({ value: 200000, phasing: amounts })).toEqual([{ from: "2026-12-01", to: "2026-12-15", share: 0.75 }, { from: "2026-12-16", to: "2026-12-31", share: 0.25 }]);
    expect(phasingShares({ value: 200000 })).toBeNull();
  });

  it("is accepted by remember", () => {
    expect(memorySchemas.remember.safeParse({ action: "add", target: plan() }).success).toBe(true);
  });
});

describe("a revenue target planned by month", () => {
  it("may be dated and planned by period, like a monthly budget; other metrics may not", () => {
    const t = memoryTarget.parse({ metric: "revenue", value: 1000000, direction: "min", currency: "EUR", month: "2026-12", phasing: DECEMBER });
    expect(targetText(t)).toBe("Target Revenue in 2026-12: at least 1000000 EUR, planned over 5 periods");
    const amounts = memoryTarget.safeParse({ metric: "revenue", value: 1000000, direction: "min", currency: "EUR", month: "2026-12", phasing: [{ from: "2026-12-01", to: "2026-12-31", amount: 900000 }] });
    expect(amounts.success ? "" : amounts.error.issues[0].message).toMatch(/not the monthly revenue of 1000000/);
    expect(memoryTarget.safeParse({ metric: "roas", value: 4, direction: "min", month: "2026-12" }).success).toBe(false);
    expect(() => memoryTarget.parse({ metric: "revenue", value: 1, direction: "min", group: { field: "market", value: "UK" } })).toThrow(/group of campaigns/);
  });
});
