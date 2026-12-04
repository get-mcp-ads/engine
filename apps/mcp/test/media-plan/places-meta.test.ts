import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../../src/registry";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import { RESOLVERS, resolvePlaces } from "../../src/media-plan/places/registry";
import { languageName, resolveMeta } from "../../src/media-plan/places/meta";
import { multisources } from "./multisources";

const ACCOUNT = "act_990000000000001", FR_LINE = "m-fr-tra-click";
const CITY = (key: string, name: string, region: string, cc = "FR") => ({ key, name, type: "city", country_code: cc, country_name: cc === "FR" ? "France" : "Belgium", region, region_id: 1, supports_region: true, supports_city: true });
const REGIONS: Record<string, unknown[]> = {
  "FR|Ile-de-France": [{ key: "1060", name: "Ile-de-France", type: "region", country_code: "FR", country_name: "France", supports_region: true, supports_city: true }],
  "AU|Victoria": [{ key: "2145", name: "Victoria", type: "region", country_code: "AU" }],
  "FR|Atlantis": [],
};
const CITIES: Record<string, unknown[]> = {
  "FR|Marseille": [CITY("1035788", "Marseille", "Provence-Alpes-Cote d'Azur")], "FR|Toulouse": [CITY("1049628", "Toulouse", "Occitanie")], "FR|Nice": [CITY("1011547", "Nice", "Provence-Alpes-Cote d'Azur"), CITY("9999", "Nice-Ville", "Provence-Alpes-Cote d'Azur")],
  "FR|Saint-Denis": [CITY("1039201", "Saint-Denis", "Ile-de-France"), CITY("1039202", "Saint-Denis", "Reunion")],
};
const LOCALES: Record<string, unknown[]> = { French: [{ key: 9, name: "French (France)" }, { key: 44, name: "French (Canada)" }, { key: 1003, name: "French (All)" }], Dutch: [{ key: 14, name: "Dutch" }, { key: 34, name: "Dutch (Belgium)" }], Portuguese: [{ key: 16, name: "Portuguese (Brazil)" }, { key: 31, name: "Portuguese (Portugal)" }] };
const out = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
function provider() {
  return vi.fn(async (name: string, a: Record<string, any>) => {
    if (name !== "meta_search_locations") throw new Error(`unexpected ${name}`);
    const results = (a.queries as string[]).map(q => {
      if (a.type === "adlocale") return { query: q, data: LOCALES[q] ?? [] };
      const t = a.locationTypes[0], key = `${a.countryCode}|${q}`;
      if (t === "zip") return { query: q, data: q === "00000" ? [] : [{ key: `Z:${q}`, name: q, type: "zip", country_code: a.countryCode, country_name: "France", primary_city: "Paris", region: "Ile-de-France" }] };
      return { query: q, data: (t === "region" ? REGIONS : CITIES)[key] ?? [] };
    });
    return out({ type: a.type, results });
  });
}
const q = (over: Partial<Parameters<typeof resolveMeta>[2]> = {}) => ({ countries: ["FR"], regions: [], cities: [], postalCodes: [], languages: [], ...over });

