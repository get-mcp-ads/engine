import { afterEach, describe, expect, it, vi } from "vitest";
import { ADAPTERS, aggregate, periodTotals, type PerformanceQuery, type ToolCall } from "../src/creative-performance";
import { aggregateMetrics } from "../src/creative-metrics";
import { callTool, listTools } from "../src/gateway";
import type { BoundAccount } from "../src/types";
const account: BoundAccount = { orgId: "org_test", clerkUserId: "user_test", plan:"enterprise", dev: true, orgCreatedAt: "2026-01-01" };
const query: PerformanceQuery = { accountId: "123", since: "2026-07-01", until: "2026-07-31", metrics: ["spend", "ctr", "cpa"], limit: 24 };
const args = { platform: "tiktok_ads", account_id: "123", since: query.since, until: query.until };
afterEach(() => vi.restoreAllMocks());

describe("creative metric arithmetic", () => {
  const rows = [{ spend: 20, impressions: 100, clicks: 10, conversions: 1 }, { spend: 80, impressions: 900, clicks: 9, conversions: 4 }];
  it("weights rates over unique ads and ranks by spend even when only CTR is requested", () => {
    const perAd = [{ adId: "a", row: rows[0] }, { adId: "b", row: rows[1] }];
    const assets = new Map([["a", ["low", "low"]], ["b", ["high"]]]);
    const result = aggregate(perAd, assets, ["ctr"], 1);
    expect(result[0]).toMatchObject({ assetId: "high", ads: 1, adIds: ["b"], totals: { ctr: 1 } });
    expect(periodTotals([...perAd, perAd[0]], ["spend", "ctr", "cpa"])).toEqual({ spend: 100, ctr: 1.9, cpa: 20 });
  });
  it("does not sum carousel cards into account totals", () => {
    const perAd = [{ adId: "a", row: rows[0] }];
    const cards = aggregate(perAd, new Map([["a", ["one", "two"]]]), ["spend"], 24);
    expect(cards.map((c) => c.totals.spend)).toEqual([20, 20]);
    expect(cards.every((c) => c.sharesAdWith === 1)).toBe(true);
    expect(periodTotals(perAd, ["spend"])).toEqual({ spend: 20 });
  });
  it("distinguishes missing values and undefined rates from real zero", () => {
    expect(aggregateMetrics([{ spend: 0, conversions: 0 }], ["spend", "impressions", "cpa"], "tiktok_ads"))
      .toEqual({ spend: 0, impressions: null, cpa: null });
    expect(aggregateMetrics([{ spend: 10 }, {}], ["spend"], "tiktok_ads")).toEqual({ spend: null });
    expect(aggregateMetrics([{ reach: 100 }, { reach: 100 }], ["reach"], "tiktok_ads")).toEqual({ reach: null });
  });
});

