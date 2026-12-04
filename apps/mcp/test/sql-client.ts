import { neon } from "@neondatabase/serverless";
import { Pool } from "pg";

export type Sql = <T = Record<string, unknown>>(
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<T[]>;

export function sqlClient(url: string): { sql: Sql; close: () => Promise<void> } {
  if (!/localhost|127\.0\.0\.1/.test(url)) {
    return { sql: neon(url) as unknown as Sql, close: async () => {} };
  }

  const pool = new Pool({ connectionString: url });
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce((acc, part, i) => acc + part + (i < values.length ? `$${i + 1}` : ""), "");
    const result = await pool.query(text, values as never[]);
    return result.rows;
  }) as Sql;

  return { sql, close: () => pool.end() };
}
