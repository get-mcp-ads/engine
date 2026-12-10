import type { Step, Target } from "./schema";
import { smartPlusManualCriteria } from "../tiktok-writes";
import { assertLegacyFlowOpen } from "../tiktok-legacy-flow";

type Row = Record<string, any>;

export function validateTikTokLaunchStep(target: Target, step: Step, args: Row) {
  const configuration = (args.configuration ?? {}) as Row;
  if (/^tiktok_(create_adgroup|update_adgroup_configuration)$/.test(step.tool) && configuration.creative_material_mode === "DYNAMIC")
    throw new Error("Automated Creative Optimization (creative_material_mode DYNAMIC) is no longer supported by TikTok. Keep the ad group CUSTOM and offer Smart Creative ads (tiktok_create_smart_creative_ads) instead.");
  if (/^tiktok_create_(campaign|campaign_advanced)$/.test(step.tool)) assertLegacyFlowOpen(step.tool === "tiktok_create_campaign" ? { objective_type: args.objective } : configuration, step.label ?? "This campaign");
  if (step.tool === "tiktok_create_smart_creative_ads") validateSmartCreative(target, step);
  const manual = /^tiktok_(create|update)_smart_plus_adgroup$/.test(step.tool) && configuration.targeting_optimization_mode === undefined ? smartPlusManualCriteria(configuration.targeting_spec) : [];
  if (manual.length)
    throw new Error(`This Smart+ ad group sets ${manual.join(", ")}, which TikTok applies only with targeting_optimization_mode MANUAL and ignores without an error under AUTOMATIC, its default. Set targeting_optimization_mode MANUAL to keep this targeting exactly (or AUTOMATIC to let TikTok widen it, said to the person).`);
  const creatives: Row[] = step.tool === "tiktok_create_ads" ? configuration.creatives ?? []
    : step.tool === "tiktok_create_smart_plus_ad" ? (configuration.creative_list ?? []).map((c: Row) => ({ ...c?.creative_info, music_id: c?.creative_info?.music_info?.music_id }))
    : [];
  for (const creative of creatives) {
    if (step.tool === "tiktok_create_smart_plus_ad" && creative?.ad_format === "SINGLE_VIDEO" && !hasValue(creative.tiktok_item_id) && !(Array.isArray(creative.image_info) && creative.image_info.length))
      throw new Error("Each TikTok Smart+ video needs one cover image in creative_info.image_info (web_uri of an uploaded image), which TikTok requires. Upload a still of that video, in its ratio, with tiktok_upload_ad_image and bind its /media/id before approval.");
    if (creative?.ad_format !== "CAROUSEL_ADS" || hasValue(creative.music_id)) continue;
    throw new Error("A TikTok image or carousel ad needs a music, which TikTok requires. Choose it before approval: tiktok_get_carousel_music recommends tracks for these exact images, and tiktok_get_read_endpoint file/music/get searches TikTok's library (music_scene CAROUSEL_ADS, search_type SEARCH_BY_KEYWORD, filtering.keyword), and tiktok_upload_music takes the advertiser's own MP3 (bind its /media/id). Offer these choices, set music_id (Smart+: music_info.music_id) and name the track in provenance, with source user when the person picked it.");
  }
}

function validateSmartCreative(target: Target, step: Step) {
  const group = ((step.arguments.configuration ?? {}) as Row).adgroup_id as Row | string | undefined;
  const groupStep = group && typeof group === "object" && typeof group.$ref === "string" ? group.$ref.split("#")[0] : undefined;
  const parent = groupStep ? target.steps.find(s => s.id === groupStep) : undefined;
  if (parent && parent.tool !== "tiktok_create_adgroup")
    throw new Error("Smart Creative ads go in a new classic ad group (tiktok_create_adgroup), not a Smart+ group. Smart+ combines its creatives in tiktok_create_smart_plus_ad.");
  const same = (v: unknown) => groupStep ? !!v && typeof v === "object" && typeof (v as Row).$ref === "string" && (v as Row).$ref.split("#")[0] === groupStep : v === group;
  if (target.steps.some(s => s !== step && /^tiktok_create_(ads|smart_creative_ads)$/.test(s.tool) && same(((s.arguments.configuration ?? {}) as Row).adgroup_id)))
    throw new Error("TikTok creates Smart Creative ads only in an ad group with no other ads. Give the Smart Creative ads their own ad group, or keep this group's ads classic.");
}

const hasValue = (value: unknown) => value !== undefined && value !== null && value !== "";
