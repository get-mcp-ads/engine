import { z } from "zod";
import { OpenAIAdsClient, OpenAIAdsError, OPENAI_ADS_DOCS, OPENAI_ADS_LEVELS, OPENAI_ADS_METRICS, OPENAI_ADS_REPORT_NOTES, OPENAI_ADS_BREAKDOWNS, OPENAI_ADS_DELIVERY_METRICS, openaiAdsAttributionSchema, type OpenAIAdsReportQuery, type OpenAIAdsClientOptions } from "@get-mcp-ads/db/openai-ads";
import type { OpenAIAdsMutations } from "@get-mcp-ads/db/openai-ads-mutations";
import { registerOpenAINative } from "./native-tools";
import { isoDate } from "@get-mcp-ads/data";
import type { ToolShape } from "../../registry";
import { withOpenAIAdsGuidance, withOpenAIAdsPageGuidance } from "./guidance";
import { openaiAdPreview } from "./ad-preview";

export type OpenAIAdsConfig = OpenAIAdsClientOptions & { accessToken: string; verifiedAccountId: string; allowedAccountIds: string[]; mutations?: OpenAIAdsMutations; inventoryRetryMs?: readonly number[] };
type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (args: Record<string, unknown>) => Promise<unknown>): void; resource?(name: string, uri: string, read: () => Promise<unknown>): void };
const adAccountId = z.string().regex(/^adacct_[A-Za-z0-9_-]{1,128}$/).describe("Exact verified and selected ChatGPT Ads account ID. The key is scoped to this account.");
const campaignId = z.string().regex(/^cmpn_[A-Za-z0-9_-]{1,128}$/);
const adGroupId = z.string().regex(/^adgrp_[A-Za-z0-9_-]{1,128}$/);
const adId = z.string().regex(/^ad_[A-Za-z0-9_-]{1,128}$/);
const include = z.array(z.literal('serving_issues')).max(1).optional().describe('Request native reasons why this entity cannot serve. Paused state is intentional during acceptance.');
const pagination = { limit: z.number().int().min(1).max(500).default(100), after: z.string().min(1).max(4096).optional().describe("Next-page cursor: the previous page's last_id, only when has_more is true."), before:z.string().min(1).max(4096).optional(), name:z.string().min(3).max(1000).optional(), include, order: z.enum(["asc", "desc"]).default("desc") };
const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });

function usableImageUrl(value: unknown, marginMs = 0): value is string {
  if (typeof value !== 'string' || !value) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    const expiry = url.searchParams.get('se');
    return !expiry || Date.parse(expiry) > Date.now() + marginMs;
  } catch { return false; }
}

