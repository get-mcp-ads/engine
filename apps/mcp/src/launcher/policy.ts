import { validatePinterestLaunchStep } from "./pinterest";
import { validateSnapLaunchStep } from "./snapchat";
import { validateOpenAILaunchStep } from "./openai-ads";
import { validateTikTokLaunchStep } from "./tiktok";
import { validateCreativeGroups } from "./creative-groups";
import { validateContract } from "./contract";
import { allTools, PLATFORM_SPECS, validateNativeArguments, type PlatformKey } from "../registry";
import type { Env } from "../types";
import { platforms, type LaunchPlan, type Step, type Target } from "./schema";
import { recipes } from "./recipes";
import { validateDemandGen } from "./google-demand-gen";
import { normalizeGooglePlan } from "../google-ads-writes";
import { validateRetiredPlacements, validateStructureLimits } from "./limits";
import { REFERENCE_RULES, RESULT_EXAMPLES, resultExample } from "./result-examples";

const allowed: Record<typeof platforms[number], RegExp> = {
  openai_ads: /^openai_ads_(create_(campaign|ad_group|ad)|update_(campaign|ad_group|ad)|pause_(campaign|ad_group|ad)|activate_(campaign|ad_group|ad)|upload_image(?:_url)?)$/,
  meta_ads: /^meta_(create_(campaign|adset|adcreative|ad|lead_form|instant_experience(?:_element)?|page_backed_instagram_account)|upload_page_photo|duplicate_adset|copy_(campaign|ad)|upload_ad_(image|video)|rename_(campaign|adset|ad)|update_(campaign_(budget|status)|adset_(budget|configuration|schedule|status)|ad_(creative|status)))$/,
  tiktok_ads: /^tiktok_(create_(custom_identity|cta_portfolio|campaign|campaign_advanced|adgroup|ads|smart_creative_ads|smart_plus_(campaign|adgroup|ad))|upload_(ad_(image|video)|music)|rename_(campaign|adgroup|ad)|update_(campaign_(budget|configuration|status)|adgroup_(budget|configuration|status)|ads|ad_status|smart_plus_(campaign|adgroup|ad|campaign_status|adgroup_status|ad_status|material_status)))$/,
  google_ads: /^google_ads_(apply_plan|upload_video|create_campaign|rename_campaign|update_(campaign_(budget|schedule|status)|adgroup_(bid|status)))$/,
  pinterest_ads: /^pinterest_(create_(campaign|adgroup|pin|ad|collection_ad|keywords)|prepare_video_upload|upload_video|register_media|update_(campaign_(budget|configuration|status)|adgroup_(budget|configuration|status)|ad|ad_status|pin))$/,
  snapchat_ads: /^snapchat_(create_(campaign|adsquad|creative|creative_element|interaction_zone|media|ad|lead_generation_form)|upload_frozen_image|prepare_frozen_upload|upload_frozen_part|finalize_frozen_upload|init_media_upload|upload_media|upload_media_part|finalize_media_upload|update_(campaign|adsquad|creative|ad|status))$/,
  linkedin_ads: /^linkedin_(create_(campaign_group|campaign|media_ad|text_ad)|duplicate_ad|initialize_upload|upload_part|upload_thumbnail|finalize_upload|update_(entity|media))$/,
  reddit_ads: /^reddit_(create_(campaign|ad_group|post|ad|lead_form)|upload_creative_assets|update_(campaign|ad_group|post|ad|asset))$/,
  bing_ads: /^bing_(create_(campaign|ad_group|ad|asset_group|keyword|ad_extension)|upload_image|import_video|add_(campaign|ad_group)_targeting|add_negative_keywords|associate_ad_extension|update_(campaign|ad_group|ad|keyword|video|campaign_targeting|ad_group_targeting))$/,
  amazon_ads: /^amazon_ads_(prepare_asset_upload|upload_asset_bytes|register_uploaded_asset|(?:create|update)_(?:sb_(?:campaign|ad_group|ad_(?:auto_collection|brand_video|manual_collection|product_collection|product_collection_extended|store_spotlight|video)|ad|keyword|target|ad_creative_(?:auto_collection|brand_video|manual_collection|product_collection|product_collection_extended|store_spotlight|video))|sd_(?:campaign|ad_group|creative|product_ad|target)|campaign|campaign_budget|campaign_status|ad_group|keyword|target))$/,
  apple_ads: /^apple_ads_(create|update)_(campaign|adgroup|keyword)$/,
  x_ads: /^x_ads_(create_(campaign|line_item|ad_post|card|media_library_item)|upload_media|promote_post|add_targeting_criterion|update_(campaign|line_item)|activate_(campaign|line_item))$/,
  rtb_house: /^rtb_house_update_campaign_status$/,
};
const mediaReads = /(?:media|video|image|asset|post_job|write_context|write_schema|adcreative)/;
const FILE_EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "audio/mpeg": "mp3" };
export function launchMediaFileUrl(url: string, asset: { id: string; mimeType: string }) {
  const extension = FILE_EXTENSIONS[asset.mimeType];
  return extension ? `${url}/${asset.id}.${extension}` : url;
}
export const normalAccount = (id: string) => id.trim().replace(/^(act_|customers\/)/, "").replace(/-/g, "");
export function testAccountAllowed(target: Target, env: Env) {
  if (env.LAUNCHER_MODE === "production") return true;
  try {
    const list = JSON.parse(env.LAUNCHER_TEST_ACCOUNTS ?? "{}");
    return Array.isArray(list[target.platform]) && list[target.platform].some((id: unknown) => typeof id === "string" && normalAccount(id) === normalAccount(target.accountId));
  } catch { return false; }
}
export function tiktokStandardTestAllowed(target: Target, env: Env) {
  if (target.platform !== "tiktok_ads" || !testAccountAllowed(target, { ...env, LAUNCHER_MODE: "sandbox" })) return false;
  try {
    const ids = JSON.parse(env.LAUNCHER_TIKTOK_STANDARD_TEST_ACCOUNTS ?? "[]");
    return Array.isArray(ids) && ids.some(id => typeof id === "string" && normalAccount(id) === normalAccount(target.accountId));
  } catch { return false; }
}
export function googleStandardTestAllowed(target: Target, env: Env) {
  if (target.platform !== "google_ads" || !testAccountAllowed(target, { ...env, LAUNCHER_MODE: "sandbox" })) return false;
  try {
    const ids = JSON.parse(env.LAUNCHER_GOOGLE_STANDARD_TEST_ACCOUNTS ?? "[]");
    return Array.isArray(ids) && ids.some(id => typeof id === "string" && normalAccount(id) === normalAccount(target.accountId));
  } catch { return false; }
}
export function pinterestStandardTestAllowed(target: Target, env: Env) {
  if (target.platform !== "pinterest_ads" || !testAccountAllowed(target, { ...env, LAUNCHER_MODE: "sandbox" })) return false;
  try {
    const ids = JSON.parse(env.LAUNCHER_PINTEREST_STANDARD_TEST_ACCOUNTS ?? "[]");
    return Array.isArray(ids) && ids.some(id => typeof id === "string" && normalAccount(id) === normalAccount(target.accountId));
  } catch { return false; }
}
export function allowedTools(platform: Target["platform"]) {
  return allTools().filter(t => t.platform === platform && (t.write ? allowed[platform].test(t.name) : mediaReads.test(t.name)
    || platform === 'tiktok_ads' && t.name === 'tiktok_get_carousel_music'
    || platform === 'openai_ads' && /^openai_ads_get_(write_context|feeds|feed_settings|feed_products|conversion_settings)$/.test(t.name)));
}
export const restrictions: Partial<Record<Target["platform"], string>> = {
  openai_ads: "Native chat_card images and product_ad_template catalog ads. Read write context before creation; conversion goals, ingested catalog products and existing business-agent IDs require native eligibility. Business agents and hotel feeds cannot be provisioned by these campaign endpoints. Video and carousel are not documented creative types.",
  google_ads: "Prioritize DEMAND_GEN image, carousel and video. Google API cannot create VIDEO campaigns. Demand Gen needs a non-shared budget; use one atomic apply_plan with negative temporary IDs. Raw videos must finish processing before use. Standard Shopping/feed-only ads are excluded.",
  tiktok_ads: "Classic and Smart+ have separate tools. Spark Ads require an authorized identity/post. Placement/objective/format eligibility depends on the advertiser. Upload filenames must be unique in the advertiser: use a stable upload UUID suffix or reuse a verified account-owned medium. Business ad names remain separate. Do not infer video readiness from upload acceptance.",
  meta_ads: "Images, video, carousel, flexible, authorized existing posts and collections with explicit cover media. Partnership ads name the other partner (facebook_branded_content / instagram_branded_content); a creator media needs object_id plus its ID or ad code. Catalog-only/template-only ads are excluded. Page/Instagram identity and ad-account asset access are required.",
  linkedin_ads: "Current connector creates text, image and video ads; video and image ads carry a headline, a call-to-action button and its landing page, and a video can carry a custom thumbnail. Writes require a selected authorized account and native account/organization permissions. Creations remain DRAFT; activation is a separate explicit phase (linkedin_update_entity: status ACTIVE on the campaign group and campaign, intendedStatus ACTIVE on each ad), and an activated ad serves after LinkedIn review. Unsupported formats must be reported explicitly, never silently converted.",
  apple_ads: "Search-results campaign/ad-group/keyword creation uses an eligible App Store app. Arbitrary uploaded image/video creatives are not supported by the current connector; do not claim they were launched.",
  x_ads: "Campaigns, line items, targeting, promoted-only posts, website cards and carousels, existing posts. Raw media upload, then library registration. App, lead and multi-destination cards are unavailable.",
  rtb_house: "Current API connector supports campaign pause/activation only. New campaign/creative creation is unavailable; return this restriction instead of fabricating a launch.",
  amazon_ads: "Use Sponsored Brands custom image/video/collection and Sponsored Display custom creatives. Product-only Sponsored Products are excluded. Upload/register media before referencing native asset IDs. Eligibility varies by profile.",
};

