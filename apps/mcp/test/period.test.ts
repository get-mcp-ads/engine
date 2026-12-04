import { describe, expect, it } from "vitest";
import { periodEnd, periodStart } from "@get-mcp-ads/db/plans";
import { periodKey } from "../src/metering";

const at = (iso: string) => new Date(iso);

describe("quota period anchored on the signup anniversary", () => {
  it("runs from the signup day to the same day of the next month", () => {
    const created = at("2026-08-28T10:00:00Z");
    expect(periodStart(created, at("2026-08-30T00:00:00Z")).toISOString().slice(0, 10)).toBe("2026-08-28");
    expect(periodEnd(created, at("2026-08-30T00:00:00Z")).toISOString().slice(0, 10)).toBe("2026-09-28");
    expect(periodStart(created, at("2026-09-27T23:00:00Z")).toISOString().slice(0, 10)).toBe("2026-08-28");
    expect(periodStart(created, at("2026-09-28T00:00:00Z")).toISOString().slice(0, 10)).toBe("2026-09-28");
  });

  it("falls back to the last day when the month is shorter", () => {
    const created = at("2026-01-31T12:00:00Z");
    expect(periodStart(created, at("2026-02-15T00:00:00Z")).toISOString().slice(0, 10)).toBe("2026-01-31");
    expect(periodEnd(created, at("2026-02-15T00:00:00Z")).toISOString().slice(0, 10)).toBe("2026-02-28");
    expect(periodStart(created, at("2026-03-30T00:00:00Z")).toISOString().slice(0, 10)).toBe("2026-02-28");
    expect(periodEnd(created, at("2026-03-30T00:00:00Z")).toISOString().slice(0, 10)).toBe("2026-03-31");
    expect(periodStart(created, at("2026-03-31T00:00:00Z")).toISOString().slice(0, 10)).toBe("2026-03-31");
  });

  it("crosses a year boundary", () => {
    const created = at("2025-12-15T00:00:00Z");
    expect(periodStart(created, at("2026-01-10T00:00:00Z")).toISOString().slice(0, 10)).toBe("2025-12-15");
    expect(periodEnd(created, at("2026-01-10T00:00:00Z")).toISOString().slice(0, 10)).toBe("2026-01-15");
  });

  it("handles a leap year", () => {
    const created = at("2024-01-29T00:00:00Z");
    expect(periodStart(created, at("2024-02-29T00:00:00Z")).toISOString().slice(0, 10)).toBe("2024-02-29");
  });

  it("produces a readable, increasing key", () => {
    const created = at("2026-08-28T10:00:00Z");
    expect(periodKey(created, at("2026-08-30T00:00:00Z"))).toBe(20_260_828);
    expect(periodKey(created, at("2026-09-28T00:00:00Z"))).toBe(20_260_928);
    expect(periodKey(created, at("2026-09-28T00:00:00Z"))).toBeGreaterThan(
      periodKey(created, at("2026-08-30T00:00:00Z")),
    );
  });

  it("does not break on an invalid date", () => {
    expect(() => periodKey("not a date", at("2026-08-30T00:00:00Z"))).not.toThrow();
    expect(Number.isFinite(periodKey("not a date", at("2026-08-30T00:00:00Z")))).toBe(true);
  });
});
