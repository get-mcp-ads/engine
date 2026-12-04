import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { executeLaunch, launchView, type ExecuteTool } from "../../src/launcher/engine";
import { bingDuplicatePlan, duplicatePlan } from "../../src/launcher/duplicate";
import { memoryStore } from "./fixtures";
import { validatePlan } from "../../src/launcher/policy";

type Row = Record<string, unknown>;
const ACCOUNT = "180000001", SEARCH = "571879531", AUDIENCE = "571879542", PMAX = "571879541", VIDEO = "571879543";
const text = (Text: string, Id: string) => ({ Asset: { Text, Id, Name: null, Type: "TextAsset" }, PinnedField: null, AssetPerformanceLabel: "Unrated", EditorialStatus: "Active" });
const image = (SubType: string, Id: string, CropWidth: number, CropHeight: number, EditorialStatus = "Active") => ({ Asset: { SubType, CropX: 0, CropY: 0, CropWidth, CropHeight, Id, Name: null, Type: "ImageAsset" }, PinnedField: null, AssetPerformanceLabel: "Unrated", EditorialStatus });
const base = { Status: "Paused", TimeZone: "BrusselsCopenhagenMadridParis", AudienceAdsBidAdjustment: 0, TrackingUrlTemplate: null, FinalUrlSuffix: null, UrlCustomParameters: null, BudgetId: null, ExperimentId: null, ForwardCompatibilityMap: [], BudgetType: "DailyBudgetStandard", DailyBudget: 0.05 };
const campaigns: Record<string, Row[]> = {
  Search: [{ ...base, Id: SEARCH, Name: "ISO_MICROSOFT_search_rsa_20261030", Settings: null, CampaignType: "Search", SubType: null, BiddingScheme: { Type: "MaxClicks", MaxCpc: { Amount: 0.05 } }, Languages: ["English"] }],
  Audience: [
    { ...base, Id: AUDIENCE, Name: "ISO_MICROSOFT_audience_daily_20261030", Settings: null, CampaignType: "Audience", SubType: "AudienceStatic", BiddingScheme: { Type: "EnhancedCpc" }, Languages: ["All"] },
    { ...base, Id: VIDEO, Name: "ISO_MICROSOFT_audience_video_20261030", Settings: null, CampaignType: "Audience", SubType: "AudienceVideoAds", BiddingScheme: { Type: "ManualCpv" }, Languages: ["All"] },
  ],
  PerformanceMax: [{ ...base, Id: PMAX, Name: "ISO_MICROSOFT_pmax_20261030", Settings: [{ FinalUrlExpansionOptOut: true, Type: "PerformanceMaxSetting" }], CampaignType: "PerformanceMax", SubType: null, BiddingScheme: { Type: "MaxConversions", TargetCpa: 0.05, MaxCpc: null }, Languages: ["English"] }],
};
const crit = (Criterion: Row, CriterionBid: Row | null, Id: string, kind = "Biddable") => ({ ...(kind === "Biddable" ? { CriterionBid } : {}), Type: `${kind}CampaignCriterion`, Criterion, ForwardCompatibilityMap: null, Status: "Active", Id });
const groupCrit = (AdGroupId: string, Criterion: Row, Id: string, negative = false) => ({ ...(negative ? {} : { CriterionBid: { Multiplier: 0, Type: "BidMultiplier" }, DestinationUrl: null, FinalUrls: null, EditorialStatus: null }), Type: negative ? "NegativeAdGroupCriterion" : "BiddableAdGroupCriterion", AdGroupId, Status: "Active", Criterion, Id });
const france = { LocationId: "66", LocationType: "Country", DisplayName: "France", EnclosedLocationIds: null, Type: "LocationCriterion" };
const bid = (Multiplier: number) => ({ Multiplier, Type: "BidMultiplier" });
const targeting: Record<string, Row[]> = {
  [`${SEARCH}||Location`]: [crit(france, bid(0), "7357596724226"), crit({ LocationId: "1281", LocationType: "State", DisplayName: "Corsica, France", EnclosedLocationIds: null, Type: "LocationCriterion" }, null, "7357596724229", "Negative")],
  [`${SEARCH}||Radius`]: [crit({ Name: "Montreuil 20 km", Radius: "20", RadiusUnit: "Kilometers", LatitudeDegrees: 48.8638, LongitudeDegrees: 2.4485, Type: "RadiusCriterion" }, bid(10), "7357596724227")],
  [`${SEARCH}||LocationIntent`]: [crit({ IntentOption: "PeopleIn", Type: "LocationIntentCriterion" }, null, SEARCH)],
  [`${SEARCH}||Age`]: [crit({ AgeRange: "EighteenToTwentyFour", Type: "AgeCriterion" }, bid(-50), "7357596724231")],
  [`${SEARCH}||Gender`]: [crit({ GenderType: "Female", Type: "GenderCriterion" }, bid(10), "7357596724232")],
  [`${SEARCH}||DayTime`]: [crit({ Day: "Monday", FromHour: 9, FromMinute: "Zero", ToHour: 18, ToMinute: "Zero", Type: "DayTimeCriterion" }, bid(0), "7357596724365")],
  [`${SEARCH}|1177579392830693|Gender`]: [{ ...groupCrit("1177579392830693", { GenderType: "Male", Type: "GenderCriterion" }, "73598707856074"), CriterionBid: bid(5) }],
  [`${AUDIENCE}||Location`]: [crit(france, bid(0), "7357596724690")],
  [`${AUDIENCE}|1176479881630404|RemarketingList`]: [groupCrit("1176479881630404", { AudienceId: "824346150", AudienceType: "RemarketingList", Type: "AudienceCriterion" }, "73529988096495")],
  [`${AUDIENCE}|1176479881630404|Age`]: [groupCrit("1176479881630404", { AgeRange: "TwentyFiveToThirtyFour", Type: "AgeCriterion" }, "73529988096502")],
  [`${AUDIENCE}|1176479881630404|Gender`]: [groupCrit("1176479881630404", { GenderType: "Female", Type: "GenderCriterion" }, "73529988096518")],
  [`${AUDIENCE}|1180877928333016|RemarketingList`]: [groupCrit("1180877928333016", { AudienceId: "824346150", AudienceType: "RemarketingList", Type: "AudienceCriterion" }, "73804866067484", true)],
  [`${PMAX}||Location`]: [crit(france, bid(0), "7357596724682")],
  [`${VIDEO}|1176479881630420|Device`]: ["Computers", "Smartphones", "Tablets", "ConnectedTVs"].map((DeviceName, i) => groupCrit("1176479881630420", { DeviceName, OSName: null, Type: "DeviceCriterion" }, `7352998809652${2 + i}`)),
};
const audienceGroup = (Id: string, Name: string, UsePredictiveTargeting: boolean) => ({ Id, Name, StartDate: { Year: 2026, Month: 10, Day: 30 }, EndDate: null, Language: null, Status: "Paused", PrivacyStatus: null, CpcBid: { Amount: 0.05 }, Network: null, AdRotation: null, AudienceAdsBidAdjustment: null, TrackingUrlTemplate: null, FinalUrlSuffix: null, UrlCustomParameters: null, BiddingScheme: { Type: "InheritFromParent", InheritedBidStrategyType: "EnhancedCpc" }, Settings: [{ Details: ["Gender", "Age", "Audience", "CompanyName", "JobFunction", "Industry"].map(CriterionTypeGroup => ({ CriterionTypeGroup, TargetAndBid: false })), Type: "TargetSetting" }], CpvBid: { Amount: null }, CpmBid: { Amount: 0.01 }, UsePredictiveTargeting, ForwardCompatibilityMap: [] });
const adGroups: Record<string, Row[]> = {
  [SEARCH]: [{ Id: "1177579392830693", Name: "ISO_MICROSOFT_search_rsa_20261030_AG_standard", StartDate: { Year: 2026, Month: 10, Day: 30 }, EndDate: null, Language: null, Status: "Paused", PrivacyStatus: null, CpcBid: { Amount: 0.05 }, Network: "OwnedAndOperatedAndSyndicatedSearch", AdRotation: null, AudienceAdsBidAdjustment: null, TrackingUrlTemplate: null, FinalUrlSuffix: null, UrlCustomParameters: null, BiddingScheme: { Type: "InheritFromParent", InheritedBidStrategyType: "MaxClicks" }, Settings: null, AdGroupType: "SearchStandard", CpvBid: { Amount: null }, CpmBid: { Amount: null }, ForwardCompatibilityMap: [] }],
  [AUDIENCE]: [audienceGroup("1176479881630404", "ISO_MICROSOFT_audience_daily_20261030_AG_display", false), audienceGroup("1180877928333016", "ISO_MICROSOFT_audience_daily_20261030_AG_exclusion", true)],
  [VIDEO]: [{ ...audienceGroup("1176479881630420", "ISO_MICROSOFT_audience_video_20261030_ag_cpv", false), CpcBid: { Amount: null }, CpmBid: { Amount: null }, CpvBid: { Amount: 0.05 }, Settings: null }],
};
const keyword = (Id: string, Text: string, MatchType: string) => ({ Id, Bid: { Amount: 0.05 }, MatchType, Param1: "", Param2: "", Param3: "", Text, Status: "Paused", EditorialStatus: "Active", DestinationUrl: "", TrackingUrlTemplate: null, UrlCustomParameters: null, FinalUrls: null, FinalMobileUrls: null, FinalAppUrls: null, BiddingScheme: { Type: "InheritFromParent", InheritedBidStrategyType: "MaxClicks" }, FinalUrlSuffix: null, ForwardCompatibilityMap: [] });
const keywords: Record<string, Row[]> = { "1177579392830693": [keyword("73599570293111", "get mcp ads", "Exact"), keyword("73599570293133", "mcp server advertising", "Phrase"), keyword("73599570293134", "mcp google ads", "Broad")] };
const adBase = { Status: "Paused", EditorialStatus: "Inactive", DevicePreference: "0", TrackingUrlTemplate: null, UrlCustomParameters: null, FinalUrls: ["https://www.example.com"], FinalMobileUrls: null, FinalAppUrls: null, ForwardCompatibilityMap: [] };
const audienceAd = (Id: string, FinalUrlSuffix: string | null, Images: Row[], heads: [string, string][], long: [string, string], descs: [string, string][]) => ({ ...adBase, Headline: heads[0][0], LongHeadlineString: long[0], Text: descs[0][0], BusinessName: "Get MCP Ads", CallToAction: null, CallToActionLanguage: null, Images, Videos: [], Headlines: heads.map(h => text(...h)), LongHeadline: null, LongHeadlines: [text(...long)], Descriptions: descs.map(d => text(...d)), Id, Type: "ResponsiveAd", AdFormatPreference: null, FinalUrlSuffix });
const ads: Record<string, Row[]> = {
  "1177579392830693": [{ ...adBase, Headlines: [text("Get MCP Ads", "1187472720041982"), text("Run your campaigns with AI", "1174278590251586"), text("Meta, Google and TikTok Ads", "1179776148099687"), text("Connect Claude to your Ads", "1186373218122349"), text("Reports in one question", "1188572241102047")], Descriptions: [text("Query your ad accounts from Claude or ChatGPT, no export needed.", "1173179078444049"), text("Create paused campaigns, review, then launch when you are ready.", "1185273706625564")], Domain: "www.example.com", Path1: "mcp", Path2: "ads", Id: "73598939904065", Type: "ResponsiveSearch", AdFormatPreference: "All", FinalUrlSuffix: null }],
  "1176479881630404": [
    audienceAd("73530220320750", null, [image("LandscapeImageMedia", "1178676636598182", 1200, 628, "Disapproved"), image("SquareImageMedia", "1186373218124797", 1080, 1080, "Disapproved"), image("OriginalImage", "1178676636598182", 1200, 628, "Disapproved")],
      [["Get MCP Ads", "1187472720041982"], ["Your ad accounts in AI", "1175378101799491"], ["Run your campaigns", "1177577125181749"]], ["Connect your ad accounts to your AI assistant with Get MCP Ads", "1181975171320937"],
      [["Reports, analysis and paused launches on your ad accounts.", "1186373218124845"], ["Every change waits for your approval before it goes live.", "1187472729488558"]]),
    audienceAd("73530220320993", "utm_content=ISO_MICROSOFT_audience_ratios_AD", [image("OriginalImage", "1185273706633548", 1200, 628), image("LandscapeImageMedia", "1185273706633548", 1200, 628), image("SquareImageMedia", "1180875659827832", 1080, 1080, "Disapproved"), image("ImageMedia201X100", "1183074683056906", 1206, 600), image("ImageMedia120X100", "1180875659827864", 720, 600), image("ImageMedia200X100", "1174278590260578", 1200, 600), image("ImageMedia169X100", "1185273706633628", 1014, 600), image("ImageMedia124X100", "1174278590260610", 744, 600), image("ImageMedia153X100", "1180875659827928", 918, 600), image("LandscapeLogoMedia", "1187472729488526", 1200, 300), image("SquareLogoMedia", "1176477612958596", 600, 600),
      image("ImageMedia93X100", "1185273706633548", 558, 600)],
      [["Get MCP Ads", "1187472720041982"], ["Your Ads in your AI", "1187472729497134"], ["Ad reports in plain English", "1173179078454657"]], ["Run Microsoft Advertising from your AI assistant with Get MCP Ads", "1179776148110823"],
      [["Read your results and prepare campaigns, always created paused.", "1175378101807187"], ["Every launch needs your approval before it is published.", "1179776148110839"]]),
  ],
  "1180877928333016": [audienceAd("73805098491738", null, [image("OriginalImage", "1183074683052906", 1080, 1080, "Disapproved"), image("SquareImageMedia", "1183074683052906", 1080, 1080, "Disapproved")],
    [["Get MCP Ads", "1187472720041982"], ["Campaigns paused by default", "1188572241107007"], ["One login for all your ads", "1173179078448385"]], ["Your Microsoft Ads campaigns run from your AI assistant", "1179776148104503"],
    [["Launch paused campaigns, review, then publish.", "1175378101801107"], ["Reports, analysis and paused launches on your ad accounts.", "1186373218124845"]])],
};
const assetGroups: Row[] = [
  { Name: "ISO_MICROSOFT_pmax_20261030_ag", Status: "Paused", StartDate: { Year: 2026, Month: 10, Day: 30 }, EndDate: null, Path1: "mcp", Path2: "advertising", BusinessName: "Get MCP Ads",
    Headlines: [text("Get MCP Ads", "1187472720041982"), text("An MCP server for your Ads", "1175378101799475"), text("Meta, Google, TikTok, Bing", "1175378101799459"), text("Connect Claude to your Ads", "1186373218122349")],
    LongHeadlines: [text("Run your ad campaigns from Claude or ChatGPT with Get MCP Ads", "1188572241105183")],
    Descriptions: [text("Read your results and launch paused campaigns.", "1184174194440795"), text("Get MCP Ads securely connects your ad accounts to your AI assistant.", "1173179078446545")],
    Images: [image("LandscapeImageMedia", "1178676636598182", 1200, 628, "Disapproved"), image("SquareImageMedia", "1186373218124797", 1080, 1080, "Disapproved"), image("LandscapeLogoMedia", "1187472729488526", 1200, 300, "Disapproved"), image("SquareLogoMedia", "1176477612958596", 600, 600, "Disapproved")],
    CallToAction: "LearnMore", FinalUrls: ["https://www.example.com"], FinalMobileUrls: null, EditorialStatus: "Active", Id: "1176479881630388", ForwardCompatibilityMap: [] },
];

