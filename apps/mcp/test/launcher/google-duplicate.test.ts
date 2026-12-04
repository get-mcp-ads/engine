import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { executeLaunch, launchView, type ExecuteTool } from "../../src/launcher/engine";
import { memoryStore } from "./fixtures";
import { duplicatePlan, googleDuplicatePlan } from "../../src/launcher/duplicate";
import { validatePlan } from "../../src/launcher/policy";

const C = "customers/9900000001/";
const ENABLED = { reviewStatus: "REVIEWED", approvalStatus: "APPROVED" };
const text = (t: string, extra = {}) => ({ text: t, assetPerformanceLabel: "PENDING", policySummaryInfo: ENABLED, ...extra });
const restrictions = { targetRestrictions: [{ targetingDimension: "AGE_RANGE", bidOnly: true }, { targetingDimension: "GENDER", bidOnly: true }, { targetingDimension: "PARENTAL_STATUS", bidOnly: true }, { targetingDimension: "INCOME_RANGE", bidOnly: true }] };
const device = (campaign: string, t: string, n: number) => ({ campaign: { id: campaign }, campaignCriterion: { resourceName: `${C}campaignCriteria/${campaign}~${n}`, type: "DEVICE", device: { type: t }, status: "ENABLED", negative: false } });
const geo = (campaign: string, kind: "LANGUAGE" | "LOCATION", n: number) => ({ campaign: { id: campaign }, campaignCriterion: { resourceName: `${C}campaignCriteria/${campaign}~${n}`, type: kind, ...(kind === "LANGUAGE" ? { language: { languageConstant: `languageConstants/${n}` } } : { location: { geoTargetConstant: `geoTargetConstants/${n}` } }), status: "ENABLED", negative: false } });

