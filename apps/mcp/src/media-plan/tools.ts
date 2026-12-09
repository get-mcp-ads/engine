import { z } from "zod";
import { builtOnce, zodToJsonSchema } from "../json-schema";
import type { Sql } from "../db";
import type { BoundAccount } from "../types";
import { launchStore } from "../launcher/store";
import { mediaRecord } from "../launcher/media-store";
import { launchView } from "../launcher/engine";
import { launchAdCount } from "../launcher/ad-count";
import { LAUNCHER_LIMITS } from "@get-mcp-ads/db/launcher";
import { estimatedMinutes, LARGE_LAUNCH_ADS, periodAdUsage, remainingSteps, reservedLaunches, usageOf, type LaunchUsage } from "../launcher/limits";
import { cellsSchema, creativeSchema, documentSchema, lineBudgetSchema, type PlanDocument } from "./document";
import { cellChecks, expandCells, sameLine } from "./cells";
import { translate, type AccountFacts } from "./translate";
import { brokenDestinations } from "./destinations";
import { accountQuestions, matchAccounts, platformLabel, summarize, type WorkspaceAccount } from "./checks";
import { compose, type ResolvedAccount } from "./compose";
import { ensureMediaPlanSchema } from "./schema-sql";
import { GridError, cellAt, gridPreview, readGrid, type Grid } from "./grid";
import { attachmentSchema } from "../launcher/schema";
import { PlanConflict, archivePlan, createPlan, listLaunches, listPlans, readPlan, recordLaunch, sha256, updateStepLines, writeBindings, writeDraft, validateDraft, type PlanRow, type VersionRow } from "./store";
import { amendedPlan } from "./amend";
import { uniqueTikTokNames } from "../launcher/upload-names";
import { copyingCreatives, startPlanMedia, unavailableCreatives, withPlanMedia, type PlanMedia } from "./media";
import { buildCopies, readCopies, stepKind } from "./copies";
import { resolvePlaces } from "./places/registry";
import { conventionsOf } from "../launcher/settings";

export const MEDIA_PLAN_APP_TOOL = "open_media_plan";
const planId = z.string().guid().describe("Media plan ID from import_media_plan, get_media_plan or the card.");
const revision = z.number().int().positive().describe("Plan revision shown by the last read; a changed plan is refused instead of overwritten.");
const GUIDE = "Document shape (canonical media plan, amounts in major units, dates YYYY-MM-DD, ? = optional): " +
  "{frame:{name,code,advertiser?,period:{start,end},currency,budgetTotal?:{amount,currency} (the lines add up to it exactly, to the cent: a plan written from a brief spreads the whole total over its lines, with no reserve unless the brief names one),budgetBasis?:net_media|gross,agencyFee?:{percent,method:on_top|included},reserve?:{amount,currency,label?},extraCosts?:[{amount,currency,label,kind:flat|credit|percent}],defaultTimezone?,notes?}," +
  "brands:[{id,name,code,legalName?,identities:[{platform:meta_ads,accountRef?,pageId,instagramActorId?}|{platform:tiktok_ads,accountRef?,identityType:CUSTOMIZED_USER|AUTH_CODE|TT_USER|BC_AUTH_TT,identityId}|{platform:(other),accountRef?,profileId?,brandName?,logoCreativeId?,fundingInstrumentId?}]}]," +
  "markets:[{id,label,countries:[ISO2],regions?:[US-CA|California],cities?:[Austin],postalCodes?:[10001] (one country only),cityRadius?:{value:25,unit:km|mi} (around each city: Meta takes 16 to 805 km; other platforms refuse it by name),exclude?:{regions?,cities?,postalCodes?} (places left out),languages:[fr],languageTargeting:boolean,languageSplit?:{fr:0.6},timezone,currency}] (regions, cities and postal codes narrow the market inside its countries, on every platform that targets them)," +
  "accounts:[{id,platform,accountId|null,accountName?,marketIds,brandIds,currency?,timezone?,tracking:{metaPixelId?,tiktokPixelCode?,pinterestTagId?,redditPixelId?,xWebEventTagId?,openaiConversionSettingId?}}]," +
  "fx?:{base,rates:[{currency,rate,asOf?}]},flights:[{id,name,code,start,end,weights?:[{start,end,share}],blackouts?:[{start,end}]}]," +
  "objectives:[{id,label?,objective:awareness|video_views|traffic|engagement|leads|app_promotion|sales|catalog_sales|store_traffic,funnelStage?:upper|mid|lower,primaryKpi?,targets:[{metric:spend|cpa|roas|ctr|cpc|cpm|conversions|revenue|cvr|impressions|reach|frequency|cpv|vtr|thruplays,value,direction:max|min|exact,currency?}],businessKpis?:[{label,target?,source?}],conversionEvent?:{label,meta?,tiktok?}}]," +
  "audiences:[{id,name,code,kind:broad|interests|custom|lookalike|retargeting|automatic,ageMin?,ageMax?,genders?:[female|male],interests?:[{label}],retargeting?:{source:website|app|video_viewers|engagers|customer_list,windowDays},lookalike?:{sourceAudienceId,percent},excludeAudienceIds?,bindings:[{accountRef,nativeId|null,status:resolved|to_create|missing}]}]," +
  "creatives:[{id,name,code,version,format:image|video|carousel|story|flexible|collection|existing_post|text,ratios:[9:16],languages:[fr],marketIds?,source:{kind:link,url}|{kind:pending}|{kind:inline},coverCreativeId?,collection?:{productSetId,buttonText?}|{instantExperienceId} (Meta collection: products of a catalog product set, or a published Instant Experience),status?:missing|linked|ready|rejected,notes?,copy:[{language,primaryText?,headline?,description?,cta?,headlines?:[],descriptions?:[]}]}]," +
  "lines:[{id,sourceKey?,label,scope:launch|track|external,status:planned|on_hold|cancelled,platform,platformSubtype?:search|demand_gen (Google and Microsoft campaign type; empty elsewhere),brandId,marketId,accountRef,objectiveId,campaignKey,flightId,start?,end?,budget:{amount,currency,period:flight|monthly|daily,level:campaign|adset,mode:daily|lifetime,pacing:even|weighted},bid:{strategy:lowest_cost|cost_cap|bid_cap|min_roas,amount?},optimizationGoal:reach|impressions|video_views|thruplay|link_clicks|landing_page_views|conversions|value|leads|app_installs|engagement,destination:{type:web|app|web_and_app|lead_form|profile,url?,formId?,appId?,storeUrl?,appName? (app and web_and_app: the app ID, its store page and name as meta_get_promotable_apps gives them)},audienceIds,placements:{mode:automatic}|{mode:manual,list:[facebook_feed|instagram_stories|tiktok|...]},frequencyCap?:{impressions,days},creativeIds,keywords?:[{text,match:broad|phrase|exact,negative?}],notes?}]," +
  "rules:[{id,text,kind:placement_exclusion|naming_required|utm_required|budget_cap|frequency_cap|brand_safety|schedule|country_language|guideline|...,scope?:{platforms?,marketIds?,flightIds?,lineIds?},params?:{placements:[audience_network]},enforcement?:block|warn|monitor}]," +
  "naming?:{campaign,adSet,ad,separator,case:upper|lower|keep,asciiOnly,placeholder?:x (written in an empty field when the convention keeps every field),codes:{platform:{meta_ads:META},objective:{awareness:AWA},format:{image:link-ad,video:link-ad,carousel:carousel,collection:collection},media:{image:statique,video:video},...}} with tokens such as {planCode},{brandCode},{objectiveCode},{audienceCode},{formatCode},{mediaCode} (image or video),{creative},{start:YYYYMMDD|DDMMYYYY|DDMMYY},{custom.x} and {attr.x}, which reads the attributes of the ad's creative, then of its line: creatives and lines take attributes?:{production:ugc,source:interne,creator:rose,operation:black-friday} for what the convention names per asset or per line. Any other field of the convention ({product},{season},{hook}) is read the same way, as the attribute of that name: write the convention as the client writes it, and give the lines and creatives those attributes; {cell} is a test cell's code. A field left without value is reported (NAMING_UNRESOLVED), an empty name blocks (NAMING_EMPTY). A convention that differs by platform writes naming.byPlatform:{google_ads:{campaign,adSet},bing_ads:{...}} (a level left out keeps the plan's); {campaignTypeCode} reads codes.campaignType by the line's platformSubtype (search:TXT,shopping:SH,pmax:PMAX,demand_gen:GEN), {matchTypeCode} codes.matchType by its keywords (exact, phrase, broad, mix). naming.fields:{universe:{values:[...],requiredOn:[google_ads]},megafamily:{dependsOn:universe,valuesBy:{Home:[...]},aliases:{ReadyToWear:Ready-To-Wear}},free:{optional:true,keepSeparator:true}} says what a field may hold: an old writing becomes the current one, a value outside its list is reported, an optional field drops out silently. The separator is any 1 to 3 characters; naming.maxLength caps a whole name, and each platform's limit (Microsoft campaigns 128) applies. When the file names its assets by a description (link-ad statique KV), give each creative the attributes its convention needs, from that description, and ask what it does not say," +
  "utm?:{mode?:static|dynamic,params:{utm_source:'{platformSource}',utm_campaign:'{campaignName}'},case?:lower|keep,overwriteExisting?}," +
  "questions:[{id,kind:missing|ambiguous|conflict|confirm_inferred|unsupported,entity:{kind,id},field,message,blocking,options?:[{value,label,source:file|inferred}]}]}. " +
  "A line that copies live objects of its account says so with copyOf:{level:campaign|adset|ad,campaignId,adSetIds?,adIds?,includeAds?} and keeps its own dates, budget, objective and names: campaign copies the whole campaign (its ad sets and ads, or adSetIds) as the line's campaign; adset copies adSetIds of campaignId, with their ads, into the line's new campaign; ad copies adIds of the one ad set adSetIds[0] into the line's new ad set, beside its creatives. Copy only IDs the file gives; never transcribe found or issue. " +
  "A line run as an A/B test or a Lift study writes its test cells once with cells:{kind:ab_test|conversion_lift|holdout|other,split:campaign|adset,list:[{id,label,code,share?,audienceIds?,creativeIds?,placements?,destinationUrl?}]} (2 to 10 cells): each cell runs as its own campaign (split campaign, the default, as Meta studies compare campaigns) or its own ad set with its own budget, with the line's creatives and its budget shared by share (summing to 1, or none for an even split); write in a cell only what differs from the line. Its names carry {cell}, the cell code. Never write one line per cell. " +
  "Every id matches ^[a-zA-Z][a-zA-Z0-9_#.-]{0,63}$. A creative's source.url is its file's Frame.io, Dropbox, Google Drive, Figma or Keepeek link as the file gives it: the server copies it. coverCreativeId: the image creative the file names as a video's cover. cta: the button as the file writes it (Learn more) or its code (LEARN_MORE). No other field exists: put what has no field in notes or a question. Keep provenance optional: provenance:{'budget.amount':{source:'file',ref:'plan.xlsx!Lignes!K7'}}.";
