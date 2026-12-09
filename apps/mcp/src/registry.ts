import { registerOpenAIAdsReads } from "./sources/openai_ads/tools";
import { registerAmazonReads } from "./sources/amazon_ads/tools";
import { registerGoogleCustomerMatchReads, registerGoogleVideoReads } from "./google-ads-writes";
import { registerAppleReads } from "./sources/apple_ads/tools";
import { registerLinkedInHostedTools } from "./sources/linkedin_ads/hosted-tools";
import { PARAMETER_DESCRIPTIONS } from "./parameter-descriptions";
import { RESULT_SCHEMA, toolAnnotations, type ToolAnnotations } from "./tool-quality";
import { registerRedditTools } from "./sources/reddit_ads/tools";
import { registerBingTools } from "./sources/bing_ads/tools";
import { registerSnapTools } from "./sources/snapchat_ads/tools";
import { registerPinterestWrites } from "./pinterest-writes";

import { registerXAdsReads } from "./sources/x_ads/tools";
import { registerRtbReads } from "./sources/rtb_house/tools";
import { registerAdjustReads } from "./sources/adjust/tools";
import { registerAppsFlyerReads } from "./sources/appsflyer/tools";
import { registerShopifyReads, type ShopifyConfig } from "./sources/shopify/tools";
import { registerTikTokExtendedWrites } from "./tiktok-writes";
import { z } from "zod";
import { zodToJsonSchema } from "./json-schema";
import { registerWrites } from "./writes";
import { registerMetaExtendedWrites } from "./meta-writes";
import type { Env } from "./types";

import { registerGSCTools } from "./sources/search_console/platforms/gsc/tools.js";
import { registerGSCResources } from "./sources/search_console/platforms/gsc/resources.js";
import { registerGA4Tools } from "./sources/ga4/platforms/ga4/tools.js";
import { registerGA4Resources } from "./sources/ga4/platforms/ga4/resources.js";
import { registerGoogleAdsTools } from "./sources/google_ads/platforms/google-ads/tools.js";
import { registerGoogleAdsResources } from "./sources/google_ads/platforms/google-ads/resources.js";
import { registerMetaTools } from "./sources/meta_ads/platforms/meta/tools.js";
import { registerMetaResources } from "./sources/meta_ads/platforms/meta/resources.js";
import { registerTikTokTools } from "./sources/tiktok_ads/platforms/tiktok/tools.js";
import { registerTikTokResources } from "./sources/tiktok_ads/platforms/tiktok/resources.js";
import { registerPinterestTools } from "./sources/pinterest_ads/platforms/pinterest/tools.js";
import { registerPinterestSurfaceTools } from "./sources/pinterest_ads/platforms/pinterest/surface-tools.js";
import { registerPinterestAdPreviewTool } from "./sources/pinterest_ads/platforms/pinterest/ad-preview.js";
import { registerPinterestResources } from "./sources/pinterest_ads/platforms/pinterest/resources.js";

export type ToolShape = Record<string, z.ZodTypeAny>;

export type CollectedResource = {
  name: string;
  uri: string;
  read: () => Promise<unknown>;
};

export type CollectedTool = {
  name: string;
  description: string;
  shape: ToolShape;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
};

class ToolCollector {
  readonly tools: CollectedTool[] = [];

  tool(
    name: string,
    description: string,
    shape: ToolShape,
    handler: (args: Record<string, unknown>) => Promise<unknown>,
  ): void {
    this.tools.push({ name, description, shape, handler });
  }

  readonly resources: CollectedResource[] = [];

  resource(name: string, uri: string, read: () => Promise<unknown>): void {
    this.resources.push({ name, uri, read });
  }
  prompt(): void {}
  registerResource(): void {}
}

export type PlatformKey =
  | "openai_ads"

  | "amazon_ads"
  | "apple_ads"
  | "x_ads"
  | "rtb_house"
  | "adjust"
  | "appsflyer"
  | "shopify"
  | "search_console"
  | "ga4"
  | "google_ads"
  | "meta_ads"
  | "tiktok_ads"
  | "pinterest_ads"
  | "snapchat_ads"
  | "linkedin_ads"
  | "reddit_ads"
  | "bing_ads";

