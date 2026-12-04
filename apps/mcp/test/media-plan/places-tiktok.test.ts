import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../../src/registry";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import { RESOLVERS, resolvePlaces } from "../../src/media-plan/places/registry";
import { resolveTikTok } from "../../src/media-plan/places/tiktok";
import { multisources } from "./multisources";

const ADVERTISER = "7990000000000000001";
const row = (location_id: string, name: string, level: string, region_code: string, parent_id = "0") => ({ area_type: "ADMIN", level, location_id, name, next_level_ids: [], parent_id, region_code, support_below_18: true });
const REGION_INFO = [
  row("3017382", "France", "COUNTRY", "FR"), row("2802361", "Belgium", "COUNTRY", "BE"), row("6252001", "United States", "COUNTRY", "US"), row("2077456", "Australia", "COUNTRY", "AU"),
  row("3012874", "Ile de France", "PROVINCE", "FR", "3017382"), row("2985244", "Provence Alpes Cote d'Azur", "PROVINCE", "FR", "3017382"), row("5332921", "California", "PROVINCE", "US", "6252001"),
  row("2145234", "Victoria", "PROVINCE", "AU", "2077456"), row("4273857", "Kansas", "PROVINCE", "US", "6252001"), row("5037779", "Minnesota", "PROVINCE", "US", "6252001"),
  row("2968815", "Paris", "CITY", "FR", "3012874"), row("2987410", "Marseille Area", "CITY", "FR", "2985244"), row("5368381", "Los Angeles", "CITY", "US", "5332921"),
  row("4274916", "Lyon", "CITY", "US", "4273857"), row("5036131", "Lyon", "CITY", "US", "5037779"),
];
const LANGUAGES = [{ code: "en", name: "English" }, { code: "fr", name: "French" }, { code: "nl", name: " Dutch" }, { code: "de", name: "German" }];
const zipTag = (code: string, cc = "US") => ({ name: code, status_info: { status: "ENABLED" }, targeting_type: "GEO", geo: { geo_id: `zip-${cc}-${code}`, geo_type: "ZIP_CODE", region_code: cc, parent_id: "5332921", description: `${code}, California` } });
const out = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
function provider(zips: Record<string, unknown[]> = { US: ["94304", "90210"].map(c => zipTag(c)) }) {
  return vi.fn(async (name: string, a: Record<string, any>) => {
    if (name === "tiktok_get_targeting_catalog" && a.catalog === "locations") {
      const depth = { TO_COUNTRY: ["COUNTRY"], TO_PROVINCE: ["COUNTRY", "PROVINCE"], TO_CITY: ["COUNTRY", "PROVINCE", "CITY"] }[a.parameters.level_range as string]!;
      expect(a.parameters).toMatchObject({ placements: ["PLACEMENT_TIKTOK"], objective_type: "TRAFFIC" });
      return out({ data: { code: 0, message: "OK", data: { region_info: REGION_INFO.filter(r => depth.includes(r.level)) } }, catalog: "locations", endpoint: "tool/region", readOnly: true });
    }
    if (name === "tiktok_get_targeting_catalog" && a.catalog === "languages") return out({ data: { code: 0, message: "OK", data: { languages: LANGUAGES } }, catalog: "languages" });
    if (name === "tiktok_search_locations") return out({ data: { code: 0, message: "OK", data: { targeting_tag_list: (zips[a.regionCodes[0]] ?? []).filter((t: any) => a.keywords.includes(t.name)) } }, readOnly: true });
    if (name === "meta_search_locations") return out({ type: a.type, results: a.queries.map((q: string) => ({ query: q, data: [] })) });
    throw new Error(`unexpected ${name}`);
  });
}
const q = (over: Partial<Parameters<typeof resolveTikTok>[2]> = {}) => ({ countries: ["FR"], regions: [], cities: [], postalCodes: [], languages: [], ...over });

