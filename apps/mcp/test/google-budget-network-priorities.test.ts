import { afterEach, describe, expect, it, vi } from "vitest";
import { collect, writeToolNames } from "../src/registry";
import { googleBudgetNetworkSetting } from "../src/google-ads-writes";

type Call = { url: URL; body: any };
let calls: Call[] = [];
const parsed = (r: any) => ({ ...JSON.parse(r.content[0].text), isError: r.isError });
const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", developerToken: "dev" };
const NAME = "google_ads_set_budget_network_priorities";
const tool = () => collect("google_ads", config).find((t) => t.name === NAME)!;
const run = (args: object) => tool().handler({ customerId: "990-000-0001", currency: "EUR", campaignId: "24408467466", ...args }).then(parsed);
const BUDGET = "customers/9900000001/campaignBudgets/15997775884";
const DEMAND_GEN_SETTING = { advertisingChannelType: "DEMAND_GEN", channelPriorities: [{ priorityTier: "TIER1", networkChannels: ["OWNED_AND_OPERATED", "GOOGLE_DISPLAY"] }] };

function stub(campaign: { type?: string; period?: string; shared?: boolean; settings?: any[] } = {}, mutate?: () => Response) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    let body: any;
    try { body = typeof init.body === "string" ? JSON.parse(init.body) : undefined; } catch { body = undefined; }
    calls.push({ url, body });
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "access" });
    if (url.pathname.endsWith("campaignBudgets:mutate")) return mutate ? mutate() : Response.json(body.validateOnly ? {} : { results: [{ resourceName: BUDGET }] });
    const q = String(body?.query ?? "");
    if (q.includes("FROM campaign WHERE campaign.id"))
      return Response.json({ results: [{
        campaign: { id: "24408467466", name: "ISO_GOOGLE_PMAX", advertisingChannelType: campaign.type ?? "PERFORMANCE_MAX" },
        campaignBudget: { resourceName: BUDGET, name: "Budget", period: campaign.period ?? "DAILY", explicitlyShared: campaign.shared ?? false,
          ...(campaign.settings ? { budgetNetworkSettings: { settings: campaign.settings } } : {}) },
      }] });
    if (q.includes("FROM campaign WHERE campaign_budget.resource_name ="))
      return Response.json({ results: [{ campaign: { id: "1", name: "A", advertisingChannelType: "PERFORMANCE_MAX" } }, { campaign: { id: "2", name: "B", advertisingChannelType: "DEMAND_GEN" } }] });
    if (q.includes("FROM campaign_budget WHERE"))
      return Response.json({ results: [{ campaignBudget: { resourceName: BUDGET, budgetNetworkSettings: { settings: [{ advertisingChannelType: "PERFORMANCE_MAX" }] } } }] });
    return Response.json({ results: [{ customer: { id: "9900000001", currencyCode: "EUR", testAccount: false } }] });
  }));
}
afterEach(() => vi.unstubAllGlobals());
const mutates = () => calls.filter((c) => c.url.pathname.endsWith(":mutate"));

