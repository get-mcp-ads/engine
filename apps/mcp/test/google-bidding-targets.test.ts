import { afterEach, describe, expect, it, vi } from "vitest";
import { collect, writeToolNames } from "../src/registry";
import { googleTargetField } from "../src/google-ads-writes";

type Call = { url: URL; body: any };
let calls: Call[] = [];
const parsed = (r: any) => ({ ...JSON.parse(r.content[0].text), isError: r.isError });
const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", developerToken: "dev" };
const NAME = "google_ads_update_bidding_target";
const tool = () => collect("google_ads", config).find((t) => t.name === NAME)!;
const run = (args: object) => tool().handler({ customerId: "990-000-0001", currency: "EUR", ...args }).then(parsed);
const CAMPAIGN = "customers/9900000001/campaigns/24408519501";
const PORTFOLIO = "customers/9900000001/biddingStrategies/555";

type Fixture = { campaign?: any; adGroup?: any; strategy?: any };
function stub(f: Fixture = {}, mutate?: () => Response) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    let body: any;
    try { body = typeof init.body === "string" ? JSON.parse(init.body) : undefined; } catch { body = undefined; }
    calls.push({ url, body });
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "access" });
    if (url.pathname.endsWith(":mutate")) return mutate ? mutate() : Response.json({ results: [{ resourceName: body.operations[0].update.resourceName }] });
    const q = String(body?.query ?? "");
    if (q.includes("FROM campaign WHERE campaign.id"))
      return Response.json({ results: [{ campaign: { resourceName: CAMPAIGN, id: "24408519501", name: "Search", advertisingChannelType: "SEARCH", biddingStrategyType: "MAXIMIZE_CONVERSIONS", maximizeConversions: { targetCpaMicros: "20000000" }, ...f.campaign } }] });
    if (q.includes("FROM ad_group WHERE ad_group.id"))
      return Response.json({ results: [{ adGroup: { resourceName: "customers/9900000001/adGroups/7", id: "7", name: "AG", targetCpaMicros: "0", ...f.adGroup }, campaign: { id: "1", name: "C", biddingStrategyType: "MAXIMIZE_CONVERSIONS" } }] });
    if (q.includes("FROM bidding_strategy WHERE bidding_strategy.id"))
      return Response.json({ results: [{ biddingStrategy: { resourceName: PORTFOLIO, id: "555", name: "Portfolio", type: "TARGET_ROAS", currencyCode: "EUR", targetRoas: { targetRoas: 4 }, ...f.strategy } }] });
    if (q.includes("WHERE campaign.bidding_strategy ="))
      return Response.json({ results: [{ campaign: { id: "1", name: "A", status: "ENABLED" } }, { campaign: { id: "2", name: "B", status: "PAUSED" } }] });
    if (q.includes("WHERE campaign.resource_name ="))
      return Response.json({ results: [{ campaign: { resourceName: CAMPAIGN, maximizeConversions: { targetCpaMicros: "22000000" } } }] });
    return Response.json({ results: [{ customer: { id: "9900000001", currencyCode: "EUR", testAccount: false } }] });
  }));
}
afterEach(() => vi.unstubAllGlobals());
const mutates = () => calls.filter((c) => c.url.pathname.endsWith(":mutate"));

