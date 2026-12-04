import { describe, expect, it, vi } from "vitest";
import { gzipSync, strToU8 } from "fflate";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import { RESOLVERS, resolvePlaces, type PlaceQuery } from "../../src/media-plan/places";
import { adLanguages, resolveMicrosoft } from "../../src/media-plan/places/microsoft";
import { searchLocations, type LocationQuery } from "../../src/sources/bing_ads/locations";
import schema from "../../src/sources/bing_ads/schema.json";
import { multisources } from "./multisources";

const CSV = ["Location Id,Bing Display Name,Location Type,Replaces,Status,AdWords Location Id",
  "66,France,Country,,Active,2250", "190000,United States,Country,,Active,2840", "60,Belgium,Country,,Active,2056",
  "1001,Ile-de-France|France,State,,Active,20321", "1002,Lyon|Auvergne-Rhone-Alpes|France,City,,Active,1006410",
  "1003,75011|Paris|Ile-de-France|France,PostalCode,,Active,9056135", "2001,California|United States,State,,Active,21137",
  "2002,Springfield|Missouri|United States,City,,Active,1020610", "2003,Springfield|Massachusetts|United States,City,,Active,1018421",
  "2005,Victoria|Texas|United States,City,,Active,"].join("\n");
const out = (payload: unknown) => ({ content: [{ type: "text", text: JSON.stringify(payload) }] });
function lookup() {
  return vi.fn(async (name: string, args: Record<string, any>) => {
    if (name === "bing_get_write_schema") return out({ checkedAt: schema.checkedAt, ...schema.entities.campaign, writes: "preview first" });
    if (name !== "bing_search_locations") throw new Error(`unexpected ${name}`);
    const found = await searchLocations("https://bingadsappsstorageprod.blob.core.windows.net/geolocationscsv/2.0/compressed/en/GeoLocations.csv", args.countries, args.places as LocationQuery[], async () => new Response(gzipSync(strToU8(CSV))));
    return out({ dataKind: "microsoft_locations", fileLastModified: "2026-03-31T00:52:58Z", ...found, readOnly: true });
  });
}
const query = (q: Partial<PlaceQuery>): PlaceQuery => ({ countries: ["FR"], regions: [], cities: [], postalCodes: [], languages: [], ...q });
const ids = (r: { geo: Record<string, unknown> }) => (r.geo.criteria as { LocationId: string }[]).map(c => c.LocationId);

