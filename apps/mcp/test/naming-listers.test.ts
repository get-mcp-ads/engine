import { describe, expect, it, vi } from "vitest";
import { NameLister, type ListedPlatform } from "../src/naming-listers";
import { checkNames, namesArgs } from "../src/naming-compliance";

function platform(answers: Record<string, unknown[] | ((args: Record<string, unknown>) => unknown)>) {
  const seen: [string, Record<string, unknown>][] = [];
  const used: Record<string, number> = {};
  const call = vi.fn(async (tool: string, args: Record<string, unknown>) => {
    seen.push([tool, args]);
    const a = answers[tool];
    if (!a) throw new Error(`unexpected ${tool}`);
    if (typeof a === "function") return a(args);
    const i = used[tool] ?? 0; used[tool] = i + 1;
    return a[Math.min(i, a.length - 1)];
  });
  return { call, seen };
}
const lister = (p: ReturnType<typeof platform>, name: ListedPlatform, account = "A") => new NameLister(p.call as never, name, account);
const names = (r: Awaited<ReturnType<NameLister["list"]>>) => (r.supported ? r.rows.map((x) => [x.id, x.name, x.campaignName, x.adsetName, x.status]) : r.message);

describe("names listed by each platform's own tools", () => {
  it("Pinterest: one tool for the three levels, every page, deleted objects never asked for", async () => {
    const p = platform({ pinterest_get_account_entities: (a) => a.entity === "CAMPAIGN"
      ? (a.bookmark ? { items: [{ id: "c2", name: "FR_P_Cons_Home", status: "PAUSED" }], bookmark: null, hasMore: false } : { items: [{ id: "c1", name: "FR_P_Perf_Home", status: "ACTIVE" }], bookmark: "b2", hasMore: true })
      : a.entity === "AD_GROUP" ? { items: [{ id: "g1", name: "FR_DecoLovers", status: "ACTIVE", campaign_id: "c1" }] }
      : { items: [{ id: "a1", name: "Pin_1", status: "ACTIVE", ad_group_id: "g1", campaign_id: "c1" }] } });
    const l = lister(p, "pinterest_ads");
    expect(names(await l.list("campaign"))).toEqual([["c1", "FR_P_Perf_Home", null, null, "ACTIVE"], ["c2", "FR_P_Cons_Home", null, null, "PAUSED"]]);
    expect(names(await l.list("ad"))).toEqual([["a1", "Pin_1", "FR_P_Perf_Home", "FR_DecoLovers", "ACTIVE"]]);
    expect(p.seen[0][1]).toMatchObject({ adAccountId: "A", entity: "CAMPAIGN", entityStatuses: ["ACTIVE", "PAUSED"], pageSize: 250 });
    expect(p.seen[1][1]).toMatchObject({ bookmark: "b2" });
  });

  it("Snapchat: wrapped rows, the cursor of next_link, ads joined to their campaign through the ad squad", async () => {
    const p = platform({
      snapchat_get_campaigns: [{ campaigns: [{ campaign: { id: "c1", name: "FR_SN_Perf", status: "ACTIVE" } }] }],
      snapchat_get_adsquads: [{ adsquads: [{ adsquad: { id: "s1", name: "FR_Broad", status: "PAUSED", campaign_id: "c1" } }] }],
      snapchat_get_ads: [
        { ads: [{ ad: { id: "a1", name: "Story_1", status: "ACTIVE", ad_squad_id: "s1" } }], paging: { next_link: "https://adsapi.snapchat.com/v1/adaccounts/A/ads?limit=1000&cursor=c2" } },
        { ads: [{ ad: { id: "a2", name: "Story_2", status: "DELETED", ad_squad_id: "s1" } }, { ad: { id: "a3", name: "Story_3", status: "PAUSED", ad_squad_id: "s1" } }], paging: {} },
      ],
    });
    expect(names(await lister(p, "snapchat_ads").list("ad"))).toEqual([["a1", "Story_1", "FR_SN_Perf", "FR_Broad", "ACTIVE"], ["a3", "Story_3", "FR_SN_Perf", "FR_Broad", "PAUSED"]]);
    expect(p.seen.find(([t, a]) => t === "snapchat_get_ads" && a.cursor)?.[1]).toMatchObject({ adAccountId: "A", limit: 1000, cursor: "c2" });
  });

  it("LinkedIn: groups are campaigns, campaigns ad groups, creatives read one by one for their names", async () => {
    const p = platform({
      linkedin_get_campaign_groups: [{ campaignGroups: [{ id: 11, name: "FR_LI_Leads", status: "ACTIVE" }], nextPageToken: null }],
      linkedin_get_campaigns: [{ campaigns: [{ id: 22, name: "FR_CFO", status: "ACTIVE", campaignGroup: "urn:li:sponsoredCampaignGroup:11" }] }],
      linkedin_get_creatives: [{ creatives: [{ id: "urn:li:sponsoredCreative:33", intendedStatus: "ACTIVE", campaign: "urn:li:sponsoredCampaign:22" }, { id: "urn:li:sponsoredCreative:34", intendedStatus: "PAUSED", campaign: "urn:li:sponsoredCampaign:22" }] }],
      linkedin_get_entity: (a) => ({ entity: a.entityId === "urn:li:sponsoredCreative:33" ? { name: "Video_CFO" } : {} }),
    });
    const l = lister(p, "linkedin_ads");
    expect(names(await l.list("adset"))).toEqual([["22", "FR_CFO", "FR_LI_Leads", null, "ACTIVE"]]);
    const ads = await l.list("ad");
    expect(names(ads)).toEqual([["33", "Video_CFO", "FR_LI_Leads", "FR_CFO", "ACTIVE"]]);
    expect(ads.supported && ads.warnings.join(" ")).toContain("1 LinkedIn creatives have no name");
    expect(p.seen.find(([t]) => t === "linkedin_get_campaign_groups")![1].status).not.toContain("REMOVED");
  });

  it("Reddit and X: cursors, parents by ID, X promoted posts said to have no name", async () => {
    const reddit = platform({
      reddit_get_campaigns: [{ data: [{ id: "rc1", name: "FR_RD_Cons", effective_status: "ACTIVE" }], next_cursor: null }],
      reddit_get_ad_groups: [{ data: [{ id: "rg1", name: "FR_Gaming", configured_status: "PAUSED", campaign_id: "rc1" }], next_cursor: "n2" }, { data: [{ id: "rg2", name: "FR_Tech", effective_status: "ACTIVE", campaign_id: "rc1" }], next_cursor: null }],
    });
    expect(names(await lister(reddit, "reddit_ads", "a2_1").list("adset"))).toEqual([["rg1", "FR_Gaming", "FR_RD_Cons", null, "PAUSED"], ["rg2", "FR_Tech", "FR_RD_Cons", null, "ACTIVE"]]);
    expect(reddit.seen.filter(([t]) => t === "reddit_get_ad_groups").map(([, a]) => a.cursor)).toEqual([undefined, "n2"]);
    const x = platform({ x_ads_list_campaigns: [{ data: [{ id: "xc", name: "FR_X_Awar", entity_status: "ACTIVE" }, { id: "xd", name: "Old", entity_status: "PAUSED", deleted: true }] }] });
    expect(names(await lister(x, "x_ads").list("campaign"))).toEqual([["xc", "FR_X_Awar", null, null, "ACTIVE"]]);
    expect(await lister(x, "x_ads").list("ad")).toEqual({ supported: false, message: "X promoted posts have no name: the ad is the post itself." });
  });

  it("Apple: campaigns by offset, ad groups campaign by campaign, ads not listed", async () => {
    const p = platform({
      apple_ads_get_campaigns: [{ result: [{ id: 1, name: "FR_AS_Brand", status: "ENABLED" }, { id: 2, name: "Gone", status: "PAUSED", deleted: true }], pagination: { offset: 0, totalCount: 2 } }],
      apple_ads_get_adgroups: [{ result: [{ id: 10, name: "Exact", status: "ENABLED" }], pagination: { offset: 0, totalCount: 1 } }],
    });
    const l = lister(p, "apple_ads");
    expect(names(await l.list("adset"))).toEqual([["10", "Exact", "FR_AS_Brand", null, "ENABLED"]]);
    expect(p.seen.find(([t]) => t === "apple_ads_get_adgroups")![1]).toMatchObject({ adAccountId: "A", campaignId: "1", limit: 1000 });
    expect((await l.list("ad")).supported).toBe(false);
  });

  it("Amazon: three products, each row with its product for the rename, archived left out, a product that fails said", async () => {
    const p = platform({
      amazon_ads_get_campaigns: [{ adProduct: "SPONSORED_PRODUCTS", campaigns: [{ campaignId: "sp1", name: "SP_Brand", state: "ENABLED" }, { campaignId: "sp2", name: "SP_Old", state: "ARCHIVED" }], nextToken: null }],
      amazon_ads_get_sb_campaigns: () => { throw new Error("Sponsored Brands is not enabled for this profile"); },
      amazon_ads_get_sd_campaigns: [{ adProduct: "SPONSORED_DISPLAY", campaigns: [{ campaignId: 9, name: "SD_Retarget", state: "enabled" }] }],
    });
    const out = await lister(p, "amazon_ads", "EU:1").list("campaign");
    expect(out.supported && out.rows.map((r) => [r.id, r.name, r.details])).toEqual([["sp1", "SP_Brand", { adProduct: "SPONSORED_PRODUCTS" }], ["9", "SD_Retarget", { adProduct: "SPONSORED_DISPLAY" }]]);
    expect(out.supported && out.warnings.join(" ")).toContain("Amazon sponsored brands could not be read: Sponsored Brands is not enabled");
  });

  it("Microsoft Advertising: campaigns type by type, ad groups with what their rename needs, ads without names", async () => {
    const p = platform({
      bing_get_campaigns: (a) => a.campaignType === "Search" ? { Campaigns: [{ Id: 5, Name: "FR_M_TXT_Brand", Status: "Active", CampaignType: "Search" }] }
        : a.campaignType === "PerformanceMax" ? { Campaigns: [{ Id: 6, Name: "FR_M_PMAX", Status: "Paused", CampaignType: "PerformanceMax" }] } : { Campaigns: [] },
      bing_get_ad_groups: [{ result: { AdGroups: [{ Id: 50, Name: "Brand_Exact", Status: "Active" }, { Id: 51, Name: "Old", Status: "Deleted" }] } }],
    });
    const l = lister(p, "bing_ads", "1");
    const campaigns = await l.list("campaign");
    expect(campaigns.supported && campaigns.rows.map((r) => [r.id, r.details])).toEqual([["5", { campaignType: "Search" }], ["6", { campaignType: "PerformanceMax" }]]);
    const groups = await l.list("adset");
    expect(groups.supported && groups.rows).toEqual([{ id: "50", name: "Brand_Exact", status: "Active", campaignId: "5", campaignName: "FR_M_TXT_Brand", adsetId: null, adsetName: null, details: { campaignType: "Search", campaignId: "5" } }]);
    expect(p.seen.filter(([t]) => t === "bing_get_ad_groups")).toHaveLength(1);
    expect(groups.supported && groups.warnings.join(" ")).toContain("Performance Max asset groups are not checked");
    expect((await l.list("ad")).supported).toBe(false);
  });

  it("ChatGPT Ads: after cursors, ad groups by campaign and ads by ad group", async () => {
    const p = platform({
      openai_ads_get_campaigns: [{ data: [{ id: "cmpn_1", name: "FR_OAI_Perf", status: "active" }], has_more: false }],
      openai_ads_get_ad_groups: [{ data: [{ id: "adgrp_1", name: "FR_Shoppers", status: "paused" }], has_more: true, last_id: "adgrp_1" }, { data: [{ id: "adgrp_2", name: "FR_Home", status: "active" }], has_more: false }],
      openai_ads_get_ads: [{ data: [{ id: "ad_1", name: "Card_1", status: "active" }], has_more: false }],
    });
    const out = await lister(p, "openai_ads").list("ad");
    expect(names(out)).toEqual([["ad_1", "Card_1", "FR_OAI_Perf", "FR_Shoppers", "active"], ["ad_1", "Card_1", "FR_OAI_Perf", "FR_Home", "active"]]);
    expect(p.seen.filter(([t]) => t === "openai_ads_get_ad_groups").map(([, a]) => a.after)).toEqual([undefined, "adgrp_1"]);
  });

  it("stops at its bounds and says so", async () => {
    const page = (i: number) => ({ data: Array.from({ length: 100 }, (_, j) => ({ id: `c${i}_${j}`, name: `N${i}_${j}`, effective_status: "ACTIVE" })), next_cursor: `p${i + 1}` });
    let i = 0;
    const p = platform({ reddit_get_campaigns: () => page(i++) });
    const out = await lister(p, "reddit_ads").list("campaign");
    expect(out.supported && out.rows).toHaveLength(1000);
    expect(out.supported && out.capped).toBe(true);
    expect(out.supported && out.warnings.join(" ")).toContain("Only the first 1000 campaigns were read");
  });
});

