import { describe, expect, it } from "vitest";
import { PLATFORM_LIMITS, estimatedCost, windowStart } from "../src/limits";
import { PLATFORM_SPECS, type PlatformKey } from "../src/registry";

const PLATFORMS = Object.keys(PLATFORM_SPECS) as PlatformKey[];

describe("limits table", () => {
  it("covers every source", () => {
    for (const platform of PLATFORMS) {
      expect(PLATFORM_LIMITS[platform], platform).toBeDefined();
    }
  });

  it("carries no gateway cap anymore, only each platform's quota", () => {
    for (const platform of PLATFORMS) {
      expect(Object.keys(PLATFORM_LIMITS[platform]).sort(), platform).toEqual(["documented", "onBreach"]);
    }
  });

  it("documents the real limit and what it breaks", () => {
    for (const platform of PLATFORMS) {
      const limits = PLATFORM_LIMITS[platform];
      expect(limits.documented.length, platform).toBeGreaterThan(60);
      expect(limits.onBreach.length, platform).toBeGreaterThan(20);
    }
  });
});

describe("estimated cost of a call", () => {
  it("counts a report as more expensive than a list", () => {
    expect(estimatedCost("google_ads_get_insights")).toBeGreaterThan(estimatedCost("google_ads_list_accounts"));
    expect(estimatedCost("gsc_detect_cannibalization")).toBeGreaterThan(estimatedCost("meta_get_campaigns"));
    expect(estimatedCost("ga4_health_check")).toBeGreaterThan(estimatedCost("list_accounts"));
  });

  it("never counts a call as zero", () => {
    for (const name of ["list_accounts", "meta_get_campaigns", "ga4_run_report", "unknown_tool_name"]) {
      expect(estimatedCost(name), name).toBeGreaterThan(0);
    }
  });
});

describe("windows", () => {
  it("aligns on the hour and on the day", () => {
    const at = new Date("2026-08-28T14:37:12.500Z");
    expect(windowStart("minute", at)).toBe(Date.UTC(2026, 7, 28, 14, 37) / 1000);
    expect(windowStart("hour", at)).toBe(Date.UTC(2026, 7, 28, 14) / 1000);
    expect(windowStart("day", at)).toBe(Date.UTC(2026, 7, 28) / 1000);
  });

  it("puts two instants of the same hour in the same window", () => {
    const a = windowStart("hour", new Date("2026-08-28T14:00:00Z"));
    const b = windowStart("hour", new Date("2026-08-28T14:59:59Z"));
    const c = windowStart("hour", new Date("2026-08-28T15:00:00Z"));
    expect(a).toBe(b);
    expect(c).toBeGreaterThan(b);
  });
});
