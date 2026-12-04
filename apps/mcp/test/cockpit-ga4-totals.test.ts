import { describe, expect, it, vi } from "vitest";
import { businessDefinitions, sourceReportRequest, businessValues } from "../src/business-review";
import type { BusinessSource } from "../src/business-schema";

describe("GA4 measures, cockpit and business reviews", () => {
  const review: BusinessSource = { platform: "ga4", account_id: "990000459", label: "" };
  const cockpit = { ...review, ga4Totals: true } as BusinessSource;
  const p = { since: "2026-10-11", until: "2026-11-09" };

  it("asks for transactions and total revenue only when the cockpit sets its flag", () => {
    expect(sourceReportRequest(cockpit, p, false).arguments.metrics).toEqual(["sessions", "engagedSessions", "keyEvents", "transactions", "totalRevenue"]);
    expect(sourceReportRequest(review, p, false).arguments.metrics).toEqual(["sessions", "engagedSessions", "keyEvents", "ecommercePurchases", "purchaseRevenue"]);
  });

  it("reads and labels them as the site's totals", () => {
    const row = { sessions: 5938159, engagedSessions: 3600000, keyEvents: 120000, transactions: 54210, totalRevenue: 7584203.82 };
    expect(businessValues(row, cockpit)).toMatchObject({ transactions: 54210, totalRevenue: 7584203.82 });
    expect(businessDefinitions(cockpit).map((d) => d.label)).toEqual(expect.arrayContaining(["Transactions", "Revenue"]));
    expect(businessDefinitions(review).map((d) => d.key)).toEqual(expect.arrayContaining(["ecommercePurchases", "purchaseRevenue"]));
  });
});
