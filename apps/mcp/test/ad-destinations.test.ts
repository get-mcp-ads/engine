import { describe, expect, it, vi } from "vitest";
import { DESTINATIONS_MAX_PAGES, DESTINATIONS_TOOL, checkDestinations, checkUtm, destinationsArgs, googleUrls, metaUrls, tiktokUrls, withQuery } from "../src/ad-destinations";
import { gatewayCatalogue, ALWAYS } from "../src/gateway";
import { DIRECTORY_DESCRIPTIONS } from "../src/directory-descriptions";

const ARGS = destinationsArgs.parse({ platform: "meta_ads", account_id: "act_1", since: "2026-11-01", until: "2026-11-30" });
const adRow = (id: string, name: string, spend: number) => ({ ad_id: id, ad_name: name, adset_id: "s1", adset_name: "FR_Prospecting", campaign_id: "c1", campaign_name: "FR_META_Perf_BF", spend: String(spend), impressions: "100", clicks: "3" });
const page = (status: number) => new Response("", { status });

function metaCall(ads: Record<string, unknown>[], creatives: Record<string, unknown>) {
  return vi.fn(async (name: string) => {
    if (name === "meta_get_insights") return { data: ads };
    if (name === "meta_get_creatives") return creatives;
    return { data: [] };
  });
}

describe("destination URLs as each platform serves them", () => {
  it("adds Meta's URL parameters to every link of a creative, carousel cards and asset feeds included", () => {
    const urls = metaUrls({ creative: {
      url_tags: "utm_source=facebook&utm_campaign={{campaign.name}}",
      object_story_spec: { link_data: { link: "https://shop.example/bf", child_attachments: [{ link: "https://shop.example/a?x=1" }, { link: "https://shop.example/bf" }] } },
      asset_feed_spec: { link_urls: [{ website_url: "https://shop.example/feed#top" }] },
    } });
    expect(urls).toEqual([
      "https://shop.example/bf?utm_source=facebook&utm_campaign={{campaign.name}}",
      "https://shop.example/a?x=1&utm_source=facebook&utm_campaign={{campaign.name}}",
      "https://shop.example/feed?utm_source=facebook&utm_campaign={{campaign.name}}#top",
    ]);
  });
  it("adds the ad's final URL suffix on Google, else the campaign's", () => {
    expect(googleUrls({ "ad_group_ad.ad.final_urls": ["https://shop.example/"], "campaign.final_url_suffix": "utm_source=google" })).toEqual(["https://shop.example/?utm_source=google"]);
    expect(googleUrls({ "ad_group_ad.ad.final_urls": ["https://shop.example/"], "ad_group_ad.ad.final_url_suffix": "utm_source=ad", "campaign.final_url_suffix": "utm_source=google" })).toEqual(["https://shop.example/?utm_source=ad"]);
  });
  it("reads TikTok's landing pages and ignores anything that is not a web address", () => {
    expect(tiktokUrls({ landing_page_url: "https://shop.example/t", landing_page_urls: ["https://shop.example/t", "snssdk://x"] })).toEqual(["https://shop.example/t"]);
  });
  it("appends a query without doubling separators", () => {
    expect(withQuery("https://a.example/?", "&b=1")).toBe("https://a.example/?b=1");
    expect(withQuery("https://a.example/", undefined)).toBe("https://a.example/");
  });
});

describe("UTM parameters against the client's template", () => {
  const names = { campaign: "FR_META_Perf_BF", adset: "FR_Prospecting", ad: "Hero_V1" };
  it("flags a missing parameter and a value that differs from the template filled with the ad's names", () => {
    const check = checkUtm("https://s.example/?utm_source=Facebook&utm_campaign=old_name", { utm_source: "facebook", utm_medium: "paid_social", utm_campaign: "{campaign}" }, names);
    expect(check.missing).toEqual(["utm_medium"]);
    expect(check.mismatched).toEqual([{ param: "utm_campaign", found: "old_name", expected: "FR_META_Perf_BF" }]);
  });
  it("accepts a platform's dynamic value without guessing what it becomes", () => {
    expect(checkUtm("https://s.example/?utm_campaign={{campaign.name}}", { utm_campaign: "{campaign}" }, names)).toEqual({ missing: [], mismatched: [], dynamic: ["utm_campaign"] });
  });
  it("only asks for a value when the template names something the ad does not have", () => {
    expect(checkUtm("https://s.example/?utm_content=x", { utm_content: "{creative}" }, names).mismatched).toEqual([]);
  });
  it("without a template, flags a URL with no UTM parameter at all", () => {
    expect(checkUtm("https://s.example/?gclid=1", null, names).none).toBe(true);
    expect(checkUtm("https://s.example/?utm_source=x", null, names).none).toBeUndefined();
  });
});

