import { describe, expect, it } from "vitest";
import { z } from "zod";
import { withDefaults } from "../src/registry";

describe("native tool defaults", () => {
  const shape = {
    customerId: z.string(),
    limit: z.number().int().min(1).max(1000).optional().default(100),
    statusFilter: z.enum(["ENABLED", "PAUSED"]).optional(),
    confirm: z.boolean().default(false),
  };
  it("fills the declared defaults of the arguments a call leaves out, as the handler expects", () => {
    expect(withDefaults(shape, { customerId: "9900000001" })).toEqual({ customerId: "9900000001", limit: 100, confirm: false });
  });
  it("never changes a value the call sent, nor adds an optional field without a default", () => {
    const out = withDefaults(shape, { customerId: "1", limit: 20, confirm: true, reason: "kept" });
    expect(out).toEqual({ customerId: "1", limit: 20, confirm: true, reason: "kept" });
    expect("statusFilter" in out).toBe(false);
  });
});
