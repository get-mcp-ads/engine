import { describe, expect, it, vi } from "vitest";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import { RESOLVERS, resolvePlaces, type PlaceQuery } from "../../src/media-plan/places";
import { resolveGoogle } from "../../src/media-plan/places/google";
import { multisources } from "./multisources";

type Geo = { resourceName: string; status: string; id: string; name: string; countryCode: string; targetType: string; canonicalName: string };
const geo = (id: string, name: string, countryCode: string, targetType: string, canonicalName = name): Geo => ({ resourceName: `geoTargetConstants/${id}`, status: "ENABLED", id, name, countryCode, targetType, canonicalName });
const FRANCE = geo("2250", "France", "FR", "Country"), US = geo("2840", "United States", "US", "Country");
const COUNTRIES = [FRANCE, US, geo("2056", "Belgium", "BE", "Country"), geo("2076", "Brazil", "BR", "Country"), geo("2392", "Japan", "JP", "Country")];
const POSTAL = [geo("9056135", "75011", "FR", "Postal Code", "75011,Ile-de-France,France"), geo("9056009", "69001", "FR", "Postal Code", "69001,Auvergne-Rhone-Alpes,France")];
const LANGUAGES = [{ resourceName: "languageConstants/1000", id: "1000", code: "en", name: "English", targetable: true }, { resourceName: "languageConstants/1002", id: "1002", code: "fr", name: "French", targetable: true },
  { resourceName: "languageConstants/1008", id: "1008", code: "zh", name: "Chinese", targetable: false }, { resourceName: "languageConstants/1017", id: "1017", code: "zh_CN", name: "Chinese (simplified)", targetable: true }];
const IDF = geo("20321", "Ile-de-France", "FR", "Region", "Ile-de-France,France"), ARA = geo("9069525", "Auvergne-Rhone-Alpes", "FR", "Region");
const s = (searchTerm: string, g: Geo, ...parents: Geo[]) => ({ searchTerm, locale: "en", reach: 1000, reachRaw: "1000", criterionId: g.id, geoTargetConstant: g, parents });
const SPRINGFIELD = (term: string) => [s(term, geo("200619", "Springfield MO", "US", "DMA Region", "Springfield, MO,United States"), US),
  s(term, geo("1020610", "Springfield", "US", "City", "Springfield,Missouri,United States"), geo("21157", "Missouri", "US", "State"), US),
  s(term, geo("1018421", "Springfield", "US", "City", "Springfield,Massachusetts,United States"), geo("21152", "Massachusetts", "US", "State"), US),
  s(term, geo("1016864", "Springfield", "US", "City", "Springfield,Illinois,United States"), geo("21147", "Illinois", "US", "State"), US),
  s(term, geo("9058136", "Hampden County", "US", "County", "Hampden County,Massachusetts,United States"), geo("21152", "Massachusetts", "US", "State"), US)];
const SUGGEST: Record<string, ReturnType<typeof s>[]> = {
  "FR|FR-IDF": [s("FR-IDF", IDF, FRANCE)],
  "FR|Ile-de-France": [s("Ile-de-France", IDF, FRANCE), s("Ile-de-France", geo("1006094", "Paris", "FR", "City", "Paris,Paris,Ile-de-France,France"), IDF, FRANCE), s("Ile-de-France", geo("9040871", "Paris", "FR", "Department", "Paris,Ile-de-France,France"), IDF, FRANCE)],
  "FR|Lyon": [s("Lyon", geo("1006410", "Lyon", "FR", "City", "Lyon,Auvergne-Rhone-Alpes,France"), ARA, FRANCE), s("Lyon", geo("9214480", "Arrondissement of Lyon", "FR", "Department", "Arrondissement of Lyon,Auvergne-Rhone-Alpes,France"), ARA, FRANCE),
    s("Lyon", geo("9056017", "69009", "FR", "Postal Code", "69009,Auvergne-Rhone-Alpes,France"), ARA, FRANCE)],
  "US|US-CA": [s("US-CA", geo("21137", "California", "US", "State", "California,United States"), US)],
  "US|California": [s("California", geo("21137", "California", "US", "State", "California,United States"), US), s("California", geo("200803", "Los Angeles CA", "US", "DMA Region", "Los Angeles, CA,California,United States"), geo("21137", "California", "US", "State"), US)],
  "US|Springfield": SPRINGFIELD("Springfield"), "US|Springfield, Missouri": SPRINGFIELD("Springfield, Missouri"),
};
const out = (payload: unknown) => ({ content: [{ type: "text", text: JSON.stringify(payload) }] });
function lookup() {
  return vi.fn(async (name: string, args: Record<string, any>) => {
    if (name === "google_ads_suggest_geo_targets") return out({ dataKind: "geo_target_suggestions", suggestions: (args.locationNames as string[]).flatMap(n => SUGGEST[`${args.countryCode}|${n}`] ?? []), readOnly: true });
    if (name !== "google_ads_run_gaql") throw new Error(`unexpected ${name}`);
    const q = String(args.query), listed = [...q.matchAll(/'([^']+)'/g)].map(m => m[1]);
    const data = /FROM language_constant/.test(q) ? LANGUAGES.filter(l => listed.includes(l.code)).map(languageConstant => ({ languageConstant }))
      : /'Postal Code'/.test(q) ? POSTAL.filter(g => listed.includes(g.countryCode) && listed.includes(g.name)).map(geoTargetConstant => ({ geoTargetConstant }))
      : COUNTRIES.filter(g => listed.includes(g.countryCode)).map(geoTargetConstant => ({ geoTargetConstant }));
    return out({ data, rowCount: data.length, gaql: q });
  });
}
const query = (q: Partial<PlaceQuery>): PlaceQuery => ({ countries: ["FR"], regions: [], cities: [], postalCodes: [], languages: [], ...q });