describe("tiktok_search_locations", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("posts one targeting search for the advertiser and returns TikTok's tags as they are", async () => {
    const sent: { url: URL; method: string; body: any }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: any, init: any = {}) => {
      sent.push({ url: new URL(String(url)), method: init.method, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ code: 0, message: "OK", request_id: "r", data: { targeting_tag_list: [zipTag("94304")] } }));
    }));
    const tool = collect("tiktok_ads", { accessToken: "T", appId: "A" }).find(t => t.name === "tiktok_search_locations")!;
    const r = JSON.parse(((await tool.handler({ advertiserId: ADVERTISER, keywords: ["94304"], regionCodes: ["US"] })) as any).content[0].text);
    expect(r.data.data.targeting_tag_list[0].geo.geo_id).toBe("zip-US-94304");
    expect(sent).toHaveLength(1);
    expect(sent[0].method).toBe("POST");
    expect(sent[0].url.pathname).toBe("/open_api/v1.3/tool/targeting/search/");
    expect(sent[0].body).toEqual({ advertiser_id: ADVERTISER, targeting_type: "GEO", objective_type: "TRAFFIC", placements: ["PLACEMENT_TIKTOK"], keywords: ["94304"], region_codes: ["US"] });
  });
  it("refuses an advertiser or credential smuggled in the native fields, before any request", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    const tool = collect("tiktok_ads", { accessToken: "T", appId: "A" }).find(t => t.name === "tiktok_search_locations")!;
    for (const parameters of [{ advertiser_id: "1" }, { access_token: "x" }]) expect(((await tool.handler({ advertiserId: ADVERTISER, keywords: ["1"], parameters })) as any).isError).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("tiktok_get_targeting_catalog locations", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("reads countries unless a level is asked for", async () => {
    const urls: URL[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: any) => { urls.push(new URL(String(url))); return new Response(JSON.stringify({ code: 0, message: "OK", request_id: "r", data: { region_info: [] } })); }));
    const tool = collect("tiktok_ads", { accessToken: "T", appId: "A" }).find(t => t.name === "tiktok_get_targeting_catalog")!;
    await tool.handler({ catalog: "locations", advertiserId: ADVERTISER, parameters: { placements: ["PLACEMENT_TIKTOK"], objective_type: "TRAFFIC" } });
    await tool.handler({ catalog: "locations", advertiserId: ADVERTISER, parameters: { placements: ["PLACEMENT_TIKTOK"], objective_type: "TRAFFIC", level_range: "ALL" } });
    await tool.handler({ catalog: "languages", advertiserId: ADVERTISER });
    expect(urls.map(u => u.searchParams.get("level_range"))).toEqual(["TO_COUNTRY", "ALL", null]);
  });
});

