import { afterEach, describe, expect, it, vi } from "vitest";
import { collect, writeToolNames } from "../src/registry";
import { googleEventWindow } from "../src/google-ads-writes";

type Call = { url: URL; body: any };
let calls: Call[] = [];
const parsed = (r: any) => ({ ...JSON.parse(r.content[0].text), isError: r.isError });
const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", developerToken: "dev" };
const tool = (name: string) => collect("google_ads", config).find((t) => t.name === name)!;
const run = (name: string, args: object) => tool(name).handler({ customerId: "990-000-0001", currency: "EUR", ...args }).then(parsed);
const SEASON = "customers/9900000001/biddingSeasonalityAdjustments/77";
const EXCLUSION = "customers/9900000001/biddingDataExclusions/88";

function stub() {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    let body: any;
    try { body = typeof init.body === "string" ? JSON.parse(init.body) : undefined; } catch { body = undefined; }
    calls.push({ url, body });
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "access" });
    if (url.pathname.endsWith("biddingSeasonalityAdjustments:mutate"))
      return Response.json(body.validateOnly ? {} : { results: body.operations.map((o: any) => ({ resourceName: o.remove ?? SEASON })) });
    if (url.pathname.endsWith("biddingDataExclusions:mutate"))
      return Response.json(body.validateOnly ? {} : { results: body.operations.map((o: any) => ({ resourceName: o.remove ?? EXCLUSION })) });
    if (String(body?.query).includes("FROM bidding_seasonality_adjustment"))
      return Response.json({ results: [{ biddingSeasonalityAdjustment: { resourceName: SEASON, status: "ENABLED", conversionRateModifier: 1.3 } }] });
    return Response.json({ results: [{ customer: { id: "9900000001", currencyCode: "EUR", testAccount: false } }] });
  }));
}
afterEach(() => vi.unstubAllGlobals());
const mutates = () => calls.filter((c) => c.url.pathname.endsWith(":mutate"));

const blackFriday = { name: "Black Friday 2026", start: "2026-11-27", end: "2026-12-01", campaignIds: ["123", "456"], conversionRateModifier: 1.3 };

