import { describe, expect, it } from "vitest";
import "../../src/media-plan/places/snapchat";
import { RESOLVERS, resolvePlaces, type PlaceQuery } from "../../src/media-plan/places";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import { translate } from "../../src/media-plan/translate";
import type { PlanDocument } from "../../src/media-plan/document";
import { multisources } from "./multisources";

const ACCOUNT = "f9cd9107-0000-4000-8000-000000000001", LINE = "fr-snap-awa-lnch";
const geo = { lat: 0, lon: 0, continent: { id: "3", name: "eu" } };
const country = (code2: string, name: string, id: string) => ({ sub_request_status: "SUCCESS", country: { ...geo, country: { id, name, code: `${code2}x`, code2 } } });
const region = (cc: string, id: string, code: string, name: string) => ({ sub_request_status: "SUCCESS", region: { ...geo, country: { id: "1", name: cc, code: `${cc}x`, code2: cc }, region: { id, code, name } } });
const postal = (cc: string, postalCode: string) => ({ sub_request_status: "SUCCESS", postal_code: { postalCode, ...geo, country: { id: "1", name: cc, code: `${cc}x`, code2: cc }, region: { id: "10", code: "j", name: "ile-de-france" }, city: { id: "4587", name: "paris" } } });
const LISTS: Record<string, Record<string, unknown>[]> = {
  countries: [country("fr", "france", "73"), country("be", "belgium", "21"), country("lu", "luxembourg", "126"), country("us", "united states", "233"), country("uk", "united kingdom", "232")],
  "regions/fr": [region("fr", "10", "j", "ile-de-france"), region("fr", "11", "b", "brittany")],
  "regions/us": [region("us", "5", "ca", "california"), region("us", "16", "ia", "iowa")],
  "regions/be": [region("be", "30", "wlx", "luxembourg"), region("be", "31", "vbr", "flemish brabant")],
  "regions/lu": [region("lu", "40", "lu", "luxembourg")],
  languages: [{ sub_request_status: "success", languages: { id: "fr", name: "French" } }, { sub_request_status: "success", languages: { id: "nl", name: "Dutch" } }, { sub_request_status: "success", languages: { id: "en", name: "English" } }],
};
const POSTAL = [[postal("fr", "75001"), postal("fr", "75002")], [postal("fr", "75011"), postal("fr", "69001")]];

function snap() {
  const calls: Record<string, any>[] = [];
  const call = async (name: string, args: Record<string, any>) => {
    calls.push({ name, ...args });
    expect(name).toBe("snapchat_get_targeting_options");
    expect(args.adAccountId).toBe(ACCOUNT);
    if (args.category === "postal_codes") {
      const page = Number(args.cursor ?? 0);
      return { structuredContent: { result: { request_status: "SUCCESS", paging: page + 1 < POSTAL.length ? { next_link: `https://adsapi.snapchat.com/v1/targeting/geo/${args.countryCode}/postal_code?limit=1000&cursor=${page + 1}` } : {}, targeting_dimensions: POSTAL[page] } } };
    }
    const rows = LISTS[args.countryCode ? `${args.category}/${args.countryCode}` : args.category] ?? [];
    return { structuredContent: { result: { request_status: "SUCCESS", paging: {}, targeting_dimensions: rows } } };
  };
  return { call, calls };
}
const q = (x: Partial<PlaceQuery>): PlaceQuery => ({ countries: ["FR"], regions: [], cities: [], postalCodes: [], languages: [], ...x });
const resolve = (x: Partial<PlaceQuery>) => { const s = snap(); return RESOLVERS.snapchat_ads!.resolve(s.call, ACCOUNT, q(x)).then(r => ({ ...r, calls: s.calls })); };

