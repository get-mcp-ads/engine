import { SNAP_CREATIVE_CTAS } from "../../sources/snapchat_ads/validation";
import type { AdSetPlan } from "../translate";
import { copyOf, identityOf, key, newBuilt, oneDaily, pacedMessage, pickFile, ref, type BuildContext, type Built, type FilePick, type PlatformTarget, type Step } from "./shared";

const AWE = "AWARENESS_AND_ENGAGEMENT";
const OBJECTIVE: Record<string, string | undefined> = { awareness: AWE, video_views: AWE, engagement: AWE, traffic: "TRAFFIC", leads: "LEADS", sales: "SALES", app_promotion: "APP_PROMOTION" };
const GOAL: Record<string, [string, string[]] | undefined> = { reach: ["IMPRESSIONS", [AWE]], impressions: ["IMPRESSIONS", [AWE]], video_views: ["VIDEO_VIEWS", [AWE]], thruplay: ["VIDEO_VIEWS_15_SEC", [AWE]], link_clicks: ["SWIPES", ["TRAFFIC"]], landing_page_views: ["LANDING_PAGE_VIEW", ["TRAFFIC"]] };
const GOAL_WHY: Record<string, string> = {
  conversions: "Snapchat conversion goals need a Snap Pixel, which the plan does not carry yet.",
  value: "Snapchat conversion goals need a Snap Pixel, which the plan does not carry yet.",
  leads: "Snapchat lead form ads are not prepared from a media plan yet.",
  app_installs: "Snapchat app install ads need a Snap App ID, which the plan does not carry yet.",
  engagement: "Snapchat engagement goals (Story opens, Lens uses) are not prepared from a media plan yet.",
};
const PROFILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEADLINE_MAX = 34, BRAND_MAX = 32;
const IMAGE_MAX = 5_000_000, PART = 8 * 1024 * 1024;
const MIN_PER_DAY = 5;
const SAMPLE = "00000000-0000-4000-8000-000000000000";
const uuid = (step: string, path: string) => ref(step, path, SAMPLE);
const micro = (n: number) => Math.round(n * 1e6);
const daysOf = (s: AdSetPlan) => Math.max(1, Math.ceil((Date.parse(s.flight.endUtc) - Date.parse(s.flight.startUtc)) / 86_400_000));

