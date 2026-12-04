import { describe, expect, it } from "vitest";
import { toMicroCurrency, toMicros, toMinorUnits, toPlainAmount } from "../src/money";

describe("amount conversions", () => {
  it("converts to each platform's unit", () => {
    expect(toMicros(12.5)).toBe(12_500_000);
    expect(toMicroCurrency(12.5)).toBe(12_500_000);
    expect(toMinorUnits(12.5, "EUR")).toBe(1250);
    expect(toPlainAmount(12.5)).toBe(12.5);
  });

  it("adds no minor unit to currencies that have none", () => {
    expect(toMinorUnits(1250, "JPY")).toBe(1250);
    expect(toMinorUnits(1250, "jpy")).toBe(1250);
    expect(toMinorUnits(1250, "EUR")).toBe(125_000);
  });

  it("rounds instead of truncating", () => {
    expect(toMicros(0.015)).toBe(15_000);
    expect(toMinorUnits(12.555, "EUR")).toBe(1256);
    expect(toMicroCurrency(1.0000005)).toBe(1_000_001);
  });

  it("rejects what is not an amount", () => {
    for (const fn of [toMicros, toMicroCurrency, toPlainAmount]) {
      expect(() => fn(0)).toThrow(/greater than zero/);
      expect(() => fn(-5)).toThrow(/greater than zero/);
      expect(() => fn(Number.NaN)).toThrow(/finite/);
      expect(() => fn(Number.POSITIVE_INFINITY)).toThrow(/finite/);
    }
    expect(() => toMinorUnits(-1, "EUR")).toThrow(/greater than zero/);
  });

  it("stops a double conversion before it goes out", () => {
    expect(() => toMicros(12_500_000)).toThrow(/safety ceiling/);
    expect(() => toMinorUnits(12_500, "EUR")).not.toThrow();
    expect(() => toMinorUnits(1_250_000, "EUR")).toThrow(/safety ceiling/);
  });

  it("puts Pinterest on the same scale as Google Ads", () => {
    expect(toMicroCurrency(50)).toBe(toMicros(50));
  });

  it("requires a valid currency code", () => {
    expect(() => toMinorUnits(10, "EURO")).toThrow(/three letter/);
    expect(() => toMinorUnits(10, "")).toThrow(/three letter/);
  });
});
