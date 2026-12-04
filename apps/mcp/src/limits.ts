import type { PlatformKey } from "./registry";
import { PLATFORM_RATE_LIMITS, type PlatformLimits } from "@get-mcp-ads/db/rate-policy";
export type { PlatformLimits } from "@get-mcp-ads/db/rate-policy";
export const PLATFORM_LIMITS: Record<PlatformKey, PlatformLimits> = PLATFORM_RATE_LIMITS;

export function estimatedCost(tool: string): number {
  if (/^rtb_house_update_/.test(tool)) return 4;
  if (/_health_check$/.test(tool)) return 4;
  if (/_(run|batch_run)_[a-z_]*report/.test(tool)) return 5;
  if (/_get_insights$|_query_search_analytics$|_run_report$/.test(tool)) return 5;
  if (/_(detect|cluster|monitor|find)_/.test(tool)) return 6;
  if (/^list_accounts$|_list_[a-z_]+$/.test(tool)) return 1;
  return 2;
}

export function windowStart(unit: "minute" | "hour" | "day", now = new Date()): number {
  const ms = now.getTime();
  const size = unit === "minute" ? 60_000 : unit === "hour" ? 3_600_000 : 86_400_000;
  return Math.floor(ms / size) * (size / 1000);
}
