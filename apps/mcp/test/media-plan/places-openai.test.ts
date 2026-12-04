import { describe, expect, it, vi } from "vitest";
import { planSchema } from "../../src/launcher/schema";
import { validatePlan } from "./accept";
import { compose } from "../../src/media-plan/compose";
import type { PlanDocument } from "../../src/media-plan/document";
import { resolvePlaces } from "../../src/media-plan/places";
import { resolveOpenAI } from "../../src/media-plan/places/openai";
import { translate } from "../../src/media-plan/translate";
import { multisources } from "./multisources";

const ACCOUNT = "adacct_000000000000000000000000000000a1";
const country = (id: string, name: string, country_code: string) => ({ id, type: "country", canonical_name: name, country_code, name, parent_country: null, parent_id: null, region_code: null });
const region = (id: string, name: string, cn: string, country_code: string, region_code: string) => ({ id, type: "region", canonical_name: `${name}, ${cn}`, country_code, name, parent_country: cn, parent_id: null, region_code });
const market = (id: string, name: string) => ({ id, type: "market", canonical_name: `${name}, United States`, country_code: "US", name, parent_country: "United States", parent_id: null });
const postal = (id: string, name: string, place: string, country_code: string, region_code = name.replace(/[\s-]/g, "")) => ({ id, type: "postal_code", canonical_name: `${name}, ${place}`, country_code, name, parent_country: place, parent_id: null, region_code });
const IDF = region("2000424", "Ile-de-France", "France", "FR", "FR-IDF"), CA = region("2000043", "California", "United States", "US", "US-CA");
const RESULTS: Record<string, unknown[]> = {
  France: [country("1000074", "France", "FR"), region("2000420", "Bretagne", "France", "FR", "FR-BRE"), IDF],
  "United States": [country("1000233", "United States", "US"), CA],
  Australia: [country("1000013", "Australia", "AU")], Sweden: [country("1000206", "Sweden", "SE")],
  "Ile-de-France": [IDF], "FR-IDF": [IDF], California: [CA, region("2000191", "Baja California", "Mexico", "MX", "MX-BCN")], "US-CA": [CA, region("2001891", "Cuscatlán", "El Salvador", "SV", "SV-CU")],
  "75011": [postal("10027970", "75011", "Paunkula, Estonia", "EE"), postal("10049487", "75011", "Paris, France", "FR"), postal("10058047", "75011", "Accettura, Italy", "IT"), postal("9075011", "75011", "Carrollton, Texas, United States", "US"), postal("10086702", "75-011", "Koszalin, Poland", "PL"), postal("10144456", "750 11", "Uppsala, Sweden", "SE")],
  "750 11": [postal("10144456", "750 11", "Uppsala, Sweden", "SE")],
  Victoria: [region("2000006", "Victoria", "Australia", "AU", "AU-VIC"), market("3000103", "Victoria")],
  "Los Angeles": [market("3000192", "Los Angeles"), postal("9090001", "90001", "Los Angeles, California, United States", "US")],
};
const ok = (body: unknown) => ({ content: [{ type: "text", text: JSON.stringify(body) }] });
function openaiCall() {
  return vi.fn(async (name: string, a: Record<string, any>) => {
    expect(name).toBe("openai_ads_search_locations");
    expect(a.adAccountId).toBe(ACCOUNT);
    expect(a.query.limit).toBe(100);
    const results = Object.entries(RESULTS).find(([k]) => k.toLowerCase() === String(a.query.q).toLowerCase())?.[1] ?? [];
    return ok({ count: results.length, query: a.query.q, results });
  });
}
const q = (over: Partial<Parameters<typeof resolveOpenAI>[2]>) => ({ countries: ["FR"], regions: [], cities: [], postalCodes: [], languages: [], ...over });
const asked = (call: ReturnType<typeof openaiCall>) => call.mock.calls.map(([, a]) => a.query.q);

async function placed(edit: (m: PlanDocument["markets"][number]) => void, call = openaiCall()) {
  const { doc, facts, accounts } = multisources();
  edit(doc.markets.find(m => m.id === "FR")!);
  await resolvePlaces(call, doc);
  const t = translate(doc, facts);
  const c = compose(doc, t.campaigns.filter(x => x.platform === "openai_ads"), accounts, { planId: "00000000-0000-4000-8000-000000000001", version: 1, name: doc.frame.name });
  for (const p of c.proposals) validatePlan(planSchema.parse(p.plan) as never);
  return { doc, c, call };
}

