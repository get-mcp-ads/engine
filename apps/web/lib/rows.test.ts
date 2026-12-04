import { describe, expect, it } from "vitest";
import { firstRow, rowsOf } from "./rows";

describe("reading a query result", () => {
  it("accepts both shapes the driver returns", () => {
    expect(rowsOf([{ a: 1 }])).toEqual([{ a: 1 }]);
    expect(rowsOf({ rows: [{ a: 1 }] })).toEqual([{ a: 1 }]);
  });

  it("returns an empty array rather than undefined", () => {
    expect(rowsOf([])).toEqual([]);
    expect(rowsOf({ rows: [] })).toEqual([]);
    expect(rowsOf({})).toEqual([]);
    expect(rowsOf({}).length > 0).toBe(false);
    expect(rowsOf({ rows: [{ a: 1 }] }).length > 0).toBe(true);
  });

  it("gives the first row, or nothing", () => {
    expect(firstRow({ rows: [{ a: 1 }, { a: 2 }] })).toEqual({ a: 1 });
    expect(firstRow([])).toBeUndefined();
    expect(firstRow({})).toBeUndefined();
  });

  it("does not mistake an object carrying rows for an array", () => {
    const wrapped = { rows: [{ a: 1 }] };
    expect((wrapped as unknown as unknown[]).length).toBeUndefined();
    expect(rowsOf(wrapped).length).toBe(1);
  });
});