type PlatformSpec = {
  prefix: string;
  accountParam: string;
  register: (server: ToolCollector, config: never) => void;
};

export const PLATFORM_SPECS: Record<PlatformKey, PlatformSpec> = {
  openai_ads: { prefix: "openai_ads_", accountParam: "adAccountId", register: (s, c) => registerOpenAIAdsReads(s, c) },
  linkedin_ads: { prefix:"linkedin_", accountParam:"adAccountId", register:(s,c)=>registerLinkedInHostedTools(s,c) },
  bing_ads: { prefix: "bing_", accountParam: "accountId", register: (s, c) => registerBingTools(s, c) },

  amazon_ads: { prefix: "amazon_ads_", accountParam: "accountId", register: (s, c) => registerAmazonReads(s, c) },
  apple_ads: { prefix: "apple_ads_", accountParam: "adAccountId", register: (s, c) => registerAppleReads(s, c) },
  x_ads: { prefix: "x_ads_", accountParam: "account_id", register: (s, c) => registerXAdsReads(s, c) },
  rtb_house: { prefix: "rtb_house_", accountParam: "advertiserId", register: (s, c) => registerRtbReads(s, c) },
  adjust: { prefix: "adjust_", accountParam: "appToken", register: (s, c) => registerAdjustReads(s, c) },
  appsflyer: { prefix: "appsflyer_", accountParam: "appId", register: (s, c) => registerAppsFlyerReads(s, c) },
  shopify: { prefix: "shopify_", accountParam: "shop", register: (s, c) => registerShopifyReads(s, c as ShopifyConfig) },
  search_console: {
    prefix: "gsc_",
    accountParam: "siteUrl",
    register: (s, c) => {
      registerGSCTools(s as never, c);
      registerGSCResources(s as never);
    },
  },
  ga4: {
    prefix: "ga4_",
    accountParam: "propertyId",
    register: (s, c) => {
      registerGA4Tools(s as never, c);
      registerGA4Resources(s as never);
    },
  },
  google_ads: {
    prefix: "google_ads_",
    accountParam: "customerId",
    register: (s, c) => {
      registerGoogleAdsTools(s as never, c);
      registerGoogleVideoReads(s, c as Record<string, string>);
      registerGoogleCustomerMatchReads(s, c as Record<string, string>);
      registerGoogleAdsResources(s as never);
    },
  },
  meta_ads: {
    prefix: "meta_",
    accountParam: "adAccountId",
    register: (s, c) => {
      registerMetaTools(s as never, c);
      registerMetaExtendedWrites(s, c as Record<string,string>, true);
      registerMetaResources(s as never);
    },
  },
  tiktok_ads: {
    prefix: "tiktok_",
    accountParam: "advertiserId",
    register: (s, c) => {
      registerTikTokTools(s as never, c);
      registerTikTokExtendedWrites(s, c, true);
      registerTikTokResources(s as never);
    },
  },
  reddit_ads: {prefix:"reddit_",accountParam:"adAccountId",register:(s,c)=>registerRedditTools(s,c)},
  snapchat_ads: {prefix:"snapchat_",accountParam:"adAccountId",register:(s,c)=>{registerSnapTools(s,c);s.resource("snapchat-guide","snapchat://guide",async()=>({contents:[{uri:"snapchat://guide",mimeType:"text/plain",text:"Discover all Snapchat tools with get_capabilities(platform=snapchat_ads). Ad squads are ad groups. get_targeting reads configuration; get_insights reads delivery. Creation is PAUSED; writes require confirm:true and a paid plan. Monetary fields are micro currency. Read snapchat_get_write_schema before editing. Test accounts cannot serve ads; zeros are not live performance evidence. Direct uploads 10 MiB; manual multipart video uploads 256 MiB; frozen R2 video uploads 500 MB in checkpointed 8 MiB parts. Always follow uploads with get_media_status ready:true. Gallery supports image/video, Story components and Collection tiles. Call snapchat_get_setup_guide for objective and audience prerequisites; API support does not establish account eligibility. Nested object edits replace the whole object. https://developers.snap.com/marketing-api/Ads-API/"}]}));}},
  pinterest_ads: {
    prefix: "pinterest_",
    accountParam: "adAccountId",
    register: (s, c) => {
      registerPinterestWrites(s, c, true);
      registerPinterestTools(s as never, c);
      registerPinterestSurfaceTools(s as never, c);
      registerPinterestAdPreviewTool(s as never, c);
      registerPinterestResources(s as never);
    },
  },
};

