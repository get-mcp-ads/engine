import { describe, expect, it } from "vitest";
import { collect } from "../src/registry";
import { BING_REPORT_COLUMNS, BING_METRICS, BING_DIMENSIONS } from "../src/sources/bing_ads/catalog";
import { REDDIT_METRICS, REDDIT_DIMENSIONS } from "../src/sources/reddit_ads/catalog";

const config = { environment: "sandbox", identityProvider: "Google", accessToken: "test", allowedAccounts: {} };
describe("native reporting references", () => {
  it("covers exactly the Microsoft report types accepted by the connector", () => {
    const tool = collect("bing_ads", config).find(t => t.name === "bing_get_insights")!;
    expect((tool.shape.reportType as import("zod").z.ZodEnum<[string, ...string[]]>).options.slice().sort()).toEqual(Object.keys(BING_REPORT_COLUMNS.reports).sort());
    const columns = [...new Set(Object.values(BING_REPORT_COLUMNS.reports).flatMap(report => report.columns))].sort();
    const published = [...BING_METRICS, ...BING_DIMENSIONS].map(f => f.key).sort();
    expect(published).toEqual(columns);
    expect(new Set(published).size).toBe(published.length);
  });
  it("distinguishes native attributes from numeric reporting metrics", () => {
    expect(BING_DIMENSIONS.some(f => f.key === "AccountId")).toBe(true);
    expect(BING_METRICS.some(f => f.key === "Spend")).toBe(true);
    expect(REDDIT_METRICS.some(f => f.key === "SPEND")).toBe(true);
    expect(REDDIT_DIMENSIONS.some(f => f.key === "CAMPAIGN_ID")).toBe(true);
    expect(REDDIT_METRICS.some(f => f.key === "CAMPAIGN_ID")).toBe(false);
  });
});