describe("meta_search_locations", () => {
  afterEach(() => vi.unstubAllGlobals());
  const run = async (a: Record<string, unknown>) => JSON.parse((await collect("meta_ads", { accessToken: "private-token", apiVersion: "v26.0" }).find(t => t.name === "meta_search_locations")!.handler(a) as any).content[0].text);
  it("searches Graph once per query, read-only, and keeps each answer and refusal by query", async () => {
    const urls: URL[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: any, init: any = {}) => {
      const u = new URL(String(url)); urls.push(u);
      expect(init.method ?? "GET").toBe("GET");
      if (u.pathname.endsWith("/act_990000000000001")) return new Response(JSON.stringify({ id: ACCOUNT, currency: "EUR" }));
      if (u.searchParams.get("q") === "boom") return new Response(JSON.stringify({ error: { code: 100, message: "Invalid parameter" } }), { status: 400 });
      return new Response(JSON.stringify({ data: [{ key: "Z:75011", name: "75011", type: "zip", country_code: "FR" }] }));
    }));
    const r = await run({ adAccountId: ACCOUNT, type: "adgeolocation", queries: ["75011", "boom"], locationTypes: ["zip"], countryCode: "FR" });
    expect(r.results).toEqual([{ query: "75011", data: [{ key: "Z:75011", name: "75011", type: "zip", country_code: "FR" }] }, { query: "boom", error: "Invalid parameter" }]);
    const s = urls.find(u => u.searchParams.get("q") === "75011")!;
    expect(s.pathname).toBe("/v26.0/search");
    expect(Object.fromEntries(s.searchParams)).toMatchObject({ type: "adgeolocation", location_types: '["zip"]', country_code: "FR", limit: "25" });
  });
  it("refuses place filters on a locale search, before any request", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    expect((await run({ adAccountId: ACCOUNT, type: "adlocale", queries: ["French"], countryCode: "FR" })).error).toMatch(/adgeolocation only/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Meta places from a media plan", () => {
  it("takes countries as Meta's own keys, without a lookup", async () => {
    const call = provider();
    expect(await resolveMeta(call, ACCOUNT, q({ countries: ["FR", "BE"] }))).toEqual({ geo: { geo_locations: { countries: ["FR", "BE"] } }, unresolved: [] });
    expect(call).not.toHaveBeenCalled();
  });
  it("finds a region by ISO code and by name, a city, a postal code and a language, with Meta's keys", async () => {
    const call = provider();
    const byCode = await resolveMeta(call, ACCOUNT, q({ regions: ["FR-IDF"] }));
    expect(byCode).toEqual({ geo: { geo_locations: { regions: [{ key: "1060" }] } }, unresolved: [] });
    const r = await resolveMeta(call, ACCOUNT, q({ regions: ["Ile-de-France"], cities: ["Marseille", "Toulouse"], postalCodes: ["75011"], languages: ["fr", "nl"] }));
    expect(r.unresolved).toEqual([]);
    expect(r.geo).toEqual({ geo_locations: { regions: [{ key: "1060" }], cities: [{ key: "1035788" }, { key: "1049628" }], zips: [{ key: "Z:75011" }] } });
    expect(r.language).toEqual({ fr: { locales: [1003] }, nl: { locales: [14] } });
    expect(call.mock.calls.every(([, a]) => (a.queries as string[]).length <= 50 && a.adAccountId === ACCOUNT)).toBe(true);
  });
  it("names what it cannot pick: an ambiguous city or language, an unknown region, a code outside the market", async () => {
    const r = await resolveMeta(provider(), ACCOUNT, q({ regions: ["Atlantis", "BE-WAL", "FR-XYZ"], cities: ["Saint-Denis", "Saint-Denis, Ile-de-France", "Nice"], postalCodes: ["00000"], languages: ["pt", "xx"] }));
    expect(r.geo).toEqual({ geo_locations: { cities: [{ key: "1039201" }, { key: "1011547" }] } });
    expect(Object.fromEntries(r.unresolved.map(u => [`${u.kind}:${u.value}`, u.reason]))).toEqual({
      "region:Atlantis": "Meta lists no region by that name in the market's countries",
      "region:BE-WAL": "its country BE is not one of the market's (FR)",
      "region:FR-XYZ": "this ISO code has no known name here: give the region's name",
      "city:Saint-Denis": expect.stringMatching(/^2 cities match \(Saint-Denis, Ile-de-France, FR; Saint-Denis, Reunion, FR\): write it "Saint-Denis, <region>"$/),
      "postal_code:00000": "Meta lists no postal code by that name in the market's countries",
      "language:pt": "Meta has no single locale for Portuguese (Portuguese (Brazil), Portuguese (Portugal))",
      "language:xx": "not an ISO 639-1 language code",
    });
  });
  it("refuses postal codes across two countries by name, without a lookup", async () => {
    const call = provider();
    const r = await resolveMeta(call, ACCOUNT, q({ countries: ["FR", "BE"], postalCodes: ["75011", "1000"] }));
    expect(r.unresolved).toEqual([{ kind: "postal_code", value: "75011, 1000", reason: "postal codes belong to one country, and this market has FR, BE: give each country its own market" }]);
    expect(call).not.toHaveBeenCalled();
  });
  it("knows the English names Meta's locale search answers to", () => {
    expect([languageName("fr"), languageName("nl"), languageName("de"), languageName("zz9")]).toEqual(["French", "Dutch", "German", undefined]);
  });
  it("is registered for every kind Meta targets", () => {
    expect(RESOLVERS.meta_ads?.kinds).toEqual(["country", "region", "city", "postal_code", "language", "exclusion"]);
    expect(RESOLVERS.meta_ads?.radiusKm).toMatchObject({ min: 16, max: 805 });
  });
});

