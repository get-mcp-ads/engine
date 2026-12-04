import { describe, expect, it } from "vitest";
import { launchMediaFileUrl, resolveArguments, validatePlan } from "../../src/launcher/policy";
import { launchContract } from "../../src/launcher/contract";
import { planSchema } from "../../src/launcher/schema";
import { ref } from "./fixtures";

const campaign = { id: "campaign", label: "Create campaign", tool: "bing_create_campaign", arguments: { data: { Name: "ISO_MICROSOFT_audience_lifetime", CampaignType: "Audience", SubType: "AudienceVideoAds", BudgetType: "LifetimeBudgetStandard", DailyBudget: 5, StartDate: "2026-10-31T00:00:00", EndDate: "2026-11-03T00:00:00", UseCampaignLevelDates: true, Languages: ["All"], BiddingScheme: { Type: "ManualCpm" }, TimeZone: "BrusselsCopenhagenMadridParis" } } };
const scope = { campaignId: ref("campaign", "/CampaignIds/0"), campaignType: "Search" };
const devices = ["Computers", "Smartphones", "Tablets"].map(DeviceName => ({ Type: "BiddableAdGroupCriterion", Criterion: { Type: "DeviceCriterion", DeviceName }, CriterionBid: { Type: "BidMultiplier", Multiplier: DeviceName === "Smartphones" ? -20 : 0 } }));
function plan(steps: Record<string, unknown>[], assets: Record<string, unknown>[] = []) {
  return planSchema.parse({ title: "ISO Microsoft", brief: "Recette Microsoft Advertising, tout en pause.", assets, targets: [{ id: "msft", platform: "bing_ads", accountId: "180000001", currency: "EUR", formats: ["responsive", "video"], steps }] });
}

describe("Microsoft Advertising Launcher graph", () => {
  it("accepts negative keywords, device sets and ad extensions bound to generated IDs", () => {
    const parsed = plan([
      { id: "campaign", label: "Create campaign", tool: "bing_create_campaign", arguments: { data: { Name: "ISO_MICROSOFT_search", CampaignType: "Search", DailyBudget: 0.05, BudgetType: "DailyBudgetStandard", Languages: ["French"], BiddingScheme: { Type: "MaxClicks", MaxCpc: { Amount: 0.05 } } } } },
      { id: "group", label: "Create ad group", tool: "bing_create_ad_group", arguments: { ...scope, data: { Name: "ISO_MICROSOFT_search_AG", AdGroupType: "SearchStandard", CpcBid: { Amount: 0.05 } } } },
      { id: "negatives", label: "Negative keywords", tool: "bing_add_negative_keywords", arguments: { ...scope, adGroupId: ref("group", "/AdGroupIds/0"), keywords: [{ text: "free", matchType: "Phrase" }] } },
      { id: "devices", label: "Device bid adjustments", tool: "bing_add_ad_group_targeting", arguments: { ...scope, adGroupId: ref("group", "/AdGroupIds/0"), criterionType: "Targets", data: devices } },
      { id: "logo", label: "Upload logo", tool: "bing_upload_image", arguments: { base64: { $asset: "logo", field: "bytesBase64" } } },
      { id: "logo_ext", label: "Logo extension", tool: "bing_create_ad_extension", arguments: { data: { Type: "LogoAdExtension", BusinessLogo: ref("logo", "/MediaIds/0"), BusinessName: "Get MCP Ads" } } },
      { id: "attach", label: "Attach logo", tool: "bing_associate_ad_extension", arguments: { ...scope, adExtensionId: ref("logo_ext", "/AdExtensionIdentities/0/Id") } },
    ], [{ id: "logo", name: "logo.jpg", mimeType: "image/jpeg", mediaId: crypto.randomUUID() }]);
    expect(() => validatePlan(parsed)).not.toThrow();
  });
  it("refuses a reference that would rewrite a budget", () => {
    const parsed = plan([campaign, { id: "group", label: "Create ad group", tool: "bing_create_ad_group", arguments: { ...scope, data: { Name: "x", CpmBid: { Amount: ref("campaign", "/CampaignIds/0") } } } }]);
    expect(() => validatePlan(parsed)).toThrow("References cannot change Amount");
  });
  it("counts Microsoft's lifetime amount in DailyBudget as a total, not a day", () => {
    const daily = structuredClone(campaign); Object.assign(daily.arguments.data, { BudgetType: "DailyBudgetStandard", DailyBudget: 0.05 });
    expect(launchContract(plan([campaign])).budgets).toEqual([expect.objectContaining({ amount: 5, period: "total", path: "/data/DailyBudget" })]);
    expect(launchContract(plan([daily])).budgets).toEqual([expect.objectContaining({ amount: 0.05, period: "day" })]);
  });
  it("shows the bid strategy and bids in the reviewed contract", () => {
    const parsed = plan([campaign, { id: "group", label: "Create ad group", tool: "bing_create_ad_group", arguments: { ...scope, data: { Name: "x", CpmBid: { Amount: 0.01 } } } },
      { id: "age", label: "Age", tool: "bing_add_ad_group_targeting", arguments: { ...scope, adGroupId: ref("group", "/AdGroupIds/0"), criterionType: "Targets", data: { Type: "BiddableAdGroupCriterion", Criterion: { Type: "AgeCriterion", AgeRange: "TwentyFiveToThirtyFour" }, CriterionBid: { Type: "BidMultiplier", Multiplier: 10 } } } }]);
    const facts = launchContract(parsed).facts.map(f => [f.stepId, f.path, f.category, f.value]);
    expect(facts).toEqual(expect.arrayContaining([["campaign", "/data/BiddingScheme/Type", "objective", "ManualCpm"], ["group", "/data/CpmBid/Amount", "objective", 0.01], ["age", "/data/CriterionBid/Multiplier", "targeting", 10]]));
  });
  it("gives Microsoft video imports a signed URL ending in the file extension", () => {
    const parsed = plan([{ id: "video", label: "Import video", tool: "bing_import_video", arguments: { sourceUrl: { $asset: "v16", field: "url" }, description: "ISO 16:9" } }],
      [{ id: "v16", name: "video_16x9.mp4", mimeType: "video/mp4", mediaId: crypto.randomUUID() }]);
    validatePlan(parsed);
    const signed = "https://mcp.example.com/launcher-media/aaa.bbb.ccc";
    const args = resolveArguments(parsed.targets[0].steps[0], parsed.targets[0], parsed, {}, { v16: signed });
    expect(args.sourceUrl).toBe(`${signed}/v16.mp4`);
    expect(launchMediaFileUrl(signed, { id: "v16", mimeType: "application/octet-stream" })).toBe(signed);
    const other = structuredClone(parsed); other.targets[0].platform = "snapchat_ads";
    expect(resolveArguments({ ...other.targets[0].steps[0], tool: "snapchat_upload_frozen_image" }, other.targets[0], other, {}, { v16: signed }).sourceUrl).toBe(signed);
  });
});
