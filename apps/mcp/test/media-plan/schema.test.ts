import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MEDIA_PLAN_SCHEMA_STATEMENTS } from "../../src/media-plan/schema-sql";

describe("media plan schema", () => {
  const sql = readFileSync(join(__dirname, "..", "..", "..", "..", "packages", "db", "drizzle", "0068_media_plans.sql"), "utf8");
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  it("keeps 0068 identical to the statements the Worker applies", () => {
    for (const statement of MEDIA_PLAN_SCHEMA_STATEMENTS) expect(normalize(sql)).toContain(normalize(statement) + ";");
    expect(sql.split("\n").filter((line) => !line.startsWith("--")).join("\n").match(/;/g)!.length).toBe(MEDIA_PLAN_SCHEMA_STATEMENTS.length + 2);
  });
  it("stays additive and idempotent", () => {
    for (const statement of MEDIA_PLAN_SCHEMA_STATEMENTS) expect(statement).toMatch(/^CREATE (TABLE|INDEX) IF NOT EXISTS media_plan/);
    expect(sql).not.toMatch(/\b(DROP|ALTER|DELETE|UPDATE|TRUNCATE)\b/i);
  });
});