const SEARCH = "23080468723", DG = "24265642730", PMAX = "24265654472";
const campaigns: Record<string, unknown> = {
  [SEARCH]: { campaign: { resourceName: `${C}campaigns/${SEARCH}`, status: "PAUSED", advertisingChannelType: "SEARCH", networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false, targetYoutube: false, targetGoogleTvNetwork: false }, biddingStrategyType: "MAXIMIZE_CONVERSIONS", targetingSetting: { targetRestrictions: [{ targetingDimension: "AUDIENCE", bidOnly: true }] }, geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE_OR_INTEREST", negativeGeoTargetType: "PRESENCE" }, name: "[Northpeak] Competitors KW", assetAutomationSettings: [{ assetAutomationType: "TEXT_ASSET_AUTOMATION", assetAutomationStatus: "OPTED_OUT" }], brandGuidelinesEnabled: false, containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING", startDateTime: "2025-10-02 10:24:26" }, campaignBudget: { resourceName: `${C}campaignBudgets/14983446172`, deliveryMethod: "STANDARD", period: "DAILY", name: "[Northpeak] Competitors KW", amountMicros: "20000000", explicitlyShared: false } },
  [DG]: { campaign: { resourceName: `${C}campaigns/${DG}`, status: "PAUSED", advertisingChannelType: "DEMAND_GEN", networkSettings: { targetGoogleSearch: true, targetSearchNetwork: true, targetContentNetwork: false }, biddingStrategyType: "MAXIMIZE_CONVERSIONS", geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE", negativeGeoTargetType: "PRESENCE" }, name: "GETMCPADS_TEST_EG_20260918_DEMAND_GEN", audienceSetting: { useAudienceGrouped: true }, demandGenCampaignSettings: { upgradedTargeting: true }, brandGuidelinesEnabled: false, containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING", startDateTime: "2026-09-30 00:00:00", endDateTime: "2026-10-01 23:59:59" }, campaignBudget: { resourceName: `${C}campaignBudgets/15886963611`, deliveryMethod: "STANDARD", period: "DAILY", name: "GETMCPADS_TEST_EG_20260918_DEMAND_GEN", amountMicros: "10000000", explicitlyShared: false } },
  [PMAX]: { campaign: { resourceName: `${C}campaigns/${PMAX}`, status: "PAUSED", advertisingChannelType: "PERFORMANCE_MAX", networkSettings: { targetGoogleSearch: true, targetSearchNetwork: true, targetContentNetwork: true }, biddingStrategyType: "MAXIMIZE_CONVERSIONS", geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE", negativeGeoTargetType: "PRESENCE" }, name: "GETMCPADS_TEST_EG_20260918_PERFORMANCE_MAX", assetAutomationSettings: ["GENERATE_IMAGE_EXTRACTION", "FINAL_URL_EXPANSION_TEXT_ASSET_AUTOMATION", "TEXT_ASSET_AUTOMATION", "GENERATE_ENHANCED_YOUTUBE_VIDEOS", "GENERATE_IMAGE_ENHANCEMENT"].map(assetAutomationType => ({ assetAutomationType, assetAutomationStatus: "OPTED_OUT" })), brandGuidelinesEnabled: true, containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING", startDateTime: "2026-09-30 00:00:00", endDateTime: "2026-10-01 23:59:59" }, campaignBudget: { resourceName: `${C}campaignBudgets/15891882130`, deliveryMethod: "STANDARD", period: "DAILY", name: "GETMCPADS_TEST_EG_20260918_PERFORMANCE_MAX", amountMicros: "10000000", explicitlyShared: false } },
};
const criteria: Record<string, unknown[]> = {
  [SEARCH]: [geo(SEARCH, "LANGUAGE", 1000), geo(SEARCH, "LANGUAGE", 1002), geo(SEARCH, "LOCATION", 2250), geo(SEARCH, "LOCATION", 2840), device(SEARCH, "DESKTOP", 30000), device(SEARCH, "MOBILE", 30001), device(SEARCH, "TABLET", 30002)],
  [DG]: [device(DG, "DESKTOP", 30000), device(DG, "MOBILE", 30001), device(DG, "TABLET", 30002), device(DG, "CONNECTED_TV", 30004)],
  [PMAX]: [geo(PMAX, "LANGUAGE", 1002), geo(PMAX, "LOCATION", 2250), device(PMAX, "DESKTOP", 30000), device(PMAX, "MOBILE", 30001)],
};
const campaignAssets: Record<string, unknown[]> = {
  [PMAX]: [{ campaign: { id: PMAX }, campaignAsset: { fieldType: "LOGO", status: "ENABLED", asset: `${C}assets/422810695810`, source: "ADVERTISER" } }, { campaign: { id: PMAX }, campaignAsset: { fieldType: "BUSINESS_NAME", status: "ENABLED", asset: `${C}assets/422895055599`, source: "ADVERTISER" } }],
};
const adGroups: Record<string, unknown[]> = {
  [SEARCH]: [{ adGroup: { id: "186902863592", type: "SEARCH_STANDARD", targetingSetting: restrictions, name: "Competitors KW", cpcBidMicros: "10000", cpmBidMicros: "10000", targetCpaMicros: "0", cpvBidMicros: "0", targetCpmMicros: "10000" } }],
  [DG]: [{ adGroup: { id: "203016832249", targetingSetting: restrictions, name: "GETMCPADS_TEST_EG_20260918_DG_GROUP", cpcBidMicros: "10000", cpmBidMicros: "10000", targetCpaMicros: "0", cpvBidMicros: "0", targetCpmMicros: "10000", demandGenAdGroupSettings: { channelControls: { channelConfig: "CHANNEL_STRATEGY", channelStrategy: "ALL_OWNED_AND_OPERATED_CHANNELS" } } } }],
};
const keyword = (t: string, n: number) => ({ adGroup: { id: "186902863592" }, adGroupCriterion: { resourceName: `${C}adGroupCriteria/186902863592~${n}`, status: "ENABLED", type: "KEYWORD", keyword: { matchType: "PHRASE", text: t }, negative: false } });
const groupCriteria: Record<string, unknown[]> = {
  [SEARCH]: ["ad automation", "ad reporting", "creative testing", "campaign insights", "motion app", "ads dashboard", "budget pacing", "ad library", "roas tracking", "ai ads"].map(keyword),
  [DG]: [{ adGroup: { id: "203016832249" }, adGroupCriterion: { type: "LANGUAGE", negative: false, language: { languageConstant: "languageConstants/1002" } } }, { adGroup: { id: "203016832249" }, adGroupCriterion: { type: "LOCATION", negative: false, location: { geoTargetConstant: "geoTargetConstants/2250" } } }],
};
const ads: Record<string, unknown[]> = {
  [SEARCH]: [{ adGroup: { id: "186902863592" }, adGroupAd: { ad: { type: "RESPONSIVE_SEARCH_AD", resourceName: `${C}ads/776912835729`, finalUrls: ["https://www.example.com/"], responsiveSearchAd: {
    headlines: ["AI-Powered Ad Optimization", "Elevate Your Ad Campaigns", "Get 10X Faster Ad Insights"].map(t => text(t)).concat([text("Northpeak", { pinnedField: "HEADLINE_1" })]),
    descriptions: ["Ad Campaign Optimization: Unlock hidden potential with Northpeak's AI insights", "AI-powered marketing platform that helps analyze ad campaigns."].map(t => text(t)) } } } }],
  [DG]: [
    { adGroup: { id: "203016832249" }, adGroupAd: { status: "PAUSED", ad: { type: "DEMAND_GEN_CAROUSEL_AD", finalUrls: ["https://www.example.com/"], name: "GETMCPADS_TEST_EG_20260918_DG_CAROUSEL", demandGenCarouselAd: { businessName: "Get MCP Ads", logoImage: { asset: `${C}assets/422810695810` }, headline: { text: "Your creatives in one carousel" }, description: { text: "Launcher technical test. Ad created paused, not serving." }, carouselCards: [{ asset: `${C}assets/422810694073` }, { asset: `${C}assets/422810713021` }] } } } },
    { adGroup: { id: "203016832249" }, adGroupAd: { status: "PAUSED", ad: { type: "DEMAND_GEN_MULTI_ASSET_AD", finalUrls: ["https://www.example.com/"], name: "GETMCPADS_TEST_EG_20260918_DG_IMAGE", demandGenMultiAssetAd: { squareMarketingImages: [{ asset: `${C}assets/422711331053` }], logoImages: [{ asset: `${C}assets/422810695810` }], headlines: [{ text: "Prepare your ads" }], descriptions: [{ text: "A technical test of the Get MCP Ads Launcher. Paused creation only." }], businessName: "Get MCP Ads" } } } },
    { adGroup: { id: "203016832249" }, adGroupAd: { status: "PAUSED", ad: { type: "DEMAND_GEN_VIDEO_RESPONSIVE_AD", finalUrls: ["https://www.example.com/"], name: "GETMCPADS_TEST_EG_20260918_DG_VIDEO", demandGenVideoResponsiveAd: { headlines: [{ text: "Prepare your ads" }], longHeadlines: [{ text: "Prepare your campaigns from your AI assistant" }], descriptions: [{ text: "Technical test of the Get MCP Ads Launcher. Not serving." }], videos: [{ asset: `${C}assets/422895048195` }], logoImages: [{ asset: `${C}assets/422810695810` }], businessName: { text: "Get MCP Ads" } } } } },
  ],
};
const groupAsset = (asset: string, fieldType: string) => ({ assetGroup: { resourceName: `${C}assetGroups/6748303961`, name: "GETMCPADS_TEST_EG_20260918_PMAX_GROUP", finalUrls: ["https://www.example.com/"], status: "PAUSED" }, assetGroupAsset: { asset: `${C}assets/${asset}`, fieldType, status: "ENABLED", source: "ADVERTISER" } });
const assetGroupAssets: Record<string, unknown[]> = {
  [PMAX]: [groupAsset("422711331473", "HEADLINE"), groupAsset("422895705447", "HEADLINE"), groupAsset("422895770373", "HEADLINE"), groupAsset("422811645469", "LONG_HEADLINE"), groupAsset("422811645472", "DESCRIPTION"),
    groupAsset("422895767160", "DESCRIPTION"), groupAsset("422895767136", "MARKETING_IMAGE"), groupAsset("422711331053", "SQUARE_MARKETING_IMAGE"), groupAsset("422895048195", "YOUTUBE_VIDEO")],
};

