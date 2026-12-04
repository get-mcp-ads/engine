import { z } from "zod";
import { parseAmazonJson, type AmazonProfile } from "@get-mcp-ads/db/amazon-ads";
import { decryptToken, encryptToken } from "../../crypto";
import { account, id, states, date, ok, register, scoped, type Collector, type AmazonConfig } from "./shared";
export type { AmazonConfig } from "./shared";
import { registerAmazonAssets } from "./assets";
import { registerAmazonAssetUploads } from "./asset-upload";
import { registerAmazonNativeManagement } from "./native-management";
import { registerAmazonManagement } from "./management";
import { registerAmazonRenames } from "./rename";
import { registerAmazonSponsored, registerAmazonTargetingReads } from "./sponsored";
import { reportType, reportConfiguration, type ReportType } from "./reports";

const ENTITIES = [
  ["campaigns", "campaigns", "spCampaign"], ["ad_groups", "adGroups", "spAdGroup"],
  ["product_ads", "productAds", "spProductAd"], ["keywords", "keywords", "spKeyword"],
  ["targets", "targets", "spTargetingClause"],
  ["negative_keywords", "negativeKeywords", "spNegativeKeyword"],
  ["negative_targets", "negativeTargets", "spNegativeTargetingClause"],
  ["campaign_negative_keywords", "campaignNegativeKeywords", "spCampaignNegativeKeyword"],
  ["campaign_negative_targets", "campaignNegativeTargets", "spCampaignNegativeTargetingClause"],
] as const;
type Campaign = { campaignId: string; name: string; state: string };
async function campaign(config: AmazonConfig, accountId: string, campaignId: string) {
  const { api, region, profileId } = scoped(config, accountId);
  const data = await api.request<{ campaigns: Campaign[] }>(region, "/sp/campaigns/list", profileId, "POST", {
    campaignIdFilter: { include: [campaignId] }, stateFilter: { include: ["ENABLED", "PAUSED", "ARCHIVED"] }, maxResults: 1,
  }, "application/vnd.spCampaign.v3+json");
  const found = data.campaigns?.find(c => String(c.campaignId) === campaignId);
  if (!found) throw new Error("Campaign is not accessible in this Amazon profile.");
  return found;
}

