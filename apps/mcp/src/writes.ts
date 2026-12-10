import { registerOpenAIAdsWrites } from "./sources/openai_ads/native-tools";
import type { OpenAIAdsConfig } from "./sources/openai_ads/tools";
import { registerAppleWrites, type AppleConfig } from "./sources/apple_ads/tools";
import { reportGoogleRefreshFailure, type GoogleRefreshFailureHook } from "@get-mcp-ads/db/google-oauth";
import { registerLinkedInHostedWrites } from "./sources/linkedin_ads/hosted-tools";
import { registerRedditWrites } from "./sources/reddit_ads/tools";
import { registerBingWrites } from "./sources/bing_ads/tools";
import { registerSnapWrites } from "./sources/snapchat_ads/tools";
import { registerPinterestWrites } from "./pinterest-writes";
import type { PinterestConfig } from "./sources/pinterest_ads/config";

import { registerAmazonWrites, type AmazonConfig } from "./sources/amazon_ads/tools";
import { registerXAdsWrites, type XAdsConfig } from "./sources/x_ads/tools";
import { registerRtbWrites, type RtbConfig } from "./sources/rtb_house/tools";
import { registerShopifyWrites, type ShopifyConfig } from "./sources/shopify/tools";
import { googleRateLimited, registerGoogleExtendedWrites } from "./google-ads-writes";
import { registerTikTokExtendedWrites } from "./tiktok-writes";
import { assertLegacyFlowOpen } from "./tiktok-legacy-flow";
import { tiktokWriteApi } from "./tiktok-write-api";
import { z } from "zod";
import { metaRateLimited, registerMetaExtendedWrites, verifyMetaWriteScope } from "./meta-writes";
import { toMicroCurrency, toMicros, toMinorUnits, toPlainAmount } from "./money";
import type { PlatformKey, ToolShape } from "./registry";
import type { Env } from "./types";

type Handler = (args: Record<string, unknown>) => Promise<unknown>;
type Collector = { tool: (n: string, d: string, s: ToolShape, h: Handler) => void };

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function ko(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

function preview(action: string, details: Record<string, unknown>) {
  return ok({
    applied: false,
    action,
    change: details,
    message:
      "Preview only, nothing was changed. Repeat the same call with confirm: true " +
      "to apply this change to the live account.",
  });
}

const confirmSchema = z
  .boolean()
  .optional()
  .describe("Set to true to actually apply the change. Without it, the tool only previews.");

async function request(url: string, init: RequestInit, contexte: string, onErrorBody?: (body: unknown) => Promise<void>): Promise<unknown> {
  const response = await fetch(url, init);
  const body = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = body;
  }
  if (!response.ok) {
    await onErrorBody?.(parsed);
    if (url.startsWith(ADS_BASE + "/")) {
      const error = (parsed as { error?: { message?: string; details?: { errors?: { errorCode?: unknown; message?: string; location?: unknown; details?: unknown }[] }[] } })?.error;
      const details = error?.details?.flatMap(d => d.errors ?? []).map(e => ({ code: e.errorCode, message: e.message, location: e.location }));
      const rateLimited = googleRateLimited(response.status, error?.details?.flatMap(d => d.errors ?? []) ?? []);
      throw Object.assign(new Error(`${contexte}: ${JSON.stringify(details?.length ? details : error?.message ?? parsed).slice(0, 3000)}`), rateLimited ? { rateLimited } : {});
    }
    const rateLimited = url.startsWith("https://graph.facebook.com/") ? metaRateLimited(response.status, parsed, response.headers) : undefined;
    throw Object.assign(new Error(`${contexte} : ${typeof parsed === "string" ? parsed.slice(0, 300) : JSON.stringify(parsed).slice(0, 300)}`), rateLimited ? { rateLimited } : {});
  }
  return parsed;
}

const ADS_BASE = "https://googleads.googleapis.com/v26";