const output = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
function account(overrides: Record<string, Row[]> = {}) {
  return vi.fn<ExecuteTool>(async (name, args: any) => {
    expect(args.accountId).toBe(ACCOUNT);
    if (name === "bing_health_check") return output({ environment: "production", Account: { Id: ACCOUNT, CurrencyCode: "EUR", ParentCustomerId: "250000001" } });
    if (name === "bing_get_campaigns") return output({ Campaigns: overrides[args.campaignType] ?? campaigns[args.campaignType] ?? [] });
    if (name === "bing_get_targeting") {
      if (args.criterionType === "Webpage" || args.criterionType === "Genre" && ![VIDEO, "571879556"].includes(args.campaignId)) return output({ error: "Microsoft Advertising API 400 (5123)." });
      const found = targeting[`${args.campaignId}|${args.adGroupId ?? ""}|${args.criterionType}`] ?? [];
      return output(args.adGroupId ? { AdGroupCriterions: found } : { CampaignCriterions: found, PartialErrors: null });
    }
    if (name === "bing_get_ad_groups") return output({ AdGroups: adGroups[args.campaignId] ?? [] });
    if (name === "bing_get_keywords") return output({ Keywords: keywords[args.adGroupId] ?? [] });
    if (name === "bing_get_ads") return output({ Ads: ads[args.adGroupId] ?? [] });
    if (name === "bing_get_asset_groups") return output({ PartialErrors: [], AssetGroups: [PMAX, "571879547"].includes(args.campaignId) ? assetGroups : [] });
    if (name === "bing_get_negative_keywords") return output({ EntityNegativeKeywords: [] });
    if (name === "bing_get_ad_extensions") return output({ AdExtensionAssociationCollection: [{ AdExtensionAssociations: [] }] });
    throw new Error(`unexpected read ${name}`);
  });
}
const NOW = Date.parse("2026-10-30T15:00:00Z");
const LABEL: Record<string, string> = { [SEARCH]: "search_rsa", [AUDIENCE]: "audience_daily", [PMAX]: "pmax", [VIDEO]: "audience_video" };
const copy = (campaignId: string, call = account(), extra = {}) => bingDuplicatePlan({ platform: "bing_ads", accountId: ACCOUNT, campaignId, name: `ISO_MICROSOFT_${LABEL[campaignId] ?? campaignId}_copy_20261030`, includeAds: true, ...extra }, call, NOW);
const steps = (p: Awaited<ReturnType<typeof copy>>) => p.targets[0].steps;
const dump = (name: string, p: unknown) => { if (process.env.BING_COPY_DUMP) writeFileSync(`${process.env.BING_COPY_DUMP}/${name}.json`, JSON.stringify(p)); };