export function registerOpenAIAdsReads(collector: Collector, config: OpenAIAdsConfig): void {
  const client = new OpenAIAdsClient(config.accessToken, config);
  const register = (name: string, description: string, shape: ToolShape, handler: (a: Record<string, unknown>) => Promise<unknown>) => collector.tool(name, description, shape, async args => {
    try { return ok(await handler(z.object(shape).strict().parse(args))); }
    catch (error) {
      if (!(error instanceof OpenAIAdsError)) throw error;
      const inputError = error.status === 400;
      return { ...ok({ error: { code: error.code, message: error.message, status: error.status, requestId: error.requestId ?? null, occurredAtUtc: new Date().toISOString(), retryable: false, recoverable: inputError, human_action_required: !inputError, next_action: inputError ? "Correct the requested report parameters using the documented tool schema and the error message. No request was retried." : "Stop automated retries. Check the selected account/key or contact OpenAI Ads Support with this diagnostic reference." } }), isError: true };
    }
  });
  register("openai_ads_get_account", "Read the selected ChatGPT Ads account's name, currency, timezone and review status. This is an Ads Management key, separate from OpenAI Platform API keys.", { adAccountId }, a => client.account(String(a.adAccountId)));
  register("openai_ads_get_campaigns", "List one page of campaigns in a selected ChatGPT Ads account. Follow last_id only when has_more is true; budget amounts use micros.", { adAccountId, ...pagination }, a => client.list(String(a.adAccountId), "campaigns", a));
  register("openai_ads_get_campaign", "Read one campaign and its native status, budget, schedule and targeting in a selected ChatGPT Ads account.", { adAccountId, campaignId, include }, a => client.entity(String(a.adAccountId), "campaigns", String(a.campaignId),a.include as 'serving_issues'[]|undefined));
  register("openai_ads_get_ad_groups", "List one page of ChatGPT Ads ad groups for a campaign. Native ad group IDs are adgrp_ identifiers; preserve has_more and last_id.", { adAccountId, campaignId, ...pagination }, async a => withOpenAIAdsPageGuidance(await client.list(String(a.adAccountId), "ad_groups", { ...a, parentId: String(a.campaignId) })));
  register("openai_ads_get_ad_group", "Read one ChatGPT Ads ad group, including its native bidding, context hints and configuration, without changing delivery. A click or conversion group still on Max Bid carries guidance.bidding: it becomes a target average cost on 1 January 2027.", { adAccountId, adGroupId, include }, async a => withOpenAIAdsGuidance(await client.entity(String(a.adAccountId), "ad_groups", String(a.adGroupId),a.include as 'serving_issues'[]|undefined)));
  register("openai_ads_get_ads", "List one page of ads and native creative metadata for a ChatGPT Ads ad group. Preserve the provider's review status and pagination.", { adAccountId, adGroupId, ...pagination }, async a => withOpenAIAdsPageGuidance(await client.list(String(a.adAccountId), "ads", { ...a, parentId: String(a.adGroupId) })));
  register("openai_ads_list_ad_creatives", "ChatGPT Ads gallery; refreshes stale media. List 20/page or read 60 exact adIds. Follow nextCursor when hasMore.", { adAccountId: adAccountId.describe("Selected ChatGPT Ads account."), adGroupId: adGroupId.optional(), adIds: z.array(adId).min(1).max(60).optional().describe('Exact ads; no group/cursor.'), limit:z.number().int().min(1).max(20).default(20), after: pagination.after.describe("nextCursor.") }, async a => {
    if (a.adIds && (a.adGroupId || a.after)) throw new OpenAIAdsError(400, 'INVALID_FILTER', 'Use exact adIds or a paginated ad group/account gallery, not both.');
    const readAd = async (id: string) => {
      const current = await client.entity(String(a.adAccountId), 'ads', id);
      if (current.id !== id) throw new OpenAIAdsError(502, 'INVALID_RESPONSE', 'The creative readback returned another ad.');
      return current;
    };
    const ids = a.adIds ? [...new Set(a.adIds as string[])] : null;
    const selected: Record<string, unknown>[] = [];
    if (ids) for (const id of ids) selected.push(await readAd(id));
    const page = ids ? { data: selected, has_more: false, last_id: undefined } : await client.list(String(a.adAccountId), "ads", { ...a, parentId: a.adGroupId ? String(a.adGroupId) : undefined });
    const hydrated:Record<string,unknown>[]=[],unavailableIds:string[]=[];
    for(const ad of page.data){
      const creative=ad.creative as Record<string,unknown>|undefined;
      if(!ids&&creative?.type==='chat_card'&&!usableImageUrl(creative.image_url,60_000)){
        hydrated.push(await readAd(String(ad.id)));
      }else hydrated.push(ad);
    }
    const assets = hydrated.flatMap(ad => {
      const creative = ad.creative as Record<string, unknown> | undefined;
      if (creative?.type !== "chat_card") return [];
      if(!usableImageUrl(creative.image_url)){unavailableIds.push(String(ad.id));return [];}
      const name = typeof ad.name === 'string' && ad.name.trim() ? ad.name : null;
      return [{ id: String(ad.id), platform: "openai_ads", nativeAssetId: creative.file_id, kind: "image", name: name ?? `Ad ${ad.id}`, nameSource: "ad", relatedAds: [{ id: String(ad.id), name }], thumbnail: creative.image_url, link: creative.image_url, assetUrl: creative.image_url, landingPageUrl: creative.target_url, title: creative.title, body: creative.body, status: ad.status, reviewStatus: ad.review_status }];
    });
    return { platform: 'openai_ads', account_id: String(a.adAccountId), assets, hasMore: page.has_more, nextCursor: page.has_more ? page.last_id : null, nativeAdCount: page.data.length,partial:unavailableIds.length>0,unavailableIds,note: "Media URLs expire. Re-read the account-scoped gallery to refresh them; immutable file IDs identify uploaded images. List responses can omit or retain expired image URLs; ad details supply fresh links when available." };
  });
  register("openai_ads_get_ad", "Read one ChatGPT Ads ad, creative and review status within a selected account. A rejected or in-review ad carries guidance.review with the native reason and the fix. No ad preview or mutation is requested.", { adAccountId, adId, include }, async a => withOpenAIAdsGuidance(await client.entity(String(a.adAccountId), "ads", String(a.adId),a.include as 'serving_issues'[]|undefined)));
  register("openai_ads_get_ad_preview", "Show how an existing ChatGPT Ads ad looks in a conversation. Changes nothing on the ad. Returns ChatGPT's own preview frame (valid 24 hours) and the ad's title, description, images, price and link ready to draw. Draft-only ads cannot be previewed; paused submitted ads can.", { adAccountId, adId }, a => openaiAdPreview(client, String(a.adAccountId), String(a.adId)));
  register("openai_ads_get_insights", "Read ChatGPT Ads performance by account, campaign, ad group or ad. Optional country/device/platform breakdown supports delivery metrics only; use openai_ads_get_conversion_insights for country/device conversions. Select click/view attribution windows and ad-interaction/conversion date in attribution. Inclusive account-local dates; CTR/CVR are fractions and money uses account currency. Paginated without retries; truncation is explicit. Defaults: 30-day click, 1-day view, ad_event_time.", {
    adAccountId, since: isoDate, until: isoDate, level: z.enum(OPENAI_ADS_LEVELS).default("campaign"),
    metrics: z.array(z.enum(OPENAI_ADS_METRICS)).min(1).max(OPENAI_ADS_METRICS.length).default(["spend", "impressions", "clicks"]),
    timeGranularity: z.enum(["daily", "none"]).default("daily"), maxRows: z.number().int().min(1).max(10000).default(10000),
    breakdown: z.enum(OPENAI_ADS_BREAKDOWNS).optional().describe("One delivery breakdown per request; supports impressions, clicks, spend, ctr, cpc and cpm. Omit for entity totals."),
    attribution: openaiAdsAttributionSchema.optional().describe("Report attribution only; campaign goals and optimization remain unchanged. Saved export equivalent: openai_ads_options."),
  }, a => client.insights(a as OpenAIAdsReportQuery));
  registerOpenAINative(collector, config, false);
  collector.resource?.("openai-ads-guide", "openai-ads://guide", async () => ({ contents: [{ uri: "openai-ads://guide", mimeType: "application/json", text: JSON.stringify({ provider: "ChatGPT Ads", access: "Native reads and gated writes. One verified account per Ads Management key; select it before calls. Preview and explicit confirmation required. Creation is paused, activation is separately gated. No automatic retries; retain durable mutation receipts.", metrics: OPENAI_ADS_METRICS, levels: OPENAI_ADS_LEVELS, reporting: {breakdowns: OPENAI_ADS_BREAKDOWNS, breakdownMetrics: OPENAI_ADS_DELIVERY_METRICS, attribution: {attribution_window_days: [7,14,30], view_through_attribution_window_days: [0,1], attribution_time_basis: ['ad_event_time','conversion_time']}, exports: 'Select country, device or platform in dimensions, plus openai_ads_options for attribution. Options are retained on each refresh.', conversions: 'Use openai_ads_get_conversion_insights for country/device conversions. Platform conversion breakdowns are unavailable.'}, notes: OPENAI_ADS_REPORT_NOTES, documentation: OPENAI_ADS_DOCS }) }] }));
}