describe("Microsoft Advertising places", () => {
  it("reads Microsoft's ad languages from the pinned campaign schema", () => {
    const list = adLanguages(schema.entities.campaign);
    expect(list).toContain("French");
    expect(list).toContain("TraditionalChinese");
    expect(list).toHaveLength(27);
  });

  it("finds a country, a region by name, a city, a postal code and a language, in one file read", async () => {
    const call = lookup();
    const r = await resolveMicrosoft(call, "180000001", query({ regions: ["Ile-de-France"], cities: ["Lyon"], postalCodes: ["75011"], languages: ["fr", "zh-Hant", "nb"] }));
    expect(r.unresolved).toEqual([]);
    expect(r.geo).toEqual({ criteria: ["1001", "1002", "1003"].map(LocationId => ({ Type: "LocationCriterion", LocationId })), labels: ["Ile-de-France, France (Ile-de-France)", "Lyon, Auvergne-Rhone-Alpes, France (Lyon)", "75011, Paris, Ile-de-France, France (75011)"] });
    expect(r.language).toEqual({ Languages: { fr: "French", "zh-Hant": "TraditionalChinese", nb: "Norwegian" } });
    expect(call.mock.calls.map(([n]) => n)).toEqual(["bing_search_locations", "bing_get_write_schema"]);
    expect(call.mock.calls[0][1]).toEqual({ accountId: "180000001", countries: ["FR"], places: [{ kind: "region", name: "Ile-de-France", countryCode: "FR" }, { kind: "city", name: "Lyon", countryCode: "FR" }, { kind: "postal_code", name: "75011", countryCode: "FR" }] });
  });

  it("targets every country the file names, and keeps a country whole beside another's city", async () => {
    expect(ids(await resolveMicrosoft(lookup(), "180000001", query({ countries: ["US", "BE"] })))).toEqual(["190000", "60"]);
    expect(ids(await resolveMicrosoft(lookup(), "180000001", query({ countries: ["FR", "BE"], cities: ["Lyon"] })))).toEqual(["60", "1002"]);
    expect(ids(await resolveMicrosoft(lookup(), "180000001", query({ countries: ["US"], regions: ["California"], cities: ["Springfield, Missouri"] })))).toEqual(["2001", "2002"]);
  });

  it("refuses an ambiguous name, an ISO region code and unknown values by name", async () => {
    const r = await resolveMicrosoft(lookup(), "180000001", query({ countries: ["US", "DE"], regions: ["US-CA"], cities: ["Springfield", "Atlantis"], languages: ["ja", "xx"] }));
    expect(r.unresolved).toEqual([
      { kind: "region", value: "US-CA", reason: "Microsoft names regions without ISO 3166-2 codes: write the region's English name (for example California)" },
      { kind: "country", value: "DE", reason: "Microsoft's location file has no country under this code's name" },
      { kind: "city", value: "Springfield", reason: '2 Microsoft cities named Springfield (Missouri, United States; Massachusetts, United States): write it with its region, as in "Springfield, Missouri"' },
      { kind: "city", value: "Atlantis", reason: "Microsoft's location file has no city Atlantis in US, DE" },
      { kind: "language", value: "xx", reason: expect.stringMatching(/^Microsoft Search ads are written in Albanian, Bulgarian/) },
    ]);
    expect(r.language).toEqual({ Languages: { ja: "Japanese" } });
    expect((await resolveMicrosoft(lookup(), "180000001", query({ countries: ["FR", "BE"], postalCodes: ["75011"] }))).unresolved[0]).toMatchObject({ kind: "postal_code", reason: expect.stringMatching(/one country/) });
  });

  it("declares every kind Microsoft targets, so none is refused without a lookup", () => {
    expect(RESOLVERS.bing_ads?.kinds.sort()).toEqual(["city", "country", "language", "postal_code", "region"]);
  });

  it("composes the Search line on the places found, a proposal the Launcher accepts, and blocks an unresolved value by name", async () => {
    const { doc, facts, accounts } = multisources();
    const fr = doc.markets.find(m => m.id === "FR")!;
    doc.markets.push({ ...fr, id: "FR-IDF", label: "Ile-de-France and Lyon", regions: ["Ile-de-France"], cities: ["Lyon"], languageTargeting: true, provenance: {} });
    for (const l of doc.lines) if (l.platform === "bing_ads") l.marketId = "FR-IDF";
    for (const a of doc.accounts) if (a.platform === "bing_ads") a.marketIds = [...new Set([...a.marketIds, "FR-IDF"])];
    await resolvePlaces(lookup(), doc, "2026-11-01T00:00:00Z");
    const make = () => compose(doc, translate(doc, facts).campaigns.filter(c => c.platform === "bing_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
    const c = make();
    expect(c.blocked).toEqual([]);
    const [p] = c.proposals;
    validatePlan(planSchema.parse(p.plan) as never);
    const steps = Object.fromEntries(p.plan.targets[0].steps.map(x => [x.id, x]));
    expect(steps.c0.arguments.data).toMatchObject({ Languages: ["French"] });
    expect(steps.c0geo.arguments).toMatchObject({ criterionType: "Targets", data: ["1001", "1002"].map(LocationId => ({ Type: "BiddableCampaignCriterion", Criterion: { Type: "LocationCriterion", LocationId }, CriterionBid: { Type: "BidMultiplier", Multiplier: 0 } })) });
    expect(p.plan.requirements!.fields!.filter(f => f.stepId === "c0geo").map(f => [f.path, f.value, f.reason])).toEqual([
      ["/data/0/Criterion/LocationId", "1001", "Market of line fr-msa-search-ao (Ile-de-France, France (Ile-de-France))."],
      ["/data/1/Criterion/LocationId", "1002", "Market of line fr-msa-search-ao (Lyon, Auvergne-Rhone-Alpes, France (Lyon))."]]);

    doc.markets.find(m => m.id === "FR-IDF")!.cities = ["Springfield"];
    doc.markets.find(m => m.id === "FR-IDF")!.countries = ["US"];
    await resolvePlaces(lookup(), doc);
    const issues = make().blocked.flatMap(b => b.issues).filter(i => i.code === "PLACE_UNRESOLVED");
    expect(doc.markets.find(m => m.id === "FR-IDF")!.places!.bing_ads.unresolved.map(u => u.value)).toEqual(["Ile-de-France", "Springfield"]);
    expect(issues.map(i => [i.lineId, i.message])).toEqual([["fr-msa-search-ao", "Microsoft Advertising: region Ile-de-France: Microsoft's location file has no region Ile-de-France in US; city Springfield: 2 Microsoft cities named Springfield (Missouri, United States; Massachusetts, United States): write it with its region, as in \"Springfield, Missouri\"."]]);
  });

  it("keeps France's static ID when a market has no places found", () => {
    const { doc, facts, accounts } = multisources();
    const c = compose(doc, translate(doc, facts).campaigns.filter(x => x.platform === "bing_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
    expect(c.proposals[0].plan.targets[0].steps.find(x => x.id === "c0geo")!.arguments.data).toMatchObject({ Criterion: { LocationId: "66" } });
  });
});
