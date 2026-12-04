import { userInfo } from "node:os";
import { neon, Pool } from "@neondatabase/serverless";
import { drizzle as drizzleHttp } from "drizzle-orm/neon-http";
import { drizzle as drizzleWs } from "drizzle-orm/neon-serverless";
import { drizzle as drizzleNode } from "drizzle-orm/node-postgres";
import { Pool as PgPool } from "pg";
import * as schema from "./schema";

export type DbHttp = ReturnType<typeof createHttpDb>;
export type DbWs = ReturnType<typeof createWsDb>;

export function createHttpDb(databaseUrl: string) {
  const sql = neon(databaseUrl);
  return drizzleHttp({ client: sql, schema });
}

export function createNodeDb(databaseUrl: string) {
  const url = new URL(databaseUrl);
  const pool = new PgPool({
    host: url.hostname,
    port: url.port ? Number(url.port) : 5432,
    database: decodeURIComponent(url.pathname.replace(/^\//, "")) || undefined,
    user: url.username ? decodeURIComponent(url.username) : userInfo().username,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    ssl: url.searchParams.get("sslmode") === "require" ? { rejectUnauthorized: false } : false,
  });
  return drizzleNode({ client: pool, schema });
}

export function createWsDb(databaseUrl: string) {
  const pool = new Pool({ connectionString: databaseUrl });
  return drizzleWs({ client: pool, schema });
}
