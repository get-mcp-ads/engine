import { createHttpDb, createNodeDb } from "@get-mcp-ads/db/client";

let cached: ReturnType<typeof createHttpDb> | null = null;

function isNeon(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith(".neon.tech");
  } catch {
    return false;
  }
}

export function databaseDriver(url: string, configured = process.env.DB_DRIVER): "pg" | "neon" {
  const value = configured?.trim().toLowerCase();
  if (value === "pg" || value === "neon") return value;
  if (value) throw new Error(`Unsupported DB_DRIVER "${configured}". Use "pg" or "neon".`);
  return isNeon(url) ? "neon" : "pg";
}

export function db() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  cached ??= databaseDriver(url) === "pg"
    ? (createNodeDb(url) as unknown as ReturnType<typeof createHttpDb>)
    : createHttpDb(url);
  return cached;
}

export function hasDatabase(): boolean {
  return Boolean(process.env.DATABASE_URL);
}