describe("a radius around cities and places left out", () => {
  it("keeps its places when the market comes back from storage with its keys reordered", async () => {
    const { doc } = multisources("metaQ3");
    const sud = doc.markets.find(m => m.id === "SUD")!;
    sud.cityRadius = { value: 25, unit: "km" };
    await resolvePlaces(provider(), doc);
    sud.cityRadius = JSON.parse('{"unit":"km","value":25}');
    const t = translate(doc, multisources("metaQ3").facts);
    expect(t.campaigns.flatMap(c => c.issues).filter(i => i.code === "PLACE_NOT_READ")).toEqual([]);
  });
  it("puts the plan's radius, in its own unit, on every city Meta found", async () => {
    const r = await resolveMeta(provider(), ACCOUNT, q({ cities: ["Marseille", "Toulouse"], radius: { value: 25, unit: "km" } }));
    expect(r.geo).toEqual({ geo_locations: { cities: [{ key: "1035788", radius: 25, distance_unit: "kilometer" }, { key: "1049628", radius: 25, distance_unit: "kilometer" }] } });
    const mi = await resolveMeta(provider(), ACCOUNT, q({ cities: ["Marseille"], radius: { value: 15, unit: "mi" } }));
    expect((mi.geo.geo_locations as any).cities).toEqual([{ key: "1035788", radius: 15, distance_unit: "mile" }]);
  });
  it("leaves regions, cities and postal codes out with Meta's keys, and names the excluded value it cannot find", async () => {
    const r = await resolveMeta(provider(), ACCOUNT, q({ exclude: { regions: ["FR-IDF"], cities: ["Nice", "Atlantis"], postalCodes: ["75011"] } }));
    expect(r.geo).toEqual({ geo_locations: { countries: ["FR"] }, excluded_geo_locations: { regions: [{ key: "1060" }], cities: [{ key: "1011547" }], zips: [{ key: "Z:75011" }] } });
    expect(r.unresolved.map(u => `${u.kind}:${u.value}`)).toEqual(["city:Atlantis (excluded)"]);
  });
  it("refuses a radius outside Meta's measured bounds, and a platform without radius or exclusions, by name and without a lookup", async () => {
    const { doc } = multisources("metaQ3");
    const sud = doc.markets.find(m => m.id === "SUD")!;
    sud.cityRadius = { value: 10, unit: "km" };
    await resolvePlaces(provider(), doc);
    expect(sud.places?.meta_ads?.unresolved).toEqual([{ kind: "radius", value: "10 km", reason: "outside the 16 to 805 km this platform accepts around a city (Meta: 10 to 500 miles)" }]);
    expect((sud.places?.meta_ads?.geo as any).geo_locations.cities).toEqual([{ key: "1035788" }, { key: "1049628" }, { key: "1011547" }]);
    const t = translate(doc, multisources("metaQ3").facts);
    expect(t.campaigns.flatMap(c => c.issues).find(i => i.code === "PLACE_UNRESOLVED" && i.lineId === "m-sud-tra")?.message).toContain("radius 10 km: outside the 16 to 805 km");
    sud.cityRadius = { value: 801, unit: "km" }; delete sud.places;
    await resolvePlaces(provider(), doc);
    expect((sud.places?.meta_ads?.geo as any).geo_locations.cities[0]).toEqual({ key: "1035788", radius: 801, distance_unit: "kilometer" });
    const pin = vi.fn();
    const m = { ...sud, cityRadius: { value: 20, unit: "km" as const }, exclude: { cities: ["Nice"] }, places: undefined };
    const one = { ...doc, markets: [m], lines: [{ ...doc.lines.find(l => l.marketId === "SUD")!, platform: "pinterest_ads" }] } as typeof doc;
    await resolvePlaces(async (n, a) => { pin(n, a); return { content: [{ type: "text", text: "{}" }] }; }, one).catch(() => {});
    const un = one.markets[0].places?.pinterest_ads?.unresolved ?? [];
    expect(un.filter(u => u.kind === "radius" || u.kind === "exclusion").map(u => u.kind)).toEqual(["radius", "exclusion"]);
  });
});

