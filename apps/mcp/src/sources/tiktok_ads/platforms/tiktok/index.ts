import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TikTokConfig } from "../../config.js";
import { registerTikTokTools } from "./tools.js";
import { registerTikTokResources } from "./resources.js";
import { logger } from "../../core/logger.js";

export function registerTikTok(server: McpServer, config: TikTokConfig): void {
  logger.info("tiktok", "Registering TikTok Ads platform (30 tools, 5 resources)");
  registerTikTokTools(server, config);
  registerTikTokResources(server);
}
