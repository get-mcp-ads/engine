import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { MetaConfig } from "../../config/types.js";
import { registerMetaTools } from "./tools.js";
import { registerMetaResources } from "./resources.js";
import { logger } from "../../core/logger.js";

export function registerMeta(server: McpServer, config: MetaConfig): void {
  logger.info("meta", "Registering Meta Ads platform (29 tools, 7 resources)");
  registerMetaTools(server, config);
  registerMetaResources(server);
}
