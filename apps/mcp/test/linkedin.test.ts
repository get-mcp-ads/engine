import { describe, expect, it } from "vitest";
import { applyCalculated } from "../src/sources/linkedin_ads/platforms/linkedin/calculated-metrics";
import { LINKEDIN_METRIC_CATALOG } from "../src/sources/linkedin_ads/platforms/linkedin/catalog/metrics";
import { dateRange, plainList, urnList } from "../src/sources/linkedin_ads/platforms/linkedin/client";
import { planQuery } from "../src/sources/linkedin_ads/platforms/linkedin/query-planner";
import {
  serialiseTargetingCriteria,
  targetingFromCampaign,
} from "../src/sources/linkedin_ads/platforms/linkedin/targeting-criteria";

describe("Rest.li encoding", () => {
  it("keeps the syntax and encodes only URNs", () => {
    expect(plainList(["ACTIVE", "PAUSED"])).toBe("List(ACTIVE,PAUSED)");
    expect(urnList(["urn:li:sponsoredAccount:1"])).toBe("List(urn%3Ali%3AsponsoredAccount%3A1)");
  });

  it("writes a date range as three integers, not as an ISO string", () => {
    expect(dateRange({ start: { year: 2026, month: 1, day: 5 } })).toBe(
      "(start:(year:2026,month:1,day:5))",
    );
    expect(
      dateRange({ start: { year: 2026, month: 1, day: 5 }, end: { year: 2026, month: 2, day: 1 } }),
    ).toBe("(start:(year:2026,month:1,day:5),end:(year:2026,month:2,day:1))");
  });
});

describe("targeting criteria", () => {
  it("builds the boolean expression LinkedIn expects", () => {
    const criteria = serialiseTargetingCriteria({
      include: [{ locations: ["urn:li:geo:105015875"] }, { seniorities: ["urn:li:seniority:6"] }],
    });
    expect(criteria).toBe(
      "(include:(and:List(" +
        "(or:(urn%3Ali%3AadTargetingFacet%3Alocations:List(urn%3Ali%3Ageo%3A105015875)))," +
        "(or:(urn%3Ali%3AadTargetingFacet%3Aseniorities:List(urn%3Ali%3Aseniority%3A6)))" +
        ")))",
    );
  });

  it("accepts a facet already written as a URN", () => {
    const a = serialiseTargetingCriteria({ include: [{ locations: ["urn:li:geo:1"] }] });
    const b = serialiseTargetingCriteria({
      include: [{ "urn:li:adTargetingFacet:locations": ["urn:li:geo:1"] }],
    });
    expect(a).toBe(b);
  });

  it("rejects an invented facet rather than sending an unreadable request", () => {
    expect(() => serialiseTargetingCriteria({ include: [{ "not a facet": ["x"] }] })).toThrow(
      /targeting facet/,
    );
    expect(() => serialiseTargetingCriteria({ include: [] })).toThrow(/at least one include/);
  });

  it("replays the targeting of an existing campaign", () => {
    const stored = {
      include: { and: [{ or: { "urn:li:adTargetingFacet:locations": ["urn:li:geo:1"] } }] },
      exclude: { or: { "urn:li:adTargetingFacet:industries": ["urn:li:industry:47"] } },
    };
    const parsed = targetingFromCampaign(stored)!;
    expect(parsed.include).toHaveLength(1);
    expect(serialiseTargetingCriteria(parsed)).toContain("exclude:");
  });
});

describe("report planning", () => {
  it("translates computed metrics into raw fields", () => {
    const plan = planQuery({
      pivots: ["CAMPAIGN"],
      metrics: ["ctr", "cpc"],
      startDate: "2026-01-01",
      endDate: "2026-01-31",
    });
    expect(plan.calculated).toEqual(["ctr", "cpc"]);
    expect(plan.fields).toEqual(
      expect.arrayContaining(["dateRange", "pivotValues", "clicks", "impressions", "costInLocalCurrency"]),
    );
    expect(plan.fields).not.toContain("ctr");
  });

  it("applies the twenty-field cap before the call", () => {
    const many = LINKEDIN_METRIC_CATALOG.filter((m) => m.type === "api" && !m.apiField.includes("."))
      .slice(0, 25)
      .map((m) => m.key);
    expect(() =>
      planQuery({ pivots: ["CAMPAIGN"], metrics: many, startDate: "2026-01-01" }),
    ).toThrow(/at most 20 fields/);
  });

  it("rejects a metric the requested pivot does not return", () => {
    expect(() =>
      planQuery({
        pivots: ["MEMBER_SENIORITY"],
        metrics: ["conversionValueInLocalCurrency"],
        startDate: "2026-01-01",
      }),
    ).toThrow(/empty or misleading/);
  });

  it("rejects reach beyond the window where LinkedIn computes it", () => {
    expect(() =>
      planQuery({
        pivots: ["CAMPAIGN"],
        metrics: ["approximateMemberReach"],
        startDate: "2025-01-01",
        endDate: "2026-01-01",
      }),
    ).toThrow(/92 days/);
  });

  it("rejects a date that is not a date", () => {
    expect(() => planQuery({ pivots: ["CAMPAIGN"], metrics: ["clicks"], startDate: "01/01/2026" })).toThrow(
      /YYYY-MM-DD/,
    );
  });

  it("keeps attribution metrics out of the standard report", () => {
    expect(() =>
      planQuery({ pivots: ["CAMPAIGN"], metrics: ["revenueWonInUsd"], startDate: "2026-01-01" }),
    ).toThrow(/revenue attribution finder/);
  });
});

describe("computed metrics", () => {
  it("computes the ratios LinkedIn does not return", () => {
    const [row] = applyCalculated(
      [{ impressions: 1000, clicks: 25, costInLocalCurrency: "50.5" }],
      ["ctr", "cpc", "cpm"],
    );
    expect(row!.ctr).toBeCloseTo(0.025, 6);
    expect(row!.cpc).toBeCloseTo(2.02, 6);
    expect(row!.cpm).toBeCloseTo(50.5, 6);
  });

  it("omits a ratio with a zero denominator instead of writing zero", () => {
    const [row] = applyCalculated([{ impressions: 1000, clicks: 0, costInLocalCurrency: "50" }], ["cpc", "ctr"]);
    expect(row!.cpc).toBeUndefined();
    expect(row!.ctr).toBe(0);
  });

  it("leaves rows untouched when nothing is requested", () => {
    const rows = [{ impressions: 1 }];
    expect(applyCalculated(rows, [])).toBe(rows);
  });
});

describe("catalog", () => {
  it("has no duplicate key", () => {
    const keys = LINKEDIN_METRIC_CATALOG.map((m) => m.key);
    expect(keys.length).toBe(new Set(keys).size);
  });

  it("gives a formula to every computed metric", () => {
    for (const metric of LINKEDIN_METRIC_CATALOG.filter((m) => m.type === "calculated")) {
      expect(metric.formula, metric.key).toBeTruthy();
      expect(metric.dependencies?.length ?? 0, metric.key).toBeGreaterThan(0);
      expect(metric.apiField, metric.key).toBe("");
    }
  });
});
