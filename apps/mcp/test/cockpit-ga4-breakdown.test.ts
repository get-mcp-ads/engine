import { describe, expect, it, vi } from "vitest";
import { accountSnapshot, breakdownOptions } from "../src/cockpit";
import type { BoundAccount } from "../src/types";

const account: BoundAccount = { orgId: "org", clerkUserId: "user", plan: "team", orgCreatedAt: "2026-01-01", dev: true };

describe("GA4 breakdowns in the cockpit", () => {
  it("breaks sessions down by the dimension the person picked", async () => {
    const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "ga4_get_property_configuration") return { property: { currencyCode: "EUR", timeZone: "Europe/Paris" } };
      const dims = args.dimensions as string[];
      if (!dims.length) return { data: [{ sessions: 1000, engagedSessions: 600, keyEvents: 50, ecommercePurchases: 20, purchaseRevenue: 2000 }] };
      expect(dims).toEqual(["sessionCustomChannelGroup:4321"]);
      return { data: [{ "sessionCustomChannelGroup:4321": "Paid social", sessions: 400, engagedSessions: 200, keyEvents: 10, ecommercePurchases: 5, purchaseRevenue: 500 }] };
    });
    const snapshot = await accountSnapshot(call, { platform: "ga4", account_id: "990000459", since: "2026-09-25", until: "2026-10-01", previous: null, dimension: "sessionCustomChannelGroup:4321" }, { sql: null, account, workspaceId: "w" }) as Record<string, any>;
    expect(snapshot.breakdown).toMatchObject({ dimension: "Custom channel group", key: "sessionCustomChannelGroup:4321" });
    expect(snapshot.breakdown.rows.map((r: any) => r.name)).toEqual(["Paid social"]);
  });

  it("offers the property's custom channel groups next to the standard breakdowns", async () => {
    const call = vi.fn(async () => ({ channelGroups: [
      { name: "properties/990000459/channelGroups/4321", displayName: "Agency channels" },
      { name: "properties/990000459/channelGroups/1", displayName: "Default Channel Group", systemDefined: true },
    ] }));
    const options = await breakdownOptions(call, "ga4", "990000459");
    expect(options.default).toBe("sessionDefaultChannelGroup");
    expect(options.dimensions.map((d) => d.key)).toEqual(["sessionDefaultChannelGroup", "sessionCustomChannelGroup:4321", "sessionSourceMedium", "sessionCampaignName", "landingPage", "deviceCategory", "country"]);
    expect(options.dimensions[1]).toMatchObject({ label: "Agency channels", group: "Custom channel groups" });
  });

  it("still offers the standard breakdowns when custom groups cannot be read", async () => {
    const options = await breakdownOptions(vi.fn(async () => { throw new Error("403"); }), "ga4", "1");
    expect(options.dimensions).toHaveLength(6);
    expect(options.warnings).toHaveLength(1);
    expect((await breakdownOptions(vi.fn(), "meta_ads", "act_1")).dimensions).toEqual([]);
  });
});