describe("Google budget network priorities", () => {
  it("is a write", () => expect(writeToolNames("google_ads")).toContain(NAME));

  it("keeps Google's channels first and caps only the lower tier", () => {
    expect(googleBudgetNetworkSetting("PERFORMANCE_MAX", ["SEARCH_PARTNER", "GOOGLE_DISPLAY"], { GOOGLE_DISPLAY: 10 })).toEqual({
      advertisingChannelType: "PERFORMANCE_MAX",
      channelPriorities: [
        { priorityTier: "TIER1", networkChannels: ["OWNED_AND_OPERATED"] },
        { priorityTier: "TIER2", networkChannels: ["SEARCH_PARTNER", "GOOGLE_DISPLAY"] },
      ],
      budgetCaps: [{ networkChannel: "GOOGLE_DISPLAY", capPercentMillis: 10000 }],
    });
    expect(googleBudgetNetworkSetting("SEARCH", [])).toEqual({
      advertisingChannelType: "SEARCH",
      channelPriorities: [{ priorityTier: "TIER1", networkChannels: ["OWNED_AND_OPERATED", "SEARCH_PARTNER", "GOOGLE_DISPLAY"] }],
    });
    expect(googleBudgetNetworkSetting("SEARCH", ["SEARCH_PARTNER"], { SEARCH_PARTNER: 0 }).budgetCaps).toEqual([{ networkChannel: "SEARCH_PARTNER", capPercentMillis: 0 }]);
  });

  it("refuses what Google refuses", () => {
    expect(() => googleBudgetNetworkSetting("DISPLAY", [])).toThrow("Performance Max, Search and Demand Gen");
    expect(() => googleBudgetNetworkSetting("DEMAND_GEN", ["SEARCH_PARTNER"])).toThrow("do not serve on SEARCH_PARTNER");
    expect(() => googleBudgetNetworkSetting("PERFORMANCE_MAX", ["SEARCH_PARTNER"], { GOOGLE_DISPLAY: 5 })).toThrow("lower priority tier");
    expect(() => googleBudgetNetworkSetting("DEMAND_GEN", ["GOOGLE_DISPLAY"], { GOOGLE_DISPLAY: 20 })).toThrow("Demand Gen");
    expect(googleBudgetNetworkSetting("DEMAND_GEN", ["GOOGLE_DISPLAY"]).budgetCaps).toBeUndefined();
  });

  it("previews with reads only, then applies once with the plan hash and reads the budget back", async () => {
    stub();
    const args = { secondary: ["SEARCH_PARTNER", "GOOGLE_DISPLAY"], caps: { GOOGLE_DISPLAY: 10 } };
    const preview = await run(args);
    expect(mutates()).toHaveLength(0);
    expect(preview).toMatchObject({ applied: false, campaign: { type: "PERFORMANCE_MAX" }, before: "account defaults",
      after: { budgetCaps: [{ networkChannel: "GOOGLE_DISPLAY", capPercentMillis: 10000 }] },
      operation: { updateMask: "budget_network_settings.settings", update: { resourceName: BUDGET } } });
    await expect(run({ ...args, confirm: true })).rejects.toThrow("expectedPlanHash");
    expect(mutates()).toHaveLength(0);
    const done = await run({ ...args, confirm: true, expectedPlanHash: preview.planHash });
    expect(done).toMatchObject({ applied: true, readback: { resourceName: BUDGET } });
    expect(mutates()).toHaveLength(1);
    expect(mutates()[0].url.pathname).toBe("/v26/customers/9900000001/campaignBudgets:mutate");
    expect(mutates()[0].body).toEqual({ operations: [preview.operation], validateOnly: false });
  });

  it("asks Google to validate without applying", async () => {
    stub();
    const r = await run({ secondary: ["GOOGLE_DISPLAY"], validateOnly: true });
    expect(r).toMatchObject({ applied: false, validatedByGoogle: true });
    expect(mutates()[0].body.validateOnly).toBe(true);
  });

  it("keeps the priorities of the budget's other campaign types and names the campaigns sharing it", async () => {
    stub({ shared: true, settings: [DEMAND_GEN_SETTING, { advertisingChannelType: "PERFORMANCE_MAX", channelPriorities: [] }] });
    const r = await run({ secondary: ["GOOGLE_DISPLAY"] });
    expect(r.budget).toMatchObject({ shared: true, campaigns: [{ id: "1" }, { id: "2", type: "DEMAND_GEN" }] });
    expect(r.operation.update.budgetNetworkSettings.settings).toEqual([DEMAND_GEN_SETTING, expect.objectContaining({ advertisingChannelType: "PERFORMANCE_MAX" })]);
  });

  it("resets to the account defaults by clearing the field", async () => {
    stub({ settings: [{ advertisingChannelType: "PERFORMANCE_MAX", channelPriorities: [] }] });
    const r = await run({ reset: true });
    expect(r.after).toBe("account defaults");
    expect(r.operation).toEqual({ update: { resourceName: BUDGET }, updateMask: "budget_network_settings.settings" });
  });

  it("refuses custom-period budgets and bad combinations before any write", async () => {
    stub({ period: "CUSTOM_PERIOD" });
    await expect(run({ secondary: [] })).rejects.toThrow("custom-period");
    await expect(run({ reset: true, secondary: [] })).rejects.toThrow("not both");
    await expect(run({})).rejects.toThrow("secondary");
    expect(mutates()).toHaveLength(0);
  });

  it("reports Google's refusal as nothing written", async () => {
    stub({}, () => Response.json({ error: { code: 400, details: [{ errors: [{ errorCode: { budgetNetworkSettingError: "CUSTOMER_NOT_ALLOWLISTED" }, message: "not allowlisted" }] }] } }, { status: 400 }));
    const r = await run({ secondary: ["GOOGLE_DISPLAY"], validateOnly: true });
    expect(r).toMatchObject({ isError: true, applied: false, outcome: "rejected" });
  });
});