describe("ChatGPT Ads places of a media plan", () => {
  it("finds a country, regions by ISO code and by name and a postal code, as ChatGPT Ads names them", async () => {
    const call = openaiCall();
    const r = await resolveOpenAI(call, ACCOUNT, q({ countries: ["FR", "US"], regions: ["FR-IDF", "california"], postalCodes: [] }));
    expect(r.unresolved).toEqual([]);
    expect(r.geo).toEqual({ locations: { include: [
      { id: "2000424", type: "region", name: "Ile-de-France", country_code: "FR", region_code: "FR-IDF" },
      { id: "2000043", type: "region", name: "California", country_code: "US", region_code: "US-CA" },
    ] } });
    expect(asked(call)).toEqual(["France", "United States", "FR-IDF", "california"]);
    const fr = await resolveOpenAI(openaiCall(), ACCOUNT, q({ postalCodes: ["75011"] }));
    expect(fr).toEqual({ geo: { locations: { include: [{ id: "10049487", type: "postal_code", name: "75011", country_code: "FR", region_code: "75011" }] } }, unresolved: [] });
    const se = await resolveOpenAI(openaiCall(), ACCOUNT, q({ countries: ["SE"], postalCodes: ["750 11"] }));
    expect(se.unresolved).toEqual([]);
    expect(se.geo).toEqual({ locations: { include: [{ id: "10144456", type: "postal_code", name: "750 11", country_code: "SE", region_code: "75011" }] } });
  });

  it("finds a metro (market) by name and names an ambiguous or unknown place", async () => {
    const losAngeles = await resolveOpenAI(openaiCall(), ACCOUNT, q({ countries: ["US"], regions: ["Los Angeles"] }));
    expect(losAngeles).toEqual({ geo: { locations: { include: [{ id: "3000192", type: "market", name: "Los Angeles", country_code: "US" }] } }, unresolved: [] });
    const r = await resolveOpenAI(openaiCall(), ACCOUNT, q({ countries: ["AU", "US", "ZZ"], regions: ["Victoria", "Atlantis", "FR-IDF"] }));
    expect(r.geo).toEqual({ locations: { countries: ["AU", "US"] } });
    expect(r.unresolved).toEqual([
      { kind: "country", value: "ZZ", reason: "ChatGPT Ads lists no such country" },
      { kind: "region", value: "Victoria", reason: "2 ChatGPT Ads locations match (Victoria, Australia (region 2000006), Victoria, United States (market 3000103)): give the exact one" },
      { kind: "region", value: "Atlantis", reason: "ChatGPT Ads lists no region or metro named Atlantis in AU, US, ZZ" },
      { kind: "region", value: "FR-IDF", reason: "not in this market's countries (AU, US, ZZ)" },
    ]);
  });

  it("composes the campaign on ChatGPT Ads' own locations, and the proposal passes the Launcher", async () => {
    const { c } = await placed(m => { m.regions = ["Ile-de-France"]; });
    expect(c.blocked).toEqual([]);
    const target = c.proposals[0].plan.targets[0], campaign = target.steps.find(s => s.tool === "openai_ads_create_campaign")!;
    expect((campaign.arguments as any).body.targeting.locations).toEqual({ include: [{ id: "2000424", type: "region", name: "Ile-de-France", country_code: "FR", region_code: "FR-IDF" }] });
    expect(c.proposals[0].plan.requirements?.fields).toEqual(expect.arrayContaining([expect.objectContaining({ stepId: campaign.id, path: "/body/targeting/locations/include/0/id", value: "2000424" })]));
    expect(c.proposals[0].plan.provenance?.[`${target.id}/${campaign.id}/body/targeting/locations`]?.reference).toContain("openai_ads_search_locations");
  });

  it("blocks the line by the name of what ChatGPT Ads could not find", async () => {
    const { c } = await placed(m => { m.postalCodes = ["99999"]; });
    expect(c.blocked.flatMap(b => b.issues)).toEqual([expect.objectContaining({ code: "PLACE_UNRESOLVED", lineId: "fr-oai-tra-ao", message: expect.stringContaining("postal code 99999: ChatGPT Ads lists no postal code 99999 in FR") })]);
  });

  it("refuses cities and languages by name without looking them up", async () => {
    const { doc, c, call } = await placed(m => { m.cities = ["Lyon"]; m.languageTargeting = true; });
    expect(asked(call)).toEqual(["France"]);
    expect(doc.markets[0].places?.openai_ads?.unresolved).toEqual([
      { kind: "city", value: "Lyon", reason: "not targetable on this platform" },
      { kind: "language", value: "fr", reason: "not targetable on this platform" },
    ]);
    expect(c.blocked.flatMap(b => b.issues)).toEqual([expect.objectContaining({ code: "PLACE_UNRESOLVED", lineId: "fr-oai-tra-ao", message: expect.stringContaining("city Lyon: not targetable on this platform") })]);
  });
});