function registerGoogleAdsWrites(c: Collector, config: Record<string, string>, env: Env): void {
  const destination = c;
  c = { tool(n, d, s, h) { destination.tool(n, d, s, async raw => {
    try { return await h(raw); }
    catch (e) { const limited = (e as { rateLimited?: unknown }).rateLimited; if (limited && raw.confirm === true && raw.validateOnly !== true) return limited; throw e; }
  }); } };
  async function accessToken(): Promise<string> {
    const r = await request(
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: config.refreshToken,
          client_id: config.clientId,
          client_secret: config.clientSecret,
        }),
      },
      "Google token refresh",
      body => reportGoogleRefreshFailure((config as unknown as { onRefreshFailure?: GoogleRefreshFailureHook }).onRefreshFailure, body),
    );
    return (r as { access_token: string }).access_token;
  }

  const headers = async (loginCustomerId?: string) => {
    const h: Record<string, string> = {
      authorization: `Bearer ${await accessToken()}`,
      "developer-token": config.developerToken,
      "content-type": "application/json",
    };
    const manager = loginCustomerId ?? config.loginCustomerId;
    if (manager) h["login-customer-id"] = manager.replace(/-/g, "");
    return h;
  };

  c.tool(
    "google_ads_update_campaign_status",
    "Pause, re-enable or remove a Google Ads campaign. Previews by default: without " +
      "confirm: true, the tool describes the change without applying it.",
    {
      customerId: z.string().describe("Google Ads customer ID, with or without dashes."),
      campaignId: z.string().describe("Campaign ID."),
      status: z.enum(["PAUSED", "ENABLED", "REMOVED"]).describe("New status."),
      loginCustomerId: z.string().optional().describe("Manager account, if the customer sits under an MCC."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { customerId, campaignId, status, loginCustomerId, confirm } = a as Record<string, string | boolean>;
      const cid = String(customerId).replace(/-/g, "");
      if (!confirm) {
        return preview("google_ads_update_campaign_status", { customer: cid, campaign: campaignId, newStatus: status });
      }
      const result = await request(
        `${ADS_BASE}/customers/${cid}/campaigns:mutate`,
        {
          method: "POST",
          headers: await headers(loginCustomerId as string | undefined),
          body: JSON.stringify({
            operations: [
              status === "REMOVED"
                ? { remove: `customers/${cid}/campaigns/${campaignId}` }
                : { update: { resourceName: `customers/${cid}/campaigns/${campaignId}`, status }, updateMask: "status" },
            ],
          }),
        },
        "Google Ads status update",
      );
      return ok({ applied: true, action: "google_ads_update_campaign_status", result: result });
    },
  );

  c.tool(
    "google_ads_create_campaign",
    "Create a Google Ads campaign. It is always created PAUSED and there is no option to " +
      "create it active: someone has to look at it before it spends. Creates the campaign " +
      "budget too. Previews by default.",
    {
      customerId: z.string().describe("Google Ads customer ID, with or without dashes."),
      name: z.string().describe("Campaign name."),
      channelType: z
        .enum(["SEARCH", "DISPLAY", "SHOPPING", "PERFORMANCE_MAX", "DEMAND_GEN"])
        .describe("Advertising channel. Classic VIDEO creation is not supported by Google Ads API; Demand Gen is a distinct, supported video-capable campaign type."),
      dailyBudget: z.number().positive().describe("Daily budget in the account currency."),
      loginCustomerId: z.string().optional().describe("Manager account ID, when the customer sits under an MCC. Omit otherwise."),
      brandGuidelinesEnabled: z.literal(false).optional().describe("For Performance Max, explicitly pass false to create an empty paused campaign without campaign-level brand assets. Brand-enabled creation is not supported by this tool."),
      euPoliticalAdvertising: z.boolean().optional().describe("Required for execution: explicitly declare whether this campaign contains EU political advertising."),
      merchantId: z.string().regex(/^\d+$/).optional().describe("Merchant Center account ID; required for Shopping."),
      feedLabel: z.string().optional().describe("Merchant Center feed label for Shopping."),
      validateOnly: z.boolean().optional().describe("Validate the atomic request with Google without creating any resources."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { customerId, name, channelType, dailyBudget, loginCustomerId, confirm } = a as Record<
        string,
        string | number | boolean
      >;
      const cid = String(customerId).replace(/-/g, "");
      const micros = toMicros(Number(dailyBudget));
      if (!confirm && !a.validateOnly) {
        return preview("google_ads_create_campaign", {
          customer: cid,
          name,
          channelType,
          dailyBudget,
          inMicros: micros,
          status: "PAUSED",
          euPoliticalAdvertising: a.euPoliticalAdvertising ?? "declaration required before execution",
          brandGuidelinesEnabled: a.brandGuidelinesEnabled, merchantId: a.merchantId, feedLabel: a.feedLabel,
          biddingStrategy: ["PERFORMANCE_MAX", "DEMAND_GEN"].includes(String(channelType)) ? "MAXIMIZE_CONVERSIONS" : "MANUAL_CPC",
        });
      }

      if (channelType === "VIDEO") throw new Error("Google Ads API cannot create VIDEO campaigns. Use an explicitly requested DEMAND_GEN video campaign through google_ads_apply_plan.");
      if (typeof a.euPoliticalAdvertising !== "boolean") throw new Error("Declare euPoliticalAdvertising explicitly before creating the campaign.");
      if (channelType === "PERFORMANCE_MAX" && a.brandGuidelinesEnabled !== false) throw new Error("Performance Max requires explicit brandGuidelinesEnabled: false for empty paused creation; brand assets are not supported by this tool.");
      if (channelType === "SHOPPING" && !a.merchantId) throw new Error("Shopping requires merchantId for an accessible Merchant Center account.");
      const budgetName = `customers/${cid}/campaignBudgets/-1`;
      const campaignData = {
        name, status: "PAUSED", advertisingChannelType: channelType, campaignBudget: budgetName,
        containsEuPoliticalAdvertising: a.euPoliticalAdvertising ? "CONTAINS_EU_POLITICAL_ADVERTISING" : "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
        ...(["PERFORMANCE_MAX", "DEMAND_GEN"].includes(String(channelType)) ? { maximizeConversions: {}, ...(channelType === "PERFORMANCE_MAX" ? {brandGuidelinesEnabled: false} : {}) } : { manualCpc: {} }),
        ...(channelType === "SHOPPING" ? { shoppingSetting: { merchantId: a.merchantId, campaignPriority: 0, feedLabel: a.feedLabel } } : {}),
      };
      const result = await request(`${ADS_BASE}/customers/${cid}/googleAds:mutate`, {
        method: "POST", headers: await headers((loginCustomerId as string | undefined) ?? config.loginCustomerId),
        body: JSON.stringify({ partialFailure: false, validateOnly: a.validateOnly === true, mutateOperations: [
          { campaignBudgetOperation: { create: { resourceName: budgetName, name: `${name} budget ${crypto.randomUUID()}`, amountMicros: String(micros), deliveryMethod: "STANDARD", explicitlyShared: false } } },
          { campaignOperation: { create: campaignData } },
        ] }),
      }, "Google Ads campaign creation") as { mutateOperationResponses?: { campaignBudgetResult?: {resourceName: string}; campaignResult?: {resourceName: string} }[] };
      return ok({ applied: a.validateOnly !== true, validatedByGoogle: a.validateOnly === true,
        action: "google_ads_create_campaign", status: "PAUSED",
        budget: result.mutateOperationResponses?.[0]?.campaignBudgetResult?.resourceName,
        result: { results: result.mutateOperationResponses?.flatMap(r => r.campaignResult ? [r.campaignResult] : []) ?? [] },
      });
    },
  );

  c.tool(
    "google_ads_update_campaign_budget",
    "Change the daily budget of a Google Ads campaign. The amount is in the account currency " +
      "(12.50 for 12.50 EUR). Previews by default.",
    {
      customerId: z.string().describe("Google Ads customer ID, with or without dashes."),
      budgetId: z.string().describe("Campaign budget ID (campaign_budget.id)."),
      dailyAmount: z.number().positive().describe("New daily budget, in the account currency."),
      loginCustomerId: z.string().optional().describe("Manager account ID, when the customer sits under an MCC. Omit otherwise."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { customerId, budgetId, dailyAmount, loginCustomerId, confirm } = a as Record<string, string | number | boolean>;
      const cid = String(customerId).replace(/-/g, "");
      const micros = toMicros(Number(dailyAmount));
      if (!confirm) {
        return preview("google_ads_update_campaign_budget", {
          customer: cid, budget: budgetId, newDailyBudget: dailyAmount, inMicros: micros,
        });
      }
      const result = await request(
        `${ADS_BASE}/customers/${cid}/campaignBudgets:mutate`,
        {
          method: "POST",
          headers: await headers(loginCustomerId as string | undefined),
          body: JSON.stringify({
            operations: [
              {
                update: { resourceName: `customers/${cid}/campaignBudgets/${budgetId}`, amountMicros: String(micros) },
                updateMask: "amount_micros",
              },
            ],
          }),
        },
        "Google Ads budget update",
      );
      return ok({ applied: true, action: "google_ads_update_campaign_budget", result: result });
    },
  );

  c.tool(
    "google_ads_rename_campaign",
    "Rename a Google Ads campaign. The name is the only thing that changes: delivery, budget " +
      "and targeting are untouched. Previews by default.",
    {
      customerId: z.string().describe("Google Ads customer ID, with or without dashes."),
      campaignId: z.string().describe("Campaign ID."),
      name: z.string().min(1).max(255).describe("New campaign name."),
      loginCustomerId: z.string().optional().describe("Manager account ID, when the customer sits under an MCC. Omit otherwise."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { customerId, campaignId, name, loginCustomerId, confirm } = a as Record<string, string | boolean>;
      const cid = String(customerId).replace(/-/g, "");
      if (!confirm) return preview("google_ads_rename_campaign", { customer: cid, campaign: campaignId, newName: name });
      const result = await request(
        `${ADS_BASE}/customers/${cid}/campaigns:mutate`,
        {
          method: "POST",
          headers: await headers(loginCustomerId as string | undefined),
          body: JSON.stringify({
            operations: [{ update: { resourceName: `customers/${cid}/campaigns/${campaignId}`, name }, updateMask: "name" }],
          }),
        },
        "Google Ads rename",
      );
      return ok({ applied: true, action: "google_ads_rename_campaign", result });
    },
  );

  for (const [tool, label, param, resource, max] of [
    ["google_ads_rename_adgroup", "ad group", "adGroupId", "adGroups", 254],
    ["google_ads_rename_asset_group", "Performance Max asset group", "assetGroupId", "assetGroups", 128],
  ] as const) {
    c.tool(
      tool,
      `Rename a Google Ads ${label}. The name is the only thing that changes: delivery, bids and ` +
        "assets are untouched. Previews by default.",
      {
        customerId: z.string().describe("Google Ads customer ID, with or without dashes."),
        [param]: z.string().regex(/^\d+$/).describe(`${label[0].toUpperCase()}${label.slice(1)} ID.`),
        name: z.string().min(1).max(max).refine(v => !/[\r\n\0]/.test(v), "Line breaks are not allowed.").describe(`New ${label} name.`),
        loginCustomerId: z.string().optional().describe("Manager account ID, when the customer sits under an MCC. Omit otherwise."),
        confirm: confirmSchema,
      },
      async (a) => {
        const cid = String(a.customerId).replace(/-/g, "");
        const id = String(a[param]);
        const { name, loginCustomerId, confirm } = a as Record<string, string | boolean>;
        if (!confirm) return preview(tool, { customer: cid, [param]: id, newName: name });
        const result = await request(
          `${ADS_BASE}/customers/${cid}/${resource}:mutate`,
          {
            method: "POST",
            headers: await headers(loginCustomerId as string | undefined),
            body: JSON.stringify({
              operations: [{ update: { resourceName: `customers/${cid}/${resource}/${id}`, name }, updateMask: "name" }],
            }),
          },
          `Google Ads ${label} rename`,
        );
        return ok({ applied: true, action: tool, result });
      },
    );
  }

  c.tool(
    "google_ads_rename_account",
    "Rename a Google Ads account (its descriptive name). Nothing else changes. Previews by default.",
    {
      customerId: z.string().describe("Google Ads customer ID, with or without dashes."),
      name: z.string().min(1).max(255).describe("New descriptive name of the account."),
      loginCustomerId: z.string().optional().describe("Manager account ID, when the customer sits under an MCC. Omit otherwise."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { customerId, name, loginCustomerId, confirm } = a as Record<string, string | boolean>;
      const cid = String(customerId).replace(/-/g, "");
      if (!confirm) return preview("google_ads_rename_account", { customer: cid, newName: name });
      const result = await request(
        `${ADS_BASE}/customers/${cid}:mutate`,
        {
          method: "POST",
          headers: await headers(loginCustomerId as string | undefined),
          body: JSON.stringify({
            operation: { update: { resourceName: `customers/${cid}`, descriptiveName: name }, updateMask: "descriptive_name" },
          }),
        },
        "Google Ads account rename",
      );
      return ok({ applied: true, action: "google_ads_rename_account", result });
    },
  );

  c.tool(
    "google_ads_update_campaign_schedule",
    "Change the start or end date of a Google Ads campaign. Dates are YYYY-MM-DD in the " +
      "account time zone. Previews by default.",
    {
      customerId: z.string().describe("Google Ads customer ID, with or without dashes."),
      campaignId: z.string().describe("Campaign ID."),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Start date, YYYY-MM-DD, in the account time zone."),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
        .describe("Use 2037-12-30 to clear the end date (run indefinitely)."),
      loginCustomerId: z.string().optional().describe("Manager account ID, when the customer sits under an MCC. Omit otherwise."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { customerId, campaignId, startDate, endDate, loginCustomerId, confirm } = a as Record<string, string | boolean>;
      if (!startDate && !endDate) return ko("Provide startDate, endDate, or both.");
      for (const date of [startDate, endDate]) {
        if (date && (Number.isNaN(Date.parse(String(date))) || new Date(String(date)).toISOString().slice(0, 10) !== date)) return ko("Invalid calendar date.");
      }
      if (startDate && endDate && String(startDate) > String(endDate)) {
        return ko(`startDate ${startDate} is after endDate ${endDate}.`);
      }
      const cid = String(customerId).replace(/-/g, "");
      const update: Record<string, unknown> = { resourceName: `customers/${cid}/campaigns/${campaignId}` };
      const mask: string[] = [];
      if (startDate) { update.startDateTime = `${startDate} 00:00:00`; mask.push("start_date_time"); }
      if (endDate) { if (endDate !== "2037-12-30") update.endDateTime = `${endDate} 23:59:59`; mask.push("end_date_time"); }
      if (!confirm) return preview("google_ads_update_campaign_schedule", { customer: cid, campaign: campaignId, startDate, endDate });
      const result = await request(
        `${ADS_BASE}/customers/${cid}/campaigns:mutate`,
        {
          method: "POST",
          headers: await headers(loginCustomerId as string | undefined),
          body: JSON.stringify({ operations: [{ update, updateMask: mask.join(",") }] }),
        },
        "Google Ads schedule update",
      );
      return ok({ applied: true, action: "google_ads_update_campaign_schedule", result });
    },
  );

  c.tool(
    "google_ads_update_adgroup_status",
    "Pause, re-enable or remove a Google Ads ad group. Previews by default.",
    {
      customerId: z.string().describe("Google Ads customer ID, with or without dashes."),
      adGroupId: z.string().describe("Ad group ID."),
      status: z.enum(["PAUSED", "ENABLED", "REMOVED"]).describe("New status."),
      loginCustomerId: z.string().optional().describe("Manager account ID, when the customer sits under an MCC. Omit otherwise."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { customerId, adGroupId, status, loginCustomerId, confirm } = a as Record<string, string | boolean>;
      const cid = String(customerId).replace(/-/g, "");
      if (!confirm) return preview("google_ads_update_adgroup_status", { customer: cid, adGroup: adGroupId, newStatus: status });
      const result = await request(
        `${ADS_BASE}/customers/${cid}/adGroups:mutate`,
        {
          method: "POST",
          headers: await headers(loginCustomerId as string | undefined),
          body: JSON.stringify({
            operations: [status === "REMOVED"
              ? { remove: `customers/${cid}/adGroups/${adGroupId}` }
              : { update: { resourceName: `customers/${cid}/adGroups/${adGroupId}`, status }, updateMask: "status" }],
          }),
        },
        "Google Ads ad group status",
      );
      return ok({ applied: true, action: "google_ads_update_adgroup_status", result });
    },
  );

  c.tool(
    "google_ads_update_adgroup_bid",
    "Change the default CPC bid of a Google Ads ad group. The amount is in the account " +
      "currency (1.20 for 1.20 EUR). Has no effect on a campaign using an automated bidding " +
      "strategy. Previews by default.",
    {
      customerId: z.string().describe("Google Ads customer ID, with or without dashes."),
      adGroupId: z.string().describe("Ad group ID."),
      cpcBid: z.number().positive().describe("New default CPC bid, in the account currency."),
      loginCustomerId: z.string().optional().describe("Manager account ID, when the customer sits under an MCC. Omit otherwise."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { customerId, adGroupId, cpcBid, loginCustomerId, confirm } = a as Record<string, string | number | boolean>;
      const cid = String(customerId).replace(/-/g, "");
      const micros = toMicros(Number(cpcBid));
      if (!confirm) return preview("google_ads_update_adgroup_bid", { customer: cid, adGroup: adGroupId, newCpcBid: cpcBid, inMicros: micros });
      const result = await request(
        `${ADS_BASE}/customers/${cid}/adGroups:mutate`,
        {
          method: "POST",
          headers: await headers(loginCustomerId as string | undefined),
          body: JSON.stringify({
            operations: [{
              update: { resourceName: `customers/${cid}/adGroups/${adGroupId}`, cpcBidMicros: String(micros) },
              updateMask: "cpc_bid_micros",
            }],
          }),
        },
        "Google Ads ad group bid",
      );
      return ok({ applied: true, action: "google_ads_update_adgroup_bid", result });
    },
  );
}

function registerMetaWrites(c: Collector, config: Record<string, string>): void {
  registerMetaExtendedWrites(c, config);
  const destination = c;
  c = { tool(n,d,s,h) { destination.tool(n,d,s,async raw => {
    try { const a=z.object(s).strict().parse(raw); if(a.confirm) await verifyMetaWriteScope(config,a); return await h(a); }
    catch(e) { const limited=(e as {rateLimited?:unknown}).rateLimited; return limited&&raw.confirm===true ? limited : ko((e as Error).message); }
  }); } };
  const version = config.apiVersion || "v26.0";
  const graph = (path: string) => `https://graph.facebook.com/${version}/${path}`;

  const statusTool = (nom: string, target: "campaign" | "ad set" | "ad", param: string) =>
    c.tool(
      nom,
      `Pause or reactivate a Meta ${target}. Previews by default: without confirm: true, ` +
        `the tool describes the change without applying it.`,
      {
        [param]: z.string().describe(`${target} ID.`),
        adAccountId: z.string().describe("Owning ad account (act_… or bare ID)."),
        status: z.enum(["ACTIVE", "PAUSED"]).describe("ACTIVE reactivates, PAUSED stops delivery."),
        confirm: confirmSchema,
      },
      async (a) => {
        const id = String(a[param]);
        const { status, confirm } = a as Record<string, string | boolean>;
        if (!confirm) return preview(nom, { target: id, newStatus: status });
        const result = await request(
          graph(id),
          {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ status: String(status), access_token: config.accessToken }),
          },
          `Meta ${target} status`,
        );
        return ok({ applied: true, action: nom, result: result });
      },
    );

  statusTool("meta_update_campaign_status", "campaign", "campaignId");
  statusTool("meta_update_adset_status", "ad set", "adSetId");
  statusTool("meta_update_ad_status", "ad", "adId");

  c.tool(
    "meta_archive_ad",
    "Archive a Meta ad: it stops counting against its ad set's 50 ads and stays readable, but Meta cannot switch it back on. " +
      "Use apply_ad_rotation, which keeps a snapshot of the ad first. Previews by default: without confirm: true, the tool describes the change without applying it.",
    {
      adId: z.string().describe("ad ID."),
      adAccountId: z.string().describe("Owning ad account (act_… or bare ID)."),
      confirm: confirmSchema,
    },
    async (a) => {
      const id = String(a.adId);
      if (!a.confirm) return preview("meta_archive_ad", { target: id, newStatus: "ARCHIVED", irreversible: true });
      const result = await request(
        graph(id),
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ status: "ARCHIVED", access_token: config.accessToken }),
        },
        "Meta ad archive",
      );
      return ok({ applied: true, action: "meta_archive_ad", result });
    },
  );

  const deleteTool = (nom: string, target: "campaign" | "ad set" | "ad", param: string, contents: string) =>
    c.tool(
      nom,
      `Delete exactly one Meta ${target} of this ad account (status DELETED). Meta cannot restore it${contents}; ` +
        `pausing (PAUSED) or archiving is the reversible choice. Ownership is read first. Apply only after the person ` +
        `explicitly asked for this deletion; never part of a Launcher flow. Previews by default: without confirm: true, ` +
        `the tool describes the change without applying it.`,
      {
        [param]: z.string().describe(`${target} ID.`),
        adAccountId: z.string().describe("Owning ad account (act_… or bare ID)."),
        confirm: confirmSchema,
      },
      async (a) => {
        const id = String(a[param]);
        if (!a.confirm) return preview(nom, { target: id, newStatus: "DELETED", irreversible: true });
        const result = await request(
          graph(id),
          {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ status: "DELETED", access_token: config.accessToken }),
          },
          `Meta ${target} deletion`,
        );
        let verification: Record<string, unknown>;
        try {
          const read = await fetch(`${graph(id)}?fields=${encodeURIComponent("status,effective_status")}`, { headers: { authorization: `Bearer ${config.accessToken}` }, signal: AbortSignal.timeout(30000) });
          const data = await read.json() as Record<string, unknown>;
          verification = data.error
            ? { confirmed: false, read: "failed" }
            : { confirmed: data.status === "DELETED" || data.effective_status === "DELETED", status: data.status ?? null, effective_status: data.effective_status ?? null };
        } catch {
          verification = { confirmed: false, read: "failed" };
        }
        return ok({ applied: true, action: nom, result, verification });
      },
    );

  deleteTool("meta_delete_campaign", "campaign", "campaignId", " and deletes its ad sets and ads");
  deleteTool("meta_delete_adset", "ad set", "adSetId", " and deletes its ads");
  deleteTool("meta_delete_ad", "ad", "adId", "");

  c.tool(
    "meta_delete_ad_creative",
    "Delete exactly one Meta ad creative of this ad account, for cleaning up a creative made for a draft or a cancelled " +
      "launch that no ad uses. Meta refuses it while an ad uses the creative and cannot restore it. Ownership is read " +
      "first. Apply only after the person explicitly asked for this deletion; never part of a Launcher flow. Previews by " +
      "default: without confirm: true, the tool describes the change without applying it.",
    {
      creativeId: z.string().describe("ad creative ID."),
      adAccountId: z.string().describe("Owning ad account (act_… or bare ID)."),
      confirm: confirmSchema,
    },
    async (a) => {
      const id = String(a.creativeId);
      if (!a.confirm) return preview("meta_delete_ad_creative", { target: id, deleted: true, irreversible: true });
      const result = await request(
        graph(id),
        { method: "DELETE", headers: { authorization: `Bearer ${config.accessToken}` } },
        "Meta ad creative deletion",
      );
      let verification: Record<string, unknown>;
      try {
        const read = await fetch(`${graph(id)}?fields=${encodeURIComponent("status")}`, { headers: { authorization: `Bearer ${config.accessToken}` }, signal: AbortSignal.timeout(30000) });
        const data = await read.json() as { status?: unknown; error?: { code?: unknown; error_subcode?: unknown } };
        verification = data.error
          ? data.error.code === 100 && data.error.error_subcode === 33 ? { confirmed: true, status: "DELETED" } : { confirmed: false, read: "failed" }
          : { confirmed: data.status === "DELETED", status: data.status ?? null };
      } catch {
        verification = { confirmed: false, read: "failed" };
      }
      return ok({ applied: true, action: "meta_delete_ad_creative", result, verification });
    },
  );

  const renameTool = (nom: string, target: "campaign" | "ad set" | "ad", param: string) =>
    c.tool(
      nom,
      `Rename a Meta ${target}. The name is the only thing that changes. Previews by default.`,
      {
        [param]: z.string().describe(`${target} ID.`),
        adAccountId: z.string().describe("Owning ad account (act_… or bare ID)."),
        name: z.string().min(1).max(400).describe("New name. This is the only thing the call changes."),
        confirm: confirmSchema,
      },
      async (a) => {
        const id = String(a[param]);
        const { name, confirm } = a as Record<string, string | boolean>;
        if (!confirm) return preview(nom, { target: id, newName: name });
        const result = await request(
          graph(id),
          {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ name: String(name), access_token: config.accessToken }),
          },
          `Meta ${target} rename`,
        );
        let verification: Record<string, unknown>;
        try {
          const read = await request(`${graph(id)}?${new URLSearchParams({ fields: "id,name", access_token: config.accessToken })}`, { method: "GET" }, `Meta ${target} rename readback`) as Record<string, unknown>;
          verification = { id: read.id, name: read.name, confirmed: String(read.id) === id && read.name === name };
        } catch { verification = { confirmed: false, message: "The rename returned success, but its readback failed. Read the name before renaming again." }; }
        return ok({ applied: true, action: nom, result, verification });
      },
    );

  renameTool("meta_rename_campaign", "campaign", "campaignId");
  renameTool("meta_rename_adset", "ad set", "adSetId");
  renameTool("meta_rename_ad", "ad", "adId");

  c.tool(
    "meta_rename_ad_account",
    "Rename a Meta ad account. The name is the only thing that changes. Previews by default.",
    {
      adAccountId: z.string().describe("Ad account to rename (act_… or bare ID)."),
      name: z.string().min(1).max(400).describe("New name. This is the only thing the call changes."),
      confirm: confirmSchema,
    },
    async (a) => {
      const account = `act_${String(a.adAccountId).replace(/^act_/, "")}`;
      const { name, confirm } = a as Record<string, string | boolean>;
      if (!confirm) return preview("meta_rename_ad_account", { target: account, newName: name });
      const result = await request(
        graph(account),
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ name: String(name), access_token: config.accessToken }),
        },
        "Meta ad account rename",
      );
      return ok({ applied: true, action: "meta_rename_ad_account", result });
    },
  );
}

