import type { AdSetPlan, CampaignPlan } from "../translate";
import type { XCriterion } from "../places/x";
import { copyOf, identityOf, key, newBuilt, oneDaily, pacedMessage, pickFile, ref, type BuildContext, type Built, type FilePick, type PlatformTarget } from "./shared";

const OBJECTIVE: Record<string, string> = { traffic: "WEBSITE_CLICKS", sales: "WEBSITE_CLICKS", leads: "WEBSITE_CLICKS", awareness: "REACH", engagement: "ENGAGEMENTS", video_views: "VIDEO_VIEWS" };
const GOAL: Record<string, Record<string, { goal: string; pay_by?: string }>> = {
  WEBSITE_CLICKS: { link_clicks: { goal: "LINK_CLICKS", pay_by: "LINK_CLICK" }, conversions: { goal: "WEBSITE_CONVERSIONS" } },
  VIDEO_VIEWS: { video_views: { goal: "VIDEO_VIEW" } },
  REACH: { reach: { goal: "MAX_REACH" }, impressions: { goal: "MAX_REACH" } },
  ENGAGEMENTS: { engagement: { goal: "ENGAGEMENT" } },
};
export const X_LOCATION_IDS: Record<string, string> = {
  FR: "f3bfc7dcc928977f", ES: "ecdce75d48b13b64", IT: "c799e2d3a79f810e", BE: "78bfaf3f12c05982", CH: "4e7c21fd2af027c6", DE: "fdcd221ac44fa326", NL: "879d7cfc66c9c290",
  GB: "6416b8512febefc9", US: "96683cc9126741d1", PT: "8198e85105936d3c", AT: "30410557050f13a5", PL: "d9074951d5976bdf", LU: "a9928b6eaeb54f86", IE: "ea679934779f45c7",
  SE: "82b141af443cb1b8", DK: "c29833e68a86e703", NO: "0ce8b9a7b2742f7e", FI: "e7c97cdfef3a741a", CA: "3376992a082d67c7", AU: "3f14ce28dc7c4566",
};
const AGE_BUCKETS = new Set("AGE_13_TO_24 AGE_13_TO_34 AGE_13_TO_49 AGE_13_TO_54 AGE_OVER_13 AGE_18_TO_34 AGE_18_TO_49 AGE_18_TO_54 AGE_OVER_18 AGE_21_TO_34 AGE_21_TO_49 AGE_21_TO_54 AGE_OVER_21 AGE_25_TO_49 AGE_25_TO_54 AGE_OVER_25 AGE_35_TO_49 AGE_35_TO_54 AGE_OVER_35 AGE_OVER_50".split(" "));
const MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "video/mp4"]);
const PROCESSED = new Set(["video/mp4", "image/gif"]);
const FREQUENCY_DAYS = new Set([1, 7, 30]);

type XIdentity = { profileId?: string; fundingInstrumentId?: string };
export function xAgeBucket(min?: number, max?: number): string | null | undefined {
  if (min == null && max == null) return null;
  const v = max == null || max >= 65 ? `AGE_OVER_${min ?? 13}` : `AGE_${min ?? 13}_TO_${max}`;
  return AGE_BUCKETS.has(v) ? v : undefined;
}
export function xTextLength(text: string) {
  const links = text.match(/https?:\/\/\S+/g) ?? [];
  let n = links.length * 23;
  for (const ch of text.replace(/https?:\/\/\S+/g, "")) { const c = ch.codePointAt(0)!; n += c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247) ? 1 : 2; }
  return n;
}
const micro = (amount: number) => Math.round(amount * 1_000_000);
const label = (s: string) => s.slice(0, 200);

