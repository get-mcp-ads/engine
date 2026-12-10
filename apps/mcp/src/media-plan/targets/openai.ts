import { createHash } from "node:crypto";
import type { AdSetPlan } from "../translate";
import { copyOf, key, newBuilt, oneDaily, pacedMessage, pickFile, ref, type BuildContext, type Built, type FilePick, type PlatformTarget } from "./shared";

const OBJECTIVE: Record<string, string> = { traffic: "clicks", awareness: "impressions", sales: "conversions", leads: "conversions" };
const MIN_DAILY = 15;
const IMAGE = new Set(["image/png", "image/jpeg", "image/webp"]);
const micros = (n: number) => Math.round(n * 1e6);
const seconds = (utc: string) => Math.floor(Date.parse(utc) / 1000);
const fmt = (n: number, c: string) => `${n.toLocaleString("en-GB", { maximumFractionDigits: 2 })} ${c}`;
const requestId = (...parts: unknown[]) => { const h = createHash("sha256").update(JSON.stringify(parts)).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const nameOk = (s: string) => s.trim().length >= 3 && s.length <= 1000;
type Place = { geo: { locations?: { countries?: string[]; include?: { id: string; name?: string }[] } } };
const OS_PLATFORMS: Record<string, string[]> = { ios: ["ios_app", "ios_web"], android: ["android_app", "android_web"] };

function build(ctx: BuildContext): Built {
  const { doc, account, targetId, assets, refText } = ctx;
  const out = newBuilt();
  const seed = [ctx.planId ?? refText, account.accountId];
  const batch = ctx.campaigns.map(c => c.campaignKey).join(",");
  const uploads = new Map<string, string>();
  const upload = (pick: FilePick) => {
    let step = uploads.get(pick.assetId);
    if (!step) {
      step = key(`up_${pick.assetId}`);
      const filename = pick.asset.name.replace(/[^A-Za-z0-9_.-]+/g, "_").slice(0, 160);
      const args = { filename, mimeType: pick.asset.mimeType, bytesBase64: { $asset: pick.assetId, field: "bytesBase64" } };
      out.steps.push({ id: step, label: `Upload ${pick.asset.name}`, tool: "openai_ads_upload_image", arguments: { requestId: requestId(...seed, "upload", batch, pick.assetId, args), ...args } });
      uploads.set(pick.assetId, step);
    }
    return ref(step, "/result/file_id", "file_1");
  };

  ctx.campaigns.forEach((c, ci) => {
    const issues = out.issues.length;
    const refuse = (code: string, message: string, lineIds = c.lineIds, creativeId?: string) => { for (const lineId of lineIds) out.issues.push({ code, blocking: true, lineId, ...(creativeId ? { creativeId } : {}), message }); };
    const sets = c.adSets, first = sets[0];
    if (!first) return;
    if (c.objective === "impressions") refuse("IMPRESSION_BID_NOT_PREPARED", "ChatGPT Ads buys impressions at a fixed bid only, and whether that bid counts per impression or per thousand is not verified yet. Awareness lines are not prepared on ChatGPT Ads; use a traffic objective for this line.");
    const setting = c.objective === "conversions" ? doc.accounts.find(a => a.id === c.accountRef)?.tracking.openaiConversionSettingId : undefined;
    if (c.objective === "conversions" && !setting) refuse("CONVERSION_SETTING_MISSING", `${c.campaignName}: a ChatGPT Ads conversions campaign counts one active standard conversion setting of the account. Add its ID (openai_ads_get_conversion_settings) as openaiConversionSettingId in the plan account's tracking.`);
    if (!nameOk(c.campaignName)) refuse("NAME_INVALID", `${c.campaignName}: a ChatGPT Ads campaign name takes 3 to 1,000 characters.`);
    const reach = (s: AdSetPlan) => JSON.stringify([[...((s.targeting.countries as string[] | undefined) ?? [])].sort(), (s.targeting.place as Place | undefined)?.geo ?? null, s.targeting.includeAudiences ?? [], s.targeting.excludeAudiences ?? [], s.targeting.os ?? []]);
    if (sets.some(s => reach(s) !== reach(first))) refuse("CAMPAIGN_TARGETING_DIFFERS", `${c.campaignName}: ChatGPT Ads targets markets and audiences at the campaign level, and these lines target different ones. Give each line its own campaign in the plan.`);
    if (sets.some(s => s.flight.startUtc !== first.flight.startUtc || s.flight.endUtc !== first.flight.endUtc)) refuse("CAMPAIGN_FLIGHT_DIFFERS", `${c.campaignName}: ChatGPT Ads dates belong to the campaign, and these lines run on different dates. Give each line its own campaign in the plan.`);
    let budget: { daily: number } | { lifetime: number } | null = null, budgetRef = refText;
    if (c.budget.level === "campaign") {
      budget = c.budget.mode === "daily" ? { daily: c.budget.dailyBudget } : { lifetime: c.budget.lifetimeBudget };
      if (c.budget.mode === "daily" && c.budget.dailyBudget < MIN_DAILY && account.currency === "EUR") refuse("BUDGET_BELOW_PLATFORM_MIN", `ChatGPT Ads campaign at ${fmt(c.budget.dailyBudget, account.currency)} per day: below the ${MIN_DAILY} EUR daily minimum.`);
    } else if (sets.length > 1) refuse("ADGROUP_BUDGET_NOT_PREPARED", `${c.campaignName}: a ChatGPT Ads budget belongs to the campaign, and these ${sets.length} lines each hold their own. Set the budget at campaign level in the plan, or give each line its own campaign.`);
    else if (first.budget?.mode === "daily") {
      const one = oneDaily(ctx.doc, first);
      if (one == null) refuse("BUDGET_SCHEDULE_NOT_PREPARED", pacedMessage(first.name));
      budget = { daily: one ?? 0 }; budgetRef = `${refText}, line ${first.lineId}`;
    } else if (first.budget?.mode === "lifetime") { budget = { lifetime: first.budget.lifetimeBudget }; budgetRef = `${refText}, line ${first.lineId}`; }
    if (!budget) refuse("BUDGET_MISSING", `${c.campaignName}: no budget in the plan.`);
    else if (micros("daily" in budget ? budget.daily : budget.lifetime) < 1_000_000) refuse("BUDGET_BELOW_PLATFORM_MIN", `${c.campaignName}: a ChatGPT Ads budget is at least 1 ${account.currency}.`);
    const daily = !!budget && "daily" in budget;

    type Ad = { name: string; title: string; body: string; url: string; pick: FilePick; creativeId: string; creativeName: string };
    const groups: { s: AdSetPlan; bidding: Record<string, unknown>; hints: string[]; ads: Ad[] }[] = [];
    for (const s of sets) {
      const line = doc.lines.find(l => l.id === s.lineId)!;
      const no = (code: string, message: string, creativeId?: string) => refuse(code, message, [s.lineId], creativeId);
      if (c.objective === "clicks" && s.optimizationGoal !== "link_clicks") no("GOAL_NOT_PREPARED", `${s.optimizationGoal} is not prepared on ChatGPT Ads: a clicks campaign optimises for link clicks.`);
      if (c.objective === "conversions" && s.optimizationGoal !== "conversions") no("GOAL_NOT_PREPARED", `${s.optimizationGoal} is not prepared on ChatGPT Ads: a conversions campaign optimises for conversions.`);
      if (!nameOk(s.name)) no("NAME_INVALID", `${s.name}: a ChatGPT Ads ad group name takes 3 to 1,000 characters.`);

      let bidding: Record<string, unknown> = { billing_event_type: "click" };
      if (line.bid.strategy === "lowest_cost") { bidding = { strategy: c.objective === "conversions" ? "maximize_conversions" : "maximize_clicks", billing_event_type: "click" }; if (budget && !daily) no("BID_NEEDS_DAILY_BUDGET", `${s.name}: ChatGPT Ads maximises ${c.objective === "conversions" ? "conversions" : "clicks"} on a daily budget only. Give this line a daily budget, or a bid cap with its amount.`); }
      else if ((line.bid.strategy === "cost_cap" || line.bid.strategy === "bid_cap") && typeof s.bid.amount === "number") {
        bidding = { strategy: "fixed_bid", max_bid_micros: micros(s.bid.amount), billing_event_type: "click" };
        if (line.budget.currency !== account.currency) no("BID_CURRENCY", `${s.name}: the bid amount is in ${line.budget.currency} and the account in ${account.currency}; give it in ${account.currency}.`);
      } else if (line.bid.strategy === "cost_cap" || line.bid.strategy === "bid_cap") no("BID_AMOUNT_MISSING", `${s.name}: a ${line.bid.strategy === "cost_cap" ? "target cost" : "bid cap"} without its amount per ${c.objective === "conversions" ? "conversion" : "click"}.`);
      else no("BID_UNSUPPORTED", `${line.bid.strategy} bidding is not prepared on ChatGPT Ads: use lowest cost, a target cost or a bid cap.`);
      const t = s.targeting;
      if (Array.isArray(t.genders) && t.genders.length) no("GENDER_NOT_TARGETED", "ChatGPT Ads has no gender targeting. Remove it from this line's audience on ChatGPT Ads.");
      if (Array.isArray(t.languages) && t.languages.length && !t.place) no("LANGUAGE_NOT_TARGETED", "ChatGPT Ads has no language targeting. Turn language targeting off for this market on ChatGPT Ads.");
      if (s.frequencyCap) no("FREQUENCY_CAP_NOT_PREPARED", `ChatGPT Ads has no frequency cap: ${s.frequencyCap.impressions} per ${s.frequencyCap.days} days cannot be applied${s.frequencyCap.ruleIds.length ? ` (${s.frequencyCap.ruleIds.join(", ")})` : ""}.`);
      if (s.brandSafety) no("BRAND_SAFETY_NOT_PREPARED", `ChatGPT Ads has no inventory filter: ${s.brandSafety.ruleIds.join(", ")} cannot be applied.`);
      if (s.dayparting) no("DAYPARTING_NOT_PREPARED", `ChatGPT Ads has no ad schedule: no delivery on ${s.dayparting.excludedWeekdays.join(", ")} cannot be applied.`);
      if (line.buyingType !== "auction") no("BUYING_TYPE_NOT_PREPARED", "ChatGPT Ads sells by auction only.");
      if (line.automation !== "manual") no("AUTOMATION_NOT_PREPARED", `${line.automation} belongs to Meta or TikTok, not to ChatGPT Ads.`);
      if (line.destination.type !== "web") no("DESTINATION_NOT_PREPARED", `A ChatGPT Ads chat card opens a website; ${line.destination.type} destinations are not prepared.`);
      const hints = [...new Set((line.keywords ?? []).filter(k => !k.negative).map(k => k.text))];
      if (line.keywords?.some(k => k.negative)) no("NEGATIVE_KEYWORDS_NOT_PREPARED", "A ChatGPT Ads ad group takes no exclusion at creation: remove the negative keywords of this line.");
      const ads: Ad[] = [];
      for (const ad of s.ads) {
        const cr = doc.creatives.find(x => x.id === ad.creativeId)!;
        const nope = (code: string, message: string) => no(code, message, cr.id);
        if (cr.format !== "image") { nope("FORMAT_NOT_PREPARED", `${cr.name}: a ChatGPT Ads chat card shows one image; ${cr.format} creatives are not prepared.`); continue; }
        const pick = pickFile(doc, cr.id, "main", "openai_ads", account.accountId, assets);
        if (!pick || pick.native) { nope("MEDIA_MISSING", `${cr.name}: no imported image for ChatGPT Ads account ${account.accountId}.`); continue; }
        if (!IMAGE.has(pick.asset.mimeType)) { nope("MEDIA_FORMAT_NOT_PREPARED", `${cr.name}: ChatGPT Ads takes a PNG, JPEG or WebP image, not ${pick.asset.mimeType}.`); continue; }
        const copy = copyOf(doc, cr.id, ad.language);
        const title = copy?.headline?.trim() ?? "", body = copy?.primaryText?.trim() ?? "";
        if (!title || !body) { nope("COPY_MISSING", `${cr.name}: a chat card needs a headline (its title) and a primary text (its body) in ${ad.language}.`); continue; }
        if (title.length < 3 || title.length > 50) nope("COPY_TOO_LONG", `${cr.name}: the chat card title takes 3 to 50 characters, the headline has ${title.length}.`);
        if (body.length > 100) nope("COPY_TOO_LONG", `${cr.name}: the chat card body takes at most 100 characters, the primary text has ${body.length}.`);
        if (copy?.cta && copy.cta.toUpperCase() !== "LEARN_MORE") out.issues.push({ code: "CTA_NOT_PREPARED", blocking: false, lineId: s.lineId, creativeId: cr.id, message: `${cr.name}: a ChatGPT Ads chat card always reads Learn more; ${copy.cta} is not shown.` });
        if (!ad.url) { nope("DESTINATION_MISSING", `${ad.name}: no destination URL.`); continue; }
        if (!/^https:\/\//.test(ad.url) || ad.url.length > 2048) { nope("DESTINATION_INVALID", `${ad.name}: a chat card opens an HTTPS address of at most 2,048 characters.`); continue; }
        if (!nameOk(ad.name)) nope("NAME_INVALID", `${ad.name}: a ChatGPT Ads ad name takes 3 to 1,000 characters.`);
        ads.push({ name: ad.name, title, body, url: ad.url, pick, creativeId: cr.id, creativeName: cr.name });
      }
      groups.push({ s, bidding, hints, ads });
    }
    if (out.issues.length > issues || !budget) return;

    const cs = key(`c${ci}`);
    const place = first.targeting.place as Place | undefined;
    const countries = (first.targeting.countries as string[] | undefined) ?? [];
    const locations = place?.geo.locations ?? { countries };
    const ids = (xs: unknown) => ((xs as { nativeId: string | null }[] | undefined) ?? []).map(a => a.nativeId as string);
    const include = ids(first.targeting.includeAudiences), exclude = ids(first.targeting.excludeAudiences);
    const os = [...new Set(((first.targeting.os as string[] | undefined) ?? []).flatMap(o => OS_PLATFORMS[o] ?? []))];
    const cbody: Record<string, unknown> = {
      name: c.campaignName, status: "paused", bidding_type: c.objective, ...(setting ? { conversion_event_setting_ids: [setting] } : {}),
      budget: "daily" in budget ? { daily_spend_limit_micros: micros(budget.daily) } : { lifetime_spend_limit_micros: micros(budget.lifetime) },
      start_time: seconds(first.flight.startUtc), end_time: seconds(first.flight.endUtc),
      targeting: { locations, ...(include.length ? { custom_audiences: { ids: include } } : {}), ...(exclude.length ? { excluded_custom_audiences: { ids: exclude } } : {}), ...(os.length ? { platforms: { included: os } } : {}) },
    };
    out.steps.push({ id: cs, label: `Campaign ${c.campaignName}`, tool: "openai_ads_create_campaign", arguments: { requestId: requestId(...seed, "campaign", c.campaignKey, cbody), body: cbody } });
    if ("daily" in budget) out.daily += budget.daily; else out.lifetime = true;
    out.provenance[`${targetId}/${cs}/body/budget/${"daily" in budget ? "daily_spend_limit_micros" : "lifetime_spend_limit_micros"}`] = { source: "user", reference: budgetRef };
    out.fields.push({ targetId, stepId: cs, path: "/body/name", value: c.campaignName, reason: `Name from the media plan (${refText}).` });
    const market = `Market of line${c.lineIds.length > 1 ? "s" : ""} ${c.lineIds.join(", ")}`;
    if (locations.countries?.length) out.fields.push({ targetId, stepId: cs, path: "/body/targeting/locations/countries", value: locations.countries, reason: `${market}.` });
    locations.include?.slice(0, 200).forEach((l, i) => out.fields.push({ targetId, stepId: cs, path: `/body/targeting/locations/include/${i}/id`, value: l.id, reason: `${market}: ${l.name ?? l.id}, as ChatGPT Ads names it.` }));
    if (place) out.provenance[`${targetId}/${cs}/body/targeting/locations`] = { source: "user", reference: `${market}, places found with openai_ads_search_locations`.slice(0, 300) };
    out.fields.push({ targetId, stepId: cs, path: "/body/start_time", value: cbody.start_time as number, reason: `Start of the flight, ${first.flight.start}.` });
    out.fields.push({ targetId, stepId: cs, path: "/body/end_time", value: cbody.end_time as number, reason: `End of the flight, ${first.flight.end}.` });
    groups.forEach(({ s, bidding, hints, ads }, si) => {
      const ss = key(`c${ci}s${si}`);
      const gbody: Record<string, unknown> = { name: s.name, status: "paused", campaign_id: ref(cs, "/result/id", "cmpn_1"), bidding_config: bidding, ...(hints.length ? { context_hints: hints } : {}) };
      out.steps.push({ id: ss, label: `Ad group ${s.name}`, tool: "openai_ads_create_ad_group", arguments: { requestId: requestId(...seed, "ad_group", c.campaignKey, s.lineId, s.language, gbody), body: gbody } });
      out.fields.push({ targetId, stepId: ss, path: "/body/name", value: s.name, reason: `Name from the media plan (${refText}).` });
      if (typeof bidding.max_bid_micros === "number") out.fields.push({ targetId, stepId: ss, path: "/body/bidding_config/max_bid_micros", value: bidding.max_bid_micros, reason: `${s.bid.amount} ${account.currency} from the media plan. ChatGPT Ads applies it as a target average cost per ${c.objective === "conversions" ? "conversion" : "click"} on eligible accounts, not as a cap: actual costs can be higher or lower. Max Bid and Max CPC retire on 1 January 2027.` });
      out.provenance[`${targetId}/${ss}/body/bidding_config/strategy`] = { source: "user", reference: `${refText}, line ${s.lineId} (${doc.lines.find(l => l.id === s.lineId)!.bid.strategy.replace("_", " ")})` };
      ads.forEach((ad, ai) => {
        const as = key(`${ss}a${ai}`);
        const abody = { name: ad.name, status: "paused", ad_group_id: ref(ss, "/result/id", "adgrp_1"), creative: { type: "chat_card", title: ad.title, body: ad.body, file_id: upload(ad.pick), target_url: ad.url } };
        out.steps.push({ id: as, label: `Ad ${ad.name}`, tool: "openai_ads_create_ad", arguments: { requestId: requestId(...seed, "ad", c.campaignKey, s.lineId, s.language, ai, abody), body: abody } });
        out.fields.push({ targetId, stepId: as, path: "/body/name", value: ad.name, reason: `Name from the media plan (${refText}).` });
        out.fields.push({ targetId, stepId: as, path: "/body/creative/target_url", value: ad.url, reason: `Destination of line ${s.lineId}, with the plan's UTM.` });
        out.provenance[`${targetId}/${as}/body/creative/title`] = { source: "user", reference: `${refText}, creative ${ad.creativeId} headline` };
        out.provenance[`${targetId}/${as}/body/creative/body`] = { source: "user", reference: `${refText}, creative ${ad.creativeId} primary text` };
        out.groups.push({ id: key(`g_${as}`), label: ad.creativeName.slice(0, 200), format: "image", media: [{ assetId: ad.pick.assetId, role: "variant" }], uses: [{ targetId, stepId: as }] });
        out.ads++;
      });
    });
  });
  return out;
}

export const openaiTarget: PlatformTarget = {
  platform: "openai_ads", tag: "chatgpt", label: "ChatGPT Ads", minDaily: MIN_DAILY, noAgeTargeting: true,
  objective: (objective, line) => (line.platformSubtype && line.platformSubtype !== "chat_card" ? null : OBJECTIVE[objective] ?? null),
  build,
};