export const UNANNOUNCED_PLATFORMS: ReadonlySet<PlatformKey> = new Set<PlatformKey>(["shopify"]);
export const ANNOUNCED_PLATFORM_KEYS = (Object.keys(PLATFORM_SPECS) as PlatformKey[]).filter((key) => !UNANNOUNCED_PLATFORMS.has(key));

const ROUTES = (Object.entries(PLATFORM_SPECS) as [PlatformKey, PlatformSpec][]).sort(
  (a, b) => b[1].prefix.length - a[1].prefix.length,
);

export function platformOf(toolName: string): PlatformKey | null {
  for (const [key, spec] of ROUTES) {
    if (toolName.startsWith(spec.prefix)) return key;
  }
  return null;
}

export function collectAll(platform: PlatformKey, config: unknown, env?: Env) {
  const collector = new ToolCollector();
  PLATFORM_SPECS[platform].register(collector, config as never);
  registerWrites(collector, platform, config, (env ?? {}) as Env);
  return { tools: collector.tools, resources: collector.resources };
}

export function collect(platform: PlatformKey, config: unknown, env?: Env): CollectedTool[] {
  return collectAll(platform, config, env).tools;
}

export function writeToolNames(platform: PlatformKey): string[] {
  const collector = new ToolCollector();
  registerWrites(collector, platform, PLACEHOLDER[platform], {} as Env);
  return collector.tools.map((t) => t.name);
}

export function resourcesOf(platform: PlatformKey): CollectedResource[] {
  return collectAll(platform, PLACEHOLDER[platform], {} as Env).resources;
}

const PLACEHOLDER: Record<PlatformKey, unknown> = {
  openai_ads: { accessToken: "x", verifiedAccountId: "adacct_placeholder", allowedAccountIds: [] },
  linkedin_ads: {accessToken:"x",allowedAccountIds:[],jobSigningKey:"x".repeat(64)},

  amazon_ads: { accessToken: "x", clientId: "x", allowedAccountIds: [] },
  apple_ads: { accessToken: "x" },
  x_ads: { accessToken: "x", allowedAccountIds: [], scope: "ads.read ads.write offline.access" },
  rtb_house: { accessToken: "x" },
  adjust: { accessToken: "x", allowedAppTokens: [], environment: "production" },
  appsflyer: { accessToken: "x", allowedAppIds: [] },
  shopify: { shop: "example.myshopify.com", accessToken: "x" },
  search_console: { clientId: "x", clientSecret: "x", refreshToken: "x" },
  ga4: { clientId: "x", clientSecret: "x", refreshToken: "x" },
  google_ads: {
    developerToken: "x",
    clientId: "x",
    clientSecret: "x",
    refreshToken: "x",
  },
  meta_ads: { accessToken: "x" },
  tiktok_ads: { accessToken: "x" },
  pinterest_ads: { accessToken: "x" },
  snapchat_ads: { accessToken: "x" },
  reddit_ads: { accessToken: "x" },
  bing_ads: { accessToken: "x", environment: "sandbox", identityProvider: "Google", allowedAccounts: {} },
};

export type ToolDescriptor = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  platform: PlatformKey;
  write: boolean;
  annotations: ToolAnnotations;
  outputSchema: typeof RESULT_SCHEMA;
};

export function withDefaults(shape: ToolShape | undefined, args: Record<string, unknown>): Record<string, unknown> {
  const out = {...args};
  for (const [key, field] of Object.entries(shape ?? {})) {
    if (out[key] !== undefined) continue;
    const parsed = field.safeParse(undefined);
    if (parsed.success && parsed.data !== undefined) out[key] = parsed.data;
  }
  return out;
}

export function validateNativeArguments(name: string, args: Record<string, unknown>): void {
  parseNativeArguments(name, args);
}

const nativeValidators = new Map<string, z.ZodType<Record<string, unknown>>>();

