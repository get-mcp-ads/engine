import { dataSourceEnabled } from "@get-mcp-ads/data/source-availability";
import { CAPABILITY_INSTRUCTIONS, CORE_TOOLS, gatewayCatalogue } from "./gateway";
import { resourcesOf } from "./registry";
import type { Env } from "./types";
import { EVENT_DEFINITIONS } from "./events";
import { SETTINGS_CAPABILITY } from "./plugin-settings";

export function serverCard(serverInfo: Record<string, unknown>, env: Env = {}) {
  const catalogue = gatewayCatalogue().filter((tool) =>
    dataSourceEnabled(tool.platform, env) &&
    !["reddit_ads", "bing_ads"].includes(tool.platform) &&
    (tool.platform !== "amazon_ads" || env.ADS_AMAZON_MCP_ENABLED === "true") &&
    !(tool.platform === "meta_ads" && tool.write && env.ADS_META_READ_ONLY === "true"));
  const platforms = [...new Set(catalogue.map((tool) => tool.platform))];
  return {
    serverInfo,
    authentication: { required: true, schemes: ["oauth2"] },
    instructions: CAPABILITY_INSTRUCTIONS + "This card is the public capability catalogue. Actual access depends on connected platforms, selected accounts and provider permissions. Advanced tools are called through describe_tool, then run_tool (reads) or run_write_tool (changes). Writes preview by default and require explicit confirmation to apply.",
    tools: catalogue.map(({ name, description, inputSchema, outputSchema, annotations, platform, write }) => ({
      name, description, inputSchema, outputSchema, annotations,
      _meta: { "com.getmcpads/discovery": {
        platform, requiresConnection: platform !== "gateway", mayRequirePaidPlan: false,
        starterTool: platform === "gateway" || CORE_TOOLS[platform].includes(name),
      } },
    })),
    resources: platforms.flatMap((platform) => platform === "gateway" ? [] :
      resourcesOf(platform).map(({ name, uri }) => ({ name, uri, description: `${platform} reference: ${name}. Read after connecting this platform.` }))),
    prompts: [],
    protocol: { versions: ["2026-07-28", "2025-06-18", "2025-03-26"] },
    events: EVENT_DEFINITIONS.map(({ name, description, delivery, inputSchema, payloadSchema }) => ({ name, description, delivery, inputSchema, payloadSchema })),
    extensions: { "io.modelcontextprotocol/ui": {}, "openai/settings": SETTINGS_CAPABILITY },
  };
}
