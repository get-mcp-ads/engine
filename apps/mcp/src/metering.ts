import { periodEnd, periodStart, type Plan } from "@get-mcp-ads/db/plans";
import type { Sql } from "./db";

export function periodKey(orgCreatedAt: string | Date, now = new Date()): number {
  const created = orgCreatedAt instanceof Date ? orgCreatedAt : new Date(orgCreatedAt);
  const start = periodStart(Number.isNaN(created.getTime()) ? new Date(0) : created, now);
  return (
    start.getUTCFullYear() * 10_000 + (start.getUTCMonth() + 1) * 100 + start.getUTCDate()
  );
}

export async function usageSummary(sql: Sql, orgId: string, _plan: Plan, orgCreatedAt: string | Date, now = new Date()) {
  const created = orgCreatedAt instanceof Date ? orgCreatedAt : new Date(orgCreatedAt);
  const resetsOn = periodEnd(Number.isNaN(created.getTime()) ? new Date(0) : created, now).toISOString().slice(0, 10);
  const [usage] = await sql`SELECT calls FROM usage_monthly WHERE org_id = ${orgId} AND period_start = ${periodKey(orgCreatedAt, now)}` as { calls: number }[];
  return { calls: usage?.calls ?? 0, limit: null, resetsOn };
}
