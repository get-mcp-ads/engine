import { describe, expect, it } from "vitest";
import { gatewayRetryDelay } from "../src/data-reports";

describe("data report retries", () => {
  it("preserves the precise retry time instead of adding an hour", () => {
    const now = Date.parse("2026-09-27T20:59:45Z");
    expect(gatewayRetryDelay("2026-09-27T21:00:00Z", now)).toBe(15);
    expect(gatewayRetryDelay("2026-09-27T20:00:00Z", now)).toBe(1);
    expect(gatewayRetryDelay(undefined, now)).toBe(60);
    expect(gatewayRetryDelay("invalid", now)).toBe(60);
  });
});
