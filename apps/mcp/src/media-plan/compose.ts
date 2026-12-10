import { META_CTAS, tiktokCta } from "./cta";
import type { PlanDocument } from "./document";
import type { AdSetPlan, CampaignPlan, Issue } from "./translate";
import { OTHER_TARGETS } from "./targets";
import { SMART_PLUS_ONLY_OBJECTIVES, TIKTOK_LEGACY_CUTOFF, legacyCutoffPassed } from "../tiktok-legacy-flow";
import { copyTarget, metaCopies, type CopyBuild } from "./copies";
import { budgetOf, key, pacedWarning, pickFile, ref, type Asset, type BuildContext, type Built, type FilePick, type Group, type LaunchPlanInput, type ResolvedAccount, type Target } from "./targets/shared";

const META_SLOT: Record<"feed" | "vertical" | "wide", Record<string, string[]>> = {
  feed: { facebook: ["feed", "marketplace", "search", "profile_feed"], instagram: ["stream", "explore_home", "profile_feed"] },
  vertical: { facebook: ["story", "facebook_reels"], instagram: ["story", "reels"] },
  wide: { facebook: ["right_hand_column", "instream_video"] },
};
type CreativeFile = NonNullable<PlanDocument["creatives"][number]["files"]>[number];
const ratioOf = (f: CreativeFile) => f.ratio?.replace(/x/i, ":").replace(/-/g, ".") ?? null;
function formats<F extends CreativeFile>(main: F[], kind: string) {
  main = main.filter(f => (f.role ?? "main") === "main" && f.kind === kind);
  const by = (r: string) => main.find(f => ratioOf(f) === r);
  const out: { slot: keyof typeof META_SLOT; ratio: string; file: F }[] = [];
  const feed = by("4:5") ?? by("1:1"), vertical = by("9:16"), wide = kind === "image" ? by("1.91:1") : by("16:9");
  if (feed) out.push({ slot: "feed", ratio: ratioOf(feed)!, file: feed });
  if (vertical) out.push({ slot: "vertical", ratio: "9:16", file: vertical });
  if (wide) out.push({ slot: "wide", ratio: ratioOf(wide)!, file: wide });
  return out;
}
const slotOf = (ratio: string | null, kind: string): keyof typeof META_SLOT | null => ratio === "4:5" || ratio === "1:1" ? "feed" : ratio === "9:16" ? "vertical" : ratio === (kind === "image" ? "1.91:1" : "16:9") ? "wide" : null;
const coverFor = (crs: PlanDocument["creatives"], ratio: string) => { const covers = crs.flatMap(cr => (cr.files ?? []).filter(f => f.role === "cover")); return covers.find(f => ratioOf(f) === ratio) ?? covers[0]; };
const storeOs = (url?: string) => !url ? undefined : /^https?:\/\/(apps|itunes)\.apple\.com\//.test(url) ? "iOS" : /^https?:\/\/play\.google\.com\//.test(url) ? "Android" : undefined;
function webAndAppLink(link: string, appId: string, storeUrl?: string, appName?: string) {
  const ios = storeUrl?.match(/apple\.com\/(?:[a-z]{2}\/)?app\/(?:[^/]+\/)?id(\d+)/)?.[1], android = storeUrl?.match(/play\.google\.com\/.*[?&]id=([\w.]+)/)?.[1];
  const spec = ios ? { ios: { app_store_id: ios, ...(appName ? { app_name: appName } : {}) } } : android ? { android: { package_name: android, ...(appName ? { app_name: appName } : {}) } } : undefined;
  return { web: { url: link }, app: { application_id: appId, ...(spec ? { platform_specs: spec } : {}) } };
}
const ratioed = (cr: PlanDocument["creatives"][number]) => { const main = (cr.files ?? []).filter(f => (f.role ?? "main") === "main"); return main.map(f => f.ratio || main.length > 1 || cr.ratios.length !== 1 ? f : { ...f, ratio: cr.ratios[0] }); };
const noUtm = (url?: string) => { if (!url) return url; try { const u = new URL(url); for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k)) u.searchParams.delete(k); return u.toString(); } catch { return url; } };

export type { LaunchPlanInput, ResolvedAccount } from "./targets/shared";
export type ComposedProposal = { plan: LaunchPlanInput; platforms: string[]; accounts: { platform: string; accountId: string }[]; lineIds: string[]; campaignKeys: string[]; ads: number; adsByPlatform: Record<string, number>; adSetsByPlatform: Record<string, number>; campaigns: number; adSets: number; stepLines: Record<string, string[]> };
export type Composition = { proposals: ComposedProposal[]; blocked: { campaignKey: string; lineIds: string[]; issues: Issue[] }[]; warnings: Issue[] };

const META_GOAL: Record<string, [string, string] | undefined> = { reach: ["REACH", "IMPRESSIONS"], impressions: ["IMPRESSIONS", "IMPRESSIONS"], video_views: ["THRUPLAY", "IMPRESSIONS"], thruplay: ["THRUPLAY", "IMPRESSIONS"], link_clicks: ["LINK_CLICKS", "IMPRESSIONS"], landing_page_views: ["LANDING_PAGE_VIEWS", "IMPRESSIONS"], conversions: ["OFFSITE_CONVERSIONS", "IMPRESSIONS"], value: ["VALUE", "IMPRESSIONS"], engagement: ["POST_ENGAGEMENT", "IMPRESSIONS"], leads: ["LEAD_GENERATION", "IMPRESSIONS"], app_installs: ["APP_INSTALLS", "IMPRESSIONS"] };
const TIKTOK_GOAL: Record<string, [string, string] | undefined> = { reach: ["REACH", "CPM"], impressions: ["REACH", "CPM"], video_views: ["ENGAGED_VIEW", "CPV"], thruplay: ["ENGAGED_VIEW", "CPV"], link_clicks: ["CLICK", "CPC"], landing_page_views: ["CLICK", "CPC"], conversions: ["CONVERT", "OCPM"], value: ["VALUE", "OCPM"] };
const EU = new Set("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO".split(" "));
const MAX_STEPS = 1100, MAX_TARGETS = 12, MAX_ASSETS = 190, MAX_BRIEF = 7800;
const MAX_GROUPS = 200, MAX_USES = 200, MAX_FIELDS = 1000;
const TIKTOK_ADS_PER_CALL = 20, TIKTOK_ADS_PER_ADGROUP = 50, SMART_PLUS_ADS_PER_ADGROUP = 30, META_ADSETS_PER_CAMPAIGN = 200;
const SMART_PLUS_PLANNED = new Set(["WEB_CONVERSIONS"]);
const SMART_PLUS_GOALS = new Set(["CONVERT", "VALUE"]);
const SMART_PLUS_DYNAMIC_CTA = new Set(["TT_USER", "BC_AUTH_TT", "AUTH_CODE"]);
const smartPlusRequestId = () => String(BigInt("0x" + crypto.randomUUID().replace(/-/g, "").slice(0, 15)) + 1n);

