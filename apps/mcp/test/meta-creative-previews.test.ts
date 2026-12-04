import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { RateLimiter } from "../src/sources/meta_ads/core/rate-limiter";
import { creativesFrom } from "../src/creatives";
import { metaCreativeMedia } from "../src/sources/meta_ads/platforms/meta/creative-media";

beforeEach(() => { vi.spyOn(RateLimiter.prototype, "acquire").mockResolvedValue(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const cdn = (name: string) => `https://scontent-iad6-1.xx.fbcdn.net/v/t15.5256-10/${name}.jpg`;
const tool = () => collect("meta_ads", { accessToken: "test" }).find((t) => t.name === "meta_get_creative_assets")!;
const run = async (args: Record<string, unknown>) => JSON.parse(((await tool().handler(args)) as { content: { text: string }[] }).content[0].text);

it("reads a cover for every video lacking one, not only the first ten, in the ads' order (flexible ads with two videos each)", async () => {
  const videoReads: string[] = [];
  const ads = Array.from({ length: 14 }, (_, i) => ({ id: `ad${i}`, name: `prosp_link-ad_video_${i}`, account_id: "123",
    creative: { id: `c${i}`, asset_feed_spec: { videos: [{ video_id: `v${i}a` }, { video_id: `v${i}b` }] } } }));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const u = new URL(String(input)), id = u.pathname.split("/").pop()!;
    if (u.pathname.endsWith("/ads")) return Response.json({ data: [...ads].reverse() });
    if (/^v\d+[ab]$/.test(id)) { videoReads.push(id); return Response.json({ id, picture: cdn(id) }); }
    return Response.json({ data: [] });
  }));
  const payload = await run({ adAccountId: "123", adIds: ads.map((a) => a.id), limit: 50 });
  const cards = creativesFrom("meta_get_creative_assets", payload);
  expect(cards).toHaveLength(28);
  expect(cards.every((c) => c.thumbnail?.startsWith("https://scontent"))).toBe(true);
  expect(videoReads.slice(0, 2).sort()).toEqual(["v0a", "v0b"]);
  expect(payload.assets[0].ad_id).toBe("ad0");
  expect(payload.warnings.filter((w: { message: string }) => w.message.startsWith("No playable source"))).toHaveLength(10);
});

it("does not read a video beyond the first ten when its cover is already known", async () => {
  const videoReads: string[] = [];
  const ads = Array.from({ length: 12 }, (_, i) => ({ id: `ad${i}`, name: `video_${i}`, account_id: "123",
    creative: { id: `c${i}`, object_story_spec: { video_data: { video_id: `v${i}`, image_url: cdn(`cover${i}`) } } } }));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const u = new URL(String(input)), id = u.pathname.split("/").pop()!;
    if (u.pathname.endsWith("/ads")) return Response.json({ data: ads });
    if (/^v\d+$/.test(id)) { videoReads.push(id); return Response.json({ id, picture: cdn(id), source: "https://video.xx.fbcdn.net/v.mp4" }); }
    return Response.json({ data: [] });
  }));
  await run({ adAccountId: "123", adIds: ads.map((a) => a.id), limit: 50 });
  expect(videoReads.sort()).toEqual(ads.slice(0, 10).map((_, i) => `v${i}`).sort());
});

it("resolves a flexible video's cover from its thumbnail_hash", async () => {
  expect(metaCreativeMedia({ asset_feed_spec: { videos: [{ video_id: "v", thumbnail_hash: "abc" }] } }).media[0]).toMatchObject({ video_id: "v", image_hash: "abc" });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    if (u.pathname.endsWith("/ads")) return Response.json({ data: [{ id: "ad", name: "Flexible", account_id: "123", creative: { id: "c", asset_feed_spec: { videos: [{ video_id: "v", thumbnail_hash: "abc" }] } } }] });
    if (u.pathname.endsWith("/adimages")) return Response.json({ data: [{ hash: "abc", url: cdn("cover") }] });
    return Response.json({ error: { message: "Unsupported get request", code: 100 } }, { status: 400 });
  }));
  const [card] = creativesFrom("meta_get_creative_assets", await run({ adAccountId: "123", adIds: ["ad"], limit: 10 }));
  expect(card).toMatchObject({ kind: "video", videoId: "v", thumbnail: cdn("cover") });
});

it("falls back on Meta's own preview of a single-visual creative whose image hash is no longer in the library, never on a collection's", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    if (u.pathname.endsWith("/ads")) return Response.json({ data: [
      { id: "old", name: "Old single image", account_id: "123", creative: { id: "c1", thumbnail_url: cdn("preview"), object_story_spec: { link_data: { image_hash: "gone" } } } },
      { id: "col", name: "Collection", account_id: "123", creative: { id: "c2", thumbnail_url: cdn("product"), object_story_spec: { link_data: { image_hash: "gone2", product_set_id: "p" } } } },
    ] });
    return Response.json({ data: [] });
  }));
  const cards = creativesFrom("meta_get_creative_assets", await run({ adAccountId: "123", adIds: ["old", "col"], limit: 10 }));
  expect(cards.map((c) => [c.name, c.thumbnail])).toEqual([["Old single image", cdn("preview")]]);
});

it("recovers up to 24 older ads missing from the account inventory", async () => {
  const ids = Array.from({ length: 30 }, (_, i) => `old${i}`);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const u = new URL(String(input)), id = u.pathname.split("/").pop()!;
    if (u.pathname.endsWith("/ads")) return Response.json({ data: [] });
    if (id.startsWith("old")) return Response.json({ id, name: `Archived ${id}`, account_id: "123", creative: { id: `c${id}`, image_url: cdn(id) } });
    return Response.json({ data: [] });
  }));
  const payload = await run({ adAccountId: "123", adIds: ids, limit: 50 });
  expect(payload.assets.map((a: { ad_id: string }) => a.ad_id)).toEqual(ids.slice(0, 24));
  expect(payload.warnings.some((w: { message: string }) => w.message === "Historical ad fallback limited to 24 missing ads.")).toBe(true);
});
