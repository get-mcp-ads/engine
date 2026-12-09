import { z } from "zod";
import { zodToJsonSchema } from "./json-schema";
import { adjustOptionsSchema } from "@get-mcp-ads/data/adjust";
import { appsFlyerOptionsSchema } from "@get-mcp-ads/data/appsflyer";
import { previousPeriod } from "./creative-trends";
import { changeHistory } from "./change-history";
import { changeWorkspace, type WorkspaceChange } from "./plugin-account";
import { accountEntities, DRILL_PLATFORMS, entityFilters } from "./entity-drilldown";
import type { ClientSupport } from "./client";
import { accountSnapshot, breakdownOptions, cockpitSnapshot, COCKPIT_ROUTES, connectionStatus, isPlatformKey, platformLogo, PLATFORM_LABELS, SNAPSHOT_PLATFORMS, type InventoryWorkspace } from "./cockpit";
import { cockpitAppUri } from "./cockpit-app";
import { COCKPIT_ICON_SVG, PANEL_ICON_SVG } from "./cockpit-icons";
import type { ToolCall } from "./creative-performance";
import type { Sql } from "./db";
import { MENTION_TOOL, searchMentions } from "./mentions";
import { canElicitForm, canUseOpenAIForms } from "./modern";
import { canManageSources, connectLink, disconnectSource, inviteTeammate, isSourcePlatform, memberRole, pickRepair, selectAccounts, sourceScope, sourcesOverview, teamOverview } from "./plugin-account";
import { changeCampaigns } from "./campaign-actions";
import { conventionsOf } from "./launcher/settings";
import { PLANS } from "@get-mcp-ads/db/plans";
import { formResponse, inputRequired, openRequestState, sealRequestState, type InputRequired } from "./mrtr";
import {
  PERIODS, readPluginSettings, resolvePeriod, settingsReadResult, settingsValues, SETTINGS_READ_TOOL, SETTINGS_UPDATE_TOOL,
  SettingsError, updatePluginSettings, type PeriodKey,
} from "./plugin-settings";
import type { PlatformKey } from "./registry";
import type { BoundAccount, Env } from "./types";

type Row = Record<string, unknown>;
type Content = {
  content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  isError?: boolean;
  structuredContent?: Row;
  _meta?: Row;
};
export type ChatgptToolResult = Content | (InputRequired & { content: [] });

export type ChatgptDeps = {
  sql: Sql | null;
  account: BoundAccount;
  env: Env;
  client: ClientSupport;
  inventory: () => Promise<InventoryWorkspace[]>;
  call: (workspaceId: string) => ToolCall;
  modelTools?: () => Promise<Set<string>>;
};

const iconData = (svg: string) => ({ src: `data:image/svg+xml,${encodeURIComponent(svg)}`, mimeType: "image/svg+xml", sizes: ["any"] });
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const PERIOD_KEYS = Object.keys(PERIODS) as PeriodKey[];
const CHANGE_ITEM_PROPERTIES = {
  platform: { type: "string", enum: ["meta_ads", "google_ads", "tiktok_ads", "pinterest_ads", "snapchat_ads", "linkedin_ads", "reddit_ads", "x_ads", "apple_ads", "amazon_ads", "bing_ads", "openai_ads"], description: "Advertising platform." },
  account_id: { type: "string", description: "Selected ad account ID." },
  level: { type: "string", enum: ["campaign", "adset", "ad"], description: "campaign, adset (Meta ad sets; Google, TikTok, Pinterest ad groups), or ad (pause and activate only; Meta, TikTok, Pinterest)." },
  ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 20, description: "Campaign or ad set IDs to change." },
  names: { type: "object", additionalProperties: { type: "string" }, description: "Optional display names by ID, shown in the preview." },
  action: { type: "string", enum: ["pause", "activate", "set_daily_budget", "rename"], description: "The change to make." },
  new_names: { type: "object", additionalProperties: { type: "string" }, description: "For rename: the new name of each ID. Pass the current names in names, so the preview shows before and after." },
  rename_details: { type: "object", additionalProperties: { type: "object", additionalProperties: { type: "string" } }, description: "For rename, by ID: Microsoft Advertising campaignType (and campaignId for an ad group), Amazon adProduct." },
  daily_budget: { type: "number", description: "New daily budget in the account currency (major units), for set_daily_budget." },
  currency: { type: "string", description: "Account currency (ISO code), required by Meta budgets." },
} as const;
const CHANGE_ITEM_BRIEF = Object.fromEntries(Object.entries(CHANGE_ITEM_PROPERTIES).map(([key, { description: _, ...rest }]) => [key, rest]));

const ANY_RESULT = { type: "object", additionalProperties: true };

const cockpitArgs = z.object({
  workspace_id: z.string().max(100).optional(),
  view: z.enum(COCKPIT_ROUTES).optional(),
  period: z.enum(PERIOD_KEYS as [PeriodKey, ...PeriodKey[]]).optional(),
}).strict();
const panelArgs = cockpitArgs.extend({
  platform: z.string().max(40).optional(),
  account_id: z.string().max(300).optional(),
}).strict();
const snapshotArgs = z.object({
  workspace_id: z.string().max(100).optional(),
  platform: z.string().max(40),
  account_id: z.string().min(1).max(300),
  period: z.enum(PERIOD_KEYS as [PeriodKey, ...PeriodKey[]]).optional(),
  since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dimension: z.string().regex(/^[A-Za-z0-9_:]+$/).max(120).optional(),
  adjust_options: adjustOptionsSchema.optional(),
  appsflyer_options: appsFlyerOptionsSchema.optional(),
}).strict();
const uuidArg = z.string().guid();
const clientsArgs = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(100) }).strict(),
  z.object({ action: z.literal("rename"), workspace_id: uuidArg, name: z.string().trim().min(1).max(100) }).strict(),
  z.object({ action: z.literal("archive"), workspace_id: uuidArg }).strict(),
  z.object({ action: z.literal("move_accounts"), workspace_id: uuidArg, accounts: z.array(z.object({ platform: z.string().min(1).max(60), account_id: z.string().min(1).max(300), from_workspace_id: uuidArg }).strict()).min(1).max(100) }).strict(),
  z.object({ action: z.literal("grant"), workspace_id: uuidArg, user_id: uuidArg, permission: z.enum(["none", "read", "write"]) }).strict(),
]);
const historyArgs = z.object({
  workspace_id: z.string().max(100).optional(), platform: z.string().max(40).optional(), account_id: z.string().max(300).optional(),
  limit: z.number().int().min(1).max(50).optional(), cursor: z.string().max(120).optional(),
}).strict();
const breakdownArgs = z.object({ workspace_id: z.string().max(100).optional(), platform: z.string().max(40), account_id: z.string().min(1).max(300) }).strict();
const entitiesArgs = snapshotArgs.extend({
  platform: z.enum(DRILL_PLATFORMS),
  ...entityFilters,
}).strict();
const chooseAccountArgs = z.object({
  platform: z.string().max(40).optional(),
  purpose: z.string().max(200).optional(),
  workspace_id: z.string().max(100).optional(),
}).strict();
const MEDIA_PLATFORMS = ["meta_ads", "tiktok_ads", "google_ads", "snapchat_ads"] as const;
const chooseCreativesArgs = z.object({
  workspace_id: z.string().max(100).optional(),
  platform: z.enum(MEDIA_PLATFORMS),
  account_id: z.string().min(1).max(300),
  kind: z.enum(["image", "video"]).default("image"),
  max_select: z.number().int().min(1).max(10).default(10),
  purpose: z.string().max(200).optional(),
}).strict();

const cockpitInputSchema = {
  type: "object",
  properties: {
    workspace_id: { type: "string", description: "Client workspace to open. Omit to use the default client from the plugin settings." },
    view: { type: "string", enum: [...COCKPIT_ROUTES], description: "Section to open. Omit for the overview." },
    period: { type: "string", enum: PERIOD_KEYS, description: "Reporting period. Omit to use the default period from the plugin settings." },
  },
  additionalProperties: false,
};