const forbidden = /^(?:__proto__|prototype|constructor|access_?token|refresh_?token|authorization|developer_?token|client_?secret)$/i;
const referenceField = /(?:[Ii]d|[Ii]ds|_id|_ids|[Hh]ash|[Tt]oken|[Rr]eceipts?|[Rr]esource[Nn]ame|^asset$|^image$|^video$|^media$|^campaign$|^adGroup$|^ad$|^creative$|^logoImage$|^marketingImages$|^squareMarketingImages$|^portraitMarketingImages$|^logoImages$|^youtubeVideoId$|ImageAsset|^assetGroup$|^audience$|^sharedSet$|^biddingStrategy$|^media_keys?$|^poster_media_key$|^card_uri$|^web_uri$|^BusinessLogo$|^child_elements$)$/;
type Reference = { $ref: string; sample: string | number | boolean | string[] };
function reference(value: Record<string, unknown>): Reference {
  if (Object.keys(value).sort().join() !== "$ref,sample" || typeof value.$ref !== "string" ||
      !(typeof value.sample === "string" || typeof value.sample === "number" || typeof value.sample === "boolean" || Array.isArray(value.sample) && value.sample.every(x => typeof x === "string")))
    throw new Error("A reference needs only $ref and a scalar (or string-array) sample for native schema validation.");
  return value as Reference;
}
export function pointer(root: unknown, path: string): unknown {
  if (!path.startsWith("/")) throw new Error("Use an absolute JSON pointer.");
  let value: unknown = root;
  for (const token of path.slice(1).split("/")) {
    const key = token.replace(/~1/g, "/").replace(/~0/g, "~");
    if (forbidden.test(key) || !value || typeof value !== "object") throw new Error(`Missing result at ${path}.`);
    if (key === "*") {
      const entries = Object.values(value); if (entries.length !== 1) throw new Error(`Wildcard at ${path} requires exactly one result.`); value = entries[0];
    } else {
      if (!Object.hasOwn(value, key)) throw new Error(`Missing result at ${path}.`);
      value = (value as Record<string, unknown>)[key];
    }
  }
  if (value === null || value === undefined) throw new Error(`Empty result at ${path}.`);
  return value;
}
export function resolveArguments(step: Step, target: Target, plan: LaunchPlan, results?: Record<string, unknown>, assetUrls?: Record<string, string>): Record<string, unknown> {
  function walk(value: unknown, field = "", depth = 0): unknown {
    if (depth > 30) throw new Error("Arguments are too deeply nested.");
    if (Array.isArray(value)) return value.map(v => walk(v, field, depth + 1));
    if (!value || typeof value !== "object") return value;
    const obj = value as Record<string, unknown>;
    if ("$ref" in obj) {
      const ref = reference(obj), [id, path, extra] = ref.$ref.split("#");
      const index = target.steps.findIndex(s => s.id === step.id), source = target.steps.findIndex(s => s.id === id);
      const canvasLink = field === "link" && path === "/verification/canvas_link" && target.steps[source]?.tool === "meta_create_instant_experience";
      if (!referenceField.test(field) && !canvasLink || /account|customer|advertiser|currency/i.test(field)) throw new Error(`References cannot change ${field}. Only generated entity/media identifiers may be bound.`);
      if (extra !== undefined || !path?.startsWith("/") || source < 0 || source >= index || step.phase !== "activate" && target.steps[source].phase === "activate")
        throw new Error("References must point to an earlier step of the same target, outside activation for build steps.");
      if (!results) {
        const example = RESULT_EXAMPLES[target.steps[source].tool];
        const resolves = (p: string) => { try { pointer(example?.result, p); return true; } catch { return false; } };
        if (example?.result && !resolves(path)) {
          const fixed = path.startsWith("/result/") && resolves(path.slice("/result".length)) ? path.slice("/result".length) : resolves(`/result${path}`) ? `/result${path}` : null;
          if (fixed) throw new Error(`${ref.$ref} does not match what ${target.steps[source].tool} returns: use ${id}#${fixed}.`);
        }
        return ref.sample;
      }
      const resolved = pointer(results[id], path);
      if (typeof resolved !== typeof ref.sample || Array.isArray(resolved) !== Array.isArray(ref.sample) || Array.isArray(resolved) && !resolved.every(v => typeof v === "string"))
        throw new Error(`Result type differs from the reviewed reference ${ref.$ref}.`);
      return resolved;
    }
    if ("$asset" in obj) {
      const asset = plan.assets.find(a => a.id === obj.$asset);
      if (!asset || !asset.bytesBase64 && !asset.mediaId && !asset.native) throw new Error(`Missing imported asset ${String(obj.$asset)}.`);
      if (Object.keys(obj).sort().join() !== "$asset,field") throw new Error("An asset binding needs only $asset and field.");
      if (asset.native) {
        const native = asset.native;
        if (obj.field !== 'nativeId' || native.platform !== target.platform || normalAccount(native.accountId) !== normalAccount(target.accountId)) throw new Error('Native media can only be bound as nativeId in the same advertising account. Other destinations need the original.');
        const expected = target.platform === 'snapchat_ads' ? /^(top_snap_media_id|button_overlay_media_id|preview_media_id|logo_media_id|banner_media_id|icon_media_id)$/
          : target.platform === 'meta_ads' ? native.kind === 'image' ? /^(image_hash|hash)$/ : /^(video_id|videoId)$/
          : target.platform === 'tiktok_ads' ? native.kind === 'image' ? /^(image_ids|image_id|web_uri)$/ : /^video_id$/
          : /^(asset|marketingImageAsset|squareMarketingImageAsset|portraitMarketingImageAsset|logoImageAsset)$/;
        if (!expected.test(field)) throw new Error('A native media ID may only populate its matching native creative media field.');
        return target.platform === 'google_ads' ? `customers/${normalAccount(target.accountId)}/assets/${native.id}` : native.id;
      }
      if (obj.field === "url" && /^(url|fileUrl|video_url|source_url|sourceUrl|image_url|cover_image_url|VideoUrl|SourceUrl|imageUrl|videoUrl|mediaUrl)$/.test(field)) {
        if (!results) return "https://media.invalid/frozen/" + asset.id;
        if (!assetUrls?.[asset.id]) throw new Error("Frozen media URLs require a configured signing key and public MCP origin.");
        return target.platform === "bing_ads" ? launchMediaFileUrl(assetUrls[asset.id], asset) : assetUrls[asset.id];
      }
      if (!["bytesBase64", "base64", "fileBase64", "data", "image_data", "cover_image_data", "media_base64"].includes(field) || obj.field !== "bytesBase64")
        throw new Error("Asset bindings supply frozen bytes or a signed URL only into a native media field.");
      if (asset.mediaId && !asset.bytesBase64) {
        if (results) throw new Error("Stored binary media must be loaded for this step before execution.");
        const limit = asset.mimeType.startsWith("image/") ? 5 * 1024 * 1024 : 16 * 1024 * 1024;
        if ((asset.frozen?.byteLength ?? 0) > limit) throw new Error("This binary media tool requires a smaller file. Use a supported URL upload before approval.");
        return "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0bUAAAAASUVORK5CYII=";
      }
      return asset.bytesBase64;
    }
    return Object.fromEntries(Object.entries(obj).map(([key, v]) => {
      if (forbidden.test(key)) throw new Error(`Forbidden argument field: ${key}.`);
      return [key, walk(v, key, depth + 1)];
    }));
  }
  const args = walk(step.arguments) as Record<string, unknown>;
  const accountParam = PLATFORM_SPECS[target.platform].accountParam;
  if (accountParam in args && args[accountParam] !== target.accountId) throw new Error("The step account differs from its target.");
  for (const key of ["confirm", "validateOnly", "expectedPlanHash", "previewToken", "expectedSnapshot"]) if (key in args) throw new Error(`The Launcher controls ${key}; omit it from native arguments.`);
  return { ...args, [accountParam]: target.accountId };
}

