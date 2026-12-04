import { describe, expect, it, vi } from "vitest";
import { ADAPTERS, type PerformanceQuery, type ToolCall } from "../src/creative-performance";
import { getCreativeGallery } from "../src/creative-gallery";

const base: PerformanceQuery = { accountId: "act_1", since: "2026-09-25", until: "2026-10-01", metrics: ["spend", "impressions"], limit: 32 };
const ads = Array.from({ length: 70 }, (_, i) => ({ ad_id: `a${i}`, ad_name: `Ad ${i}`, spend: 1000 - i, impressions: 100 }));

function meta(catalog: Set<string> = new Set()) {
  return vi.fn<ToolCall>(async (name, args) => {
    if (name === "meta_get_insights") return { data: ads };
    if (name === "meta_get_creative_assets") {
      return { assets: (args.adIds as string[]).map((id) => ({ source_type: "ad", ad_id: id, ad_name: `Ad ${id.slice(1)}`, creative_id: `c-${id}`, image_url: `https://scontent.xx.fbcdn.net/${id}.jpg`, ...(catalog.has(id) ? { creative_format: "catalog_dpa" } : {}) })) };
    }
    return { currency: "USD" };
  });
}

describe("creative pages", () => {
  it("walks the Meta ranking 32 ads at a time, without repeats, and stops at the end", async () => {
    const call = meta();
    const first = await ADAPTERS.meta_ads!(call, base);
    expect(first.creatives.map((c) => c.adIds[0])).toEqual(ads.slice(0, 32).map((a) => a.ad_id));
    expect(first.nextOffset).toBe(32);
    const second = await ADAPTERS.meta_ads!(call, { ...base, offset: 32 });
    expect(second.creatives[0].adIds[0]).toBe("a32");
    expect(second.nextOffset).toBe(64);
    const last = await ADAPTERS.meta_ads!(call, { ...base, offset: 64 });
    expect(last.creatives.map((c) => c.adIds[0])).toEqual(["a64", "a65", "a66", "a67", "a68", "a69"]);
    expect(last.nextOffset).toBeNull();
    expect(second.totals?.spend).toBe(first.totals?.spend);
  });

  it("moves past catalog-only ads instead of offering them again", async () => {
    const catalog = new Set(ads.slice(0, 40).map((a) => a.ad_id));
    const page = await ADAPTERS.meta_ads!(meta(catalog), base);
    expect(page.creatives.map((c) => c.adIds[0])).toEqual(ads.slice(40, 60).map((a) => a.ad_id));
    expect(page.nextOffset).toBe(60);
  });

  it("pages the TikTok asset ranking the same way", async () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ ad_id: `t${i}`, ad_name: `T ${i}`, spend: 500 - i, impressions: 10, asset_ids: [`v${i}`] }));
    const call = vi.fn<ToolCall>(async (name, args) => {
      if (name === "tiktok_get_insights") return { data: rows };
      if (name === "tiktok_get_asset_urls") return { videos: (args.videoIds as string[]).map((id) => ({ video_id: id, poster_url: `https://p16.tiktokcdn.com/${id}.jpg` })) };
      return { data: { list: [{ currency: "USD" }] } };
    });
    const second = await ADAPTERS.tiktok_ads!(call, { ...base, accountId: "77", offset: 32 });
    expect(second.creatives.map((c) => c.id)).toEqual(rows.slice(32).map((r) => r.asset_ids[0]));
    expect(second.nextOffset).toBeNull();
  });

  it("gives the dated gallery the same pages", async () => {
    const gallery = await getCreativeGallery(meta(), { platform: "meta_ads", account_id: "act_1", since: base.since, until: base.until, media_type: "all", limit: 32, offset: 32 });
    expect(gallery.creatives).toHaveLength(32);
    expect((gallery as { page?: unknown }).page).toEqual({ offset: 32, limit: 32, returned: 32, nextOffset: 64, hasMore: true });
  });
});
