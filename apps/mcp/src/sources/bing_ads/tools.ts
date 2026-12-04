import { BING_REPORT_COLUMNS } from "./catalog";
import { z } from "zod";
import { BingApiError, BingClient, bingErrorDetails, bingErrorLabel, bingId, type BingConfig, type BingErrorDetail, type BingRow } from "./client";
import { BING_OPERATIONS, type BingOperation } from "./operations";
import schema from "./schema.json";
import { bingAdCreatives } from "./creatives";
import { searchLocations, type LocationQuery } from "./locations";
import { renamePreview } from "../../rename";
import { normalizeEmail, sha256Hex } from "../../audience-hash";
import { BING_ALERT_TIMEZONES, pollBingReport, reportReceipt, verifyReportReceipt } from "./reporting";
type Shape = Record<string, z.ZodTypeAny>;
type Collector = { tool(name: string, description: string, shape: Shape, handler: (args: BingRow) => Promise<unknown>): void };
export type BingToolConfig = BingConfig & { allowedAccounts: Readonly<Record<string, string>>; jobSigningKey?: string };
const id = z.string().refine(s => { try { return bingId(s) === s; } catch { return false; } }).describe("Numeric Microsoft Advertising ID as a string, not an account number.");
const account = { accountId: id };
const campaignType = z.enum(["Search", "Shopping", "Audience", "PerformanceMax", "Hotel", "App"]).describe("Explicit native campaign type, used to verify parent ownership. Dynamic Search uses Search with DynamicSearchAdsSetting.");
const campaign = { ...account, campaignId: id, campaignType };
const group = { ...campaign, adGroupId: id };
const parent = { ...campaign, adGroupId: id.optional().describe("Ad group; omit for the campaign itself.") };
const level = (a: BingRow) => a.adGroupId ? { level: "group" as const, EntityType: "AdGroup", EntityId: String(a.adGroupId) } : { level: "campaign" as const, EntityType: "Campaign", EntityId: String(a.campaignId) };
const extensionTypes = ["SitelinkAdExtension", "CalloutAdExtension", "StructuredSnippetAdExtension", "ImageAdExtension", "CallAdExtension", "PriceAdExtension", "PromotionAdExtension", "LogoAdExtension", "ActionAdExtension", "LocationAdExtension", "FilterLinkAdExtension", "FlyerAdExtension", "VideoAdExtension", "DisclaimerAdExtension", "ReviewAdExtension", "AppAdExtension"] as const;
const native = z.record(z.string(), z.unknown()).describe("Native Microsoft REST fields; read bing_get_write_schema. REST Type discriminators can differ from SOAP class names. Provider eligibility is checked only on confirmed execution.");
const confirm = z.boolean().default(false).describe("False returns a local preview. True executes the specifically authorized change.");
export const bingOutput = (data: unknown, error = false) => ({ ...(error ? { isError: true } : {}), content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const GUIDE = {
  state: "sandbox_private_preview", environment: "Explicit per connection; never inferred from an account ID.",
  coverage: "Account discovery, campaigns, ad groups, ads, keywords, negative keywords, ad extensions (assets), configured targeting, audiences, UET, conversion goals, uploaded image metadata and Performance Max asset groups. Dedicated create/update tools expose native Microsoft fields; read their schemas first.",
  discovery: "Inspect the full capability catalog. Absence from a short initial tool list does not mean a feature is unsupported.",
  safety: "Every write previews by default. Campaigns, groups, ads, keywords and asset groups are created Paused. Production writes require a server-side release flag and a paid plan. No payment or billing tools. Nested updates may replace existing lists or settings; read current configuration first.",
  validation: "Live sandbox checks on 2026-09-11 verified OAuth/refresh, Search, Audience, Dynamic Search and Performance Max chains, native configuration/targeting/audience writes, CPM campaign/group creation, image inventory and actual JPEG retrieval. Video import and description update succeeded; Microsoft processed the 8-second asset to Active. Final inventory: 6 campaigns, 5 groups, 5 ads and 2 asset groups Paused. All seven report types completed with 0 rows and no report file. Validation covers these exact configurations, not every subtype or objective. On 2026-09-14, Microsoft work-account OAuth, renewal, account discovery/selection and hosted MCP reads passed on our owned production account. Search campaign/group/ad/keyword paused creation and update passed with Google identity; hosted Microsoft-identity campaign preview, confirmed update and read-back passed. Unselected account access and deselection were refused.",
  limitations: "Video ad creation is not validated: Microsoft returned HTTP 500 in this sandbox, and ManualCpv campaign creation was rejected with code 4701; these results do not establish universal production limitations. Shopping, Hotel and app campaigns, production delivery/attribution, populated report downloads and OAuth from another Entra tenant remain unvalidated. Microsoft Entra publisher verification completed on 2026-09-15. Creative performance galleries, native-ID show_creatives and the unified reporting planner are not connected for Microsoft. Hosted MCP was tested through the MCP SDK; a Claude/ChatGPT Microsoft-specific conversation is not part of that evidence. Deployment and connection availability are reported by get_capabilities.",
};
class BingRejection extends Error {
  constructor(readonly details: BingErrorDetail[]) {
    super(`Microsoft Advertising refused this request${details.length ? ` (${details.map(bingErrorLabel).join(", ")})` : ""}. Nothing was created or changed; correct it before trying again.`);
  }
}
class BingPartialWrite extends Error {
  constructor(readonly result: BingRow, readonly details: BingErrorDetail[], created: number, sent: number) {
    super(`Microsoft Advertising applied part of this request (${created} of ${sent}): ${details.map(bingErrorLabel).join(", ")}. Inspect the returned IDs before any retry; never replay it.`);
  }
}
function returnedIds(r: BingRow): unknown[] | null {
  const lists = Object.entries(r).filter(([k, v]) => /(Ids|Identities)$/.test(k) && Array.isArray(v)).map(([, v]) => v as unknown[]);
  if (!lists.length) return null;
  return lists.flat().flatMap(v => v && typeof v === "object" ? Array.isArray((v as BingRow).Ids) ? (v as BingRow).Ids as unknown[] : [(v as BingRow).Id ?? null] : [v]);
}
export function settleBingWrite(r: BingRow): BingRow {
  const errors = [r.PartialErrors, r.NestedPartialErrors].flatMap(v => Array.isArray(v) ? v : []);
  if (!errors.length) return r;
  const details = bingErrorDetails(errors), ids = returnedIds(r);
  if (ids?.length && ids.every(id => id != null)) return { ...r, warnings: details };
  if (!ids || ids.every(id => id == null)) throw new BingRejection(details);
  throw new BingPartialWrite(r, details, ids.filter(id => id != null).length, ids.length);
}
const AUDIENCE_TYPES: Record<string, string> = { CustomAudience: "Custom", InMarketAudience: "InMarket", ProductAudience: "Product" };
function setup(collector: Collector, config: BingToolConfig, writes = false) {
  const api = new BingClient(config);
  const allowed = Object.freeze({ ...config.allowedAccounts });
  const scope = (a: BingRow) => {
    const accountId = bingId(a.accountId);
    if (!Object.hasOwn(allowed, accountId)) throw new Error("Microsoft Advertising account is not selected.");
    return { accountId, customerId: bingId(allowed[accountId]) };
  };
  const call = async (a: BingRow, op: BingOperation, body: BingRow) => {
    const result = await api.request(op, body, scope(a));
    return BING_OPERATIONS[op].write ? settleBingWrite(result) : result;
  };
  const list = (r: BingRow, field: string): BingRow[] => {
    if (!Array.isArray(r[field])) throw new Error("Microsoft Advertising returned an incomplete entity list.");
    return (r[field] as unknown[]).filter(v => v && typeof v === "object") as BingRow[];
  };
  const own = async (a: BingRow, level: "account" | "campaign" | "group" = "account") => {
    const selected = scope(a);
    const r = (await call(a, "getaccount", { AccountId: selected.accountId })).Account as BingRow;
    if (!r || bingId(r.Id) !== selected.accountId || bingId(r.ParentCustomerId) !== selected.customerId) throw new Error("Microsoft Advertising account/customer scope mismatch.");
    if (level === "account") return;
    const campaigns = list(await call(a, "getcampaignsbyids", { AccountId: selected.accountId, CampaignIds: [a.campaignId], CampaignType: a.campaignType }), "Campaigns");
    if (!campaigns.some(c => String(c.Id) === a.campaignId)) throw new Error("Microsoft Advertising campaign is not in the selected account/type.");
    if (level === "group") {
      const groups = list(await call(a, "getadgroupsbyids", { CampaignId: a.campaignId, AdGroupIds: [a.adGroupId] }), "AdGroups");
      if (!groups.some(g => String(g.Id) === a.adGroupId)) throw new Error("Microsoft Advertising ad group is not in the selected campaign.");
    }
  };
  const add = (name: string, description: string, shape: Shape, fn: (a: BingRow) => Promise<unknown>) => collector.tool(`bing_${name}`, description, shape, async raw => {
    try { return bingOutput(await fn(z.object(shape).strict().parse(raw))); }
    catch (e) {
      if (writes && (e instanceof BingRejection || e instanceof BingApiError && e.refused)) return bingOutput({
        error: e instanceof BingApiError ? `Microsoft Advertising refused this request (HTTP ${e.status}${e.details.length ? `: ${e.details.map(bingErrorLabel).join(", ")}` : e.codes.length ? `: ${e.codes.join(", ")}` : ""}). Nothing was created or changed; correct it before trying again.` : e.message,
        applied: false, outcome: "rejected", errors: e.details }, true);
      return bingOutput({ error: e instanceof Error ? e.message : "Microsoft Advertising request failed", ...(e instanceof BingPartialWrite ? { applied: "partial", errors: e.details, result: e.result } : {}), retry: "Reconcile uncertain writes before retrying; a local preview is not provider acceptance." }, true);
    }
  });
  return { api, scope, call, list, own, add };
}
export function registerBingTools(collector: Collector, config: BingToolConfig) {
  const { api, scope, call, own, add } = setup(collector, config);
  add("list_ad_creatives", "Retrieve actual image representations linked to account-owned ads and Performance Max asset groups, preserving parent IDs/names. Bounded inventory; no inferred delivery, video contents or KPI attribution.", { ...account, campaignIds: z.array(id).min(1).max(20).optional(), limit: z.number().int().min(1).max(60).default(24), maxCampaigns: z.number().int().min(1).max(20).default(10), maxGroups: z.number().int().min(1).max(30).default(15) }, async a => {
    await own(a);
    return bingAdCreatives((op, body) => call(a, op, body), String(a.accountId), { limit: Number(a.limit), maxCampaigns: Number(a.maxCampaigns), maxGroups: Number(a.maxGroups), campaignIds: a.campaignIds as string[] | undefined });
  });
  add("get_videos", "Read account video assets and processing status. Active means the media is ready, not that an ad is delivering. Video access depends on account eligibility; use returned failure codes.", { ...account, videoIds: z.array(id).min(1).max(100).optional(), page: z.number().int().min(0).default(0), pageSize: z.number().int().min(1).max(100).default(50) }, async a => {
    await own(a); return call(a, "getvideosbyids", { VideoIds: a.videoIds ?? null, PageInfo: { Index: a.page, Size: a.pageSize } });
  });
  add("get_reporting_schema", "Read the pinned Microsoft report types, supported native columns and official references. Select columns for a compatible report type; a catalog entry is not evidence of populated or production data.", {}, async () => BING_REPORT_COLUMNS);
  add("get_setup_guide", "Microsoft Ads connector coverage, sandbox validation and remaining limitations. Read before claiming parity or unsupported features.", {}, async () => ({ ...GUIDE, state: config.environment === "production" ? "production" : "sandbox_private_preview", productionWritesEnabled: config.allowProductionWrites === true }));
  add("get_write_schema", "Pinned Microsoft native entity fields. Read each polymorphic object's documentation for its REST Type value. Schemas describe the API; account eligibility remains separate.", { entity: z.enum(Object.keys(schema.entities) as [keyof typeof schema.entities, ...(keyof typeof schema.entities)[]]) }, async a => ({ checkedAt: schema.checkedAt, ...schema.entities[a.entity as keyof typeof schema.entities], writes: GUIDE.safety }));
  add("health_check", "Read the selected account and confirm sandbox/production, customer and currency. This does not validate every feature.", account, async a => { await own(a); return { environment: config.environment, identityProvider: config.identityProvider, scope: scope(a), ...(await call(a, "getaccount", { AccountId: a.accountId })) }; });
  add("get_campaigns", "Read native campaign configuration, budget, settings and status for an explicit campaign type. Repeat for other types to inventory the whole account.", { ...account, campaignType }, async a => { await own(a); return call(a, "getcampaignsbyaccountid", { AccountId: a.accountId, CampaignType: a.campaignType }); });
  add("get_ad_groups", "Read ad groups and native configuration in an owned campaign.", campaign, async a => { await own(a, "campaign"); return call(a, "getadgroupsbycampaignid", { CampaignId: a.campaignId }); });
  add("get_ads", "Read ads including native creative assets, URLs and status. AdTypes explicitly controls the returned formats.", { ...group, adTypes: z.array(z.enum(["ResponsiveSearch", "ResponsiveAd", "DynamicSearch", "Product", "AppInstall", "ExpandedText", "Text"])).min(1).max(7) }, async a => { await own(a, "group"); return call(a, "getadsbyadgroupid", { AdGroupId: a.adGroupId, AdTypes: a.adTypes }); });
  add("get_keywords", "Read keywords, match types, bids and status from an owned ad group.", group, async a => { await own(a, "group"); return call(a, "getkeywordsbyadgroupid", { AdGroupId: a.adGroupId }); });
  add("get_targeting", "Read actual configured campaign or group targeting, separately by criterion type. Includes inclusion/exclusion criterion objects; this is configuration, not demographic performance.", { ...campaign, adGroupId: id.optional(), criterionType: z.enum(["Age", "Gender", "DayTime", "Device", "Location", "LocationIntent", "Radius", "RemarketingList", "CustomAudience", "InMarketAudience", "ProductAudience", "CombinedList", "CustomerList", "SimilarRemarketingList", "ImpressionBasedRemarketingList", "Webpage", "ProductPartition", "Genre"]) }, async a => { await own(a, a.adGroupId ? "group" : "campaign"); return a.adGroupId ? call(a, "getadgroupcriterionsbyids", { AdGroupId: a.adGroupId, AdGroupCriterionIds: null, CriterionType: a.criterionType }) : call(a, "getcampaigncriterionsbyids", { CampaignId: a.campaignId, CampaignCriterionIds: null, CriterionType: a.criterionType }); });
  add("get_audiences", "Read accessible audience configuration for one explicit type. An empty audience does not establish matchability or targetability.", { ...account, type: z.enum(["RemarketingList", "CustomAudience", "InMarketAudience", "ProductAudience", "CombinedList", "CustomerList", "ImpressionBasedRemarketingList", "CustomSegment"]), audienceIds: z.array(id).min(1).max(100).optional() }, async a => { await own(a); return call(a, "getaudiencesbyids", { AudienceIds: a.audienceIds ?? null, Type: AUDIENCE_TYPES[String(a.type)] ?? a.type }); });
  add("get_uet_tags", "Read UET tracking tag configuration. No website tracking code is installed by this operation.", { ...account, tagIds: z.array(id).min(1).max(100).optional() }, async a => { await own(a); return call(a, "getuettagsbyids", { TagIds: a.tagIds ?? null }); });
  add("get_conversion_goals", "Read conversion-goal configuration; this does not establish that events are flowing.", { ...account, goalIds: z.array(id).min(1).max(100).optional(), type: z.enum(["Url", "Event", "Duration", "PagesViewedPerVisit", "OfflineConversion", "AppInstall"]) }, async a => { await own(a); return call(a, "getconversiongoalsbyids", { ConversionGoalIds: a.goalIds ?? null, ConversionGoalTypes: a.type }); });
  add("get_media", "Read metadata of uploaded Microsoft Ads media by ID in the selected account.", { ...account, mediaIds: z.array(id).min(1).max(100) }, async a => { await own(a); return call(a, "getmediametadatabyids", { MediaIds: a.mediaIds }); });
  add("get_asset_groups", "Read Performance Max asset groups with native creative configuration and status.", { ...account, campaignId: id }, async a => { a.campaignType = "PerformanceMax"; await own(a, "campaign"); return call(a, "getassetgroupsbycampaignid", { CampaignId: a.campaignId }); });
  add("get_negative_keywords", "Read the negative keywords of an owned campaign or ad group.", parent, async a => {
    const target = level(a); await own(a, target.level);
    return call(a, "getnegativekeywordsbyentityids", { EntityIds: [target.EntityId], EntityType: target.EntityType, ...(a.adGroupId ? { ParentEntityId: a.campaignId } : {}) });
  });
  add("get_ad_extensions", "Read the ad extensions (assets) attached to an owned campaign or ad group, with their native content.", { ...parent, types: z.array(z.enum(extensionTypes)).min(1).max(16).default([...extensionTypes]).describe("Extension types to read.") }, async a => {
    const target = level(a); await own(a, target.level);
    return call(a, "getadextensionsassociations", { AccountId: a.accountId, AdExtensionType: (a.types as string[]).join(", "), AssociationType: target.EntityType, EntityIds: [target.EntityId] });
  });
  add("get_geo_file", "Get Microsoft's current geographic targeting catalog download link. Use its active Location IDs; never reuse Google location IDs.", account, async a => { await own(a); return call(a, "getgeolocationsfileurl", { Version: "2.0", LanguageLocale: "en", CompressionType: "GZip" }); });
  const iso2 = z.string().regex(/^[A-Z]{2}$/).describe("ISO 3166-1 alpha-2 country code, e.g. FR.");
  add("search_locations", "Find Microsoft location IDs (LocationCriterion) in Microsoft's current geographic targeting catalog: countries by ISO code, and regions or states, cities and postal codes by their English name within one country. Returns the Active candidates with their display names; a name with several candidates is ambiguous. Write \"Springfield, Missouri\" to name a city with its region. Read-only.", {
    ...account, countries: z.array(iso2).max(60).default([]),
    places: z.array(z.object({ kind: z.enum(["region", "city", "postal_code"]), name: z.string().trim().min(1).max(100), countryCode: iso2 }).strict()).max(6000).default([]),
  }, async a => {
    await own(a);
    const file = await call(a, "getgeolocationsfileurl", { Version: "2.0", LanguageLocale: "en", CompressionType: "GZip" });
    const found = await searchLocations(file.FileUrl, a.countries as string[], a.places as LocationQuery[]);
    return { dataKind: "microsoft_locations", fileLastModified: file.LastModifiedTimeUtc ?? null, ...found, readOnly: true, limitations: ["Names are matched in Microsoft's English display names, without accents or punctuation."] };
  });
  add("get_insights", "Submit an asynchronous Microsoft Ads report for the selected account. Poll the signed receipt with bing_get_report. Native column compatibility and sandbox data availability apply.", { ...account, reportType: z.enum(["AccountPerformanceReportRequest", "CampaignPerformanceReportRequest", "AdGroupPerformanceReportRequest", "AdPerformanceReportRequest", "KeywordPerformanceReportRequest", "AgeGenderAudienceReportRequest", "GeographicPerformanceReportRequest", "ProductDimensionPerformanceReportRequest"]), aggregation: z.enum(["Daily", "Summary"]).default("Daily").describe("Summary returns period totals; omit TimePeriod to avoid splitting rows."), reportTimeZone: z.enum(Object.keys(BING_ALERT_TIMEZONES) as [string, ...string[]]).optional().describe("Explicit native Microsoft reporting timezone. Omitted retains the provider Pacific default."), returnOnlyCompleteData: z.boolean().default(false).describe("Require complete provider reporting data; use for historical complete-day alerts."), campaignId: id.optional(), since: z.string().date(), until: z.string().date(), columns: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,79}$/)).min(1).max(50).describe("Native Microsoft report columns compatible with reportType; see bing_get_reporting_schema.") }, async a => {
    if (String(a.until) < String(a.since)) throw new Error("Microsoft Advertising report date range is reversed.");
    if (!config.jobSigningKey) throw new Error("Microsoft Advertising report signing key missing.");
    const supported = BING_REPORT_COLUMNS.reports[a.reportType as keyof typeof BING_REPORT_COLUMNS.reports].columns;
    if ((a.columns as string[]).some(column => !supported.includes(column))) throw new Error("Microsoft Advertising columns are incompatible with this report type.");
    if (a.campaignId && a.reportType === "AccountPerformanceReportRequest") throw new Error("Account reports do not support campaign scope.");
    await own(a); const date = (s: unknown) => { const [Year, Month, Day] = String(s).split("-").map(Number); return { Year, Month, Day }; };
    const r = await call(a, "submitgeneratereport", { ReportRequest: { Type: a.reportType, ReportName: "Get MCP Ads", Format: "Csv", FormatVersion: "2.0", Aggregation: a.aggregation, ExcludeReportHeader: true, ExcludeReportFooter: true, ReturnOnlyCompleteData: a.returnOnlyCompleteData, Columns: [...new Set([...(a.reportType === "ProductDimensionPerformanceReportRequest" ? ["AccountNumber"] : ["AccountId"]), ...(a.columns as string[])])], Scope: a.campaignId ? { Campaigns: [{ AccountId: a.accountId, CampaignId: a.campaignId }] } : { AccountIds: [a.accountId] }, Time: { ...(a.reportTimeZone ? { ReportTimeZone: a.reportTimeZone } : {}), CustomDateRangeStart: date(a.since), CustomDateRangeEnd: date(a.until) } } });
    if (typeof r.ReportRequestId !== "string") throw new Error("Microsoft Advertising report request ID missing.");
    return { status: "Submitted", receipt: await reportReceipt(config.jobSigningKey, { environment: config.environment, identityProvider: config.identityProvider }, String(a.accountId), r.ReportRequestId), next: "bing_get_report", dataValidation: "Report acceptance does not establish that rows or metrics are populated." };
  });
  add("get_report", "Poll and download a Microsoft Ads report bound to this selected account and environment. Returns up to 2,000 CSV rows; narrow the range if truncated. Empty sandbox output is not production performance evidence.", { ...account, receipt: z.string().max(3000) }, async a => {
    const job = await verifyReportReceipt(String(a.receipt), config.jobSigningKey ?? "", { environment: config.environment, identityProvider: config.identityProvider }, String(a.accountId));
    await own(a); return pollBingReport(api, job, scope(a));
  });
}
function imageSubTypes(data: BingRow): BingRow {
  if (!Array.isArray(data.Images)) return data;
  return { ...data, Images: data.Images.map(link => {
    const asset = link && typeof link === "object" ? (link as BingRow).Asset as BingRow | undefined : undefined;
    const sub = typeof asset?.SubType === "string" ? asset.SubType.replace(/^ImageMedia(\d+)x(\d+)$/, "ImageMedia$1X$2") : undefined;
    return sub && sub !== asset!.SubType ? { ...(link as BingRow), Asset: { ...asset, SubType: sub } } : link;
  }) };
}
function payload(raw: unknown, a: BingRow, create: boolean, paused: boolean): BingRow {
  const data = { ...(raw as BingRow) };
  for (const field of ["AccountId", "ParentId"]) if (data[field] != null && String(data[field]) !== a.accountId) throw new Error("Microsoft Advertising payload account mismatch.");
  if (create && data.Id != null) throw new Error("New Microsoft Advertising entities must not specify an Id.");
  if (data.CustomerShare != null || data.CustomerId != null) throw new Error("Cross-customer sharing is not exposed by this connector.");
  if (paused) {
    if (data.Status != null && !["Paused", ...(create ? [] : ["Active"])].includes(String(data.Status))) throw new Error("Create advertising entities Paused; updates allow only Paused or Active.");
    if (create) data.Status = "Paused";
  }
  return data;
}
export function registerBingWrites(collector: Collector, config: BingToolConfig) {
  const { scope, call, own, list, add } = setup(collector, config, true);
  const specs = [
    ["campaign", "addcampaigns", "updatecampaigns", "Campaigns", account, "account"],
    ["ad_group", "addadgroups", "updateadgroups", "AdGroups", campaign, "campaign"],
    ["ad", "addads", "updateads", "Ads", group, "group"],
    ["keyword", "addkeywords", "updatekeywords", "Keywords", group, "group"],
    ["audience", "addaudiences", "updateaudiences", "Audiences", account, "account"],
  ] as const;
  for (const [kind, createOp, updateOp, field, shape, level] of specs) for (const create of [true, false]) {
    const updateShape: Shape = create ? {} : { id, ...(kind === "campaign" ? { campaignType } : {}) };
    add(`${create ? "create" : "update"}_${kind}`, `${create ? "Create" : "Update"} a Microsoft Ads ${kind} with native fields. Preview by default. Ad entities are created Paused. Read bing_get_write_schema and current configuration first.`, { ...shape, ...updateShape, data: native, confirm }, async a => {
      scope(a);
      const data = kind === "ad" ? imageSubTypes(payload(a.data, a, create, true)) : payload(a.data, a, create, kind !== "audience");
      if (!create) { if (data.Id != null && String(data.Id) !== a.id) throw new Error("Microsoft Advertising update ID mismatch."); data.Id = a.id; }
      if (kind === "campaign" && create) campaignType.parse(data.CampaignType);
      if (kind === "audience") { if (data.Scope && data.Scope !== "Account") throw new Error("Audience sharing across accounts is not exposed."); if (create) { data.Scope = "Account"; data.ParentId = a.accountId; } }
      const body: BingRow = { [field]: [data], ...(kind === "campaign" ? { AccountId: a.accountId } : kind === "ad_group" ? { CampaignId: a.campaignId } : ["ad", "keyword"].includes(kind) ? { AdGroupId: a.adGroupId } : {}) };
      const operation = create ? createOp : updateOp;
      if (!a.confirm) return { preview: true, environment: config.environment, operation, body, providerValidation: false, ownership: "Validated on confirmed execution" };
      await own(a, level);
      if (!create) {
        let current: BingRow[];
        if (kind === "campaign") { await own({ ...a, campaignId: a.id }, "campaign"); current = [{ Id: a.id }]; }
        else if (kind === "ad_group") current = list(await call(a, "getadgroupsbycampaignid", { CampaignId: a.campaignId }), "AdGroups");
        else if (kind === "ad") { if (typeof data.Type !== "string") throw new Error("Microsoft Advertising ad Type required for update."); current = list(await call(a, "getadsbyadgroupid", { AdGroupId: a.adGroupId, AdTypes: [data.Type] }), "Ads"); }
        else if (kind === "keyword") current = list(await call(a, "getkeywordsbyadgroupid", { AdGroupId: a.adGroupId }), "Keywords");
        else { if (typeof data.Type !== "string") throw new Error("Microsoft Advertising audience Type required for update."); current = list(await call(a, "getaudiencesbyids", { AudienceIds: [a.id], Type: data.Type }), "Audiences"); }
        if (!current.some(r => String(r.Id) === a.id)) throw new Error("Microsoft Advertising entity is not in the selected parent.");
        if (kind === "audience" && current.some(r => String(r.Id) === a.id && (r.Scope !== "Account" || String(r.ParentId) !== a.accountId))) throw new Error("Updating shared audiences is not exposed; select an account-owned audience.");
      }
      return call(a, operation, body);
    });
  }
  add("apply_customer_list_user_data", "Add or remove people on an account-owned Microsoft customer list (CustomerList audience). Emails are normalized and SHA-256 hashed by the server; the preview and the answer carry counts, never the addresses. Microsoft accepts emails only. Customer data needs the Customer Match terms: accepted once in the Microsoft Advertising UI, or by acceptCustomerMatchTerms on behalf of the account owner who explicitly agreed. Preview by default; a list serves only once Microsoft matches at least 300 people.", {
    ...account, audienceId: id.describe("ID of a CustomerList audience owned by the selected account."),
    actionType: z.enum(["Add", "Remove"]).default("Add").describe("Add uploads people; Remove takes them off the list."),
    members: z.array(z.object({ email: z.string().trim().min(3).max(320).describe("Email address of a person who gave consent; hashed with SHA-256 by the server before upload.") }).strict()).min(1).max(1000).describe("People who agreed to it, one email each. Raw addresses are never sent to Microsoft, returned or logged."),
    acceptCustomerMatchTerms: z.boolean().optional().describe("True only when the account owner explicitly accepts Microsoft's Customer Match terms for this upload. Omit when they were accepted in the Microsoft Advertising UI; false makes Microsoft refuse (8003)."),
    confirm,
  }, async a => {
    scope(a);
    const members = a.members as { email: string }[];
    const items = await Promise.all(members.map(m => sha256Hex(normalizeEmail(m.email))));
    const body = { CustomerListUserData: { ActionType: a.actionType, AudienceId: a.audienceId, CustomerListItemSubType: "Email", CustomerListItems: items, ...(a.acceptCustomerMatchTerms === undefined ? {} : { AcceptCustomerMatchTerm: a.acceptCustomerMatchTerms }) } };
    const summary = { operation: "applycustomerlistuserdata", audienceId: a.audienceId, actionType: a.actionType, members: members.length, acceptCustomerMatchTerms: a.acceptCustomerMatchTerms ?? "not sent: Microsoft uses the terms acceptance recorded on the account and refuses the upload if there is none", hashing: "SHA-256 of the trimmed lowercase email" };
    if (!a.confirm) return { preview: true, environment: config.environment, ...summary, providerValidation: false };
    await own(a);
    const lists = list(await call(a, "getaudiencesbyids", { AudienceIds: [a.audienceId], Type: "CustomerList" }), "Audiences");
    if (!lists.some(r => String(r.Id) === a.audienceId && r.Scope === "Account" && String(r.ParentId) === a.accountId)) throw new Error("This audience is not a customer list owned by the selected account. Nothing was uploaded.");
    const r = await call(a, "applycustomerlistuserdata", body);
    return { applied: true, ...summary, warnings: r.warnings ?? [] };
  });
  const name = (max: number, min = 1) => z.string().trim().min(min).max(max).describe(`New name, ${min} to ${max} characters, unique among its siblings. This is the only thing the call changes.`);
  add("rename_campaign", "Rename a Microsoft Ads campaign. The name is the only thing that changes. Preview by default.", { ...campaign, name: name(128), confirm }, async a => {
    scope(a);
    if (!a.confirm) return renamePreview("bing_rename_campaign", String(a.campaignId), String(a.name), { environment: config.environment });
    await own(a, "campaign");
    return call(a, "updatecampaigns", { AccountId: a.accountId, Campaigns: [{ Id: a.campaignId, Name: a.name }] });
  });
  add("delete_campaign", "Delete one Microsoft Ads campaign of the selected account, with its ad groups, ads and keywords. Microsoft cannot restore it; pausing (bing_update_campaign Status Paused) is the reversible choice. Ownership is read first. Preview by default; apply only after the person explicitly asked for this deletion. Never part of a Launcher flow.", { ...campaign, confirm }, async a => {
    scope(a);
    if (!a.confirm) return { preview: true, environment: config.environment, operation: "deletecampaigns", campaignId: a.campaignId, permanent: true, providerValidation: false, message: "Preview only. Ask the person to confirm this exact deletion, then repeat with confirm:true." };
    await own(a, "campaign");
    const result = await call(a, "deletecampaigns", { AccountId: a.accountId, CampaignIds: [a.campaignId] });
    let after: BingRow | undefined, readFailed = false;
    try { after = list(await call(a, "getcampaignsbyids", { AccountId: a.accountId, CampaignIds: [a.campaignId], CampaignType: a.campaignType }), "Campaigns").find(c => String(c.Id) === a.campaignId); } catch { readFailed = true; }
    return { applied: true, deleted: { campaignId: a.campaignId }, result, verification: { confirmed: !readFailed && (!after || after.Status === "Deleted"), status: readFailed ? "read failed" : after?.Status ?? "not returned" } };
  });
  add("delete_ad_group", "Delete one Microsoft Ads ad group of the selected campaign, with its ads and keywords. Microsoft cannot restore it; pausing (bing_update_ad_group Status Paused) is the reversible choice. Ownership is read first. Preview by default; apply only after the person explicitly asked for this deletion. Never part of a Launcher flow.", { ...group, confirm }, async a => {
    scope(a);
    if (!a.confirm) return { preview: true, environment: config.environment, operation: "deleteadgroups", adGroupId: a.adGroupId, permanent: true, providerValidation: false, message: "Preview only. Ask the person to confirm this exact deletion, then repeat with confirm:true." };
    await own(a, "group");
    const result = await call(a, "deleteadgroups", { CampaignId: a.campaignId, AdGroupIds: [a.adGroupId] });
    let after: BingRow | undefined, readFailed = false;
    try { after = list(await call(a, "getadgroupsbyids", { CampaignId: a.campaignId, AdGroupIds: [a.adGroupId] }), "AdGroups").find(g => String(g.Id) === a.adGroupId); } catch { readFailed = true; }
    return { applied: true, deleted: { adGroupId: a.adGroupId }, result, verification: { confirmed: !readFailed && (!after || after.Status === "Deleted"), status: readFailed ? "read failed" : after?.Status ?? "not returned" } };
  });
  add("rename_ad_group", "Rename a Microsoft Ads ad group. The name is the only thing that changes. Preview by default.", { ...group, name: name(256), confirm }, async a => {
    scope(a);
    if (!a.confirm) return renamePreview("bing_rename_ad_group", String(a.adGroupId), String(a.name), { environment: config.environment });
    await own(a, "group");
    return call(a, "updateadgroups", { CampaignId: a.campaignId, AdGroups: [{ Id: a.adGroupId, Name: a.name }] });
  });
  add("rename_account", "Rename the selected Microsoft Ads account. Microsoft only accepts a full account update, so the account is read and written back unchanged except for its name. Preview by default.", { ...account, name: name(100, 3), confirm }, async a => {
    scope(a);
    if (!a.confirm) return renamePreview("bing_rename_account", String(a.accountId), String(a.name), { environment: config.environment });
    await own(a);
    const current = (await call(a, "getaccount", { AccountId: a.accountId })).Account as BingRow;
    return call(a, "updateaccount", { Account: { ...current, Name: a.name } });
  });
  add("import_video", "Import a video from your directly downloadable HTTPS file into the selected account. Microsoft fetches and transcodes the source asynchronously; a returned ID is not readiness. Preview first, then poll bing_get_videos. Does not create or activate an ad.", { ...account, sourceUrl: z.string().url().refine(s => { const u = new URL(s); return u.protocol === "https:" && !u.username && !u.password && !u.port && !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/.test(u.hostname); }, "Use a public HTTPS video URL.").describe("Public directly downloadable HTTPS video file owned by you; Microsoft fetches this URL asynchronously."), description: z.string().min(1).max(500).describe("Description to identify this video asset in the selected account."), confirm }, async a => {
    scope(a); const body = { Videos: [{ SourceUrl: a.sourceUrl, Description: a.description }] };
    if (!a.confirm) return { preview: true, operation: "addvideos", environment: config.environment, body, providerValidation: false };
    await own(a); const added = await call(a, "addvideos", body) as BingRow;
    const ids = (Array.isArray(added?.VideoIds) ? added.VideoIds : []).filter((v: unknown) => v != null).map(String);
    if (!ids.length) return added;
    let videos: BingRow[] = [];
    try { videos = list(await call(a, "getvideosbyids", { VideoIds: ids }), "Videos"); } catch { return added; }
    const reused = videos.filter(v => v.Description !== a.description);
    if (!reused.length) return added;
    return { ...added, existing: true, reusedVideos: reused.map(v => ({ id: String(v.Id), description: v.Description ?? null })), message: "Microsoft already had a video from this source URL and returned its ID: no new video was created and the description given here was not applied. Use bing_update_video to change its description." };
  });
  add("update_video", "Update the description of an account-owned video asset. Does not alter delivery or replace the video source. Preview by default; read-back with bing_get_videos.", { ...account, videoId: id, description: z.string().min(1).max(500).describe("Replacement description for the selected account-owned video."), confirm }, async a => {
    scope(a); const body = { Videos: [{ Id: a.videoId, Description: a.description }] };
    if (!a.confirm) return { preview: true, operation: "updatevideos", environment: config.environment, body, providerValidation: false };
    await own(a); const current = list(await call(a, "getvideosbyids", { VideoIds: [a.videoId] }), "Videos");
    if (!current.some(v => String(v.Id) === a.videoId)) throw new Error("Microsoft Advertising video is not in the selected account.");
    return call(a, "updatevideos", body);
  });
  add("upload_image", "Upload image bytes to the selected Microsoft Ads library. Does not create or activate an ad. Local preview reports byte length without repeating the image body.", { ...account, base64: z.string().min(8).max(6_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/).describe("Base64 image bytes without a data-URL prefix; maximum 6 million encoded characters."), confirm }, async a => {
    scope(a); if (!a.confirm) return { preview: true, environment: config.environment, operation: "addmedia", encodedLength: String(a.base64).length, providerValidation: false };
    await own(a); return call(a, "addmedia", { AccountId: a.accountId, Media: [{ Type: "Image", MediaType: "GenericImage", Data: a.base64 }] });
  });
  add("create_asset_group", "Create a paused Performance Max asset group with text/image assets. Requires an eligible campaign and all required assets; local preview is not provider validation.", { ...account, campaignId: id, data: native, confirm }, async a => {
    scope(a); const data = imageSubTypes(payload(a.data, a, true, true)); const body = { CampaignId: a.campaignId, AssetGroups: [data] };
    if (!a.confirm) return { preview: true, environment: config.environment, operation: "addassetgroups", body, providerValidation: false };
    await own({ ...a, campaignType: "PerformanceMax" }, "campaign"); return call(a, "addassetgroups", body);
  });
  const includeInBidding = z.boolean().default(false).describe("True creates the goal Active and counted by automated bidding (MaxConversions) across the account. False keeps it paused and excluded.");
  for (const [name, operation, field] of [["uet_tag", "adduettags", "UetTags"], ["conversion_goal", "addconversiongoals", "ConversionGoals"]] as const) add(`create_${name}`, `Create a Microsoft Ads ${name} configuration. No website installation or event injection. Preview first; conversion goals are created paused and excluded from bidding${name === "conversion_goal" ? " unless includeInBidding" : ""}.`, { ...account, data: native, ...(name === "conversion_goal" ? { includeInBidding } : {}), confirm }, async a => {
    scope(a); const data = payload(a.data, a, true, false);
    if (name === "conversion_goal") { data.Scope = "Account"; data.Status = a.includeInBidding ? "Active" : "Paused"; data.ExcludeFromBidding = !a.includeInBidding; }
    const body = { [field]: [data] };
    if (!a.confirm) return { preview: true, environment: config.environment, operation, body, providerValidation: false };
    await own(a); return call(a, operation, body);
  });
  const criteria = z.union([native, z.array(native).min(1).max(10)]).describe("One native criterion, or a set Microsoft requires in one request (device criteria: Computers, Smartphones and Tablets together).");
  for (const isGroup of [false, true]) for (const update of [false, true]) add(`${update ? "update" : "add"}_${isGroup ? "ad_group" : "campaign"}_targeting`, `${update ? "Update" : "Add"} native ${isGroup ? "ad group" : "campaign"} targeting criteria. Read current targeting before edits; use Targets for demographic/geo/device/genre edits and Audience for audience associations. Does not clear unspecified criteria.`, { ...(isGroup ? group : campaign), criterionType: z.enum(["Targets", "Audience", "Webpage", "ProductPartition"]).describe("Mutation category: Targets for demographics/geo/devices; Audience for audience associations. Read operations use the specific criterion type."), data: criteria, confirm }, async a => {
    scope(a); const parent = isGroup ? "AdGroupId" : "CampaignId"; const parentId = isGroup ? a.adGroupId : a.campaignId;
    const list = (Array.isArray(a.data) ? a.data : [a.data]).map(raw => {
      const data = payload(raw, a, !update, false);
      if (data[parent] != null && data[parent] !== parentId) throw new Error("Microsoft Advertising criterion parent mismatch."); data[parent] = parentId;
      if (update) bingId(data.Id);
      return data;
    });
    const op = `${update ? "update" : "add"}${isGroup ? "adgroup" : "campaign"}criterions` as BingOperation;
    const body = { CriterionType: a.criterionType, [isGroup ? "AdGroupCriterions" : "CampaignCriterions"]: list };
    if (!a.confirm) return { preview: true, environment: config.environment, operation: op, body, providerValidation: false };
    await own(a, isGroup ? "group" : "campaign"); return call(a, op, body);
  });
  registerBingAssets(add, { scope, call, own, list }, config);
}
type Add = (name: string, description: string, shape: Shape, fn: (a: BingRow) => Promise<unknown>) => void;
type Calls = Pick<ReturnType<typeof setup>, "scope" | "call" | "own" | "list">;
function registerBingAssets(add: Add, { scope, call, own }: Calls, config: BingToolConfig) {
  add("add_negative_keywords", "Add negative keywords to an owned campaign or ad group. Exact or Phrase match only. Preview by default; existing negatives are kept.", { ...parent,
    keywords: z.array(z.object({ text: z.string().trim().min(1).max(100), matchType: z.enum(["Exact", "Phrase"]) }).strict()).min(1).max(100).describe("Negative keywords and their match types."), confirm }, async a => {
    scope(a); const target = level(a);
    const body = { EntityNegativeKeywords: [{ EntityId: target.EntityId, EntityType: target.EntityType, NegativeKeywords: (a.keywords as { text: string; matchType: string }[]).map(k => ({ Text: k.text, MatchType: k.matchType })) }] };
    if (!a.confirm) return { preview: true, environment: config.environment, operation: "addnegativekeywordstoentities", body, providerValidation: false };
    await own(a, target.level); return call(a, "addnegativekeywordstoentities", body);
  });
  add("create_ad_extension", "Create one ad extension (asset) in the account library: sitelink, callout, structured snippet, image, call, price, promotion, logo and other native types. It serves only once attached with bing_associate_ad_extension, under that entity's own status. Preview by default.", { ...account, data: native, confirm }, async a => {
    scope(a); const data = payload(a.data, a, true, false);
    if (!extensionTypes.includes(data.Type as typeof extensionTypes[number])) throw new Error(`Microsoft Advertising ad extension Type must be one of ${extensionTypes.join(", ")}.`);
    if (data.Status != null) throw new Error("Omit Status: an ad extension serves only through the paused campaign or ad group it is attached to.");
    const body = { AccountId: a.accountId, AdExtensions: [data] };
    if (!a.confirm) return { preview: true, environment: config.environment, operation: "addadextensions", body, providerValidation: false };
    await own(a); return call(a, "addadextensions", body);
  });
  add("associate_ad_extension", "Attach an account ad extension to an owned campaign or ad group. Account-level association is not exposed. Preview by default.", { ...parent, adExtensionId: id, confirm }, async a => {
    scope(a); const target = level(a);
    const body = { AccountId: a.accountId, AssociationType: target.EntityType, AdExtensionIdToEntityIdAssociations: [{ AdExtensionId: a.adExtensionId, EntityId: target.EntityId }] };
    if (!a.confirm) return { preview: true, environment: config.environment, operation: "setadextensionsassociations", body, providerValidation: false };
    await own(a, target.level); return call(a, "setadextensionsassociations", body);
  });
}
