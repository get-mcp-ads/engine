import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PinterestConfig } from "../../config.js";
import { registerPinterestTools } from "./tools.js";
import { registerPinterestSurfaceTools } from "./surface-tools.js";
import { registerPinterestAdPreviewTool } from "./ad-preview.js";
import { registerPinterestResources } from "./resources.js";
import { logger } from "../../core/logger.js";

export function registerPinterest(server: McpServer, config: PinterestConfig): void {
  logger.info("pinterest", "Registering Pinterest Ads platform (27 tools, 7 resources)");
  registerPinterestTools(server, config);
  registerPinterestSurfaceTools(server, config);
  registerPinterestAdPreviewTool(server, config);
  registerPinterestResources(server);
}