describe("check_campaign_names on the listed platforms", () => {
  it("checks every listed name without a period, with no spend, and keeps what the rename needs", async () => {
    const p = platform({
      bing_get_campaigns: (a) => a.campaignType === "Search" ? { Campaigns: [{ Id: 5, Name: "FR_M_Perf_Home_Linen", Status: "Active", CampaignType: "Search" }, { Id: 7, Name: "Brand campaign", Status: "Paused", CampaignType: "Search" }] } : { Campaigns: [] },
    });
    const convention = { campaign: "{market}_{platformCode}_{objectiveCode}_{universe}_{megafamily}", adSet: "{market}", ad: "{creativeCode}", separator: "_",
      codes: { platform: { bing_ads: "M" }, objective: { sales: "Perf" } }, fields: { universe: { values: ["Home"] }, megafamily: { values: ["Linen"] } } };
    const args = namesArgs.parse({ platform: "bing_ads", account_id: "1", levels: ["campaign"], convention });
    const out = await checkNames(p.call as never, args, async () => null);
    expect(out.period).toBeNull();
    expect(out.scope).toMatch(/active or paused; no spend is read/);
    expect(out.rows.map((r) => [r.id, r.verdict, r.spend, r.details])).toEqual([["7", "fix", null, { campaignType: "Search" }], ["5", "follows", null, { campaignType: "Search" }]]);
    expect(out.summary.campaign).toMatchObject({ names: 2, follows: 1, fix: 1, spend: 0, spendToFix: 0 });
  });
});
