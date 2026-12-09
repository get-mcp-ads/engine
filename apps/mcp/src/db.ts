import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import type { Env } from "./types";
import { pgSql, usesPostgresDriver } from "./pg-sql";

export type Sql = NeonQueryFunction<false, false>;

export function sqlFor(env: Env, deadlineMs = DB_QUERY_DEADLINE_MS): Sql | null {
  if (env.GMA_RELEASE_MAINTENANCE === "1") throw new Error("RELEASE_MAINTENANCE");
  if (!env.DATABASE_URL) return null;
  const client = usesPostgresDriver(env.DATABASE_URL, env.DB_DRIVER)
    ? (pgSql(env.DATABASE_URL, deadlineMs) as unknown as Sql)
    : neonWithDeadline(env.DATABASE_URL, deadlineMs);

  const retrying = (async (...args: Parameters<Sql>) => {
    try {
      return await (client as (...a: Parameters<Sql>) => Promise<unknown>)(...args);
    } catch (error) {
      if (isDeadline(error)) throw new Error(`Database query exceeded ${deadlineMs} ms`, { cause: error });
      if (!isTransient(error)) throw error;
      console.warn("[db] retrying after transient failure", describe(error));
      await new Promise((resolve) => setTimeout(resolve, 150));
      return (client as (...a: Parameters<Sql>) => Promise<unknown>)(...args);
    }
  }) as unknown as Sql;

  return Object.assign(retrying, client);
}

export const DB_QUERY_DEADLINE_MS = 10_000;
export const DB_BACKGROUND_DEADLINE_MS = 30_000;

export function neonWithDeadline(url: string, ms: number) {
  return neon(url, { fetchOptions: { get signal() { return AbortSignal.timeout(ms); } } });
}

export function isDeadline(error: unknown): boolean {
  const source = (error as { sourceError?: unknown } | null)?.sourceError ?? error;
  const name = typeof source === "object" && source !== null ? (source as { name?: unknown }).name : undefined;
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return name === "TimeoutError" || name === "AbortError" || code === "57014";
}

export function isTransient(error: unknown): boolean {
  const message = describe(error).toLowerCase();
  return (
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("timeout") ||
    message.includes("timed out") ||
    message.includes("econnreset") ||
    message.includes("socket") ||
    message.includes("connection terminated") ||
    message.includes("terminating connection") ||
    message.includes("the database system is starting up")
  );
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
