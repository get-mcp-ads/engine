import { describe, expect, it, vi } from "vitest";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { validateNative } from "../../src/sources/reddit_ads/validation";
import { compose } from "../../src/media-plan/compose";
import type { PlanDocument } from "../../src/media-plan/document";
import { resolvePlaces } from "../../src/media-plan/places";
import { resolveReddit } from "../../src/media-plan/places/reddit";
import { translate } from "../../src/media-plan/translate";
import { multisources } from "./multisources";

const geo = (id: string, name: string, country: string, over: { city?: string; region?: string; dma?: number; postal_code?: string } = {}) => ({ id, name, country, city: "", region: "", dma: 0, postal_code: "", ...over });
const ALL = [
  geo("FR", "France", "FR"), geo("DE", "Germany", "DE"), geo("US", "United States ", "US"),
  geo("FR-IDF", "Ile-de-France, FR", "FR", { region: "IDF" }), geo("FR-IDF-75", "Paris, FR", "FR", { region: "IDF-75" }), geo("FR-ARA", "Auvergne-Rhone-Alpes, FR", "FR", { region: "ARA" }),
  geo("US-CA", "California", "US", { region: "CA" }), geo("US-NY", "New York", "US", { region: "NY" }),
  geo("501", "New York, NY", "US", { region: "NY", dma: 501 }), geo("803", "Los Angeles, CA", "US", { region: "CA", dma: 803 }),
  geo("US:5327098", "Beaumont, California, US", "US", { city: "Beaumont", region: "CA" }),
];
const FR = [geo("FR", "France", "FR"), geo("FR-IDF", "Ile-de-France, FR", "FR", { region: "IDF" }), geo("FR-75011", "France 75011", "FR", { postal_code: "75011" }), geo("FR-92100", "France 92100", "FR", { postal_code: "92100" })];
const LANGUAGES = "AR ZH CS DA NL EN FI FR DE EL HU IT JA KO NO PL PT RO ES SV VI".split(" ").map(code => ({ code, name: code }));
const ok = (body: unknown) => ({ content: [{ type: "text", text: JSON.stringify(body) }] });
function redditCall() {
  return vi.fn(async (name: string, a: Record<string, any>) => {
    expect(name).toBe("reddit_get_targeting_options");
    expect(a.adAccountId).toBe("a2_demoacct01");
    if (a.kind === "languages") return ok({ data: LANGUAGES, pagination: { previous_url: null, next_url: null } });
    return ok({ data: a.country === "FR" ? FR : a.country ? [] : ALL });
  });
}
const q = (over: Partial<Parameters<typeof resolveReddit>[2]>) => ({ countries: ["FR"], regions: [], cities: [], postalCodes: [], languages: [], ...over });

async function placed(edit: (m: PlanDocument["markets"][number]) => void, call = redditCall()) {
  const { doc, facts, accounts } = multisources();
  edit(doc.markets.find(m => m.id === "FR")!);
  await resolvePlaces(call, doc);
  const t = translate(doc, facts);
  const c = compose(doc, t.campaigns.filter(x => x.platform === "reddit_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
  for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
  return { doc, c, call };
}

describe("Reddit places of a media plan", () => {
  it("finds a country, regions by ISO code and by name, a postal code and a language, in Reddit's own ids", async () => {
    const call = redditCall();
    const r = await resolveReddit(call, "a2_demoacct01", q({ countries: ["FR", "DE"], regions: ["FR-IDF", "FR-75", "auvergne rhone alpes"], postalCodes: [], languages: ["fr", "en"] }));
    expect(r.unresolved).toEqual([]);
    expect(r.geo).toEqual({ geolocations: ["DE", "FR-IDF", "FR-IDF-75", "FR-ARA"] });
    expect(r.language).toEqual({ languages: ["FR", "EN"] });
    expect(call.mock.calls.map(([, a]) => [a.kind, a.country ?? null])).toEqual([["geolocations", null], ["languages", null]]);
    const postal = await resolveReddit(redditCall(), "a2_demoacct01", q({ postalCodes: ["75011", "92 100"] }));
    expect(postal).toEqual({ geo: { geolocations: ["FR-75011", "FR-92100"] }, unresolved: [] });
  });

  it("finds a city and a metro in the US, and names an ambiguous place and an unknown one", async () => {
    const r = await resolveReddit(redditCall(), "a2_demoacct01", q({ countries: ["US"], regions: ["Los Angeles", "New York", "US-TX"], cities: ["Beaumont", "Springfield"] }));
    expect(r.geo).toEqual({ geolocations: ["803", "US:5327098"] });
    expect(r.unresolved).toEqual([
      { kind: "region", value: "New York", reason: "2 places match on Reddit (New York (region US-NY), New York, NY (metro 501)): give the exact one" },
      { kind: "region", value: "US-TX", reason: "Reddit lists no region coded US-TX" },
      { kind: "city", value: "Springfield", reason: "Reddit's geolocation list names no city Springfield in US: target its region or metro instead" },
    ]);
    const other = await resolveReddit(redditCall(), "a2_demoacct01", q({ countries: ["FR", "XK"], regions: ["US-CA"], postalCodes: ["75011"], languages: ["tr"] }));
    expect(other.unresolved).toEqual([
      { kind: "country", value: "XK", reason: "Reddit lists no such country" },
      { kind: "region", value: "US-CA", reason: "not in this market's countries (FR, XK)" },
      { kind: "postal_code", value: "75011", reason: "postal codes belong to one country, and this market has FR, XK: give each country its own market" },
      { kind: "language", value: "tr", reason: `Reddit targets ${LANGUAGES.map(l => l.code).join(", ")} only` },
    ]);
  });

  it("composes the ad group on Reddit's geolocations and the line's language, in the pinned write schema", async () => {
    const { c } = await placed(m => { m.postalCodes = ["75011", "92100"]; m.languageTargeting = true; });
    expect(c.blocked).toEqual([]);
    const target = c.proposals[0].plan.targets[0], group = target.steps.find(s => s.tool === "reddit_create_ad_group")!;
    const data = (group.arguments as any).data;
    expect(data.targeting).toEqual({ geolocations: ["FR-75011", "FR-92100"], platforms: ["ALL"], expand_targeting: false, languages: ["FR"] });
    expect(() => validateNative("ad_group_create", { ...data, campaign_id: "1" })).not.toThrow();
    expect(c.proposals[0].plan.requirements?.fields).toEqual(expect.arrayContaining([expect.objectContaining({ stepId: group.id, path: "/data/targeting/geolocations", value: ["FR-75011", "FR-92100"] })]));
    expect(c.proposals[0].plan.provenance?.[`${target.id}/${group.id}/data/targeting/geolocations`]?.reference).toContain("reddit_get_targeting_options");
  });

  it("blocks the line by the name of what Reddit could not find", async () => {
    const { c } = await placed(m => { m.regions = ["Atlantis"]; });
    expect(c.blocked.flatMap(b => b.issues)).toEqual([expect.objectContaining({ code: "PLACE_UNRESOLVED", lineId: "fr-rdt-tra-lnch", message: expect.stringContaining("region Atlantis: Reddit lists no region or metro named Atlantis in FR") })]);
  });

  it("keeps the static path when the plan has no places", async () => {
    const { doc, facts, accounts } = multisources();
    const t = translate(doc, facts);
    const c = compose(doc, t.campaigns.filter(x => x.platform === "reddit_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
    expect((c.proposals[0].plan.targets[0].steps.find(s => s.tool === "reddit_create_ad_group")!.arguments as any).data.targeting.geolocations).toEqual(["FR"]);
  });
});
