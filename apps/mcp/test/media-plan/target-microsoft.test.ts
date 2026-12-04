import { describe, expect, it } from "vitest";
import { launchContract } from "../../src/launcher/contract";
import { validatePlan } from "./accept";
import { planSchema } from "../../src/launcher/schema";
import type { PlanDocument } from "../../src/media-plan/document";
import { composeMultisources } from "./multisources";

const LINE = "fr-msa-search-ao";
const line = (doc: PlanDocument) => doc.lines.find(l => l.id === LINE)!;
const refused = (edit: (doc: PlanDocument) => void) => {
  const { c } = composeMultisources(["bing_ads"], edit);
  expect(c.proposals).toEqual([]);
  return c.blocked.flatMap(b => b.issues.map(i => [i.lineId ?? i.lineIds?.join(","), i.code]));
};
const ref = (step: string, path: string) => ({ $ref: `${step}#${path}`, sample: "1" });

describe("Microsoft Advertising target", () => {
  it("composes the Demo Search line into paused native steps the Launcher accepts", () => {
    const { t, c } = composeMultisources(["bing_ads"]);
    expect(c.blocked).toEqual([]);
    expect(c.proposals).toHaveLength(1);
    const [p] = c.proposals, campaign = t.campaigns.find(x => x.platform === "bing_ads")!;
    expect(p).toMatchObject({ platforms: ["bing_ads"], accounts: [{ platform: "bing_ads", accountId: "180000001" }], lineIds: [LINE], campaigns: 1, adSets: 1, ads: 1 });
    validatePlan(planSchema.parse(p.plan) as never);
    const [target] = p.plan.targets;
    expect(target).toMatchObject({ id: "microsoft_180000001", platform: "bing_ads", accountId: "180000001", currency: "EUR", formats: ["text"] });
    const s = Object.fromEntries(target.steps.map(x => [x.id, x]));
    expect(target.steps.map(x => `${x.id}:${x.tool}`)).toEqual(["c0:bing_create_campaign", "c0geo:bing_add_campaign_targeting", "c0intent:bing_add_campaign_targeting", "c0s0:bing_create_ad_group", "c0s0a0:bing_create_ad",
      ...[0, 1, 2, 3, 4].map(n => `c0s0k${n}:bing_create_keyword`), "c0s0neg:bing_add_negative_keywords"]);
    expect(campaign.campaignName).toBe("FR_GMA_TRA_AO_MSA_202611");
    expect(s.c0.arguments).toEqual({ data: { Name: campaign.campaignName, CampaignType: "Search", Status: "Paused", BudgetType: "DailyBudgetStandard", DailyBudget: 5, TimeZone: "BrusselsCopenhagenMadridParis", Languages: ["French"], BiddingScheme: { Type: "MaxClicks" } } });
    const parent = { campaignId: ref("c0", "/CampaignIds/0"), campaignType: "Search" }, group = { ...parent, adGroupId: ref("c0s0", "/AdGroupIds/0") };
    expect(s.c0geo.arguments).toEqual({ ...parent, criterionType: "Targets", data: { Type: "BiddableCampaignCriterion", Criterion: { Type: "LocationCriterion", LocationId: "66" }, CriterionBid: { Type: "BidMultiplier", Multiplier: 0 } } });
    expect(s.c0intent.arguments).toEqual({ ...parent, criterionType: "Targets", data: { Type: "BiddableCampaignCriterion", Criterion: { Type: "LocationIntentCriterion", IntentOption: "PeopleIn" } } });
    expect(s.c0s0.arguments).toEqual({ ...parent, data: { Name: "FR_BRD2565_CLIC_AUTO_FR", AdGroupType: "SearchStandard", Status: "Paused", StartDate: { Year: 2026, Month: 11, Day: 16 }, EndDate: { Year: 2026, Month: 12, Day: 31 } } });
    expect(target.steps.filter(x => x.tool === "bing_create_keyword").map(x => (x.arguments as any).data)).toEqual([
      ["get mcp ads", "Exact"], ["mcp ads", "Phrase"], ["manage meta ads with claude", "Broad"], ["manage google ads with chatgpt", "Broad"], ["ai advertising agent", "Broad"]].map(([Text, MatchType]) => ({ Text, MatchType, Status: "Paused" })));
    expect(s.c0s0k0.arguments).toMatchObject(group);
    expect(s.c0s0neg.arguments).toEqual({ ...group, keywords: [{ text: "free", matchType: "Phrase" }] });
    const ad = (s.c0s0a0.arguments as any).data;
    expect(s.c0s0a0.arguments).toMatchObject(group);
    expect(ad).toMatchObject({ Type: "ResponsiveSearch", Status: "Paused" });
    expect(ad.Headlines.map((h: any) => h.Asset)).toEqual(["Get MCP Ads", "Your campaigns in Claude", "Meta, Google, TikTok as one", "Your ad platforms, in chat", "Connect in two minutes"].map(Text => ({ Type: "TextAsset", Text })));
    expect(ad.Descriptions.map((h: any) => h.Asset.Text)).toEqual(["Run Meta, Google, TikTok and your other platforms from Claude or ChatGPT.", "Every new campaign is created paused."]);
    const url = new URL(ad.FinalUrls[0]);
    expect(`${url.origin}${url.pathname}`).toBe("https://www.example.com/");
    expect(Object.fromEntries(url.searchParams)).toEqual({ utm_source: "microsoft", utm_medium: "paid_social", utm_campaign: "fr_gma_tra_ao_msa_202611", utm_content: "rsa_txt_fr_v1" });
    expect(JSON.stringify(target.steps)).not.toMatch(/"Active"|"Enabled"/i);
    expect(p.plan.requirements).toMatchObject({ dailyBudget: { currency: "EUR", maximum: 5 } });
    expect(p.plan.requirements!.fields!.map(f => [f.stepId, f.path, f.value])).toEqual([["c0", "/data/Name", campaign.campaignName], ["c0geo", "/data/Criterion/LocationId", "66"], ["c0s0", "/data/Name", "FR_BRD2565_CLIC_AUTO_FR"], ["c0s0a0", "/data/FinalUrls", ad.FinalUrls]]);
    expect(launchContract(planSchema.parse(p.plan) as never).budgets).toEqual([expect.objectContaining({ stepId: "c0", path: "/data/DailyBudget", currency: "EUR", amount: 5, period: "day" })]);
    expect(p.plan.provenance).toMatchObject({ "microsoft_180000001/c0/data/DailyBudget": { source: "user" }, "microsoft_180000001/c0s0a0/data/Headlines": { source: "user" } });
  });

  it("refuses by name what Microsoft Search cannot take from the plan", () => {
    expect(refused(doc => { doc.creatives.find(c => c.id === "cr-rsa-fr")!.copy[0].headlines![3] = "Manage every ad platform in a chat"; })).toEqual([[LINE, "COPY_TOO_LONG"]]);
    expect(refused(doc => { line(doc).optimizationGoal = "conversions"; })).toEqual([[LINE, "GOAL_NOT_PREPARED"]]);
    expect(refused(doc => { line(doc).objectiveId = "obj-awa"; })).toEqual([[LINE, "OBJECTIVE_UNSUPPORTED"]]);
    expect(refused(doc => { line(doc).budget = { ...line(doc).budget, mode: "lifetime", period: "flight", amount: 230 }; })).toEqual([[LINE, "BUDGET_MODE_UNSUPPORTED"]]);
    expect(refused(doc => { const a = doc.audiences.find(x => x.id === "aud-brd2565")!; a.genders = ["female"]; })).toEqual([[LINE, "GENDER_NOT_PREPARED"]]);
    expect(refused(doc => { doc.markets.find(m => m.id === "FR")!.countries = ["BE"]; })).toEqual([[LINE, "LOCATION_UNRESOLVED"]]);
    expect(refused(doc => { line(doc).keywords!.push({ text: "free training", match: "broad", negative: true }); })).toEqual([[LINE, "NEGATIVE_MATCH_UNSUPPORTED"]]);
    expect(refused(doc => { line(doc).keywords = line(doc).keywords!.filter(k => k.negative); })).toEqual([[LINE, "KEYWORDS_MISSING"]]);
  });
});