function registerTikTokWrites(c: Collector, config: Record<string, string>): void {
  registerTikTokExtendedWrites(c, config);
  const api = tiktokWriteApi(config);
  const destination = c;
  c = { tool(n,d,s,h) { destination.tool(n,d,s,async raw => {
    try {
      const a=z.object(s).strict().parse(raw) as Record<string, any>;
      api.scope(a.advertiserId);
      if(a.confirm){
        await api.info(a.advertiserId);
        if(a.campaignId) await api.entity(a.advertiserId,'campaign',a.campaignId);
        if(a.adGroupId){const group=await api.entity(a.advertiserId,'adgroup',a.adGroupId);if(a.budget!==undefined){const parent=await api.entity(a.advertiserId,'campaign',String(group.campaign_id));if(parent.budget_optimize_on)throw new Error('Campaign budget optimization is enabled; edit the campaign budget instead.');}}
      }
      return await h(a);
    } catch(error) { const e=error as Error & {code?:number;requestId?:string;outcome?:string};
      if(e.code===40100&&(e.outcome||'not_applied')==='not_applied'){const retryAt=new Date(Date.now()+5*60_000).toISOString();return {isError:true,content:[{type:'text' as const,text:JSON.stringify({error:`TikTok refused this request for its rate limit (40100); nothing was created or changed. Send the same request again after ${retryAt}.`,code:e.code,requestId:e.requestId,applied:false,outcome:'rate_limited',retryAt,retrySafe:true})}],_meta:{providerNotApplied:'rate_limited',providerRetryAt:retryAt}};}
      return {isError:true,content:[{type:'text' as const,text:JSON.stringify({error:e.message,code:e.code,requestId:e.requestId,outcome:e.outcome||'not_applied',retrySafe:false})}]}; }
  }); } };
  const request = (url:string, init:RequestInit, _context:string) => api.call(url.slice(api.base.length+1),'POST',JSON.parse(String(init.body)));
  const base = api.base;
  const headers = { "Access-Token": config.accessToken, "content-type": "application/json" };

  const check = (r: unknown, contexte: string) => {
    const p = r as { code?: number; message?: string };
    if (p.code !== undefined && p.code !== 0) throw new Error(`${contexte} : ${p.message ?? p.code}`);
    return r;
  };

  c.tool(
    "tiktok_update_campaign_status",
    "Pause or reactivate a TikTok campaign. Previews by default.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID."),
      campaignId: z.string().describe("Campaign ID."),
      status: z.enum(["ENABLE", "DISABLE"]).describe("ENABLE reactivates, DISABLE pauses."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { advertiserId, campaignId, status, confirm } = a as Record<string, string | boolean>;
      if (!confirm) return preview("tiktok_update_campaign_status", { advertiser: advertiserId, campaign: campaignId, newStatus: status });
      const r = await request(
        `${base}/campaign/status/update/`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ advertiser_id: advertiserId, campaign_ids: [campaignId], operation_status: status }),
        },
        "TikTok campaign status",
      );
      return ok({ applied: true, action: "tiktok_update_campaign_status", result: check(r, "TikTok") });
    },
  );

  c.tool(
    "tiktok_create_campaign",
    "Create a TikTok campaign. It is always created disabled and there is no option to " +
      "create it running. Previews by default.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID."),
      name: z.string().describe("Name to set. This is the only thing the call changes."),
      objective: z
        .enum(["REACH", "TRAFFIC", "VIDEO_VIEWS", "LEAD_GENERATION", "WEB_CONVERSIONS", "PRODUCT_SALES", "ENGAGEMENT"])
        .describe("Objective type."),
      budget: z.number().positive().describe("Budget in the account currency."),
      budgetMode: z
        .enum(["BUDGET_MODE_DAY", "BUDGET_MODE_TOTAL"])
        .optional()
        .describe("Daily by default."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { advertiserId, name, objective, budget, budgetMode, confirm } = a as Record<string, unknown>;
      assertLegacyFlowOpen({ objective_type: objective }, "This campaign");
      const mode = String(budgetMode ?? "BUDGET_MODE_DAY");
      if (!confirm) {
        return preview("tiktok_create_campaign", { advertiser: advertiserId, name, objective, budget, budgetMode: mode, status: "DISABLE" });
      }
      const r = await request(
        `${base}/campaign/create/`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            advertiser_id: advertiserId,
            campaign_name: name,
            objective_type: objective,
            budget_mode: mode,
            budget,
            operation_status: "DISABLE",
          }),
        },
        "TikTok campaign creation",
      );
      return ok({ applied: true, action: "tiktok_create_campaign", status: "DISABLE", result: check(r, "TikTok") });
    },
  );

  c.tool(
    "tiktok_update_campaign_budget",
    "Change a TikTok campaign budget, in the account currency. Previews by default.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID."),
      campaignId: z.string().describe("Campaign ID."),
      budget: z.number().positive().describe("New budget, in the account currency."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { advertiserId, campaignId, budget, confirm } = a as Record<string, string | number | boolean>;
      if (!confirm) return preview("tiktok_update_campaign_budget", { advertiser: advertiserId, campaign: campaignId, newBudget: budget });
      const r = await request(
        `${base}/campaign/update/`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ advertiser_id: advertiserId, campaign_id: campaignId, budget }),
        },
        "TikTok campaign budget",
      );
      return ok({ applied: true, action: "tiktok_update_campaign_budget", result: check(r, "TikTok") });
    },
  );

  c.tool(
    "tiktok_update_adgroup_status",
    "Pause or reactivate a TikTok ad group. Previews by default.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID."),
      adGroupId: z.string().describe("Ad group ID."),
      status: z.enum(["ENABLE", "DISABLE"]).describe("ENABLE reactivates, DISABLE pauses."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { advertiserId, adGroupId, status, confirm } = a as Record<string, string | boolean>;
      if (!confirm) return preview("tiktok_update_adgroup_status", { advertiser: advertiserId, adGroup: adGroupId, newStatus: status });
      const r = await request(
        `${base}/adgroup/status/update/`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ advertiser_id: advertiserId, adgroup_ids: [adGroupId], operation_status: status }),
        },
        "TikTok ad group status",
      );
      return ok({ applied: true, action: "tiktok_update_adgroup_status", result: check(r, "TikTok") });
    },
  );

  c.tool(
    "tiktok_update_adgroup_budget",
    "Change the budget of a TikTok ad group. Amount in the account currency, sent as is. " +
      "Previews by default.",
    {
      advertiserId: z.string().describe("TikTok advertiser ID."),
      adGroupId: z.string().describe("Ad group ID."),
      budget: z.number().positive().describe("New budget, in the account currency."),
      budgetMode: z.enum(["BUDGET_MODE_DAY", "BUDGET_MODE_TOTAL"]).optional().default("BUDGET_MODE_DAY").describe("Whether the budget is daily or total."),
      confirm: confirmSchema,
    },
    async (a) => {
      const { advertiserId, adGroupId, budget, budgetMode, confirm } = a as Record<string, string | number | boolean>;
      const amount = toPlainAmount(Number(budget));
      if (!confirm) {
        return preview("tiktok_update_adgroup_budget", { advertiser: advertiserId, adGroup: adGroupId, newBudget: amount, budgetMode });
      }
      const r = await request(
        `${base}/adgroup/update/`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ advertiser_id: advertiserId, adgroup_id: adGroupId, budget: amount, budget_mode: budgetMode }),
        },
        "TikTok ad group budget",
      );
      return ok({ applied: true, action: "tiktok_update_adgroup_budget", result: check(r, "TikTok") });
    },
  );
}

