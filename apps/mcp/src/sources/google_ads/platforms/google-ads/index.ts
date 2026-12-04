import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GoogleAdsConfig } from "../../config.js";
import { registerGoogleAdsTools } from "./tools.js";
import { registerGoogleAdsResources } from "./resources.js";
import { logger } from "../../core/logger.js";

export function registerGoogleAds(server: McpServer, config: GoogleAdsConfig): void {
  logger.info("google-ads", "Registering Google Ads platform (34 tools, 5 resources)");
  registerGoogleAdsTools(server, config);
  registerGoogleAdsResources(server);
}
