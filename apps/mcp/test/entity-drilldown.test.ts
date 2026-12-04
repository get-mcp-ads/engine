import { describe, expect, it, vi } from "vitest";
import { accountEntities, assetGroupQuery, entityIdentity, entityRequest } from "../src/entity-drilldown";

const july = { since: "2026-07-01", until: "2026-07-07" };
const june = { since: "2026-06-24", until: "2026-06-30" };

describe("one level of the cockpit's drill-down", () => {
  it("asks each platform for the level, with native parent filters where they exist", () => {
    const meta = entityRequest("meta_ads", "act_1", "ad", july, { campaign_ids: ["c1"], adset_ids: ["s1"] });
    expect(meta).toMatchObject({ name: "meta_get_insights", arguments: { adAccountId: "act_1", level: "ad", campaignIds: ["c1"], adsetIds: ["s1"], timeRange: july, timeIncrement: "all_days" } });
    expect(entityRequest("meta_ads", "act_1", "adset", july, { adset_ids: ["s1"] }).arguments).not.toHaveProperty("adsetIds");
    expect(entityRequest("google_ads", "123", "adset", july, {})).toMatchObject({ name: "google_ads_get_insights", arguments: { resource: "ad_group", dimensions: ["campaignId", "campaignName", "adGroupId", "adGroupName"] } });
    expect(entityRequest("google_ads", "123", "ad", july, {}).arguments).toMatchObject({ resource: "ad_group_ad" });
    expect(entityRequest("tiktok_ads", "77", "adset", july, {})).toMatchObject({ name: "tiktok_get_insights", arguments: { dataLevel: "AUCTION_ADGROUP", dimensions: ["adgroup_id"], orderField: "spend" } });
  });

  it("reads each platform's row identity with its parents", () => {
    expect(entityIdentity({ ad_id: "a1", ad_name: "Video 1", adset_id: "s1", adset_name: "FR 25-44", campaign_id: "c1", campaign_name: "Prospecting" }, "meta_ads", "ad"))
      .toEqual({ id: "a1", name: "Video 1", campaignId: "c1", campaignName: "Prospecting", adsetId: "s1", adsetName: "FR 25-44" });
    expect(entityIdentity({ "ad_group.id": "g1", "ad_group.name": "Brand", "campaign.id": "c9", "campaign.name": "Search" }, "google_ads", "adset"))
      .toEqual({ id: "g1", name: "Brand", campaignId: "c9", campaignName: "Search", adsetId: null, adsetName: null, kind: "ad_group" });
    expect(entityIdentity({ "ad_group_ad.ad.id": "5", "ad_group.id": "g1", "campaign.id": "c9" }, "google_ads", "ad")?.name).toBe("Ad 5");
    expect(entityIdentity({ adgroup_id: "g2", adgroup_name: "UGC", campaign_id: "c2" }, "tiktok_ads", "adset")).toMatchObject({ id: "g2", campaignId: "c2" });
    expect(entityIdentity({ spend: "3" }, "meta_ads", "ad")).toBeNull();
  });

  it("joins the previous period by id, filters Google and TikTok by parent, and never invents a previous value", async () => {
    const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "google_ads_run_gaql") return { data: [] };
      const current = args.startDate === july.since;
      return { data: [
        { "ad_group.id": "g1", "ad_group.name": "Brand", "campaign.id": "c1", "metrics.cost_micros": current ? 50_000_000 : 40_000_000, "metrics.impressions": 1000, "metrics.clicks": 20, "metrics.conversions": current ? 5 : 4, "metrics.conversions_value": 200 },
        ...(current ? [{ "ad_group.id": "g2", "ad_group.name": "New", "campaign.id": "c1", "metrics.cost_micros": 10_000_000, "metrics.impressions": 100, "metrics.clicks": 2, "metrics.conversions": 0, "metrics.conversions_value": 0 }] : []),
        { "ad_group.id": "g3", "ad_group.name": "Other campaign", "campaign.id": "c2", "metrics.cost_micros": 90_000_000, "metrics.impressions": 1, "metrics.clicks": 1, "metrics.conversions": 1, "metrics.conversions_value": 1 },
      ] };
    });
    const result = await accountEntities(call, { platform: "google_ads", account_id: "123", level: "adset", campaign_ids: ["c1"], since: july.since, until: july.until, previous: june });
    expect(result.rows.map((r) => r.id)).toEqual(["g1", "g2"]);
    expect(result.levelLabel).toBe("Ad groups");
    const [g1, g2] = result.rows;
    expect(g1.current).toMatchObject({ spend: 50, conversions: 5, cpa: 10, roas: 4 });
    expect(g1.previous).toMatchObject({ spend: 40, conversions: 4 });
    expect(g2.previous?.spend).toBeNull();
    expect(g2.current.cpa).toBeNull();
  });

  it("keeps the current rows when the previous period fails, and says so", async () => {
    let calls = 0;
    const call = vi.fn(async () => {
      if (calls++ === 1) throw new Error("timeout");
      return { data: [{ campaign_id: "c1", campaign_name: "Prospecting", spend: "12", impressions: "100", clicks: "3" }] };
    });
    const result = await accountEntities(call, { platform: "meta_ads", account_id: "act_1", level: "campaign", since: july.since, until: july.until, previous: june });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].previous).toBeNull();
    expect(result.warnings.join(" ")).toMatch(/previous period could not be loaded/);
  });

  it("opens Performance Max campaigns onto their asset groups", async () => {
    const call = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "google_ads_run_gaql") {
        expect(String(args.query)).toContain("FROM asset_group");
        expect(String(args.query)).toContain("campaign.id IN (777)");
        return { data: [{ campaign: { id: "777", name: "PMAX - Top" }, assetGroup: { id: "9001", name: "Women / Autumn" }, metrics: { costMicros: "80000000", impressions: "5000", clicks: "120", conversions: 8, conversionsValue: 640 } }] };
      }
      return { data: [] };
    });
    const result = await accountEntities(call, { platform: "google_ads", account_id: "123", level: "adset", campaign_ids: ["777"], since: july.since, until: july.until, previous: null });
    expect(result.rows).toEqual([expect.objectContaining({ id: "9001", name: "Women / Autumn", kind: "asset_group", campaignId: "777" })]);
    expect(result.rows[0].current).toMatchObject({ spend: 80, conversions: 8, roas: 8 });
  });

  it("keeps campaign ids out of GAQL unless they are numeric", () => {
    expect(assetGroupQuery(july, ["1; DROP", "42"])).toContain("campaign.id IN (42)");
    expect(assetGroupQuery(july)).not.toContain("campaign.id IN");
  });

  it("adds up a product sold in several campaigns, and groups by brand", async () => {
    const product = (campaign: string, cost: number) => ({ "segments.product_item_id": "sku-1", "segments.product_title": "Trail shoe", "segments.product_brand": "Form", "campaign.id": campaign, "metrics.cost_micros": cost * 1_000_000, "metrics.impressions": 10, "metrics.clicks": 1, "metrics.conversions": 1, "metrics.conversions_value": 50 });
    const call = vi.fn(async (_name: string, args: Record<string, unknown>) => {
      expect(args).toMatchObject({ resource: "shopping_performance_view" });
      return { data: [product("c1", 30), product("c2", 20)] };
    });
    const products = await accountEntities(call, { platform: "google_ads", account_id: "123", level: "product", since: july.since, until: july.until, previous: null });
    expect(products).toMatchObject({ supported: true, levelLabel: "Products" });
    expect((products as any).rows).toEqual([expect.objectContaining({ id: "sku-1", name: "Trail shoe", brand: "Form" })]);
    expect((products as any).rows[0].current).toMatchObject({ spend: 50, conversions: 2 });
    const brands = await accountEntities(vi.fn(async () => ({ data: [{ "segments.product_brand": "Form", "metrics.cost_micros": 5_000_000 }] })), { platform: "google_ads", account_id: "123", level: "product", group_by: "brand", since: july.since, until: july.until, previous: null });
    expect((brands as any).rows[0]).toMatchObject({ id: "Form", name: "Form" });
    expect(brands.levelLabel).toBe("Brands");
  });

  it("says plainly when there is no Shopping data, or the source has no product view", async () => {
    const empty = await accountEntities(vi.fn(async () => ({ data: [] })), { platform: "google_ads", account_id: "123", level: "product", since: july.since, until: july.until, previous: null });
    expect(empty).toMatchObject({ supported: false, message: expect.stringContaining("No Shopping product data") });
    const meta = await accountEntities(vi.fn(), { platform: "meta_ads", account_id: "act_1", level: "product", since: july.since, until: july.until, previous: null });
    expect(meta).toMatchObject({ supported: false });
  });
});
