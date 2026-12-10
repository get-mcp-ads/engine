import { MEDIA_PLAN_LAUNCH_TOOLS, MEDIA_PLAN_TOOLS } from "./media-plan/tools";
import { SHEET_TOOLS } from "./sheet-tools";
import { ROTATION_TOOLS, ROTATION_WRITE_TOOLS } from "./rotation/tools";
import { MEDIA_TOOLS } from "./launcher/media-tools";
import { LAUNCHER_TOOLS } from "./launcher/schema";
import type { Plan, PlanFeature } from "@get-mcp-ads/db/plans";
import { OPEN_AD_PREVIEW_DEFINITION } from "./launcher/open-ad-preview";
import { OPEN_PRODUCT_SET_DEFINITION } from "./product-set";
import { BUSINESS_TOOLS } from "./business-schema";
import { REVIEW_TOOLS } from "./creative-review-schema";
import { WORKSPACE_TOOLS } from "./creative-workspace-schema";
import { CLIENT_MEMORY_TOOLS } from "./client-memory-tools";
import { PLAN_SHEET_TOOL_NAMES } from "./plan-sheets/tools";

export const DATA_TOOLS = new Set(SHEET_TOOLS.map(t=>t.name));

const CREATIVE_TOOLS = new Set([
  "get_creative_gallery",
  "get_creative_performance",
  "get_creative_trends",
  "get_creative_wall",
  "open_daily_trends",
  "show_creatives",
]);

const MEMORY_TOOLS = new Set<string>([
  ...BUSINESS_TOOLS.map((t) => t.name),
  ...REVIEW_TOOLS.map((t) => t.name),
  ...WORKSPACE_TOOLS.map((t) => t.name).filter((name) => !CREATIVE_TOOLS.has(name)),
]);

const CLIENT_MEMORY_TOOL_SET = new Set<string>([...CLIENT_MEMORY_TOOLS.map((t) => t.name), ...PLAN_SHEET_TOOL_NAMES]);

export function featureFor(name: string): PlanFeature | null {
  if (CLIENT_MEMORY_TOOL_SET.has(name)) return "clientMemory";
  if (CREATIVE_TOOLS.has(name)) return "creatives";
  if (MEMORY_TOOLS.has(name)) return "memory";
  return null;
}

export const LAUNCHER_ACCESS_TOOLS = new Set([...LAUNCHER_TOOLS, OPEN_AD_PREVIEW_DEFINITION, OPEN_PRODUCT_SET_DEFINITION, ...MEDIA_TOOLS, ...MEDIA_PLAN_TOOLS, ...ROTATION_TOOLS].map(t=>t.name));
export function toolAllowed(_name: string, _plan: Plan): boolean {
  return true;
}
