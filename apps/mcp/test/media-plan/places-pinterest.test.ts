import { describe, expect, it } from "vitest";
import "../../src/media-plan/places/pinterest";
import { RESOLVERS, resolvePlaces, type PlaceQuery } from "../../src/media-plan/places";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import type { PlanDocument } from "../../src/media-plan/document";
import { multisources } from "./multisources";

const ACCOUNT = "549000000001", LINE = "fr-pin-awa-lnch";
const MAPS: Record<string, Record<string, unknown>> = {
  LOCATION: { FR: "France", BE: "Belgium", LU: "Luxembourg", IT: "Italy", US: "United States", "811": "U.S.: Reno", "36101": "Australia: Capital Region" },
  GEO: {
    "547": { country: "US", name: "Toledo" },
    FR: { country: "France", regions: { "FR-IDF": { country: "FR", name: "Ile-de-France" }, "FR-NAQ": { country: "FR", name: "Nouvelle-Aquitaine" } } },
    IT: { country: "Italy", regions: { "IT-23": { country: "IT", name: "Province of valle d'aosta" }, "IT-36": { country: "IT", name: "Friuli Venezia Giulia" } } },
    BE: { country: "Belgium", regions: { "BE-WLX": { country: "BE", name: "Luxembourg" } } },
    LU: { country: "Luxembourg", regions: { "LU-L": { country: "LU", name: "Luxembourg" } } },
    UST: { country: "U.S. Territories", regions: { "US-PR": { country: "UST", name: "Puerto Rico" } } },
  },
  LOCALE: { fr: "French", nl: "Dutch", en: "English" },
};

function pin() {
  const calls: Record<string, any>[] = [];
  const call = async (name: string, args: Record<string, any>) => {
    calls.push({ name, ...args });
    expect(name).toBe("pinterest_get_targeting_options");
    expect(args.adAccountId).toBe(ACCOUNT);
    const endpoint = `/resources/targeting/${args.targetingType}`;
    return { structuredContent: { result: { source: "pinterest_ads", apiVersion: "v5", readOnly: true, endpoint, targetingType: args.targetingType, rows: [MAPS[args.targetingType]], rowCount: 1 } } };
  };
  return { call, calls };
}
const q = (x: Partial<PlaceQuery>): PlaceQuery => ({ countries: ["FR"], regions: [], cities: [], postalCodes: [], languages: [], ...x });
const resolve = (x: Partial<PlaceQuery>) => { const s = pin(); return RESOLVERS.pinterest_ads!.resolve(s.call, ACCOUNT, q(x)).then(r => ({ ...r, calls: s.calls })); };

describe("Pinterest places", () => {
  it("finds countries in LOCATION and a language in LOCALE", async () => {
    const r = await resolve({ countries: ["FR", "BE"], languages: ["fr"] });
    expect(r).toMatchObject({ geo: { LOCATION: ["FR", "BE"] }, language: { LOCALE: ["fr"] }, unresolved: [] });
    expect(r.calls.map(c => c.targetingType)).toEqual(["LOCATION", "LOCALE"]);
  });

  it("finds a region by its ISO 3166-2 code and by its name, and targets it in GEO in place of its country", async () => {
    const r = await resolve({ countries: ["IT", "FR", "BE"], regions: ["IT-36", "Valle d'Aosta", "ile de france"] });
    expect(r).toMatchObject({ geo: { LOCATION: ["BE"], GEO: ["IT-36", "IT-23", "FR-IDF"] }, unresolved: [] });
  });

  it("names an ambiguous region and every unknown value instead of choosing", async () => {
    const r = await resolve({ countries: ["BE", "LU", "ZZ"], regions: ["Luxembourg", "BE-XXX", "Atlantis", "DE-BY"], languages: ["xx"] });
    expect(r.unresolved).toEqual([
      { kind: "country", value: "ZZ", reason: "not among Pinterest's targetable countries" },
      { kind: "region", value: "Luxembourg", reason: "2 Pinterest regions match (Luxembourg, BE-WLX; Luxembourg, LU-L): give its ISO code" },
      { kind: "region", value: "BE-XXX", reason: "no Pinterest region coded BE-XXX: give its name" },
      { kind: "region", value: "Atlantis", reason: "no Pinterest region of this name in BE, LU, ZZ" },
      { kind: "region", value: "DE-BY", reason: "DE is not a country of this market" },
      { kind: "language", value: "xx", reason: "not among Pinterest's targeting languages" },
    ]);
    expect(r.geo).toEqual({ LOCATION: ["BE", "LU"] });
  });

  it("refuses each postal code by name, since no Pinterest lookup lists them", async () => {
    const r = await resolve({ postalCodes: ["75011", "75002"] });
    expect(r.unresolved).toEqual(["75011", "75002"].map(value => ({ kind: "postal_code", value, reason: expect.stringMatching(/^Pinterest takes postal codes, but its targeting lookup lists none/) })));
    expect(r.calls.map(c => c.targetingType)).toEqual(["LOCATION"]);
  });
});

