import { z } from "zod";
import { platforms } from "../launcher/schema";
import { canonicalCta } from "./cta";

export const planKey = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_#.-]{0,63}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = (max = 300) => z.string().trim().min(1).max(max);
const code = z.string().trim().min(1).max(40);
export const provenanceSource = z.enum(["file", "user", "sheet", "client_memory", "client_settings", "provider", "default", "inferred"]);
const provenance = z.record(z.string(), z.object({
  source: provenanceSource,
  ref: z.string().max(1000).optional(),
  by: z.string().max(200).optional(),
  at: z.string().max(40).optional(),
  confirmed: z.boolean().optional(),
  note: z.string().max(500).optional(),
}).strict()).optional();
const money = z.object({ amount: z.number().nonnegative().finite(), currency: z.string().regex(/^[A-Z]{3}$/) }).strict();
const platform = z.enum(platforms);
export const objectives = ["awareness", "video_views", "traffic", "engagement", "leads", "app_promotion", "sales", "catalog_sales", "store_traffic"] as const;
export const optimizationGoals = ["reach", "impressions", "video_views", "thruplay", "link_clicks", "landing_page_views", "conversions", "value", "leads", "app_installs", "engagement"] as const;
export const placements = ["facebook_feed", "facebook_reels", "facebook_stories", "instagram_feed", "instagram_stories", "instagram_reels", "messenger", "audience_network", "tiktok", "pangle", "global_app_bundle"] as const;
const kpiMetric = z.enum(["spend", "budget_month", "cpa", "roas", "ctr", "cpc", "cpm", "conversions", "revenue", "cvr", "impressions", "reach", "frequency", "cpv", "vtr", "thruplays"]);
const kpiTarget = z.object({
  metric: kpiMetric, value: z.number().finite(), direction: z.enum(["max", "min", "exact"]),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(), label: z.string().max(100).optional(), benchmark: z.number().finite().optional(),
  minVolume: z.object({ metric: z.enum(["spend", "conversions", "impressions"]), value: z.number().nonnegative() }).strict().optional(),
}).strict();