function inspect(value: unknown, visit: (key: string, value: unknown) => void) {
  if (!value || typeof value !== "object") return;
  for (const [key, v] of Object.entries(value)) { visit(key, v); inspect(v, visit); }
}
const deliveryField = /^(status|state|entity_?status|operation_?status|configured_?status|intended_?status|status_?option|isActive|enabled|activate|active)$/i;
const catalogField = /template_data|product_set_id|catalog_?id|shoppingSetting|listingGroup|product_group_id|productGroupId|productCatalogId|demandGenProductAd|shoppingProductAd|shoppingSmartAd|dynamicProductAd/i;
const coverField = /heroPinId|collections_hero_pin_id|image_hash|imageAsset|videoAsset|video_id|videoId|imageId|image_id|mediaId|media_id|videoAssetIds|image_url|imageUrl|bytesBase64/;
function validateActivation(step: Step, args: Record<string, unknown>) {
  let enables = /_activate_/.test(step.tool);
  function field(key: string, value: unknown) {
    if (deliveryField.test(key)) {
      if (!(value === true || typeof value === "string" && /^(ACTIVE|ENABLED|ENABLE|RUNNING|SERVING)$/i.test(value))) throw new Error("Activation steps must explicitly enable delivery.");
      enables = true; return;
    }
    if (referenceField.test(key) || /^(currency|currencyCode|kind|entityType|campaignType|testAccountOnly|expectedStatus)$/.test(key)) return;
    if (key === "updateMask" && value === "status") return;
    if (["configuration", "fields", "payload", "data", "operations", "update"].includes(key) && value && typeof value === "object") {
      for (const object of Array.isArray(value) ? value : [value]) for (const [k, v] of Object.entries(object)) field(k, v);
      return;
    }
    throw new Error(`Activation may change delivery status only, not ${key}. Put other changes in the build phase.`);
  }
  for (const [key, value] of Object.entries(args)) field(key, value);
  if (!enables) throw new Error("An activation step must explicitly enable delivery.");
}
function validateAudioBindings(plan: LaunchPlan, target: Target, step: Step) {
  const bound: { id: string; field: unknown }[] = [];
  (function visit(value: unknown) {
    if (!value || typeof value !== "object") return;
    const v = value as Record<string, unknown>;
    if (typeof v.$asset === "string") { bound.push({ id: v.$asset, field: v.field }); return; }
    Object.values(v).forEach(visit);
  })(step.arguments);
  const audio = (id: string) => Boolean(plan.assets.find(a => a.id === id)?.mimeType.startsWith("audio/"));
  if (target.platform === "tiktok_ads" && step.tool === "tiktok_upload_music") {
    const bytes = step.arguments.bytesBase64 as Record<string, unknown> | undefined;
    if (bound.length !== 1 || bytes?.$asset !== bound[0].id || bytes.field !== "bytesBase64" || !audio(bound[0].id))
      throw new Error("tiktok_upload_music uploads one MP3 asset of the proposal: bytesBase64 {$asset: <mp3 asset>, field: 'bytesBase64'}.");
  } else if (bound.some(b => audio(b.id)))
    throw new Error("An MP3 asset is the advertiser's music. Upload it with tiktok_upload_music, then set that step's /media/id as the TikTok ad's music_id (Smart+: music_info.music_id).");
}
export function validatePlan(plan: LaunchPlan) {
  validateContract(plan);
  validateCreativeGroups(plan);
  if (new Set(plan.targets.map(t => t.id)).size !== plan.targets.length || new Set(plan.assets.map(a => a.id)).size !== plan.assets.length) throw new Error("Target and asset IDs must be unique.");
  if (plan.intent === "activate" && !plan.activate) throw new Error("An activation proposal requires activate=true.");
  if (plan.intent === "pause" && plan.activate) throw new Error("A pause proposal cannot activate anything.");
  validateStructureLimits(plan);
  validateRetiredPlacements(plan);
  for (const target of plan.targets) {
    let targetCatalog = false, targetCover = false;
    if (new Set(target.steps.map(s => s.id)).size !== target.steps.length) throw new Error("Step IDs must be unique within a target.");
    const activation = target.steps.filter(s => s.phase === "activate");
    if (plan.intent === "create" && target.formats.some(f => !recipes[target.platform].formats.includes(f))) throw new Error(`The ${target.platform} connector does not create one of these formats. ${recipes[target.platform].limitation ?? "Read get_launcher_options for supported formats."}`);
    if (target.platform === "linkedin_ads" && activation.some(s => s.tool !== "linkedin_update_entity")) throw new Error("LinkedIn activation uses linkedin_update_entity only: status ACTIVE on the campaign group and campaign, intendedStatus ACTIVE on each ad.");
    if (plan.activate && !activation.length) throw new Error("Enabling activation requires explicit activation steps for every target.");
    if (plan.intent === "create" && target.platform === "rtb_house") throw new Error(restrictions.rtb_house);
    for (const step of target.steps) {
      if (/^(meta_upload_ad_video|tiktok_upload_ad_video|google_ads_upload_video)$/.test(step.tool)) {
        const next = target.steps[target.steps.indexOf(step) + 1];
        const checkTool = target.platform === "meta_ads" ? "meta_get_uploaded_video" : target.platform === "tiktok_ads" ? "tiktok_get_uploaded_video" : "google_ads_get_video_upload";
        const field = target.platform === "google_ads" ? "uploadId" : "videoId";
        const binding = next?.arguments[field] as Record<string, unknown> | undefined;
        if (next?.phase !== "check" || next.tool !== checkTool || typeof binding?.$ref !== "string" || !binding.$ref.startsWith(step.id + "#"))
          throw new Error(`Follow ${step.tool} with an account-scoped ${checkTool} readiness check bound to that exact upload.`);
        if (next.ready?.path !== (target.platform === "google_ads" ? "/state" : "/ready") || next.ready.equals !== (target.platform === "google_ads" ? "PROCESSED" : true)) throw new Error("The readiness condition must require successful native media processing.");
      }
      if (step.tool === "x_ads_upload_media" && /^(video\/mp4|image\/gif)$/.test(String(step.arguments.media_type))) {
        const next = target.steps[target.steps.indexOf(step) + 1];
        const binding = next?.arguments.media_id as Record<string, unknown> | undefined;
        if (next?.phase !== "check" || next.tool !== "x_ads_get_media_upload_status" || binding?.$ref !== step.id + "#/data/id" || next.ready?.path !== "/ready" || next.ready.equals !== true)
          throw new Error("Follow every X video or GIF upload with x_ads_get_media_upload_status ready:true bound to that exact upload (#/data/id).");
      }
      if (/^snapchat_(upload_media|upload_frozen_image|finalize_media_upload|finalize_frozen_upload)$/.test(step.tool)) {
        const next = target.steps[target.steps.indexOf(step) + 1];
        const binding = next?.arguments.mediaId as Record<string, unknown> | undefined;
        if (next?.phase !== 'check' || next.tool !== 'snapchat_get_media_status' || typeof binding?.$ref !== 'string' || binding.$ref !== step.id + (/frozen/.test(step.tool) ? '#/result/mediaId' : '#/mediaId') || next.ready?.path !== '/ready' || next.ready.equals !== true)
          throw new Error('Follow every completed Snapchat upload with snapchat_get_media_status ready:true bound to that exact upload.');
      }
      const tool = allowedTools(target.platform).find(t => t.name === step.tool);
      if (!tool) throw new Error(`${step.tool} is outside the ${target.platform} Launcher surface.`);
      validateAudioBindings(plan, target, step);
      if (step.phase === "check" ? tool.write || !step.ready : !tool.write || Boolean(step.ready)) throw new Error("Readiness checks must use a read-only media tool and a ready condition. Other steps must be writes.");
      if (step.phase !== "activate" && /_activate_/.test(step.tool)) throw new Error("Activation tools belong only in the approved activation phase.");
      if (step.phase === "activate" && /_(create|upload|duplicate|register|prepare|initialize|finalize|promote|add)_/.test(step.tool)) throw new Error("Activation steps may only change delivery status on existing entities.");
      const args = resolveArguments(step, target, plan);
      if (step.phase === "activate") validateActivation(step, args);
      if (target.platform === "pinterest_ads") validatePinterestLaunchStep(target, step, args);
      if (target.platform === "snapchat_ads") validateSnapLaunchStep(target, step, args, plan);
      if (target.platform === "openai_ads") validateOpenAILaunchStep(target, step, args);
      if (target.platform === "tiktok_ads") validateTikTokLaunchStep(target, step, args);
      if (args.performancePlusUnderPausedCampaign === true && (target.platform !== 'pinterest_ads' || step.tool !== 'pinterest_create_adgroup' || plan.activate)) throw new Error('The Performance+ paused-parent exception cannot be combined with campaign activation or another operation.');
      if (step.tool === "pinterest_create_pin" && (args.configuration as Record<string, unknown>)?.is_removable !== true) throw new Error("Launcher Pins must set is_removable:true to remain ad-only, without an organic publication.");
      let catalog = false, cover = false;
      inspect(args, (key, value) => {
        if (/^(currency|currencyCode)$/.test(key) && value !== target.currency) throw new Error("Native currency must match the displayed target currency.");
        if (deliveryField.test(key) &&
            (value === true || typeof value === "string" && /^(ACTIVE|ENABLED|ENABLE|RUNNING|SERVING)$/i.test(value)) && step.phase !== "activate") throw new Error("Activation must be an explicit final phase. Creation is paused by default.");
        const purchaseEvent = target.platform === "tiktok_ads" && key === "optimization_event" && value === "SHOPPING";
        if (catalogField.test(key) || !purchaseEvent && typeof value === "string" && /^(DPA|DYNAMIC_PRODUCT_AD|CATALOG_SALES|SHOPPING|CATALOG)$/.test(value)) catalog = true;
        if (typeof value === "string" && /^(DPA|DYNAMIC_PRODUCT_AD)$/.test(value)) throw new Error("DPA ad formats are excluded. Use an explicit image/video collection creative.");
        if (/^(demandGenProductAd|shoppingProductAd|shoppingSmartAd|dynamicProductAd)$/i.test(key)) throw new Error("Catalog-only/DPA ad formats are excluded, including alongside a separate image ad.");
        if (/^(status|state|entity_?status|configured_?status|intended_?status)$/i.test(key) && typeof value === "string" && /^(REMOVED|DELETED|ARCHIVED)$/.test(value)) throw new Error("Deletion and archiving are outside the Launcher surface.");
        if (coverField.test(key) && Boolean(value)) cover = true;
      });
      if (/creative|create_collection_ad|create_ads|create_ad$|create_smart_plus_ad$|apply_plan|create_pin|create_post|sb_ad/.test(step.tool)) targetCatalog ||= catalog;
      if (catalog && /creative|create_collection_ad|create_ads|create_smart_plus_ad$|create_pin|create_post|sb_ad/.test(step.tool) && !cover)
        throw new Error("Every catalog collection creative requires its own explicit cover image/video. Another ad's cover does not satisfy this requirement.");
      inspect(args, (key, value) => {
        if (!["creatives", "creative_list"].includes(key) || !Array.isArray(value)) return;
        for (const creative of value) {
          let hasCatalog = false, hasCover = false;
          inspect(creative, (field, v) => { if (catalogField.test(field) || v === "CATALOG") hasCatalog = true; if (coverField.test(field) && v) hasCover = true; });
          if (hasCatalog && !hasCover) throw new Error("Each collection creative in a batch requires its own explicit image/video cover.");
        }
      });
      if (/creative|create_collection_ad|create_ads|create_ad$|apply_plan|create_pin|create_post|sb_ad/.test(step.tool)) targetCover ||= cover;
      if (step.tool === "google_ads_apply_plan") {
        const operations = args.operations as Record<string, unknown>[];
        normalizeGooglePlan(normalAccount(target.accountId), operations);
        validateDemandGen(operations);
        if (operations?.some(op => op.remove)) throw new Error("Launcher plans cannot delete Google entities.");
        if (step.phase === "activate" && operations?.some(op => !op.update || op.updateMask !== "status")) throw new Error("Google activation operations must update status only.");
        if (plan.intent === "create" && step.phase !== "activate" && operations?.some(op => op.update && !newCampaignDeviceBid(op, operations))) throw new Error("A creation plan cannot update existing Google entities before activation.");
      }
      validateNativeArguments(step.tool, args);
    }
    if (targetCatalog && (!target.formats.includes("collection") || !targetCover)) throw new Error("Catalog-only/DPA ads are excluded. A collection requires explicit cover image/video in its creative payload.");
  }
}

