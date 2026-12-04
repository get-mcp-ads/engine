import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHATGPT_SCHEMA_STATEMENTS } from "../src/chatgpt-schema";

describe("ChatGPT extensions schema", () => {
  const sql = readFileSync(join(__dirname, "..", "..", "..", "packages", "db", "drizzle", "0050_chatgpt_extensions.sql"), "utf8");
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  it("keeps 0050 identical to the statements the Worker applies", () => {
    const body = normalize(sql);
    for (const statement of CHATGPT_SCHEMA_STATEMENTS) expect(body).toContain(normalize(statement) + ";");
    const code = sql.split("\n").filter((line) => !line.startsWith("--")).join("\n");
    expect(code.match(/;/g)!.length).toBe(CHATGPT_SCHEMA_STATEMENTS.length + 2);
  });
  it("stays additive and idempotent", () => {
    for (const statement of CHATGPT_SCHEMA_STATEMENTS) expect(statement).toMatch(/^CREATE (TABLE|INDEX) IF NOT EXISTS mcp_/);
    expect(sql).not.toMatch(/\b(DROP|ALTER|DELETE|UPDATE|TRUNCATE)\b/i);
  });
});