const assetGroupSignals: Record<string, unknown[]> = {};

const DSA = "24408420882", DISPLAY = "24419438056";
Object.assign(campaigns, {
  [DSA]: { campaign: { resourceName: `${C}campaigns/${DSA}`, status: "PAUSED", advertisingChannelType: "SEARCH", biddingStrategyType: "MANUAL_CPC", manualCpc: {}, dynamicSearchAdsSetting: { domainName: "example.com", languageCode: "en" }, containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING" }, campaignBudget: { amountMicros: "1000000", deliveryMethod: "STANDARD", explicitlyShared: false, period: "DAILY" } },
  [DISPLAY]: { campaign: { resourceName: `${C}campaigns/${DISPLAY}`, status: "PAUSED", advertisingChannelType: "DISPLAY", biddingStrategyType: "MAXIMIZE_CONVERSIONS", containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING" }, campaignBudget: { amountMicros: "1000000", deliveryMethod: "STANDARD", explicitlyShared: false, period: "DAILY" } },
});
Object.assign(adGroups, {
  [DSA]: [{ adGroup: { id: "207370559011", type: "SEARCH_DYNAMIC_ADS", name: "ISO_GOOGLE_SEARCH_DSA_20261030_AG_dynamic", cpcBidMicros: "500000" } }],
  [DISPLAY]: [{ adGroup: { id: "200365831806", type: "DISPLAY_STANDARD", name: "ISO_GOOGLE_DISPLAY_20261030_AG_audience" } }],
});
Object.assign(groupCriteria, {
  [DSA]: [{ adGroup: { id: "207370559011" }, adGroupCriterion: { resourceName: `${C}adGroupCriteria/207370559011~2508234689219`, type: "WEBPAGE", negative: false, webpage: { criterionName: "Tools pages", conditions: [{ operand: "URL", argument: "/tools", operator: "CONTAINS" }] } } }],
  [DISPLAY]: [
    { adGroup: { id: "200365831806" }, adGroupCriterion: { resourceName: `${C}adGroupCriteria/200365831806~302`, type: "PARENTAL_STATUS", negative: true, parentalStatus: { type: "UNKNOWN" } } },
    { adGroup: { id: "200365831806" }, adGroupCriterion: { resourceName: `${C}adGroupCriteria/200365831806~999`, type: "PARENTAL_STATUS", negative: true, parentalStatus: { type: "UNKNOWN" } } },
    { adGroup: { id: "200365831806" }, adGroupCriterion: { resourceName: `${C}adGroupCriteria/200365831806~503001`, type: "AGE_RANGE", negative: true, ageRange: { type: "AGE_RANGE_18_24" } } },
  ],
});
Object.assign(ads, {
  [DSA]: [{ adGroup: { id: "207370559011" }, adGroupAd: { status: "PAUSED", ad: { type: "EXPANDED_DYNAMIC_SEARCH_AD", resourceName: `${C}ads/829965120678`, expandedDynamicSearchAd: { description: "Connect your ad accounts to Claude or ChatGPT and ask for reports.", description2: "Every launch stays paused until you approve it." } } } }],
  [DISPLAY]: [{ adGroup: { id: "200365831806" }, adGroupAd: { status: "PAUSED", ad: { type: "IMAGE_AD", resourceName: `${C}ads/830014870480`, name: "ISO_GOOGLE_DISPLAY_20261030_AD_image_300x250", finalUrls: ["https://www.example.com"], displayUrl: "www.example.com", imageAd: { imageAsset: { asset: `${C}assets/434607857027` } } } } }],
});

const output = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
function account() {
  return vi.fn<ExecuteTool>(async (_name, args: any) => {
    const q = String(args.query), id = q.match(/campaign\.id = (\d+)/)?.[1] ?? "", from = q.match(/FROM (\w+)/)![1];
    if (/WHERE campaign\.id/.test(q) && !/SELECT (?:.*, )?campaign\.id[ ,]/.test(q)) throw new Error("campaign.id must be selected");
    const table: Record<string, Record<string, unknown[]>> = { campaign_criterion: criteria, campaign_asset: campaignAssets, ad_group: adGroups, ad_group_criterion: groupCriteria, ad_group_ad: ads, asset_group_asset: assetGroupAssets, asset_group_signal: assetGroupSignals };
    if (from === "customer") return output({ data: [{ customer: { currencyCode: "EUR" } }] });
    if (from === "campaign") return output({ data: campaigns[id] ? [campaigns[id]] : [] });
    return output({ data: table[from]?.[id] ?? [] });
  });
}
const NOW = Date.parse("2026-10-28T12:00:00Z");
const plan = (campaignId: string, extra = {}) => googleDuplicatePlan({ platform: "google_ads", accountId: "9900000001", campaignId, name: `COPY ${campaignId}`, includeAds: true, ...extra }, account(), NOW);
const ops = (p: Awaited<ReturnType<typeof plan>>, step = 0) => p.targets[0].steps[step].arguments.operations as any[];

function merged(p: Awaited<ReturnType<typeof plan>>) {
  const cid = "9900000001";
  return p.targets[0].steps.flatMap((step, k) => JSON.parse(JSON.stringify(step.arguments.operations)
    .replace(/\{"\$ref":"campaign#[^"]+","sample":"[^"]+"\}/g, `"customers/${cid}/campaigns/-2"`)
    .replace(/\{"\$ref":"(ad_group_\d+)#[^"]+","sample":"[^"]+"\}/g, (_m, s: string) => `"customers/${cid}/adGroups/-${100 + Number(s.split("_")[2])}"`)
    .replace(/adGroups\/-1"/g, `adGroups/-${100 + k}"`)));
}

describe("prepare_campaign_duplicate (Google Ads)", () => {
  it("copies a Search campaign: settings, budget, targeting, keywords and the RSA content only", async () => {
    const p = await plan(SEARCH);
    validatePlan(p);
    expect(p.targets[0].steps.map(s => s.id)).toEqual(["campaign", "ad_group_1"]);
    const [budget, campaign, ...targeting] = ops(p);
    expect(budget.create).toMatchObject({ resourceName: `${C}campaignBudgets/-1`, amountMicros: "20000000", explicitlyShared: false, deliveryMethod: "STANDARD" });
    expect(budget.create.name).toMatch(/^COPY 23080468723 budget [0-9a-f]{8}$/);
    expect(campaign.create).toMatchObject({ name: `COPY ${SEARCH}`, advertisingChannelType: "SEARCH", maximizeConversions: {}, campaignBudget: `${C}campaignBudgets/-1`, containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING", networkSettings: { targetGoogleSearch: true } });
    expect(campaign.create).not.toHaveProperty("biddingStrategyType");
    expect(campaign.create).not.toHaveProperty("startDateTime");
    expect(campaign.create).not.toHaveProperty("brandGuidelinesEnabled");
    expect(targeting.map(o => Object.keys(o.create).filter(k => k !== "campaign" && k !== "negative"))).toEqual([["language"], ["language"], ["location"], ["location"]]);
    const group = ops(p, 1);
    expect(group[0].create).toMatchObject({ name: "Competitors KW", type: "SEARCH_STANDARD", cpcBidMicros: "10000", campaign: { $ref: "campaign#/result/mutateOperationResponses/1/campaignResult/resourceName" } });
    expect(group[0].create).not.toHaveProperty("targetCpaMicros");
    expect(group.filter(o => o.kind === "adGroupCriterionOperation")).toHaveLength(10);
    const ad = group.find(o => o.kind === "adGroupAdOperation").create.ad;
    expect(ad.responsiveSearchAd.headlines.at(-1)).toEqual({ text: "Northpeak", pinnedField: "HEADLINE_1" });
    expect(JSON.stringify(ad)).not.toMatch(/policySummaryInfo|assetPerformanceLabel|resourceName/);
    expect(p.brief).toContain("1 ad group and 1 ad");
    if (process.env.GOOGLE_COPY_DUMP) writeFileSync(`${process.env.GOOGLE_COPY_DUMP}/search.json`, JSON.stringify(merged(p)));
  });

  it("keeps AI Max for Search on the campaign and its ad groups", async () => {
    const search = campaigns[SEARCH] as any, group = (adGroups[SEARCH][0] as any).adGroup;
    search.campaign.aiMaxSetting = { enableAiMax: true, bundlingRequired: true };
    group.aiMaxAdGroupSetting = { disableSearchTermMatching: true };
    try {
      const p = await plan(SEARCH);
      validatePlan(p);
      expect(ops(p)[1].create.aiMaxSetting).toEqual({ enableAiMax: true });
      expect(ops(p, 1)[0].create.aiMaxAdGroupSetting).toEqual({ disableSearchTermMatching: true });
    } finally { delete search.campaign.aiMaxSetting; delete group.aiMaxAdGroupSetting; }
    expect(ops(await plan(SEARCH))[1].create).not.toHaveProperty("aiMaxSetting");
  });

  it("copies a Demand Gen campaign with its three ad formats and moves a past end date forward", async () => {
    const p = await plan(DG);
    validatePlan(p);
    const [, campaign] = ops(p);
    expect(campaign.create).not.toHaveProperty("networkSettings");
    expect(campaign.create.endDateTime).toBe("2026-10-30 23:59:59");
    expect(p.brief).toContain("runs for the same 2 days");
    const group = ops(p, 1);
    expect(group[0].create).not.toHaveProperty("type");
    expect(group[0].create.demandGenAdGroupSettings).toEqual({ channelControls: { channelStrategy: "ALL_OWNED_AND_OPERATED_CHANNELS" } });
    expect(group.filter(o => o.kind === "adGroupAdOperation").map(o => Object.keys(o.create.ad).find(k => k.startsWith("demandGen")))).toEqual(["demandGenCarouselAd", "demandGenMultiAssetAd", "demandGenVideoResponsiveAd"]);
    expect(p.targets[0].formats.sort()).toEqual(["carousel", "image", "video"]);
    if (process.env.GOOGLE_COPY_DUMP) writeFileSync(`${process.env.GOOGLE_COPY_DUMP}/demand-gen.json`, JSON.stringify(merged(p)));
  });

  it("creates a Performance Max copy whole: brand assets and asset group in the campaign request", async () => {
    const p = await plan(PMAX);
    validatePlan(p);
    expect(p.targets[0].steps).toHaveLength(1);
    const kinds = ops(p).map(o => o.kind);
    expect(kinds.slice(0, 2)).toEqual(["campaignBudgetOperation", "campaignOperation"]);
    expect(kinds.filter(k => k === "campaignAssetOperation")).toHaveLength(2);
    expect(kinds.filter(k => k === "assetGroupAssetOperation")).toHaveLength(9);
    const group = ops(p).find(o => o.kind === "assetGroupOperation").create;
    expect(group).toMatchObject({ resourceName: `${C}assetGroups/-3`, campaign: `${C}campaigns/-2`, name: "GETMCPADS_TEST_EG_20260918_PMAX_GROUP" });
    expect(ops(p).find(o => o.kind === "campaignOperation").create.brandGuidelinesEnabled).toBe(true);
    if (process.env.GOOGLE_COPY_DUMP) writeFileSync(`${process.env.GOOGLE_COPY_DUMP}/pmax.json`, JSON.stringify(merged(p)));
  });

  it("runs the copy: each step reads the resource names Google returned to the previous one", async () => {
    const p = await plan(SEARCH);
    const { store, launch } = await memoryStore(p);
    let approved = await store.approve(launch);
    const sent: any[] = [];
    const call = vi.fn<ExecuteTool>(async (_name, args: any) => {
      if (!args.confirm) return output({ applied: false, planHash: "a".repeat(64) });
      sent.push(args.operations);
      const results = args.operations.map((op: any, i: number) => ({ [op.kind.replace("Operation", "Result")]: { resourceName: op.create.resourceName?.replace(/-\d+$/, String(900 + i)) ?? `${C}x/${i}` } }));
      return output({ applied: true, validatedByGoogle: true, result: { mutateOperationResponses: results } });
    });
    for (let i = 0; i < 6 && launchView(approved).status !== "created_paused"; i++) approved = (await executeLaunch(approved, store, call, { LAUNCHER_MODE: "production" }, async () => {})).launch;
    expect(launchView(approved).status).toBe("created_paused");
    expect(sent[1][0].create.campaign).toBe(`${C}campaigns/901`);
  });

  it("keeps a Google date only when it is clearly ahead, since it is in the account time zone", async () => {
    const search = (campaigns[SEARCH] as any).campaign;
    const saved = { startDateTime: search.startDateTime, endDateTime: search.endDateTime };
    try {
      Object.assign(search, { startDateTime: "2026-10-28 14:23:13", endDateTime: undefined });
      expect(ops(await plan(SEARCH))[1].create).not.toHaveProperty("startDateTime");
      Object.assign(search, { startDateTime: "2026-11-15 00:00:00", endDateTime: "2026-11-30 23:59:59" });
      expect(ops(await plan(SEARCH))[1].create).toMatchObject({ startDateTime: "2026-11-15 00:00:00", endDateTime: "2026-11-30 23:59:59" });
    } finally { Object.assign(search, saved); }
  });

  it("sets the source's device bid adjustments in the request that creates the copy", async () => {
    (criteria as Record<string, unknown[]>)[DISPLAY] = [
      { campaign: { id: DISPLAY }, campaignCriterion: { resourceName: `${C}campaignCriteria/${DISPLAY}~30000`, type: "DEVICE", device: { type: "DESKTOP" }, negative: false } },
      { campaign: { id: DISPLAY }, campaignCriterion: { resourceName: `${C}campaignCriteria/${DISPLAY}~30001`, type: "DEVICE", device: { type: "MOBILE" }, bidModifier: 1.2, negative: false } },
      { campaign: { id: DISPLAY }, campaignCriterion: { resourceName: `${C}campaignCriteria/${DISPLAY}~30002`, type: "DEVICE", device: { type: "TABLET" }, bidModifier: 0, negative: false } },
    ];
    try {
      const p = await plan(DISPLAY);
      validatePlan(p);
      const first = ops(p), campaign = first.findIndex(o => o.kind === "campaignOperation");
      expect(first.filter(o => o.update)).toEqual([
        { kind: "campaignCriterionOperation", update: { resourceName: `${C}campaignCriteria/-2~30001`, bidModifier: 1.2 }, updateMask: "bidModifier" },
        { kind: "campaignCriterionOperation", update: { resourceName: `${C}campaignCriteria/-2~30002`, bidModifier: 0 }, updateMask: "bidModifier" },
      ]);
      expect(first.findIndex(o => o.update)).toBeGreaterThan(campaign);
      expect(p.brief).not.toContain("Device bid adjustments");
    } finally { delete (criteria as Record<string, unknown>)[DISPLAY]; }
  });

  it("copies a dynamic search campaign with its setting, page target and dynamic ad", async () => {
    const p = await plan(DSA);
    validatePlan(p);
    expect(ops(p).find(o => o.kind === "campaignOperation").create).toMatchObject({ manualCpc: {}, dynamicSearchAdsSetting: { domainName: "example.com", languageCode: "en" } });
    const group = ops(p, 1);
    expect(group[0].create).toMatchObject({ type: "SEARCH_DYNAMIC_ADS", cpcBidMicros: "500000" });
    expect(group.find(o => o.kind === "adGroupCriterionOperation").create.webpage).toMatchObject({ criterionName: "Tools pages" });
    expect(group.find(o => o.kind === "adGroupAdOperation").create.ad).toEqual({ expandedDynamicSearchAd: { description: "Connect your ad accounts to Claude or ChatGPT and ask for reports.", description2: "Every launch stays paused until you approve it." } });
    expect(p.brief).toContain("1 ad group and 1 ad.");
  });

  it("copies Display image ads and names a demographic Google reads back as UNKNOWN from its criterion ID", async () => {
    const p = await plan(DISPLAY);
    validatePlan(p);
    const group = ops(p, 1), criteria = group.filter(o => o.kind === "adGroupCriterionOperation").map(o => o.create);
    expect(criteria).toEqual([
      { adGroup: `${C}adGroups/-1`, negative: true, parentalStatus: { type: "UNDETERMINED" } },
      { adGroup: `${C}adGroups/-1`, negative: true, ageRange: { type: "AGE_RANGE_18_24" } },
    ]);
    expect(p.brief).toContain("1 ad group criteria of other types");
    expect(group.find(o => o.kind === "adGroupAdOperation").create.ad).toEqual({ name: "ISO_GOOGLE_DISPLAY_20261030_AD_image_300x250", finalUrls: ["https://www.example.com"], displayUrl: "www.example.com", imageAd: { imageAsset: { asset: `${C}assets/434607857027` } } });
    expect(p.targets[0].formats).toEqual(["image"]);
  });

  it("copies Performance Max search themes and audience signals with their asset group", async () => {
    assetGroupSignals[PMAX] = [
      { campaign: { id: PMAX }, assetGroup: { resourceName: `${C}assetGroups/6748303961` }, assetGroupSignal: { searchTheme: { text: "ads mcp server" } } },
      { campaign: { id: PMAX }, assetGroup: { resourceName: `${C}assetGroups/6748303961` }, assetGroupSignal: { audience: { audience: `${C}audiences/123` } } },
    ];
    try {
      const p = await plan(PMAX);
      validatePlan(p);
      expect(ops(p).filter(o => o.kind === "assetGroupSignalOperation").map(o => o.create)).toEqual([
        { assetGroup: `${C}assetGroups/-3`, searchTheme: { text: "ads mcp server" } },
        { assetGroup: `${C}assetGroups/-3`, audience: { audience: `${C}audiences/123` } },
      ]);
      expect(p.brief).not.toContain("not copied");
    } finally { delete assetGroupSignals[PMAX]; }
  });

  it("refuses feed campaigns and channels the API cannot create again", async () => {
    (campaigns as any)["111"] = { campaign: { status: "ENABLED", advertisingChannelType: "PERFORMANCE_MAX", shoppingSetting: { merchantId: "1" } }, campaignBudget: {} };
    (campaigns as any)["222"] = { campaign: { status: "ENABLED", advertisingChannelType: "VIDEO" }, campaignBudget: {} };
    await expect(plan("111")).rejects.toThrow(/Merchant Center/);
    await expect(plan("222")).rejects.toThrow(/VIDEO campaign is not available/);
    await expect(plan("999")).rejects.toThrow(/not in the selected Google Ads account/);
  });
});

const AD_IDS: Record<string, string> = { DEMAND_GEN_CAROUSEL_AD: "825196140469", DEMAND_GEN_MULTI_ASSET_AD: "825196157884", DEMAND_GEN_VIDEO_RESPONSIVE_AD: "825280136375" };
const OTHER_DG_GROUP = "203016832250", OTHER_PMAX = "24265654999";
function levels(names: Record<string, string[]> = {}) {
  const base = account();
  return vi.fn<ExecuteTool>(async (name, args: any) => {
    const q = String(args.query), from = q.match(/FROM (\w+)/)![1], id = q.match(/campaign\.id = (\d+)/)?.[1] ?? "";
    if (from === "customer" && /time_zone/.test(q)) return output({ data: [{ customer: { currencyCode: "EUR", timeZone: "Europe/Paris" } }] });
    if (from === "campaign" && /campaign_budget/.test(q)) return base(name, args);
    if (from === "campaign" && id === OTHER_PMAX) return output({ data: [{ campaign: { ...(campaigns[PMAX] as any).campaign, id: OTHER_PMAX, brandGuidelinesEnabled: false } }] });
    if (from === "campaign" && campaigns[id]) return output({ data: [{ campaign: { ...(campaigns[id] as any).campaign, id } }] });
    const group = q.match(/WHERE ad_group\.id = (\d+)$/)?.[1];
    if (from === "ad_group" && group) {
      const rows = group === OTHER_DG_GROUP ? [{ adGroup: { id: group, status: "PAUSED" }, campaign: { status: "PAUSED", advertisingChannelType: "DEMAND_GEN" } }]
        : Object.entries(adGroups).flatMap(([c, list]) => (list as any[]).filter(g => g.adGroup.id === group).map(g => ({ adGroup: { ...g.adGroup, status: "ENABLED" }, campaign: { status: "PAUSED", advertisingChannelType: (campaigns[c] as any).campaign.advertisingChannelType } })));
      return output({ data: rows });
    }
    if (from === "ad_group" && /^SELECT campaign\.id, ad_group\.name FROM/.test(q)) return output({ data: [...(adGroups[id] ?? []), ...(names[id] ?? []).map(n => ({ adGroup: { name: n } }))] });
    if (from === "asset_group") return output({ data: id === PMAX ? [{ assetGroup: { name: "GETMCPADS_TEST_EG_20260918_PMAX_GROUP" } }] : [] });
    if (from === "ad_group_ad" && /ad_group_ad\.ad\.id/.test(q)) return output({ data: (ads[id] ?? []).map((r: any) => ({ ...r, adGroupAd: { ...r.adGroupAd, ad: { ...r.adGroupAd.ad, id: AD_IDS[r.adGroupAd.ad.type] ?? String(r.adGroupAd.ad.resourceName).split("/").pop() } } })) });
    return base(name, args);
  });
}
const level = (extra: Record<string, unknown>, call = levels()) => googleDuplicatePlan({ platform: "google_ads", accountId: "9900000001", campaignId: SEARCH, includeAds: true, ...extra } as any, call, NOW);
const queries = (call: ReturnType<typeof levels>) => call.mock.calls.map(([, a]: any) => String(a.query));

describe("prepare_campaign_duplicate (Google Ads) at the ad group and ad levels", () => {
  it("copies an ad group with its keywords and ads into another Search campaign of the account, under a new name", async () => {
    const call = levels(), p = await level({ level: "adset", adSetIds: ["186902863592"], intoCampaignId: DSA, name: "Competitors KW v2" }, call);
    validatePlan(p);
    expect(p.targets[0].steps.map(s => s.id)).toEqual(["ad_group_1"]);
    const group = ops(p);
    expect(group[0].create).toMatchObject({ name: "Competitors KW v2", type: "SEARCH_STANDARD", campaign: `${C}campaigns/${DSA}`, cpcBidMicros: "10000" });
    expect(group.map(o => o.kind).filter(k => k !== "adGroupCriterionOperation")).toEqual(["adGroupOperation", "adGroupAdOperation"]);
    expect(group.filter(o => o.kind === "adGroupCriterionOperation")).toHaveLength(10);
    expect(p.title).toBe("Copy of Competitors KW v2 from [Northpeak] Competitors KW");
    expect(p.brief).toContain("1 ad group and 1 ad, into campaign 24408420882");
    expect(queries(call).some(q => q.includes(`FROM campaign WHERE campaign.id = ${DSA}`))).toBe(true);
    expect(queries(call).some(q => /FROM campaign_(criterion|asset)/.test(q))).toBe(false);

    const { store, launch } = await memoryStore(p);
    let approved = await store.approve(launch);
    const sent: any[] = [];
    const run = vi.fn<ExecuteTool>(async (_name, args: any) => {
      if (!args.confirm) return output({ applied: false, planHash: "a".repeat(64) });
      sent.push(args.operations);
      return output({ applied: true, validatedByGoogle: true, result: { mutateOperationResponses: args.operations.map((op: any, i: number) => ({ [op.kind.replace("Operation", "Result")]: { resourceName: `${C}x/${i}` } })) } });
    });
    for (let i = 0; i < 4 && launchView(approved).status !== "created_paused"; i++) approved = (await executeLaunch(approved, store, run, { LAUNCHER_MODE: "production" }, async () => {})).launch;
    expect(launchView(approved).status).toBe("created_paused");
    expect(sent[0][0].create.campaign).toBe(`${C}campaigns/${DSA}`);
  });

  it("copies ad groups into their own campaign without their ads, numbered so that the names cannot collide", async () => {
    const p = await level({ level: "adset", adSetIds: ["186902863592"], includeAds: false });
    validatePlan(p);
    const group = ops(p);
    expect(group[0].create).toMatchObject({ name: "Competitors KW #2", campaign: `${C}campaigns/${SEARCH}` });
    expect(group.some(o => o.kind === "adGroupAdOperation")).toBe(false);
    expect(p.brief).toContain("1 ad group, without their ads, into the same campaign");
    expect(p.brief).toContain("Renamed to stay unique in the same campaign: Competitors KW as Competitors KW #2.");
    expect(ops(await level({ level: "adset", adSetIds: ["186902863592"] }, levels({ [SEARCH]: ["competitors kw #2", "Competitors KW #3"] })))[0].create.name).toBe("Competitors KW #4");
    const copyOfCopy = (adGroups[SEARCH][0] as any).adGroup;
    copyOfCopy.name = "Competitors KW #2";
    try { expect(ops(await level({ level: "adset", adSetIds: ["186902863592"] }, levels({ [SEARCH]: ["Competitors KW"] })))[0].create.name).toBe("Competitors KW #3"); }
    finally { copyOfCopy.name = "Competitors KW"; }
    const pmax = await level({ campaignId: PMAX, level: "adset", adSetIds: ["6748303961"] });
    validatePlan(pmax);
    expect(pmax.targets[0].steps.map(s => s.id)).toEqual(["asset_group_1"]);
    expect(ops(pmax)[0].create).toMatchObject({ campaign: `${C}campaigns/${PMAX}`, name: "GETMCPADS_TEST_EG_20260918_PMAX_GROUP #2" });
    expect(ops(pmax).filter(o => o.kind === "assetGroupAssetOperation")).toHaveLength(9);
    expect(ops(pmax).some(o => /^campaign(Budget|Asset)?Operation$/.test(o.kind))).toBe(false);
  });

  it("copies ads into another ad group, and one ad under a new name where Google names the ad", async () => {
    const two = await level({ campaignId: DG, level: "ad", adSetIds: ["203016832249"], adIds: ["825196140469", "825280136375"], intoAdSetId: OTHER_DG_GROUP });
    validatePlan(two);
    expect(two.targets[0].steps.map(s => s.id)).toEqual(["ads_1"]);
    expect(ops(two).map(o => [o.kind, o.create.adGroup, Object.keys(o.create.ad).find(k => k.startsWith("demandGen"))])).toEqual([
      ["adGroupAdOperation", `${C}adGroups/${OTHER_DG_GROUP}`, "demandGenCarouselAd"], ["adGroupAdOperation", `${C}adGroups/${OTHER_DG_GROUP}`, "demandGenVideoResponsiveAd"]]);
    expect(two.targets[0].formats.sort()).toEqual(["carousel", "video"]);
    expect(two.brief).toContain(`2 ads of ad group GETMCPADS_TEST_EG_20260918_DG_GROUP, into ad group ${OTHER_DG_GROUP}`);
    const one = await level({ campaignId: DG, level: "ad", adSetIds: ["203016832249"], adIds: ["825196157884"], name: "DG image v2" });
    expect(ops(one)[0].create).toMatchObject({ adGroup: `${C}adGroups/203016832249`, ad: { name: "DG image v2", demandGenMultiAssetAd: { businessName: "Get MCP Ads" } } });
    expect(one.title).toBe("Copy of DG image v2 from GETMCPADS_TEST_EG_20260918_DEMAND_GEN");
    const rsa = await level({ level: "ad", adSetIds: ["186902863592"], adIds: ["776912835729"] });
    expect(ops(rsa)[0].create.ad).not.toHaveProperty("name");
    await expect(level({ level: "ad", adSetIds: ["186902863592"], adIds: ["776912835729"], name: "RSA v2" })).rejects.toThrow("gives no name to a RESPONSIVE_SEARCH_AD");
  });

  it("refuses what is not in the account or cannot live under the receiving parent, before any write", async () => {
    const call = levels(), ask = (extra: Record<string, unknown>) => level(extra, call);
    await expect(ask({ level: "adset", adSetIds: ["186902863592"], intoCampaignId: "999" })).rejects.toThrow("Campaign 999 is not in the selected Google Ads account");
    await expect(ask({ level: "adset", adSetIds: ["186902863592"], intoCampaignId: DISPLAY })).rejects.toThrow("is a display campaign: ad groups of a search campaign go only into a search campaign");
    await expect(ask({ level: "adset", adSetIds: ["5"] })).rejects.toThrow("Ad groups 5 are not in campaign");
    await expect(ask({ level: "adset", adSetIds: ["186902863592"], name: "Competitors KW" })).rejects.toThrow('The same campaign already has an ad group named "Competitors KW"');
    await expect(ask({ campaignId: DSA, level: "adset", adSetIds: ["207370559011"], intoCampaignId: SEARCH })).rejects.toThrow("no dynamic search ads domain");
    await expect(ask({ campaignId: PMAX, level: "adset", adSetIds: ["6748303961"], intoCampaignId: SEARCH })).rejects.toThrow("asset groups of a performance max campaign go only into a performance max campaign");
    await expect(ask({ campaignId: PMAX, level: "adset", adSetIds: ["6748303961"], intoCampaignId: OTHER_PMAX })).rejects.toThrow("brand guidelines");
    await expect(ask({ campaignId: PMAX, level: "adset", adSetIds: ["1"] })).rejects.toThrow("Asset groups 1 are not in campaign");
    await expect(ask({ campaignId: PMAX, level: "ad", adSetIds: ["6748303961"], adIds: ["1"] })).rejects.toThrow("Performance Max has no ads of its own");
    await expect(ask({ level: "ad", adSetIds: ["186902863592"], adIds: ["1"] })).rejects.toThrow("Ads 1 are not in ad group 186902863592");
    await expect(ask({ level: "ad", adSetIds: ["186902863592"], adIds: ["776912835729"], intoAdSetId: "200365831806" })).rejects.toThrow("go only into an ad group of the same type");
    await expect(ask({ level: "ad", adSetIds: ["186902863592"], adIds: ["776912835729"], intoAdSetId: "404" })).rejects.toThrow("Ad group 404 is not in the selected Google Ads account");
    expect(call.mock.calls.every(([name]) => name === "google_ads_run_gaql")).toBe(true);
    await expect(duplicatePlan({ platform: "google_ads", accountId: "9900000001", campaignId: SEARCH, level: "ad", adSetIds: ["186902863592"], adIds: ["1"], includeAds: true }, levels())).rejects.toThrow("Ads 1 are not in ad group");
  });

  it("puts the media plan's dates and budget on the copied campaign, in the account time zone", async () => {
    const p = await level({ name: "Plan copy", overrides: { start: "2026-11-15T00:00:00+01:00", end: "2026-11-30T23:59:59+01:00", dailyBudget: 25, budgetOn: "adsets" } });
    validatePlan(p);
    const [budget, campaign] = ops(p);
    expect(budget.create).toMatchObject({ amountMicros: "25000000", period: "DAILY", explicitlyShared: false });
    expect(budget.create).not.toHaveProperty("totalAmountMicros");
    expect(campaign.create).toMatchObject({ name: "Plan copy", startDateTime: "2026-11-15 00:00:00", endDateTime: "2026-11-30 23:59:59", campaignBudget: `${C}campaignBudgets/-1` });
    expect(p.brief).toContain("Dates from the media plan, in the account time zone (Europe/Paris).");
    const total = await level({ name: "Plan total", overrides: { start: "2026-11-15T08:00:00Z", end: "2026-11-30T22:59:59Z", lifetimeBudget: 300 } });
    expect(ops(total)[0].create).toMatchObject({ totalAmountMicros: "300000000", period: "CUSTOM_PERIOD" });
    expect(ops(total)[0].create).not.toHaveProperty("amountMicros");
    expect(ops(total)[1].create).toMatchObject({ startDateTime: "2026-11-15 09:00:00", endDateTime: "2026-11-30 23:59:59" });
    await expect(level({ name: "x", overrides: { lifetimeBudget: 300, end: null } })).rejects.toThrow("A lifetime budget needs an end date");
    await expect(level({ name: "x", overrides: { end: "2026-10-01T00:00:00+02:00" } })).rejects.toThrow("The plan's end has passed");
    const started = await level({ name: "x", overrides: { start: "2026-10-01T00:00:00+02:00", end: null } });
    expect(ops(started)[1].create).not.toHaveProperty("startDateTime");
    expect(ops(started)[1].create).not.toHaveProperty("endDateTime");
  });

  it("puts copies under the media plan's own campaign or ad group by reference, without reading it", async () => {
    const intoRef = { $ref: "c0#/result/mutateOperationResponses/1/campaignResult/resourceName", sample: `${C}campaigns/1` };
    const call = levels(), p = await level({ level: "adset", adSetIds: ["186902863592"], intoRef, overrides: { start: "2026-11-15T00:00:00+01:00", dailyBudget: 25 } }, call);
    expect(ops(p)[0].create).toMatchObject({ campaign: intoRef, name: "Competitors KW" });
    expect(p.brief).toContain("1 ad group and 1 ad, into the media plan's campaign");
    expect(p.brief).toContain("The plan's dates and budget stay with the media plan's campaign: Google ad groups have neither.");
    expect(queries(call).filter(q => /FROM campaign WHERE/.test(q))).toHaveLength(1);
    expect(queries(call).some(q => /ad_group\.name FROM/.test(q))).toBe(false);
    const groupRef = { $ref: "c0s0#/result/mutateOperationResponses/0/adGroupResult/resourceName", sample: `${C}adGroups/1` };
    const ad = await level({ campaignId: DG, level: "ad", adSetIds: ["203016832249"], adIds: ["825196157884"], intoRef: groupRef });
    expect(ops(ad)[0].create.adGroup).toEqual(groupRef);
    expect(ad.brief).toContain("into the media plan's ad group");
  });
});