describe("Google seasonality adjustments and data exclusions", () => {
  it("are writes", () => {
    for (const name of ["google_ads_create_seasonality_adjustment", "google_ads_create_data_exclusion", "google_ads_remove_bidding_adjustments"])
      expect(writeToolNames("google_ads")).toContain(name);
  });

  it("previews without any call, then creates once with the plan hash and reads it back", async () => {
    stub();
    const preview = await run("google_ads_create_seasonality_adjustment", blackFriday);
    expect(calls).toHaveLength(0);
    expect(preview).toMatchObject({ applied: false, durationHours: 96, create: {
      name: "Black Friday 2026", scope: "CAMPAIGN", startDateTime: "2026-11-27 00:00:00", endDateTime: "2026-12-01 00:00:00", conversionRateModifier: 1.3,
      campaigns: ["customers/9900000001/campaigns/123", "customers/9900000001/campaigns/456"],
    } });
    await expect(run("google_ads_create_seasonality_adjustment", { ...blackFriday, confirm: true })).rejects.toThrow("expectedPlanHash");
    const done = await run("google_ads_create_seasonality_adjustment", { ...blackFriday, confirm: true, expectedPlanHash: preview.planHash });
    expect(done).toMatchObject({ applied: true, resourceName: SEASON, readback: { status: "ENABLED" } });
    expect(mutates()).toHaveLength(1);
    expect(mutates()[0].url.pathname).toBe("/v26/customers/9900000001/biddingSeasonalityAdjustments:mutate");
    expect(mutates()[0].body).toEqual({ operations: [{ create: preview.create }], validateOnly: false });
  });

  it("asks Google to validate without applying", async () => {
    stub();
    const r = await run("google_ads_create_seasonality_adjustment", { ...blackFriday, validateOnly: true });
    expect(r).toMatchObject({ applied: false, validatedByGoogle: true });
    expect(mutates()[0].body.validateOnly).toBe(true);
  });

  it("applies to every campaign of a channel, never with campaigns at the same time", async () => {
    stub();
    const { campaignIds, ...rest } = blackFriday;
    const channel = await run("google_ads_create_seasonality_adjustment", { ...rest, channels: ["SEARCH", "SHOPPING"], devices: ["MOBILE"] });
    expect(channel.create).toMatchObject({ scope: "CHANNEL", advertisingChannelTypes: ["SEARCH", "SHOPPING"], devices: ["MOBILE"] });
    expect(channel.create.campaigns).toBeUndefined();
    await expect(run("google_ads_create_seasonality_adjustment", { ...blackFriday, channels: ["SEARCH"] })).rejects.toThrow("not both");
    await expect(run("google_ads_create_seasonality_adjustment", rest)).rejects.toThrow("campaignIds, or channels");
    expect(calls).toHaveLength(0);
  });

  it("refuses what Google refuses, before any call", async () => {
    stub();
    await expect(run("google_ads_create_seasonality_adjustment", { ...blackFriday, end: "2026-12-12" })).rejects.toThrow("14 days");
    await expect(run("google_ads_create_seasonality_adjustment", { ...blackFriday, end: "2026-11-27" })).rejects.toThrow("after start");
    await expect(run("google_ads_create_seasonality_adjustment", { ...blackFriday, conversionRateModifier: 12 })).rejects.toThrow();
    await expect(run("google_ads_create_seasonality_adjustment", { ...blackFriday, start: "27/11/2026" })).rejects.toThrow("YYYY-MM-DD");
    await expect(run("google_ads_create_data_exclusion", { name: "x", start: "2026-11-10", end: "2026-11-12", channels: ["DEMAND_GEN"] })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("creates a data exclusion over a past period, without a modifier", async () => {
    stub();
    const args = { name: "Tracking outage", start: "2026-11-10 14:00:00", end: "2026-11-12", channels: ["SEARCH"] };
    const preview = await run("google_ads_create_data_exclusion", args);
    expect(preview.create).toEqual({ name: "Tracking outage", scope: "CHANNEL", startDateTime: "2026-11-10 14:00:00", endDateTime: "2026-11-12 00:00:00", advertisingChannelTypes: ["SEARCH"] });
    const done = await run("google_ads_create_data_exclusion", { ...args, confirm: true, expectedPlanHash: preview.planHash });
    expect(done).toMatchObject({ applied: true, resourceName: EXCLUSION });
    expect(mutates()[0].url.pathname).toBe("/v26/customers/9900000001/biddingDataExclusions:mutate");
  });

  it("removes both kinds, each through its own service", async () => {
    stub();
    const preview = await run("google_ads_remove_bidding_adjustments", { resourceNames: [SEASON, EXCLUSION, SEASON] });
    expect(preview).toMatchObject({ applied: false, remove: [SEASON, EXCLUSION] });
    const done = await run("google_ads_remove_bidding_adjustments", { resourceNames: [SEASON, EXCLUSION], confirm: true, expectedPlanHash: preview.planHash });
    expect(done).toMatchObject({ applied: true, removed: [SEASON, EXCLUSION] });
    expect(mutates().map((c) => [c.url.pathname.split("/").pop(), c.body.operations])).toEqual([
      ["biddingSeasonalityAdjustments:mutate", [{ remove: SEASON }]],
      ["biddingDataExclusions:mutate", [{ remove: EXCLUSION }]],
    ]);
  });

  it("refuses an adjustment of another customer before any call", async () => {
    stub();
    await expect(run("google_ads_remove_bidding_adjustments", { resourceNames: ["customers/1111111111/biddingDataExclusions/1"] })).rejects.toThrow("selected customer");
    expect(calls).toHaveLength(0);
  });
});

describe("googleEventWindow", () => {
  it("rejects a date that does not exist", () => {
    expect(() => googleEventWindow("2026-02-30", "2026-03-02")).toThrow("real date");
  });
  it("accepts exactly 14 days", () => {
    expect(googleEventWindow("2026-12-01", "2026-12-15").hours).toBe(336);
  });
});
