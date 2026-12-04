import { describe, expect, it, vi } from "vitest";
import { ADAPTERS, inEntities, type PerformanceQuery, type ToolCall } from "../src/creative-performance";

const base: PerformanceQuery = { accountId: "act_1", since: "2026-09-25", until: "2026-10-01", metrics: ["spend", "impressions"], limit: 32 };

describe("creatives of one entity", () => {
  it("keeps a row only when its parents match every filter given", () => {
    expect(inEntities(undefined, {})).toBe(true);
    expect(inEntities({ campaignIds: ["c1"] }, { campaign: "c1", ad: "a" })).toBe(true);
    expect(inEntities({ campaignIds: ["c1"] }, { campaign: "c2" })).toBe(false);
    expect(inEntities({ campaignIds: ["c1"] }, { ad: "a" })).toBe(false);
    expect(inEntities({ adsetIds: ["s1"], adIds: ["a1"] }, { adset: "s1", ad: "a1" })).toBe(true);
  });

  it("asks Meta for the campaign natively and totals only its ads", async () => {
    const call = vi.fn<ToolCall>(async (name, args) => {
      if (name === "meta_get_insights") {
        expect(args).toMatchObject({ campaignIds: ["c1"] });
        return { data: [
          { ad_id: "a1", ad_name: "One", campaign_id: "c1", adset_id: "s1", spend: 30, impressions: 300 },
          { ad_id: "a2", ad_name: "Two", campaign_id: "c2", adset_id: "s2", spend: 70, impressions: 700 },
        ] };
      }
      if (name === "meta_get_creative_assets") return { assets: (args.adIds as string[]).map((id) => ({ source_type: "ad", ad_id: id, creative_id: `c-${id}`, image_url: `https://scontent.xx.fbcdn.net/${id}.jpg` })) };
      return { currency: "USD" };
    });
    const result = await ADAPTERS.meta_ads!(call, { ...base, filters: { campaignIds: ["c1"] } });
    expect(result.creatives.map((c) => c.adIds[0])).toEqual(["a1"]);
    expect(result.totals?.spend).toBe(30);
  });

  it("filters TikTok ads by the ad group their names lookup carries", async () => {
    const call = vi.fn<ToolCall>(async (name, args) => {
      if (name === "tiktok_get_insights") return { data: [
        { ad_id: "t1", campaign_id: "c1", adgroup_id: "g1", spend: 10, impressions: 5, asset_ids: ["v1"] },
        { ad_id: "t2", campaign_id: "c1", adgroup_id: "g2", spend: 20, impressions: 5, asset_ids: ["v2"] },
      ] };
      if (name === "tiktok_get_asset_urls") return { videos: (args.videoIds as string[]).map((id) => ({ video_id: id, poster_url: `https://p16.tiktokcdn.com/${id}.jpg` })) };
      return { data: { list: [{ currency: "EUR" }] } };
    });
    const result = await ADAPTERS.tiktok_ads!(call, { ...base, accountId: "77", filters: { adsetIds: ["g2"] } });
    expect(result.creatives.map((c) => c.id)).toEqual(["v2"]);
    expect(result.totals?.spend).toBe(20);
  });

  it("filters Performance Max assets by campaign and asset group", async () => {
    const asset = (id: string, campaign: string, group: string, cost: number) => ({
      asset: { id, resourceName: `customers/1/assets/${id}`, type: "IMAGE", imageAsset: { fullSize: { url: `https://tpc.googlesyndication.com/${id}.jpg`, widthPixels: 1200, heightPixels: 1200 } } },
      campaign: { id: campaign, name: `Campaign ${campaign}` }, assetGroup: { id: group, name: `Group ${group}` },
      metrics: { costMicros: cost * 1_000_000, impressions: 100 },
    });
    const call = vi.fn<ToolCall>(async (name, args) => {
      if (name === "google_ads_get_pmax_assets") {
        expect(args).toMatchObject({ campaignId: "p1" });
        return { pmaxAssets: [asset("x1", "p1", "ag1", 40), asset("x2", "p2", "ag2", 60)] };
      }
      return { currencyCode: "EUR" };
    });
    const result = await ADAPTERS.google_ads!(call, { ...base, accountId: "123", filters: { campaignIds: ["p1"] } });
    expect(result.creatives.length).toBeGreaterThan(0);
    expect(result.creatives.map((c) => c.id)).not.toContain("x2");
  });
});
