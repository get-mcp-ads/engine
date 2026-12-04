import { describe, expect, it, vi } from "vitest";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import type { PlanDocument } from "../../src/media-plan/document";
import { resolvePlaces } from "../../src/media-plan/places";
import { resolveX } from "../../src/media-plan/places/x";
import { translate } from "../../src/media-plan/translate";
import { multisources } from "./multisources";

const row = (location_type: string, name: string, targeting_value: string, country_code = "FR") => ({ country_code, location_type, name, targeting_type: "LOCATION", targeting_value });
const REGIONS = [[row("REGIONS", "Bas-Rhin / Lower Rhine, FR", "5d335531ff0b426b"), row("REGIONS", "Ile-de-France / Ile-de-France, FR", "f9c4cad0af2337fa")], [row("REGIONS", "Paris, FR", "3102b24b5af90698")]];
const CITIES: Record<string, ReturnType<typeof row>[]> = {
  lyon: [row("CITIES", "Lyon, Lyon, Rhone, Rhone-Alpes, France", "179b8df9e368044d"), row("CITIES", "Villeurbanne, Lyon, Rhone, Rhone-Alpes, France", "2614435bf3fcf060")],
  valence: [row("CITIES", "Valence, Valence, Drome, Rhone-Alpes, France", "a1"), row("CITIES", "Valence, Castelsarrasin, Occitania, France", "a2")],
};
const POSTAL: Record<string, ReturnType<typeof row>[]> = {
  "75011": [row("POSTAL_CODES", "11th Arrondissement Paris, Paris, Paris, Paris, Ile-de-France, France", "72dd0bef26bd213a")],
  "7500": [row("POSTAL_CODES", "75009, Paris, Paris, Paris, Ile-de-France, France", "698f55554d5def73"), row("POSTAL_CODES", "75001, Paris, Paris, Paris, Ile-de-France, France", "0a41e2a98e15699c")],
};
const ok = (data: unknown, next_cursor: string | null = null) => ({ content: [{ type: "text", text: JSON.stringify({ data, next_cursor, request: { params: {} } }) }] });
function xCall() {
  return vi.fn(async (name: string, a: Record<string, any>) => {
    expect(name).toBe("x_ads_search_targeting_locations");
    if (a.location_type === "COUNTRIES") return ok(a.country_code === "FR" ? [row("COUNTRIES", "France", "f3bfc7dcc928977f")] : []);
    if (a.location_type === "REGIONS") return a.cursor === "p2" ? ok(REGIONS[1]) : ok(REGIONS[0], "p2");
    if (a.location_type === "METROS") return ok([]);
    if (a.location_type === "CITIES") return ok(CITIES[String(a.q).toLowerCase()] ?? []);
    return ok(POSTAL[String(a.q)] ?? []);
  });
}
const q = (over: Partial<Parameters<typeof resolveX>[2]>) => ({ countries: ["FR"], regions: [], cities: [], postalCodes: [], languages: [], ...over });

