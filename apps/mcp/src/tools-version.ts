import { RESULT_SCHEMA } from "./tool-quality";
import { PLANS, type Plan } from "@get-mcp-ads/db/plans";
import { sheetAppUri } from "./sheet-app";
import { dailyTrendsAppUri } from "./daily-trends-app";
import { mediaPlanAppUri } from "./media-plan/app";
import { businessAppUri } from "./business-app";
import { creativeAppUri } from "./creative-app";
import { launcherAppUri } from "./launcher/app";
import { SOURCE_APP_RESOURCE } from "./launcher/source-app";
import { fingerprint } from "./fingerprint";
import { type PlatformKey } from "./registry";
import { gatewayCatalogue } from "./gateway";
import type { Env } from "./types";
import { ALERT_TOOLS } from "./alert-tools";
import GENERATED from "./generated/catalogue-version.json";

let cached: string | null = null;

export function catalogueVersion(): string {
  return (cached ??= (GENERATED as { version?: string }).version || computeCatalogueVersion());
}

export function computeCatalogueVersion(): string {
  const surface = [...gatewayCatalogue(), ...ALERT_TOOLS.map(tool => ({ ...tool, platform: "gateway", outputSchema: RESULT_SCHEMA }))]
    .map((tool) => `${tool.platform}\u0000${tool.name}\u0000${tool.description}\u0000${JSON.stringify([tool.inputSchema, tool.annotations, tool.outputSchema])}`)
    .sort()
    .join("\u0001");
  return fingerprint(`${surface}|${creativeAppUri()}|${businessAppUri()}|${sheetAppUri()}|${dailyTrendsAppUri()}|${mediaPlanAppUri()}|${launcherAppUri()}|${SOURCE_APP_RESOURCE.uri}`);
}

export function toolsVersion(plan: Plan, connected: PlatformKey[], only?: PlatformKey, env: Env = {}): string {
  const scope = [...new Set(connected)].filter((p) => !only || p === only).sort().join(",");
  const writes = PLANS[plan].writes ? "w" : "r";
  const metaReadOnly = env.ADS_META_READ_ONLY === "true" && connected.includes("meta_ads") && (!only || only === "meta_ads");
  return `${catalogueVersion()}.${fingerprint(`${writes}|${scope}|${only ?? "all"}${metaReadOnly ? "|meta-read-only" : ""}`)}`;
}