function build(ctx: BuildContext): Built {
  const { doc, campaigns, account, targetId, assets, refText } = ctx;
  const out = newBuilt();
  const media: Step[] = [];
  const uploaded = new Map<string, unknown>();
  const block = (lineId: string, code: string, message: string, creativeId?: string) => out.issues.push({ code, blocking: true, lineId, ...(creativeId ? { creativeId } : {}), message });

  const topSnap = (pick: FilePick, size: number | undefined, lineId: string, creativeId: string): unknown => {
    if (pick.native) return { $asset: pick.assetId, field: "nativeId" };
    if (uploaded.has(pick.assetId)) return uploaded.get(pick.assetId);
    const name = pick.asset.name, base = pick.assetId, created = key(`${base}_new`), source = { $asset: pick.assetId, field: "url" };
    if (pick.kind === "image") {
      if (size != null && size > IMAGE_MAX) { block(lineId, "MEDIA_TOO_LARGE", `${name}: Snapchat takes images up to 5 MB. Supply a lighter 9:16 original.`, creativeId); return null; }
      const up = key(`${base}_up`);
      media.push({ id: created, label: `Snapchat media ${name}`.slice(0, 200), tool: "snapchat_create_media", arguments: { spec: { name: name.slice(0, 375), type: "IMAGE" } } });
      media.push({ id: up, label: `Upload ${name}`.slice(0, 200), tool: "snapchat_upload_frozen_image", arguments: { mediaId: uuid(created, "/media/0/media/id"), sourceUrl: source } });
      media.push({ id: key(`${base}_ok`), label: `Wait for ${name}`.slice(0, 200), tool: "snapchat_get_media_status", phase: "check", arguments: { mediaId: uuid(up, "/result/mediaId") }, ready: { path: "/ready", equals: true } });
      uploaded.set(pick.assetId, uuid(up, "/result/mediaId"));
      return uploaded.get(pick.assetId);
    }
    if (!size) { block(lineId, "MEDIA_SIZE_UNKNOWN", `${name}: Snapchat uploads a video in 8 MiB parts, and the plan does not give this file's size (byteLength). Relink the media in the plan.`, creativeId); return null; }
    const prep = key(`${base}_prep`), fin = key(`${base}_fin`), n = Math.ceil(size / PART);
    const receipt = ref(prep, "/result/uploadReceipt", "receipt");
    media.push({ id: created, label: `Snapchat media ${name}`.slice(0, 200), tool: "snapchat_create_media", arguments: { spec: { name: name.slice(0, 375), type: "VIDEO" } } });
    media.push({ id: prep, label: `Prepare upload of ${name}`.slice(0, 200), tool: "snapchat_prepare_frozen_upload", arguments: { mediaId: uuid(created, "/media/0/media/id"), sourceUrl: source } });
    const parts = Array.from({ length: n }, (_, i) => key(`${base}_p${i + 1}`));
    parts.forEach((id, i) => media.push({ id, label: `Upload ${name}${n > 1 ? ` (part ${i + 1}/${n})` : ""}`.slice(0, 200), tool: "snapchat_upload_frozen_part", arguments: { sourceUrl: source, partNumber: i + 1, uploadReceipt: receipt } }));
    media.push({ id: fin, label: `Finalize ${name}`.slice(0, 200), tool: "snapchat_finalize_frozen_upload", arguments: { uploadReceipt: receipt, partReceipts: parts.map(p => ref(p, "/result/partReceipt", "part")) } });
    media.push({ id: key(`${base}_ok`), label: `Wait for ${name}`.slice(0, 200), tool: "snapchat_get_media_status", phase: "check", arguments: { mediaId: uuid(fin, "/result/mediaId") }, ready: { path: "/ready", equals: true } });
    uploaded.set(pick.assetId, uuid(fin, "/result/mediaId"));
    return uploaded.get(pick.assetId);
  };

  const bidOf = (s: AdSetPlan): Record<string, unknown> | string => {
    if (s.bid.strategy === "lowest_cost") return { bid_strategy: "AUTO_BID" };
    if (s.bid.strategy === "bid_cap") return typeof s.bid.amount === "number" && s.bid.amount > 0 ? { bid_strategy: "LOWEST_COST_WITH_MAX_BID", bid_micro: micro(s.bid.amount) } : "A maximum bid line needs its bid amount in the plan.";
    if (s.bid.strategy === "cost_cap") return "Target cost bidding is not prepared on Snapchat yet. Use lowest cost or a maximum bid.";
    return "Snapchat retired minimum ROAS bidding (10 February 2025). Use lowest cost or a maximum bid.";
  };

  campaigns.forEach((c, ci) => {
    const cs = key(`c${ci}`), cbo = c.budget.level === "campaign" ? c.budget : null;
    const starts = c.adSets.map(s => s.flight).sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
    const ends = c.adSets.map(s => s.flight).sort((a, b) => Date.parse(b.endUtc) - Date.parse(a.endUtc));
    const spec: Record<string, unknown> = { name: c.campaignName, start_time: starts[0]?.start, end_time: ends[0]?.end, buy_model: "AUCTION", objective_v2_properties: { objective_v2_type: c.objective } };
    if (cbo) {
      const goals = new Set(c.adSets.map(s => GOAL[s.optimizationGoal]?.[0] ?? s.optimizationGoal)), bids = new Set(c.adSets.map(s => { const b = bidOf(s); return typeof b === "string" ? b : String(b.bid_strategy); }));
      if (goals.size > 1 || bids.size > 1) for (const lineId of c.lineIds) block(lineId, "SNAP_SMART_BUDGET_MIXED", `${c.campaignName}: a Snapchat campaign budget (Smart Budgets) shares one optimization goal and one bid strategy across its ad squads. Align its lines or give each its own budget.`);
      const first = c.adSets[0], b = first && bidOf(first);
      spec.pacing_level = "CAMPAIGN";
      spec.shared_properties = { shared_optimization_goal: GOAL[first?.optimizationGoal ?? ""]?.[0] ?? first?.optimizationGoal, shared_ad_squad_bid_strategy: b && typeof b !== "string" ? b.bid_strategy : "AUTO_BID" };
      if (cbo.mode === "daily") {
        spec.daily_budget_micro = micro(cbo.dailyBudget); out.daily += cbo.dailyBudget;
        if (cbo.dailyBudget < MIN_PER_DAY) for (const lineId of c.lineIds) block(lineId, "BUDGET_BELOW_PLATFORM_MIN", `${c.campaignName}: ${cbo.dailyBudget} ${account.currency} a day, below Snapchat's minimum of ${MIN_PER_DAY}.`);
      } else {
        spec.lifetime_spend_cap_micro = micro(cbo.lifetimeBudget); out.lifetime = true;
        const days = Math.max(...c.adSets.map(daysOf));
        if (cbo.lifetimeBudget < MIN_PER_DAY * days) for (const lineId of c.lineIds) block(lineId, "BUDGET_BELOW_PLATFORM_MIN", `${c.campaignName}: ${cbo.lifetimeBudget} ${account.currency} for ${days} days, and Snapchat needs at least ${MIN_PER_DAY} per day of flight (${MIN_PER_DAY * days}).`);
      }
      out.provenance[`${targetId}/${cs}/spec/${cbo.mode === "daily" ? "daily_budget_micro" : "lifetime_spend_cap_micro"}`] = { source: "user", reference: refText };
    }
    out.steps.push({ id: cs, label: `Campaign ${c.campaignName}`.slice(0, 200), tool: "snapchat_create_campaign", arguments: { spec } });
    out.fields.push({ targetId, stepId: cs, path: "/spec/name", value: c.campaignName, reason: `Name from the media plan (${refText}).` });

    c.adSets.forEach((s, si) => {
      const ss = key(`c${ci}s${si}`), line = doc.lines.find(l => l.id === s.lineId);
      const issues = out.issues.length;
      const goal = GOAL[s.optimizationGoal];
      if (!goal) block(s.lineId, "GOAL_NOT_PREPARED", GOAL_WHY[s.optimizationGoal] ?? `${s.optimizationGoal} ad squads are not prepared on Snapchat yet.`);
      else if (!goal[1].includes(c.objective)) block(s.lineId, "GOAL_NOT_PREPARED", `${s.optimizationGoal} ad squads under a ${c.objective} Snapchat campaign are not prepared yet.`);
      const bid = bidOf(s);
      if (typeof bid === "string") block(s.lineId, "BID_NOT_PREPARED", bid);
      if (line?.platformSubtype) block(s.lineId, "SUBTYPE_NOT_PREPARED", `Snapchat ${line.platformSubtype} lines are not prepared from a media plan yet. Leave the subtype empty for Snap Ads (one Top Snap per ad).`);
      if (line && line.automation !== "manual") block(s.lineId, "AUTOMATION_NOT_PREPARED", `${line.automation} is a Meta or TikTok automation; Snapchat lines are manual.`);
      if (line?.buyingType === "reservation") block(s.lineId, "RESERVATION_NOT_PREPARED", "Snapchat reserved buying is not prepared from a media plan. Use auction.");
      if (s.dayparting) block(s.lineId, "DAYPARTING_NOT_PREPARED", `Snapchat ad scheduling (${s.dayparting.ruleIds.join(", ")}) is not prepared from a media plan yet.`);
      const safety = s.brandSafety && (s.brandSafety.inventoryFilter === "limited" && !s.brandSafety.blockLists.length ? { inventory_option: "LIMITED_INVENTORY" } : null);
      if (safety === null) block(s.lineId, "BRAND_SAFETY_NOT_PREPARED", `Snapchat brand safety (${s.brandSafety!.ruleIds.join(", ")}): only limited inventory without block lists is prepared from a media plan yet.`);

      const t = s.targeting, countries = (t.countries as string[] | undefined) ?? [];
      const place = t.place as { geo: { geos?: Record<string, unknown>[] }; language?: { languages?: string[] } } | undefined;
      const geos = place ? place.geo.geos ?? [] : countries.map(x => ({ country_code: x.toLowerCase() }));
      const targeting: Record<string, unknown> = { geos };
      const demo: Record<string, unknown> = {};
      const lo = t.ageMin as number | undefined, hi = t.ageMax as number | undefined;
      if (lo != null) { if (lo > 35) block(s.lineId, "AGE_RANGE_UNSUPPORTED", `Snapchat targets a minimum age of 35 at most, and this line starts at ${lo}.`); else demo.min_age = lo; }
      if (hi != null && hi < 65) { if (hi > 55) block(s.lineId, "AGE_RANGE_UNSUPPORTED", `Snapchat targets a maximum age of 55 at most, or no maximum: this line stops at ${hi}. Use 55 or 65.`); else demo.max_age = hi; }
      const genders = (t.genders as string[] | undefined) ?? [];
      if (new Set(genders).size === 1) demo.gender = genders[0] === "male" ? "MALE" : "FEMALE";
      if (Array.isArray(t.languages) && t.languages.length) demo.languages = place ? (place.language?.languages ?? []).filter(l => (t.languages as string[]).some(x => x.slice(0, 2).toLowerCase() === l.slice(0, 2).toLowerCase())) : t.languages;
      else if (geos.length > 1) block(s.lineId, "SNAP_LANGUAGE_REQUIRED", "Snapchat targets several countries only with one language: turn on language targeting for this market.");
      if (Object.keys(demo).length) targeting.demographics = [demo];
      if (Array.isArray(t.os) && t.os.length) block(s.lineId, "OS_TARGETING_NOT_PREPARED", "Snapchat device targeting is not prepared from a media plan yet.");
      const ids = (xs: unknown) => ((xs as { nativeId: string | null }[] | undefined) ?? []).map(a => a.nativeId).filter((x): x is string => !!x);
      const segments = [{ segment_id: ids(t.includeAudiences), operation: "INCLUDE" }, { segment_id: ids(t.excludeAudiences), operation: "EXCLUDE" }].filter(x => x.segment_id.length);
      if (segments.length) targeting.segments = segments;

      const sq: Record<string, unknown> = { name: s.name, type: "SNAP_ADS", start_time: s.flight.start, end_time: s.flight.end, targeting, placement_v2: { config: "AUTOMATIC" }, billing_event: "IMPRESSION", optimization_goal: goal?.[0] ?? s.optimizationGoal, ...(typeof bid === "string" ? {} : bid) };
      if (cbo) sq.delivery_constraint = cbo.mode === "daily" ? "DAILY_BUDGET" : "LIFETIME_BUDGET";
      else if (s.budget?.mode === "daily") {
        const daily = oneDaily(ctx.doc, s);
        if (daily == null) { block(s.lineId, "BUDGET_SCHEDULE_NOT_PREPARED", pacedMessage(s.name)); return; }
        if (daily < MIN_PER_DAY) block(s.lineId, "BUDGET_BELOW_PLATFORM_MIN", `${s.name}: ${daily} ${account.currency} a day, below Snapchat's ad squad minimum of ${MIN_PER_DAY}.`);
        Object.assign(sq, { daily_budget_micro: micro(daily), delivery_constraint: "DAILY_BUDGET" }); out.daily += daily;
        out.provenance[`${targetId}/${ss}/spec/daily_budget_micro`] = { source: "user", reference: `${refText}, line ${s.lineId}` };
      } else if (s.budget?.mode === "lifetime") {
        const total = s.budget.lifetimeBudget, days = daysOf(s);
        if (total < MIN_PER_DAY * days) block(s.lineId, "BUDGET_BELOW_PLATFORM_MIN", `${s.name}: ${total} ${account.currency} for ${days} days, and Snapchat needs at least ${MIN_PER_DAY} per day of flight (${MIN_PER_DAY * days}).`);
        Object.assign(sq, { lifetime_budget_micro: micro(total), delivery_constraint: "LIFETIME_BUDGET" }); out.lifetime = true;
        out.provenance[`${targetId}/${ss}/spec/lifetime_budget_micro`] = { source: "user", reference: `${refText}, line ${s.lineId}` };
      }
      if (s.frequencyCap) {
        if (s.frequencyCap.days > 30) block(s.lineId, "FREQUENCY_CAP_UNSUPPORTED", `Snapchat caps frequency over 30 days at most; this line asks for ${s.frequencyCap.days}.`);
        sq.cap_and_exclusion_config = { frequency_cap_config: [{ frequency_cap_count: s.frequencyCap.impressions, frequency_cap_type: "IMPRESSIONS", time_interval: s.frequencyCap.days, frequency_cap_interval: "DAYS" }] };
        out.provenance[`${targetId}/${ss}/spec/cap_and_exclusion_config`] = { source: "user", reference: `${refText}, ${s.frequencyCap.source === "line" ? `line ${s.lineId}` : `rule ${s.frequencyCap.ruleIds.join(", ")}`}` };
      }
      if (safety) { sq.brand_safety_config = safety; out.provenance[`${targetId}/${ss}/spec/brand_safety_config`] = { source: "user", reference: `${refText}, rule ${s.brandSafety!.ruleIds.join(", ")}` }; }
      out.steps.push({ id: ss, label: `Ad squad ${s.name}`.slice(0, 200), tool: "snapchat_create_adsquad", arguments: { parentId: uuid(cs, "/campaigns/0/campaign/id"), spec: sq } });
      out.fields.push({ targetId, stepId: ss, path: "/spec/name", value: s.name, reason: `Name from the media plan (${refText}).` });
      geos.forEach((g, i) => { for (const k of ["country_code", "region_id", "postal_code"]) if (g[k] != null) out.fields.push({ targetId, stepId: ss, path: `/spec/targeting/geos/${i}/${k}`, value: g[k] as string | string[], reason: place ? `Market of line ${s.lineId}, found in Snapchat's targeting lists.` : `Market of line ${s.lineId}.` }); });
      const { brand, identity } = identityOf(doc, s.lineId, "snapchat_ads", c.accountRef);
      const id = identity as { profileId?: string; brandName?: string } | undefined;
      if (!id?.profileId || !PROFILE.test(id.profileId)) block(s.lineId, "IDENTITY_MISSING", `No Snapchat public profile (profileId) for ${brand?.name ?? "this brand"} on ${account.accountId}. Read it from an existing creative of the account (profile_properties.profile_id).`);
      if (!id?.brandName || id.brandName.length > BRAND_MAX) block(s.lineId, "IDENTITY_MISSING", id?.brandName ? `Snapchat brand name "${id.brandName}" is over ${BRAND_MAX} characters.` : `No brand name for Snapchat ads of ${brand?.name ?? "this brand"}: set brandName on its Snapchat identity.`);
      const ready = out.issues.length === issues ? { profileId: id!.profileId!, brandName: id!.brandName! } : null;
      s.ads.forEach((ad, ai) => adSteps(ad, ai, s, ss, ready));
    });
  });

  function adSteps(ad: AdSetPlan["ads"][number], ai: number, s: AdSetPlan, ss: string, id: { profileId: string; brandName: string } | null) {
    const cr = doc.creatives.find(x => x.id === ad.creativeId)!, line = doc.lines.find(l => l.id === s.lineId);
    const issues = out.issues.length;
    if (cr.format !== "image" && cr.format !== "video") { block(s.lineId, "FORMAT_NOT_PREPARED", `${cr.name}: Snapchat ${cr.format} ads are not prepared from a media plan yet. Use a 9:16 image or video.`, cr.id); return; }
    const main = pickFile(doc, cr.id, "main", "snapchat_ads", account.accountId, assets);
    if (!main) { block(s.lineId, "MEDIA_MISSING", `${cr.name}: no file for Snapchat account ${account.accountId}.`, cr.id); return; }
    const file = (cr.files ?? []).find(f => (f.role ?? "main") === "main" && (main.native ? f.native?.platform === "snapchat_ads" && f.native.accountId === account.accountId : f.mediaId === main.asset.mediaId));
    const ratios = file?.ratio ? [file.ratio] : cr.ratios;
    if (ratios.length && !ratios.includes("9:16")) block(s.lineId, "SNAP_TOP_SNAP_NOT_9_16", `${cr.name} is ${ratios.join(", ")}: a Snapchat Top Snap must be 9:16 (1080x1920). Give this line a 9:16 creative.`, cr.id);
    const copy = copyOf(doc, cr.id, ad.language);
    if (!copy?.headline) block(s.lineId, "COPY_MISSING", `${cr.name}: no headline in ${ad.language}, which a Snapchat ad shows.`, cr.id);
    else if (copy.headline.length > HEADLINE_MAX) block(s.lineId, "COPY_TOO_LONG", `${cr.name}: "${copy.headline}" is ${copy.headline.length} characters, and a Snapchat headline holds ${HEADLINE_MAX}. Shorten it in the plan.`, cr.id);
    const web = !!ad.url, profile = line?.destination.type === "profile";
    if (!web && !profile) block(s.lineId, "DESTINATION_MISSING", `${ad.name}: no destination URL.`, cr.id);
    const asked = copy?.cta?.toUpperCase(), cta = !asked || asked === "LEARN_MORE" ? "MORE" : asked;
    if (web && !SNAP_CREATIVE_CTAS.WEB_VIEW.includes(cta)) block(s.lineId, "CTA_UNSUPPORTED", `${cr.name}: ${asked} is not a Snapchat web view call to action. Use one of ${SNAP_CREATIVE_CTAS.WEB_VIEW.join(", ")}.`, cr.id);
    if (out.issues.length > issues) return;
    const size = file?.byteLength;
    const media = topSnap(main, typeof size === "number" ? size : undefined, s.lineId, cr.id);
    if (media == null || !id) return;
    const cs = key(`${ss}a${ai}c`), as = key(`${ss}a${ai}`);
    const spec: Record<string, unknown> = { name: ad.name, type: web ? "WEB_VIEW" : "SNAP_AD", headline: copy!.headline, brand_name: id.brandName, top_snap_media_id: media, profile_properties: { profile_id: id.profileId } };
    if (web) Object.assign(spec, { call_to_action: cta, web_view_properties: { url: ad.url } });
    out.steps.push({ id: cs, label: `Creative ${ad.name}`.slice(0, 200), tool: "snapchat_create_creative", arguments: { spec } });
    out.steps.push({ id: as, label: `Ad ${ad.name}`.slice(0, 200), tool: "snapchat_create_ad", arguments: { parentId: uuid(ss, "/adsquads/0/adsquad/id"), spec: { name: ad.name, type: web ? "REMOTE_WEBPAGE" : "SNAP_AD", creative_id: uuid(cs, "/creatives/0/creative/id") } } });
    out.fields.push({ targetId, stepId: as, path: "/spec/name", value: ad.name, reason: `Name from the media plan (${refText}).` });
    if (web) out.fields.push({ targetId, stepId: cs, path: "/spec/web_view_properties/url", value: ad.url!, reason: `Destination of line ${s.lineId}, with the plan's UTM.` });
    out.provenance[`${targetId}/${cs}/spec/headline`] = { source: "user", reference: `${refText}, creative ${cr.id}` };
    out.provenance[`${targetId}/${cs}/spec/brand_name`] = { source: "user", reference: `${refText}, Snapchat identity of the brand` };
    if (web) out.provenance[`${targetId}/${cs}/spec/call_to_action`] = asked === cta ? { source: "user", reference: `${refText}, creative ${cr.id}` } : { source: "proposal", reference: `${asked ?? "No call to action"} in the plan; MORE is Snapchat's closest web view call to action.` };
    out.groups.push({ id: key(`g_${as}`), label: cr.name.slice(0, 200), format: main.kind, media: [{ assetId: main.assetId, role: "variant" }], uses: [{ targetId, stepId: as }] });
    out.ads++;
  }

  out.steps = [...media, ...out.steps];
  return out;
}

export const snapchatTarget: PlatformTarget = {
  platform: "snapchat_ads", tag: "snapchat", label: "Snapchat",
  objective: objective => OBJECTIVE[objective] ?? null,
  minDaily: MIN_PER_DAY,
  build,
};