function metaTarget(doc: PlanDocument, campaigns: CampaignPlan[], account: ResolvedAccount, targetId: string, assets: Map<string, Asset>, refText: string, copies?: Map<string, CopyBuild>): Built {
  const feeds = new Map<AdSetPlan["ads"][number], Record<string, unknown>>(), instagram = new Map<AdSetPlan["ads"][number], unknown>();
  const units = (s: AdSetPlan): [AdSetPlan["ads"][number], PlanDocument["creatives"]][] => {
    const out = new Map<string, [AdSetPlan["ads"][number], PlanDocument["creatives"]]>();
    s.ads.forEach((ad, i) => {
      const cr = doc.creatives.find(c => c.id === ad.creativeId);
      const kind = cr && ratioed(cr)[0]?.kind, copy = cr?.copy.find(x => x.language === ad.language) ?? cr?.copy[0];
      const single = cr && (cr.format === "image" || cr.format === "video") && ratioed(cr).length === 1;
      const sig = single ? JSON.stringify([kind, cr!.code, cr!.version, copy?.primaryText, copy?.headline, copy?.description, copy?.cta, noUtm(ad.url), ad.language]) : `#${i}`;
      const u = out.get(sig);
      if (u && !u[1].some(m => m.id === cr!.id) && u[0].creativeId !== cr!.id) u[1].push(cr!); else if (!u) out.set(sig, [ad, []]);
    });
    return [...out.values()].flatMap(([ad, members]) => {
      const lead = doc.creatives.find(c => c.id === ad.creativeId)!, kind = ratioed(lead)[0]?.kind ?? "image";
      const taken = new Set([slotOf(ratioOf(ratioed(lead)[0] ?? ({} as CreativeFile)), kind)]), extra: PlanDocument["creatives"] = [], alone: [AdSetPlan["ads"][number], PlanDocument["creatives"]][] = [];
      if (taken.has(null)) return [[ad, []] as [AdSetPlan["ads"][number], PlanDocument["creatives"]], ...members.map(m => [s.ads.find(a => a.creativeId === m.id)!, []] as [AdSetPlan["ads"][number], PlanDocument["creatives"]])];
      for (const m of members) { const slot = slotOf(ratioOf(ratioed(m)[0] ?? ({} as CreativeFile)), kind); if (slot && !taken.has(slot)) { taken.add(slot); extra.push(m); } else alone.push([s.ads.find(a => a.creativeId === m.id)!, []]); }
      return [[ad, extra] as [AdSetPlan["ads"][number], PlanDocument["creatives"]], ...alone];
    });
  };
  const out: Built = { steps: [], fields: [], groups: [], provenance: {}, daily: 0, lifetime: false, ads: 0, issues: [] };
  let adSetCount = 0;
  const copyFormats = new Set<string>();
  const uploads = new Map<string, string>();
  const upload = (pick: FilePick) => {
    if (pick.native) return { $asset: pick.assetId, field: "nativeId" };
    const done = uploads.get(pick.assetId);
    if (pick.kind === "image") {
      const step = done ?? key(`up_${pick.assetId}`);
      if (!done) { out.steps.push({ id: step, label: `Upload ${pick.asset.name}`, tool: "meta_upload_ad_image", arguments: { bytesBase64: { $asset: pick.assetId, field: "bytesBase64" } } }); uploads.set(pick.assetId, step); }
      return ref(step, "/result/images/*/hash", "hash");
    }
    const step = done ?? key(`up_${pick.assetId}`);
    if (!done) {
      out.steps.push({ id: step, label: `Upload ${pick.asset.name}`, tool: "meta_upload_ad_video", arguments: { fileUrl: { $asset: pick.assetId, field: "url" }, title: pick.asset.name.slice(0, 200) } });
      out.steps.push({ id: key(`${step}_ok`), label: `Wait for ${pick.asset.name}`, tool: "meta_get_uploaded_video", phase: "check", arguments: { videoId: ref(step, "/result/id") }, ready: { path: "/ready", equals: true } });
      uploads.set(pick.assetId, step);
    }
    return ref(step, "/result/id");
  };
  campaigns.forEach((c, ci) => {
    if (c.adSets.length > META_ADSETS_PER_CAMPAIGN) { for (const lineId of c.lineIds) out.issues.push({ code: "META_CAMPAIGN_TOO_MANY_ADSETS", blocking: true, lineId, message: `${c.campaignName}: ${c.adSets.length} ad sets, and a Meta campaign holds at most ${META_ADSETS_PER_CAMPAIGN}. Split it into several campaigns of ${META_ADSETS_PER_CAMPAIGN} ad sets or fewer in the plan.` }); return; }
    const brandIdentity = (lineId: string) => {
      const line = doc.lines.find(l => l.id === lineId);
      const brand = doc.brands.find(b => b.id === line?.brandId);
      return { brand, identity: brand?.identities.find(i => i.platform === "meta_ads" && (!i.accountRef || i.accountRef === c.accountRef)) as { pageId: string; instagramActorId?: string } | undefined };
    };
    const cs = key(`c${ci}`);
    const cargs: Record<string, unknown> = { name: c.campaignName, objective: c.objective, adsetBudgetSharing: false };
    if (c.budget.level === "campaign") {
      cargs.currency = account.currency;
      if (c.budget.mode === "daily") { cargs.dailyBudget = c.budget.dailyBudget; out.daily += c.budget.dailyBudget; } else { cargs.lifetimeBudget = c.budget.lifetimeBudget; out.lifetime = true; }
      if (c.bidStrategy) cargs.bidStrategy = c.bidStrategy;
      out.provenance[`${targetId}/${cs}/${c.budget.mode === "daily" ? "dailyBudget" : "lifetimeBudget"}`] = { source: "user", reference: refText };
    }
    out.steps.push({ id: cs, label: `Campaign ${c.campaignName}`, tool: "meta_create_campaign", arguments: cargs });
    out.fields.push({ targetId, stepId: cs, path: "/name", value: c.campaignName, reason: `Name from the media plan (${refText}).` });
    c.adSets.forEach((s, si) => {
      const ss = key(`c${ci}s${si}`);
      const copied = metaCopies(doc, s.lineId, ss, { campaign: ref(cs, "/result/id"), adSet: ref(ss, "/result/id") }, copies);
      if (copied?.level === "adset") {
        if (copied.issue) { out.issues.push(copied.issue); return; }
        out.steps.push(...copied.steps); copied.formats.forEach(f => copyFormats.add(f));
        out.ads += copied.ads; adSetCount += copied.adSets;
        const budget = c.budget.level === "campaign" ? null : budgetOf(doc, s);
        if (budget && "daily" in budget) out.daily += budget.daily; else if (budget) out.lifetime = true;
        if (s.ads.length) {
          const { identity, brand } = brandIdentity(s.lineId);
          if (!identity) { out.issues.push({ code: "IDENTITY_MISSING", blocking: true, lineId: s.lineId, message: `No Facebook Page for ${brand?.name ?? "this brand"} on ${account.accountId}.` }); return; }
          units(s).forEach(([ad, members], ai) => adStep(ad, ai, s, ss, identity, copied.into ?? ref(ss, "/result/id"), members));
        }
        return;
      }
      adSetCount++;
      const goal = META_GOAL[s.optimizationGoal];
      if (!goal) { out.issues.push({ code: "GOAL_NOT_PREPARED", blocking: true, lineId: s.lineId, message: `${s.optimizationGoal} ad sets are not prepared on Meta yet.` }); return; }
      const targeting: Record<string, unknown> = { ...s.targeting.native, ...s.placements.native, targeting_automation: { advantage_audience: s.targeting.automaticAudience ? 1 : 0 } };
      const countries = (s.targeting.countries as string[] | undefined) ?? [];
      const { brand, identity } = brandIdentity(s.lineId);
      const config: Record<string, unknown> = { optimization_goal: goal[0], billing_event: goal[1], targeting, start_time: s.flight.start, end_time: s.flight.end };
      if (c.budget.level !== "campaign" && s.bid.native.bid_strategy) config.bid_strategy = s.bid.native.bid_strategy;
      if (s.bid.native.bid_constraints) config.bid_constraints = s.bid.native.bid_constraints;
      if (s.frequencyCap && goal[0] === "REACH") config.frequency_control_specs = s.frequencyCap.native.frequency_control_specs;
      if (s.conversion?.event && ["OFFSITE_CONVERSIONS", "VALUE"].includes(goal[0])) config.promoted_object = { pixel_id: s.conversion.pixel, custom_event_type: s.conversion.event };
      if (["LINK_CLICKS", "LANDING_PAGE_VIEWS", "OFFSITE_CONVERSIONS", "VALUE"].includes(goal[0])) config.destination_type = "WEBSITE";
      if (c.objective === "OUTCOME_ENGAGEMENT" && identity) { config.destination_type = goal[0] === "THRUPLAY" ? "ON_VIDEO" : "ON_POST"; config.promoted_object = { page_id: identity.pageId }; }
      if (goal[0] === "LEAD_GENERATION") {
        const line = doc.lines.find(l => l.id === s.lineId);
        if (line?.destination.type !== "lead_form" || !line.destination.formId) { out.issues.push({ code: "LEAD_FORM_MISSING", blocking: true, lineId: s.lineId, message: `${s.name}: a Meta leads line opens an instant form. Give the line a lead_form destination with its form ID (meta_get_lead_forms), or optimise for website conversions on a LEAD event.` }); return; }
        if (identity) { config.destination_type = "ON_AD"; config.promoted_object = { page_id: identity.pageId }; }
      }
      const line = doc.lines.find(l => l.id === s.lineId)!, dest = line.destination;
      if (goal[0] === "APP_INSTALLS" && dest.type !== "app") { out.issues.push({ code: "APP_DESTINATION_MISSING", blocking: true, lineId: s.lineId, message: `${s.name}: an app install line promotes an app. Give the line an app destination with its app ID and store page.` }); return; }
      if (dest.type === "app" || dest.type === "web_and_app") {
        const os = storeOs(dest.storeUrl), events = ["OFFSITE_CONVERSIONS", "VALUE"].includes(goal[0]);
        const event = doc.objectives.find(o => o.id === line.objectiveId)?.conversionEvent?.meta;
        if (!dest.appId || !os) { out.issues.push({ code: "APP_MISSING", blocking: true, lineId: s.lineId, message: `${s.name}: a Meta ${dest.type === "app" ? "app" : "web and app"} line needs the app ID and its App Store or Google Play page (destination.appId and destination.storeUrl, from meta_get_promotable_apps).` }); return; }
        if (events && !event) { out.issues.push({ code: "APP_EVENT_MISSING", blocking: true, lineId: s.lineId, message: `${s.name}: name the app event to optimise for (the objective's conversionEvent.meta, e.g. PURCHASE).` }); return; }
        if (dest.type === "app") {
          config.destination_type = "APP";
          config.promoted_object = { application_id: dest.appId, object_store_url: dest.storeUrl, ...(events ? { custom_event_type: event } : {}) };
          Object.assign(targeting, { user_os: [os], device_platforms: ["mobile"] });
          if (os === "iOS") out.issues.push({ code: "META_IOS_APP_LIMITED", blocking: false, lineId: s.lineId, message: `${s.name}: Meta shows an iOS app ad set outside an iOS 14+ campaign to iOS 14.4 and earlier only, and Ads Manager may leave its campaign out of its lists. Meta does not let an iOS 14+ campaign be created through its API yet.` });
        } else {
          if (!s.conversion?.event) { out.issues.push({ code: "APP_EVENT_MISSING", blocking: true, lineId: s.lineId, message: `${s.name}: a web and app line counts one event on the website pixel and in the app: name it in the objective's conversionEvent.meta.` }); return; }
          delete config.destination_type;
          config.promoted_object = { omnichannel_object: { pixel: [{ pixel_id: s.conversion.pixel, custom_event_type: s.conversion.event }], app: [{ application_id: dest.appId, custom_event_type: s.conversion.event, object_store_urls: [dest.storeUrl] }] } };
        }
        out.provenance[`${targetId}/${ss}/configuration/promoted_object`] = { source: "user", reference: `${refText}, app ${dest.appId} of line ${s.lineId}` };
      }
      if (s.brandSafety) config.targeting = { ...targeting, brand_safety_content_filter_levels: s.brandSafety.native.brand_safety_content_filter_levels };
      if (s.dayparting) { config.pacing_type = s.dayparting.native.pacing_type; config.adset_schedule = s.dayparting.native.adset_schedule; }
      if (countries.some(x => EU.has(x))) { const who = brand?.legalName ?? doc.frame.advertiser ?? brand?.name; if (who) { config.dsa_beneficiary = who; config.dsa_payor = who; } }
      const aargs: Record<string, unknown> = { campaignId: ref(cs, "/result/id"), name: s.name, currency: account.currency, configuration: config };
      const budget = budgetOf(doc, s);
      if (budget && "daily" in budget) { aargs.dailyBudget = budget.daily; out.daily += budget.daily; }
      else if (budget) { aargs.lifetimeBudget = budget.lifetime; out.lifetime = true; if (budget.paced) out.issues.push(pacedWarning(s)); }
      if (["COST_CAP", "LOWEST_COST_WITH_BID_CAP"].includes(String(config.bid_strategy ?? c.bidStrategy)) && typeof s.bid.amount === "number") aargs.bidAmount = s.bid.amount;
      out.steps.push({ id: ss, label: `Ad set ${s.name}`, tool: "meta_create_adset", arguments: aargs });
      out.fields.push({ targetId, stepId: ss, path: "/name", value: s.name, reason: `Name from the media plan (${refText}).` });
      const postal = s.targeting.postalCodes as string[] | undefined, place = s.targeting.place as { geo: { geo_locations?: Record<string, unknown> }; language?: unknown } | undefined;
      const geo = place?.geo.geo_locations;
      if (place && Array.isArray(targeting.locales)) out.provenance[`${targetId}/${ss}/configuration/targeting/locales`] = { source: "provider", reference: `Meta locale search (meta_search_locations), languages of line ${s.lineId}` };
      if (geo && !geo.countries) out.provenance[`${targetId}/${ss}/configuration/targeting/geo_locations`] = { source: "provider", reference: `Meta targeting search (meta_search_locations), market of line ${s.lineId}` };
      else if (postal) out.provenance[`${targetId}/${ss}/configuration/targeting/geo_locations/zips`] = { source: "user", reference: `${refText}, postal codes of the market of line ${s.lineId}` };
      else if (countries.length && !s.targeting.regions) out.fields.push({ targetId, stepId: ss, path: "/configuration/targeting/geo_locations/countries", value: countries, reason: `Market of line ${s.lineId}.` });
      if (aargs.dailyBudget != null) out.provenance[`${targetId}/${ss}/dailyBudget`] = { source: "user", reference: `${refText}, line ${s.lineId}` };
      if (aargs.lifetimeBudget != null) out.provenance[`${targetId}/${ss}/lifetimeBudget`] = { source: "user", reference: `${refText}, line ${s.lineId}` };
      if (copied?.level === "ad") {
        if (copied.issue) { out.issues.push(copied.issue); return; }
        out.steps.push(...copied.steps); copied.formats.forEach(f => copyFormats.add(f)); out.ads += copied.ads;
      }
      if (!s.ads.length) return;
      if (!identity) { out.issues.push({ code: "IDENTITY_MISSING", blocking: true, lineId: s.lineId, message: `No Facebook Page for ${brand?.name ?? "this brand"} on ${account.accountId}.` }); return; }
      units(s).forEach(([ad, members], ai) => adStep(ad, ai, s, ss, identity, undefined, members));
    });
  });
  function adStep(ad: AdSetPlan["ads"][number], ai: number, s: AdSetPlan, ss: string, identity: { pageId: string; instagramActorId?: string }, parent: unknown = ref(ss, "/result/id"), members: PlanDocument["creatives"] = []) {
    const cr = doc.creatives.find(c => c.id === ad.creativeId)!;
    const all = [cr, ...members];
    const files = all.flatMap(c => ratioed(c).map(f => ({ ...f, owner: c.id })));
    const copy = cr.copy.find(x => x.language === ad.language) ?? (cr.copy.length === 1 ? cr.copy[0] : undefined);
    const main = pickFile(doc, cr.id, "main", "meta_ads", account.accountId, assets);
    if (!main) { out.issues.push({ code: "MEDIA_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: no file for Meta account ${account.accountId}.` }); return; }
    const form = s.optimizationGoal === "leads" ? doc.lines.find(l => l.id === s.lineId)?.destination.formId : undefined;
    const link = ad.url ?? (form ? "http://fb.me/" : undefined);
    if (!link) { out.issues.push({ code: "DESTINATION_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${ad.name}: no destination URL.` }); return; }
    if (!copy?.primaryText) { out.issues.push({ code: "COPY_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: no primary text in ${ad.language}.` }); return; }
    const dest = doc.lines.find(l => l.id === s.lineId)?.destination, app = dest?.type === "app" ? dest.appId : undefined;
    const type = (copy.cta ?? (form ? "SIGN_UP" : s.optimizationGoal === "app_installs" ? "INSTALL_MOBILE_APP" : "LEARN_MORE")).toUpperCase();
    if (!META_CTAS.has(type)) { out.issues.push({ code: "CTA_UNSUPPORTED", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: Meta has no ${copy.cta} button. Use one of LEARN_MORE, SIGN_UP, SHOP_NOW, CONTACT_US, DOWNLOAD, BOOK_NOW, GET_QUOTE, SUBSCRIBE.` }); return; }
    const cta = { type, value: form ? { lead_gen_form_id: form, link } : app ? { link, application: app } : { link } };
    let story: Record<string, unknown>;
    let media: Group["media"] = [{ assetId: main.assetId, role: "variant" }];
    if (dest?.type === "web_and_app" && cr.format !== "collection" && !(formats(files, main.kind).length > 1 && !form)) { out.issues.push({ code: "WEB_AND_APP_FORMATS", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: Meta runs a web and app ad in several formats only. Give the creative its feed and vertical files (one ad in all its formats), or make it a collection.` }); return; }
    if (cr.format === "carousel") {
      const cards = (cr.files ?? []).filter(f => (f.role ?? "main") === "main").map(f => pickFile(doc, cr.id, "main", "meta_ads", account.accountId, assets, f));
      if (cards.length < 2 || cards.length > 10 || cards.some(c => !c || c.kind !== "image")) { out.issues.push({ code: "CAROUSEL_CARDS", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: a Meta carousel takes 2 to 10 image cards, each a file of this creative.` }); return; }
      media = cards.map(c => ({ assetId: c!.assetId, role: "card" as const }));
      story = { page_id: identity.pageId, link_data: { link, message: copy.primaryText, multi_share_optimized: false, multi_share_end_card: false,
        child_attachments: cards.map(c => ({ link, image_hash: upload(c!), ...(copy.headline ? { name: copy.headline } : {}), ...(copy.description ? { description: copy.description } : {}), call_to_action: cta })) } };
    } else if (cr.format === "collection") {
      const col = cr.collection;
      if (!col) { out.issues.push({ code: "COLLECTION_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: a Meta collection needs collection.productSetId (a product set of a catalog the account can use) or the instantExperienceId of a published Instant Experience.` }); return; }
      let canvas: unknown = col.instantExperienceId ? `https://fb.com/canvas_doc/${col.instantExperienceId}` : undefined;
      if (!canvas) {
        const text = col.buttonText ?? copy.headline;
        if (!text) { out.issues.push({ code: "COLLECTION_BUTTON_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: the Instant Experience's button needs a text: collection.buttonText, or the headline.` }); return; }
        if (main.kind === "image" && main.native) { out.issues.push({ code: "COLLECTION_COVER_FILE", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: the experience's cover is a Page photo, made from the image file: link the file itself, not a Meta image hash.` }); return; }
        const base = key(`${ss}a${ai}ie`), element = (suffix: string, label: string, el: Record<string, unknown>) => {
          const id = key(`${base}${suffix}`);
          out.steps.push({ id, label: `${label} ${ad.name}`.slice(0, 200), tool: "meta_create_instant_experience_element", arguments: { pageId: identity.pageId, element: el } });
          return ref(id, "/result/id");
        };
        let coverEl: Record<string, unknown>;
        if (main.kind === "image") {
          const photo = key(`${base}p`);
          out.steps.push({ id: photo, label: `Page photo ${ad.name}`.slice(0, 200), tool: "meta_upload_page_photo", arguments: { pageId: identity.pageId, bytesBase64: { $asset: main.assetId, field: "bytesBase64" } } });
          coverEl = { canvas_photo: { photo_id: ref(photo, "/result/id"), style: "FIT_TO_WIDTH" } };
        } else coverEl = { canvas_video: { video_id: upload(main), style: "FIT_TO_WIDTH" } };
        const cover = element("c", "Experience cover", coverEl);
        const products = element("s", "Experience products", { canvas_product_set: { product_set_id: col.productSetId, item_headline: "{{product.name}}", item_description: "{{product.current_price}}", show_in_feed: true } });
        const opens = link.replace(/^http:\/\/itunes\.apple\.com\//, "https://apps.apple.com/").replace(/^http:\/\//, "https://");
        const button = element("b", "Experience button", { canvas_button: { rich_text: { plain_text: text }, open_url_action: { url: opens }, button_style: "BUTTON_FILLED" } });
        const footer = element("f", "Experience footer", { canvas_footer: { child_elements: [button] } });
        const ie = key(`${base}x`);
        out.steps.push({ id: ie, label: `Instant Experience ${ad.name}`.slice(0, 200), tool: "meta_create_instant_experience", arguments: { pageId: identity.pageId, name: ad.name.slice(0, 200), bodyElementIds: [cover, products, footer], publish: true } });
        canvas = ref(ie, "/verification/canvas_link", "https://fb.com/canvas_doc/1");
      }
      const items = ["0", "0", "0", "0"];
      media = [{ assetId: main.assetId, role: "cover" }];
      if (main.kind === "image") story = { page_id: identity.pageId, link_data: { link: canvas, message: copy.primaryText, ...(copy.headline ? { name: copy.headline } : {}), image_hash: upload(main), retailer_item_ids: items, call_to_action: { type, value: { link: canvas } } } };
      else {
        const thumb = pickFile(doc, cr.id, "cover", "meta_ads", account.accountId, assets);
        if (!thumb) { out.issues.push({ code: "VIDEO_COVER_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: Meta needs a cover image for this video.` }); return; }
        story = { page_id: identity.pageId, video_data: { video_id: upload(main), image_hash: upload(thumb), message: copy.primaryText, ...(copy.headline ? { title: copy.headline } : {}), retailer_item_ids: items,
          call_to_action: { type, value: { link: canvas, link_format: "VIDEO_LPP" } }, post_click_configuration: { post_click_item_headline: "{{product.name}}", post_click_item_description: "{{product.current_price}}" } } };
      }
    } else if (formats(files, main.kind).length > 1 && !form) {
      const slots = formats(files, main.kind).map(f => ({ ...f, pick: pickFile(doc, f.file.owner, "main", "meta_ads", account.accountId, assets, f.file) }));
      if (slots.some(x => !x.pick)) { out.issues.push({ code: "MEDIA_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: a format has no file for Meta account ${account.accountId}.` }); return; }
      const manual = s.placements.native as { publisher_platforms?: string[]; [k: string]: unknown };
      const rules: Record<string, unknown>[] = [], items: Record<string, unknown>[] = [];
      media = [];
      for (const x of slots) {
        const label = { name: `${key(cr.id)}_${x.slot}` };
        const spec: Record<string, unknown> = { publisher_platforms: [] as string[] };
        for (const [pub, positions] of Object.entries(META_SLOT[x.slot])) {
          const kept = manual.publisher_platforms ? positions.filter(p => manual.publisher_platforms!.includes(pub) && ((manual[`${pub}_positions`] as string[] | undefined) ?? positions).includes(p)) : positions;
          if (kept.length) { (spec.publisher_platforms as string[]).push(pub); spec[`${pub}_positions`] = kept; }
        }
        if (!(spec.publisher_platforms as string[]).length) continue;
        if (main.kind === "image") items.push({ hash: upload(x.pick!), adlabels: [label] });
        else {
          const cf = coverFor(all, x.ratio), owner = all.find(c => (c.files ?? []).includes(cf!))?.id ?? cr.id;
          const cover = cf && pickFile(doc, owner, "cover", "meta_ads", account.accountId, assets, cf);
          if (!cover) { out.issues.push({ code: "VIDEO_COVER_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: Meta needs a cover image for its ${x.ratio} video.` }); return; }
          media.push({ assetId: cover.assetId, role: "cover" });
          items.push({ video_id: upload(x.pick!), thumbnail_hash: upload(cover), adlabels: [label] });
        }
        media.push({ assetId: x.pick!.assetId, role: "variant", ...(x.pick!.native && x.pick!.kind === "video" ? {} : { ratio: x.ratio }) });
        rules.push({ customization_spec: spec, [main.kind === "image" ? "image_label" : "video_label"]: label, priority: rules.length + 1 });
      }
      if (rules.length < 2) { out.issues.push({ code: "FORMATS_NOT_PLACED", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: the line's placements leave room for one of its formats only. Give the line automatic placements, or the creative one file.` }); return; }
      story = { page_id: identity.pageId };
      if (!identity.instagramActorId && rules.some(r => ((r.customization_spec as { publisher_platforms: string[] }).publisher_platforms).includes("instagram"))) {
        const ig = key(`ig_${identity.pageId}`);
        if (!out.steps.some(x => x.id === ig)) out.steps.unshift({ id: ig, label: `Instagram identity of Page ${identity.pageId}`, tool: "meta_create_page_backed_instagram_account", arguments: { pageId: identity.pageId } });
        instagram.set(ad, ref(ig, "/result/id"));
      }
      feeds.set(ad, { [main.kind === "image" ? "images" : "videos"]: items, bodies: [{ text: copy.primaryText }], ...(copy.headline ? { titles: [{ text: copy.headline }] } : {}), ...(copy.description ? { descriptions: [{ text: copy.description }] } : {}),
        link_urls: [{ website_url: link }], call_to_action_types: [type], ad_formats: [main.kind === "image" ? "SINGLE_IMAGE" : "SINGLE_VIDEO"], asset_customization_rules: rules, optimization_type: "PLACEMENT" });
    } else if (main.kind === "image") story = { page_id: identity.pageId, link_data: { link, message: copy.primaryText, ...(copy.headline ? { name: copy.headline } : {}), ...(copy.description ? { description: copy.description } : {}), image_hash: upload(main), call_to_action: cta } };
    else {
      const cover = pickFile(doc, cr.id, "cover", "meta_ads", account.accountId, assets);
      if (!cover) { out.issues.push({ code: "VIDEO_COVER_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: Meta needs a cover image for this video.` }); return; }
      media.push({ assetId: cover.assetId, role: "cover" });
      story = { page_id: identity.pageId, video_data: { video_id: upload(main), image_hash: upload(cover), message: copy.primaryText, ...(copy.headline ? { title: copy.headline } : {}), call_to_action: cta } };
    }
    if (identity.instagramActorId) story.instagram_user_id = identity.instagramActorId;
    const cs = key(`${ss}a${ai}c`), as = key(`${ss}a${ai}`);
    const feed = feeds.get(ad), ig = instagram.get(ad);
    const omni = dest?.type === "web_and_app" && cr.format !== "collection" && dest.appId ? webAndAppLink(link, dest.appId, dest.storeUrl, dest.appName) : undefined;
    out.steps.push({ id: cs, label: `Creative ${ad.name}`, tool: "meta_create_adcreative", arguments: { name: ad.name, spec: { object_story_spec: story, ...(feed ? { asset_feed_spec: feed } : {}), ...(ig ? { instagram_user_id: ig } : {}), ...(omni ? { omnichannel_link_spec: omni } : {}) } } });
    out.steps.push({ id: as, label: `Ad ${ad.name}`, tool: "meta_create_ad", arguments: { name: ad.name, adSetId: parent, creativeId: ref(cs, "/result/id") } });
    out.fields.push({ targetId, stepId: as, path: "/name", value: ad.name, reason: `Name from the media plan (${refText}).` });
    out.provenance[feed ? `${targetId}/${cs}/spec/asset_feed_spec/bodies` : `${targetId}/${cs}/spec/object_story_spec/${main.kind === "image" ? "link_data" : "video_data"}/message`] = { source: "user", reference: `${refText}, creative ${cr.id}` };
    const uses = cr.format === "collection" && main.kind === "video" ? [{ targetId, stepId: cs, path: "/spec/object_story_spec/video_data/video_id" }] : [{ targetId, stepId: as }];
    out.groups.push({ id: key(`g_${as}`), label: cr.name.slice(0, 200), format: cr.format === "carousel" || cr.format === "collection" ? cr.format : main.kind, media, uses });
    out.ads++;
  }
  out.adSets = adSetCount;
  if (copyFormats.size) out.formats = [...new Set([...out.groups.map(g => g.format), ...copyFormats])] as Built["formats"];
  return out;
}

function tiktokTarget(doc: PlanDocument, campaigns: CampaignPlan[], account: ResolvedAccount, targetId: string, assets: Map<string, Asset>, refText: string): Built {
  const out: Built = { steps: [], fields: [], groups: [], provenance: {}, daily: 0, lifetime: false, ads: 0, issues: [] };
  const uploads = new Map<string, unknown>();
  const media = (pick: FilePick) => {
    if (pick.native) return { $asset: pick.assetId, field: "nativeId" };
    if (uploads.has(pick.assetId)) return uploads.get(pick.assetId);
    const step = key(`up_${pick.assetId}`), ext = pick.asset.mimeType.split("/")[1].replace("quicktime", "mov").replace("jpeg", "jpg");
    const fileName = `${pick.asset.name.replace(/\.[a-z0-9]+$/i, "").replace(/[^\w.-]+/g, "_").slice(0, 60)}_${pick.assetId.slice(-6)}.${ext}`;
    if (pick.kind === "video") {
      out.steps.push({ id: step, label: `Upload ${pick.asset.name}`, tool: "tiktok_upload_ad_video", arguments: { fileUrl: { $asset: pick.assetId, field: "url" }, fileName } });
      out.steps.push({ id: key(`${step}_ok`), label: `Wait for ${pick.asset.name}`, tool: "tiktok_get_uploaded_video", phase: "check", arguments: { videoId: ref(step, "/media/id", "video-id") }, ready: { path: "/ready", equals: true } });
    } else out.steps.push({ id: step, label: `Upload ${pick.asset.name}`, tool: "tiktok_upload_ad_image", arguments: { bytesBase64: { $asset: pick.assetId, field: "bytesBase64" }, fileName } });
    const value = ref(step, "/media/id", pick.kind === "video" ? "video-id" : "image-id");
    uploads.set(pick.assetId, value);
    return value;
  };
  campaigns.forEach((c, ci) => {
    const cs = key(`c${ci}`);
    const smart = SMART_PLUS_PLANNED.has(c.objective);
    if (!smart && SMART_PLUS_ONLY_OBJECTIVES.has(c.objective)) {
      const closed = legacyCutoffPassed();
      for (const lineId of new Set(c.adSets.map(s => s.lineId))) out.issues.push({ code: "TIKTOK_LEGACY_FLOW", blocking: closed, lineId, message: closed
        ? `TikTok no longer creates classic ${c.objective} campaigns since ${TIKTOK_LEGACY_CUTOFF}, and this objective is not prepared as Smart+ from a plan yet. Launch this line in Ads Manager or with the Smart+ tools.`
        : `TikTok stops creating classic ${c.objective} campaigns, and ad groups or ads under them, on ${TIKTOK_LEGACY_CUTOFF}. Publish this launch before then, or build it as Smart+.` });
      if (closed) return;
    }
    const conf: Record<string, unknown> = { campaign_name: c.campaignName, objective_type: c.objective, budget_optimize_on: c.budget.level === "campaign", ...(smart ? { sales_destination: "WEBSITE", request_id: smartPlusRequestId() } : {}) };
    if (c.budget.level === "campaign") {
      conf.budget_mode = c.budget.mode === "daily" ? smart ? "BUDGET_MODE_DYNAMIC_DAILY_BUDGET" : "BUDGET_MODE_DAY" : "BUDGET_MODE_TOTAL";
      if (smart && c.budget.mode === "daily") for (const lineId of new Set(c.adSets.map(s => s.lineId))) out.issues.push({ code: "SMART_PLUS_DAILY_AVERAGE", blocking: false, lineId, message: `${c.campaignName}: a Smart+ campaign budget is a daily average over the week, so a single day can spend more than ${c.budget.dailyBudget}.` });
      conf.budget = c.budget.mode === "daily" ? c.budget.dailyBudget : c.budget.lifetimeBudget;
      if (c.budget.mode === "daily") out.daily += c.budget.dailyBudget; else out.lifetime = true;
      out.provenance[`${targetId}/${cs}/configuration/budget`] = { source: "user", reference: refText };
    } else conf.budget_mode = "BUDGET_MODE_INFINITE";
    out.steps.push({ id: cs, label: `Campaign ${c.campaignName}`, tool: smart ? "tiktok_create_smart_plus_campaign" : "tiktok_create_campaign_advanced", arguments: { currency: account.currency, configuration: conf } });
    out.fields.push({ targetId, stepId: cs, path: "/configuration/campaign_name", value: c.campaignName, reason: `Name from the media plan (${refText}).` });
    c.adSets.forEach((s, si) => {
      const ss = key(`c${ci}s${si}`);
      const goal = TIKTOK_GOAL[s.optimizationGoal];
      const line = doc.lines.find(l => l.id === s.lineId);
      if (!goal) { out.issues.push({ code: "GOAL_NOT_PREPARED", blocking: true, lineId: s.lineId, message: `${s.optimizationGoal} ad groups are not prepared on TikTok yet.` }); return; }
      if (smart && !SMART_PLUS_GOALS.has(goal[0])) { out.issues.push({ code: "GOAL_NOT_PREPARED", blocking: true, lineId: s.lineId, message: `${s.name}: a Smart+ ${c.objective} ad group optimizes for conversions or value, not ${s.optimizationGoal}.` }); return; }
      if (smart && s.ads.length > SMART_PLUS_ADS_PER_ADGROUP) { out.issues.push({ code: "TIKTOK_ADGROUP_TOO_MANY_ADS", blocking: true, lineId: s.lineId, message: `${s.name}: ${s.ads.length} ads, and a TikTok Smart+ ad group holds at most ${SMART_PLUS_ADS_PER_ADGROUP}. Split this line into several ad groups of ${SMART_PLUS_ADS_PER_ADGROUP} ads or fewer in the plan.` }); return; }
      if (smart && s.brandSafety) out.issues.push({ code: "BRAND_SAFETY_SMART_PLUS", blocking: false, lineId: s.lineId, ruleIds: s.brandSafety.ruleIds, message: `${s.name}: a TikTok Smart+ ad group takes no inventory filter of its own; it applies the ad account's Brand Safety Hub setting. Check there that it matches rule ${s.brandSafety.ruleIds.join(", ")} (${s.brandSafety.native.brand_safety_type}).` });
      if (s.ads.length > TIKTOK_ADS_PER_ADGROUP) { out.issues.push({ code: "TIKTOK_ADGROUP_TOO_MANY_ADS", blocking: true, lineId: s.lineId, message: `${s.name}: ${s.ads.length} ads, and a TikTok ad group holds at most ${TIKTOK_ADS_PER_ADGROUP}. Split this line into several ad groups of ${TIKTOK_ADS_PER_ADGROUP} ads or fewer in the plan.` }); return; }
      const t = s.targeting.native as Record<string, unknown>;
      const who: Record<string, unknown> = { location_ids: t.location_ids, gender: t.gender ?? "GENDER_UNLIMITED" };
      for (const k of ["zipcode_ids", "age_groups", "languages", "operating_systems", "audience_ids", "excluded_audience_ids"]) if (t[k] != null) who[k] = t[k];
      const g: Record<string, unknown> = {
        campaign_id: ref(cs, "/result/campaign_id"), adgroup_name: s.name, ...s.placements.native,
        ...(smart ? { request_id: smartPlusRequestId(), targeting_optimization_mode: "MANUAL", targeting_spec: who } : who),
        schedule_type: "SCHEDULE_START_END", schedule_start_time: s.flight.startUtc, schedule_end_time: s.flight.endUtc,
        optimization_goal: goal[0], billing_event: goal[1], ...(smart ? {} : { pacing: "PACING_MODE_SMOOTH" }), ...s.bid.native,
      };
      if (smart && goal[0] === "VALUE" && g.bid_type === "BID_TYPE_NO_BID") g.deep_bid_type = "VO_HIGHEST_VALUE";
      if (["CLICK", "CONVERT", "VALUE"].includes(goal[0]) && line?.destination.type !== "app") g.promotion_type = "WEBSITE";
      if (s.frequencyCap && goal[0] === "REACH") Object.assign(g, s.frequencyCap.native);
      if (s.conversion && ["CONVERT", "VALUE"].includes(goal[0])) { g.pixel_id = s.conversion.pixel; if (s.conversion.event) g.optimization_event = s.conversion.event; }
      if (s.brandSafety && !smart) {
        g.brand_safety_type = s.brandSafety.native.brand_safety_type;
        if (!["REACH", "VIDEO_VIEWS"].includes(c.objective)) out.issues.push({ code: "BRAND_SAFETY_ALLOWLIST", blocking: false, lineId: s.lineId, message: `${s.name}: TikTok applies inventory filters (${s.brandSafety.ruleIds.join(", ")}) to ${c.objective.toLowerCase()} campaigns for allowlisted advertisers only, and refuses the ad group otherwise. If the account is not, limit the rule to the other platforms in the plan file and import it again.` });
      }
      if (s.dayparting) g.dayparting = s.dayparting.native.dayparting;
      const budget = budgetOf(doc, s);
      if (budget && "daily" in budget) { g.budget_mode = "BUDGET_MODE_DAY"; g.budget = budget.daily; out.daily += budget.daily; }
      else if (budget) { g.budget_mode = "BUDGET_MODE_TOTAL"; g.budget = budget.lifetime; out.lifetime = true; if (budget.paced) out.issues.push(pacedWarning(s)); }
      out.steps.push({ id: ss, label: `Ad group ${s.name}`, tool: smart ? "tiktok_create_smart_plus_adgroup" : "tiktok_create_adgroup", arguments: { currency: account.currency, configuration: g } });
      out.fields.push({ targetId, stepId: ss, path: "/configuration/adgroup_name", value: s.name, reason: `Name from the media plan (${refText}).` });
      const where = smart ? "/configuration/targeting_spec" : "/configuration";
      if (Array.isArray(t.location_ids)) out.fields.push({ targetId, stepId: ss, path: `${where}/location_ids`, value: t.location_ids as string[], reason: `Market of line ${s.lineId}${s.targeting.place ? ", found in TikTok's location catalogue" : ""}.` });
      if (Array.isArray(t.zipcode_ids)) out.provenance[`${targetId}/${ss}${where}/zipcode_ids`] = { source: "provider", reference: `TikTok targeting search (tiktok_search_locations), postal codes of the market of line ${s.lineId}` };
      if (g.budget != null) out.provenance[`${targetId}/${ss}/configuration/budget`] = { source: "user", reference: `${refText}, line ${s.lineId}` };
      const brand = doc.brands.find(b => b.id === line?.brandId);
      const identity = brand?.identities.find(i => i.platform === "tiktok_ads" && (!i.accountRef || i.accountRef === c.accountRef)) as { identityType: string; identityId: string; authorizedBcId?: string } | undefined;
      if (!identity) { out.issues.push({ code: "IDENTITY_MISSING", blocking: true, lineId: s.lineId, message: `No TikTok identity for ${brand?.name ?? "this brand"} on ${account.accountId}.` }); return; }
      const creatives: Record<string, unknown>[] = [], groups: Group[] = [];
      for (const ad of s.ads) {
        const cr = doc.creatives.find(x => x.id === ad.creativeId)!;
        const copy = cr.copy.find(x => x.language === ad.language) ?? (cr.copy.length === 1 ? cr.copy[0] : undefined);
        const main = pickFile(doc, cr.id, "main", "tiktok_ads", account.accountId, assets);
        if (!main) { out.issues.push({ code: "MEDIA_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: no file for TikTok account ${account.accountId}.` }); continue; }
        if (main.kind !== "video") { out.issues.push({ code: "TIKTOK_IMAGE_NOT_PREPARED", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: a single image on TikTok placement needs a carousel with music; not prepared from a plan yet.` }); continue; }
        const cover = pickFile(doc, cr.id, "cover", "tiktok_ads", account.accountId, assets);
        if (!cover) { out.issues.push({ code: "VIDEO_COVER_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: TikTok needs a cover image for this video.` }); continue; }
        if (!ad.url && line?.destination.type !== "app") { out.issues.push({ code: "DESTINATION_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${ad.name}: no destination URL.` }); continue; }
        if (!copy?.primaryText) { out.issues.push({ code: "COPY_MISSING", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: no ad text in ${ad.language}.` }); continue; }
        const cta = tiktokCta(copy.cta ?? "LEARN_MORE");
        if (!cta) { out.issues.push({ code: "CTA_UNSUPPORTED", blocking: true, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: TikTok has no ${copy.cta} button. Use one of LEARN_MORE, SIGN_UP, SHOP_NOW, CONTACT_US, DOWNLOAD_NOW, BOOK_NOW, GET_QUOTE, SUBSCRIBE.` }); continue; }
        const who = { identity_type: identity.identityType, identity_id: identity.identityId, ...(identity.authorizedBcId ? { identity_authorized_bc_id: identity.authorizedBcId } : {}) };
        creatives.push(smart
          ? { ad_name: ad.name, creative_list: [{ creative_info: { ad_format: "SINGLE_VIDEO", video_info: { video_id: media(main) }, image_info: [{ web_uri: media(cover) }], ...who } }], ad_text_list: [{ ad_text: copy.primaryText.slice(0, 100) }], ...(ad.url ? { landing_page_url_list: [{ landing_page_url: ad.url }] } : {}), ...(SMART_PLUS_DYNAMIC_CTA.has(identity.identityType) ? {} : { call_to_action_list: [{ call_to_action: cta }] }), ad_configuration: { creative_auto_add_toggle: false, creative_auto_enhancement_strategy_list: [], product_info_enabled: "UNSET" } }
          : { ad_name: ad.name, ad_format: "SINGLE_VIDEO", video_id: media(main), image_ids: [media(cover)], ...who, ad_text: copy.primaryText.slice(0, 100), ...(ad.url ? { landing_page_url: ad.url } : {}), call_to_action: cta });
        groups.push({ id: "", label: cr.name.slice(0, 200), format: "video", media: [{ assetId: main.assetId, role: "variant" }, { assetId: cover.assetId, role: "cover" }], uses: [] });
      }
      if (!creatives.length) return;
      if (smart && SMART_PLUS_DYNAMIC_CTA.has(identity.identityType)) out.issues.push({ code: "SMART_PLUS_DYNAMIC_CTA", blocking: false, lineId: s.lineId, message: `${s.name}: with a ${identity.identityType} identity TikTok Smart+ refuses a fixed button and shows its own dynamic call to action instead of the plan's.` });
      if (smart) {
        creatives.forEach((cr, i) => {
          const as = key(`${ss}ad${i + 1}`);
          out.steps.push({ id: as, label: `Ad ${String(cr.ad_name)}`, tool: "tiktok_create_smart_plus_ad", arguments: { configuration: { adgroup_id: ref(ss, "/result/adgroup_id"), ...cr } } });
          out.fields.push({ targetId, stepId: as, path: "/configuration/ad_name", value: String(cr.ad_name), reason: `Name from the media plan (${refText}).` });
          out.groups.push({ ...groups[i], id: key(`g_${as}`), uses: [{ targetId, stepId: as, path: "/configuration/creative_list/0" }] });
          out.provenance[`${targetId}/${as}/configuration/ad_text_list/0/ad_text`] = { source: "user", reference: `${refText}, creative copy` };
        });
        out.ads += creatives.length;
        return;
      }
      const parts = Math.ceil(creatives.length / TIKTOK_ADS_PER_CALL);
      for (let k = 0; k < parts; k++) {
        const as = key(`${ss}ads${k ? k + 1 : ""}`), slice = creatives.slice(k * TIKTOK_ADS_PER_CALL, (k + 1) * TIKTOK_ADS_PER_CALL);
        out.steps.push({ id: as, label: `${slice.length} ad${slice.length > 1 ? "s" : ""} in ${s.name}${parts > 1 ? ` (${k + 1}/${parts})` : ""}`, tool: "tiktok_create_ads", arguments: { configuration: { adgroup_id: ref(ss, "/result/adgroup_id"), creatives: slice } } });
        slice.forEach((cr, i) => {
          out.fields.push({ targetId, stepId: as, path: `/configuration/creatives/${i}/ad_name`, value: String(cr.ad_name), reason: `Name from the media plan (${refText}).` });
          out.groups.push({ ...groups[k * TIKTOK_ADS_PER_CALL + i], id: key(`g_${as}_${i}`), uses: [{ targetId, stepId: as, path: `/configuration/creatives/${i}` }] });
          out.provenance[`${targetId}/${as}/configuration/creatives/${i}/ad_text`] = { source: "user", reference: `${refText}, creative copy` };
        });
      }
      out.ads += creatives.length;
    });
  });
  return out;
}

const BUILDERS: Record<string, { tag: string; build: (ctx: BuildContext) => Built }> = {
  meta_ads: { tag: "meta", build: x => metaTarget(x.doc, x.campaigns, x.account, x.targetId, x.assets, x.refText, x.copies) },
  tiktok_ads: { tag: "tiktok", build: x => tiktokTarget(x.doc, x.campaigns, x.account, x.targetId, x.assets, x.refText) },
  ...OTHER_TARGETS,
};
const targetBase = (account: ResolvedAccount) => key(`${BUILDERS[account.platform]?.tag ?? account.platform}_${account.accountId}`).slice(0, 40);
const buildTarget = (doc: PlanDocument, campaigns: CampaignPlan[], account: ResolvedAccount, targetId: string, assets: Map<string, Asset>, refText: string, planId?: string, copies?: Map<string, CopyBuild>): Built => {
  const builder = BUILDERS[account.platform];
  if (builder) {
    const built = builder.build({ doc, campaigns, account, targetId, assets, refText, planId, copies });
    if (account.platform !== "meta_ads") for (const c of campaigns) for (const s of c.adSets) {
      const level = doc.lines.find(l => l.id === s.lineId)?.copyOf?.level;
      if (level === "adset" || level === "ad") built.issues.push({ code: "COPY_LEVEL_NOT_PREPARED", blocking: true, lineId: s.lineId, message: `${s.name}: copying ${level === "adset" ? "ad sets into a new campaign" : "ads into a new ad set"} of the plan is prepared on Meta; on ${account.platform} copy the whole campaign (copyOf level campaign).` });
    }
    return built;
  }
  return { steps: [], fields: [], groups: [], provenance: {}, daily: 0, lifetime: false, ads: 0, issues: campaigns.flatMap(c => c.lineIds.map(lineId => ({ code: "PLATFORM_NOT_PREPARED", blocking: true, lineId, message: `${account.platform} lines are not prepared from a media plan yet.` }))) };
};

function mergeGroups(groups: Group[]): Group[] {
  const out: Group[] = [], open = new Map<string, Group>();
  for (const g of groups) {
    const sig = `${g.format}|${g.media.map(m => `${m.assetId}:${m.role}`).join(",")}`;
    let merged = open.get(sig);
    if (!merged || merged.uses.length + g.uses.length > MAX_USES) { merged = { ...g, id: key(`g_${out.length + 1}`), uses: [] }; out.push(merged); open.set(sig, merged); }
    merged.uses.push(...g.uses);
  }
  return out;
}

export function compose(doc: PlanDocument, campaigns: CampaignPlan[], accounts: ResolvedAccount[], ref: { planId: string; version: number; name: string; maxAssets?: number; copies?: Map<string, CopyBuild> }): Composition {
  const refText = `media plan ${ref.name} v${ref.version}`;
  const maxAssets = Math.min(MAX_ASSETS, ref.maxAssets ?? MAX_ASSETS);
  const blocked: Composition["blocked"] = [];
  const ready: CampaignPlan[] = [];
  for (const c of campaigns) {
    const issues = c.issues.filter(i => i.blocking);
    if (issues.length) blocked.push({ campaignKey: c.campaignKey, lineIds: c.lineIds, issues }); else ready.push(c);
  }
  type Unit = { account: ResolvedAccount; campaigns: CampaignPlan[]; built: Built; assets: Map<string, Asset>; groups: number };
  type Size = { steps: number; media: number; groups: number; fields: number };
  const sizeOf = (built: Built, assets: Map<string, Asset>): Size => ({ steps: built.steps.length, media: assets.size, groups: mergeGroups(built.groups).length, fields: built.fields.length });
  const tooLarge = (t: Size, c: CampaignPlan): Issue | null => {
    const why = t.steps > MAX_STEPS ? { code: "CAMPAIGN_TOO_LARGE_FOR_ONE_LAUNCH", text: `needs ${t.steps} creation steps, and one launch takes at most ${MAX_STEPS} on an account` }
      : t.media > maxAssets ? { code: "CAMPAIGN_TOO_MANY_MEDIA", text: `uses ${t.media} media, and one launch takes at most ${maxAssets} on this plan` }
      : t.groups > MAX_GROUPS ? { code: "CAMPAIGN_TOO_MANY_CREATIVES", text: `shows ${t.groups} different creatives, and one launch shows at most ${MAX_GROUPS}` }
      : t.fields > MAX_FIELDS ? { code: "CAMPAIGN_TOO_MANY_VALUES", text: `carries ${t.fields} names and markets from the plan, and one launch takes at most ${MAX_FIELDS}` } : null;
    return why && { code: why.code, blocking: true, lineIds: c.lineIds, message: `${c.campaignName} ${why.text}. Split it into several campaigns in the plan.` };
  };
  const byAccount = new Map<string, CampaignPlan[]>();
  for (const c of ready) {
    const acc = accounts.find(a => a.accountRef === c.accountRef);
    if (!acc) { blocked.push({ campaignKey: c.campaignKey, lineIds: c.lineIds, issues: [{ code: "ACCOUNT_UNRESOLVED", blocking: true, lineIds: c.lineIds, message: `${doc.accounts.find(a => a.id === c.accountRef)?.accountName ? `The plan account ${doc.accounts.find(a => a.id === c.accountRef)!.accountName}` : "This line's plan account"} is not matched to an account selected in this workspace yet.` }] }); continue; }
    byAccount.set(`${acc.platform}:${acc.accountId}`, [...(byAccount.get(`${acc.platform}:${acc.accountId}`) ?? []), c]);
  }
  const units: Unit[] = [];
  for (const [k, cs] of byAccount) {
    const account = accounts.find(a => `${a.platform}:${a.accountId}` === k)!;
    let batch: CampaignPlan[] = [];
    const flush = () => { if (!batch.length) return; const assets = new Map<string, Asset>(); const built = buildTarget(doc, batch, account, targetBase(account), assets, refText, ref.planId, ref.copies); units.push({ account, campaigns: batch, built, assets, groups: mergeGroups(built.groups).length }); batch = []; };
    const build = (cs: CampaignPlan[]) => { const assets = new Map<string, Asset>(); return sizeOf(buildTarget(doc, cs, account, "t", assets, refText, ref.planId, ref.copies), assets); };
    const whole = (c: CampaignPlan) => c.lineIds.some(id => doc.lines.find(l => l.id === id)?.copyOf?.level === "campaign");
    for (const c of cs.filter(whole)) {
      const assets = new Map<string, Asset>(), built = copyTarget(doc, c, ref.copies, assets), bad = built.issues.filter(i => i.blocking);
      if (bad.length) { blocked.push({ campaignKey: c.campaignKey, lineIds: c.lineIds, issues: bad }); continue; }
      units.push({ account, campaigns: [c], built, assets, groups: mergeGroups(built.groups).length });
    }
    for (const c of cs.filter(c => !whole(c))) {
      let trial = build([...batch, c]);
      if (tooLarge(trial, c) && batch.length) { flush(); trial = build([c]); }
      const why = tooLarge(trial, c);
      if (why) { blocked.push({ campaignKey: c.campaignKey, lineIds: c.lineIds, issues: [why] }); continue; }
      batch.push(c);
    }
    flush();
  }
  const clean: Unit[] = [];
  for (const u of units) {
    const bad = new Set(u.built.issues.filter(i => i.blocking).map(i => i.lineId).filter(Boolean) as string[]);
    if (!bad.size) { clean.push(u); continue; }
    const keep = u.campaigns.filter(c => !c.lineIds.some(l => bad.has(l)));
    for (const c of u.campaigns.filter(c => c.lineIds.some(l => bad.has(l)))) blocked.push({ campaignKey: c.campaignKey, lineIds: c.lineIds, issues: u.built.issues.filter(i => i.blocking && i.lineId && c.lineIds.includes(i.lineId)) });
    if (!keep.length) continue;
    const assets = new Map<string, Asset>();
    const built = buildTarget(doc, keep, u.account, targetBase(u.account), assets, refText, ref.planId, ref.copies);
    clean.push({ account: u.account, campaigns: keep, built, assets, groups: mergeGroups(built.groups).length });
  }
  const proposals: ComposedProposal[] = [];
  const byCurrency = new Map<string, Unit[]>();
  for (const u of clean) byCurrency.set(u.account.currency, [...(byCurrency.get(u.account.currency) ?? []), u]);
  for (const [currency, us] of byCurrency) {
    let pack: Unit[] = [], assetCount = 0, groupCount = 0, fieldCount = 0;
    const emit = () => {
      if (!pack.length) return;
      const seen = new Map<string, number>();
      const targets: Target[] = pack.map(u => { const base = targetBase(u.account); const n = (seen.get(base) ?? 0) + 1; seen.set(base, n); const shown = [...new Set(u.built.groups.map(g => g.format as Target["formats"][number]))]; return { id: n > 1 ? key(`${base}_${n}`) : base, platform: u.account.platform as Target["platform"], accountId: u.account.accountId, currency, formats: u.built.formats ?? (shown.length ? shown : ["image"]), steps: u.built.steps }; });
      const fix = <T extends { targetId: string }>(x: T, i: number) => ({ ...x, targetId: targets[i].id });
      const fields = pack.flatMap((u, i) => u.built.fields.map(f => fix(f, i)));
      const groups = mergeGroups(pack.flatMap((u, i) => u.built.groups.map(g => ({ ...g, uses: g.uses.map(x => fix(x, i)) }))));
      const provenance = Object.fromEntries(pack.flatMap((u, i) => Object.entries(u.built.provenance).map(([k, v]) => [k.replace(/^[^/]+/, targets[i].id), v])));
      const allDaily = pack.every(u => !u.built.lifetime);
      const daily = Math.round(pack.reduce((s, u) => s + u.built.daily, 0) * 100) / 100;
      const assets = [...new Map(pack.flatMap(u => [...u.assets])).values()];
      const lines = [...new Set(pack.flatMap(u => u.campaigns.flatMap(c => c.lineIds)))];
      const keys = pack.flatMap(u => u.campaigns.map(c => c.campaignKey));
      const plan: LaunchPlanInput = {
        title: `${ref.name}: ${keys.length} campaign${keys.length > 1 ? "s" : ""}`.slice(0, 200),
        brief: briefOf(doc, pack.flatMap(u => u.campaigns), refText),
        intent: "create", activate: false, assets, targets,
        ...(groups.length ? { creativeGroups: groups } : {}),
        requirements: { ...(allDaily && daily > 0 ? { dailyBudget: { currency, maximum: daily } } : {}), fields },
        provenance,
      };
      const stepLines: Record<string, string[]> = {};
      pack.forEach((u, i) => { for (const st of u.built.steps) { const m = st.id.match(/^c(\d+)(?:s(\d+))?/); const c = m ? u.campaigns[Number(m[1])] : undefined; if (!c) continue; const s = m![2] != null ? c.adSets[Number(m![2])] : undefined; stepLines[`${targets[i].id}/${st.id}`] = s ? [s.lineId] : c.lineIds; } });
      const setsOf = (u: Unit) => u.built.adSets ?? u.campaigns.reduce((t, c) => t + c.adSets.length, 0);
      const byPlatform = (n: (u: Unit) => number) => pack.reduce<Record<string, number>>((m, u) => ({ ...m, [u.account.platform]: (m[u.account.platform] ?? 0) + n(u) }), {});
      proposals.push({ stepLines, plan, platforms: [...new Set(pack.map(u => u.account.platform))], accounts: pack.map(u => ({ platform: u.account.platform, accountId: u.account.accountId })), lineIds: lines, campaignKeys: keys, ads: pack.reduce((s, u) => s + u.built.ads, 0), adsByPlatform: byPlatform(u => u.built.ads), adSetsByPlatform: byPlatform(setsOf), campaigns: keys.length, adSets: pack.reduce((s, u) => s + setsOf(u), 0) });
      pack = []; assetCount = 0; groupCount = 0; fieldCount = 0;
    };
    for (const u of us) {
      if (pack.length >= MAX_TARGETS || assetCount + u.assets.size > maxAssets || groupCount + u.groups > MAX_GROUPS || fieldCount + u.built.fields.length > MAX_FIELDS) emit();
      pack.push(u); assetCount += u.assets.size; groupCount += u.groups; fieldCount += u.built.fields.length;
    }
    emit();
  }
  const warnings = clean.flatMap(u => u.built.issues.filter(i => !i.blocking));
  return { proposals, blocked, warnings };
}

function briefOf(doc: PlanDocument, campaigns: CampaignPlan[], refText: string) {
  const lines = campaigns.flatMap(c => c.adSets.map(s => `- ${c.campaignName} / ${s.name}: ${s.ads.length} ad${s.ads.length > 1 ? "s" : ""}, ${s.flight.start.slice(0, 10)} to ${s.flight.end.slice(0, 10)}${s.budget?.mode === "daily" ? `, ${s.budget.schedule[0]?.dailyBudget} ${s.budget.currency}/day${s.budget.schedule.length > 1 ? ` then ${s.budget.schedule.slice(1).map(x => `${x.dailyBudget} from ${x.start}`).join(", ")}` : ""}` : s.budget?.mode === "lifetime" ? `, ${s.budget.lifetimeBudget} ${s.budget.currency} lifetime` : ""}`));
  const head = `Prepared from the ${refText} (${doc.frame.period.start} to ${doc.frame.period.end}). Names, dates, budgets, targeting and copy come from the plan; everything is created paused.`;
  let brief = `${head}\n${lines.join("\n")}`;
  if (brief.length > MAX_BRIEF) brief = `${brief.slice(0, MAX_BRIEF - 40)}\n… and more lines in the plan.`;
  return brief;
}
