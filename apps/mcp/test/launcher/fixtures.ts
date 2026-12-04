import { planSchema, type LaunchPlan, type Launch } from "../../src/launcher/schema";
import { hashPlan, initialSteps, type LaunchStore } from "../../src/launcher/store";
import { interrupted, launchStatus } from "../../src/launcher/engine";

export const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0bUAAAAASUVORK5CYII=";
export const ref = (id: string, path = "/result/id", sample = "1") => ({ $ref: id + "#" + path, sample });
export const bytes = { $asset: "hero", field: "bytesBase64" };
export function metaPlan(): LaunchPlan {
  return planSchema.parse({ title: "Autumn launch", brief: "Traffic campaign in France, 20 EUR per day. Use the supplied image.", assets: [{ id: "hero", name: "Autumn.png", mimeType: "image/png", bytesBase64: png }], targets: [{
    id: "meta", platform: "meta_ads", accountId: "123", currency: "EUR", formats: ["image"], steps: [
      { id: "image", label: "Upload supplied image", tool: "meta_upload_ad_image", arguments: { bytesBase64: bytes } },
      { id: "campaign", label: "Create Autumn campaign", tool: "meta_create_campaign", arguments: { name: "Autumn", objective: "OUTCOME_TRAFFIC" } },
      { id: "group", label: "Create France audience", tool: "meta_create_adset", arguments: { campaignId: ref("campaign"), name: "France", currency: "EUR", dailyBudget: 20, configuration: { optimization_goal: "LINK_CLICKS", billing_event: "IMPRESSIONS", targeting: { geo_locations: { countries: ["FR"] } } } } },
      { id: "creative", label: "Create image creative", tool: "meta_create_adcreative", arguments: { name: "Autumn image", spec: { object_story_spec: { page_id: "99", link_data: { image_hash: ref("image", "/result/images/*/hash", "image-hash"), link: "https://example.com/autumn", message: "Discover autumn" } } } } },
      { id: "ad", label: "Create image ad", tool: "meta_create_ad", arguments: { adSetId: ref("group"), creativeId: ref("creative"), name: "Autumn image" } },
      { id: "enable_ad", phase: "activate", label: "Activate ad", tool: "meta_update_ad_status", arguments: { adId: ref("ad"), status: "ACTIVE" } },
      { id: "enable_group", phase: "activate", label: "Activate ad set", tool: "meta_update_adset_status", arguments: { adSetId: ref("group"), status: "ACTIVE" } },
      { id: "enable_campaign", phase: "activate", label: "Activate campaign", tool: "meta_update_campaign_status", arguments: { campaignId: ref("campaign"), status: "ACTIVE" } },
    ],
  }] });
}
export function tiktokPlan(): LaunchPlan {
  return planSchema.parse({ title: "TikTok autumn", brief: "Traffic from the US, 50 USD daily, image ad.", assets: [{ id: "hero", name: "Autumn.png", mimeType: "image/png", bytesBase64: png }], targets: [{ id: "tiktok", platform: "tiktok_ads", accountId: "456", currency: "USD", formats: ["image"], steps: [
    { id: "image", label: "Upload image", tool: "tiktok_upload_ad_image", arguments: { bytesBase64: bytes, fileName: "Autumn.png" } },
    { id: "campaign", label: "Create campaign", tool: "tiktok_create_campaign_advanced", arguments: { currency: "USD", configuration: { campaign_name: "Autumn", objective_type: "TRAFFIC", budget: 100, budget_mode: "BUDGET_MODE_DAY" } } },
    { id: "group", label: "Create ad group", tool: "tiktok_create_adgroup", arguments: { currency: "USD", configuration: { campaign_id: ref("campaign", "/result/campaign_id"), adgroup_name: "US", promotion_type: "WEBSITE", optimization_goal: "CLICK", billing_event: "CPC", budget: 50, budget_mode: "BUDGET_MODE_DAY", pacing: "PACING_MODE_SMOOTH", location_ids: ["6252001"], schedule_type: "SCHEDULE_FROM_NOW", schedule_start_time: "2027-01-01T10:00:00Z" } } },
    { id: "ad", label: "Create image ad", tool: "tiktok_create_ads", arguments: { configuration: { adgroup_id: ref("group", "/result/adgroup_id"), creatives: [{ ad_name: "Autumn", ad_format: "SINGLE_IMAGE", image_ids: [ref("image", "/media/id", "image-id")], ad_text: "Discover autumn", identity_type: "CUSTOM", identity_id: "identity-fixture", display_name: "Fixture", landing_page_url: "https://example.com" }] } } },
  ] }] });
}
export function googlePlan(format: "image" | "video" | "carousel" = "image"): LaunchPlan {
  const root = "customers/1234567890/";
  const asset = root + "assets/-4", logo = root + "assets/-5", campaign = root + "campaigns/-2", group = root + "adGroups/-3";
  const operations: Record<string, unknown>[] = [
    { kind: "campaignBudgetOperation", create: { resourceName: root + "campaignBudgets/-1", name: "Demand Gen budget", amountMicros: "20000000", deliveryMethod: "STANDARD", explicitlyShared: false } },
    { kind: "campaignOperation", create: { resourceName: campaign, name: "Demand Gen autumn", advertisingChannelType: "DEMAND_GEN", campaignBudget: root + "campaignBudgets/-1", maximizeConversions: {}, containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING" } },
    { kind: "adGroupOperation", create: { resourceName: group, name: "Autumn", campaign } },
    { kind: "assetOperation", create: { resourceName: asset, name: "Supplied media", ...(format === "video" ? { youtubeVideoAsset: { youtubeVideoId: "fixture-video" } } : { imageAsset: { data: bytes } }) } },
    { kind: "assetOperation", create: { resourceName: logo, name: "Logo", imageAsset: { data: bytes } } },
    { kind: "adGroupCriterionOperation", create: { adGroup: group, location: { geoTargetConstant: "geoTargetConstants/2250" } } },
    { kind: "adGroupCriterionOperation", create: { adGroup: group, language: { languageConstant: "languageConstants/1002" } } },
  ];
  let creative: Record<string, unknown>;
  if (format === "video") creative = { demandGenVideoResponsiveAd: { businessName: { text: "Fixture" }, headlines: [{ text: "Autumn" }], longHeadlines: [{ text: "Discover autumn" }], descriptions: [{ text: "Discover our collection" }], videos: [{ asset }], logoImages: [{ asset: logo }] } };
  else if (format === "carousel") {
    for (const id of [-6, -7]) operations.push({ kind: "assetOperation", create: { resourceName: root + "assets/" + id, finalUrls: ["https://example.com/card/" + Math.abs(id)], demandGenCarouselCardAsset: { headline: "Autumn", marketingImageAsset: root + "assets/10" + Math.abs(id), squareMarketingImageAsset: root + "assets/20" + Math.abs(id) } } });
    creative = { demandGenCarouselAd: { businessName: "Fixture", headline: { text: "Autumn" }, description: { text: "Discover our collection" }, logoImage: { asset: logo }, carouselCards: [-6, -7].map(id => ({ asset: root + "assets/" + id })) } };
  } else creative = { demandGenMultiAssetAd: { businessName: "Fixture", headlines: [{ text: "Autumn" }], descriptions: [{ text: "Discover our collection" }], marketingImages: [{ asset }], squareMarketingImages: [{ asset }], logoImages: [{ asset: logo }] } };
  operations.push({ kind: "adGroupAdOperation", create: { adGroup: group, ad: { name: "Autumn " + format, finalUrls: ["https://example.com"], ...creative } } });
  return planSchema.parse({ title: "Demand Gen autumn", brief: "France, French, Demand Gen " + format + ", 20 EUR daily.", assets: [{ id: "hero", name: "Image.png", mimeType: "image/png", bytesBase64: png }], targets: [{ id: "google", platform: "google_ads", accountId: "1234567890", currency: "EUR", formats: [format], steps: [{ id: "build", label: "Create Demand Gen campaign, group, assets and ads", tool: "google_ads_apply_plan", arguments: { currency: "EUR", operations } }] }] });
}
export async function memoryStore(plan: LaunchPlan) {
  const records = new Map<string, Launch>(), attempts = new Map<string, string>(), hashes = new Map<string, string>();
  const store: LaunchStore = {
    async read(id) { const l = records.get(id); if (!l) throw new Error("Not found"); return structuredClone(l); },
    async progress(l) { const current = records.get(l.id)!; return { ...l, steps: structuredClone(current.steps), approvedAt: current.approvedAt }; },
    async find(requestId, hash) { const l = [...records.values()].find(l => l.requestId === requestId); if (l && hashes.get(l.id) !== hash) throw new Error("Conflict"); return l ? structuredClone(l) : null; },
    async create(requestId, inputHash, plan) { const prior = await store.find(requestId, inputHash); if (prior) return prior; const l: Launch = { id: crypto.randomUUID(), revision: 1, hash: await hashPlan(plan), requestId, plan, steps: initialSteps(plan), approvedAt: null, createdAt: new Date().toISOString() }; records.set(l.id, structuredClone(l)); hashes.set(l.id, inputHash); return l; },
    async revise(l, plan) { const current = records.get(l.id)!; if (current.approvedAt || l.revision !== current.revision || Object.values(current.steps).some(s => s.status === "succeeded")) throw new Error("Conflict"); const next = { ...current, plan, hash: await hashPlan(plan), revision: l.revision + 1, steps: initialSteps(plan) }; records.set(l.id, next); return structuredClone(next); },
    async amend(l, plan, steps) { const cur = records.get(l.id)!; if (Boolean(cur.approvedAt) !== Boolean(l.approvedAt) || cur.cancelledAt || cur.revision !== l.revision || cur.hash !== l.hash || JSON.stringify(cur.steps) !== JSON.stringify(l.steps)) throw new Error("Conflict"); const next = { ...cur, plan, steps: structuredClone(steps), hash: await hashPlan(plan), revision: cur.revision + 1, approvedAt: null }; records.set(l.id, next); return structuredClone(next); },
    async approve(l) { const cur = records.get(l.id)!; if (cur.hash !== l.hash) throw new Error("Stale"); cur.approvedAt ??= new Date().toISOString(); return structuredClone(cur); },
    async claim(l, key, attempt) { const cur = records.get(l.id)!; if (!cur.approvedAt || cur.cancelledAt || !["pending", "waiting"].includes(cur.steps[key].status)) return false; cur.steps[key] = { ...(cur.steps[key].recovery ? {recovery:cur.steps[key].recovery} : {}), ...(cur.steps[key].superseded ? {superseded:cur.steps[key].superseded} : {}), status: "running", attempt, startedAt: new Date().toISOString() }; attempts.set(key, attempt); return true; },
    async finish(l, key, attempt, state) { const cur = records.get(l.id)!; if (attempts.get(key) === attempt && cur.steps[key].status === "running") cur.steps[key] = structuredClone({...(cur.steps[key].recovery ? {recovery:cur.steps[key].recovery} : {}),...(cur.steps[key].superseded ? {superseded:cur.steps[key].superseded} : {}),...state,attempt}); },
    async reconcile(l,key,expected,state){const cur=records.get(l.id)!;if(JSON.stringify(cur.steps[key])!==JSON.stringify(expected)||expected.status!=='unknown'&&!interrupted(expected))throw new Error('Receipt changed');cur.steps[key]=structuredClone(state);},
    async retryRejected(l,key,expected,validatedAt){const cur=records.get(l.id)!;if(!cur.approvedAt||cur.cancelledAt||cur.revision!==l.revision||cur.hash!==l.hash||JSON.stringify(cur.steps[key])!==JSON.stringify(expected)||expected.status!=='blocked'||!expected.attempt)throw new Error('Receipt changed');cur.steps[key]=structuredClone({...expected,recovery:{attempt:expected.attempt,validatedAt,rejection:expected.result,awaitingContinuation:true}});},
    async releaseRetry(l,key,expected){const cur=records.get(l.id)!;if(!cur.approvedAt||cur.cancelledAt||cur.revision!==l.revision||cur.hash!==l.hash||JSON.stringify(cur.steps[key])!==JSON.stringify(expected)||expected.status!=='blocked'||expected.recovery?.awaitingContinuation!==true)throw new Error('Receipt changed');const {awaitingContinuation:_,...recovery}=expected.recovery;cur.steps[key]={status:'pending',recovery};},
    async list() { return { launches: [...records.values()].map(l => ({ id: l.id, revision: l.revision, title: l.plan.title, intent: l.plan.intent, status: launchStatus(l), platforms: [...new Set(l.plan.targets.map(t => t.platform))], approved_at: l.approvedAt, created_at: l.createdAt, updated_at: l.updatedAt ?? l.createdAt })), nextCursor: null }; },
  };
  const launch = await store.create(crypto.randomUUID(), await hashPlan(plan), plan);
  return { store, launch, records };
}