function newCampaignDeviceBid(op: Record<string, any>, operations: Record<string, any>[]) {
  const found = String(op.update?.resourceName ?? "").match(/^(customers\/\d+\/)campaignCriteria\/(-\d+)~(300\d\d)$/);
  return !!found && op.kind === "campaignCriterionOperation" && op.updateMask === "bidModifier" && Object.keys(op.update).every(k => k === "resourceName" || k === "bidModifier")
    && operations.some(o => o.kind === "campaignOperation" && o.create?.resourceName === `${found[1]}campaigns/${found[2]}`);
}

export function launcherOptions(env: Env, only?: PlatformKey, platform?: Target["platform"], toolName?: string) {
  const tool = toolName === undefined ? undefined : (() => {
    if (!platform) throw new Error("Choose a platform with toolName to read its exact native input schema.");
    if (only && platform !== only) throw new Error(`This endpoint only serves ${only}.`);
    const selected = allowedTools(platform).find(t => t.name === toolName);
    if (!selected) throw new Error(`${toolName} is outside the ${platform} Launcher surface. Choose a tool listed by get_launcher_options for this platform.`);
    return { name: selected.name, platform: selected.platform, description: selected.description, write: selected.write, inputSchema: selected.inputSchema };
  })();
  return { scope: "Only the tools a campaign launch uses. It is not the platform's full capability list: audiences, customer lists and their members, keywords, conversions, catalogs and every other change are found with search_tools for that platform, then run with run_write_tool.",
    defaultStatus: "PAUSED", environment: env.LAUNCHER_MODE ?? "sandbox", approval: "Exact saved revision + approvalHash. Revisions invalidate approval. Unknown writes are never retried.",
    mediaLimits: { imageMiB: 5, videoMiB: 16, musicMB: 10, totalMiB: 24, reuseOnRevision: 'Reuse saved media with {id,name,mimeType,reuse:true}; never ask the user to resend unchanged assets.' },
    discovery: "Choose a platform to list its native tools, then call get_launcher_options with that platform and a listed toolName for its exact tool.inputSchema and, for the tools that create or check something, a recorded resultExample showing the pointers later steps bind, before composing a proposal. Schemas describe the connector contract; they do not verify account access, required provider IDs, format eligibility or sandbox acceptance. Advertising calls keep their existing access and approval checks.",
    references: REFERENCE_RULES,
    ...(tool ? { tool, ...resultExample(tool.name) } : {}),
    platforms: platforms.filter(p => (!only || p === only) && (!platform || p === platform)).map(p => ({ platform: p, initialDeliveryState: p === "linkedin_ads" ? "DRAFT" : "PAUSED", creationSupported: p !== "rtb_house", activationSupported: true, ...recipes[p], restriction: restrictions[p], ...(platform && !tool ? { tools: allowedTools(p).map(t => ({ name: t.name, description: t.description, write: t.write })) } : {}) })),
    workflow: "prepare_campaign_launch → review → publish_campaign_launch(confirm=true, id, revision, approvalHash) → continue_campaign_launch while needsContinuation=true. Use a new proposal with intent edit/pause/activate and saved entity IDs for follow-up changes. duplicate_campaign_launch resets results and activation.",
  };
}