describe("TikTok adapter", () => {
  it("uses exact Business Manager names for every contributing ad, never the uploaded filename", async () => {
    const result = await ADAPTERS.tiktok_ads!(async (name) => {
      if (name === "tiktok_get_insights") return { data: [
        { ad_id: "prospecting", ad_name: "FR_Prospection_UGC.mp4", asset_ids: ["v1", "images/card"], spend: 20, impressions: 200 },
        { ad_id: "retargeting", ad_name: "FR_Retargeting_UGC", asset_ids: ["v1"], spend: 80, impressions: 800 },
        { ad_id: "idle", ad_name: "Unused ad", asset_ids: ["v1"], spend: 0, impressions: 0 },
        { ad_id: "unnamed", ad_name: "  ", asset_ids: ["images/unnamed"], spend: 1, impressions: 1 },
      ] };
      if (name === "tiktok_get_asset_urls") return { videos: [{ video_id: "v1", file_name: "upload_final_v7.mov", cover_url: "https://p16-common-sign.tiktokcdn.com/a.jpg" }] };
      return {};
    }, query);
    expect(result.creatives[0]).toMatchObject({ name: "FR_Prospection_UGC.mp4 / FR_Retargeting_UGC", nameSource: "ad", assetName: "upload_final_v7.mov",
      relatedAds: [{ id: "prospecting", name: "FR_Prospection_UGC.mp4" }, { id: "retargeting", name: "FR_Retargeting_UGC" }],
      ads: 2, metrics: { spend: 100 }, sharesAdWith: 1 });
    expect(result.creatives.find(c => c.id === "images/card")?.name).toBe("FR_Prospection_UGC.mp4");
    expect(result.creatives.find(c => c.id === "images/unnamed")).toMatchObject({ name: "Ad unnamed", relatedAds: [{ id: "unnamed", name: null }] });
  });
  it("joins dated ad reports, separates media batches, and retains a KPI card if its image is missing", async () => {
    const call = vi.fn<ToolCall>(async (name, input) => {
      if (name === "tiktok_get_insights") {
        expect(input).toMatchObject({ startDate: query.since, endDate: query.until, dataLevel: "AUCTION_AD" });
        return { data: [
          { ad_id: "a", asset_ids: ["v1"], spend: "20", impressions: "200", clicks: "10", conversion: "2" },
          { ad_id: "b", asset_ids: ["images/missing"], spend: "80", impressions: "800", clicks: "8", conversions: "4" },
          { ad_id: "idle", asset_ids: ["images/idle"], spend: "0", impressions: "0", clicks: "0", conversions: "0" },
        ] };
      }
      if (name === "tiktok_get_advertiser_info") return { data: { list: [{ currency: "EUR" }] } };
      if (input.videoIds) { expect(input.imageIds).toBeUndefined(); return { videos: [{ video_id: "v1", cover_url: "https://p16-common-sign.tiktokcdn.com/a.jpg" }] }; }
      expect(input.videoIds).toBeUndefined(); return { images: [], warnings: ["Media denied"] };
    });
    const result = await ADAPTERS.tiktok_ads!(call, query);
    expect(result.creatives).toHaveLength(2);
    expect(result.creatives[0]).toMatchObject({ id: "images/missing", thumbnail: null, metrics: { spend: 80, ctr: 1, cpa: 20 } });
    expect(result.creatives[1].metrics.cpa).toBe(10);
    expect(result.currency).toBe("EUR");
    expect(result.totals?.spend).toBe(100);
    expect(result.coverage.reportedAds).toBe(2);
    expect(result.warnings.join(" ")).toContain("Media denied");
  });
});

describe("Google adapter", () => {
  it("uses all PMax asset group names even for a named upload, without inventing ad identities", async () => {
    const row = { asset: { id: "1", name: "upload.png", imageAsset: { fullSize: { url: "https://tpc.googlesyndication.com/simgad/1" } } },
      assetGroup: { id: "g1", name: "FR_Prospection" }, metrics: { costMicros: "50000000", impressions: "1000" } };
    const result = await ADAPTERS.google_ads!(async name => name === "google_ads_get_account_details" ? {} : { pmaxAssets: [row, row, { ...row, assetGroup: { id: "g2", name: "FR_Retargeting" } }] }, query);
    expect(result.creatives[0]).toMatchObject({ name: "FR_Prospection / FR_Retargeting", assetName: "upload.png", nameSource: "asset_group",
      relatedAssetGroups: [{ id: "g1", name: "FR_Prospection" }, { id: "g2", name: "FR_Retargeting" }],
      adIds: [], assetGroups: 2, metrics: { spend: 100 } });
    expect(result.creatives[0].relatedAds).toBeUndefined();
    expect(result.coverage.matchedAssetGroups).toBe(2);
  });
  it("deduplicates an asset used in two field types of the same group and converts micros", async () => {
    const row = { asset: { id: "1", name: "Hero", imageAsset: { fullSize: { url: "https://tpc.googlesyndication.com/simgad/1" } } },
      assetGroup: { id: "g1" }, metrics: { costMicros: "50000000", impressions: "1000", clicks: "20", conversions: "5" } };
    const idle = { ...row, asset: { ...row.asset, id: "idle" }, metrics: { costMicros: "0", impressions: "0", clicks: "0", conversions: "0" } };
    const result = await ADAPTERS.google_ads!(async (name) => name === "google_ads_get_account_details" ? { currencyCode: "GBP" } : { pmaxAssets: [row, row, idle] }, query);
    expect(result.creatives).toHaveLength(1);
    expect(result.creatives[0]).toMatchObject({ ads: 1, metrics: { spend: 50, ctr: 2, cpa: 10 } });
    expect(result.currency).toBe("GBP");
    expect(result.coverage.scope).toContain("Performance Max");
    expect(result.totals).toBeUndefined();
  });
});