async function placed(edit: (m: PlanDocument["markets"][number]) => void, call = xCall()) {
  const { doc, facts, accounts } = multisources();
  edit(doc.markets.find(m => m.id === "FR")!);
  await resolvePlaces(call, doc);
  const t = translate(doc, facts);
  const c = compose(doc, t.campaigns.filter(x => x.platform === "x_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
  for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
  return { doc, c, call };
}

describe("X places of a media plan", () => {
  it("finds a country, regions by name across pages, a city, a postal code and a language", async () => {
    const call = xCall();
    const r = await resolveX(call, "9xdemo1abcd", q({ regions: ["Ile-de-France", "paris"], cities: ["Lyon"], postalCodes: ["75011"], languages: ["fr"] }));
    expect(r.unresolved).toEqual([]);
    expect(r.geo).toEqual({ criteria: [
      { targeting_type: "LOCATION", targeting_value: "f9c4cad0af2337fa", name: "Ile-de-France / Ile-de-France, FR" },
      { targeting_type: "LOCATION", targeting_value: "3102b24b5af90698", name: "Paris, FR" },
      { targeting_type: "LOCATION", targeting_value: "179b8df9e368044d", name: "Lyon, Lyon, Rhone, Rhone-Alpes, France" },
      { targeting_type: "LOCATION", targeting_value: "72dd0bef26bd213a", name: "11th Arrondissement Paris, Paris, Paris, Paris, Ile-de-France, France" },
    ] });
    expect(r.language).toEqual({ criteria: [{ targeting_type: "LANGUAGE", targeting_value: "fr" }] });
    expect(call.mock.calls.filter(([, a]) => a.location_type === "REGIONS").map(([, a]) => a.cursor ?? null)).toEqual([null, "p2"]);
  });

  it("targets the whole country when the market names nothing inside it", async () => {
    expect(await resolveX(xCall(), "9xdemo1abcd", q({}))).toEqual({ geo: { criteria: [{ targeting_type: "LOCATION", targeting_value: "f3bfc7dcc928977f", name: "France" }] }, unresolved: [] });
  });

  it("names what it cannot pick: an ISO code, an ambiguous city, a prefix, an unknown region and country", async () => {
    const r = await resolveX(xCall(), "9xdemo1abcd", q({ countries: ["FR", "ZZ"], regions: ["FR-IDF", "Atlantis"], cities: ["Valence"] }));
    expect(r.unresolved).toEqual([
      { kind: "country", value: "ZZ", reason: "X lists no such country" },
      { kind: "region", value: "FR-IDF", reason: "X names regions, not ISO codes: write the region's name" },
      { kind: "region", value: "Atlantis", reason: "X lists no region or metro named Atlantis in FR, ZZ" },
      { kind: "city", value: "Valence", reason: "2 X locations match (Valence, Valence, Drome, Rhone-Alpes, France; Valence, Castelsarrasin, Occitania, France): give the exact one" },
    ]);
    const prefix = await resolveX(xCall(), "9xdemo1abcd", q({ postalCodes: ["7500"] }));
    expect(prefix.unresolved).toEqual([{ kind: "postal_code", value: "7500", reason: "2 X postal codes start with 7500 in FR and none is named by it" }]);
    const two = await resolveX(xCall(), "9xdemo1abcd", q({ countries: ["FR", "BE"], postalCodes: ["75011"] }));
    expect(two.unresolved.find(u => u.kind === "postal_code")?.reason).toMatch(/^postal codes belong to one country, and this market has FR, BE/);
  });

  it("composes line items whose location and language criteria are X's own, and the proposal passes the Launcher", async () => {
    const { c } = await placed(m => { m.regions = ["Ile-de-France"]; m.cities = ["Lyon"]; m.languageTargeting = true; });
    expect(c.blocked).toEqual([]);
    const steps = c.proposals[0].plan.targets[0].steps.filter(s => s.tool === "x_ads_add_targeting_criterion").map(s => s.arguments as Record<string, unknown>);
    expect(steps.filter(a => a.targeting_type !== "AGE").map(a => [a.targeting_type, a.targeting_value, a.operator_type])).toEqual([
      ["LOCATION", "f9c4cad0af2337fa", "EQ"], ["LOCATION", "179b8df9e368044d", "EQ"], ["LANGUAGE", "fr", "EQ"],
    ]);
    const fields = c.proposals[0].plan.requirements?.fields ?? [];
    expect(fields.map(f => f.value)).toEqual(expect.arrayContaining(["f9c4cad0af2337fa", "179b8df9e368044d", "fr"]));
  });

  it("blocks the line by the name of what X could not find", async () => {
    const { c } = await placed(m => { m.regions = ["Atlantis"]; });
    const issues = c.blocked.flatMap(b => b.issues);
    expect(issues).toEqual([expect.objectContaining({ code: "PLACE_UNRESOLVED", blocking: true, lineId: "fr-x-tra-lnch", message: expect.stringContaining("region Atlantis: X lists no region or metro named Atlantis in FR") })]);
  });

  it("looks up no language: X takes the ISO 639-1 code itself", async () => {
    const call = xCall();
    await resolveX(call, "9xdemo1abcd", q({ languages: ["fr", "nl-BE", "French"] })).then(r => {
      expect(r.language).toEqual({ criteria: [{ targeting_type: "LANGUAGE", targeting_value: "fr" }, { targeting_type: "LANGUAGE", targeting_value: "nl" }] });
      expect(r.unresolved).toEqual([{ kind: "language", value: "French", reason: "X targets languages by their ISO 639-1 code" }]);
    });
    expect(call.mock.calls.every(([, a]) => a.location_type === "COUNTRIES")).toBe(true);
  });
});