describe("prepare_campaign_duplicate (Microsoft Advertising)", () => {
  it("copies a Search campaign: settings, every criterion, keywords and the RSA content only", async () => {
    const call = account(), p = await copy(SEARCH, call);
    validatePlan(p); dump("search", p);
    const s = steps(p);
    expect(s[0]).toMatchObject({ id: "campaign", tool: "bing_create_campaign", arguments: { data: { Name: "ISO_MICROSOFT_search_rsa_copy_20261030", CampaignType: "Search", BudgetType: "DailyBudgetStandard", DailyBudget: 0.05, Languages: ["English"], BiddingScheme: { Type: "MaxClicks", MaxCpc: { Amount: 0.05 } }, TimeZone: "BrusselsCopenhagenMadridParis" } } });
    expect(JSON.stringify(s[0].arguments)).not.toMatch(/"(Id|Status)"/);
    const campaignCriteria = s.filter(x => x.tool === "bing_add_campaign_targeting").map(x => (x.arguments as any).data);
    expect(campaignCriteria).toEqual([
      { Type: "BiddableCampaignCriterion", Criterion: { LocationId: "66", Type: "LocationCriterion" }, CriterionBid: { Multiplier: 0, Type: "BidMultiplier" } },
      { Type: "NegativeCampaignCriterion", Criterion: { LocationId: "1281", Type: "LocationCriterion" } },
      { Type: "BiddableCampaignCriterion", Criterion: { Name: "Montreuil 20 km", Radius: "20", RadiusUnit: "Kilometers", LatitudeDegrees: 48.8638, LongitudeDegrees: 2.4485, Type: "RadiusCriterion" }, CriterionBid: { Multiplier: 10, Type: "BidMultiplier" } },
      { Type: "BiddableCampaignCriterion", Criterion: { IntentOption: "PeopleIn", Type: "LocationIntentCriterion" } },
      expect.objectContaining({ Criterion: { AgeRange: "EighteenToTwentyFour", Type: "AgeCriterion" } }),
      expect.objectContaining({ Criterion: { GenderType: "Female", Type: "GenderCriterion" } }),
      expect.objectContaining({ Criterion: expect.objectContaining({ Day: "Monday", Type: "DayTimeCriterion" }) }),
    ]);
    expect(s.find(x => x.id === "ad_group_1")).toMatchObject({ tool: "bing_create_ad_group", arguments: { campaignId: { $ref: "campaign#/CampaignIds/0" }, campaignType: "Search", data: { Name: "ISO_MICROSOFT_search_rsa_20261030_AG_standard", AdGroupType: "SearchStandard", Network: "OwnedAndOperatedAndSyndicatedSearch", CpcBid: { Amount: 0.05 } } } });
    expect(s.filter(x => x.tool === "bing_create_keyword").map(x => (x.arguments as any).data)).toEqual([
      { Text: "get mcp ads", MatchType: "Exact", Bid: { Amount: 0.05 } }, { Text: "mcp server advertising", MatchType: "Phrase", Bid: { Amount: 0.05 } }, { Text: "mcp google ads", MatchType: "Broad", Bid: { Amount: 0.05 } }]);
    const rsa = s.find(x => x.tool === "bing_create_ad")!.arguments as any;
    expect(rsa.adGroupId).toEqual({ $ref: "ad_group_1#/AdGroupIds/0", sample: "1" });
    expect(rsa.data).toEqual({ Type: "ResponsiveSearch", Path1: "mcp", Path2: "ads", FinalUrls: ["https://www.example.com"],
      Headlines: ["Get MCP Ads", "Run your campaigns with AI", "Meta, Google and TikTok Ads", "Connect Claude to your Ads", "Reports in one question"].map(Text => ({ Asset: { Type: "TextAsset", Text } })),
      Descriptions: ["Query your ad accounts from Claude or ChatGPT, no export needed.", "Create paused campaigns, review, then launch when you are ready."].map(Text => ({ Asset: { Type: "TextAsset", Text } })) });
    expect(call.mock.calls.filter(([n, a]: any) => n === "bing_get_targeting" && ["Webpage", "Genre"].includes(a.criterionType))).toEqual([]);
    expect(call.mock.calls.filter(([n]) => n === "bing_get_negative_keywords")).toHaveLength(2);
    expect(p.targets[0]).toMatchObject({ platform: "bing_ads", accountId: ACCOUNT, currency: "EUR", formats: ["text"] });
  });
  it("copies an Audience campaign with its audience exclusion and only the image crops a new ad accepts", async () => {
    const call = account(), p = await copy(AUDIENCE, call);
    validatePlan(p); dump("audience", p);
    const s = steps(p);
    expect((s[0].arguments as any).data).toMatchObject({ CampaignType: "Audience", Languages: ["All"], BiddingScheme: { Type: "EnhancedCpc" } });
    expect((s[0].arguments as any).data.SubType).toBeUndefined();
    expect(s.filter(x => x.tool === "bing_create_ad_group").map(x => (x.arguments as any).data)).toEqual([
      expect.objectContaining({ Name: "ISO_MICROSOFT_audience_daily_20261030_AG_display", UsePredictiveTargeting: false, CpcBid: { Amount: 0.05 }, CpmBid: { Amount: 0.01 }, Settings: [expect.objectContaining({ Type: "TargetSetting" })] }),
      expect.objectContaining({ Name: "ISO_MICROSOFT_audience_daily_20261030_AG_exclusion", UsePredictiveTargeting: true }),
    ]);
    const audience = s.filter(x => x.tool === "bing_add_ad_group_targeting" && (x.arguments as any).criterionType === "Audience").map(x => (x.arguments as any).data);
    expect(audience).toEqual([
      { Type: "BiddableAdGroupCriterion", Criterion: { AudienceId: "824346150", Type: "AudienceCriterion" }, CriterionBid: { Multiplier: 0, Type: "BidMultiplier" } },
      { Type: "NegativeAdGroupCriterion", Criterion: { AudienceId: "824346150", Type: "AudienceCriterion" } },
    ]);
    const adsCopied = s.filter(x => x.tool === "bing_create_ad").map(x => (x.arguments as any).data);
    expect(adsCopied).toHaveLength(3);
    expect(adsCopied[1].Images.map((i: any) => i.Asset.SubType)).toEqual(["OriginalImage", "LandscapeImageMedia", "SquareImageMedia", "ImageMedia201X100", "ImageMedia120X100", "ImageMedia200X100", "ImageMedia169X100", "ImageMedia124X100", "ImageMedia153X100", "LandscapeLogoMedia", "SquareLogoMedia"]);
    expect(adsCopied[1].Images[0]).toEqual({ Asset: { SubType: "OriginalImage", CropX: 0, CropY: 0, CropWidth: 1200, CropHeight: 628, Type: "ImageAsset", Id: "1185273706633548" } });
    expect(adsCopied[1]).toMatchObject({ BusinessName: "Get MCP Ads", FinalUrlSuffix: "utm_content=ISO_MICROSOFT_audience_ratios_AD", LongHeadlines: [{ Asset: { Type: "TextAsset", Text: "Run Microsoft Advertising from your AI assistant with Get MCP Ads" } }] });
    for (const ad of adsCopied) for (const field of ["Headline", "LongHeadlineString", "Text", "DevicePreference"]) expect(ad[field]).toBeUndefined();
    expect(call.mock.calls.filter(([n]) => ["bing_get_negative_keywords", "bing_get_ad_extensions", "bing_get_keywords"].includes(n))).toEqual([]);
    expect(p.targets[0].formats).toEqual(["image"]);
  });
  it("copies a Performance Max campaign with its asset groups and assets by ID", async () => {
    const call = account(), p = await copy(PMAX, call);
    validatePlan(p); dump("pmax", p);
    const s = steps(p);
    expect((s[0].arguments as any).data).toMatchObject({ CampaignType: "PerformanceMax", BiddingScheme: { Type: "MaxConversions", TargetCpa: 0.05 }, Settings: [{ FinalUrlExpansionOptOut: true, Type: "PerformanceMaxSetting" }] });
    expect(s.map(x => x.tool)).toEqual(["bing_create_campaign", "bing_add_campaign_targeting", "bing_create_asset_group"]);
    expect((s[2].arguments as any).data).toMatchObject({ Name: "ISO_MICROSOFT_pmax_20261030_ag", BusinessName: "Get MCP Ads", CallToAction: "LearnMore", Path1: "mcp", Path2: "advertising",
      Images: [expect.objectContaining({ Asset: expect.objectContaining({ SubType: "LandscapeImageMedia", Id: "1178676636598182" }) }), expect.anything(), expect.anything(), expect.objectContaining({ Asset: expect.objectContaining({ SubType: "SquareLogoMedia", Id: "1176477612958596" }) })] });
    expect(call.mock.calls.filter(([n, a]: any) => n === "bing_get_targeting" && !["Location", "Radius", "LocationIntent", "Age", "Gender", "DayTime", "Device"].includes(a.criterionType))).toEqual([]);
    expect(p.brief).toContain("Audience signals of asset groups are not copied");
  });
  it("leaves the device criteria Microsoft creates with each video ad group to Microsoft", async () => {
    const p = await copy(VIDEO);
    validatePlan(p);
    expect((steps(p)[0].arguments as any).data).toMatchObject({ SubType: "AudienceVideoAds", BiddingScheme: { Type: "ManualCpv" } });
    expect(steps(p).find(x => x.id === "ad_group_1")).toMatchObject({ arguments: { data: { CpvBid: { Amount: 0.05 } } } });
    expect(steps(p).some(x => JSON.stringify(x.arguments).includes("DeviceCriterion"))).toBe(false);
    expect(p.brief).toContain("Device bid adjustments of video ad groups are not copied");
  });
  it("names bid strategies the way Microsoft accepts them on create and moves a lifetime budget forward", async () => {
    const lifetime = { ...campaigns.Audience[1], Id: "571879556", BudgetType: "LifetimeBudgetStandard", DailyBudget: 5, StartDate: "2026-10-31T00:00:00", EndDate: "2026-11-03T00:00:00", UseCampaignLevelDates: true, BiddingScheme: { Type: "ManualCpm" } };
    const tis = { ...campaigns.Search[0], Id: "571879544", BiddingScheme: { Type: "TargetImpressionShare", TargetAdPosition: "MainLine", TargetImpressionShare: 50, MaxCpc: { Amount: 0.05 } } };
    const value = { ...campaigns.PerformanceMax[0], Id: "571879547", BiddingScheme: { Type: "MaxConversionValue", TargetRoas: 2 } };
    Object.assign(adGroups, { "571879544": adGroups[SEARCH], "571879556": adGroups[VIDEO] });
    const call = account({ Search: [tis], Audience: [lifetime], PerformanceMax: [value] });
    expect((steps(await copy("571879544", call))[0].arguments as any).data.BiddingScheme).toEqual({ Type: "TargetImpressionShareBiddingScheme", TargetAdPosition: "MainLine", TargetImpressionShare: 50, MaxCpc: { Amount: 0.05 } });
    expect((steps(await copy("571879547", call))[0].arguments as any).data.BiddingScheme).toEqual({ Type: "MaxConversionValueBiddingScheme", TargetRoas: 2 });
    const late = await copy("571879556", call, {}), data = (steps(late)[0].arguments as any).data;
    expect(data).toMatchObject({ BudgetType: "LifetimeBudgetStandard", DailyBudget: 5, UseCampaignLevelDates: true, StartDate: "2026-10-31T00:00:00", EndDate: "2026-11-03T00:00:00" });
    const after = await bingDuplicatePlan({ platform: "bing_ads", accountId: ACCOUNT, campaignId: "571879556", name: "later", includeAds: true }, call, Date.parse("2026-11-02T10:00:00Z"));
    expect((steps(after)[0].arguments as any).data).toMatchObject({ StartDate: "2026-11-03T00:00:00", EndDate: "2026-11-06T00:00:00" });
    expect(after.brief).toContain("runs 3 days from tomorrow");
  });
  it("copies only the chosen ad groups and refuses feed, hotel and app campaigns", async () => {
    const p = await copy(AUDIENCE, account(), { adSetIds: ["1180877928333016"], includeAds: false });
    expect(steps(p).filter(x => x.tool === "bing_create_ad_group")).toHaveLength(1);
    expect(steps(p).some(x => x.tool === "bing_create_ad")).toBe(false);
    await expect(copy(AUDIENCE, account(), { adSetIds: ["1"] })).rejects.toThrow("not in campaign");
    const shopping = { ...campaigns.Search[0], Id: "9", CampaignType: "Shopping", Settings: [{ Type: "ShoppingSetting", StoreId: 1 }] };
    await expect(copy("9", account({ Shopping: [shopping] }))).rejects.toThrow("store, hotel feed or app");
    await expect(copy("404")).rejects.toThrow("not in the selected Microsoft Advertising account");
  });

  it("leaves out the empty responsive ad Microsoft adds to each dynamic search ad group", async () => {
    const DSA = "571879545", GROUP = "1176479881630436", fallback = account();
    const call = vi.fn<ExecuteTool>(async (name, args: any) => {
      if (name === "bing_get_campaigns" && args.campaignType === "Search") return output({ Campaigns: [{ ...campaigns.Search[0], Id: DSA, Name: "ISO_MICROSOFT_search_dsa_20261030", BiddingScheme: { Type: "EnhancedCpc" }, Languages: ["All"],
        Settings: [{ DomainName: "example.com", Language: "English", Source: "SystemIndex", PageFeedIds: [], Type: "DynamicSearchAdsSetting" }] }] });
      if (name === "bing_get_ad_groups" && args.campaignId === DSA) return output({ AdGroups: [{ ...adGroups[SEARCH][0], Id: GROUP, Name: "ISO_MICROSOFT_search_dsa_20261030_grp_dynamic", AdGroupType: "SearchDynamic" }] });
      if (name === "bing_get_targeting" && args.adGroupId === GROUP && args.criterionType === "Webpage") return output({ AdGroupCriterions: [] });
      if (name === "bing_get_ads" && args.adGroupId === GROUP) return output({ Ads: [
        { Headline: "", LongHeadlineString: "", Text: "", BusinessName: "", CallToAction: null, CallToActionLanguage: null, Images: [], Headlines: null, LongHeadline: null, Descriptions: null, Id: "73530220320751", Type: "ResponsiveAd", Status: "Active", EditorialStatus: "Active", DevicePreference: "0", AdFormatPreference: null, TrackingUrlTemplate: null, FinalUrlSuffix: null, UrlCustomParameters: null, FinalUrls: null, FinalMobileUrls: null, FinalAppUrls: null, ForwardCompatibilityMap: [] },
        { ...adBase, FinalUrls: null, Text: "Run your ad campaigns from your assistant in plain language.", TextPart2: "Set up in minutes, no code, with approval before every send.", Path1: "docs", Path2: "mcp", Id: "73530220320752", Type: "DynamicSearch", AdFormatPreference: null, FinalUrlSuffix: null },
      ] });
      return fallback(name, args);
    });
    const p = await bingDuplicatePlan({ platform: "bing_ads", accountId: ACCOUNT, campaignId: DSA, name: "ISO_MICROSOFT_search_dsa_copy_20261030", includeAds: true }, call, NOW);
    validatePlan(p);
    expect(steps(p).filter(x => x.tool === "bing_create_ad").map(x => (x.arguments as any).data)).toEqual([
      { Type: "DynamicSearch", Path1: "docs", Path2: "mcp", Text: "Run your ad campaigns from your assistant in plain language.", TextPart2: "Set up in minutes, no code, with approval before every send." }]);
    expect(p.brief).toContain("1 ad group and 1 ad.");
  });

  it("says once that video groups keep the device criteria Microsoft creates", async () => {
    const CTV = "1177579392830933", fallback = account();
    const call = vi.fn<ExecuteTool>(async (name, args: any) => {
      if (name === "bing_get_ad_groups" && args.campaignId === VIDEO) return output({ AdGroups: [...adGroups[VIDEO], { ...adGroups[VIDEO][0], Id: CTV, Name: "ISO_MICROSOFT_audience_video_20261030_ag_ctv" }] });
      if (name === "bing_get_targeting" && args.adGroupId === CTV && args.criterionType === "Device")
        return output({ AdGroupCriterions: ["Computers", "Smartphones", "Tablets", "ConnectedTVs"].map((DeviceName, i) => groupCrit(CTV, { DeviceName, OSName: null, Type: "DeviceCriterion" }, `7352998809653${i}`)) });
      return fallback(name, args);
    });
    const p = await copy(VIDEO, call);
    expect(steps(p).filter(x => x.tool === "bing_create_ad_group")).toHaveLength(2);
    expect(p.brief.split("Device bid adjustments of video ad groups are not copied")).toHaveLength(2);
  });
});