describe("the Meta T3 2027 plan with its places found", () => {
  async function prepared(edit?: (doc: ReturnType<typeof multisources>["doc"]) => void) {
    const { doc, facts, accounts } = multisources("metaQ3");
    edit?.(doc);
    await resolvePlaces(provider(), doc);
    const t = translate(doc, facts);
    const c = compose(doc, t.campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
    for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
    return { doc, t, c };
  }
  const targetingOf = (t: ReturnType<typeof translate>, lineId: string) => t.campaigns.flatMap(c => c.adSets).find(s => s.lineId === lineId)!.targeting.native;
  it("targets postal codes, the region, the cities and the Belgian French speakers with Meta's own keys", async () => {
    const { doc, t, c } = await prepared();
    expect(doc.markets.find(m => m.id === "PARIS")!.places?.meta_ads?.unresolved).toEqual([]);
    expect(targetingOf(t, "m-paris-tra").geo_locations).toEqual({ zips: ["75001", "75002", "75003", "75004", "75008", "75009", "75011", "75016", "92100"].map(z => ({ key: `Z:${z}` })) });
    expect(targetingOf(t, "m-lyon-tra").geo_locations).toEqual({ zips: ["69001", "69002", "69003", "69006", "69007"].map(z => ({ key: `Z:${z}` })) });
    expect(targetingOf(t, "m-idf-tra").geo_locations).toEqual({ regions: [{ key: "1060" }] });
    expect(targetingOf(t, "m-sud-tra").geo_locations).toEqual({ cities: [{ key: "1035788" }, { key: "1049628" }, { key: "1011547" }] });
    expect(targetingOf(t, "m-be-tra")).toMatchObject({ geo_locations: { countries: ["BE"] }, locales: [1003] });
    expect(targetingOf(t, FR_LINE).geo_locations).toEqual({ countries: ["FR"] });
    const blocked = new Map(c.blocked.flatMap(b => (b.lineIds ?? []).map(id => [id, b.issues.map(i => i.code)])));
    for (const id of ["m-paris-awa", "m-paris-tra", "m-lyon-tra", "m-idf-tra", "m-idf-vv", "m-sud-awa", "m-sud-tra", "m-be-awa", "m-be-tra"]) expect(blocked.get(id), id).toBeUndefined();
    expect([...new Set([...blocked.values()].flat())]).toEqual(["COPY_NOT_READ"]);
    const steps = c.proposals.flatMap(p => p.plan.targets.flatMap(tg => tg.steps));
    const sud = steps.find(s => s.tool === "meta_create_adset" && (s.arguments as any).configuration.targeting.geo_locations.cities)!;
    expect((sud.arguments as any).configuration.targeting.geo_locations).toEqual({ cities: [{ key: "1035788" }, { key: "1049628" }, { key: "1011547" }] });
    const prov = c.proposals.flatMap(p => Object.entries(p.plan.provenance ?? {}));
    expect(prov.some(([k, v]) => k.endsWith("/configuration/targeting/geo_locations") && v.source === "provider")).toBe(true);
    expect(prov.some(([k, v]) => k.endsWith("/configuration/targeting/locales") && v.source === "provider")).toBe(true);
  });
  it("blocks the line of a place Meta does not find, by name", async () => {
    const { t, c } = await prepared(doc => { doc.markets.find(m => m.id === "SUD")!.cities = ["Marseille", "Saint-Denis"]; });
    const issue = t.campaigns.flatMap(x => x.issues).find(i => i.code === "PLACE_UNRESOLVED" && i.lineId === "m-sud-tra")!;
    expect(issue).toMatchObject({ blocking: true, message: expect.stringContaining("city Saint-Denis: 2 cities match") });
    expect(c.blocked.find(b => b.lineIds?.includes("m-sud-tra"))?.issues.map(i => i.code)).toContain("PLACE_UNRESOLVED");
  });
});