function build(ctx: BuildContext): Built {
  const { doc, campaigns, account, targetId, assets, refText } = ctx;
  const out = newBuilt();
  const block = (lineId: string, code: string, message: string, creativeId?: string) => { out.issues.push({ code, blocking: true, lineId, ...(creativeId ? { creativeId } : {}), message }); };
  const uploads = new Map<string, { step: string; sample: string }>();
  const mediaKey = (pick: FilePick, title?: string) => {
    let done = uploads.get(pick.assetId);
    if (!done) {
      const up = key(`up_${pick.assetId}`), type = pick.asset.mimeType;
      out.steps.push({ id: up, label: label(`Upload ${pick.asset.name}`), tool: "x_ads_upload_media", arguments: { media_base64: { $asset: pick.assetId, field: "bytesBase64" }, media_type: type } });
      if (PROCESSED.has(type)) out.steps.push({ id: key(`${up}_ok`), label: label(`Wait for ${pick.asset.name}`), tool: "x_ads_get_media_upload_status", phase: "check", arguments: { media_id: ref(up, "/data/id", "123") }, ready: { path: "/ready", equals: true } });
      done = { step: up, sample: type === "video/mp4" ? "13_1" : "3_1" };
      out.steps.push({ id: key(`lib_${pick.assetId}`), label: label(`Register ${pick.asset.name}`), tool: "x_ads_create_media_library_item", arguments: { media_key: ref(up, "/data/media_key", done.sample), name: pick.asset.name.slice(0, 100), ...(type === "video/mp4" && title ? { title } : {}) } });
      uploads.set(pick.assetId, done);
    }
    return ref(done.step, "/data/media_key", done.sample);
  };

  campaigns.forEach((c, ci) => {
    const cs = key(`c${ci}`);
    if (c.budget.level === "campaign") { for (const l of c.lineIds) block(l, "X_CAMPAIGN_BUDGET_NOT_PREPARED", `${c.campaignName}: X budgets live on line items. Put this line's budget at ad set level in the plan.`); return; }
    const lead = identityOf(doc, c.lineIds[0], "x_ads", c.accountRef);
    const funding = (lead.identity as XIdentity | undefined)?.fundingInstrumentId;
    if (!funding || !/^[a-zA-Z0-9]{1,64}$/.test(funding)) { for (const l of c.lineIds) block(l, "FUNDING_INSTRUMENT_MISSING", `No X funding instrument for ${lead.brand?.name ?? "this brand"} on ${account.accountId}. Add its ID (x_ads_list_funding_instruments, able_to_fund) to the brand's X identity.`); return; }
    out.steps.push({ id: cs, label: label(`Campaign ${c.campaignName}`), tool: "x_ads_create_campaign", arguments: { name: c.campaignName, funding_instrument_id: funding } });
    out.fields.push({ targetId, stepId: cs, path: "/name", value: c.campaignName, reason: `Name from the media plan (${refText}).` });
    out.provenance[`${targetId}/${cs}/funding_instrument_id`] = { source: "user", reference: `${refText}, X identity of ${lead.brand?.name ?? "the brand"}` };
    c.adSets.forEach((s, si) => lineItem(c, cs, s, key(`c${ci}s${si}`)));
  });

  function lineItem(c: CampaignPlan, cs: string, s: AdSetPlan, ss: string) {
    const goal = GOAL[c.objective]?.[s.optimizationGoal];
    if (!goal) return block(s.lineId, "GOAL_NOT_PREPARED", `${s.optimizationGoal} is not prepared on X ${c.objective} line items yet. Choose ${Object.keys(GOAL[c.objective] ?? {}).join(" or ") || "another objective"} for this line.`);
    const t = s.targeting as AdSetPlan["targeting"] & { countries?: string[]; ageMin?: number; ageMax?: number; languages?: string[]; genders?: string[]; os?: string[]; automaticAudience?: boolean; includeAudiences?: { audienceId: string; nativeId: string | null }[]; excludeAudiences?: { audienceId: string; nativeId: string | null }[] };
    const { brand, identity } = identityOf(doc, s.lineId, "x_ads", c.accountRef);
    const user = (identity as XIdentity | undefined)?.profileId;
    if (!user || !/^\d{1,20}$/.test(user)) return block(s.lineId, "IDENTITY_MISSING", `No promotable X user for ${brand?.name ?? "this brand"} on ${account.accountId}. Put the account's promotable user ID (as_user_id) in the brand's X identity (profileId).`);
    if (!s.budget) return block(s.lineId, "BUDGET_MISSING", `${s.name}: no budget on this line.`);
    if (s.budget.mode !== "daily") return block(s.lineId, "X_LIFETIME_BUDGET_NOT_PREPARED", `${s.name}: an X line item needs a daily budget. Give this line a daily budget in the plan.`);
    const one = oneDaily(ctx.doc, s);
    if (one == null) return block(s.lineId, "X_BUDGET_SCHEDULE_NOT_PREPARED", pacedMessage(s.name));
    const daily = one;
    if (!(daily > 0)) return block(s.lineId, "BUDGET_MISSING", `${s.name}: no daily budget on this line.`);
    const strategy = { lowest_cost: "AUTO", bid_cap: "MAX", cost_cap: "TARGET" }[String(s.bid.strategy)];
    if (!strategy) return block(s.lineId, "BID_UNSUPPORTED", `${String(s.bid.strategy)} bidding is not prepared on X. Use lowest cost, a bid cap or a cost cap.`);
    if (strategy !== "AUTO" && !(typeof s.bid.amount === "number" && s.bid.amount > 0)) return block(s.lineId, "BID_MISSING", `${s.name}: ${String(s.bid.strategy)} needs a bid amount in the plan.`);
    if (t.automaticAudience) return block(s.lineId, "AUDIENCE_EXPANSION_NOT_PREPARED", `${s.name}: automatic audiences (X audience expansion) are not prepared from a plan yet. Use a defined audience.`);
    if ((t.genders?.length ?? 0) === 1) return block(s.lineId, "GENDER_NOT_PREPARED", `${s.name}: gender targeting is not prepared on X yet. Remove it from this line's audience.`);
    if (t.os?.length) return block(s.lineId, "PLATFORM_TARGETING_NOT_PREPARED", `${s.name}: operating system targeting is not prepared on X yet. Remove it from this line's audience.`);
    if (s.dayparting) return block(s.lineId, "DAYPARTING_NOT_PREPARED", `${s.name}: X line items take no weekday schedule. Lift the schedule rule for this line.`);
    if (s.brandSafety) return block(s.lineId, "BRAND_SAFETY_NOT_PREPARED", `${s.name}: brand safety settings are not prepared on X. Lift the rule for this line or set it in X Ads.`);
    if (s.frequencyCap && (c.objective === "WEBSITE_CLICKS" || !FREQUENCY_DAYS.has(s.frequencyCap.days))) return block(s.lineId, "FREQUENCY_CAP_NOT_PREPARED", `${s.name}: X caps frequency over 1, 7 or 30 days, on reach and engagement line items only.`);
    const place = t.place as { geo: { criteria?: XCriterion[] }; language?: { criteria?: XCriterion[] } } | undefined;
    const countries = t.countries ?? [];
    const unknown = place ? [] : countries.filter(x => !X_LOCATION_IDS[x]);
    if (place && !place.geo.criteria?.length) return block(s.lineId, "LOCATION_UNRESOLVED", `${s.name}: no X location was found for this market.`);
    if (!place && (!countries.length || unknown.length)) return block(s.lineId, "LOCATION_UNRESOLVED", `No X location ID known for ${unknown.join(", ") || "this market"}.`);
    const age = xAgeBucket(t.ageMin, t.ageMax);
    if (age === undefined) return block(s.lineId, "AGE_RANGE_UNSUPPORTED", `${s.name}: X has no ${t.ageMin ?? 13}-${t.ageMax ?? 65} age range. Use one of its ranges (13, 18, 21, 25, 35 or 50 to 24, 34, 49, 54 or over).`);
    const languages = place ? (place.language?.criteria ?? []).map(c => c.targeting_value).filter(v => (t.languages ?? []).some(l => l.slice(0, 2).toLowerCase() === v)) : (t.languages ?? []).filter(l => /^[a-z]{2}$/.test(l));
    if (!place && (t.languages?.length ?? 0) !== languages.length) return block(s.lineId, "LANGUAGE_UNRESOLVED", `${s.name}: X language targeting takes two-letter codes.`);
    const lookalike = [...(t.includeAudiences ?? []), ...(t.excludeAudiences ?? [])].find(a => doc.audiences.find(x => x.id === a.audienceId)?.kind === "lookalike");
    if (lookalike) return block(s.lineId, "LOOKALIKE_NOT_PREPARED", `${s.name}: audience ${lookalike.audienceId} is a lookalike. Bind its source audience on X instead (expanded custom audience), not prepared from a plan yet.`);

    const tag = goal.goal === "WEBSITE_CONVERSIONS" ? doc.accounts.find(a => a.id === c.accountRef)?.tracking.xWebEventTagId : undefined;
    if (goal.goal === "WEBSITE_CONVERSIONS" && !tag) return block(s.lineId, "WEB_EVENT_TAG_MISSING", `${s.name}: an X conversions line needs the account's web event tag. Add its ID (x_ads_list_web_event_tags) as xWebEventTagId in the plan account's tracking.`);
    const notVideo = c.objective === "VIDEO_VIEWS" ? s.ads.find(ad => pickFile(doc, ad.creativeId, "main", "x_ads", account.accountId, assets)?.kind !== "video") : undefined;
    if (notVideo) return block(s.lineId, "VIDEO_REQUIRED", `${s.name}: an X video views line shows videos only.`, notVideo.creativeId);
    const li: Record<string, unknown> = {
      campaign_id: ref(cs, "/data/id"), name: s.name, objective: c.objective, product_type: "PROMOTED_TWEETS", placements: "ALL_ON_TWITTER",
      goal: goal.goal, ...(goal.pay_by ? { pay_by: goal.pay_by } : {}), ...(tag ? { primary_web_event_tag: tag } : {}), bid_strategy: strategy, ...(strategy !== "AUTO" ? { bid_amount_local_micro: micro(s.bid.amount as number) } : {}),
      daily_budget_amount_local_micro: micro(daily), standard_delivery: true,
      start_time: s.flight.startUtc, end_time: new Date(Date.parse(s.flight.endUtc) + 1000).toISOString().replace(".000Z", "Z"),
      ...(s.frequencyCap ? { frequency_cap: s.frequencyCap.impressions, duration_in_days: s.frequencyCap.days } : {}),
    };
    out.steps.push({ id: ss, label: label(`Line item ${s.name}`), tool: "x_ads_create_line_item", arguments: li });
    out.fields.push({ targetId, stepId: ss, path: "/name", value: s.name, reason: `Name from the media plan (${refText}).` });
    out.provenance[`${targetId}/${ss}/daily_budget_amount_local_micro`] = { source: "user", reference: `${refText}, line ${s.lineId}` };
    out.daily += daily;
    const ages = `${t.ageMin ?? 13} to ${t.ageMax == null || t.ageMax >= 65 ? "65+" : t.ageMax}`;
    const criteria: { type: string; value: string; operator: string; what: string }[] = [
      ...(place ? place.geo.criteria!.map(x => ({ type: "LOCATION", value: x.targeting_value, operator: "EQ", what: `location ${x.name ?? x.targeting_value}` })) : countries.map(x => ({ type: "LOCATION", value: X_LOCATION_IDS[x], operator: "EQ", what: `market ${x}` }))),
      ...(age ? [{ type: "AGE", value: age, operator: "EQ", what: `ages ${ages}` }] : []),
      ...languages.map(l => ({ type: "LANGUAGE", value: l, operator: "EQ", what: `language ${l}` })),
      ...(t.includeAudiences ?? []).map(a => ({ type: "CUSTOM_AUDIENCE", value: String(a.nativeId), operator: "EQ", what: `audience ${a.audienceId}` })),
      ...(t.excludeAudiences ?? []).map(a => ({ type: "CUSTOM_AUDIENCE", value: String(a.nativeId), operator: "NE", what: `excluded audience ${a.audienceId}` })),
    ];
    criteria.forEach((x, k) => {
      const ts = key(`${ss}t${k}`);
      out.steps.push({ id: ts, label: label(`Target ${x.what} in ${s.name}`), tool: "x_ads_add_targeting_criterion", arguments: { line_item_id: ref(ss, "/data/id"), targeting_type: x.type, targeting_value: x.value, operator_type: x.operator } });
      out.fields.push({ targetId, stepId: ts, path: "/targeting_value", value: x.value, reason: `The ${x.what} of line ${s.lineId}.` });
    });
    s.ads.forEach((ad, ai) => adSteps(ad, ai, s, ss, user));
  }

  function adSteps(ad: AdSetPlan["ads"][number], ai: number, s: AdSetPlan, ss: string, user: string) {
    const cr = doc.creatives.find(x => x.id === ad.creativeId)!;
    const copy = copyOf(doc, cr.id, ad.language);
    if (!ad.url) return block(s.lineId, "DESTINATION_MISSING", `${ad.name}: no destination URL for the website card.`, cr.id);
    if (ad.url.length > 2048 || !/^https?:\/\//.test(ad.url)) return block(s.lineId, "DESTINATION_INVALID", `${ad.name}: an X website card takes an http(s) URL of 2048 characters at most.`, cr.id);
    if (!copy?.primaryText) return block(s.lineId, "COPY_MISSING", `${cr.name}: no post text (primary text) in ${ad.language}.`, cr.id);
    if (!copy.headline) return block(s.lineId, "COPY_MISSING", `${cr.name}: no headline in ${ad.language} for the website card title.`, cr.id);
    if (xTextLength(copy.primaryText) > 280) return block(s.lineId, "COPY_TOO_LONG", `${cr.name}: the post text is over X's 280 characters. Shorten it in the plan.`, cr.id);
    if (copy.headline.length > 70) return block(s.lineId, "COPY_TOO_LONG", `${cr.name}: the headline is over the 70 characters of an X website card title. Shorten it in the plan.`, cr.id);
    const main = pickFile(doc, cr.id, "main", "x_ads", account.accountId, assets);
    if (!main || main.native) return block(s.lineId, "MEDIA_MISSING", `${cr.name}: no imported file for X account ${account.accountId}. X needs the original file.`, cr.id);
    if (!MEDIA_TYPES.has(main.asset.mimeType)) return block(s.lineId, "MEDIA_TYPE_UNSUPPORTED", `${cr.name}: X takes JPEG, PNG, GIF or MP4 files, not ${main.asset.mimeType}. Export it in one of those formats.`, cr.id);
    const base = key(`${ss}a${ai}`), card = key(`${base}card`), post = key(`${base}post`);
    const media = mediaKey(main, copy.headline);
    out.steps.push({ id: card, label: label(`Website card ${ad.name}`), tool: "x_ads_create_card", arguments: { name: ad.name, components: [{ type: "MEDIA", media_key: media }, { type: "DETAILS", title: copy.headline, destination: { type: "WEBSITE", url: ad.url } }] } });
    out.steps.push({ id: post, label: label(`Post ${ad.name}`), tool: "x_ads_create_ad_post", arguments: { as_user_id: user, text: copy.primaryText, card_uri: ref(card, "/data/card_uri", "card://1") } });
    out.steps.push({ id: base, label: label(`Promote ${ad.name}`), tool: "x_ads_promote_post", arguments: { line_item_id: ref(ss, "/data/id"), tweet_ids: ref(post, "/data/id_str") } });
    out.fields.push({ targetId, stepId: card, path: "/name", value: ad.name, reason: `Name from the media plan (${refText}).` });
    out.fields.push({ targetId, stepId: card, path: "/components/1/destination/url", value: ad.url, reason: `Destination of line ${s.lineId} with the plan's UTM.` });
    out.provenance[`${targetId}/${post}/text`] = { source: "user", reference: `${refText}, creative ${cr.id}` };
    out.provenance[`${targetId}/${card}/components/1/title`] = { source: "user", reference: `${refText}, creative ${cr.id}` };
    out.provenance[`${targetId}/${post}/as_user_id`] = { source: "user", reference: `${refText}, X identity of the brand` };
    out.groups.push({ id: key(`g_${base}`), label: cr.name.slice(0, 200), format: main.kind, media: [{ assetId: main.assetId, role: "variant" }], uses: [{ targetId, stepId: post }] });
    out.ads++;
  }
  return out;
}

export const xTarget: PlatformTarget = {
  platform: "x_ads", tag: "x", label: "X Ads",
  objective: (objective, line) => (objective === "traffic" && !["web", "web_and_app"].includes(line.destination.type) ? null : OBJECTIVE[objective] ?? null),
  build,
};