describe("check_ad_destinations", () => {
  it("puts broken pages first, then UTM problems, by spend, and reads each page once", async () => {
    const call = metaCall([adRow("a1", "Hero_V1", 500), adRow("a2", "Hero_V2", 900), adRow("a3", "Static_V1", 100), adRow("a4", "Lead_form", 50)], {
      a1: { id: "a1", creative: { object_story_spec: { link_data: { link: "https://shop.example/gone" } }, url_tags: "utm_source=facebook" } },
      a2: { id: "a2", creative: { object_story_spec: { link_data: { link: "https://shop.example/bf" } } } },
      a3: { id: "a3", creative: { object_story_spec: { link_data: { link: "https://shop.example/bf" } }, url_tags: "utm_source=facebook" } },
      a4: { id: "a4", creative: { object_story_spec: { link_data: {} } } },
    });
    const fetchPage = vi.fn(async (input: RequestInfo | URL) => page(String(input).includes("/gone") ? 404 : 200));
    const result = await checkDestinations(call, ARGS, async () => null, fetchPage as unknown as typeof fetch);
    expect(result.rows.map((r) => [r.id, r.verdict])).toEqual([["a1", "broken"], ["a2", "utm"], ["a4", "no_destination"], ["a3", "ok"]]);
    expect(result.rows[0].destinations[0]).toMatchObject({ page: "missing", status: 404 });
    expect(result.summary.broken).toEqual({ ads: 1, spend: 500 });
    expect(result.summary.pages).toMatchObject({ urls: 3, read: 3, missing: 1, ok: 2 });
    expect(result.utmTemplate.source).toMatch(/none saved/);
    expect(result.next).toMatch(/confirmed/);
  });

  it("checks against the template saved for the account and names the client", async () => {
    const call = metaCall([adRow("a1", "Hero_V1", 10)], { a1: { id: "a1", creative: { link_url: "https://shop.example/x", url_tags: "utm_source=facebook&utm_campaign=FR_META_Perf_BF" } } });
    const saved = vi.fn(async () => ({ clientKey: "acme", utm: { utm_source: "facebook", utm_campaign: "{campaign}" } }));
    const result = await checkDestinations(call, { ...ARGS, check_pages: false }, saved);
    expect(saved).toHaveBeenCalledWith("meta_ads", "act_1");
    expect(result.utmTemplate.source).toBe("saved for client acme");
    expect(result.rows[0]).toMatchObject({ verdict: "ok" });
    expect(result.rows[0].destinations[0].page).toBe("not_checked");
  });

  it("reads only the pages with the most spend and says how many were left", async () => {
    const ads = Array.from({ length: DESTINATIONS_MAX_PAGES + 3 }, (_, i) => adRow(`a${i}`, `Ad_${i}`, 1000 - i));
    const creatives = Object.fromEntries(ads.map((a, i) => [a.ad_id, { id: a.ad_id, creative: { link_url: `https://shop.example/p${i}?utm_source=x` } }]));
    const fetchPage = vi.fn(async () => page(200));
    const result = await checkDestinations(metaCall(ads, creatives), ARGS, async () => null, fetchPage as unknown as typeof fetch);
    expect(fetchPage).toHaveBeenCalledTimes(DESTINATIONS_MAX_PAGES);
    expect(result.warnings.join(" ")).toMatch(/3 more landing pages/);
    expect(result.rows.filter((r) => r.destinations[0].page === "not_checked")).toHaveLength(3);
  });

  it("never fetches an address on a private or local host", async () => {
    const call = metaCall([adRow("a1", "Hero_V1", 10)], { a1: { id: "a1", creative: { link_url: "http://127.0.0.1/admin" } } });
    const fetchPage = vi.fn(async () => page(200));
    const result = await checkDestinations(call, ARGS, async () => null, fetchPage as unknown as typeof fetch);
    expect(fetchPage).not.toHaveBeenCalled();
    expect(result.rows[0].destinations[0].page).toBe("not_fetchable");
  });

  it("refuses a period that ends before it starts", async () => {
    await expect(checkDestinations(metaCall([], {}), { ...ARGS, since: "2026-12-01" }, async () => null)).rejects.toThrow(/since/);
  });
});

describe("check_ad_destinations in the catalogues", () => {
  it("is a read-only gateway tool found by search, with its directory description", () => {
    const tool = gatewayCatalogue().find((t) => t.name === DESTINATIONS_TOOL)!;
    expect(tool.annotations).toMatchObject({ readOnlyHint: true });
    expect(ALWAYS.some((t) => t.name === DESTINATIONS_TOOL)).toBe(false);
    expect(DIRECTORY_DESCRIPTIONS[DESTINATIONS_TOOL]).toMatch(/^Audits the landing pages/);
  });
});
