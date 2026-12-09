import { Client } from "pg";

export function usesPostgresDriver(url: string, driver?: string): boolean {
  if (driver === "pg") return true;
  if (driver === "neon") return false;
  try {
    return !new URL(url).hostname.endsWith(".neon.tech");
  } catch {
    return true;
  }
}

export function pgSql(url: string, deadlineMs?: number) {
  const run = async (text: string, params: unknown[]) => {
    const client = new Client({ connectionString: url, ...(deadlineMs ? { statement_timeout: deadlineMs } : {}) });
    await client.connect();
    try {
      return (await client.query(text, params as unknown[])).rows;
    } finally {
      await client.end().catch(() => {});
    }
  };
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    let text = strings[0] ?? "";
    for (let i = 0; i < values.length; i++) text += `$${i + 1}${strings[i + 1] ?? ""}`;
    return run(text, values);
  };
  return Object.assign(tag, { query: (text: string, params: unknown[] = []) => run(text, params) });
}
