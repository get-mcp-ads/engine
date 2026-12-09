import { afterResponse } from "./after-response";
import { pooledRateScope, sourceUsageScope } from "@get-mcp-ads/db/rate-policy";
import type { Sql } from "./db";
import { estimatedCost, windowStart } from "./limits";
import type { PlatformKey } from "./registry";
import type { BoundAccount } from "./types";

export function hasMetaReadRateExemption(
  configured: string | undefined,
  account: Pick<BoundAccount, "orgId" | "clerkUserId" | "dev">,
  platform: PlatformKey,
  readOnly: boolean,
): boolean {
  if (!configured || account.dev || platform !== "meta_ads" || !readOnly) return false;
  try {
    const entries: unknown = JSON.parse(configured);
    return Array.isArray(entries) && entries.some(entry =>
      entry && typeof entry === "object"
      && typeof entry.orgId === "string" && entry.orgId === account.orgId
      && typeof entry.clerkUserId === "string" && entry.clerkUserId === account.clerkUserId);
  } catch { return false; }
}

export type RateResult = { ok: true } | { ok: false; error: string; retryAt: string };

type Window = "minute" | "hour" | "day";
const seconds = { minute: 60, hour: 3600, day: 86400 };

export async function reserveRate(
  sql: Sql,
  platform: PlatformKey,
  orgId: string,
  tool: string,
  _args: Record<string, unknown>,
  _accountParam: string,
  now = new Date(),
  _options: { tenantExempt?: boolean } = {},
): Promise<RateResult> {
  const cost = estimatedCost(tool);
  await afterResponse(Promise.all([pooledRateScope(orgId), sourceUsageScope(orgId, platform)].map((scope) => sql`
      INSERT INTO rate_windows (scope, window_start, units)
      VALUES (${scope}, ${windowStart("hour", now)}, ${cost})
      ON CONFLICT (scope, window_start) DO UPDATE SET units = rate_windows.units + ${cost}
    `.catch(() => undefined))));
  return { ok: true };
}