describe("gateway discovery and performance result", () => {
  it("discovers and describes gateway tools through an existing router, even with no database", async () => {
    const result = await callTool("search_tools", { query: "creative performance" }, account, null, {});
    const found = JSON.parse(result.content[0].type === "text" ? result.content[0].text : "{}");
    expect(found.tools[0].name).toBe("get_creative_performance");
    const description = await callTool("describe_tool", { name: "get_creative_performance" }, account, null, {});
    expect(JSON.parse((description.content[0] as { text: string }).text).inputSchema.required).toContain("since");
    expect((await listTools(null, account)).find((t) => t.name === "get_creative_performance")?._meta).toBeDefined();
  });
  it.each([{ since: "2026-02-30" }, { since: "2026-08-10", until: "2026-08-01" }, { limit: -2 }, { limit: 999 }, { metrics: ["imaginaryKPI"] }])("rejects invalid input before any upstream request: %j", async (invalid) => {
    const adapter = vi.spyOn(ADAPTERS, "tiktok_ads");
    const result = await callTool("get_creative_performance", { ...args, ...invalid }, account, null, {});
    expect(result.isError).toBe(true); expect(adapter).not.toHaveBeenCalled();
  });
  it("leaves out a KPI the source does not report instead of refusing the report (ROAS on Reddit)", async () => {
    const adapter = vi.spyOn(ADAPTERS, "reddit_ads").mockResolvedValue({ creatives: [], currency: "EUR", warnings: [], coverage: { scope: "Ads", reportedAds: 0, matchedAds: 0, matchedAssets: 0, returnedAssets: 0, partial: false } });
    const result = await callTool("run_tool", { name: "get_creative_performance", arguments: { ...args, platform: "reddit_ads", metrics: ["spend", "roas"] } }, account, null, {});
    expect(result.isError).not.toBe(true);
    expect(adapter.mock.calls[0][1].metrics).toEqual(["spend"]);
    expect(result.structuredContent).toMatchObject({ metrics: ["spend"], unavailableMetrics: ["roas"], warnings: ["Not reported for this source: roas."] });
  });
  it("preserves errors rather than turning a refused account/database into no creatives", async () => {
    const result = await callTool("get_creative_performance", args, account, null, {});
    expect(result.isError).toBe(true);
    expect(result.structuredContent).not.toHaveProperty("creatives");
    expect(JSON.stringify(result.structuredContent?.result)).toContain("DATABASE_UNAVAILABLE");
  });
  it("returns the same dated data to the model and widget, including the canonical refresh query", async () => {
    vi.spyOn(ADAPTERS, "tiktok_ads").mockResolvedValue({ creatives: [], currency: "EUR", warnings: [], coverage: { scope: "Ads", reportedAds: 0, matchedAds: 0, matchedAssets: 0, returnedAssets: 0, partial: false } });
    const result = await callTool("run_tool", { name: "get_creative_performance", arguments: { ...args, metrics: ["ctr", "spend"] } }, account, null, {}, undefined, { ui: true });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ query: { ...args, metrics: ["ctr", "spend"], limit: 24 }, period: { since: args.since, until: args.until }, metrics: ["ctr", "spend"] });
    const { metricDefinitions, result: structuredPayload, ...modelData } = result.structuredContent!;
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual(modelData);
    expect(structuredPayload).toEqual(modelData);
    expect(metricDefinitions).toBeDefined();
    expect(result._meta?.ui).toBeDefined();
  });
});