describe("TikTok places from a media plan", () => {
  it("finds countries in TikTok's catalogue and refuses one it does not offer by name", async () => {
    const r = await resolveTikTok(provider(), ADVERTISER, q({ countries: ["FR", "BE", "LU"] }));
    expect(r.geo).toEqual({ location_ids: ["3017382", "2802361"] });
    expect(r.unresolved).toEqual([{ kind: "country", value: "LU", reason: "TikTok does not offer this country to this account" }]);
  });
  it("finds a region by ISO code and by name, a city, postal codes and a language, with TikTok's IDs", async () => {
    const call = provider();
    expect((await resolveTikTok(call, ADVERTISER, q({ regions: ["FR-IDF"] }))).geo).toEqual({ location_ids: ["3012874"] });
    expect((await resolveTikTok(call, ADVERTISER, q({ regions: ["Ile-de-France"], cities: ["Paris"], languages: ["fr", "nl"] })))).toEqual({ geo: { location_ids: ["3012874", "2968815"] }, language: { fr: { languages: ["fr"] }, nl: { languages: ["nl"] } }, unresolved: [] });
    const us = await resolveTikTok(call, ADVERTISER, q({ countries: ["US"], postalCodes: ["94304", "90210"] }));
    expect(us).toEqual({ geo: { zipcode_ids: ["zip-US-94304", "zip-US-90210"] }, unresolved: [] });
    expect(call.mock.calls.filter(([n, a]) => n === "tiktok_get_targeting_catalog" && a.catalog === "locations")).toHaveLength(2);
  });
  it("names what it cannot pick: an ambiguous or unknown city, a language TikTok does not offer", async () => {
    const r = await resolveTikTok(provider(), ADVERTISER, q({ countries: ["US", "FR"], cities: ["Lyon", "Lyon, Minnesota", "Marseille"], languages: ["da"] }));
    expect(r.geo).toEqual({ location_ids: ["5036131"] });
    expect(Object.fromEntries(r.unresolved.map(u => [`${u.kind}:${u.value}`, u.reason]))).toEqual({
      "city:Lyon": `2 cities named so in US, FR: write it "Lyon, <region>"`,
      "city:Marseille": "TikTok lists no city by that name in US, FR",
      "language:da": "TikTok does not offer this language for targeting",
    });
  });
  it("refuses postal codes where TikTok targets none, naming the country, and across two countries", async () => {
    const fr = await resolveTikTok(provider(), ADVERTISER, q({ postalCodes: ["75011", "75012"] }));
    expect(fr.unresolved).toEqual(["75011", "75012"].map(value => ({ kind: "postal_code", value, reason: "TikTok targets no postal codes in FR for this account (it does in a few countries only)" })));
    const call = provider(), two = await resolveTikTok(call, ADVERTISER, q({ countries: ["US", "FR"], postalCodes: ["94304"] }));
    expect(two.unresolved).toEqual([{ kind: "postal_code", value: "94304", reason: "postal codes belong to one country, and this market has US, FR: give each country its own market" }]);
    expect(call.mock.calls.some(([n]) => n === "tiktok_search_locations")).toBe(false);
  });
  it("is registered for every kind TikTok targets", () => {
    expect(RESOLVERS.tiktok_ads?.kinds).toEqual(["country", "region", "city", "postal_code", "language"]);
  });
});

describe("the Demo plan's TikTok lines with their places found", () => {
  async function prepared(edit: (m: ReturnType<typeof multisources>["doc"]["markets"][number]) => void) {
    const { doc, facts, accounts } = multisources();
    edit(doc.markets.find(m => m.id === "FR")!);
    await resolvePlaces(provider(), doc);
    const t = translate(doc, facts);
    const c = compose(doc, t.campaigns.filter(x => x.platform === "tiktok_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
    for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
    const groups = c.proposals.flatMap(p => p.plan.targets.flatMap(tg => tg.steps.filter(s => s.tool === "tiktok_create_adgroup").map(s => (s.arguments as any).configuration)));
    return { t, c, groups };
  }
  it("creates its ad groups in the region, in French, with TikTok's IDs, and the Launcher accepts them", async () => {
    const { c, groups } = await prepared(m => { m.regions = ["FR-IDF"]; m.languageTargeting = true; });
    expect(c.blocked).toEqual([]);
    expect(groups).toHaveLength(3);
    for (const g of groups) expect(g).toMatchObject({ location_ids: ["3012874"], languages: ["fr"] });
    expect(c.proposals.flatMap(p => p.plan.requirements?.fields ?? []).some((f: any) => f.path === "/configuration/location_ids" && /TikTok's location catalogue/.test(f.reason))).toBe(true);
  });
  it("blocks every TikTok line of a market whose postal codes TikTok does not target, by name", async () => {
    const { t, c } = await prepared(m => { m.postalCodes = ["75011"]; });
    const issues = t.campaigns.filter(x => x.platform === "tiktok_ads").flatMap(x => x.issues).filter(i => i.code === "PLACE_UNRESOLVED");
    expect(issues.map(i => i.lineId).sort()).toEqual(["fr-tt-awa-lnch", "fr-tt-tra-ao", "fr-tt-vv-lnch"]);
    expect(issues[0].message).toBe("TikTok: postal code 75011: TikTok targets no postal codes in FR for this account (it does in a few countries only).");
    expect(c.proposals).toHaveLength(0);
  });
});
