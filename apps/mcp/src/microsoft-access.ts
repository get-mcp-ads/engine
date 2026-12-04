import type { ConnectionRecord } from "./credentials";
import type { Env } from "./types";

export function microsoftAvailable(env: Env, orgId: string, connection?: ConnectionRecord): boolean {
  if (env.ADS_BING_MCP_ENABLED !== "true") return false;
  const environment = connection?.metadata?.environment;
  if (environment === "production") return true;
  return environment === "sandbox" && connection?.metadata?.privatePreview === true &&
    (env.ADS_BING_ALLOWED_ORG_IDS ?? "").split(",").map(s => s.trim()).includes(orgId);
}
export function microsoftWriteDisabled(env: Env, connection?: ConnectionRecord): boolean {
  return connection?.metadata?.environment === "production" && env.ADS_BING_PRODUCTION_WRITES_ENABLED !== "true";
}
