import { openaiAdAccountId } from "@get-mcp-ads/db/openai-ads";
import { z } from "zod";
import { LANDING_SCHEMAS, type LandingConfig, type LandingSourceEvidence } from "./landing-schema";
import { builtOnce, zodToJsonSchema } from "./json-schema";
import { metricDefinitions } from "./creative-metrics";
import { calendarDate } from "./creative-workspace-schema";
import { ADJUST_BREAKDOWNS, adjustOptionsSchema } from "@get-mcp-ads/data/adjust";
import { APPSFLYER_BREAKDOWNS, appsFlyerOptionsSchema } from "@get-mcp-ads/data/appsflyer";
import { validAppsFlyerAppId, validAppsFlyerMetric } from "@get-mcp-ads/db/appsflyer";
export const businessPlatform=z.enum(["meta_ads","tiktok_ads","google_ads","pinterest_ads","ga4","search_console","adjust","appsflyer","openai_ads"]);
export const businessSource=z.object({platform:businessPlatform,account_id:z.string().trim().min(1).max(300),label:z.string().trim().max(100).default(""),result_metric:z.string().max(120).optional(),dimension:z.string().regex(/^[A-Za-z0-9_:]+$/).max(120).optional(),adjust_options:adjustOptionsSchema.optional(),appsflyer_options:appsFlyerOptionsSchema.optional()}).strict().superRefine((s,c)=>{
 if(s.appsflyer_options && s.platform!=="appsflyer")c.addIssue({code:"custom",message:"appsflyer_options are only used by AppsFlyer."});
 if(s.platform === "openai_ads") {
  try { openaiAdAccountId(s.account_id); } catch { c.addIssue({code:"custom",message:"Use an exact selected ChatGPT Ads account ID."}); }
  if(s.dimension && s.dimension!=="campaign")c.addIssue({code:"custom",message:"ChatGPT Ads business reviews use campaign breakdowns."});
  if(s.result_metric && s.result_metric !== "conversions")c.addIssue({code:"custom",message:"ChatGPT Ads business reviews use native goal conversions."});
  if(s.adjust_options)c.addIssue({code:"custom",message:"Use ChatGPT Ads native reporting settings."});
 } else if(s.platform === "appsflyer") {
  if(!validAppsFlyerAppId(s.account_id))c.addIssue({code:"custom",message:"Use an exact selected AppsFlyer application ID."});
  if(s.dimension && !APPSFLYER_BREAKDOWNS.some(d=>d.key===s.dimension))c.addIssue({code:"custom",message:"Choose an AppsFlyer breakdown: pid, campaign, geo or af_channel."});
  if(s.result_metric && (!validAppsFlyerMetric(s.result_metric)||!/^(activity_)?event_counter_/.test(s.result_metric)))c.addIssue({code:"custom",message:"Choose the exact AppsFlyer LTV or activity event-count metric."});
  if(s.adjust_options)c.addIssue({code:"custom",message:"adjust_options are only used by Adjust."});
 } else if(s.platform === "adjust") {
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(s.account_id))c.addIssue({code:"custom",message:"Use an exact selected Adjust application token."});
  if(s.dimension && !ADJUST_BREAKDOWNS.some(d => d.key === s.dimension))c.addIssue({code:"custom",message:"Choose an Adjust breakdown: os_name, network, campaign or country_code."});
  if(s.result_metric && !/^[A-Za-z][A-Za-z0-9_ ]*_events$/.test(s.result_metric))c.addIssue({code:"custom",message:"Use the exact activityMetric returned by adjust_list_events."});
 } else {
  if(s.adjust_options)c.addIssue({code:"custom",message:"adjust_options are only used by Adjust."});
  if(s.result_metric && (["ga4","search_console"].includes(s.platform)||!metricDefinitions(s.platform).some(m=>m.key===s.result_metric&&m.format==="number"&&m.aggregation==="sum")))c.addIssue({code:"custom",message:"result_metric must be an additive count from this advertising source catalog; analytics and Search Console retain their native metrics."});
 }
}).transform(s=>({...s,account_id:["search_console","adjust","appsflyer","openai_ads"].includes(s.platform)?s.account_id:s.account_id.replace(/^(customers\/|properties\/|act_)/,"").replace(/-/g,"")})).refine(s=>s.account_id.length>0,"An account ID is required after normalization.");
export const businessProfile=z.object({
 name:z.string().trim().min(1).max(100),objective:z.string().trim().max(500).default(""),
 sources:z.array(businessSource).min(1).max(12),notes:z.string().trim().max(2000).default(""),
}).strict().superRefine((p,c)=>{if(new Set(p.sources.map(s=>sourceKey(s))).size!==p.sources.length)c.addIssue({code:"custom",message:"Each account must appear only once."});});
export const saveBusinessClient=z.object({request_id:z.string().guid(),id:z.string().guid().optional(),revision:z.number().int().nonnegative(),profile:businessProfile}).strict().superRefine((p,c)=>{if(Boolean(p.id)!==(p.revision>0))c.addIssue({code:"custom",message:"Create with revision 0 and no id; updates need id and current revision."});});
export const businessId=z.object({id:z.string().guid()}).strict();
export const createBusinessReview=z.object({client_id:z.string().guid(),since:calendarDate,until:calendarDate,title:z.string().trim().min(1).max(120).optional(),request_id:z.string().guid()}).strict().superRefine((p,c)=>{const days=(Date.parse(p.until)-Date.parse(p.since))/86400000+1;if(days<1||days>90)c.addIssue({code:"custom",message:"Choose a period of 1–90 days."});});
export const continueBusinessReview=businessId.extend({retry_source:z.string().max(350).optional(),include_source:businessSource.optional().describe("Explicitly selected additional account for this saved business review. Use only after the user chooses it; preserves other sources and dates, without changing the client profile.")}).strict();
export const saveBusinessDecision=z.object({review_id:z.string().guid(),id:z.string().guid().optional(),revision:z.number().int().nonnegative(),request_id:z.string().guid(),title:z.string().trim().min(1).max(160),successCriterion:z.string().trim().max(500).default(""),metric_key:z.string().max(120).nullable().default(null),hypothesis:z.string().trim().max(2000).default(""),action:z.string().trim().max(2000).default(""),status:z.enum(["planned","in_progress","completed","dismissed"]).default("planned"),outcome:z.string().trim().max(2000).default(""),entity_id:z.string().max(2000).nullable().default(null),page_id:z.string().min(1).max(2000).nullable().default(null),source_key:z.string().max(350).nullable().default(null),follow_up_on:calendarDate.nullable().default(null)}).strict().superRefine((p,c)=>{if(Boolean(p.id)!==(p.revision>0))c.addIssue({code:"custom",message:"Create with revision 0 and no id; updates need id and current revision."});});
export const BUSINESS_SCHEMAS:Record<string,z.ZodType<any>>={
 ...LANDING_SCHEMAS,
 list_business_clients:z.object({}).strict(),save_business_client:saveBusinessClient,delete_business_client:businessId.extend({revision:z.number().int().positive()}).strict(),
 create_business_review:createBusinessReview,continue_business_review:continueBusinessReview,open_business_review:businessId,
 get_business_source_evidence:businessId.extend({source_key:z.string().min(1).max(350)}).strict(),
 list_business_reviews:z.object({client_id:z.string().guid()}).strict(),delete_business_review:businessId,
 save_business_decision:saveBusinessDecision,list_business_decisions:z.object({client_id:z.string().guid()}).strict(),
};
const descriptions:Record<string,string>={
 create_landing_page_review:"Start a private landing-page acquisition diagnosis for a saved business client and explicit site_origin, with 1–90 days versus the equal previous period. Covers Meta, TikTok, Google Ads, Pinterest, GA4 and Search Console according to the client's mapped accounts. Relates observed/configured URLs, never invents cross-source attribution or assigns multi-destination ad spend to one page. min_sessions controls an investigation threshold, not significance. key_event optionally chooses a registered GA4 key event; do not invent it. Continue with continue_landing_page_review while nextAction exists, then open_landing_page_review. Reuse request_id only for the same creation request.",
 continue_landing_page_review:"Load the next source of a landing-page review, retaining completed sources and private reporting jobs. Repeat while nextAction exists and respect retryAfterSeconds. Optional retry_source retries an incomplete/failed source. No advertising changes.",
 open_landing_page_review:"Open the original saved landing-page diagnosis: exact URLs, source-separated spend/results, GA4 devices and channels, Search Console visibility, unassigned destinations, evidence and decisions. Interactive MCP App when available; text/CLI has the same evidence via get_landing_page_evidence. No new advertising report.",
 get_landing_page_evidence:"Read full saved evidence for an exact page_id and/or source_key from a landing-page review, including both periods, real ad names/IDs, device/channel metrics, URL mapping limits and investigation prompts. Works without a widget or any new upstream request. Unassigned destinations are available with source_key. A common URL is not proof of attribution.",
 list_business_clients:"List this user's private business clients and their explicitly mapped sources, including Adjust and AppsFlyer applications. Start here for a cross-channel business review; list_accounts shows allowed accounts for initial setup.",
 save_business_client:"Save an explicitly requested client grouping across Meta, TikTok, Google Ads, Pinterest, GA4, Search Console, Adjust and AppsFlyer. For Adjust, account_id is the exact selected app token; adjust_options retain measurement settings and result_metric may name a discovered activityMetric. Never combine accounts from different clients or invent objectives. revision=0 creates; updates require id and current revision. Private workspace only; no advertising changes.",
 delete_business_client:"Remove a private business client and its associated reviews and decisions when requested. Requires current revision; does not affect connected accounts or campaigns.",
 create_business_review:"Check list_accounts against the saved client mapping so omitted sources are visible; confirm any additional client associations. Start a private business review across a saved client's sources, comparing 1–90 days with the equal-length previous period. Returns a resumable report. Call continue_business_review with its id while nextAction is present, then open_business_review to display the final review. Source failures stay separate; do not stop at pending or pretend a partial report is complete. Use for business/acquisition overview, not a visual gallery. Supply a UUID request_id for idempotent retries.",
 continue_business_review:"Load the next source of a business review. Bounded resumable execution works in UI and CLI: repeat while nextAction is present. Completed sources are retained. Optional retry_source retries an incomplete or failed source. include_source adds one explicitly selected connected account to this snapshot; never automatically combine clients. Respect nextAction.retryAfterSeconds while an upstream reporting job is pending. Never executes advertising changes. Returns readable evidence and structured results without creating a new widget.",
 get_business_source_evidence:"Read complete saved evidence for one source in a business review: exact metric definitions, both periods, every selected breakdown row, limitations and diagnostic evidence. Works in any text or CLI client without UI or another upstream API call. Use the exact source_key from open_business_review.",
 open_business_review:"Open a saved business review with its original dates, per-source results, supported metric changes, breakdowns and decisions. Displays an MCP App when available; all evidence and next tool actions also work in text/CLI. Does not refresh historical figures.",
 list_business_reviews:"List private business review snapshots for one client. Never substitutes another client's accounts or dates.",
 delete_business_review:"Remove a private business review and its decisions when requested; advertising data is unaffected.",
 save_business_decision:"Record or update a decision the user explicitly chose for a business review. Stores hypothesis, action, status, outcome and optional follow-up date; never executes the action or schedules a notification. Do not invent outcomes. revision=0 creates; updates need id/revision. Supply a UUID request_id for idempotent retries.",
 list_business_decisions:"Read the private decision history across reviews of one client, including hypotheses, planned actions, follow-up dates and user-recorded outcomes. Does not infer causality or send notifications.",
};
const writes=new Set(["create_landing_page_review","continue_landing_page_review","save_business_client","delete_business_client","create_business_review","continue_business_review","delete_business_review","save_business_decision"]);
export const BUSINESS_TOOLS=Object.entries(BUSINESS_SCHEMAS).map(([name,schema])=>({name,description:descriptions[name],get inputSchema() { return builtOnce(this, () => zodToJsonSchema(schema,{$refStrategy:"none"})); },annotations:{readOnlyHint:!writes.has(name),destructiveHint:name.startsWith("delete_")||["save_business_client","save_business_decision"].includes(name),idempotentHint:true,openWorldHint:false}}));
export type BusinessSource=z.infer<typeof businessSource>;
export type BusinessProfile=z.infer<typeof businessProfile>;
export type BusinessClient=BusinessProfile & {id:string;revision:number;updatedAt:string};
export type Decision=z.infer<typeof saveBusinessDecision> & {id:string;revision:number;client_id:string;createdAt:string;updatedAt:string;baseline:Record<string,unknown>};
export type Period={since:string;until:string};
export type Metric={key:string;label:string;format:"number"|"currency"|"percent";current:number|null;previous:number|null;absolute:number|null;relativePercent:number|null;direction:"higher"|"lower"|"neutral";definition:string};
export type Breakdown={id:string;name:string;current:Record<string,number|null>;previous:Record<string,number|null>};
export type Finding={id:string;title:string;detail:string;metric:string;evidence:string[];nextStep:string;kind:"change"|"coverage"};
export type SourceResult={key:string;source:BusinessSource;status:"pending"|"ready"|"partial"|"error";currency:string|null;timezone:string|null;fetchedAt:string|null;metrics:Metric[];breakdown:{dimension:string;rows:Breakdown[];limit:number;partial:boolean};warnings:string[];attribution:string;findings:Finding[];error:string|null;landing?:LandingSourceEvidence;reportState?:{reports:Record<string,{token?:string;payload?:Record<string,unknown>;failed?:boolean}>}};
export type BusinessReview={schemaVersion:1;kind?:"landing_pages";landingConfig?:LandingConfig;id:string;clientId:string;clientRevision:number;clientName:string;objective:string;title:string;createdAt:string;period:Period;comparisonPeriod:Period;sources:SourceResult[];status:"running"|"ready"|"partial";revision:number;methodology:string[]};
export const sourceKey=(s:Pick<BusinessSource,"platform"|"account_id">)=>`${s.platform}:${s.account_id}`;
export const sourceLabels:Record<BusinessSource["platform"],string>={meta_ads:"Meta Ads",tiktok_ads:"TikTok Ads",google_ads:"Google Ads",pinterest_ads:"Pinterest Ads",ga4:"Google Analytics 4",search_console:"Search Console",adjust:"Adjust",appsflyer:"AppsFlyer",openai_ads:"ChatGPT Ads"};
export const businessProgress=(r:BusinessReview)=>({completed:r.sources.filter(s=>s.status!=="pending").length,total:r.sources.length,failed:r.sources.filter(s=>s.status==="error").length});
