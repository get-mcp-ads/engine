import { describe, expect, it } from "vitest";
import { FIRST_SESSION_INSTRUCTIONS, hasAnsweredBefore } from "../src/gateway";
import type { Sql } from "../src/db";

const sqlReturning = (rows: unknown[]): Sql => (async () => rows) as unknown as Sql;
const sqlThrowing: Sql = (async () => { throw new Error("down"); }) as unknown as Sql;

describe("first session guidance", () => {
  it("is offered only when no successful call exists, and never on a failed read", async () => {
    expect(await hasAnsweredBefore(sqlReturning([]), "org")).toBe(false);
    expect(await hasAnsweredBefore(sqlReturning([{ "?column?": 1 }]), "org")).toBe(true);
    expect(await hasAnsweredBefore(sqlThrowing, "org")).toBe(true);
    expect(await hasAnsweredBefore(null, "org")).toBe(true);
  });

  it("starts with list_accounts and names where to tick an account", () => {
    expect(FIRST_SESSION_INSTRUCTIONS).toContain("list_accounts");
    expect(FIRST_SESSION_INSTRUCTIONS).not.toContain("example.com");
    expect(FIRST_SESSION_INSTRUCTIONS).not.toMatch(/gallery|review/i);
  });
});