export function registerAmazonReads(c: Collector, config: AmazonConfig) {
  registerAmazonAssets(c, config);
  registerAmazonSponsored(c, config);
  registerAmazonTargetingReads(c, config);
  register(c, "amazon_ads_get_profile", "Read the selected Amazon Ads profile: marketplace, account type, currency and timezone. API access does not establish eligibility for Sponsored Brands, Display or DSP.", account, async a => {
    const { api, region, profileId } = scoped(config, a.accountId);
    const profile = await api.request<AmazonProfile>(region, `/v2/profiles/${profileId}`, profileId);
    if (String(profile.profileId) !== profileId) throw new Error("Amazon profile mismatch.");
    return ok({ accountId: a.accountId, region, profile });
  });
  for (const [name, entity, media] of ENTITIES) register(c, `amazon_ads_get_${name}`,
    `Read one page of Amazon Sponsored Products ${name.replaceAll("_", " ")}, including paused and archived entities by default. Continue with nextToken until absent; one page is not an account total. These are configuration records, not performance metrics.`, {
      ...account, maxResults: z.number().int().min(1).max(100).default(100).describe("Maximum entities in this page, up to 100."), nextToken: z.string().min(1).max(8192).optional().describe("Opaque continuation token from the previous page for this same profile and filter."),
      states: z.array(states).min(1).max(3).default(["ENABLED", "PAUSED", "ARCHIVED"]).describe("Delivery states to include; defaults to every state."),
      campaignIds: z.array(id).min(1).max(100).optional(),
    }, async a => {
      const { api, region, profileId } = scoped(config, a.accountId);
      const data = await api.request<Record<string, unknown>>(region, `/sp/${entity}/list`, profileId, "POST", {
        maxResults: a.maxResults, ...(a.nextToken ? { nextToken: a.nextToken } : {}), stateFilter: { include: a.states },
        ...(a.campaignIds ? { campaignIdFilter: { include: a.campaignIds } } : {}),
      }, `application/vnd.${media}.v3+json`);
      return ok({ accountId: a.accountId, adProduct: "SPONSORED_PRODUCTS", ...data, partial: Boolean(data.nextToken) });
    });

  register(c, "amazon_ads_create_report", "Request an asynchronous Amazon performance report: Sponsored Products campaigns, groups, placements, search terms or advertised products; Brands campaigns/search terms/ads; Display campaigns/products. Every report includes Kindle Unlimited pages read (KENP) and their estimated royalties, 14-day click, kept separate from sales. Brands legacy campaign reports exclude multi-ad-group campaigns. Does not change advertising or budgets. Choose the attribution window explicitly; retain jobToken and call amazon_ads_get_report later. No polling loop, no cross-platform attribution or automatic sums.", {
    ...account, startDate: date, endDate: date, reportType: reportType.default("spCampaigns"),
    attributionDays: z.enum(["1", "7", "14", "30"]).describe("Native click attribution window in days for purchases and sales; never compare different windows as equivalent."),
    timeUnit: z.enum(["DAILY", "SUMMARY"]).default("DAILY").describe("Daily rows or one aggregate row per campaign over the requested range."),
  }, async a => {
    const days = (Date.parse(a.endDate) - Date.parse(a.startDate)) / 86_400_000;
    if (days < 0 || days >= 31) throw new Error("Choose an ordered range of at most 31 days; Amazon also enforces report retention.");
    const { api, region, profileId } = scoped(config, a.accountId);
    const configuration = reportConfiguration(a.reportType, a.attributionDays, a.timeUnit);
    const { columns } = configuration;
    const result = await api.request<{ reportId: string }>(region, "/reporting/reports", profileId, "POST", {
      name: `GET MCP ADS ${a.startDate} ${a.endDate}`, startDate: a.startDate, endDate: a.endDate,
      configuration,
    }, "application/vnd.createasyncreportrequest.v3+json");
    if (typeof result.reportId !== "string" || !/^[a-zA-Z0-9-]{1,100}$/.test(result.reportId)) throw new Error("Amazon returned an invalid report ID.");
    const jobToken = await encryptToken(JSON.stringify({ accountId: a.accountId, orgId: config.orgId, reportId: result.reportId, reportType: a.reportType, timeUnit: a.timeUnit, startDate: a.startDate, endDate: a.endDate, attributionDays: a.attributionDays, expires: Date.now() + 7 * 86_400_000 }), config.jobSigningKey);
    return ok({ status: "PENDING", jobToken, accountId: a.accountId, columns, nextAction: { tool: "amazon_ads_get_report", retryAfterSeconds: 30 } });
  });
  register(c, "amazon_ads_get_report", "Check an Amazon report once and, when complete, read its native rows. Use only the jobToken returned by create_report for this workspace and profile. Downloads are bounded; pagination returns row offsets and explicitly marks partial results. Expired reports must be requested again.", {
    ...account, jobToken: z.string().min(1).max(8192).describe("Opaque job token returned by amazon_ads_create_report in this workspace."), offset: z.number().int().min(0).max(1_000_000).default(0), limit: z.number().int().min(1).max(1000).default(500),
  }, async a => {
    const { api, region, profileId } = scoped(config, a.accountId);
    let job: { accountId: string; orgId: string; reportId: string; expires: number; startDate: string; endDate: string; attributionDays: string; reportType?: ReportType; timeUnit?: string };
    try { job = JSON.parse(await decryptToken(a.jobToken, config.jobSigningKey)); }
    catch { throw new Error("Invalid Amazon report job token."); }
    if (job.orgId !== config.orgId || job.accountId !== a.accountId || !Number.isFinite(job.expires) || job.expires < Date.now() || !/^[a-zA-Z0-9-]{1,100}$/.test(job.reportId)) throw new Error("Amazon report does not belong to this workspace/profile or has expired.");
    const report = await api.request<{ status: string; url?: string; failureReason?: string }>(region, `/reporting/reports/${job.reportId}`, profileId);
    if (report.status !== "COMPLETED") return ok({ status: report.status, accountId: a.accountId,
      ...(report.status === "FAILED" ? { failed: true, message: "Amazon could not generate this report. Check dates and account eligibility." } : { jobToken: a.jobToken, nextAction: { tool: "amazon_ads_get_report", retryAfterSeconds: 30 } }) });
    if (!report.url) throw new Error("Amazon report is complete but has no download URL.");
    const rows = await downloadReport(report.url);
    return ok({ status: "COMPLETED", accountId: a.accountId, startDate: job.startDate, endDate: job.endDate,
      reportType: job.reportType ?? "spCampaigns", timeUnit: job.timeUnit ?? "DAILY", attributionDays: job.attributionDays, monetaryUnit: "Profile currency (not micros)", currency: config.profiles?.[a.accountId]?.currency ?? null, timezone: config.profiles?.[a.accountId]?.timezone ?? null,
      rows: rows.slice(a.offset, a.offset + a.limit), totalRows: rows.length, partial: a.offset > 0 || a.offset + a.limit < rows.length,
      nextOffset: a.offset + a.limit < rows.length ? a.offset + a.limit : null });
  });
}