export const mediaPlanSchemas = {
  open_media_plan: z.object({ plan_id: planId.optional() }).strict(),
  import_media_plan: z.object({
    plan_id: planId.optional().describe("Existing plan when the agency sends a new file: the read becomes the next draft version."),
    revision: revision.optional().describe("Required with plan_id."),
    name: z.string().trim().min(1).max(200).optional().describe("Plan name shown to the team; defaults to frame.name."),
    kind: z.enum(["period", "standing", "launches"]).optional().describe("period: budgets and dates for a season (default). standing: the client's lasting structure and conventions. launches: a sheet of launches, one line per ad."),
    files: z.array(attachmentSchema).max(3).optional().describe("ChatGPT: the attached plan file (xlsx or csv). Without document, the server reads its cells and returns them to transcribe; with document, it checks every cited amount and date against its cell."),
    document: z.record(z.string(), z.unknown()).optional().describe(`The plan transcribed from the person's file (xlsx, csv, pdf, Google Sheet) into the canonical document. Transcribe every line; never invent IDs, amounts or dates; put doubts in questions. ${GUIDE}`),
    source: z.object({ file_name: z.string().max(300), mime_type: z.string().max(200).optional(), kind: z.enum(["xlsx", "csv", "pdf", "google_sheet", "text", "other"]), sha256: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict().optional().describe("The file the plan was read from."),
  }).strict(),
  get_media_plan: z.object({ plan_id: planId.optional().describe("Omit to list the workspace's plans."), line_ids: z.array(z.string().max(64)).max(500).optional().describe("Only these lines, with their ad sets and ads.") }).strict(),
  update_media_plan: z.object({
    plan_id: planId, revision,
    operations: z.array(z.discriminatedUnion("op", [
      z.object({ op: z.literal("answer"), question_id: z.string().max(64), value: z.unknown().optional(), dismiss: z.boolean().optional() }).strict(),
      z.object({ op: z.literal("set_account"), account_ref: z.string().max(64), account_id: z.string().max(128) }).strict(),
      z.object({ op: z.literal("set_identity"), brand_id: z.string().max(64), platform: z.enum(["meta_ads", "tiktok_ads", "google_ads", "bing_ads", "pinterest_ads", "openai_ads", "snapchat_ads", "x_ads", "reddit_ads", "linkedin_ads"]), account_ref: z.string().max(64).optional(), page_id: z.string().regex(/^\d+$/).optional(), instagram_user_id: z.string().regex(/^\d+$/).optional(), identity_type: z.enum(["CUSTOMIZED_USER", "AUTH_CODE", "TT_USER", "BC_AUTH_TT"]).optional(), identity_id: z.string().max(100).optional(), profile_id: z.string().max(100).optional().describe("Other platforms: Snapchat public profile, X user, Reddit profile."), funding_instrument_id: z.string().regex(/^[a-zA-Z0-9]{1,64}$/).optional().describe("X Ads: funding instrument the campaigns bill to (x_ads_list_funding_instruments, able_to_fund)."), brand_name: z.string().max(100).optional(), logo_creative_id: z.string().max(64).optional().describe("Plan creative holding the logo, for Google Demand Gen.") }).strict(),
      z.object({ op: z.literal("set_creative"), creative_id: z.string().max(64), files: z.array(z.record(z.string(), z.unknown())).max(40).optional(), copy: z.array(z.record(z.string(), z.unknown())).max(20).optional() }).strict(),
      z.object({ op: z.literal("set_line"), line_id: z.string().max(64), budget: z.record(z.string(), z.unknown()).optional(), start: z.string().max(10).optional(), end: z.string().max(10).optional(), status: z.enum(["planned", "on_hold", "cancelled"]).optional(), destination_url: z.string().url().max(4000).optional(), creative_ids: z.array(z.string().max(64)).max(50).optional(), cells: z.record(z.string(), z.unknown()).nullable().optional().describe("Test cells of the line ({kind, split, list}); null removes them.") }).strict(),
      z.object({ op: z.literal("validate") }).strict(),
      z.object({ op: z.literal("archive") }).strict(),
    ])).min(1).max(100).describe("Applied in order. answer, set_line and validate change the plan's intent: on a validated plan they open the next draft. set_account, set_identity and set_creative bind the plan to accounts, Pages, identities and files without a new version."),
  }).strict(),
  prepare_media_plan_launch: z.object({ plan_id: planId, line_ids: z.array(z.string().max(64)).max(500).optional().describe("Lines to prepare; omit for every ready line not yet prepared.") }).strict(),
  launch_media_plan: z.object({
    plan_id: planId,
    launches: z.array(z.object({ id: z.string().guid(), revision: z.number().int().positive(), approval_hash: z.string().regex(/^[a-f0-9]{64}$/), confirm_ad_count: z.number().int().positive().optional().describe("Over 500 ads: this proposal's exact ads count, confirmed by the person.") }).strict()).min(1).max(20).describe("Exactly the proposals the person approved in the card, with their revision and approval hash."),
    confirm_ad_count_total: z.number().int().positive().optional().describe("Over 500 ads across these proposals: their exact total ads count, confirmed by the person."),
    confirm: z.literal(true).describe("True only after the person approved these exact proposals."),
  }).strict(),
};
const descriptions: Record<keyof typeof mediaPlanSchemas, string> = {
  open_media_plan: "Show a media plan in the card: totals per platform, lines, naming, questions to answer, then the launch and its progress. Without plan_id, the workspace's plans. Call it after import_media_plan or when the person asks to see, check or launch a plan.",
  import_media_plan: "Read a media plan file into the server: transcribe the person's file into the canonical document, the server checks it, computes totals, matches accounts, recalculates names and keeps it per workspace (the same plan in every AI client and for the team). It also copies every creative's file from its link (Frame.io, Dropbox, Google Drive, Figma, Keepeek) and binds it once copied: never import or bind those files yourself. Returns the plan; questions it asks are the only things to resolve with the person. Then show it with open_media_plan. A plan takes minutes to read and transcribe: say what you do as you go, one short line per step (the sheets and lines found, the transcription, the accounts and destinations checked, the creatives being copied), never minutes of silence before the card.",
  get_media_plan: "Read a saved media plan (lines, totals, questions, accounts, launches and their progress), or list the workspace's plans. Read only.",
  update_media_plan: "Answer a plan's questions, match its accounts, Pages and identities, adjust a line, validate or archive the plan. Files at a creative's link are copied and bound by the server: set_creative is only for files the person chose another way (an upload, the Drive picker), or the copy. A plan card already on screen shows the change by itself.",
  prepare_media_plan_launch: "Turn a validated plan's ready lines into paused Campaign Launcher proposals written by the server from the plan (names, dates, budgets, targeting, copy, UTM). Nothing is created at the platforms. Show them with open_media_plan unless the plan card is already on screen in this conversation; the card asks for one approval.",
  launch_media_plan: "After the person approved them in the card or the chat, approve and run these exact proposals. Everything is created paused; progress is read with open_media_plan or get_media_plan.",
};
const WRITES = new Set(["import_media_plan", "update_media_plan", "prepare_media_plan_launch", "launch_media_plan"]);
export const MEDIA_PLAN_FILE_META = { "openai/fileParams": ["files"] };
export const MEDIA_PLAN_TOOLS = Object.entries(mediaPlanSchemas).map(([name, schema]) => ({
  name, description: descriptions[name as keyof typeof descriptions],
  ...(name === "import_media_plan" ? { _meta: MEDIA_PLAN_FILE_META } : {}),
  get inputSchema() { return builtOnce(this, () => zodToJsonSchema(schema, { $refStrategy: "none" })); },
  annotations: { readOnlyHint: !WRITES.has(name), destructiveHint: false, idempotentHint: name !== "launch_media_plan", openWorldHint: name === "launch_media_plan" },
}));
export const MEDIA_PLAN_LAUNCH_TOOLS = new Set(["prepare_media_plan_launch", "launch_media_plan"]);
export const isMediaPlanTool = (name: string) => Object.hasOwn(mediaPlanSchemas, name);

export type ToolResult = { structuredContent?: Record<string, any>; isError?: boolean; content?: { type: string; text?: string }[] };
export type PlanDeps = { sql: Sql; account: BoundAccount; call: (name: string, args: Record<string, unknown>) => Promise<ToolResult>; today?: string; fetchPage?: typeof fetch };
const cardless = (_deps: PlanDeps) => false;
export class PlanError extends Error { constructor(public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message); } }

async function withSavedNaming(deps: PlanDeps, doc: PlanDocument): Promise<PlanDocument> {
  if (doc.naming) return doc;
  let of: Awaited<ReturnType<typeof conventionsOf>>;
  try { of = await conventionsOf(deps.sql, deps.account); } catch { return doc; }
  const found = doc.accounts.filter(a => a.accountId).map(a => of({ platform: a.platform, accountId: a.accountId! }));
  const keys = new Set(found.map(c => c?.clientKey ?? ""));
  if (keys.size !== 1 || !found[0]) return doc;
  return { ...doc, naming: { ...found[0].naming, provenance: { "*": { source: "client_settings", ref: `Naming convention saved for ${found[0].clientKey}` } } } };
}

async function workspaceAccounts(deps: PlanDeps): Promise<WorkspaceAccount[]> {
  const r = await deps.call("list_accounts", {});
  const rows = (r.structuredContent?.connections ?? r.structuredContent?.result?.connections ?? []) as { platform: string; accounts?: { id: string; name?: string; currency?: string }[] }[];
  return rows.flatMap(c => (c.accounts ?? []).map(a => ({ platform: c.platform, accountId: a.id, accountName: a.name, currency: a.currency })));
}
function factsFor(doc: PlanDocument, ws: WorkspaceAccount[]): AccountFacts[] {
  return doc.accounts.filter(a => a.accountId && ws.some(w => w.platform === a.platform && w.accountId === a.accountId)).map(a => {
    const w = ws.find(x => x.platform === a.platform && x.accountId === a.accountId)!;
    const market = doc.markets.find(m => a.marketIds.includes(m.id));
    return { accountRef: a.id, accountId: w.accountId, accountName: w.accountName, currency: w.currency ?? a.currency ?? doc.frame.currency, timezone: a.timezone ?? market?.timezone ?? doc.frame.defaultTimezone ?? "UTC" };
  });
}
const resolvedAccounts = (doc: PlanDocument, facts: AccountFacts[]): ResolvedAccount[] => facts.map(f => ({ accountRef: f.accountRef, platform: doc.accounts.find(x => x.id === f.accountRef)!.platform, accountId: f.accountId, currency: f.currency }));
export function validationOf(doc: PlanDocument, checks: { code: string; message: string; blocking: boolean }[]) {
  const blockers = [
    ...doc.questions.filter(q => q.status === "open" && q.blocking).map(q => ({ kind: "question" as const, id: q.id, message: q.message })),
    ...integrity(doc).map(c => ({ kind: "check" as const, code: c.code, message: c.message })),
    ...checks.filter(c => c.blocking).map(c => ({ kind: "check" as const, code: c.code, message: c.message })),
  ];
  return { ready: blockers.length === 0, blockers };
}
function integrity(doc: PlanDocument) {
  const out: { code: string; message: string }[] = [];
  const has = (xs: { id: string }[], id?: string) => !id || xs.some(x => x.id === id);
  const dup = (name: string, xs: { id: string }[]) => { const seen = new Set<string>(); for (const x of xs) { if (seen.has(x.id)) out.push({ code: "DUPLICATE_ID", message: `Two ${name} share the id ${x.id}.` }); seen.add(x.id); } };
  dup("lines", doc.lines); dup("creatives", doc.creatives); dup("audiences", doc.audiences); dup("accounts", doc.accounts); dup("markets", doc.markets); dup("flights", doc.flights);
  for (const l of doc.lines) {
    for (const [kind, xs, id] of [["market", doc.markets, l.marketId], ["flight", doc.flights, l.flightId], ["objective", doc.objectives, l.objectiveId], ["brand", doc.brands, l.brandId], ["account", doc.accounts, l.accountRef]] as const) if (!has(xs as { id: string }[], id)) out.push({ code: "UNKNOWN_REFERENCE", message: `Line ${l.id} names ${kind} ${id}, which the plan does not define.` });
    for (const a of l.audienceIds) if (!has(doc.audiences, a)) out.push({ code: "UNKNOWN_REFERENCE", message: `Line ${l.id} names audience ${a}, which the plan does not define.` });
    for (const c of l.creativeIds) if (!has(doc.creatives, c)) out.push({ code: "UNKNOWN_REFERENCE", message: `Line ${l.id} names creative ${c}, which the plan does not define.` });
  }
  for (const c of doc.creatives) if (!has(doc.creatives, c.coverCreativeId)) out.push({ code: "UNKNOWN_REFERENCE", message: `Creative ${c.id} takes its cover from creative ${c.coverCreativeId}, which the plan does not define.` });
  out.push(...cellChecks(doc));
  return out;
}
function parseDocument(raw: unknown) {
  const r = documentSchema.safeParse(raw);
  if (!r.success) throw new PlanError("PLAN_INVALID", "The transcription does not match the media plan document. Fix every field below in one go and send it again.", { issues: r.error.issues.slice(0, 40).map(i => ({ path: i.path.join("."), message: i.message, ...hintOf(i.path) })) });
  return r.data;
}
export const readTranscription = (raw: unknown) => parseDocument(readAliases(structuredClone(raw)));
function readAliases(raw: unknown) {
  const d = raw as Record<string, any>;
  if (!d || typeof d !== "object") return raw;
  const move = (o: Record<string, any>, from: string, to: string) => { if (o && typeof o === "object" && from in o && !(to in o)) { o[to] = o[from]; delete o[from]; } };
  for (const o of Array.isArray(d.objectives) ? d.objectives : []) for (const t of Array.isArray(o?.targets) ? o.targets : []) move(t, "kpi", "metric");
  for (const l of Array.isArray(d.lines) ? d.lines : []) { for (const k of ["channel", "subtype", "campaignType"]) move(l, k, "platformSubtype"); for (const t of Array.isArray(l?.kpiTargets) ? l.kpiTargets : []) move(t, "kpi", "metric"); }
  for (const r of Array.isArray(d.rules) ? d.rules : []) {
    if (!r || typeof r !== "object") continue;
    move(r, "type", "kind"); move(r, "description", "text");
    for (const k of ["platforms", "marketIds", "flightIds", "lineIds", "objectiveIds"]) if (k in r) { r.scope = { ...(r.scope ?? {}), [k]: r[k] }; delete r[k]; }
  }
  if (d.utm && typeof d.utm === "object") move(d.utm, "overwrite", "overwriteExisting");
  return d;
}
function hintOf(path: PropertyKey[]): { expects?: string[] } {
  let t: z.ZodTypeAny = documentSchema;
  const unwrap = (x: z.ZodTypeAny): z.ZodTypeAny => x instanceof z.ZodOptional || x instanceof z.ZodNullable || x instanceof z.ZodDefault ? unwrap(x.unwrap() as z.ZodTypeAny) : x instanceof z.ZodPipe ? unwrap((x.in instanceof z.ZodTransform ? x.out : x.in) as z.ZodTypeAny) : x;
  const keysAt = (x: z.ZodTypeAny) => { const u = unwrap(x); return u instanceof z.ZodObject ? Object.keys(u.shape) : null; };
  let last: string[] | null = keysAt(t);
  for (const p of path) {
    const u = unwrap(t);
    if (u instanceof z.ZodArray && typeof p === "number") t = u.element as z.ZodTypeAny;
    else if (u instanceof z.ZodObject && typeof p === "string" && p in u.shape) t = u.shape[p];
    else break;
    last = keysAt(t) ?? last;
  }
  return last ? { expects: last.filter(k => k !== "provenance") } : {};
}

export type LaunchSummary = { id: string; revision: number; approvalHash: string; title: string; status: string; ads: number | null; approvedAt: string | null; needsContinuation: boolean; platforms: string[]; lineIds: string[]; planned: Count; created: Count; failed: number; errors: { target: string; step: string; message: string; lineIds: string[] }[]; byPlatform: { platform: string; label: string; planned: Count; created: Count; failed: number }[]; byLine: Record<string, { planned: Count; created: Count; failed: number }>; budgets: { currency: string; daily: number; lifetime: number }[]; waiting: { platform: string; label: string; retryAt: string }[] };
type Count = { campaigns: number; adSets: number; ads: number };
const zero = (): Count => ({ campaigns: 0, adSets: 0, ads: 0 });
async function launchSummary(deps: PlanDeps, row: { launch_id: string; line_ids: string[]; platform: string; step_lines?: Record<string, string[]> }): Promise<LaunchSummary | null> {
  let launch;
  try { launch = await launchStore(deps.sql, deps.account).read(row.launch_id); }
  catch { return { id: row.launch_id, revision: 0, approvalHash: "", title: "Prepared by a teammate", status: "teammate", ads: null, approvedAt: null, needsContinuation: false, platforms: row.platform.split(","), lineIds: row.line_ids, planned: zero(), created: zero(), failed: 0, errors: [], byPlatform: [], byLine: {}, budgets: [], waiting: [] }; }
  return summarizeLaunch(launchView(launch), row.line_ids, row.step_lines ?? {});
}
export function summarizeLaunch(view: any, lineIds: string[], stepLines: Record<string, string[]> = {}): LaunchSummary {
  const planned = zero(), created = zero(); let failed = 0;
  const errors: LaunchSummary["errors"] = [];
  const byPlatform = new Map<string, LaunchSummary["byPlatform"][number]>();
  const byLine: LaunchSummary["byLine"] = {};
  const waiting = new Map<string, LaunchSummary["waiting"][number]>();
  const lineOf = (target: string, step: string) => stepLines[`${target}/${step}`] ?? [];
  for (const t of view.targets ?? []) {
    const p = byPlatform.get(t.platform) ?? { platform: t.platform, label: platformLabel(t.platform), planned: zero(), created: zero(), failed: 0 };
    byPlatform.set(t.platform, p);
    for (const s of t.steps ?? []) {
      const ls = lineOf(t.id, s.id);
      for (const id of ls) byLine[id] ??= { planned: zero(), created: zero(), failed: 0 };
      for (const k of stepKind(s.tool, s.arguments)) { planned[k[0]] += k[1]; p.planned[k[0]] += k[1]; if (s.status === "succeeded") { created[k[0]] += k[1]; p.created[k[0]] += k[1]; } for (const id of ls) { byLine[id].planned[k[0]] += k[1]; if (s.status === "succeeded") byLine[id].created[k[0]] += k[1]; } }
      if (s.status === "waiting" && typeof s.retryAt === "string" && Date.parse(s.retryAt) > Date.now() && !(Date.parse(waiting.get(t.platform)?.retryAt ?? "") <= Date.parse(s.retryAt))) waiting.set(t.platform, { platform: t.platform, label: platformLabel(t.platform), retryAt: s.retryAt });
      if (s.status === "blocked" || s.status === "unknown") { failed++; p.failed++; for (const id of ls) byLine[id].failed++; errors.push({ target: t.platform, step: s.label, lineIds: ls, message: String(s.error ?? (s.status === "unknown" ? "Outcome unknown: reconcile before any retry." : "Refused.")).slice(0, 400) }); }
    }
  }
  const budgets = new Map<string, { currency: string; daily: number; lifetime: number }>();
  for (const b of view.contract?.budgets ?? []) { const x = budgets.get(b.currency) ?? { currency: b.currency, daily: 0, lifetime: 0 }; if (b.period === "day") x.daily = Math.round((x.daily + Number(b.amount)) * 100) / 100; else x.lifetime = Math.round((x.lifetime + Number(b.amount)) * 100) / 100; budgets.set(b.currency, x); }
  return { byLine, budgets: [...budgets.values()], id: view.id, revision: view.revision, approvalHash: view.approvalHash, title: view.title, status: view.status, ads: adsOf(view), approvedAt: view.approvedAt, needsContinuation: !!view.needsContinuation, platforms: [...byPlatform.keys()], lineIds, planned, created, failed, errors: errors.slice(0, 20), byPlatform: [...byPlatform.values()], waiting: [...waiting.values()] };
}

function adsOf(view: any) {
  try { return launchAdCount({ plan: { targets: (view.targets ?? []).map((t: any) => ({ ...t, steps: (t.steps ?? []).map((s: any) => ({ ...s, phase: s.phase ?? "build" })) })) } } as never); } catch { return null; }
}
async function draftUsage(deps: PlanDeps, launches: LaunchSummary[]): Promise<LaunchUsage | undefined> {
  try {
    const store = launchStore(deps.sql, deps.account), drafts = await Promise.all(launches.filter(l => l.status === "draft").map(l => store.read(l.id)));
    const reserved = await reservedLaunches(deps.sql, deps.account, drafts.map(l => l.id));
    const ads = drafts.reduce((n, l) => n + launchAdCount(l), 0), pending = drafts.reduce((n, l) => n + (reserved.has(l.id) ? 0 : launchAdCount(l)), 0);
    return usageOf(ads, pending, Math.max(0, ...drafts.map(l => estimatedMinutes(remainingSteps(l)))), deps.account.plan, await periodAdUsage(deps.sql, deps.account));
  } catch { return undefined; }
}
async function withMediaSizes(deps: PlanDeps, doc: PlanDocument) {
  for (const f of doc.creatives.flatMap(c => c.files ?? [])) {
    if (!f.mediaId || f.byteLength != null) continue;
    try { f.byteLength = (await mediaRecord(deps.sql, deps.account, f.mediaId)).byte_length; } catch { /* expired or foreign: left unsized */ }
  }
  return doc;
}
async function buildView(deps: PlanDeps, plan: PlanRow, version: VersionRow, opts: { lineIds?: string[] } = {}) {
  version = { ...version, document: await withSavedNaming(deps, version.document) };
  const media = await withPlanMedia(deps.call, version.document);
  await withMediaSizes(deps, version.document);
  const ws = await workspaceAccounts(deps);
  const launches = (await Promise.all((await listLaunches(deps.sql, plan.id)).map(r => launchSummary(deps, r)))).filter((x): x is LaunchSummary => !!x);
  return assembleView(plan, version, ws, launches, { ...opts, media, usage: await draftUsage(deps, launches), maxAssets: LAUNCHER_LIMITS[deps.account.plan].files || undefined, now: Date.now(), cardless: cardless(deps) });
}
export type MediaPlanView = ReturnType<typeof assembleView>;
export function assembleView(plan: PlanRow, version: VersionRow, ws: WorkspaceAccount[], launches: LaunchSummary[], opts: { lineIds?: string[]; usage?: LaunchUsage; maxAssets?: number; now?: number; media?: PlanMedia; cardless?: boolean } = {}) {
  const written = version.document, doc = expandCells(written);
  const facts = factsFor(doc, ws);
  const t = translate(doc, facts, { now: opts.now });
  const composed = compose(doc, t.campaigns, resolvedAccounts(doc, facts), { planId: plan.id, version: version.version, name: plan.name, ...(opts.maxAssets ? { maxAssets: opts.maxAssets } : {}) });
  const extra = new Map<string, { code: string; message: string }[]>();
  for (const b of composed.blocked) for (const i of b.issues) for (const id of i.lineId ? [i.lineId] : i.lineIds ?? b.lineIds) {
    const said = mediaReason(doc, i, opts.media), had = extra.get(id) ?? [];
    if (!had.some(x => x.code === said.code && x.message === said.message)) extra.set(id, [...had, said]);
  }
  const summary = summarize(doc, t, facts, extra, composed.warnings);
  const composedLines = new Set(composed.proposals.flatMap(p => p.lineIds));
  const planAds = (lineIds: Set<string>) => t.campaigns.flatMap(c => c.adSets).filter(s => lineIds.has(s.lineId)).reduce((n, s) => n + s.ads.filter(a => !a.pending).length, 0);
  const planSets = (lineIds: Set<string>) => t.campaigns.flatMap(c => c.adSets).filter(s => lineIds.has(s.lineId)).length;
  for (const row of summary.platforms) {
    const own = new Set(summary.lines.filter(l => (l.platform ?? "offline") === row.platform && l.status !== "cancelled" && !composedLines.has(l.id)).map(l => l.id));
    row.ads = composed.proposals.reduce((n, p) => n + (p.adsByPlatform[row.platform] ?? 0), 0) + planAds(own);
    row.adSets = composed.proposals.reduce((n, p) => n + (p.adSetsByPlatform[row.platform] ?? 0), 0) + planSets(own);
  }
  const left = new Set(t.campaigns.flatMap(c => c.lineIds).filter(id => !composedLines.has(id)));
  summary.counts.ads = composed.proposals.reduce((n, p) => n + p.ads, 0) + planAds(left);
  summary.counts.adSets = composed.proposals.reduce((n, p) => n + p.adSets, 0) + planSets(left);
  const used = new Set(doc.lines.filter(l => l.scope === "launch" && l.status === "planned").map(l => l.accountRef).filter(Boolean) as string[]);
  const matches = matchAccounts(doc, ws);
  const questions = [...accountQuestions(doc, matches, used), ...doc.questions.filter(q => q.status === "open")];
  const lineLaunch = new Map<string, LaunchSummary>();
  for (const l of launches) if (l.status !== "cancelled") for (const id of l.lineIds) lineLaunch.set(id, l);
  const naming = doc.naming ? { campaign: doc.naming.campaign, adSet: doc.naming.adSet, ad: doc.naming.ad, examples: examplesOf(t) } : null;
  const every = summary.lines.map(l => {
    const launch = lineLaunch.get(l.id);
    const own = launch?.byLine[l.id];
    const lineState = !launch ? l.state : launch.status === "draft" || launch.status === "teammate" ? "proposed" : own ? (own.failed ? "attention" : own.created.campaigns >= own.planned.campaigns && own.created.adSets >= own.planned.adSets && own.created.ads >= own.planned.ads ? "launched" : launch.status === "needs_attention" ? "attention" : "launching") : launch.status === "completed" || launch.status === "created_paused" ? "launched" : launch.status === "needs_attention" ? "attention" : "launching";
    return { ...l, launch: launch ? { id: launch.id, status: launch.status } : null, progress: own ?? null, state: lineState };
  });
  const lines = every.filter(l => !opts.lineIds || opts.lineIds.some(id => sameLine(id, doc.lines.find(x => x.id === l.id) ?? { id: l.id, tags: [] })));
  const progress = launches.filter(l => l.status !== "teammate").reduce((acc, l) => { const gone = l.status === "cancelled"; for (const k of ["campaigns", "adSets", "ads"] as const) { acc.planned[k] += gone ? l.created[k] : l.planned[k]; acc.created[k] += l.created[k]; } if (!gone) acc.failed += l.failed; return acc; }, { planned: zero(), created: zero(), failed: 0 });
  const state = plan.current_version && !plan.draft_version ? "validated" : "draft";
  const validation = validationOf(written, summary.checks);
  const ready = every.filter(l => l.state === "ready").map(l => l.id);
  const copying = opts.media?.copying ?? 0;
  const waitingLines = every.filter(l => l.state === "blocked" && l.reasons.some(r => r.code === "MEDIA_COPYING")).length;
  const drafts = launches.filter(l => !l.approvedAt && l.status === "draft");
  const running = launches.some(l => l.approvedAt && (l.needsContinuation || ["in_progress", "running"].includes(l.status)));
  const refused = launches.filter(l => l.status === "needs_attention").flatMap(l => Object.entries(l.byLine).filter(([, x]) => x.failed).map(([id]) => id));
  const card = !opts.cardless;
  const nextAction = state === "draft"
    ? (questions.some(q => q.blocking) ? "Ask the person the open blocking questions one at a time, apply the answers with update_media_plan, then offer to validate." : card ? "Validate the plan if the person asked for it (update_media_plan op validate). Then, unless the plan card is already on screen in this conversation, call open_media_plan: the person validates and launches there." : "Show the person the plan from this data (totals, platforms, lines), then validate it with update_media_plan op validate once they agree.")
    : drafts.length ? (card ? "Unless the plan card is already on screen in this conversation, call open_media_plan now: it shows the proposals and the person approves them there (launch_media_plan). Do not ask again in chat." : "Show the person the paused proposals (launches) and ask for one approval; once they approve, call launch_media_plan with each proposal's id, revision and approvalHash.") : running ? (card ? "Creation is running in the background; the card refreshes itself and tells the conversation when it ends. If the plan card is not on screen in this conversation yet, show it with open_media_plan." : "Creation is running in the background: read its progress with get_media_plan. Everything is created paused.") : ready.length
      ? waitingLines ? `${ready.length} line(s) are ready and ${waitingLines} wait for their files: ${card ? "the card prepares the whole plan in one approval once they are copied" : "once they are copied, prepare_media_plan_launch prepares the whole plan for one approval"}. Do not offer to launch the ready lines alone unless the person asks.` : `${ready.length} line(s) are ready: prepare_media_plan_launch prepares them as paused proposals.`
    : refused.length ? `${refused.length} line(s) were refused by the platform (see errors): once the cause is fixed, prepare_media_plan_launch prepares them again in the same launch, keeping what was created.`
    : waitingLines ? `${waitingLines} line(s) wait for their files: they become ready on their own${card ? " and the card refreshes" : "; read get_media_plan again shortly"}.`
    : launches.some(l => l.approvedAt) && every.every(l => l.state === "launched" || l.state === "not_launched") ? `Every line is created paused at its platform: ${progress.created.campaigns} campaign(s), ${progress.created.adSets} ad set(s), ${progress.created.ads} ad(s). Nothing is left to prepare; activation is a separate request of the person.`
    : "Nothing is ready to prepare: resolve the blocked lines first.";
  const runs = new Set(doc.lines.filter(l => l.scope === "launch" && l.status === "planned").flatMap(l => l.creativeIds));
  for (const c of doc.creatives) if (runs.has(c.id) && c.coverCreativeId) runs.add(c.coverCreativeId);
  const toTransfer = card ? 0 : (opts.media?.files ?? []).filter(f => !["ready", "copying"].includes(f.state) && runs.has(f.creativeId)).length;
  const transfer = toTransfer ? ` ${toTransfer} file(s) the plan's lines need cannot be copied from their links: transfer each one yourself as its reason in media.files says, then bind it with set_creative.` : "";
  return {
    kind: "media_plan" as const,
    plan: { id: plan.id, name: plan.name, kind: plan.kind, revision: plan.revision, state, version: version.version, validatedVersion: plan.current_version, draftVersion: plan.draft_version, period: doc.frame.period, currency: doc.frame.currency, advertiser: doc.frame.advertiser ?? null, updatedAt: plan.updated_at, source: version.source ?? {} },
    summary: { totals: summary.totals, platforms: summary.platforms, counts: summary.counts, checks: [...summary.checks, ...integrity(written).map(i => ({ ...i, blocking: true }))] },
    questions: questions.slice(0, 60).map(q => ({ id: q.id, kind: q.kind, message: q.message, blocking: q.blocking, entity: q.entity, field: q.field, options: (q.options ?? []).map(o => ({ value: o.value, label: o.label })) })),
    accounts: matches.map(m => ({ ref: m.ref, platform: m.platform, label: platformLabel(m.platform), planName: m.planName ?? null, planAccountId: m.planAccountId, used: used.has(m.ref), match: m.match ? { accountId: m.match.accountId, accountName: m.match.accountName ?? m.match.accountId, currency: m.match.currency ?? null } : null, candidates: m.candidates.map(c => ({ accountId: c.accountId, accountName: c.accountName ?? c.accountId })) })),
    validation, naming, lines, launches, progress: { ...progress, running }, ...(opts.usage ? { usage: opts.usage } : {}),
    ...(opts.media && opts.media.state !== "none" ? { media: opts.media } : {}),
    nextAction: (copying && !drafts.length && !running ? `The server is copying ${copying} file(s) from the plan's links; their lines become ready by themselves${card ? " and the card refreshes" : "; read get_media_plan again shortly"}. Do not import or bind these files yourself. ${nextAction}` : nextAction) + transfer,
  };
}
const MEDIA_CODES = new Set(["MEDIA_MISSING", "VIDEO_COVER_MISSING", "MEDIA_SIZE_UNKNOWN", "GOOGLE_IMAGE_RATIO_MISSING", "VIDEO_REQUIRED"]);
function mediaReason(doc: PlanDocument, i: { code: string; message: string; creativeId?: string }, media?: PlanMedia) {
  if (!media || !i.creativeId || !MEDIA_CODES.has(i.code)) return { code: i.code, message: i.message };
  const cr = doc.creatives.find(c => c.id === i.creativeId), ids = [i.creativeId, ...(i.code === "VIDEO_COVER_MISSING" && cr?.coverCreativeId ? [cr.coverCreativeId] : [])];
  const copying = copyingCreatives(media), down = unavailableCreatives(media);
  const waiting = ids.find(id => copying.has(id)), failed = ids.map(id => down.get(id)).find(Boolean);
  if (failed) return { code: "MEDIA_UNAVAILABLE", message: `${failed.creative}: ${failed.reason ?? "its file could not be copied."}` };
  if (waiting) { const f = media.files.find(x => x.creativeId === waiting)!; return { code: "MEDIA_COPYING", message: `${f.creative}: ${f.name ?? "its file"} is still being copied${f.provider ? ` from ${PROVIDER[f.provider] ?? f.provider}` : ""}.` }; }
  return { code: i.code, message: i.message };
}
const PROVIDER: Record<string, string> = { frameio: "Frame.io", dropbox: "Dropbox", google_drive: "Google Drive", figma: "Figma", keepeek: "Keepeek", sharepoint: "SharePoint or OneDrive" };
function examplesOf(t: ReturnType<typeof translate>) {
  const c = t.campaigns[0];
  if (!c) return [];
  const s = c.adSets[0];
  return [{ level: "campaign", name: c.campaignName }, ...(s ? [{ level: "adSet", name: s.name }] : []), ...(s?.ads[0] ? [{ level: "ad", name: s.ads[0].name }] : [])];
}
async function viewOf(deps: PlanDeps, id: string, opts?: { lineIds?: string[] }) {
  const p = await readPlan(deps.sql, deps.account, id);
  if (!p) throw new PlanError("PLAN_NOT_FOUND", "This media plan does not exist in this workspace.");
  const version = p.draft ?? p.validated;
  if (!version) throw new PlanError("PLAN_NOT_FOUND", "This media plan has no readable version.");
  return buildView(deps, p.plan, version, opts);
}

function applyIntent(doc: PlanDocument, op: z.infer<typeof mediaPlanSchemas.update_media_plan>["operations"][number], by: string) {
  if (op.op === "answer") {
    const q = doc.questions.find(x => x.id === op.question_id);
    if (!q) throw new PlanError("QUESTION_NOT_FOUND", `No open question ${op.question_id} in this plan. Account questions are answered with set_account.`);
    q.status = op.dismiss ? "dismissed" : "answered";
    q.answer = { value: op.value ?? null, by, at: new Date().toISOString() };
    const line = q.entity.kind === "line" ? doc.lines.find(x => x.id === q.entity.id) : undefined;
    if (q.id.startsWith("q-cell-") && line && !op.dismiss && op.value != null) {
      if (q.field === "budget.amount" && Number.isFinite(Number(op.value))) line.budget.amount = Number(op.value);
      else if ((q.field === "start" || q.field === "end") && /^\d{4}-\d{2}-\d{2}$/.test(String(op.value))) line[q.field] = String(op.value);
      line.provenance = { ...(line.provenance ?? {}), [q.field]: { source: "user", by, at: new Date().toISOString(), confirmed: true, ref: q.refs?.[0] } };
    }
  } else if (op.op === "set_line") {
    const l = doc.lines.find(x => x.id === op.line_id);
    if (!l) throw new PlanError("LINE_NOT_FOUND", `No line ${op.line_id} in this plan.`);
    if (op.budget) l.budget = lineBudgetSchema.parse({ ...l.budget, ...op.budget });
    if (op.start) l.start = op.start;
    if (op.end) l.end = op.end;
    if (op.status) l.status = op.status;
    if (op.destination_url) l.destination = { ...l.destination, url: op.destination_url };
    if (op.creative_ids) l.creativeIds = op.creative_ids;
    if (op.cells === null) delete l.cells; else if (op.cells) l.cells = cellsSchema.parse(op.cells);
    l.provenance = { ...(l.provenance ?? {}), edited: { source: "user", by, at: new Date().toISOString(), confirmed: true } };
  }
}
function applyBinding(doc: PlanDocument, op: z.infer<typeof mediaPlanSchemas.update_media_plan>["operations"][number], ws: WorkspaceAccount[]) {
  if (op.op === "set_account") {
    const a = doc.accounts.find(x => x.id === op.account_ref);
    if (!a) throw new PlanError("ACCOUNT_NOT_FOUND", `No plan account ${op.account_ref}.`);
    const w = ws.find(x => x.platform === a.platform && x.accountId === op.account_id);
    if (!w) throw new PlanError("ACCOUNT_NOT_IN_WORKSPACE", `${op.account_id} is not a ${platformLabel(a.platform)} account selected in this workspace.`, { candidates: ws.filter(x => x.platform === a.platform) });
    Object.assign(a, { accountId: w.accountId, accountName: w.accountName ?? a.accountName, currency: w.currency ?? a.currency, status: "resolved" });
  } else if (op.op === "set_identity") {
    const b = doc.brands.find(x => x.id === op.brand_id);
    if (!b) throw new PlanError("BRAND_NOT_FOUND", `No brand ${op.brand_id}.`);
    b.identities = b.identities.filter(i => !(i.platform === op.platform && (i.accountRef ?? null) === (op.account_ref ?? null)));
    if (op.platform === "meta_ads") { if (!op.page_id) throw new PlanError("IDENTITY_INVALID", "A Meta identity needs page_id."); b.identities.push({ platform: "meta_ads", ...(op.account_ref ? { accountRef: op.account_ref } : {}), pageId: op.page_id, ...(op.instagram_user_id ? { instagramActorId: op.instagram_user_id } : {}) }); }
    else if (op.platform === "tiktok_ads") { if (!op.identity_type || !op.identity_id) throw new PlanError("IDENTITY_INVALID", "A TikTok identity needs identity_type and identity_id."); b.identities.push({ platform: "tiktok_ads", ...(op.account_ref ? { accountRef: op.account_ref } : {}), identityType: op.identity_type, identityId: op.identity_id }); }
    else { if (!op.profile_id && !op.brand_name && !op.logo_creative_id && !op.funding_instrument_id) throw new PlanError("IDENTITY_INVALID", "This identity needs profile_id, brand_name, logo_creative_id or funding_instrument_id."); b.identities.push({ platform: op.platform, ...(op.account_ref ? { accountRef: op.account_ref } : {}), ...(op.profile_id ? { profileId: op.profile_id } : {}), ...(op.brand_name ? { brandName: op.brand_name } : {}), ...(op.logo_creative_id ? { logoCreativeId: op.logo_creative_id } : {}), ...(op.funding_instrument_id ? { fundingInstrumentId: op.funding_instrument_id } : {}) }); }
  } else if (op.op === "set_creative") {
    const c = doc.creatives.find(x => x.id === op.creative_id);
    if (!c) throw new PlanError("CREATIVE_NOT_FOUND", `No creative ${op.creative_id}.`);
    const next = creativeSchema.parse({ ...c, ...(op.files ? { files: op.files } : {}), ...(op.copy ? { copy: op.copy } : {}) });
    if (next.files?.length && c.status === "missing") next.status = "ready";
    Object.assign(c, next);
  }
}
const isBinding = (op: { op: string }) => ["set_account", "set_identity", "set_creative"].includes(op.op);

export async function mediaPlanTool(name: string, raw: unknown, deps: PlanDeps): Promise<Record<string, unknown>> {
  if (!(await ensureMediaPlanSchema(deps.sql))) throw new PlanError("PLAN_STORAGE_UNAVAILABLE", "Media plan storage is temporarily unavailable. Nothing was saved; retry shortly.");
  const by = deps.account.clerkUserId;
  if (name === "open_media_plan" || name === "get_media_plan") {
    const a = (name === "open_media_plan" ? mediaPlanSchemas.open_media_plan : mediaPlanSchemas.get_media_plan).parse(raw ?? {}) as { plan_id?: string; line_ids?: string[] };
    if (a.plan_id) return viewOf(deps, a.plan_id, { lineIds: a.line_ids });
    const plans = await listPlans(deps.sql, deps.account);
    if (plans.length === 1 && name === "open_media_plan") return viewOf(deps, plans[0].id);
    return { kind: "media_plan_list", plans: plans.map(p => ({ id: p.id, name: p.name, kind: p.kind, state: p.current_version && !p.draft_version ? "validated" : "draft", period: { start: p.period_start, end: p.period_end }, updatedAt: p.updated_at, revision: p.revision })), nextAction: plans.length ? "Ask which plan to open, or open the one the person named." : "No plan yet: ask the person for the media plan file and transcribe it with import_media_plan." };
  }
  if (name === "import_media_plan") {
    const a = mediaPlanSchemas.import_media_plan.parse(raw);
    const file = a.files?.length ? await fetchGrid(a.files[0]) : null;
    if (!a.document) {
      if (!file) throw new PlanError("DOCUMENT_REQUIRED", `Send the plan: transcribe the person's file into document, or attach it (ChatGPT files). ${GUIDE}`);
      return { kind: "media_plan_file", file: { name: file.name, sha256: file.sha256, sheets: file.grid.sheets.map(x => ({ name: x.name, hidden: x.hidden, rows: x.rows, cols: x.cols })), warnings: file.grid.warnings }, cells: gridPreview(file.grid, 400), nextAction: "Transcribe this plan into document (cite each amount and date with provenance refs like 'Lines!K7'), then call import_media_plan again with document, the same files and source." };
    }
    const doc = readTranscription(a.document);
    if (file) for (const q of checkAgainstGrid(doc, file.grid)) if (!doc.questions.some(x => x.id === q.id)) doc.questions.push(q);
    const ws = await workspaceAccounts(deps);
    for (const m of matchAccounts(doc, ws)) if (m.match) Object.assign(doc.accounts.find(x => x.id === m.ref)!, { accountId: m.match.accountId, accountName: m.match.accountName ?? undefined, currency: m.match.currency ?? undefined, status: "resolved" });
    const source = { ...(a.source ?? { kind: file ? (file.kind === "csv" ? "csv" : "xlsx") : "text", file_name: file?.name ?? "transcription" }), ...(file ? { sha256: file.sha256, checkedCells: true } : {}), importedAt: new Date().toISOString(), importedBy: by };
    const copyMedia = async () => { await startPlanMedia(deps.call, doc); await readCopies(deps.call, doc); await resolvePlaces(deps.call, doc); };
    if (a.plan_id) {
      if (!a.revision) throw new PlanError("REVISION_REQUIRED", "Pass the plan revision to read a new file into an existing plan.");
      const prior = await readPlan(deps.sql, deps.account, a.plan_id), before = [prior?.draft, prior?.validated].flatMap(v => v ? [v.document] : []);
      const link = (x: { source: unknown }) => JSON.stringify([(x.source as { kind?: unknown }).kind, (x.source as { url?: unknown }).url]);
      for (const c of doc.creatives) {
        if (c.files?.length) continue;
        const old = before.map(d => d.creatives.find(x => x.id === c.id)).find(x => x?.files?.length && link(x) === link(c));
        if (old) c.files = old.files;
        const copied = before.map(d => d.creatives.find(x => x.id === c.id)).find(x => x?.source.kind === "link" && x.source.importId && link(x) === link(c));
        if (!old && copied?.source.kind === "link" && c.source.kind === "link") c.source.importId = copied.source.importId;
      }
      await copyMedia();
      await writeDraft(deps.sql, deps.account, a.plan_id, a.revision, doc, source, a.name);
      return viewOf(deps, a.plan_id);
    }
    await copyMedia();
    const id = await createPlan(deps.sql, deps.account, { name: a.name ?? doc.frame.name, kind: a.kind ?? "period", document: doc, source });
    return viewOf(deps, id);
  }
  if (name === "update_media_plan") {
    const a = mediaPlanSchemas.update_media_plan.parse(raw);
    const p = await readPlan(deps.sql, deps.account, a.plan_id);
    if (!p) throw new PlanError("PLAN_NOT_FOUND", "This media plan does not exist in this workspace.");
    if (p.plan.revision !== a.revision) throw new PlanError("PLAN_CHANGED", `The plan changed (revision ${p.plan.revision}). Read it again, then apply the change.`, { revision: p.plan.revision });
    if (a.operations.some(o => o.op === "archive")) { await archivePlan(deps.sql, deps.account, a.plan_id, a.revision); return { kind: "media_plan_archived", planId: a.plan_id }; }
    const ws = await workspaceAccounts(deps);
    const bindingsOnly = a.operations.every(isBinding);
    let rev = a.revision;
    let doc = structuredClone((p.draft ?? p.validated)!.document);
    for (const op of a.operations) { if (op.op === "validate") continue; if (isBinding(op)) applyBinding(doc, op, ws); else applyIntent(doc, op, by); }
    doc = parseDocument(doc);
    await readCopies(deps.call, doc);
    await resolvePlaces(deps.call, doc);
    if (bindingsOnly && !p.draft && p.validated) {
      rev = await writeBindings(deps.sql, deps.account, a.plan_id, rev, p.validated.version, doc);
    } else if (a.operations.some(o => o.op !== "validate")) rev = (await writeDraft(deps.sql, deps.account, a.plan_id, rev, doc)).revision;
    if (a.operations.some(o => o.op === "validate")) {
      const facts = factsFor(doc, ws);
      const run = expandCells(await withSavedNaming(deps, doc)), v = validationOf(doc, summarize(run, translate(run, facts, { now: Date.now() }), facts).checks);
      if (!v.ready) throw new PlanError("PLAN_NOT_READY", `${v.blockers.length} blocking point(s) remain before validation.`, { blockers: v.blockers });
      const fresh = await readPlan(deps.sql, deps.account, a.plan_id);
      if (fresh?.draft) await validateDraft(deps.sql, deps.account, a.plan_id, fresh.plan.revision);
    }
    return viewOf(deps, a.plan_id);
  }
  if (name === "prepare_media_plan_launch") {
    const a = mediaPlanSchemas.prepare_media_plan_launch.parse(raw);
    const p = await readPlan(deps.sql, deps.account, a.plan_id);
    if (!p) throw new PlanError("PLAN_NOT_FOUND", "This media plan does not exist in this workspace.");
    if (!p.validated || p.draft) throw new PlanError("PLAN_NOT_VALIDATED", p.draft ? "The plan has unvalidated changes. Validate them first (update_media_plan op validate)." : "Validate the plan first (update_media_plan op validate).");
    await withPlanMedia(deps.call, p.validated.document);
    for (const m of p.validated.document.markets) delete m.places;
    await resolvePlaces(deps.call, p.validated.document);
    const doc = expandCells(await withSavedNaming(deps, await withMediaSizes(deps, p.validated.document)));
    const ws = await workspaceAccounts(deps);
    const facts = factsFor(doc, ws);
    const t = translate(doc, facts, { now: Date.now() });
    const rows = await listLaunches(deps.sql, a.plan_id);
    const summaries = await Promise.all(rows.map(r => launchSummary(deps, r)));
    const launched = new Set(summaries.filter(l => l && l.status !== "cancelled").flatMap(l => l!.lineIds));
    const cancelled = summaries.filter(l => l?.status === "cancelled").length;
    const named = (lineIds: string[]) => !a.line_ids || lineIds.some(id => { const l = doc.lines.find(x => x.id === id); return a.line_ids!.some(w => l ? sameLine(w, l) : w === id); });
    const wanted = (c: { lineIds: string[] }) => named(c.lineIds) && !c.lineIds.some(id => launched.has(id));
    const copies = await buildCopies(deps.call, doc, t.campaigns.filter(c => wanted(c) || summaries.some(s => s?.status === "needs_attention" && c.lineIds.some(id => s.lineIds.includes(id)))));
    const ref = { planId: p.plan.id, version: p.validated.version, name: p.plan.name, maxAssets: LAUNCHER_LIMITS[deps.account.plan].files || undefined, copies };
    const amendable = (c: { lineIds: string[] }) => summaries.some(s => s?.status === "needs_attention" && s.failed && c.lineIds.some(id => s.lineIds.includes(id)));
    const broken = await brokenDestinations(t.campaigns.filter(c => wanted(c) || amendable(c)), deps.fetchPage);
    const reachable = (c: { lineIds: string[] }) => !c.lineIds.some(id => broken.has(id));
    const comp = compose(doc, t.campaigns.filter(c => wanted(c) && reachable(c)), resolvedAccounts(doc, facts), ref);
    const unreachable = t.campaigns.filter(c => wanted(c) && !reachable(c)).map(c => ({ campaignKey: c.campaignKey, lineIds: c.lineIds, reasons: [...new Set(c.lineIds.map(id => broken.get(id)).filter((x): x is string => !!x))] }));
    const prepared: { id: string; error?: string; amended?: true }[] = [];
    for (const [i, s] of summaries.entries()) {
      if (!s || s.status !== "needs_attention" || !s.failed || (a.line_ids && !named(s.lineIds))) continue;
      const held = [...new Set(s.lineIds.map(id => broken.get(id)).filter((x): x is string => !!x))];
      if (held.length) { prepared.push({ id: s.id, error: held.join(" ") }); continue; }
      const again = compose(doc, t.campaigns.filter(c => c.lineIds.some(id => s.lineIds.includes(id))), resolvedAccounts(doc, facts), ref);
      if (again.proposals.length !== 1 || again.blocked.length) { prepared.push({ id: s.id, error: again.blocked.length ? again.blocked.flatMap(b => b.issues.map(x => x.message)).join(" ") : "Its lines no longer compose into one proposal: cancel it and prepare them again." }); continue; }
      const launch = await launchStore(deps.sql, deps.account).read(s.id);
      await uniqueTikTokNames(again.proposals[0].plan, (targetId, stepId) => ({ mediaPlanRequest: launch.requestId, targetId, stepId }));
      const refused = new Set(Object.entries(s.byLine).filter(([, x]) => x.failed).map(([id]) => id));
      const stepLines = rows[i].step_lines ?? {};
      const { plan, renamed } = amendedPlan(launch, again.proposals[0].plan, k => !!stepLines[k]?.length && stepLines[k].every(id => refused.has(id)));
      const r = await deps.call("revise_campaign_launch", { id: launch.id, revision: launch.revision, approvalHash: launch.hash, plan });
      if (r.isError) { prepared.push({ id: s.id, error: errorText(r) }); continue; }
      const lines = { ...(rows[i].step_lines ?? {}), ...again.proposals[0].stepLines };
      for (const [from, to] of renamed) if (lines[from]) lines[to] = lines[from];
      await updateStepLines(deps.sql, a.plan_id, s.id, lines);
      prepared.push({ id: s.id, amended: true });
    }
    for (const [i, prop] of comp.proposals.entries()) {
      const seed = await sha256(`${p.plan.id}:${p.validated.version}:${prop.campaignKeys.slice().sort().join(",")}:${i}${cancelled ? `:c${cancelled}` : ""}`);
      const requestId = `${seed.slice(0, 8)}-${seed.slice(8, 12)}-4${seed.slice(13, 16)}-8${seed.slice(17, 20)}-${seed.slice(20, 32)}`;
      await uniqueTikTokNames(prop.plan, (targetId, stepId) => ({ mediaPlanRequest: requestId, targetId, stepId }));
      const r = await deps.call("prepare_campaign_launch", { requestId, plan: prop.plan });
      const view = r.structuredContent;
      if (r.isError || !view?.id) { prepared.push({ id: "", error: errorText(r) }); continue; }
      await recordLaunch(deps.sql, deps.account, { plan_id: p.plan.id, version: p.validated.version, launch_id: view.id, platform: prop.platforms.join(","), account_id: prop.accounts.map(x => x.accountId).join(","), line_ids: prop.lineIds, campaign_keys: prop.campaignKeys, step_lines: prop.stepLines });
      prepared.push({ id: view.id });
    }
    const view = await viewOf(deps, a.plan_id);
    return { ...view, prepared: { proposals: prepared, blocked: [...comp.blocked.map(b => ({ campaignKey: b.campaignKey, lineIds: b.lineIds, reasons: b.issues.map(i => i.message) })), ...unreachable] }, nextAction: prepared.some(x => x.id) ? (cardless(deps) ? "Show the person these paused proposals (prepared.proposals, launches) and ask for one approval; once they approve, call launch_media_plan with each proposal's id, revision and approvalHash. Nothing is created until then." : "Unless the plan card is already on screen in this conversation, call open_media_plan now: it shows these paused proposals with one approval. Wait for the person to approve there; do not ask a second time in chat.") : view.nextAction };
  }
  if (name === "launch_media_plan") {
    const a = mediaPlanSchemas.launch_media_plan.parse(raw);
    const rows = await listLaunches(deps.sql, a.plan_id);
    const store = launchStore(deps.sql, deps.account), counts = new Map<string, number>();
    for (const l of a.launches) if (rows.some(r => r.launch_id === l.id)) {
      const saved = await store.read(l.id).catch(() => null);
      if (saved && !saved.approvedAt && !saved.cancelledAt) { try { counts.set(l.id, launchAdCount(saved)); } catch { /* publish refuses it */ } }
    }
    const total = [...counts.values()].reduce((n, x) => n + x, 0);
    const confirmed = a.confirm_ad_count_total ?? (counts.size === 1 ? a.launches.find(l => counts.has(l.id))?.confirm_ad_count : undefined);
    if (total > LARGE_LAUNCH_ADS && confirmed !== total) throw new PlanError("LARGE_LAUNCH_CONFIRMATION_REQUIRED", `These proposals create ${total} ads together. Ask the person to confirm the exact number (${cardless(deps) ? "in chat" : "in the plan card or in chat"}), then call launch_media_plan again with confirm_ad_count_total: ${total}. Nothing was approved.`, { ads: total });
    const results: { id: string; status?: string; error?: string }[] = [];
    for (const l of a.launches) {
      if (!rows.some(r => r.launch_id === l.id)) { results.push({ id: l.id, error: "This proposal was not prepared from this plan." }); continue; }
      const own = counts.get(l.id), count = own !== undefined && own > LARGE_LAUNCH_ADS ? own : l.confirm_ad_count;
      const r = await deps.call("publish_campaign_launch", { id: l.id, revision: l.revision, approvalHash: l.approval_hash, confirm: true, ...(count ? { confirmAdCount: count } : {}) });
      results.push(r.isError ? { id: l.id, error: errorText(r) } : { id: l.id, status: String(r.structuredContent?.status ?? "approved") });
    }
    const view = await viewOf(deps, a.plan_id);
    return { ...view, published: results };
  }
  throw new PlanError("UNKNOWN_TOOL", `Unknown media plan tool ${name}.`);
}
async function fetchGrid(f: z.infer<typeof attachmentSchema>): Promise<{ name: string; kind: Grid["kind"]; sha256: string; grid: Grid }> {
  const name = f.file_name ?? "plan";
  if (/\.pdf$/i.test(name) || f.mime_type === "application/pdf") throw new PlanError("FILE_NOT_READ", "A PDF plan is read by the assistant: transcribe it into document, every value to be checked by the person.");
  const res = await fetch(f.download_url, { redirect: "follow", signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res?.ok) throw new PlanError("FILE_UNREADABLE", "The attached file could not be downloaded. Attach it again.");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > 10 * 1024 * 1024) throw new PlanError("FILE_TOO_LARGE", "The plan file is over 10 MB. Remove embedded images, or export the plan sheets only.");
  try { const grid = readGrid(bytes, name, f.mime_type); return { name, kind: grid.kind, sha256: [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(b => b.toString(16).padStart(2, "0")).join(""), grid }; }
  catch (e) { if (e instanceof GridError) throw new PlanError(e.code, e.message); throw e; }
}
const MONTHS: [RegExp, number][] = [[/^jan/, 1], [/^feb/, 2], [/^mar/, 3], [/^apr/, 4], [/^may/, 5], [/^jun/, 6], [/^jul/, 7], [/^aug/, 8], [/^sep/, 9], [/^oct/, 10], [/^nov/, 11], [/^dec/, 12]];
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(\d{1,3}(?:[.\s\u00a0\u202f']\d{3})+(?:,\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?)\s*([kKmM](?![a-z]))?/g)) {
    const raw = m[1], mult = m[2] ? (m[2].toLowerCase() === "k" ? 1000 : 1_000_000) : 1;
    const values = /^\d{1,3}(?:[.\s\u00a0\u202f']\d{3})+(?:,\d+)?$/.test(raw) ? [Number(raw.replace(/[.\s\u00a0\u202f']/g, "").replace(",", "."))]
      : /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(raw) ? [Number(raw.replace(/,/g, "")), Number(raw.replace(",", "."))]
      : [Number(raw.replace(",", "."))];
    for (const v of values) out.push(v * mult, v);
  }
  return out;
}
function dayIn(text: string): string | null {
  const t = text.toLowerCase();
  const dayFirst = t.match(/(\d{1,2})(?:st|nd|rd|th|\.)?\s+(?:of\s+)?([a-z]{3,})/);
  const monthFirst = t.match(/\b([a-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
  const pairs: [string, string][] = [];
  if (dayFirst) pairs.push([dayFirst[1], dayFirst[2]]);
  if (monthFirst) pairs.push([monthFirst[2], monthFirst[1]]);
  for (const [day, name] of pairs) {
    const month = MONTHS.find(([re]) => re.test(name))?.[1];
    if (month) return `${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  return null;
}
export function checkAgainstGrid(doc: PlanDocument, grid: Grid) {
  const out: PlanDocument["questions"] = [];
  for (const l of doc.lines) {
    for (const [field, value] of [["budget.amount", l.budget.amount], ["start", l.start], ["end", l.end]] as const) {
      const prov = l.provenance?.[field];
      if (!prov?.ref || prov.source !== "file" || value == null) continue;
      const cell = cellAt(grid, prov.ref);
      if (!cell) continue;
      const ok = field === "budget.amount"
        ? (typeof cell.value === "number" ? [cell.value] : numbersIn(cell.text)).some(n => [1, 1000].some(k => Math.abs(n * k - Number(value)) < 0.01))
        : (cell.date ?? cell.text).slice(0, 10) === value || dayIn(cell.text) === String(value).slice(5);
      if (ok) continue;
      const fileValue = field === "budget.amount" ? (typeof cell.value === "number" ? cell.value : numbersIn(cell.text)[0] ?? null) : cell.date ?? null;
      out.push({ id: `q-cell-${l.id}-${field.replace(".", "-")}`.slice(0, 64), kind: "conflict", entity: { kind: "line", id: l.id }, field, message: `${l.label}: the file says ${cell.text.slice(0, 120)} at ${prov.ref}, the transcription says ${value}. Which is right?`, options: [...(fileValue != null ? [{ value: fileValue, label: `${cell.text.slice(0, 80)} (file)`, source: "file" as const }] : []), { value, label: `${value} (transcription)`, source: "inferred" as const }], blocking: true, status: "open", refs: [prov.ref] });
    }
  }
  return out;
}
function errorText(r: ToolResult) {
  const sc = r.structuredContent as any;
  return String(sc?.error?.message ?? sc?.result?.error?.message ?? r.content?.find(c => c.type === "text")?.text ?? "Refused.").slice(0, 600);
}
export function mediaPlanError(e: unknown) {
  if (e instanceof PlanError) return { error: { code: e.code, message: e.message, ...e.extra } };
  if (e instanceof PlanConflict) return { error: { code: "PLAN_CHANGED", message: e.message } };
  if (e instanceof z.ZodError) return { error: { code: "INVALID_ARGUMENTS", message: "Invalid arguments.", issues: e.issues.slice(0, 20).map(i => ({ path: i.path.join("."), message: i.message })) } };
  throw e;
}
export function mediaPlanModelText(v: Record<string, any>) {
  if (v.error) return JSON.stringify(v);
  if (v.kind === "media_plan_list") return JSON.stringify(v);
  if (v.kind !== "media_plan") return JSON.stringify(v);
  const plats = (v.summary.platforms as any[]).map(p => `${p.label}: ${p.lines} lines, ${p.campaigns} campaigns, ${p.adSets} ad sets, ${p.ads} ads, ${p.budget} ${v.plan.currency}, ${p.ready} ready, ${p.blocked} blocked`).join("; ");
  const blocked = (v.lines as any[]).filter(l => l.state === "blocked").slice(0, 30).map(l => `${l.id}: ${l.reasons.map((r: { message: string }) => r.message).join(" ")}`);
  return JSON.stringify({ plan: v.plan, totals: v.summary.totals, platforms: plats, counts: v.summary.counts, checks: v.summary.checks, questions: v.questions, accounts: (v.accounts as any[]).filter(a => a.used), blockedLines: blocked, launches: (v.launches as any[]).map(l => ({ id: l.id, revision: l.revision, approvalHash: l.approvalHash, status: l.status, ads: l.ads, planned: l.planned, created: l.created, failed: l.failed, errors: l.errors.slice(0, 5) })), progress: v.progress, ...(v.usage ? { usage: v.usage } : {}), ...(v.media ? { media: { state: v.media.state, total: v.media.total, ready: v.media.ready, copying: v.media.copying, needsAction: (v.media.files as any[]).filter(f => !["ready", "copying"].includes(f.state)).slice(0, 10) } } : {}), ...(v.prepared ? { prepared: v.prepared } : {}), ...(v.published ? { published: v.published } : {}), nextAction: v.nextAction });
}
