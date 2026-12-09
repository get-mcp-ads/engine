import { builtOnce, zodToJsonSchema } from "./json-schema";
import {
  alertToolSchemas,
  ALERT_KINDS,
  ALERT_SOURCES,
  metricAlertSchema,
  namingAlertSchema,
  destinationsAlertSchema,
} from "@get-mcp-ads/data/alerts";
import type { Sql } from "./db";
import type { BoundAccount } from "./types";
export { alertToolSchemas };
const descriptions: Record<keyof typeof alertToolSchemas, string> = {
  get_alert_options:
    "Available on Team and Enterprise; active-rule quotas are shared across the subscription. Discover Meta, Google Ads, TikTok, Pinterest, Microsoft Advertising, X Ads, Apple Search Ads, RTB House, Reddit and Snapchat Ads alert capabilities, selected accounts, limits and recipient. Native hourly monitoring runs on Get MCP Ads after the conversation closes. No host task is needed. Supports account, campaign, ad and adset (Meta) / ad_group (sources with native groups) levels; RTB House uses account/campaign/creative without ad_group, a selected entity or all_active entities with spend. One rule can monitor many ads independently and uses one quota slot. Optional parent IDs and breakdowns narrow/segment the scope. Google product catalogue alerts support SKU, brand, category, product type and custom labels through shopping_performance_view. Besides metric thresholds, kind naming runs a scheduled naming audit. Also returns the workspace's Slack and Teams channels, masked. Use prepare_alert to preview an exact rule.",
  prepare_alert:
    "Prepare a source-specific advertising alert draft with a live preview. Use a UUID request_id for retries. config.kind naming or destinations selects a scheduled naming or landing page audit with its own fields (get_alert_options kinds); without kind it is a metric threshold. Translate cost/spend to spend. Meta CPA means spend/purchases; Google CPA uses native conversions. On TikTok choose explicit app, website or Shop metrics. Select source with get_alert_options; retain its units and attribution. Percent changes compare the selected 3/7/14/30 complete-day window with the preceding equally long window. min_spend applies to each entity or segment separately. Do not invent thresholds or purchase events: use get_alert_options and resolve ambiguities. Present the returned summary, attribution, period, preview and email recipient before activation. No emails or advertising changes occur during preparation.",
  update_alert:
    "Modify an existing advertising alert in place: same ID, history and quota slot. Read open_alert first, use its current revision and full config, and preserve fields the user did not ask to change. A precise user edit request authorizes preview_only=false; default preview_only=true only previews without saving. No extra confirmation is needed for an unambiguous edit. Active stays active, paused stays paused, draft stays draft. Archived alerts cannot be edited. Reuse the UUID request_id for retries, including after a lost response. Never create/archive a replacement for an edit; prepare a separate alert only when explicitly asked to duplicate. Returns before/after changes and live preview. No advertising mutations.",
  open_alert:
    "Read an alert, its exact revision, latest checks, incidents and email status. No source extraction and no advertising changes.",
  start_alert:
    "Activate the exact reviewed alert revision with confirm=true when the user requests activation. The backend checks on the kind's cadence (metric hourly, naming and destinations audits daily or weekly) and emails the alert creator and its recipients on incident opening/resolution, also posting to Slack or Teams when the rule lists them. Repeated calls do not duplicate a schedule. Monitoring never pauses or changes advertising entities.",
  list_alerts:
    "List your Meta, Google Ads, TikTok, Pinterest, Microsoft Advertising, X Ads, Apple Search Ads, RTB House, Reddit and Snapchat Ads alerts in the current workspace, including state, next check and latest observation. No source extraction.",
  manage_alert_channel:
    "Set, test or remove the workspace's Slack or Teams channel for alerts (administrators; confirm=true after the person asks). set stores an incoming webhook encrypted (hooks.slack.com, Teams Workflows on logic.azure.com or environment.api.powerplatform.com only); only a masked form is returned. test posts one message. Rules opt in with channels.",
  manage_alert:
    "Pause, resume, archive or request one check of an active alert. Use update_alert to modify its conditions or name without replacing it. Use its current revision and a UUID request_id. Resume restarts monitoring only; it never changes an advertising campaign. Archive preserves incident history. No advertising mutations.",
};
type JsonObject = { type?: string; properties?: Record<string, Record<string, unknown>>; required?: string[]; [key: string]: unknown };
function configJsonSchema(): JsonObject {
  const metric = zodToJsonSchema(metricAlertSchema, { $refStrategy: "none" }) as JsonObject;
  const properties: Record<string, Record<string, unknown>> = { ...(metric.properties ?? {}) };
  const sources = new Set<string>(ALERT_SOURCES);
  for (const schema of [namingAlertSchema, destinationsAlertSchema]) {
    const kind = zodToJsonSchema(schema, { $refStrategy: "none" }) as JsonObject;
    for (const [key, value] of Object.entries(kind.properties ?? {})) {
      if (key === "source") for (const v of (value.enum as string[] | undefined) ?? []) sources.add(v);
      else if (key !== "kind" && !(key in properties)) properties[key] = value;
    }
  }
  properties.kind = { type: "string", enum: [...ALERT_KINDS], description: "Omit for a metric threshold. Each kind's fields: get_alert_options kinds." };
  properties.source = { ...properties.source, enum: [...sources] };
  return { ...metric, properties, required: ["name", "account_id"] };
}
function inputSchemaOf(name: string, schema: Parameters<typeof zodToJsonSchema>[0]) {
  const json = zodToJsonSchema(schema, { $refStrategy: "none" }) as JsonObject;
  if ((name === "prepare_alert" || name === "update_alert") && json.properties?.config)
    json.properties = { ...json.properties, config: configJsonSchema() };
  return json;
}
const HOST_ALERT_DESCRIPTIONS: Record<string, string> = {
  get_alert_options:
    "Available on Team and Enterprise; active-rule quotas are shared across the subscription. Discover Meta, Google Ads, TikTok, Pinterest, Microsoft Advertising, X Ads, Apple Search Ads, RTB House, Reddit and Snapchat Ads alert capabilities, selected accounts, limits and recipient. Native hourly monitoring runs on Get MCP Ads after the conversation closes. No host task is needed. Supports account, campaign, ad and adset (Meta) / ad_group (sources with native groups) levels; RTB House uses account/campaign/creative without ad_group, a selected entity or all_active entities with spend. One rule can monitor many ads independently and uses one quota slot. Optional parent IDs and breakdowns narrow/segment the scope. Google product catalogue alerts support SKU, brand, category, product type and custom labels through shopping_performance_view. Use prepare_alert to preview an exact rule.",
  prepare_alert:
    "Prepare a source-specific advertising alert draft with a live preview. Use a UUID request_id for retries. Translate cost/spend to spend. Meta CPA means spend/purchases; Google CPA uses native conversions. On TikTok choose explicit app, website or Shop metrics. Select source with get_alert_options; retain its units and attribution. Percent changes compare the selected 3/7/14/30 complete-day window with the preceding equally long window. min_spend applies to each entity or segment separately. Do not invent thresholds or purchase events: use get_alert_options and resolve ambiguities. Present the returned summary, attribution, period, preview and email recipient before activation. No emails or advertising changes occur during preparation.",
  start_alert:
    "Activate the exact reviewed alert revision with confirm=true when the user requests activation. The backend checks hourly and emails the alert creator and its recipients on incident opening/resolution. Repeated calls do not duplicate a schedule. Monitoring never pauses or changes advertising entities.",
};
let hostConfig: JsonObject | null = null;
export function hostAlertTool<T extends { name: string; description?: string; inputSchema?: unknown }>(tool: T): T {
  if (!Object.hasOwn(alertToolSchemas, tool.name)) return tool;
  const description = HOST_ALERT_DESCRIPTIONS[tool.name] ?? tool.description;
  const schema = tool.inputSchema as JsonObject | undefined;
  if (!schema?.properties?.config || (tool.name !== "prepare_alert" && tool.name !== "update_alert")) return { ...tool, description };
  if (!hostConfig) {
    const metric = zodToJsonSchema(metricAlertSchema, { $refStrategy: "none" }) as JsonObject;
    const { kind: _kind, channels: _channels, ...properties } = metric.properties ?? {};
    hostConfig = { ...metric, properties };
  }
  return { ...tool, description, inputSchema: { ...schema, properties: { ...schema.properties, config: hostConfig } } };
}
export const ALERT_TOOLS = Object.entries(alertToolSchemas).map(
  ([name, schema]) => ({
    name,
    description: descriptions[name as keyof typeof descriptions],
    get inputSchema() { return builtOnce(this, () => inputSchemaOf(name, schema)); },
    annotations: {
      readOnlyHint: ["get_alert_options", "open_alert", "list_alerts"].includes(
        name,
      ),
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: [
        "prepare_alert",
        "update_alert",
        "start_alert",
        "manage_alert",
        "manage_alert_channel",
      ].includes(name),
    },
  }),
);
export async function canUseAlerts(
  sql: Sql | null,
  account: BoundAccount,
  only?: string,
) {
  if (
    !sql ||
    account.dev ||
    (only && !(ALERT_SOURCES as readonly string[]).includes(only))
  )
    return false;
  const [row] =
    await sql`SELECT m.user_id FROM orgs o JOIN memberships m ON m.org_id=o.id
    JOIN users u ON u.id=m.user_id WHERE o.id=${account.orgId}::uuid
    AND u.clerk_user_id=${account.clerkUserId} AND m.role IN ('owner','admin')`;
  return typeof row?.user_id === "string";
}
