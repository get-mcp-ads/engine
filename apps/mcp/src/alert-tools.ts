import { zodToJsonSchema } from "./json-schema";
import { alertToolSchemas, ALERT_SOURCES } from "@get-mcp-ads/data/alerts";
import type { Sql } from "./db";
import type { BoundAccount } from "./types";
export { alertToolSchemas };
const descriptions: Record<keyof typeof alertToolSchemas, string> = {
  get_alert_options:
    "Available on Team and Enterprise; active-rule quotas are shared across the subscription. Discover Meta, Google Ads, TikTok, Pinterest, Microsoft Advertising, X Ads, Apple Search Ads, RTB House, Reddit and Snapchat Ads alert capabilities, selected accounts, limits and recipient. Native hourly monitoring runs on Get MCP Ads after the conversation closes. No host task is needed. Supports account, campaign, ad and adset (Meta) / ad_group (sources with native groups) levels; RTB House uses account/campaign/creative without ad_group, a selected entity or all_active entities with spend. One rule can monitor many ads independently and uses one quota slot. Optional parent IDs and breakdowns narrow/segment the scope. Google product catalogue alerts support SKU, brand, category, product type and custom labels through shopping_performance_view. Use prepare_alert to preview an exact rule.",
  prepare_alert:
    "Prepare a source-specific advertising alert draft with a live preview. Use a UUID request_id for retries. Translate cost/spend to spend. Meta CPA means spend/purchases; Google CPA uses native conversions. On TikTok choose explicit app, website or Shop metrics. Select source with get_alert_options; retain its units and attribution. Percent changes compare the selected 3/7/14/30 complete-day window with the preceding equally long window. min_spend applies to each entity or segment separately. Do not invent thresholds or purchase events: use get_alert_options and resolve ambiguities. Present the returned summary, attribution, period, preview and email recipient before activation. No emails or advertising changes occur during preparation.",
  update_alert:
    "Modify an existing advertising alert in place: same ID, history and quota slot. Read open_alert first, use its current revision and full config, and preserve fields the user did not ask to change. A precise user edit request authorizes preview_only=false; default preview_only=true only previews without saving. No extra confirmation is needed for an unambiguous edit. Active stays active, paused stays paused, draft stays draft. Archived alerts cannot be edited. Reuse the UUID request_id for retries, including after a lost response. Never create/archive a replacement for an edit; prepare a separate alert only when explicitly asked to duplicate. Returns before/after changes and live preview. No advertising mutations.",
  open_alert:
    "Read an alert, its exact revision, latest checks, incidents and email status. No source extraction and no advertising changes.",
  start_alert:
    "Activate the exact reviewed alert revision with confirm=true when the user requests activation. The backend checks hourly and emails the alert creator and its recipients on incident opening/resolution. Repeated calls do not duplicate a schedule. Monitoring never pauses or changes advertising entities.",
  list_alerts:
    "List your Meta, Google Ads, TikTok, Pinterest, Microsoft Advertising, X Ads, Apple Search Ads, RTB House, Reddit and Snapchat Ads alerts in the current workspace, including state, next check and latest observation. No source extraction.",
  manage_alert:
    "Pause, resume, archive or request one check of an active alert. Use update_alert to modify its conditions or name without replacing it. Use its current revision and a UUID request_id. Resume restarts monitoring only; it never changes an advertising campaign. Archive preserves incident history. No advertising mutations.",
};
export const ALERT_TOOLS = Object.entries(alertToolSchemas).map(
  ([name, schema]) => ({
    name,
    description: descriptions[name as keyof typeof descriptions],
    inputSchema: zodToJsonSchema(schema, { $refStrategy: "none" }),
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