export function registerWrites(
  collector: Collector,
  platform: PlatformKey,
  config: unknown,
  env: Env,
): void {
  if (platform === "openai_ads") return registerOpenAIAdsWrites(collector, config as OpenAIAdsConfig);
  if (platform === "apple_ads") return registerAppleWrites(collector, config as AppleConfig);
  if (platform === "amazon_ads") return registerAmazonWrites(collector, config as AmazonConfig);
  if (platform === "x_ads") return registerXAdsWrites(collector, config as XAdsConfig);
  if (platform === "rtb_house") return registerRtbWrites(collector, config as RtbConfig);
  if (platform === "shopify") return registerShopifyWrites(collector, config as ShopifyConfig);
  const c = config as Record<string, string>;
  if (platform === "linkedin_ads") return registerLinkedInHostedWrites(collector, config as import("./sources/linkedin_ads/hosted-tools").HostedLinkedInConfig);
  if (platform === "google_ads") { registerGoogleAdsWrites(collector, c, env); registerGoogleExtendedWrites(collector, c); return; }
  if (platform === "meta_ads") return registerMetaWrites(collector, c);
  if (platform === "tiktok_ads") return registerTikTokWrites(collector, c);
  if (platform === "reddit_ads") return registerRedditWrites(collector, config as import("./sources/reddit_ads/client").RedditConfig);
  if (platform === "bing_ads") return registerBingWrites(collector, config as import("./sources/bing_ads/tools").BingToolConfig);
  if (platform === "snapchat_ads") return registerSnapWrites(collector, config as import("./sources/snapchat_ads/client").SnapConfig);
  if (platform === "pinterest_ads") return registerPinterestWrites(collector, config as PinterestConfig);
}
