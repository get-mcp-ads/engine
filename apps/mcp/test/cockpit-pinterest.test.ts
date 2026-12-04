import { describe, expect, it, vi } from "vitest";
import { accountSnapshot } from "../src/cockpit";
import type { BoundAccount } from "../src/types";

const account: BoundAccount = { orgId: "org", clerkUserId: "user", plan: "team", orgCreatedAt: "2026-01-01", dev: true };
const args = { platform: "pinterest_ads" as const, account_id: "549", since: "2026-09-22", until: "2026-09-28", previous: { since: "2026-09-15", until: "2026-09-21" } };

function pinterest(readyAfter: number) {
  const reads = new Map<string, number>();
  return vi.fn(async (name: string, a: Record<string, unknown>) => {
    if (name === "pinterest_list_ad_accounts") return { accounts: [{ id: "549", currency: "USD" }] };
    const detail = a.level === "CAMPAIGN";
    const key = `${detail}:${a.startDate}`;
    if (!a.reportToken) return { status: "pending", reportToken: `t:${key}` };
    const n = (reads.get(key) ?? 0) + 1;
    reads.set(key, n);
    if (n < readyAfter) return { status: "pending", reportToken: `t:${key}` };
    const metrics = { SPEND_IN_DOLLAR: 120, IMPRESSION_1: 9000, CLICKTHROUGH_1: 90, TOTAL_CHECKOUT: 6 };
    return { rows: detail ? [{ CAMPAIGN_ID: "c1", CAMPAIGN_NAME: "Holiday", ...metrics }] : [metrics] };
  });
}

describe("Pinterest in the cockpit", () => {
  it("waits for the reporting jobs instead of returning an empty account", async () => {
    const sleep = vi.fn(async () => undefined);
    const snapshot = await accountSnapshot(pinterest(2), args, { sql: null, account, workspaceId: "w", sleep }) as Record<string, any>;
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(snapshot.status).not.toBe("pending");
    expect(snapshot.metrics.find((m: any) => m.key === "spend").current).toBe(120);
    expect(snapshot.breakdown.rows.map((r: any) => r.name)).toEqual(["Holiday"]);
    expect(JSON.stringify(snapshot)).not.toContain("t:");
  });

  it("says plainly when Pinterest is still preparing after the wait", async () => {
    const sleep = vi.fn(async () => undefined);
    const snapshot = await accountSnapshot(pinterest(99), args, { sql: null, account, workspaceId: "w", sleep }) as Record<string, any>;
    expect(sleep).toHaveBeenCalledTimes(4);
    expect(snapshot.status).toBe("pending");
    expect(snapshot.warnings).toEqual(["Pinterest is still preparing this report. Refresh in a minute to see it."]);
  });
});
