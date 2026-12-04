import { describe, expect, it, vi } from "vitest";
import type { BoundAccount } from "../src/types";

const statuses = vi.fn();
vi.mock("../src/entity-status", () => ({ entityStatuses: (...args: unknown[]) => statuses(...args) }));
vi.mock("../src/business-review", () => ({
  loadBusinessSource: async () => ({ status: "ready", currency: "JPY", timezone: "Asia/Tokyo", metrics: [], warnings: [], attribution: "", findings: [], error: null,
    breakdown: { dimension: "Campaign", partial: false, limit: 50, rows: [
      { id: "c1", name: "Brand", current: { spend: 10 }, previous: { spend: 8 } },
      { id: "c2", name: "Prospecting", current: { spend: 20 }, previous: { spend: 15 } },
    ] } }),
}));
const { accountSnapshot } = await import("../src/cockpit");
const account: BoundAccount = { orgId: "org", clerkUserId: "user", plan: "team", orgCreatedAt: "2026-01-01", dev: true };

describe("budgets on the snapshot's campaign rows", () => {
  it("passes the budget read with the state, and the currency to read it in", async () => {
    statuses.mockResolvedValue(new Map([["c1", { status: "active", raw: "ACTIVE", budget: { amount: 3940, period: "daily", from: "self" } }], ["c2", { status: "active", raw: "ACTIVE", budget: null }]]));
    const snap = await accountSnapshot(vi.fn(), { platform: "meta_ads", account_id: "act_1", since: "2026-11-01", until: "2026-11-07", previous: null }, { sql: null, account, workspaceId: "w" }) as Record<string, any>;
    expect(statuses.mock.calls[0][6]).toEqual({ currency: "JPY" });
    expect(snap.breakdown.rows.map((r: any) => [r.id, r.budget])).toEqual([["c1", { amount: 3940, period: "daily", from: "self" }], ["c2", null]]);
  });
});