export function parseNativeArguments(name: string, args: Record<string, unknown>): Record<string, unknown> {
  let validator = nativeValidators.get(name);
  if (!validator) {
    const platform = platformOf(name);
    const tool = platform && collect(platform, PLACEHOLDER[platform], {} as Env).find(t => t.name === name);
    if (!tool) throw new Error(`Unknown native tool: ${name}.`);
    validator = z.object(tool.shape).strict();
    nativeValidators.set(name, validator);
  }
  return validator.parse(args);
}

let catalogue: ToolDescriptor[] | null = null;
const platformCatalogues = new Map<PlatformKey, ToolDescriptor[]>();

const OPEN_WORLD_FALSE = new Set(["meta_get_campaigns", "meta_get_creative_assets", "meta_get_delivery_diagnostics", "meta_get_insights", "meta_health_check", "meta_list_ad_accounts", "meta_list_ad_images", "meta_list_ad_videos", "meta_rename_ad", "meta_rename_adset", "meta_rename_campaign", "meta_update_adset_budget", "meta_update_adset_schedule", "meta_update_campaign_budget"]);

function platformTools(key: PlatformKey): ToolDescriptor[] {
  const known = platformCatalogues.get(key);
  if (known) return known;
  const writes = new Set(writeToolNames(key));
  const out = collect(key, PLACEHOLDER[key], {} as Env).map((t): ToolDescriptor => {
    let schema: Record<string, unknown> | undefined;
    return {
      name: t.name,
      description: t.description,
      get inputSchema() {
        return (schema ??= toJsonSchema(t.shape));
      },
      platform: key,
      write: writes.has(t.name),
      annotations: { ...toolAnnotations(writes.has(t.name)), ...(key === "meta_ads" && OPEN_WORLD_FALSE.has(t.name) ? { openWorldHint: false } : {}) },
      outputSchema: RESULT_SCHEMA,
    };
  });
  platformCatalogues.set(key, out);
  return out;
}

export function allTools(): ToolDescriptor[] {
  if (catalogue) return catalogue;
  catalogue = (Object.keys(PLATFORM_SPECS) as PlatformKey[]).flatMap(platformTools).sort((a, b) => a.name.localeCompare(b.name));
  return catalogue;
}

export function platformToolsOf(platforms: Iterable<PlatformKey>): ToolDescriptor[] {
  return [...new Set(platforms)].filter((key) => Object.hasOwn(PLATFORM_SPECS, key)).flatMap(platformTools).sort((a, b) => a.name.localeCompare(b.name));
}

export function toolDescriptor(name: string): ToolDescriptor | undefined {
  const platform = platformOf(name);
  return platform ? platformTools(platform).find((t) => t.name === name) : undefined;
}

function unwrapOptional(schema: Record<string, unknown>): Record<string, unknown> {
  const variants = schema.anyOf;
  if (!Array.isArray(variants) || variants.length !== 2) return schema;
  const [first, second] = variants as Record<string, unknown>[];
  const isUndefined = (v: Record<string, unknown>) =>
    v && typeof v === "object" && "not" in v && Object.keys(v.not as object).length === 0;
  const inner = isUndefined(first) ? second : isUndefined(second) ? first : null;
  if (!inner) return schema;
  const { anyOf: _drop, ...rest } = schema;
  return { ...inner, ...rest };
}

function withoutTuples(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutTuples);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) out[key] = withoutTuples(value);
  if (Array.isArray(out.items)) out.items = (out.items as unknown[]).length === 1 ? (out.items as unknown[])[0] : { anyOf: out.items };
  return out;
}

function toJsonSchema(shape: ToolShape): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [key, validator] of Object.entries(shape)) {
    const schema = zodToJsonSchema(validator, { $refStrategy: "none" }) as Record<string, unknown>;
    delete schema.$schema;
    const property = withoutTuples(unwrapOptional(schema)) as Record<string, unknown>;
    if (!property.description && PARAMETER_DESCRIPTIONS[key]) property.description = PARAMETER_DESCRIPTIONS[key];
    properties[key] = property;
    if (!validator.isOptional()) required.push(key);
  }
  return required.length > 0
    ? { type: "object", properties, required }
    : { type: "object", properties };
}