const SEARCH_2 = "571879599", AUDIENCE_2 = "571879600";
const sameTypes = { Search: [...campaigns.Search, { ...campaigns.Search[0], Id: SEARCH_2, Name: "ISO_MICROSOFT_search_second" }], Audience: [...campaigns.Audience, { ...campaigns.Audience[0], Id: AUDIENCE_2, Name: "ISO_MICROSOFT_audience_second" }] };
Object.assign(adGroups, { [SEARCH_2]: [{ ...adGroups[SEARCH][0], Id: "1177579392839999", Name: "Other group" }], [AUDIENCE_2]: [audienceGroup("1176479881639999", "ISO_MICROSOFT_audience_second_AG", false)] });
const at = (extra: Record<string, unknown>, call = account(sameTypes)) => bingDuplicatePlan({ platform: "bing_ads", accountId: ACCOUNT, campaignId: SEARCH, includeAds: true, ...extra } as any, call, NOW);
const reads = (call: ReturnType<typeof account>) => call.mock.calls.map(([n, a]: any) => [n, a.campaignId, a.adGroupId].filter(Boolean).join(" "));

describe("prepare_campaign_duplicate (Microsoft Advertising) at the ad group and ad levels", () => {
  it("copies an ad group with its targeting, keywords and ads into another Search campaign, under a new name", async () => {
    const call = account(sameTypes), p = await at({ level: "adset", adSetIds: ["1177579392830693"], intoCampaignId: SEARCH_2, name: "AG standard v2" }, call);
    validatePlan(p);
    const s = steps(p);
    expect(s[0]).toMatchObject({ id: "ad_group_1", tool: "bing_create_ad_group", arguments: { campaignId: SEARCH_2, campaignType: "Search", data: { Name: "AG standard v2", AdGroupType: "SearchStandard", CpcBid: { Amount: 0.05 } } } });
    expect(s.some(x => x.tool === "bing_create_campaign" || x.tool === "bing_add_campaign_targeting")).toBe(false);
    expect(s.filter(x => x.id !== "ad_group_1").every(x => (x.arguments as any).campaignId === SEARCH_2 && (x.arguments as any).adGroupId?.$ref === "ad_group_1#/AdGroupIds/0")).toBe(true);
    expect(s.map(x => x.tool).filter(t => t !== "bing_create_ad_group")).toEqual(["bing_add_ad_group_targeting", "bing_create_keyword", "bing_create_keyword", "bing_create_keyword", "bing_create_ad"]);
    expect(p.title).toBe("Copy of AG standard v2 from ISO_MICROSOFT_search_rsa_20261030");
    expect(p.brief).toContain(`1 ad group and 1 ad, into campaign ${SEARCH_2}`);
    expect(reads(call).filter(r => /^bing_get_(targeting|negative_keywords|ad_extensions) \d+$/.test(r))).toEqual([]);
    expect(reads(call)).toContain(`bing_get_ad_groups ${SEARCH_2}`);

    const { store, launch } = await memoryStore(p);
    let approved = await store.approve(launch);
    const writes: any[] = [];
    const run = vi.fn<ExecuteTool>(async (name, args: any) => {
      if (!args.confirm) return output({ preview: true });
      writes.push([name, args.campaignId, args.adGroupId]);
      return output(name === "bing_create_ad_group" ? { AdGroupIds: ["1188"], PartialErrors: [] } : { PartialErrors: [] });
    });
    for (let i = 0; i < 6 && launchView(approved).status !== "created_paused"; i++) approved = (await executeLaunch(approved, store, run, { LAUNCHER_MODE: "production" }, async () => {})).launch;
    expect(launchView(approved).status).toBe("created_paused");
    expect(writes[0]).toEqual(["bing_create_ad_group", SEARCH_2, undefined]);
    expect(writes.slice(1).every(([, c, g]) => c === SEARCH_2 && g === "1188")).toBe(true);
  });

  it("copies ad groups into their own campaign without their ads, numbered so that the names cannot collide", async () => {
    const p = await at({ campaignId: AUDIENCE, level: "adset", adSetIds: ["1176479881630404", "1180877928333016"], includeAds: false });
    validatePlan(p);
    expect(steps(p).filter(x => x.tool === "bing_create_ad_group").map(x => [(x.arguments as any).campaignId, (x.arguments as any).data.Name])).toEqual([
      [AUDIENCE, "ISO_MICROSOFT_audience_daily_20261030_AG_display #2"], [AUDIENCE, "ISO_MICROSOFT_audience_daily_20261030_AG_exclusion #2"]]);
    expect(steps(p).some(x => x.tool === "bing_create_ad")).toBe(false);
    expect(p.brief).toContain("2 ad groups, without their ads, into the same campaign");
    expect(p.brief).toContain("Renamed to stay unique in the same campaign: ISO_MICROSOFT_audience_daily_20261030_AG_display as ISO_MICROSOFT_audience_daily_20261030_AG_display #2");
    const pmax = await at({ campaignId: PMAX, level: "adset", adSetIds: ["1176479881630388"] });
    validatePlan(pmax);
    expect(steps(pmax).map(x => [x.tool, (x.arguments as any).campaignId, (x.arguments as any).data.Name])).toEqual([["bing_create_asset_group", PMAX, "ISO_MICROSOFT_pmax_20261030_ag #2"]]);
  });

  it("copies ads into another ad group, of the same campaign or another one, and refuses a name since Microsoft ads have none", async () => {
    const same = await at({ campaignId: AUDIENCE, level: "ad", adSetIds: ["1176479881630404"], adIds: ["73530220320993", "73530220320750"], intoAdSetId: "1180877928333016" });
    validatePlan(same);
    expect(steps(same).map(x => [x.id, x.tool, (x.arguments as any).campaignId, (x.arguments as any).adGroupId])).toEqual([
      ["ad_1", "bing_create_ad", AUDIENCE, "1180877928333016"], ["ad_2", "bing_create_ad", AUDIENCE, "1180877928333016"]]);
    expect((steps(same)[0].arguments as any).data).toMatchObject({ Type: "ResponsiveAd", FinalUrlSuffix: "utm_content=ISO_MICROSOFT_audience_ratios_AD" });
    expect(same.brief).toContain("2 ads of ad group ISO_MICROSOFT_audience_daily_20261030_AG_display, into ad group 1180877928333016");
    const call = account(sameTypes), other = await at({ campaignId: AUDIENCE, level: "ad", adSetIds: ["1176479881630404"], adIds: ["73530220320993"], intoAdSetId: "1176479881639999" }, call);
    expect(steps(other).map(x => [(x.arguments as any).campaignId, (x.arguments as any).adGroupId])).toEqual([[AUDIENCE_2, "1176479881639999"]]);
    expect(reads(call)).not.toContain(`bing_get_ad_groups ${VIDEO}`);
    await expect(at({ campaignId: AUDIENCE, level: "ad", adSetIds: ["1176479881630404"], adIds: ["73530220320993"], name: "v2" })).rejects.toThrow("Microsoft Advertising ads have no name");
  });

  it("refuses what is not in the account or cannot live under the receiving parent, before any write", async () => {
    const call = account(sameTypes), ask = (extra: Record<string, unknown>) => at(extra, call);
    await expect(ask({ level: "adset", adSetIds: ["1177579392830693"], intoCampaignId: AUDIENCE })).rejects.toThrow(`Campaign ${AUDIENCE} is not a Search campaign of the selected Microsoft Advertising account`);
    await expect(ask({ level: "adset", adSetIds: ["1177579392830693"], intoCampaignId: "404" })).rejects.toThrow("is not a Search campaign");
    await expect(ask({ campaignId: AUDIENCE, level: "adset", adSetIds: ["1176479881630404"], intoCampaignId: VIDEO })).rejects.toThrow(`Campaign ${VIDEO} is a video campaign and campaign ${AUDIENCE} is not`);
    await expect(ask({ level: "adset", adSetIds: ["1"] })).rejects.toThrow("Ad groups 1 are not in campaign");
    await expect(ask({ level: "adset", adSetIds: ["1177579392830693"], name: "ISO_MICROSOFT_search_rsa_20261030_AG_standard" })).rejects.toThrow("The same campaign already has an ad group named");
    await expect(ask({ campaignId: PMAX, level: "adset", adSetIds: ["1"] })).rejects.toThrow("Asset groups 1 are not in campaign");
    await expect(ask({ campaignId: PMAX, level: "ad", adSetIds: ["1176479881630388"], adIds: ["1"] })).rejects.toThrow("Performance Max has no ads of its own");
    await expect(ask({ level: "ad", adSetIds: ["1177579392830693"], adIds: ["1"] })).rejects.toThrow("Ads 1 are not in ad group 1177579392830693");
    await expect(ask({ campaignId: AUDIENCE, level: "ad", adSetIds: ["1176479881630404"], adIds: ["73530220320993"], intoAdSetId: "77" })).rejects.toThrow("Ad group 77 is not in an Audience campaign of the selected Microsoft Advertising account");
    expect(call.mock.calls.every(([name]) => /^bing_(get_|health_check)/.test(name))).toBe(true);
    await expect(duplicatePlan({ platform: "bing_ads", accountId: ACCOUNT, campaignId: SEARCH, level: "ad", adSetIds: ["1177579392830693"], adIds: ["1"], includeAds: true }, account())).rejects.toThrow("Ads 1 are not in ad group");
  });

  it("puts the media plan's budget on the copied campaign and its dates on each copied ad group, or on the campaign with a lifetime budget", async () => {
    const daily = await at({ name: "Plan copy", overrides: { start: "2026-11-15T00:00:00+01:00", end: "2026-11-30T23:59:59+01:00", dailyBudget: 12, budgetOn: "adsets" } });
    validatePlan(daily);
    expect((steps(daily)[0].arguments as any).data).toMatchObject({ Name: "Plan copy", BudgetType: "DailyBudgetStandard", DailyBudget: 12 });
    expect((steps(daily)[0].arguments as any).data).not.toHaveProperty("UseCampaignLevelDates");
    expect((steps(daily).find(x => x.id === "ad_group_1")!.arguments as any).data).toMatchObject({ StartDate: { Year: 2026, Month: 11, Day: 15 }, EndDate: { Year: 2026, Month: 11, Day: 30 } });
    expect(daily.brief).toContain("Daily budget from the media plan.");
    const total = await at({ name: "Plan total", overrides: { start: "2026-11-15T00:00:00+01:00", end: "2026-11-30T23:59:59+01:00", lifetimeBudget: 300 } });
    validatePlan(total);
    expect((steps(total)[0].arguments as any).data).toMatchObject({ BudgetType: "LifetimeBudgetStandard", DailyBudget: 300, UseCampaignLevelDates: true, StartDate: "2026-11-15T00:00:00", EndDate: "2026-11-30T00:00:00" });
    const group = (steps(total).find(x => x.id === "ad_group_1")!.arguments as any).data;
    expect(group).not.toHaveProperty("StartDate");
    expect(group).not.toHaveProperty("EndDate");
    await expect(at({ name: "x", overrides: { lifetimeBudget: 300, start: "2026-11-15T00:00:00+01:00", end: null } })).rejects.toThrow("A lifetime budget needs the plan's end date");
    await expect(at({ name: "x", overrides: { end: "2026-10-01T00:00:00+02:00" } })).rejects.toThrow("The plan's end date has passed");
  });

  it("puts copies under the media plan's own campaign or ad group by reference, without reading it", async () => {
    const campaignRef = { $ref: "c0#/CampaignIds/0", sample: "1" }, groupRef = { $ref: "c0s0#/AdGroupIds/0", sample: "1" };
    const call = account(sameTypes), p = await at({ level: "adset", adSetIds: ["1177579392830693"], intoRef: campaignRef, overrides: { start: "2026-11-15T00:00:00+01:00", dailyBudget: 12 } }, call);
    expect(steps(p).every(x => (x.arguments as any).campaignId === campaignRef)).toBe(true);
    expect((steps(p)[0].arguments as any).data).toMatchObject({ Name: "ISO_MICROSOFT_search_rsa_20261030_AG_standard", StartDate: { Year: 2026, Month: 11, Day: 15 } });
    expect(reads(call).filter(r => r.startsWith("bing_get_ad_groups"))).toEqual([`bing_get_ad_groups ${SEARCH}`]);
    expect(p.brief).toContain("into the media plan's campaign");
    expect(p.brief).toContain("The plan's budget stays with the media plan's campaign: Microsoft budgets the campaign.");
    const ad = await at({ level: "ad", adSetIds: ["1177579392830693"], adIds: ["73598939904065"], intoRef: { campaignId: campaignRef, adGroupId: groupRef } });
    expect(steps(ad).map(x => [(x.arguments as any).campaignId, (x.arguments as any).adGroupId])).toEqual([[campaignRef, groupRef]]);
    await expect(at({ level: "ad", adSetIds: ["1177579392830693"], adIds: ["73598939904065"], intoRef: groupRef })).rejects.toThrow("pass intoRef as { campaignId, adGroupId }");
  });
});