export async function downloadReport(rawUrl: string): Promise<unknown[]> {
  const url = new URL(rawUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.port || !/(^|\.)s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(url.hostname)) throw new Error("Amazon report download host is not allowed.");
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
  if (!response.ok || !response.body) throw new Error("Amazon report download failed; request a fresh report status before retrying.");
  const compressed = await boundedBytes(response.body, 10 * 1024 * 1024);
  const stream = new Blob([compressed.buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("gzip"));
  const decoded = await boundedBytes(stream, 50 * 1024 * 1024);
  const rows = parseAmazonJson(new TextDecoder().decode(decoded));
  if (!Array.isArray(rows)) throw new Error("Amazon report is not a row array.");
  return rows;
}
async function boundedBytes(stream: ReadableStream<Uint8Array>, maxBytes: number) {
  const reader = stream.getReader(), parts: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw new Error("Amazon report exceeds the download limit. Request a shorter date range.");
      parts.push(value);
    }
  } finally { await reader.cancel(); reader.releaseLock(); }
  const output = new Uint8Array(length); let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.length; }
  return output;
}

export function registerAmazonWrites(c: Collector, config: AmazonConfig) {
  registerAmazonManagement(c, config);
  registerAmazonNativeManagement(c, config);
  registerAmazonAssetUploads(c, config);
  registerAmazonRenames(c, config);
  register(c, "amazon_ads_update_campaign_status", "Pause or enable one Amazon Sponsored Products campaign. Enabling can spend money. Preview first, then confirm with expectedStatus from the preview. Amazon enforces profile membership; archived campaigns cannot be restored. Requires a paid plan.", {
    ...account, campaignId: id, status: z.enum(["ENABLED", "PAUSED"]), expectedStatus: states.optional().describe("Current state from the preview, required when confirming."), confirm: z.boolean().default(false).describe("False previews. True applies the exact change explicitly approved by the user."),
  }, async a => {
    const before = await campaign(config, a.accountId, a.campaignId);
    const change = { accountId: a.accountId, campaignId: a.campaignId, name: before.name, currentStatus: before.state, newStatus: a.status, activationMaySpend: a.status === "ENABLED" };
    if (!a.confirm) return ok({ applied: false, change, message: "Preview only. Repeat with confirm:true and expectedStatus after explicit user approval." });
    if (before.state === "ARCHIVED") throw new Error("Archived campaigns cannot be restored.");
    if (!a.expectedStatus || a.expectedStatus !== before.state) throw new Error("Expected status is missing or stale. Preview again.");
    if (before.state === a.status) return ok({ applied: false, unchanged: true, change });
    const { api, region, profileId } = scoped(config, a.accountId);
    const result = await api.request<{ campaigns?: { success?: { campaignId: string }[]; error?: unknown[] } }>(region, "/sp/campaigns", profileId, "PUT", { campaigns: [{ campaignId: a.campaignId, state: a.status }] }, "application/vnd.spCampaign.v3+json");
    if (result.campaigns?.error?.length || !result.campaigns?.success?.some(s => String(s.campaignId) === a.campaignId)) return { isError: true, ...ok({ applied: false, change, message: "Amazon did not acknowledge a successful campaign update. Read the campaign before retrying." }) };
    try { const after = await campaign(config, a.accountId, a.campaignId); return ok({ applied: true, change, observedStatus: after.state, verified: after.state === a.status }); }
    catch { return ok({ applied: true, change, verified: false, message: "Update acknowledged. Read campaign status before retrying." }); }
  });
}
