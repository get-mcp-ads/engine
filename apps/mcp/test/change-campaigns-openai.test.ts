import { describe, expect, it } from "vitest";
import { changeCampaignsArgs, planFor } from "../src/campaign-actions";
import { collect, writeToolNames } from "../src/registry";

const args = (over: Record<string, unknown>) => changeCampaignsArgs.parse({ platform: "openai_ads", account_id: "adacct_1", level: "campaign", ids: ["cmpn_1"], action: "pause", ...over });

describe("change_campaigns on ChatGPT Ads", () => {
  it("pauses and reactivates campaigns, ad groups and ads through the native status tools", () => {
    expect(planFor(args({}), "cmpn_1")).toEqual({ tool: "openai_ads_update_campaign_status", args: { adAccountId: "adacct_1", campaignId: "cmpn_1", status: "paused" } });
    expect(planFor(args({ level: "adset", action: "activate" }), "adgrp_1")).toEqual({ tool: "openai_ads_update_ad_group_status", args: { adAccountId: "adacct_1", adGroupId: "adgrp_1", status: "active" } });
    expect(planFor(args({ level: "ad" }), "ad_1")).toEqual({ tool: "openai_ads_update_ad_status", args: { adAccountId: "adacct_1", adId: "ad_1", status: "paused" } });
  });
  it("sets daily and lifetime campaign budgets, never an ad group budget", () => {
    expect(planFor(args({ action: "set_daily_budget", daily_budget: 30 }), "cmpn_1")).toEqual({ tool: "openai_ads_update_campaign_budget", args: { adAccountId: "adacct_1", campaignId: "cmpn_1", dailyBudget: 30 } });
    expect(planFor(args({ action: "set_lifetime_budget", lifetime_budget: 500 }), "cmpn_1")).toEqual({ tool: "openai_ads_update_campaign_budget", args: { adAccountId: "adacct_1", campaignId: "cmpn_1", lifetimeBudget: 500 } });
    expect(planFor(args({ level: "adset", action: "set_daily_budget", daily_budget: 30 }), "adgrp_1")).toMatch(/no budget of its own/);
  });
  it("names only tools that exist and write", () => {
    const writes = new Set(writeToolNames("openai_ads"));
    const tools = new Set(collect("openai_ads", { accessToken: "x", verifiedAccountId: "adacct_1", allowedAccountIds: ["adacct_1"] }).map((t) => t.name));
    for (const name of ["openai_ads_update_campaign_status", "openai_ads_update_ad_group_status", "openai_ads_update_ad_status", "openai_ads_update_campaign_budget"]) {
      expect(writes.has(name)).toBe(true);
      expect(tools.has(name)).toBe(true);
    }
  });
});
