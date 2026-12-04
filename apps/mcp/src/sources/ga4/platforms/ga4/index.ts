import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GA4Config } from "../../config.js";
import { registerGA4Tools } from "./tools.js";
import { registerGA4Resources } from "./resources.js";
import { logger } from "../../core/logger.js";

export function registerGA4(server: McpServer, config: GA4Config): void {
  logger.info("ga4", "Registering GA4 platform (27 tools, 6 resources)");
  registerGA4Tools(server, config);
  registerGA4Resources(server);
}