describe("Google Ads places", () => {
  it("finds a country by its code, a region by ISO code and by name, a city, a postal code and a language", async () => {
    const call = lookup();
    const r = await resolveGoogle(call, "990-000-0001", query({ regions: ["FR-IDF"], cities: ["Lyon"], postalCodes: ["75011"], languages: ["fr"] }));
    expect(r.unresolved).toEqual([]);
    expect(r.geo.criteria).toEqual(["20321", "1006410", "9056135"].map(id => ({ location: { geoTargetConstant: `geoTargetConstants/${id}` } })));
    expect(r.geo.labels).toEqual(["Ile-de-France,France (FR-IDF)", "Lyon,Auvergne-Rhone-Alpes,France (Lyon)", "75011,Ile-de-France,France (75011)"]);
    expect(r.language).toEqual({ languageConstants: { fr: "languageConstants/1002" } });
    expect(call.mock.calls.every(([, a]) => !a.customerId || a.customerId === "9900000001")).toBe(true);
    const byName = await resolveGoogle(lookup(), "9900000001", query({ regions: ["Ile-de-France"] }));
    expect(byName.geo.criteria).toEqual([{ location: { geoTargetConstant: "geoTargetConstants/20321" } }]);
    const us = await resolveGoogle(lookup(), "9900000001", query({ countries: ["US"], regions: ["California", "US-CA"] }));
    expect(us).toMatchObject({ unresolved: [], geo: { criteria: [{ location: { geoTargetConstant: "geoTargetConstants/21137" } }] } });
  });

  it("targets every country Google knows, not only the old static ones, and keeps a country whole beside another's city", async () => {
    const r = await resolveGoogle(lookup(), "9900000001", query({ countries: ["JP", "BR"] }));
    expect(r).toEqual({ geo: { criteria: [{ location: { geoTargetConstant: "geoTargetConstants/2392" } }, { location: { geoTargetConstant: "geoTargetConstants/2076" } }], labels: ["Japan (JP)", "Brazil (BR)"] }, unresolved: [] });
    const mixed = await resolveGoogle(lookup(), "9900000001", query({ countries: ["FR", "BE"], cities: ["Lyon"] }));
    expect(mixed.geo.labels).toEqual(["Belgium (BE)", "Lyon,Auvergne-Rhone-Alpes,France (Lyon)"]);
    expect(mixed.unresolved).toEqual([]);
  });

  it("refuses an ambiguous city by name, takes it with its region, and names unknown values", async () => {
    const r = await resolveGoogle(lookup(), "9900000001", query({ countries: ["US"], cities: ["Springfield", "Springfield, Missouri"] }));
    expect(r.geo.criteria).toEqual([{ location: { geoTargetConstant: "geoTargetConstants/1020610" } }]);
    expect(r.unresolved).toEqual([{ kind: "city", value: "Springfield", reason: expect.stringMatching(/^3 Google cities named Springfield \(Missouri; Massachusetts; Illinois\): write it with its region, as in "Springfield, Missouri"$/) }]);
    const unknown = await resolveGoogle(lookup(), "9900000001", query({ countries: ["FR", "XK"], regions: ["Atlantis", "US-CA"], languages: ["zh", "xx"] }));
    expect(unknown.unresolved).toEqual([
      { kind: "country", value: "XK", reason: "Google Ads has no country to target for this code" },
      { kind: "region", value: "US-CA", reason: "its country US is not one of this market's countries" },
      { kind: "region", value: "Atlantis", reason: "Google Ads finds no region named Atlantis in FR, XK" },
      { kind: "language", value: "zh", reason: "Google Ads does not target this language as such: give its regional variant (zh-CN, zh-TW)" },
      { kind: "language", value: "xx", reason: "Google Ads has no language constant for this code" },
    ]);
    expect((await resolveGoogle(lookup(), "9900000001", query({ postalCodes: ["75011", "00000"] }))).unresolved).toEqual([{ kind: "postal_code", value: "00000", reason: "Google Ads has no postal code 00000 in FR" }]);
    expect((await resolveGoogle(lookup(), "9900000001", query({ countries: ["FR", "BE"], postalCodes: ["75011"] }))).unresolved[0].reason).toMatch(/one country/);
  });

  it("bounds its lookups: 25 names per suggestion call, 200 postal codes per query", async () => {
    const call = lookup();
    await resolveGoogle(call, "9900000001", query({ cities: Array.from({ length: 30 }, (_, i) => `City ${i}`), postalCodes: Array.from({ length: 450 }, (_, i) => String(10000 + i)) }));
    const tools = call.mock.calls.map(([n, a]) => n === "google_ads_suggest_geo_targets" ? `suggest:${(a.locationNames as string[]).length}` : /'Postal Code'/.test(String(a.query)) ? "postal" : "gaql");
    expect(tools.filter(t => t.startsWith("suggest"))).toEqual(["suggest:25", "suggest:5"]);
    expect(tools.filter(t => t === "postal")).toHaveLength(3);
  });

  it("declares every kind Google targets, so none is refused without a lookup", () => {
    expect(RESOLVERS.google_ads?.kinds.sort()).toEqual(["city", "country", "language", "postal_code", "region"]);
  });

  it("composes the Search line with the places found, a proposal the Launcher accepts, and blocks an unresolved value by name", async () => {
    const { doc, facts, accounts } = multisources();
    const fr = doc.markets.find(m => m.id === "FR")!;
    doc.markets.push({ ...fr, id: "FR-IDF", label: "Ile-de-France and Lyon", regions: ["FR-IDF"], cities: ["Lyon"], languageTargeting: true, provenance: {} });
    for (const l of doc.lines) if (l.platform === "google_ads") l.marketId = "FR-IDF";
    for (const a of doc.accounts) if (a.platform === "google_ads") a.marketIds = [...new Set([...a.marketIds, "FR-IDF"])];
    await resolvePlaces(lookup(), doc, "2026-11-01T00:00:00Z");
    expect(doc.markets.find(m => m.id === "FR-IDF")!.places!.google_ads).toMatchObject({ unresolved: [], language: { languageConstants: { fr: "languageConstants/1002" } } });
    const t = translate(doc, facts), campaigns = t.campaigns.filter(c => c.platform === "google_ads");
    const c = compose(doc, campaigns, accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
    expect(c.blocked).toEqual([]);
    const p = c.proposals.find(x => x.platforms.includes("google_ads"))!;
    expect(() => validatePlan(planSchema.parse(p.plan) as never)).not.toThrow();
    const target = p.plan.targets.find(x => x.platform === "google_ads")!;
    const search = target.steps.find(x => /^c\d+$/.test(x.id) && (x.arguments.operations as any[])[1].create.advertisingChannelType === "SEARCH")!;
    const criteria = (search.arguments.operations as any[]).filter(o => o.kind === "campaignCriterionOperation").map(o => o.create);
    expect(criteria).toEqual([
      { campaign: "customers/9900000001/campaigns/-2", location: { geoTargetConstant: "geoTargetConstants/20321" } },
      { campaign: "customers/9900000001/campaigns/-2", location: { geoTargetConstant: "geoTargetConstants/1006410" } },
      { campaign: "customers/9900000001/campaigns/-2", language: { languageConstant: "languageConstants/1002" } },
    ]);
    expect(p.plan.requirements!.fields!.filter(f => f.stepId === search.id && /location/.test(f.path)).map(f => f.reason)).toEqual([
      "Market of line fr-gads-search-ao: Ile-de-France,France (FR-IDF).", "Market of line fr-gads-search-ao: Lyon,Auvergne-Rhone-Alpes,France (Lyon)."]);
    const dgCampaign = target.steps.find(x => /^c\d+$/.test(x.id) && (x.arguments.operations as any[])[1].create.advertisingChannelType === "DEMAND_GEN")!;
    const dg = target.steps.find(x => x.id === `${dgCampaign.id}s0`)!;
    expect((dg.arguments.operations as any[]).filter(o => o.create.location).map(o => o.create.location.geoTargetConstant)).toEqual(["geoTargetConstants/20321", "geoTargetConstants/1006410"]);

    doc.markets.find(m => m.id === "FR-IDF")!.cities = ["Atlantis"];
    await resolvePlaces(lookup(), doc);
    const again = compose(doc, translate(doc, facts).campaigns.filter(x => x.platform === "google_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
    const issues = again.blocked.flatMap(b => b.issues).filter(i => i.code === "PLACE_UNRESOLVED");
    expect(issues.map(i => [i.lineId, i.message])).toEqual(expect.arrayContaining([["fr-gads-search-ao", "Google Ads: city Atlantis: Google Ads finds no city named Atlantis in FR."], ["fr-gads-dg-lnch", "Google Ads: city Atlantis: Google Ads finds no city named Atlantis in FR."]]));
  });

  it("keeps the static country path when a market has no places found", () => {
    const { doc, facts, accounts } = multisources();
    const c = compose(doc, translate(doc, facts).campaigns.filter(x => x.platform === "google_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
    const search = c.proposals[0].plan.targets[0].steps.find(x => x.id === "c0")!;
    expect((search.arguments.operations as any[]).find(o => o.create.location).create.location).toEqual({ geoTargetConstant: "geoTargetConstants/2250" });
  });
});