export const frameSchema = z.object({
  name: text(200), code, advertiser: text(200).optional(),
  period: z.object({ start: day, end: day }).strict(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  budgetTotal: money.optional(),
  budgetBasis: z.enum(["net_media", "gross"]).default("net_media"),
  agencyFee: z.object({ percent: z.number().min(0).max(100), method: z.enum(["on_top", "included"]) }).strict().optional(),
  reserve: money.extend({ label: z.string().max(200).optional() }).strict().optional(),
  extraCosts: z.array(z.object({ amount: z.number().finite(), currency: z.string().regex(/^[A-Z]{3}$/), label: text(200), kind: z.enum(["flat", "credit", "percent"]) }).strict()).max(50).optional(),
  defaultTimezone: z.string().max(60).optional(),
  sourceFiles: z.array(z.object({ id: z.string().max(100), name: z.string().max(300), mimeType: z.string().max(200), sha256: z.string().max(64).optional(), importedAt: z.string().max(40).optional(), importedBy: z.string().max(200).optional(), parser: z.string().max(40).optional() }).strict()).max(20).optional(),
  notes: z.string().max(4000).optional(),
  provenance,
}).strict();
const identity = z.union([
  z.object({ platform: z.literal("meta_ads"), accountRef: planKey.optional(), pageId: z.string().max(64), instagramActorId: z.string().max(64).optional() }).strict(),
  z.object({ platform: z.literal("tiktok_ads"), accountRef: planKey.optional(), identityType: z.enum(["CUSTOMIZED_USER", "AUTH_CODE", "TT_USER", "BC_AUTH_TT"]), identityId: z.string().max(64) }).strict(),
  z.object({ platform: z.enum(["snapchat_ads", "pinterest_ads", "google_ads", "linkedin_ads", "x_ads", "reddit_ads", "bing_ads", "openai_ads"]), accountRef: planKey.optional(), profileId: z.string().max(100).optional(), brandName: z.string().max(100).optional(), logoCreativeId: planKey.optional(),
    fundingInstrumentId: z.string().regex(/^[a-zA-Z0-9]{1,64}$/).optional() }).strict(),
]);
const brand = z.object({ id: planKey, name: text(200), code, legalName: z.string().max(200).optional(), identities: z.array(identity).max(60).default([]), provenance }).strict();
const market = z.object({
  id: planKey, label: text(200), countries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).max(60),
  regions: z.array(z.string().max(100)).max(100).optional(),
  cities: z.array(z.string().trim().min(1).max(100)).min(1).max(500).optional(),
  postalCodes: z.array(z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 -]{1,9}$/)).min(1).max(5000).optional(),
  cityRadius: z.object({ value: z.number().positive().max(1000), unit: z.enum(["km", "mi"]) }).strict().optional(),
  exclude: z.object({
    regions: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
    cities: z.array(z.string().trim().min(1).max(100)).max(500).optional(),
    postalCodes: z.array(z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 -]{1,9}$/)).max(5000).optional(),
  }).strict().optional(),
  places: z.record(z.string(), z.object({
    sig: z.string().max(20000), geo: z.record(z.string(), z.unknown()), language: z.record(z.string(), z.unknown()).optional(),
    unresolved: z.array(z.object({ kind: z.enum(["country", "region", "city", "postal_code", "language", "radius", "exclusion"]), value: z.string().max(200), reason: z.string().max(400) }).strict()).max(500),
    at: z.string().max(40),
  }).strict()).optional(),
  languages: z.array(z.string().min(2).max(20)).min(1).max(20),
  languageTargeting: z.boolean().default(false), languageSplit: z.record(z.string(), z.number().min(0).max(1)).optional(),
  timezone: z.string().max(60), currency: z.string().regex(/^[A-Z]{3}$/), provenance,
}).strict();
export const accountSchema = z.object({
  id: planKey, platform, accountId: z.string().max(128).nullable(), accountName: z.string().max(200).optional(),
  marketIds: z.array(planKey).max(60).default([]), brandIds: z.array(planKey).max(20).default([]),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(), timezone: z.string().max(60).optional(),
  tracking: z.object({
    metaPixelId: z.string().max(64).optional(), tiktokPixelCode: z.string().max(64).optional(),
    pinterestTagId: z.string().regex(/^\d+$/).max(64).optional(), redditPixelId: z.string().max(64).optional(),
    xWebEventTagId: z.string().regex(/^[a-z0-9]{1,20}$/).optional(), openaiConversionSettingId: z.string().regex(/^[a-f0-9]{8,64}$/).optional(),
    appIds: z.array(z.string().max(200)).max(10).optional(),
  }).strict().default({}),
  trackingLabels: z.array(z.string().max(200)).max(10).optional(),
  status: z.enum(["unresolved", "resolved", "not_in_workspace", "not_connected"]).default("unresolved"),
  provenance,
}).strict();
const fx = z.object({ base: z.string().regex(/^[A-Z]{3}$/), rates: z.array(z.object({ currency: z.string().regex(/^[A-Z]{3}$/), rate: z.number().positive(), asOf: day.optional(), provenance }).strict()).max(40).default([]) }).strict();
const flight = z.object({
  id: planKey, name: text(200), code, start: day, end: day.nullable(),
  weights: z.array(z.object({ start: day, end: day, share: z.number().min(0).max(1) }).strict()).max(60).optional(),
  blackouts: z.array(z.object({ start: day, end: day }).strict()).max(60).optional(), provenance,
}).strict();
const objective = z.object({
  id: planKey, label: z.string().max(200).optional(), objective: z.enum(objectives), funnelStage: z.enum(["upper", "mid", "lower"]).optional(),
  primaryKpi: kpiMetric.optional(), targets: z.array(kpiTarget).max(20).default([]),
  businessKpis: z.array(z.object({ label: z.string().max(200), target: z.string().max(200).optional(), source: z.string().max(200).optional() }).strict()).max(20).optional(),
  conversionEvent: z.object({
    label: z.string().max(100), meta: z.string().max(100).optional(), tiktok: z.string().max(100).optional(),
    pinterest: z.enum(["PAGE_VISIT", "SIGNUP", "CHECKOUT", "CUSTOM", "VIEW_CATEGORY", "SEARCH", "ADD_TO_CART", "WATCH_VIDEO", "LEAD"]).optional(),
    reddit: z.enum(["PURCHASE", "LEAD", "SIGN_UP", "ADD_TO_CART", "ADD_TO_WISHLIST", "PAGE_VISIT", "VIEW_CONTENT", "SEARCH"]).optional(),
  }).strict().optional(),
  attribution: z.object({ clickDays: z.number().int().min(0).max(90), viewDays: z.number().int().min(0).max(90) }).strict().optional(),
  notes: z.string().max(2000).optional(), provenance,
}).strict();
const audience = z.object({
  id: planKey, name: text(200), code, kind: z.enum(["broad", "interests", "custom", "lookalike", "retargeting", "automatic"]),
  ageMin: z.number().int().min(13).max(65).optional(), ageMax: z.number().int().min(13).max(65).optional(),
  genders: z.array(z.enum(["female", "male"])).max(2).optional(), os: z.array(z.enum(["ios", "android"])).max(2).optional(),
  interests: z.array(z.object({ label: z.string().max(200), native: z.array(z.object({ platform, id: z.string().max(100) }).strict()).max(10).optional() }).strict()).max(50).optional(),
  retargeting: z.object({ source: z.enum(["website", "app", "video_viewers", "engagers", "customer_list"]), windowDays: z.number().int().min(1).max(730), fromLineIds: z.array(planKey).max(20).optional() }).strict().optional(),
  lookalike: z.object({ sourceAudienceId: planKey, percent: z.number().min(1).max(20) }).strict().optional(),
  locations: z.object({ kind: z.enum(["store_radius"]), radiusKm: z.number().positive().max(80), storeCount: z.number().int().optional(), storeListRef: z.string().max(300).optional() }).strict().optional(),
  excludeAudienceIds: z.array(planKey).max(20).optional(),
  bindings: z.array(z.object({ accountRef: planKey, nativeId: z.string().max(100).nullable(), status: z.enum(["resolved", "to_create", "missing"]) }).strict()).max(40).default([]),
  notes: z.string().max(2000).optional(), provenance,
}).strict();
export const creativeFormats = ["image", "video", "carousel", "story", "flexible", "collection", "existing_post", "text"] as const;
export const creativeSchema = z.object({
  id: planKey, name: text(200), code, version: z.number().int().min(1).max(999).default(1), format: z.enum(creativeFormats),
  ratios: z.array(z.string().regex(/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/)).max(10).default([]), durationSec: z.number().positive().max(3600).optional(),
  languages: z.array(z.string().min(2).max(20)).max(20).default([]), marketIds: z.array(planKey).max(60).optional(),
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("link"), url: z.string().url().startsWith("https://").max(4000), importId: z.string().guid().optional(),
      issue: z.object({ status: z.enum(["picker_required", "connect_required", "unreadable", "not_found"]), reason: z.string().max(300) }).strict().optional() }).strict(),
    z.object({ kind: z.literal("media"), mediaId: z.string().guid(), mediaIds: z.array(z.string().guid()).max(20).optional() }).strict(),
    z.object({ kind: z.literal("native"), platform, accountRef: planKey, nativeId: z.string().max(200) }).strict(),
    z.object({ kind: z.literal("pending") }).strict(),
    z.object({ kind: z.literal("inline") }).strict(),
  ]),
  copy: z.array(z.object({
    language: z.string().min(2).max(20), primaryText: z.string().max(2200).optional(), headline: z.string().max(255).optional(), description: z.string().max(500).optional(), cta: z.preprocess(v => typeof v === "string" ? canonicalCta(v) : v, z.string().max(40)).optional(),
    headlines: z.array(z.string().max(255)).max(15).optional(), descriptions: z.array(z.string().max(500)).max(5).optional(),
  }).strict()).max(20).default([]),
  files: z.array(z.object({
    role: z.enum(["main", "cover"]).default("main"), kind: z.enum(["image", "video"]),
    mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "video/quicktime"]), name: z.string().max(200).optional(),
    mediaId: z.string().guid().optional(), native: z.object({ platform: z.enum(["meta_ads", "tiktok_ads", "google_ads", "snapchat_ads"]), accountId: z.string().max(128), id: z.string().max(200) }).strict().optional(),
    ratio: z.string().max(20).optional(),
    byteLength: z.number().int().positive().max(500_000_000).optional(),
  }).strict().refine(f => Number(!!f.mediaId) + Number(!!f.native) === 1, "A file is either an imported media (mediaId) or a native media of one account (native).")).max(40).optional(),
  coverCreativeId: planKey.optional(),
  collection: z.object({ productSetId: z.string().regex(/^\d{1,30}$/).optional(), instantExperienceId: z.string().regex(/^\d{1,30}$/).optional(),
    buttonText: z.string().trim().min(1).max(100).optional() }).strict()
    .refine(c => Boolean(c.productSetId) !== Boolean(c.instantExperienceId), "A collection takes a productSetId (the plan builds its Instant Experience) or the instantExperienceId of a published one.").optional(),
  landingUrl: z.string().url().max(4000).optional(), deliveryDate: day.optional(),
  attributes: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/), z.string().trim().min(1).max(100)).optional(),
  status: z.enum(["missing", "linked", "ready", "rejected"]).default("linked"), notes: z.string().max(2000).optional(), provenance,
}).strict();
export const lineBudgetSchema = z.object({
  amount: z.number().nonnegative().finite(), currency: z.string().regex(/^[A-Z]{3}$/),
  period: z.enum(["flight", "monthly", "daily"]).default("flight"), basis: z.enum(["net_media", "gross"]).optional(),
  level: z.enum(["campaign", "adset"]).default("adset"), mode: z.enum(["daily", "lifetime"]).default("daily"),
  pacing: z.enum(["even", "front_loaded", "back_loaded", "weighted"]).default("even"),
  splits: z.array(z.object({ start: day, end: day, amount: z.number().nonnegative() }).strict()).max(60).optional(),
}).strict();
const cellKey = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,23}$/);
const cell = z.object({
  id: cellKey, label: z.string().trim().min(1).max(200), code: z.string().trim().min(1).max(40),
  share: z.number().positive().max(1).optional(),
  audienceIds: z.array(z.string().max(64)).max(20).optional(), creativeIds: z.array(z.string().max(64)).max(50).optional(),
  placements: z.union([z.object({ mode: z.literal("automatic") }).strict(), z.object({ mode: z.literal("manual"), list: z.array(z.enum(placements)).min(1).max(20) }).strict()]).optional(),
  destinationUrl: z.string().url().max(4000).optional(),
}).strict();
export const cellsSchema = z.object({
  kind: z.enum(["ab_test", "conversion_lift", "holdout", "other"]).default("ab_test"),
  split: z.enum(["campaign", "adset"]).default("campaign"),
  list: z.array(cell).min(2).max(10),
}).strict();
export type PlanCells = z.infer<typeof cellsSchema>;
export const lineSchema = z.object({
  id: planKey, sourceKey: z.string().max(100).optional(), label: text(300),
  kind: z.enum(["executable", "envelope"]).default("executable"), parentId: planKey.optional(),
  scope: z.enum(["launch", "track", "external"]).default("launch"), status: z.enum(["planned", "on_hold", "cancelled"]).default("planned"),
  platform: platform.nullable(), platformSubtype: z.string().max(40).optional(), externalChannel: z.string().max(40).optional(),
  brandId: planKey, marketId: planKey, accountRef: planKey.optional(), objectiveId: planKey, campaignKey: planKey,
  buyingType: z.enum(["auction", "reservation"]).default("auction"), automation: z.enum(["manual", "advantage_plus", "smart_plus"]).default("manual"),
  flightId: planKey, start: day.optional(), end: day.nullable().optional(), budget: lineBudgetSchema,
  bid: z.object({ strategy: z.enum(["lowest_cost", "cost_cap", "bid_cap", "min_roas"]), amount: z.number().positive().optional(), roasFloor: z.number().positive().optional() }).strict().default({ strategy: "lowest_cost" }),
  optimizationGoal: z.enum(optimizationGoals),
  destination: z.object({ type: z.enum(["web", "app", "web_and_app", "lead_form", "profile"]), url: z.string().url().max(4000).optional(), urlByLanguage: z.record(z.string(), z.string().url().max(4000)).optional(), appId: z.string().max(200).optional(),
    storeUrl: z.string().url().regex(/^https?:\/\//).max(4000).optional(), appName: z.string().trim().min(1).max(200).optional(),
    formId: z.string().regex(/^\d{1,40}$/).optional() }).strict(),
  audienceIds: z.array(planKey).max(20).default([]),
  placements: z.union([z.object({ mode: z.literal("automatic") }).strict(), z.object({ mode: z.literal("manual"), list: z.array(z.enum(placements)).min(1).max(20) }).strict()]).default({ mode: "automatic" }),
  frequencyCap: z.object({ impressions: z.number().int().min(1).max(90), days: z.number().int().min(1).max(90) }).strict().optional(),
  creativeIds: z.array(planKey).max(50).default([]), kpiTargets: z.array(kpiTarget).max(20).optional(),
  keywords: z.array(z.object({ text: z.string().min(1).max(80), match: z.enum(["broad", "phrase", "exact"]).default("broad"), negative: z.boolean().default(false) }).strict()).max(2000).optional(),
  dependsOn: z.array(z.object({ lineId: planKey, kind: z.enum(["starts_after", "requires_audience", "excludes_audience", "budget_from", "mirror_of", "replaces"]), offsetDays: z.number().int().optional(), note: z.string().max(500).optional() }).strict()).max(20).default([]),
  nameOverrides: z.object({ campaign: z.string().max(300).optional(), adSet: z.string().max(300).optional() }).strict().optional(),
  copyOf: z.object({
    level: z.enum(["campaign", "adset", "ad"]), campaignId: z.string().trim().min(1).max(128),
    adSetIds: z.array(z.string().trim().min(1).max(128)).min(1).max(200).optional(), adIds: z.array(z.string().trim().min(1).max(128)).min(1).max(200).optional(),
    includeAds: z.boolean().default(true),
    found: z.object({ campaigns: z.number().int().min(0), adSets: z.number().int().min(0), ads: z.number().int().min(0), source: z.string().max(400), at: z.string().max(40) }).strict().optional(),
    issue: z.object({ reason: z.string().max(400) }).strict().optional(),
  }).strict().optional(),
  cells: cellsSchema.optional(),
  attributes: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/), z.string().trim().min(1).max(100)).optional(),
  tags: z.array(z.string().max(60)).max(20).default([]), notes: z.string().max(2000).optional(), provenance,
}).strict();
const rule = z.object({
  id: planKey, text: text(2000),
  kind: z.enum(["budget_cap", "allocation", "pacing_tolerance", "kpi_guardrail", "naming_required", "utm_required", "placement_exclusion", "frequency_cap", "country_language", "special_ad_category", "protect", "max_budget_increase", "sign_off", "brand_safety", "guideline", "schedule"]),
  scope: z.object({ marketIds: z.array(planKey).optional(), platforms: z.array(platform).optional(), flightIds: z.array(planKey).optional(), lineIds: z.array(planKey).optional(), objectiveIds: z.array(planKey).optional() }).strict().default({}),
  params: z.record(z.string(), z.unknown()).default({}), enforcement: z.enum(["block", "warn", "monitor"]).default("warn"),
  memoryEntryId: z.string().max(200).optional(), provenance,
}).strict();
export const namingSchema = z.object({
  campaign: z.string().max(300), adSet: z.string().max(300), ad: z.string().max(300),
  separator: z.string().min(1).max(3).default("_"), listSeparator: z.string().max(3).default("+"),
  byPlatform: z.partialRecord(platform, z.object({ campaign: z.string().max(300).optional(), adSet: z.string().max(300).optional(), ad: z.string().max(300).optional() }).strict()).optional(),
  fields: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/), z.object({
    values: z.array(z.string().trim().min(1).max(100)).max(500).optional(),
    aliases: z.record(z.string().max(100), z.string().max(100)).optional(),
    dependsOn: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/).optional(),
    valuesBy: z.record(z.string().max(100), z.array(z.string().trim().min(1).max(100)).max(200)).optional(),
    required: z.boolean().optional(), requiredOn: z.array(platform).max(20).optional(), optional: z.boolean().optional(), maxLength: z.number().int().positive().max(200).optional(), keepSeparator: z.boolean().optional(),
  }).strict()).optional(),
  maxLength: z.number().int().positive().max(1000).optional(),
  case: z.enum(["upper", "lower", "keep"]).default("keep"), asciiOnly: z.boolean().default(false),
  placeholder: z.string().regex(/^[A-Za-z0-9-]{1,10}$/).optional(),
  codes: z.record(z.string(), z.record(z.string(), z.string().max(40))).default({}), custom: z.record(z.string(), z.string().max(100)).default({}),
  enforcement: z.enum(["block", "warn"]).default("warn"), provenance,
}).strict();
const utm = z.object({ mode: z.enum(["static", "dynamic"]).default("static"), params: z.record(z.string(), z.string().max(300)).default({}), case: z.enum(["lower", "keep"]).default("keep"), overwriteExisting: z.boolean().default(false), provenance }).strict();
const entityKind = z.enum(["frame", "brand", "market", "account", "fx", "flight", "objective", "audience", "creative", "line", "rule", "naming", "utm"]);
export const questionSchema = z.object({
  id: planKey, kind: z.enum(["missing", "ambiguous", "conflict", "confirm_inferred", "unsupported", "drift"]),
  entity: z.object({ kind: entityKind, id: z.string().max(100) }).strict(), field: z.string().max(100), message: text(1000),
  options: z.array(z.object({ value: z.unknown(), label: text(300), source: provenanceSource }).strict()).max(10).optional(),
  blocking: z.boolean(), status: z.enum(["open", "answered", "dismissed"]).default("open"),
  answer: z.object({ value: z.unknown(), by: z.string().max(200).optional(), at: z.string().max(40).optional() }).strict().optional(),
  relatedIds: z.array(z.string().max(100)).max(100).optional(), refs: z.array(z.string().max(300)).max(20).optional(), cases: z.array(z.string().max(20)).max(20).optional(),
}).strict();
export const documentSchema = z.object({
  schemaVersion: z.literal(1).default(1), frame: frameSchema,
  brands: z.array(brand).max(50).default([]), markets: z.array(market).min(1).max(100),
  accounts: z.array(accountSchema).max(100).default([]), fx: fx.optional(),
  flights: z.array(flight).min(1).max(100), objectives: z.array(objective).min(1).max(50),
  audiences: z.array(audience).max(200).default([]), creatives: z.array(creativeSchema).max(500).default([]),
  lines: z.array(lineSchema).min(1).max(500), rules: z.array(rule).max(200).default([]),
  naming: namingSchema.optional(), utm: utm.optional(), questions: z.array(questionSchema).max(300).default([]),
}).strict();
export type PlanDocument = z.infer<typeof documentSchema>;
export type PlanLine = PlanDocument["lines"][number];
export type PlanQuestion = z.infer<typeof questionSchema>;
export type PlanNaming = z.infer<typeof namingSchema>;