async function demo(edit: (m: PlanDocument["markets"][number]) => void) {
  const { doc, facts, accounts } = multisources();
  edit(doc.markets.find(m => m.id === "FR")!);
  const s = pin();
  await resolvePlaces(s.call, doc);
  const t = translate(doc, facts);
  const c = compose(doc, t.campaigns.filter(x => x.platform === "pinterest_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
  for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
  return { doc, t, c, calls: s.calls };
}

describe("Pinterest places in a plan", () => {
  it("writes GEO and LOCALE on the ad group in place of LOCATION and binds them for the Launcher", async () => {
    const { doc, c } = await demo(m => { m.regions = ["FR-IDF"]; m.languageTargeting = true; });
    expect(doc.markets[0].places?.pinterest_ads).toMatchObject({ geo: { GEO: ["FR-IDF"] }, language: { LOCALE: ["fr"] }, unresolved: [] });
    expect(c.blocked).toEqual([]);
    const group = c.proposals[0].plan.targets[0].steps.find(s => s.tool === "pinterest_create_adgroup")! as { id: string; arguments: Record<string, any> };
    expect(group.arguments.configuration.targeting_spec).toEqual({ GEO: ["FR-IDF"], LOCALE: ["fr"], MINIMUM_AGE: "25", MAXIMUM_AGE: "65+" });
    const fields = c.proposals[0].plan.requirements?.fields ?? [];
    expect(fields).toEqual(expect.arrayContaining([expect.objectContaining({ stepId: group.id, path: "/configuration/targeting_spec/GEO", value: ["FR-IDF"] })]));
    expect(fields.some(f => f.stepId === group.id && f.path.endsWith("/LOCATION"))).toBe(false);
  });

  it("keeps LOCATION for a market of countries only, now checked against Pinterest's list", async () => {
    const { c, calls } = await demo(() => {});
    const group = c.proposals[0].plan.targets[0].steps.find(s => s.tool === "pinterest_create_adgroup")! as { arguments: Record<string, any> };
    expect(group.arguments.configuration.targeting_spec).toMatchObject({ LOCATION: ["FR"] });
    expect(calls.map(x => x.targetingType)).toEqual(["LOCATION"]);
  });

  it("blocks the line by the name of what Pinterest does not list", async () => {
    const { c } = await demo(m => { m.postalCodes = ["75011"]; });
    expect(c.proposals).toEqual([]);
    expect(c.blocked.flatMap(b => b.issues).filter(i => i.code === "PLACE_UNRESOLVED")).toEqual([expect.objectContaining({ blocking: true, lineId: LINE, message: expect.stringContaining("postal code 75011: Pinterest takes postal codes") })]);
  });

  it("refuses a city by name without asking Pinterest for it", async () => {
    const { doc, calls } = await demo(m => { m.cities = ["Lyon"]; });
    expect(doc.markets[0].places?.pinterest_ads?.unresolved).toEqual([{ kind: "city", value: "Lyon", reason: "not targetable on this platform" }]);
    expect(JSON.stringify(calls)).not.toContain("Lyon");
  });
});