describe("Snapchat places", () => {
  it("finds a country and a language in Snap's lists, by its own codes", async () => {
    const r = await resolve({ languages: ["fr"] });
    expect(r).toMatchObject({ geo: { geos: [{ country_code: "fr" }] }, language: { languages: ["fr"] }, unresolved: [] });
    expect(r.calls.map(c => c.category)).toEqual(["countries", "languages"]);
    expect((await resolve({ countries: ["GB"] })).geo).toEqual({ geos: [{ country_code: "uk" }] });
  });

  it("finds a region by its ISO 3166-2 code and by its name, accents aside, and targets it in place of its country", async () => {
    const us = await resolve({ countries: ["US"], regions: ["US-CA", "Iowa"] });
    expect(us).toMatchObject({ geo: { geos: [{ country_code: "us", region_id: ["5", "16"] }] }, unresolved: [] });
    const fr = await resolve({ countries: ["FR", "BE"], regions: ["Ile-de-France"], languages: ["fr"] });
    expect(fr.geo).toEqual({ geos: [{ country_code: "fr", region_id: ["10"] }, { country_code: "be" }] });
  });

  it("names an ambiguous region and every unknown value instead of choosing", async () => {
    const r = await resolve({ countries: ["BE", "LU", "ZZ"], regions: ["Luxembourg", "BE-XXX", "Atlantis", "DE-BY"], languages: ["xx"] });
    expect(r.unresolved).toEqual([
      { kind: "country", value: "ZZ", reason: "not among Snapchat's targetable countries" },
      { kind: "region", value: "Luxembourg", reason: expect.stringMatching(/^2 Snapchat regions match \(luxembourg, BE; luxembourg, LU\): give its ISO code$/) },
      { kind: "region", value: "BE-XXX", reason: "no Snapchat region coded xxx in BE: give its name" },
      { kind: "region", value: "Atlantis", reason: "no Snapchat region of this name in BE, LU, ZZ" },
      { kind: "region", value: "DE-BY", reason: "DE is not a country of this market" },
      { kind: "language", value: "xx", reason: "not among Snapchat's targeting languages" },
    ]);
    expect(r.geo).toEqual({ geos: [{ country_code: "be" }, { country_code: "lu" }] });
  });

  it("finds postal codes through the pages of its one country, and stops once all are found", async () => {
    const both = await resolve({ postalCodes: ["75011", "75002"] });
    expect(both).toMatchObject({ geo: { geos: [{ country_code: "fr", postal_code: ["75002", "75011"] }] }, unresolved: [] });
    expect(both.calls.filter(c => c.category === "postal_codes").map(c => [c.countryCode, c.cursor, c.limit])).toEqual([["fr", undefined, 1000], ["fr", "1", 1000]]);
    const first = await resolve({ postalCodes: ["75001"] });
    expect(first.calls.filter(c => c.category === "postal_codes")).toHaveLength(1);
    expect((await resolve({ postalCodes: ["99999"] })).unresolved).toEqual([{ kind: "postal_code", value: "99999", reason: "not among Snapchat's postal codes for FR" }]);
    expect((await resolve({ countries: ["FR", "BE"], postalCodes: ["75011"], languages: ["fr"] })).unresolved).toEqual([{ kind: "postal_code", value: "75011", reason: expect.stringMatching(/^postal codes belong to one country/) }]);
    const mixed = await resolve({ regions: ["FR-J"], postalCodes: ["75011"] });
    expect(mixed.unresolved).toEqual([{ kind: "postal_code", value: "75011", reason: "this market also names regions: keep its regions or its postal codes" }]);
    expect(mixed.calls.some(c => c.category === "postal_codes")).toBe(false);
  });
});

async function demo(edit: (m: PlanDocument["markets"][number]) => void) {
  const { doc, facts, accounts } = multisources();
  edit(doc.markets.find(m => m.id === "FR")!);
  const s = snap();
  await resolvePlaces(s.call, doc);
  const t = translate(doc, facts);
  const c = compose(doc, t.campaigns.filter(x => x.platform === "snapchat_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
  for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
  return { doc, t, c, calls: s.calls };
}

describe("Snapchat places in a plan", () => {
  it("writes the native geos and language on the squad and binds them for the Launcher", async () => {
    const { doc, c } = await demo(m => { m.regions = ["Ile-de-France"]; m.languageTargeting = true; });
    expect(doc.markets[0].places?.snapchat_ads).toMatchObject({ geo: { geos: [{ country_code: "fr", region_id: ["10"] }] }, language: { languages: ["fr"] }, unresolved: [] });
    expect(c.blocked).toEqual([]);
    const target = c.proposals[0].plan.targets[0], squad = target.steps.find(s => s.tool === "snapchat_create_adsquad")! as { id: string; arguments: Record<string, any> };
    expect(squad.arguments.spec.targeting).toMatchObject({ geos: [{ country_code: "fr", region_id: ["10"] }], demographics: [{ min_age: 25, max_age: 44, languages: ["fr"] }] });
    expect(c.proposals[0].plan.requirements?.fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ stepId: squad.id, path: "/spec/targeting/geos/0/country_code", value: "fr" }),
      expect.objectContaining({ stepId: squad.id, path: "/spec/targeting/geos/0/region_id", value: ["10"] }),
    ]));
  });

  it("blocks the line by the name of what Snap does not list", async () => {
    const { c } = await demo(m => { m.regions = ["Atlantis"]; });
    expect(c.proposals).toEqual([]);
    const issues = c.blocked.flatMap(b => b.issues).filter(i => i.code === "PLACE_UNRESOLVED");
    expect(issues).toEqual([expect.objectContaining({ blocking: true, lineId: LINE, message: expect.stringContaining("region Atlantis: no Snapchat region of this name in FR") })]);
  });

  it("refuses a city by name without asking Snap for it", async () => {
    const { doc, c, calls } = await demo(m => { m.cities = ["Lyon"]; });
    expect(doc.markets[0].places?.snapchat_ads?.unresolved).toEqual([{ kind: "city", value: "Lyon", reason: "not targetable on this platform" }]);
    expect(JSON.stringify(calls)).not.toContain("Lyon");
    expect(c.blocked.flatMap(b => b.issues).map(i => i.code)).toContain("PLACE_UNRESOLVED");
  });

  it("keeps one language required across several countries", async () => {
    const { c } = await demo(m => { m.countries = ["FR", "BE"]; });
    expect(c.blocked.flatMap(b => b.issues).map(i => i.code)).toContain("SNAP_LANGUAGE_REQUIRED");
  });
});
