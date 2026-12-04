import { describe, expect, it } from "vitest";
import { compareAdjustReports } from "../../../packages/db/src/adjust-qa";
import type { AdjustReport } from "@get-mcp-ads/db/adjust";

const reference = (): AdjustReport => ({
  appToken: "pilot-app", environment: "sandbox", dateRange: { start: "2026-10-01", end: "2026-10-07" },
  dimensions: ["app_token", "day", "network"], metrics: ["installs", "roas"], currency: "EUR", utcOffset: "+00:00",
  attribution: { source: "dynamic", types: ["click", "impression", "engaged_ad"], reattributed: "all", adSpendMode: "network", cohortMaturity: "immature", iapRevenueMode: "GROSS_100" }, osNames: [], filters: [],
  rows: [{ app_token: "pilot-app", day: "2026-10-01", network: "A", installs: 1, roas: 0.4 }, { app_token: "pilot-app", day: "2026-10-02", network: "A", installs: 3, roas: 0.8 }],
  totals: { installs: 4, roas: 0.7 }, warnings: [], partial: false, totalRows: 2, truncated: false,
});
describe("Adjust reproducible reference comparisons", () => {
  it("ignores row order and insignificant floating-point representation differences", () => {
    const actual = reference(); actual.rows.reverse(); actual.totals.roas = 0.7000000000001;
    expect(compareAdjustReports(actual, reference())).toEqual([]);
  });
  it.each(["environment", "currency", "utcOffset", "appToken"] as const)("rejects a different measurement context: %s", key => {
    const actual = reference(); (actual as unknown as Record<string, unknown>)[key] = "different";
    expect(compareAdjustReports(actual, reference())).toContain(key);
  });
  it("rejects a different attribution model and dates", () => {
    const actual = reference(); actual.attribution.source = "first"; actual.dateRange.end = "2026-10-08";
    expect(compareAdjustReports(actual, reference())).toEqual(expect.arrayContaining(["attribution.source", "dateRange.end"]));
  });
  it("rejects different OS, filters or revenue percentage even if numbers happen to match", () => {
    const actual = reference(); actual.osNames = ["android"]; actual.filters = [{ field: "network", operator: "in", value: "A" }]; actual.attribution.iapRevenueMode = "GROSS_70";
    expect(compareAdjustReports(actual, reference())).toEqual(expect.arrayContaining(["osNames.length", "filters.length", "attribution.iapRevenueMode"]));
  });
  it("detects a native total regression even when every displayed row matches", () => {
    const actual = reference(); actual.totals.roas = 0.6;
    expect(compareAdjustReports(actual, reference())).toEqual(["totals.roas"]);
  });
  it("detects missing values and duplicate rows rather than collapsing identities", () => {
    const actual = reference(); actual.rows[0].installs = null;
    expect(compareAdjustReports(actual, reference())).toContain("rows[0].installs");
    actual.rows = [actual.rows[1], actual.rows[1]];
    expect(compareAdjustReports(actual, reference()).length).toBeGreaterThan(0);
  });
  it("never validates a partial reference or extraction", () => {
    const actual = reference(); actual.partial = true;
    expect(compareAdjustReports(actual, reference())).toEqual(["A partial or truncated report cannot validate a complete reference."]);
  });
});
