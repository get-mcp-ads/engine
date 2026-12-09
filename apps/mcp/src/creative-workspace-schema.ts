import { amazonReportJobs, amazonAttribution, amazonAdProduct } from "./sources/amazon_ads/workspace-reports";
import { z } from "zod";
import { builtOnce, zodToJsonSchema } from "./json-schema";
import { metricDefinitions } from "./creative-metrics";

export const creativePlatform = z.enum(["tiktok_ads", "meta_ads", "pinterest_ads", "snapchat_ads", "reddit_ads", "google_ads", "amazon_ads", "openai_ads"]);
const legacySubjectId = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export const openaiCreativeAdId = /^ad_[A-Za-z0-9_-]{1,128}$/;
export const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => {
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, "Use a real calendar date (YYYY-MM-DD).");
const mediaType = z.enum(["all", "image", "video"]);
export const periodSpec = z.discriminatedUnion("type", [
  z.object({type: z.literal("none")}).strict(),
  z.object({type: z.literal("fixed"), since: calendarDate, until: calendarDate}).strict(),
  z.object({type: z.literal("relative"), preset: z.enum(["last_7_complete_days", "last_30_complete_days", "previous_month"]),
    timezone: z.string().max(100).default("UTC").refine(s => { try { new Intl.DateTimeFormat("en", {timeZone:s}); return true; } catch { return false; } }, "Use a valid IANA timezone.")}).strict(),
]);
export const viewConfig = z.object({
  platform: creativePlatform, account_id: z.string().trim().min(1).max(100), displayMode: z.enum(["gallery", "performance"]),
  periodSpec, attributionDays:amazonAttribution,adProduct:amazonAdProduct, metrics: z.array(z.string().min(1).max(120)).max(8).default(["spend", "impressions", "cpa"]),
  media_type: mediaType.default("all"), limit: z.number().int().min(1).max(60).default(24),
  filters: z.object({search:z.string().max(200), kind:mediaType}).strict().default({search:"",kind:"all"}),
  sort: z.object({key:z.string().max(120),direction:z.enum(["asc","desc"])}).strict().default({key:"spend",direction:"desc"}),
}).strict().superRefine((v, ctx) => {
  if (v.displayMode === "performance" && (v.periodSpec.type === "none" || !v.metrics.length)) ctx.addIssue({code:"custom",message:"Performance views require a period and at least one KPI."});
  if (v.periodSpec.type === "fixed" && v.periodSpec.since > v.periodSpec.until) ctx.addIssue({code:"custom",message:"since must be on or before until."});
  const keys = new Set(metricDefinitions(v.platform).map(m=>m.key));
  if (v.metrics.some(k=>!keys.has(k))) ctx.addIssue({code:"custom",message:"A saved KPI is not supported by this platform."});
});
export const saveViewArgs = z.object({id:z.string().guid().optional(),revision:z.number().int().min(1).optional(),name:z.string().trim().min(1).max(80),clientLabel:z.string().trim().max(80).optional(),config:viewConfig}).strict()
  .refine(v=>Boolean(v.id)===Boolean(v.revision), "Updating a view requires its id and current revision.");
export const openViewArgs = z.object({id:z.string().guid(),reportJobToken:z.string().max(8192).optional().describe("Amazon only: resume the report returned when opening this saved view.")}).strict();
export const deleteViewArgs = z.object({id:z.string().guid()}).extend({revision:z.number().int().min(1)}).strict();
export const listViewArgs = z.object({}).strict();
export const trendsArgs = z.object({
  platform:creativePlatform,account_id:z.string().trim().min(1).max(100),since:calendarDate,until:calendarDate,
  metrics:z.array(z.string().min(1).max(120)).min(1).max(8).default(["spend","impressions","ctr"]),
  subject:z.object({type:z.enum(["ad","asset_group_asset"]),ids:z.array(z.string().min(1).max(131)).min(1).max(10),asset_id:z.string().regex(legacySubjectId).optional()}).strict(),
  compare_previous:z.boolean().default(true),reportJobs:amazonReportJobs,attributionDays:amazonAttribution,adProduct:amazonAdProduct,
}).strict().superRefine((v,ctx)=>{
  if(v.subject.ids.some(id=>!(v.platform==="openai_ads"?openaiCreativeAdId:legacySubjectId).test(id))) ctx.addIssue({code:"custom",message:"Use native ad IDs for this source (ChatGPT Ads: ad_ identifiers).",path:["subject","ids"]});
  const days = (Date.parse(v.until)-Date.parse(v.since))/86400000+1;
  if (days<1 || days>(v.platform==="amazon_ads"?31:90)) ctx.addIssue({code:"custom",message:"Choose 1–90 days for daily trends, or at most 31 days for Amazon."});
  if (v.platform==="google_ads" ? v.subject.type!=="asset_group_asset" || !v.subject.asset_id : v.subject.type!=="ad" || Boolean(v.subject.asset_id)) ctx.addIssue({code:"custom",message:"Google PMax requires an asset ID and asset group IDs; other sources require ad IDs."});
  if(v.metrics.some(k=>!metricDefinitions(v.platform).some(m=>m.key===k))) ctx.addIssue({code:"custom",message:"A requested KPI is not supported by this platform."});
});
export type ViewConfig = z.infer<typeof viewConfig>;
export type SaveViewInput = z.infer<typeof saveViewArgs>;
export type TrendsInput = z.infer<typeof trendsArgs>;

const schema = (v:z.ZodTypeAny) => zodToJsonSchema(v, {$refStrategy:"none"});
export const WORKSPACE_TOOLS = [
  {name:"list_creative_views",description:"List your private saved creative views, grouped by client. Configurations are scoped to your user and organisation; no cached metrics or media are stored.",get inputSchema(){return builtOnce(this,()=>schema(listViewArgs));},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},
  {name:"save_creative_view",description:"Save the user's explicitly requested creative view configuration for reuse. Saves dates (fixed or relative), KPIs, filters and sort, never media or results. Private to this user in this organisation. To update supply id and current revision; do not save automatically.",get inputSchema(){return builtOnce(this,()=>schema(saveViewArgs));},annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:false}},
  {name:"open_creative_view",description:"Open a saved creative view with fresh source data. Resolves relative dates in its saved timezone and preserves Visuals versus Performance mode. Returns the interactive creative gallery.",get inputSchema(){return builtOnce(this,()=>schema(openViewArgs));},annotations:{readOnlyHint:true}},
  {name:"delete_creative_view",description:"Remove a user's saved view when explicitly requested. Requires current revision; soft deletion, no advertising data affected.",get inputSchema(){return builtOnce(this,()=>schema(deleteViewArgs));},annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:false}},
  {name:"get_creative_trends",description:"Read daily trends and exact period totals for explicitly selected ad IDs (TikTok, Meta, Pinterest, Snapchat, Reddit, ChatGPT Ads, Amazon Sponsored Products), or one Google PMax asset in selected asset groups. Up to 90 days (Amazon: 31) and 10 IDs. Amazon reports are asynchronous: repeat with reportJobs from nextAction; never treat PENDING as empty results. Optionally compares the equal-length previous period with the same IDs. Use relatedAds/relatedAssetGroups returned by the gallery. Whole-ad metrics are not isolated visual contribution. Missing values stay null; first delivery and fatigue are not inferred. Call only when trends or a period comparison are requested.",get inputSchema(){return builtOnce(this,()=>schema(trendsArgs));},annotations:{readOnlyHint:true}},
];