describe("Google bidding targets", () => {
  it("is a write", () => expect(writeToolNames("google_ads")).toContain(NAME));

  it("writes only the field of the strategy in place", () => {
    expect(googleTargetField("MAXIMIZE_CONVERSIONS", "cpa", "campaign")).toMatchObject({ path: "maximize_conversions.target_cpa_micros", field: "maximizeConversions" });
    expect(googleTargetField("TARGET_ROAS", "roas", "portfolio")).toMatchObject({ path: "target_roas.target_roas", field: "targetRoas" });
    expect(googleTargetField("MAXIMIZE_CONVERSION_VALUE", "roas", "ad_group")).toMatchObject({ path: "target_roas" });
    expect(() => googleTargetField("MAXIMIZE_CONVERSIONS", "roas", "campaign")).toThrow("never does");
    expect(() => googleTargetField("MANUAL_CPC", "cpa", "campaign")).toThrow("no CPA or ROAS target");
    expect(() => googleTargetField("TARGET_CPA", "clear", "campaign")).toThrow("needs a target");
    expect(googleTargetField("TARGET_CPA", "clear", "ad_group")).toMatchObject({ path: "target_cpa_micros" });
  });

  it("previews a campaign target with reads only, then applies once and reads it back", async () => {
    stub();
    const preview = await run({ campaignId: "24408519501", targetCpa: 22 });
    expect(mutates()).toHaveLength(0);
    expect(preview).toMatchObject({ applied: false, level: "campaign", before: "20.00 EUR", after: "22.00 EUR", changePercent: 10,
      operation: { updateMask: "maximize_conversions.target_cpa_micros", update: { resourceName: CAMPAIGN, maximizeConversions: { targetCpaMicros: "22000000" } } } });
    expect(preview.warning).toBeUndefined();
    await expect(run({ campaignId: "24408519501", targetCpa: 22, confirm: true })).rejects.toThrow("expectedPlanHash");
    const done = await run({ campaignId: "24408519501", targetCpa: 22, confirm: true, expectedPlanHash: preview.planHash });
    expect(done).toMatchObject({ applied: true, readback: { campaign: { maximizeConversions: { targetCpaMicros: "22000000" } } } });
    expect(mutates()).toHaveLength(1);
    expect(mutates()[0].url.pathname).toBe("/v26/customers/9900000001/campaigns:mutate");
    expect(mutates()[0].body).toEqual({ operations: [preview.operation], validateOnly: false });
  });

  it("flags a large change and asks Google to validate without applying", async () => {
    stub();
    const r = await run({ campaignId: "24408519501", targetCpa: 30, validateOnly: true });
    expect(r).toMatchObject({ applied: false, validatedByGoogle: true, changePercent: 50 });
    expect(r.warning).toContain("50%");
    expect(mutates()[0].body.validateOnly).toBe(true);
  });

  it("sends a ROAS in percent as Google's ratio, and clears an optional target", async () => {
    stub({ campaign: { biddingStrategyType: "MAXIMIZE_CONVERSION_VALUE", maximizeConversions: undefined, maximizeConversionValue: { targetRoas: 3 } } });
    const roas = await run({ campaignId: "24408519501", targetRoasPercent: 350 });
    expect(roas).toMatchObject({ before: "300%", after: "350%", operation: { update: { maximizeConversionValue: { targetRoas: 3.5 } } } });
    const cleared = await run({ campaignId: "24408519501", clearTarget: true });
    expect(cleared).toMatchObject({ after: "none", operation: { update: { resourceName: CAMPAIGN }, updateMask: "maximize_conversion_value.target_roas" } });
  });

  it("never switches the strategy and sends a campaign on a portfolio to its portfolio", async () => {
    stub();
    await expect(run({ campaignId: "24408519501", targetRoasPercent: 350 })).rejects.toThrow("switch the bid strategy");
    stub({ campaign: { biddingStrategy: PORTFOLIO } });
    await expect(run({ campaignId: "24408519501", targetCpa: 22 })).rejects.toThrow('biddingStrategyId:"555"');
    expect(mutates()).toHaveLength(0);
  });

  it("changes an ad group override", async () => {
    stub();
    const r = await run({ adGroupId: "7", targetCpa: 18 });
    expect(r).toMatchObject({ level: "ad_group", before: "none", after: "18.00 EUR", operation: { updateMask: "target_cpa_micros", update: { targetCpaMicros: "18000000" } } });
    expect(r.changePercent).toBeUndefined();
  });

  it("changes a portfolio target and lists every campaign it applies to", async () => {
    stub();
    const r = await run({ biddingStrategyId: "555", targetRoasPercent: 450, validateOnly: true });
    expect(r).toMatchObject({ level: "portfolio", before: "400%", after: "450%", campaigns: [{ id: "1" }, { id: "2", status: "PAUSED" }] });
    expect(mutates()[0].url.pathname).toBe("/v26/customers/9900000001/biddingStrategies:mutate");
    expect(mutates()[0].body.operations[0]).toEqual({ update: { resourceName: PORTFOLIO, targetRoas: { targetRoas: 4.5 } }, updateMask: "target_roas.target_roas" });
    stub({ strategy: { type: "TARGET_CPA", currencyCode: "USD", targetRoas: undefined } });
    await expect(run({ biddingStrategyId: "555", targetCpa: 20 })).rejects.toThrow("USD");
  });

  it("refuses ambiguous requests before any call", async () => {
    stub();
    await expect(run({ campaignId: "1", adGroupId: "2", targetCpa: 10 })).rejects.toThrow("exactly one of campaignId");
    await expect(run({ campaignId: "1", targetCpa: 10, clearTarget: true })).rejects.toThrow("exactly one of targetCpa");
    await expect(run({ campaignId: "1" })).rejects.toThrow("exactly one of targetCpa");
    expect(calls).toHaveLength(0);
  });

  it("reports Google's refusal as nothing written", async () => {
    stub({}, () => Response.json({ error: { code: 400, details: [{ errors: [{ errorCode: { biddingError: "INVALID_TARGET" }, message: "bad" }] }] } }, { status: 400 }));
    const r = await run({ campaignId: "24408519501", targetCpa: 22, validateOnly: true });
    expect(r).toMatchObject({ isError: true, applied: false, outcome: "rejected" });
  });
});