export const CHATGPT_TOOL_DEFINITIONS = [
  {
    name: "open_ads_cockpit",
    title: "Ads cockpit",
    description:
      "Open the Get MCP Ads cockpit: every client workspace and selected ad account, triggered alerts, ChatGPT automations, campaign launches, Sheets exports and saved reviews in one place, with per-account performance loaded on demand. " +
      "Use when the person asks to see their accounts, clients or overall ads status, to compare their accounts' spend, results and cost per result, or to open the cockpit. Reads Get MCP Ads records; the app loads each account's figures from its platform, next to the previous period.",
    inputSchema: cockpitInputSchema,
    annotations: { title: "Ads cockpit", ...READ },
    outputSchema: ANY_RESULT,
    icons: [iconData(COCKPIT_ICON_SVG)],
    _meta: {
      ui: { resourceUri: "", visibility: ["model", "app"] },
      "openai/ui": {
        entrypoints: [
          { type: "global" },
          { type: "settings", searchTerms: ["ad accounts", "clients", "alerts", "automations", "cockpit"] },
        ],
        preferredModelDisplayMode: "fullscreen",
      },
      "openai/iconStyle": "monochrome",
      "openai/toolInvocation/invoking": "Opening the Ads cockpit",
      "openai/toolInvocation/invoked": "Ads cockpit ready",
    },
  },
  {
    name: "open_ads_panel",
    title: "Ads panel",
    description:
      "Open the Ads panel beside the conversation: one ad account's KPIs, campaigns and creatives that stay visible while chatting. Selecting rows or creatives shares them with ChatGPT as context. " +
      "Opened by the person from the conversation panel; pass platform and account_id to focus an account.",
    inputSchema: {
      ...cockpitInputSchema,
      properties: {
        ...cockpitInputSchema.properties,
        platform: { type: "string", description: "Source of the account to focus, for example meta_ads." },
        account_id: { type: "string", description: "Ad account to focus, from list_accounts." },
      },
    },
    annotations: { title: "Ads panel", ...READ },
    outputSchema: ANY_RESULT,
    icons: [iconData(PANEL_ICON_SVG)],
    _meta: {
      ui: { resourceUri: "", visibility: ["app"] },
      "openai/ui": { entrypoints: [{ type: "thread" }] },
      "openai/iconStyle": "monochrome",
      "openai/toolInvocation/invoking": "Opening the Ads panel",
      "openai/toolInvocation/invoked": "Ads panel ready",
    },
  },
  {
    name: "get_account_snapshot",
    title: "Account snapshot",
    description: "Native totals and breakdowns for one selected ad account, analytics property or Adjust application, with an equal-length comparison period. Used by the Ads cockpit and panel. Meta, Google Ads, TikTok, Pinterest, Google Analytics, Search Console and Adjust. Adjust retains native application currency and measurement settings.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", description: "Client workspace of the account." },
        platform: { type: "string", enum: SNAPSHOT_PLATFORMS, description: "Source of the account." },
        account_id: { type: "string", description: "Selected ad account, property or site." },
        period: { type: "string", enum: PERIOD_KEYS, description: "Reporting period. Omit to use the default period from the plugin settings." },
        since: { type: "string", description: "YYYY-MM-DD, with until, instead of period." },
        until: { type: "string", description: "YYYY-MM-DD, with since, instead of period." },
        dimension: { type: "string", description: "GA4 or Adjust: choose a breakdown from get_breakdown_options. Adjust supports os_name, network, campaign and country_code." },
        adjust_options: { ...zodToJsonSchema(adjustOptionsSchema, { $refStrategy: "none" }), description: "Adjust only. Explicit currency, UTC offset, attribution, OS, revenue and cohort settings." },
        appsflyer_options: { ...zodToJsonSchema(appsFlyerOptionsSchema, { $refStrategy: "none" }), description: "AppsFlyer only. Master currency, timezone and native reporting filters." },
      },
      required: ["platform", "account_id"],
      additionalProperties: false,
    },
    annotations: { title: "Account snapshot", ...READ, idempotentHint: true, openWorldHint: false },
    outputSchema: ANY_RESULT,
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "manage_clients",
    title: "Manage clients",
    description: "Create, rename or archive a client workspace, move ad accounts between clients, or set a Member's access to a client, with the dashboard's rules (Owners and Admins; creating clients and moving accounts out of the default workspace depend on the plan). Used by the Ads cockpit.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["create", "rename", "archive", "move_accounts", "grant"], description: "What to change." },
        workspace_id: { type: "string", description: "The client workspace (the target, for move_accounts)." },
        name: { type: "string", description: "Client name, for create and rename." },
        accounts: { type: "array", maxItems: 100, items: { type: "object", properties: { platform: { type: "string" }, account_id: { type: "string" }, from_workspace_id: { type: "string" } }, required: ["platform", "account_id", "from_workspace_id"], additionalProperties: false }, description: "Accounts to move, with the client they are in now." },
        user_id: { type: "string", description: "The Member, for grant." },
        permission: { type: "string", enum: ["none", "read", "write"], description: "The Member's access, for grant." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    annotations: { title: "Manage clients", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    outputSchema: ANY_RESULT,
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "get_change_history",
    title: "Change history",
    description: "What was changed in the organisation's ad accounts and Get MCP Ads, by whom and when, newest first: the web app's audit log. Owners and Admins only; kept 7, 30 or 365 days by plan. Used by the Ads cockpit's Activity.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", description: "Only this client workspace." },
        platform: { type: "string", description: "Only this source (Enterprise)." },
        account_id: { type: "string", description: "Only this account (Enterprise)." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Entries per page, default 20." },
        cursor: { type: "string", description: "nextCursor from the previous page." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Change history", ...READ, idempotentHint: true, openWorldHint: false },
    outputSchema: ANY_RESULT,
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "get_breakdown_options",
    title: "Breakdown options",
    description: "The breakdowns the Ads cockpit can show for one selected account. Adjust: operating system, network, campaign and country. Google Analytics: default/custom channel groups, source / medium, campaign, landing page, device and country.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", description: "Client workspace of the account." },
        platform: { type: "string", description: "Source of the account." },
        account_id: { type: "string", description: "Selected account or property." },
      },
      required: ["platform", "account_id"],
      additionalProperties: false,
    },
    annotations: { title: "Breakdown options", ...READ, idempotentHint: true, openWorldHint: false },
    outputSchema: ANY_RESULT,
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: "get_account_entities",
    title: "Campaigns, ad sets and ads",
    description: "One level of a selected ad account (campaigns, ad sets, ad groups or Performance Max asset groups, ads, or Google Shopping products, brands and product types) over a period, with the equal-length previous period and each row's parents. Used by the Ads cockpit's drill-down. Meta, Google Ads and TikTok.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", description: "Client workspace of the account." },
        platform: { type: "string", enum: [...DRILL_PLATFORMS], description: "Source of the account." },
        account_id: { type: "string", description: "Selected ad account." },
        level: { type: "string", enum: ["campaign", "adset", "ad", "product"], description: "campaign, adset (ad sets, ad groups, Performance Max asset groups), ad, or product (Google Shopping)." },
        group_by: { type: "string", enum: ["product", "brand", "category"], description: "Google Shopping only: product, brand or category (product type)." },
        campaign_ids: { type: "array", items: { type: "string" }, maxItems: 20, description: "Only children of these campaigns." },
        adset_ids: { type: "array", items: { type: "string" }, maxItems: 20, description: "Only ads of these ad sets or ad groups." },
        period: { type: "string", enum: PERIOD_KEYS, description: "Reporting period. Omit to use the default period from the plugin settings." },
        since: { type: "string", description: "YYYY-MM-DD, with until, instead of period." },
        until: { type: "string", description: "YYYY-MM-DD, with since, instead of period." },
      },
      required: ["platform", "account_id", "level"],
      additionalProperties: false,
    },
    annotations: { title: "Campaigns, ad sets and ads", ...READ, idempotentHint: true, openWorldHint: false },
    outputSchema: ANY_RESULT,
    _meta: { ui: { visibility: ["app"] } },
  },
  {
    name: SETTINGS_READ_TOOL,
    title: "Plugin settings",
    description: "Read the person's Get MCP Ads defaults: default client workspace, default reporting period, KPI focus and previous-period comparison. Apply them only when a request names no client or dates.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "Plugin settings", ...READ },
    outputSchema: {
      type: "object",
      properties: { schema: { type: "object" }, values: { type: "object" }, layout: { type: "array", items: { type: "object" } } },
      required: ["schema", "values"],
    },
  },
  {
    name: SETTINGS_UPDATE_TOOL,
    title: "Update plugin settings",
    description: "Change the person's Get MCP Ads defaults when they ask to: default client, default reporting period, KPI focus, previous-period comparison. Only the given settings change. Never changes advertising accounts.",
    inputSchema: {
      type: "object",
      properties: {
        set: {
          type: "object",
          description: "Only the settings to change.",
          properties: {
            default_workspace: { type: "string", description: "A client workspace name or ID, or \"Ask each time\"." },
            default_period: { type: "string", enum: Object.values(PERIODS), description: "Default reporting period." },
            kpi_focus: { type: "string", description: "One of the KPI focus labels returned by get_plugin_settings." },
            compare_previous: { type: "boolean", description: "Load the equal-length previous period next to each snapshot." },
          },
          minProperties: 1,
          additionalProperties: false,
        },
      },
      required: ["set"],
      additionalProperties: false,
    },
    annotations: { title: "Update plugin settings", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    outputSchema: { type: "object", properties: { values: { type: "object" } }, required: ["values"] },
  },
  {
    name: "get_sources",
    title: "Sources and accounts",
    description: "List the organisation's advertising and analytics sources: which are connected, which need reconnecting, each login of a platform (connections, for those who manage sources), every ad account each connection can reach, which accounts Get MCP Ads may use (ticked), and the plan's account count. Use before connect_source or select_ad_accounts, or when the person asks what is connected. No provider call.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "Sources and accounts", ...READ },
    outputSchema: ANY_RESULT,
    _meta: { "openai/toolInvocation/invoking": "Reading your sources", "openai/toolInvocation/invoked": "Sources ready" },
  },
  {
    name: "connect_source",
    title: "Connect a source",
    description: "Start connecting or reconnecting an advertising or analytics platform when the person asks. Returns a one-time link, valid 10 minutes, for this person only. Adjust opens the Get MCP Ads reporting-token form and application selector; OAuth sources open their consent flow. In the cockpit the app opens it; in conversation, provide the link. After authorization, call get_sources and select_ad_accounts. Owners and admins only.",
    inputSchema: {
      type: "object",
      properties: {
        platform: { type: "string", enum: ["meta_ads", "google_ads", "tiktok_ads", "pinterest_ads", "snapchat_ads", "linkedin_ads", "reddit_ads", "x_ads", "amazon_ads", "apple_ads", "bing_ads", "rtb_house", "ga4", "search_console", "adjust", "appsflyer", "openai_ads"], description: "Platform to connect." },
        reconnect: { type: "boolean", description: "True to repair this platform's connection that needs reconnecting. Without it, and without connection_id, the link adds another login to the platform." },
        connection_id: { type: "string", description: "One connection from get_sources (connections[].id) to reconnect, when the platform has several." },
        finish: { type: "string", enum: ["close"], description: "Only for an app that opens the link in a tab of its own and reads the result with get_sources: the tab then ends on a blank page that closes itself, instead of the return page." },
      },
      required: ["platform"],
      additionalProperties: false,
    },
    annotations: { title: "Connect a source", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    outputSchema: ANY_RESULT,
  },
  {
    name: "select_ad_accounts",
    title: "Choose ad accounts",
    description: "Set which ad accounts of one connected platform Get MCP Ads may reach, when the person chooses them. Replaces that platform's whole selection: pass every account to keep. Same rules as the dashboard (role, plan account count). It never buys anything; past the plan's count it explains what to untick. Owners and admins only. Nothing changes in the ad accounts themselves.",
    inputSchema: {
      type: "object",
      properties: {
        platform: { type: "string", description: "Connected platform, from get_sources." },
        account_ids: { type: "array", items: { type: "string" }, maxItems: 500, description: "Every account ID to keep reachable for this platform. An empty list unticks them all." },
        workspace_id: { type: "string", description: "Optional. The workspace the newly selected accounts belong to; accounts already selected keep theirs. Without it, new accounts go to the default workspace." },
      },
      required: ["platform", "account_ids"],
      additionalProperties: false,
    },
    annotations: { title: "Choose ad accounts", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    outputSchema: ANY_RESULT,
  },
  {
    name: "disconnect_source",
    title: "Disconnect a source",
    description: "Remove one login of a connected platform (connection_id from get_sources), or every login of it, when the person asks: the same as the dashboard's Disconnect. The stored credentials go, with the ad accounts ticked on them. Nothing is revoked at the platform itself; the person can remove the access in the platform's own settings. Confirm the platform and the login with the person before calling. Owners and admins only.",
    inputSchema: {
      type: "object",
      properties: {
        platform: { type: "string", enum: ["meta_ads", "google_ads", "tiktok_ads", "pinterest_ads", "snapchat_ads", "linkedin_ads", "reddit_ads", "x_ads", "amazon_ads", "apple_ads", "bing_ads", "rtb_house", "ga4", "search_console", "adjust", "appsflyer", "openai_ads"], description: "Platform to disconnect." },
        connection_id: { type: "string", description: "One connection from get_sources (connections[].id) to remove. Without it, every login of the platform is removed." },
      },
      required: ["platform"],
      additionalProperties: false,
    },
    annotations: { title: "Disconnect a source", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    outputSchema: ANY_RESULT,
  },
  {
    name: "change_campaigns",
    title: "Pause, activate or set budget",
    description: "Pause, reactivate or set the daily budget of up to 20 campaigns or ad sets, or pause and reactivate ads, of one selected account (Meta, Google Ads status only, TikTok, Pinterest), or rename campaigns, ad sets and ads on any ad platform (action rename with new_names; each new name is checked against the client's naming convention in the preview); several changes at once (a sheet's edits, several accounts of one workspace) go in changes, with one preview and one token. Always two calls: without confirm_token it only returns a preview and a confirm token; show it, and call again with the same arguments and confirm_token only after the person confirms. The token expires and is bound to these exact arguments.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", description: "Client workspace of the account." },
        platform: CHANGE_ITEM_PROPERTIES.platform,
        account_id: CHANGE_ITEM_PROPERTIES.account_id,
        level: CHANGE_ITEM_PROPERTIES.level,
        ids: CHANGE_ITEM_PROPERTIES.ids,
        names: CHANGE_ITEM_PROPERTIES.names,
        action: CHANGE_ITEM_PROPERTIES.action,
        new_names: CHANGE_ITEM_PROPERTIES.new_names,
        rename_details: CHANGE_ITEM_PROPERTIES.rename_details,
        daily_budget: CHANGE_ITEM_PROPERTIES.daily_budget,
        currency: CHANGE_ITEM_PROPERTIES.currency,
        changes: {
          type: "array",
          minItems: 1,
          maxItems: 12,
          description: "Several changes previewed and confirmed together, instead of the fields above: one entry per platform, account, level, action and value, with the same fields.",
          items: { type: "object", properties: CHANGE_ITEM_BRIEF, required: ["platform", "account_id", "level", "ids", "action"], additionalProperties: false },
        },
        reason: { type: "string", description: "Why, in the person's words, for the client journal." },
        confirm_token: { type: "string", description: "Token from the preview, only after the person confirmed it." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Pause, activate or set budget", readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    outputSchema: ANY_RESULT,
    _meta: { "openai/toolInvocation/invoking": "Preparing the change", "openai/toolInvocation/invoked": "Change ready" },
  },
  {
    name: "get_team",
    title: "Team",
    description: "List the organisation's members with their roles, and pending invitations. Use when the person asks who has access or before inviting someone. No provider call.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "Team", ...READ },
    outputSchema: ANY_RESULT,
  },
  {
    name: "invite_teammate",
    title: "Invite a teammate",
    description: "Invite one person by email to this Get MCP Ads organisation when the person asks: admin, or member with read or write access to chosen client workspaces. Sends the invitation email, which cannot be unsent: confirm the email, role and workspaces with the person before calling. Same rules as the dashboard (role, seats, hourly limit). Owners and admins only; never buys a seat.",
    inputSchema: {
      type: "object",
      properties: {
        email: { type: "string", description: "The teammate's email address." },
        role: { type: "string", enum: ["member", "admin"], description: "member (chosen workspaces) or admin (manages sources, accounts and people)." },
        workspace_ids: { type: "array", items: { type: "string" }, maxItems: 50, description: "For members: client workspaces they may see. Default: the main workspace." },
        permission: { type: "string", enum: ["read", "write"], description: "For members: read only, or read and change campaigns." },
      },
      required: ["email", "role"],
      additionalProperties: false,
    },
    annotations: { title: "Invite a teammate", readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    outputSchema: ANY_RESULT,
  },
  {
    name: "get_connection_status",
    title: "Connected sources",
    description: "Summarize this Get MCP Ads connection: plan, client workspaces, connected advertising sources and the number of selected accounts, with the link to manage them. No provider call.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "Connected sources", ...READ },
    outputSchema: ANY_RESULT,
  },
  {
    name: "get_profile",
    title: "Get MCP Ads profile",
    description: "Return the Get MCP Ads profile represented by this connection's credentials. The opaque id is unique within this app and remains unchanged across token refresh, reconnection, and display-metadata changes.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "Get MCP Ads profile", ...READ },
    outputSchema: {
      type: "object",
      properties: {
        id: { type: "string", minLength: 1, pattern: "\\S", description: "Opaque profile identifier, unique within this app and unchanged across token refresh, reconnection, and display-metadata changes. Never reassigned to another profile." },
        name: { type: "string", description: "Display name for the authenticated profile." },
        email: { type: "string", description: "Email address for display; not used as the profile identity." },
        nickname: { type: "string", description: "A useful label that helps users distinguish connected profiles." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    securitySchemes: [{ type: "oauth2", scopes: ["mcp"] }],
    _meta: { "openai/profile": true, securitySchemes: [{ type: "oauth2", scopes: ["mcp"] }] },
  },
  {
    name: MENTION_TOOL,
    title: "Search Get MCP Ads",
    description: "Typeahead search for composer @mentions: client workspaces, ad accounts, campaigns already seen through Get MCP Ads, alerts and campaign launches.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "Search text, which may be empty." } }, required: ["query"], additionalProperties: false },
    annotations: { title: "Search Get MCP Ads", ...READ },
    outputSchema: { type: "object", properties: { items: { type: "array", items: { type: "object" } } }, required: ["items"] },
    _meta: { "openai/extensions": { "mentions/search": {} }, ui: { visibility: ["app"] } },
  },
  {
    name: "choose_ad_account",
    title: "Choose an ad account",
    description:
      "Ask the person to pick one of their selected ad accounts in a native form with the platform logos, when a request is ambiguous between several accounts or clients. " +
      "Returns the chosen workspace_id, platform and account_id. Hosts without forms receive the list to ask in chat.",
    inputSchema: {
      type: "object",
      properties: {
        platform: { type: "string", description: "Restrict the choice to one source, for example meta_ads." },
        purpose: { type: "string", description: "Short reason shown in the form, for example \"for the weekly report\"." },
        workspace_id: { type: "string", description: "Restrict the choice to one client workspace." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Choose an ad account", ...READ },
    outputSchema: ANY_RESULT,
  },
  {
    name: "choose_creatives",
    title: "Choose creatives",
    description:
      "Show the images or videos of an ad account's media library as a visual picker and return the ones the person selects, with their native IDs for a campaign launch (asset field nativeId). " +
      "Meta, TikTok, Google Ads and Snapchat. Nothing is created or copied. Hosts without native forms receive the library picker App instead.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_id: { type: "string", description: "Client workspace of the account." },
        platform: { type: "string", enum: [...MEDIA_PLATFORMS], description: "Source whose media library to show." },
        account_id: { type: "string", description: "Selected ad account from list_accounts." },
        kind: { type: "string", enum: ["image", "video"], description: "Default image." },
        max_select: { type: "integer", minimum: 1, maximum: 10, description: "Most creatives the person may pick. Default 10." },
        purpose: { type: "string", description: "Short reason shown in the picker, for example \"for the autumn launch\"." },
      },
      required: ["platform", "account_id"],
      additionalProperties: false,
    },
    annotations: { title: "Choose creatives", ...READ, openWorldHint: false },
    outputSchema: ANY_RESULT,
  },
];

export const CHATGPT_TOOL_NAMES = new Set(CHATGPT_TOOL_DEFINITIONS.map((t) => t.name));

export const WORKSPACE_FREE_TOOLS = new Set([SETTINGS_READ_TOOL, SETTINGS_UPDATE_TOOL, "get_connection_status", "get_profile", MENTION_TOOL, "get_sources", "connect_source", "select_ad_accounts", "disconnect_source", "get_team", "invite_teammate"]);

export const CROSS_WORKSPACE_TOOLS = new Set(["manage_clients", "get_change_history", "open_ads_cockpit", "open_ads_panel", SETTINGS_READ_TOOL, SETTINGS_UPDATE_TOOL, "get_connection_status", "get_profile", MENTION_TOOL, "choose_ad_account", "get_sources", "connect_source", "select_ad_accounts", "disconnect_source", "get_team", "invite_teammate"]);

export function chatgptTools() {
  return CHATGPT_TOOL_DEFINITIONS.map((tool) => {
    const meta = tool._meta as Row | undefined;
    const ui = meta?.ui as Row | undefined;
    if (!ui || ui.resourceUri === undefined) return tool;
    return { ...tool, _meta: { ...meta, ui: { ...ui, resourceUri: cockpitAppUri() } } };
  });
}

function json(data: Row, summary?: string): Content {
  return { content: [{ type: "text", text: summary ?? JSON.stringify(data) }], structuredContent: data };
}

function failure(message: string): Content {
  return { content: [{ type: "text", text: message }], isError: true };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function profileId(account: BoundAccount): Promise<string> {
  return `prf_${(await sha256Hex(`getmcpads-profile:${account.orgId}:${account.userId ?? account.clerkUserId}`)).slice(0, 32)}`;
}

function cockpitSummary(snapshot: Awaited<ReturnType<typeof cockpitSnapshot>>): string {
  const accounts = snapshot.workspaces.reduce((n, w) => n + w.accounts.length, 0);
  const triggered = snapshot.alerts.recent.filter((a) => a.kind === "triggered").length;
  const attention = snapshot.launches.filter((l) => l.status === "needs_attention").length;
  return [
    `Ads ${snapshot.mode === "panel" ? "panel" : "cockpit"} opened for ${snapshot.workspaces.length} client workspace${snapshot.workspaces.length === 1 ? "" : "s"} and ${accounts} selected account${accounts === 1 ? "" : "s"}, period ${snapshot.period.label} (${snapshot.period.since} to ${snapshot.period.until}).`,
    snapshot.alerts.entitled ? `${snapshot.alerts.active} active alert${snapshot.alerts.active === 1 ? "" : "s"}, ${triggered} recent trigger${triggered === 1 ? "" : "s"}.` : "",
    snapshot.automations.length ? `${snapshot.automations.length} ChatGPT automation${snapshot.automations.length === 1 ? "" : "s"} watching events.` : "",
    attention ? `${attention} launch${attention === 1 ? "" : "es"} need attention.` : "",
    needsAttention(snapshot),
    snapshot.unavailable.length ? `Could not be read: ${snapshot.unavailable.join(", ")}. Do not say there is nothing to review there.` : "",
    "The person sees the cockpit. The person can open accounts and select campaigns or creatives in the cockpit; their selection is shared as context. Performance figures are not included in this summary.",
  ].filter(Boolean).join(" ");
}

function needsAttention(snapshot: Awaited<ReturnType<typeof cockpitSnapshot>>): string {
  const items = [
    ...snapshot.alerts.recent.filter((a) => a.kind === "triggered").map((a) => `alert "${a.name}" triggered${a.platformLabel ? ` (${a.platformLabel})` : ""}`),
    ...snapshot.launches.filter((l) => l.status === "needs_attention").map((l) => `launch "${l.title}" blocked${l.issue && typeof (l.issue as { message?: unknown }).message === "string" ? `: ${(l.issue as { message: string }).message}` : ""}`),
    ...snapshot.exports.filter((e) => e.error || e.lastRun === "failed").map((e) => `export "${e.title}" failed${e.error ? `: ${e.error}` : ""}`),
  ].slice(0, 5);
  return items.length ? `Needs attention: ${items.join("; ")}.` : "";
}

const SOURCE_MANAGERS_ONLY = "Connecting or disconnecting sources and choosing ad accounts needs an Owner or Admin whose Get MCP Ads connection covers every client, or a Member whose connection covers at least one of their workspaces. Ask an Owner or Admin, or reconnect Get MCP Ads.";

export async function callChatgptTool(name: string, rawArgs: Row, deps: ChatgptDeps): Promise<ChatgptToolResult> {
  const { sql, account } = deps;

  if (name === "open_ads_cockpit" || name === "open_ads_panel") {
    const parsed = (name === "open_ads_panel" ? panelArgs : cockpitArgs).safeParse(rawArgs);
    if (!parsed.success) return failure(`Invalid request: ${parsed.error.issues.map((i) => i.message).join(" ")}`);
    const args = parsed.data as z.infer<typeof panelArgs>;
    if (args.workspace_id && account.workspaces && !account.workspaces.some((w) => w.id === args.workspace_id)) {
      return failure("This workspace is not authorized for this connection.");
    }
    const inventory = await deps.inventory();
    const snapshot = await cockpitSnapshot(sql, account, inventory, args, name === "open_ads_panel" ? "panel" : "cockpit", deps.modelTools ? await deps.modelTools() : null, deps.env);
    const focus = name === "open_ads_panel" && args.platform && args.account_id
      && snapshot.workspaces.some((w) => w.accounts.some((a) => a.platform === args.platform && a.accountId === args.account_id))
      ? { platform: args.platform, accountId: args.account_id } : null;
    const data = { ...snapshot, ...(name === "open_ads_panel" ? { focus } : {}) };
    return { ...json(data, cockpitSummary(snapshot)), _meta: { ui: { resourceUri: cockpitAppUri() } } };
  }

  if (name === "get_account_snapshot") {
    const parsed = snapshotArgs.safeParse(rawArgs);
    if (!parsed.success) return failure(`Invalid snapshot request: ${parsed.error.issues.map((i) => i.message).join(" ")}`);
    const args = parsed.data;
    if (!isPlatformKey(args.platform)) return failure("Unknown source.");
    if (args.platform === "openai_ads" && deps.env.ADS_OPENAI_ENABLED !== "true") return failure("ChatGPT Ads is not enabled on this deployment.");
    if (args.adjust_options && args.platform !== "adjust") return failure("adjust_options are only used by Adjust snapshots.");
    if (args.appsflyer_options && args.platform !== "appsflyer") return failure("appsflyer_options are only used by AppsFlyer snapshots.");
    if (args.platform === "appsflyer" && args.dimension && !["pid", "campaign", "geo", "af_channel"].includes(args.dimension)) return failure("Choose an AppsFlyer breakdown from get_breakdown_options.");
    if (args.platform === "adjust" && args.dimension && !["os_name", "network", "campaign", "country_code"].includes(args.dimension)) return failure("Choose an Adjust breakdown from get_breakdown_options.");
    if (Boolean(args.since) !== Boolean(args.until) || (args.since && args.until && args.since > args.until)) return failure("Provide since and until together, since on or before until.");
    const inventory = await deps.inventory();
    const workspace = inventory.find((w) => (!args.workspace_id || w.id === args.workspace_id)
      && w.connections.some((c) => c.platform === args.platform && c.accounts.some((a) => a.id === args.account_id)));
    if (!workspace) return failure("This account is not selected in an authorized workspace. Use list_accounts.");
    const accountName = workspace.connections.find((c) => c.platform === args.platform)?.accounts.find((a) => a.id === args.account_id)?.name;
    const settings = await readPluginSettings(sql, account);
    const period = args.since && args.until
      ? { since: args.since, until: args.until, previous: previousPeriod({ since: args.since, until: args.until }) }
      : resolvePeriod(args.period ?? settings.period);
    try {
      const snapshot = await accountSnapshot(deps.call(workspace.id), {
        platform: args.platform as PlatformKey, account_id: args.account_id, since: period.since, until: period.until,
        previous: settings.comparePrevious ? period.previous ?? null : null, dimension: args.dimension, adjust_options: args.adjust_options, appsflyer_options: args.appsflyer_options,
      }, { sql, account, workspaceId: workspace.id, accountName, env: deps.env });
      const label = `${snapshot.platformLabel} ${accountName ?? args.account_id}`;
      return json(snapshot as unknown as Row, snapshot.supported
        ? `Snapshot of ${label} from ${period.since} to ${period.until} loaded in the Ads cockpit.`
        : String((snapshot as Row).message ?? `No snapshot for ${label}.`));
    } catch (error) {
      return failure(error instanceof Error && /rate|limit/i.test(error.message)
        ? "The advertising platform is rate limiting this account. Retry in a few minutes."
        : "This account's snapshot could not be loaded. Check the connection, then retry.");
    }
  }

  if (name === "manage_clients") {
    const parsed = clientsArgs.safeParse(rawArgs);
    if (!parsed.success) return failure(`Invalid request: ${parsed.error.issues.map((i) => i.message).join(" ")}`);
    const a = parsed.data;
    const granted = (account.workspaces ?? []).map((w) => w.id);
    if ("workspace_id" in a && granted.length && !granted.includes(a.workspace_id)) return failure("This client is not available to this connection.");
    if (a.action === "move_accounts" && granted.length && a.accounts.some((x) => !granted.includes(x.from_workspace_id))) return failure("These accounts belong to a client this connection was not granted. Nothing was moved.");
    const change: WorkspaceChange = a.action === "create" ? { action: "create", name: a.name }
      : a.action === "rename" ? { action: "rename", workspaceId: a.workspace_id, name: a.name }
      : a.action === "archive" ? { action: "archive", workspaceId: a.workspace_id }
      : a.action === "move_accounts" ? { action: "move_accounts", workspaceId: a.workspace_id, accounts: a.accounts.map((x) => ({ platform: x.platform, account_id: x.account_id, workspace_id: x.from_workspace_id })) }
      : { action: "grant", workspaceId: a.workspace_id, userId: a.user_id, permission: a.permission };
    const result = await changeWorkspace(deps.env, account, change);
    if (!result.ok) return failure(result.error);
    const note = a.action === "create" ? " The new client appears in ChatGPT after you reconnect Get MCP Ads, since each connection lists the clients it was granted." : "";
    return json({ ...result, ...(a.action === "create" ? { reconnectNeeded: true } : {}) } as unknown as Row, `Saved.${note}`);
  }

  if (name === "get_change_history") {
    const parsed = historyArgs.safeParse(rawArgs);
    if (!parsed.success) return failure(`Invalid request: ${parsed.error.issues.map((i) => i.message).join(" ")}`);
    if (!sql) return failure("The change history is unavailable right now.");
    const history = await changeHistory(sql, account, parsed.data);
    return json(history as unknown as Row, history.restricted ? history.message : `${history.entries.length} changes.`);
  }

  if (name === "get_breakdown_options") {
    const parsed = breakdownArgs.safeParse(rawArgs);
    if (!parsed.success) return failure(`Invalid request: ${parsed.error.issues.map((i) => i.message).join(" ")}`);
    const args = parsed.data;
    if (args.platform === "openai_ads" && deps.env.ADS_OPENAI_ENABLED !== "true") return failure("ChatGPT Ads is not enabled on this deployment.");
    const inventory = await deps.inventory();
    const workspace = inventory.find((w) => (!args.workspace_id || w.id === args.workspace_id)
      && w.connections.some((c) => c.platform === args.platform && c.accounts.some((a) => a.id === args.account_id)));
    if (!workspace) return failure("This account is not selected in an authorized workspace. Use list_accounts.");
    const options = await breakdownOptions(deps.call(workspace.id), args.platform, args.account_id);
    return json(options as unknown as Row, `${options.dimensions.length} breakdowns available.`);
  }

  if (name === "get_account_entities") {
    const parsed = entitiesArgs.safeParse(rawArgs);
    if (!parsed.success) return failure(`Invalid request: ${parsed.error.issues.map((i) => i.message).join(" ")}`);
    const args = parsed.data;
    if (Boolean(args.since) !== Boolean(args.until) || (args.since && args.until && args.since > args.until)) return failure("Provide since and until together, since on or before until.");
    const inventory = await deps.inventory();
    const workspace = inventory.find((w) => (!args.workspace_id || w.id === args.workspace_id)
      && w.connections.some((c) => c.platform === args.platform && c.accounts.some((a) => a.id === args.account_id)));
    if (!workspace) return failure("This account is not selected in an authorized workspace. Use list_accounts.");
    const settings = await readPluginSettings(sql, account);
    const period = args.since && args.until ? { since: args.since, until: args.until, previous: previousPeriod({ since: args.since, until: args.until }) } : resolvePeriod(args.period ?? settings.period);
    try {
      const result = await accountEntities(deps.call(workspace.id), {
        platform: args.platform, account_id: args.account_id, level: args.level, campaign_ids: args.campaign_ids, adset_ids: args.adset_ids, group_by: args.group_by,
        since: period.since, until: period.until, previous: settings.comparePrevious ? period.previous ?? null : null,
        currency: workspace.connections.flatMap((c) => c.platform === args.platform ? c.accounts : []).find((a) => a.id === args.account_id)?.currency ?? null,
      });
      return json({ ...result, workspaceId: workspace.id } as unknown as Row, `${result.levelLabel} of ${result.platformLabel} ${args.account_id} from ${period.since} to ${period.until} loaded in the Ads cockpit.`);
    } catch (error) {
      return failure(error instanceof Error && /rate|limit/i.test(error.message)
        ? "The advertising platform is rate limiting this account. Retry in a few minutes."
        : "This level could not be loaded. Check the connection, then retry.");
    }
  }

  if (name === SETTINGS_READ_TOOL) {
    const workspaces = account.workspaces ?? [];
    const result = settingsReadResult(await readPluginSettings(sql, account), workspaces);
    return { content: [{ type: "text", text: JSON.stringify(result.values) }], structuredContent: result };
  }

  if (name === SETTINGS_UPDATE_TOOL) {
    const set = rawArgs.set;
    if (!set || typeof set !== "object" || Array.isArray(set) || !Object.keys(set).length) return failure("Pass set with at least one setting.");
    try {
      const settings = await updatePluginSettings(sql, account, set as Row);
      const values = settingsValues(settings, account.workspaces ?? []);
      return { content: [{ type: "text", text: `Saved. ${Object.entries(values).map(([k, v]) => `${k}: ${String(v)}`).join("; ")}.` }], structuredContent: { values } };
    } catch (error) {
      return failure(error instanceof SettingsError ? error.message : "Settings could not be saved. Retry in a moment.");
    }
  }

  if (name === "get_sources") {
    if (!sql || account.dev) return failure("Sources are unavailable for this connection.");
    const overview = await sourcesOverview(sql, account, deps.env);
    const connected = overview.platforms.filter((p) => p.status === "connected");
    return json(overview as unknown as Row, connected.length
      ? `${connected.length} connected source${connected.length === 1 ? "" : "s"}, ${overview.accounts.used} ad account${overview.accounts.used === 1 ? "" : "s"} selected${overview.accounts.limit === null ? "" : ` of ${overview.accounts.limit}`}.`
      : "No source is connected yet.");
  }

  if (name === "connect_source") {
    const platform = rawArgs.platform;
    if (!isSourcePlatform(platform)) return failure("Unknown platform.");
    if (!sql || account.dev) return failure("Connecting is unavailable for this connection.");
    if (!(await sourceScope(sql, account)).manage) return failure(SOURCE_MANAGERS_ONLY);
    const wanted = typeof rawArgs.connection_id === "string" ? rawArgs.connection_id : null;
    let repair: string | undefined;
    if (wanted !== null || rawArgs.reconnect === true) {
      const overview = await sourcesOverview(sql, account, deps.env);
      const connections = (overview.platforms.find((p) => p.platform === platform) as { connections?: { id: string; status: string }[] } | undefined)?.connections ?? [];
      const target = pickRepair(connections, wanted, rawArgs.reconnect === true);
      if ("error" in target) return failure(target.error);
      repair = target.connectionId;
    }
    const finish = rawArgs.finish === "close" ? { finish: "close" as const } : {};
    try {
      const link = await connectLink(deps.env, account, platform, repair, Date.now(), finish);
      if (link.finish === "close") return json(link as unknown as Row, `Open this link to connect ${link.label}: ${link.url} (valid 10 minutes). The tab closes itself once done; then call get_sources and select_ad_accounts.`);
      return json(link as unknown as Row, link.notice
        ? `Give the person this link to connect ${link.label}: ${link.url} (valid 10 minutes), with this sentence: "${link.notice}" Then they come back to this conversation.`
        : `Open this link to connect ${link.label}: ${link.url} (valid 10 minutes). Then come back to ChatGPT.`);
    } catch (error) {
      return failure(error instanceof Error ? error.message : "Connecting is unavailable right now.");
    }
  }

  if (name === "select_ad_accounts") {
    const platform = rawArgs.platform;
    const ids = rawArgs.account_ids;
    if (!isSourcePlatform(platform)) return failure("Unknown platform.");
    if (!Array.isArray(ids) || ids.length > 500 || ids.some((id) => typeof id !== "string" || !id || id.length > 120)) return failure("Pass account_ids as a list of account IDs.");
    if (!sql || account.dev) return failure("Choosing accounts is unavailable for this connection.");
    const target = rawArgs.workspace_id === undefined ? undefined : rawArgs.workspace_id;
    if (target !== undefined && (typeof target !== "string" || !/^[0-9a-f-]{36}$/i.test(target))) return failure("Pass workspace_id as one of list_workspaces' IDs, or leave it out.");
    const granted = (account.workspaces ?? []).map((w) => w.id);
    if (target && granted.length && !granted.includes(target)) return failure("This workspace is not available to this connection. Nothing was changed.");
    const access = await sourceScope(sql, account);
    if (!access.manage) return failure(SOURCE_MANAGERS_ONLY);
    if (access.owner && !target && access.workspaces.length > 1) return failure("Pass workspace_id: the workspace these accounts are for, one of list_workspaces' IDs. Nothing was changed.");
    const result = await selectAccounts(deps.env, account, platform, ids as string[], fetch, Date.now(), target ?? (access.owner ? access.workspaces[0] : undefined));
    if (!result.ok) return failure(result.error);
    const overview = await sourcesOverview(sql, account, deps.env);
    const entry = overview.platforms.find((p) => p.platform === platform);
    const selected = entry?.accounts.filter((a) => a.selected).map((a) => a.id) ?? [];
    return json({ ok: true, platform, selected, total: overview.accounts.used, limit: overview.accounts.limit }, `${selected.length} ${entry?.label ?? platform} account${selected.length === 1 ? "" : "s"} selected. Get MCP Ads can now read ${selected.length === 1 ? "it" : "them"}.`);
  }

  if (name === "disconnect_source") {
    const platform = rawArgs.platform;
    const wanted = rawArgs.connection_id === undefined ? null : rawArgs.connection_id;
    if (!isSourcePlatform(platform)) return failure("Unknown platform.");
    if (wanted !== null && (typeof wanted !== "string" || !wanted)) return failure("Pass connection_id as one of get_sources' connections[].id, or leave it out to remove every login of the platform.");
    if (!sql || account.dev) return failure("Disconnecting is unavailable for this connection.");
    if (!(await sourceScope(sql, account)).manage) return failure(SOURCE_MANAGERS_ONLY);
    type Logins = { label: string; selectedCount: number; connections?: { id: string; label: string }[] } | undefined;
    const before = (await sourcesOverview(sql, account, deps.env)).platforms.find((p) => p.platform === platform) as Logins;
    const label = before?.label ?? PLATFORM_LABELS[platform] ?? platform;
    const connections = before?.connections ?? [];
    if (!connections.length) return failure(`${label} is not connected. Nothing was removed.`);
    if (wanted !== null && !connections.some((c) => c.id === wanted)) return failure("This connection is not one of this organisation's connections for that platform. Call get_sources for the current list.");
    const result = await disconnectSource(deps.env, account, platform, wanted ?? undefined);
    if (!result.ok) return failure(result.error);
    if (!result.removed.length) return failure(`${label} was already disconnected. Nothing was removed. Call get_sources for the current list.`);
    const after = (await sourcesOverview(sql, account, deps.env)).platforms.find((p) => p.platform === platform) as Logins;
    const names = new Map(connections.map((c) => [c.id, c.label]));
    const removed = result.removed.map((r) => ({ connection_id: r.connection_id, label: names.get(r.connection_id) ?? null, accounts: r.accounts }));
    const remaining = after?.connections?.length ?? 0;
    const unexposed = Math.max(0, (before?.selectedCount ?? 0) - (after?.selectedCount ?? 0));
    const what = removed.length === 1 ? `${label} login ${removed[0].label ?? removed[0].connection_id}` : `${removed.length} ${label} logins`;
    const reach = "can no longer be reached by Get MCP Ads";
    return json({ ok: true, platform, label, removed, remaining, unexposed_accounts: unexposed }, [
      `Disconnected the ${what}.`,
      `${unexposed} ad account${unexposed === 1 ? "" : "s"} ${reach}.`,
      remaining ? `${remaining} other ${label} login${remaining === 1 ? " stays" : "s stay"} connected.` : "",
      `Nothing was revoked at ${label}: the person can remove the access in the platform's own settings.`,
    ].filter(Boolean).join(" "));
  }

  if (name === "change_campaigns") {
    const workspaceId = typeof rawArgs.workspace_id === "string" ? rawArgs.workspace_id : undefined;
    const targets = Array.isArray(rawArgs.changes)
      ? (rawArgs.changes as Record<string, unknown>[]).map((c) => ({ platform: c?.platform, account_id: c?.account_id }))
      : [{ platform: rawArgs.platform, account_id: rawArgs.account_id }];
    const inventory = await deps.inventory();
    const has = (w: InventoryWorkspace, t: { platform: unknown; account_id: unknown }) => w.connections.some((c) => c.platform === t.platform && c.accounts.some((a) => a.id === t.account_id));
    const workspace = inventory.find((w) => (!workspaceId || w.id === workspaceId) && targets.length > 0 && targets.every((t) => has(w, t)));
    if (!workspace) return failure(targets.length > 1
      ? "Every account of these changes must be selected in one authorized workspace. Use list_accounts, and send one batch per workspace."
      : "This account is not selected in an authorized workspace. Use list_accounts.");
    const writes = Boolean(PLANS[account.plan as keyof typeof PLANS]?.writes) && (workspace as { permission?: string }).permission !== "read";
    const owner = { ...account, workspaceId: workspace.id };
    const naming = sql && !account.dev ? async (platform: string, accountId: string) => (await conventionsOf(sql, owner))({ platform: platform as never, accountId }) : undefined;
    const result = await changeCampaigns(rawArgs, { env: deps.env, account, writes, call: deps.call(workspace.id), naming });
    if ("error" in result) return failure(String(result.error));
    if ("preview" in result && result.preview) {
      const p = result.preview;
      if ("batch" in p) {
        const labels = [...new Set(p.changes.map((c) => c.platformLabel))];
        return json(p as unknown as Row, `Preview only, nothing changed: ${p.changes.length} change${p.changes.length === 1 ? "" : "s"} on ${p.count} item${p.count === 1 ? "" : "s"} (${labels.join(", ")}). Show them in one message; apply only after the person confirms.`);
      }
      const noun = p.level === "campaign" ? "campaign" : p.level === "ad" ? "ad" : "ad set";
      return json(p as unknown as Row, `Preview only, nothing changed: ${p.action.replace(/_/g, " ")} ${p.items.length} ${noun}${p.items.length === 1 ? "" : "s"} on ${p.platformLabel}.${p.action === "rename" ? " Show each name before and after, with its naming verdict." : ""} Apply only after the person confirms.`);
    }
    const applied = (result as { applied: { results?: { ok: boolean }[]; batch?: boolean; count?: number; ok?: number } }).applied;
    if (applied.batch) return json(applied as unknown as Row, `${applied.ok} of ${applied.count} item${applied.count === 1 ? "" : "s"} changed.${applied.ok !== applied.count ? " The others were refused: say which, and that nothing was changed for them." : ""}`);
    const results = applied.results ?? [];
    const ok = results.filter((r) => r.ok).length;
    return json(applied as unknown as Row, `${ok} of ${results.length} change${results.length === 1 ? "" : "s"} applied.`);
  }

  if (name === "get_team") {
    if (!sql || account.dev) return failure("The team is unavailable for this connection.");
    const team = await teamOverview(sql, account);
    return json(team as unknown as Row, `${team.members.length} member${team.members.length === 1 ? "" : "s"}${team.invitations.length ? `, ${team.invitations.length} pending invitation${team.invitations.length === 1 ? "" : "s"}` : ""}.`);
  }

  if (name === "invite_teammate") {
    const email = typeof rawArgs.email === "string" ? rawArgs.email.trim() : "";
    const role = rawArgs.role === "admin" ? "admin" : rawArgs.role === "member" ? "member" : null;
    const workspaceIds = Array.isArray(rawArgs.workspace_ids) ? rawArgs.workspace_ids.filter((id): id is string => typeof id === "string") : undefined;
    if (!email || email.length > 254 || !role) return failure("Give the teammate's email and a role: member or admin.");
    if (workspaceIds && account.workspaces && workspaceIds.some((id) => !account.workspaces!.some((w) => w.id === id))) return failure("One of these workspaces is not authorized for this connection.");
    if (!sql || account.dev) return failure("Inviting is unavailable for this connection.");
    const result = await inviteTeammate(deps.env, account, { email, role, ...(workspaceIds?.length ? { workspaceIds } : {}), ...(rawArgs.permission === "write" ? { permission: "write" as const } : {}) });
    if (!result.ok) return failure(result.error);
    return json(result as unknown as Row, result.emailed ? `Invitation sent to ${result.email}.` : `Invitation created for ${result.email}. Email delivery is off: share the invitation link with them.`);
  }

  if (name === "get_connection_status") {
    const status = connectionStatus(account, await deps.inventory(), deps.env);
    return json(status, status.summary);
  }

  if (name === "get_profile") {
    if (account.dev) return failure("Profile identity unavailable.");
    const profile: Row = { id: await profileId(account) };
    if (sql) {
      try {
        const [row] = await sql`SELECT u.name, u.email, o.name AS org_name FROM users u JOIN orgs o ON o.id::text = ${account.orgId}
          WHERE u.clerk_user_id = ${account.clerkUserId} LIMIT 1` as Row[];
        if (typeof row?.name === "string" && row.name.trim()) profile.name = row.name.trim();
        if (typeof row?.email === "string" && row.email.trim()) profile.email = row.email.trim();
        if (typeof row?.org_name === "string" && row.org_name.trim()) profile.nickname = `${row.org_name.trim()} · Get MCP Ads`;
      } catch { /* Display fields are optional; the id is not. */ }
    }
    return { content: [{ type: "text", text: JSON.stringify(profile) }], structuredContent: profile };
  }

  if (name === MENTION_TOOL) {
    const settings = await readPluginSettings(sql, account);
    const result = await searchMentions(sql, account, await deps.inventory(), rawArgs.query, settings.defaultWorkspaceId, deps.env);
    return { content: [], structuredContent: result as unknown as Row };
  }

  if (name === "choose_ad_account") return chooseAccount(rawArgs, deps);
  if (name === "choose_creatives") return chooseCreatives(rawArgs, deps);
  return failure(`Unknown tool ${name}.`);
}

function formsAvailable(client: ClientSupport) {
  const capabilities = client.modern?.capabilities;
  if (!capabilities) return { form: false, openai: false, method: "elicitation/create" as const };
  const openai = canUseOpenAIForms(capabilities);
  return { form: canElicitForm(capabilities) || openai, openai, method: openai ? "openai/elicitation/create" as const : "elicitation/create" as const };
}

async function chooseAccount(rawArgs: Row, deps: ChatgptDeps): Promise<ChatgptToolResult> {
  const parsed = chooseAccountArgs.safeParse(rawArgs);
  if (!parsed.success) return failure(`Invalid request: ${parsed.error.issues.map((i) => i.message).join(" ")}`);
  const args = parsed.data;
  const inventory = await deps.inventory();
  const options = inventory
    .filter((w) => !args.workspace_id || w.id === args.workspace_id)
    .flatMap((w) => w.connections.filter((c) => !args.platform || c.platform === args.platform)
      .flatMap((c) => c.accounts.map((a) => ({ workspace: w, platform: c.platform, account: a }))));
  const describe = (o: (typeof options)[number]) => ({
    workspace_id: o.workspace.id, workspace_name: o.workspace.name, platform: o.platform,
    platform_label: PLATFORM_LABELS[o.platform] ?? o.platform, account_id: o.account.id, account_name: o.account.name || o.account.id,
  });
  if (!options.length) return failure("No selected ad account matches. Choose accounts with get_sources and select_ad_accounts, or open the Ads cockpit.");
  if (options.length === 1) return json({ choice: describe(options[0]), chosenBy: "only_match" }, `Only one account matches: ${options[0].account.name || options[0].account.id}.`);
  const key = (o: (typeof options)[number]) => `${o.workspace.id}|${o.platform}|${o.account.id}`;
  const forms = formsAvailable(deps.client);
  if (!forms.form) {
    return json({ choices: options.slice(0, 60).map(describe), instructions: "Ask the person to choose one account in the conversation, grouped by client workspace." });
  }
  const answer = formResponse(deps.client.modern?.inputResponses, "account");
  if (answer) {
    const state = await openRequestState(deps.env, deps.account, "choose_ad_account", rawArgs, deps.client.modern?.requestState);
    if (!state) return failure("This choice expired. Ask again.");
    if (answer.action !== "accept") return json({ choice: null, action: answer.action }, "The person dismissed the account picker.");
    const picked = options.find((o) => key(o) === answer.content.account);
    if (!picked) return failure("The chosen account is no longer available. Ask again.");
    return json({ choice: describe(picked), chosenBy: "person" }, `Chosen: ${picked.account.name || picked.account.id} (${PLATFORM_LABELS[picked.platform] ?? picked.platform}, ${picked.account.id}, workspace ${picked.workspace.name}). Use workspace_id=${picked.workspace.id}.`);
  }
  const multi = inventory.length > 1;
  const oneOf = options.slice(0, 60).map((o) => ({
    const: key(o),
    title: (o.account.name || o.account.id).slice(0, 80),
    description: `${PLATFORM_LABELS[o.platform] ?? o.platform} · ${o.account.id}${multi ? ` · ${o.workspace.name}` : ""}`.slice(0, 160),
    ...(forms.openai ? { "x-openai-thumbnail": { src: platformLogo(o.platform, deps.env), mimeType: "image/svg+xml" } } : {}),
  }));
  const state = await sealRequestState(deps.env, deps.account, "choose_ad_account", rawArgs, { offered: oneOf.length });
  return { content: [], ...inputRequired("account", `Choose the ad account${args.purpose ? ` ${args.purpose}` : ""}.`, {
    type: "object",
    properties: { account: { type: "string", title: "Ad account", oneOf } },
    required: ["account"],
  }, state, forms.method) };
}

async function chooseCreatives(rawArgs: Row, deps: ChatgptDeps): Promise<ChatgptToolResult> {
  const parsed = chooseCreativesArgs.safeParse(rawArgs);
  if (!parsed.success) return failure(`Invalid request: ${parsed.error.issues.map((i) => i.message).join(" ")}`);
  const args = parsed.data;
  const inventory = await deps.inventory();
  const workspace = inventory.find((w) => (!args.workspace_id || w.id === args.workspace_id)
    && w.connections.some((c) => c.platform === args.platform && c.accounts.some((a) => a.id === args.account_id)));
  if (!workspace) return failure("This account is not selected in an authorized workspace. Use list_accounts.");
  const forms = formsAvailable(deps.client);
  const call = deps.call(workspace.id);
  const listing = async () => await call("list_launcher_account_media", { platform: args.platform, accountId: args.account_id, kind: args.kind, limit: 24 }) as Row;

  if (!forms.form) {
    return json({ ...(await listing().catch(() => ({ files: [] }))), instructions: deps.client.ui
      ? "This host has no native picker. Call list_launcher_account_media with the same account to show the media picker card, wait for the selection it sends, then reuse the native objects selected."
      : "This host cannot show a picker. List the media by name and let the person choose in the conversation, then reuse the native objects they select." });
  }
  const answer = formResponse(deps.client.modern?.inputResponses, "creatives");
  if (answer) {
    const state = await openRequestState(deps.env, deps.account, "choose_creatives", rawArgs, deps.client.modern?.requestState);
    const offered = (state?.data as { offered?: { id: string; name: string }[] } | undefined)?.offered;
    if (!offered) return failure("This choice expired. Ask again.");
    if (answer.action !== "accept") return json({ selected: [], action: answer.action }, "The person dismissed the creative picker.");
    const raw = answer.content.creatives;
    const ids = (Array.isArray(raw) ? raw : [raw]).map(String);
    const selected = offered.filter((o) => ids.includes(o.id)).slice(0, args.max_select);
    if (!selected.length) return failure("No offered creative was selected.");
    const assets = selected.map((o) => ({ name: o.name, nativeId: { platform: args.platform, accountId: args.account_id, kind: args.kind, id: o.id } }));
    return json({
      selected: assets,
      workspace_id: workspace.id,
      nextAction: "Use each nativeId object as a campaign proposal asset (field nativeId) in prepare_campaign_launch for this same account. Nothing was created or copied.",
    }, `${selected.length} creative${selected.length === 1 ? "" : "s"} selected: ${selected.map((o) => o.name).join(", ")}.`);
  }
  let files: Row[];
  try { files = ((await listing()).files as Row[] | undefined) ?? []; }
  catch { return failure("The media library could not be read. Check the connection, then retry."); }
  const offered = files
    .map((f) => ({ id: String((f.native as Row | undefined)?.id ?? ""), name: String(f.name ?? "").slice(0, 80), previewUrl: typeof f.previewUrl === "string" && f.previewUrl.startsWith("https://") ? f.previewUrl : undefined }))
    .filter((f) => f.id)
    .sort((a, b) => Number(Boolean(b.previewUrl)) - Number(Boolean(a.previewUrl)))
    .slice(0, 24);
  if (!offered.length) return json({ selected: [], files: 0 }, `No ${args.kind} was found in this account's library.`);
  const options = offered.map((o) => ({
    const: o.id,
    title: o.name || `${args.kind === "video" ? "Video" : "Image"} ${o.id}`,
    ...(forms.openai && o.previewUrl ? { "x-openai-thumbnail": { src: o.previewUrl } } : {}),
  }));
  const field = args.max_select === 1
    ? { type: "string", title: args.kind === "video" ? "Video" : "Image", oneOf: options }
    : { type: "array", title: args.kind === "video" ? "Videos" : "Images", minItems: 1, maxItems: args.max_select, items: { anyOf: options } };
  const state = await sealRequestState(deps.env, deps.account, "choose_creatives", rawArgs, { offered: offered.map(({ id, name }) => ({ id, name })) });
  return { content: [], ...inputRequired("creatives",
    `Choose ${args.max_select === 1 ? "one" : `up to ${args.max_select}`} ${args.kind === "video" ? "video" : "image"}${args.max_select === 1 ? "" : "s"} from ${PLATFORM_LABELS[args.platform] ?? args.platform} account ${args.account_id}${args.purpose ? ` ${args.purpose}` : ""}.`,
    { type: "object", properties: { creatives: field }, required: ["creatives"] }, state, forms.method) };
}
