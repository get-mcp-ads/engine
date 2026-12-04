import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GSCConfig } from "../../config.js";
import { registerGSCTools } from "./tools.js";
import { registerGSCResources } from "./resources.js";
import { logger } from "../../core/logger.js";

export function registerGSC(server: McpServer, config: GSCConfig): void {
  logger.info("gsc", "Registering Google Search Console platform (18 tools, 7 resources)");
  registerGSCTools(server, config);
  registerGSCResources(server);
}
