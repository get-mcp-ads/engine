import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import type { Env } from "./types";
import { pgSql, usesPostgresDriver } from "./pg-sql";

export type Sql = NeonQueryFunction<false, false>;

export function sqlFor(env: Env): Sql | null {
  if (env.GMA_RELEASE_MAINTENANCE === "1") throw new Error("RELEASE_MAINTENANCE");
  if (!env.DATABASE_URL) return null;
  const client = usesPostgresDriver(env.DATABASE_URL, env.DB_DRIVER)
    ? (pgSql(env.DATABASE_URL) as unknown as Sql)
    : neon(env.DATABASE_URL);

  const retrying = (async (...args: Parameters<Sql>) => {
    try {
      return await (client as (...a: Parameters<Sql>) => Promise<unknown>)(...args);
    } catch (error) {
      if (!isTransient(error)) throw error;
      console.warn("[db] retrying after transient failure", describe(error));
      await new Promise((resolve) => setTimeout(resolve, 150));
      return (client as (...a: Parameters<Sql>) => Promise<unknown>)(...args);
    }
  }) as unknown as Sql;

  return Object.assign(retrying, client);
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
