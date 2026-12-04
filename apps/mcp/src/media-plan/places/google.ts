import { nativePayload, type NativeResponse } from "../../launcher/engine";
import { register, type Place, type PlaceQuery, type Resolved } from "./index";

type Geo = { resourceName: string; id: string; name: string; countryCode: string; targetType: string; status: string; canonicalName?: string };
type Suggestion = { searchTerm?: string; geoTargetConstant?: Geo | null; parents?: Geo[] };
type Call = (name: string, args: Record<string, unknown>) => Promise<unknown>;
type Unresolved = Place["unresolved"];
const NOT_REGION = new Set(["City", "Postal Code", "DMA Region", "Airport", "Neighborhood", "District", "Municipality", "University", "TV Region", "National Park", "Borough", "City Region", "Congressional District"]);
const KIND_ORDER = ["region", "city", "postal_code"];
const NAMES_PER_CALL = 25, POSTAL_PER_QUERY = 200, MAX_SUGGEST_CALLS = 60;
export const ISO_REGION = /^([A-Z]{2})-[A-Z0-9]{1,3}$/;
export const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));
const quote = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const where = (g: Geo) => (g.canonicalName ?? g.name).split(",").slice(1, -1).join(", ") || g.countryCode;

async function gaql(call: Call, customerId: string, query: string): Promise<Record<string, any>[]> {
  const data = nativePayload(await call("google_ads_run_gaql", { customerId, query }) as NativeResponse).data;
  return Array.isArray(data) ? data : [];
}
const GEO_FIELDS = "geo_target_constant.resource_name, geo_target_constant.id, geo_target_constant.name, geo_target_constant.country_code, geo_target_constant.target_type, geo_target_constant.status, geo_target_constant.canonical_name";

export async function resolveGoogle(call: Call, accountId: string, q: PlaceQuery): Promise<Resolved> {
  const customerId = accountId.replace(/-/g, ""), unresolved: Unresolved = [];
  const miss = (kind: Unresolved[number]["kind"], value: string, reason: string) => unresolved.push({ kind, value, reason });
  const countries = new Map<string, Geo>();
  if (q.countries.length) for (const r of await gaql(call, customerId, `SELECT ${GEO_FIELDS} FROM geo_target_constant WHERE geo_target_constant.target_type = 'Country' AND geo_target_constant.country_code IN (${q.countries.map(quote).join(", ")})`)) {
    const g = r.geoTargetConstant as Geo | undefined;
    if (g?.status === "ENABLED") countries.set(g.countryCode, g);
  }
  for (const cc of q.countries) if (!countries.has(cc)) miss("country", cc, "Google Ads has no country to target for this code");
  const inside: { kind: "region" | "city" | "postal_code"; value: string; geo: Geo }[] = [];
  if (q.postalCodes.length) {
    if (q.countries.length !== 1) for (const p of q.postalCodes) miss("postal_code", p, `postal codes belong to one country, and this market has ${q.countries.length}: give each country its own market`);
    else {
      const cc = q.countries[0], found = new Map<string, Geo[]>();
      for (const part of chunks([...new Set(q.postalCodes)], POSTAL_PER_QUERY))
        for (const r of await gaql(call, customerId, `SELECT ${GEO_FIELDS} FROM geo_target_constant WHERE geo_target_constant.target_type = 'Postal Code' AND geo_target_constant.country_code = ${quote(cc)} AND geo_target_constant.name IN (${part.map(quote).join(", ")})`)) {
          const g = r.geoTargetConstant as Geo | undefined;
          if (g?.status === "ENABLED") found.set(g.name.toUpperCase(), [...(found.get(g.name.toUpperCase()) ?? []), g]);
        }
      for (const p of [...new Set(q.postalCodes)]) {
        const hits = found.get(p.toUpperCase()) ?? [];
        if (hits.length === 1) inside.push({ kind: "postal_code", value: p, geo: hits[0] });
        else miss("postal_code", p, hits.length ? `${hits.length} Google postal codes ${p} in ${cc}` : `Google Ads has no postal code ${p} in ${cc}`);
      }
    }
  }
  const asks: { kind: "region" | "city"; value: string; countries: string[] }[] = [];
  for (const r of q.regions) {
    const code = r.match(ISO_REGION);
    if (code && !q.countries.includes(code[1])) miss("region", r, `its country ${code[1]} is not one of this market's countries`);
    else asks.push({ kind: "region", value: r, countries: code ? [code[1]] : q.countries });
  }
  for (const c of q.cities) asks.push({ kind: "city", value: c, countries: q.countries });
  const byCountry = new Map<string, string[]>();
  for (const a of asks) for (const cc of a.countries) byCountry.set(cc, [...new Set([...(byCountry.get(cc) ?? []), a.value])]);
  const calls = [...byCountry].flatMap(([cc, names]) => chunks(names, NAMES_PER_CALL).map(part => [cc, part] as const));
  const suggestions = new Map<string, Suggestion[]>();
  if (calls.length > MAX_SUGGEST_CALLS) for (const a of asks) miss(a.kind, a.value, `this market asks Google for ${calls.length} lookups and at most ${MAX_SUGGEST_CALLS} are made: split the market by country`);
  else for (const [cc, part] of calls) {
    const r = nativePayload(await call("google_ads_suggest_geo_targets", { locationNames: part, countryCode: cc, locale: "en" }) as NativeResponse);
    for (const s of (r.suggestions as Suggestion[] | undefined) ?? []) if (s.searchTerm && s.geoTargetConstant?.countryCode === cc) suggestions.set(`${cc}|${s.searchTerm}`, [...(suggestions.get(`${cc}|${s.searchTerm}`) ?? []), s]);
  }
  if (calls.length <= MAX_SUGGEST_CALLS) for (const a of asks) {
    const all = a.countries.flatMap(cc => suggestions.get(`${cc}|${a.value}`) ?? []).filter(s => s.geoTargetConstant?.status === "ENABLED");
    const distinct = (xs: Suggestion[]) => [...new Map(xs.map(s => [s.geoTargetConstant!.id, s.geoTargetConstant!])).values()];
    if (a.kind === "region") {
      const regions = distinct(all.filter(s => !NOT_REGION.has(s.geoTargetConstant!.targetType) && s.parents?.length === 1 && s.parents[0].targetType === "Country"));
      const named = regions.length > 1 ? regions.filter(g => norm(g.name) === norm(a.value)) : regions;
      if (named.length === 1) inside.push({ kind: "region", value: a.value, geo: named[0] });
      else miss("region", a.value, named.length || regions.length ? `${(named.length || regions.length)} Google regions match (${(named.length ? named : regions).slice(0, 5).map(g => `${g.name}, ${g.countryCode}`).join("; ")}): give its ISO 3166-2 code` : `Google Ads finds no region named ${a.value} in ${a.countries.join(", ")}`);
    } else {
      const [name, ...within] = a.value.split(",").map(norm).filter(Boolean);
      const cities = distinct(all.filter(s => s.geoTargetConstant!.targetType === "City" && norm(s.geoTargetConstant!.name) === name
        && within.every(w => (s.geoTargetConstant!.canonicalName ?? "").split(",").slice(1).some(p => norm(p) === w))));
      if (cities.length === 1) inside.push({ kind: "city", value: a.value, geo: cities[0] });
      else miss("city", a.value, cities.length ? `${cities.length} Google cities named ${a.value} (${cities.slice(0, 5).map(where).join("; ")}): write it with its region, as in "${a.value}, ${where(cities[0]).split(", ")[0]}"` : `Google Ads finds no city named ${a.value} in ${a.countries.join(", ")}`);
    }
  }
  inside.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  const covered = new Set([...inside.map(p => p.geo.countryCode), ...(q.countries.length === 1 && (q.regions.length || q.cities.length || q.postalCodes.length) ? q.countries : [])]);
  const targets = [...q.countries.filter(cc => !covered.has(cc) && countries.has(cc)).map(cc => ({ geo: countries.get(cc)!, label: `${countries.get(cc)!.name} (${cc})` })),
    ...inside.map(p => ({ geo: p.geo, label: `${p.geo.canonicalName ?? p.geo.name} (${p.value})` }))];
  const seen = new Set<string>(), kept = targets.filter(t => !seen.has(t.geo.resourceName) && !!seen.add(t.geo.resourceName));
  const geo = { criteria: kept.map(t => ({ location: { geoTargetConstant: t.geo.resourceName } })), labels: kept.map(t => t.label) };
  if (!q.languages.length) return { geo, unresolved };
  const code = (l: string) => { const [a, b] = l.split(/[-_]/); return b ? `${a.toLowerCase()}_${b.toUpperCase()}` : a.toLowerCase(); };
  const wanted = [...new Set(q.languages.flatMap(l => [code(l), code(l).split("_")[0]]))];
  const constants = new Map<string, { resourceName: string; targetable: boolean }>();
  for (const r of await gaql(call, customerId, `SELECT language_constant.resource_name, language_constant.id, language_constant.code, language_constant.name, language_constant.targetable FROM language_constant WHERE language_constant.code IN (${wanted.map(quote).join(", ")})`)) {
    const l = r.languageConstant as { resourceName: string; code: string; targetable: boolean } | undefined;
    if (l) constants.set(l.code, l);
  }
  const languageConstants: Record<string, string> = {};
  for (const l of q.languages) {
    const hit = [constants.get(code(l)), constants.get(code(l).split("_")[0])].find(x => x?.targetable);
    if (hit) languageConstants[l] = hit.resourceName;
    else miss("language", l, constants.get(code(l)) ?? constants.get(code(l).split("_")[0]) ? "Google Ads does not target this language as such: give its regional variant (zh-CN, zh-TW)" : "Google Ads has no language constant for this code");
  }
  return { geo, language: { languageConstants }, unresolved };
}

register("google_ads", { kinds: ["country", "region", "city", "postal_code", "language"], resolve: resolveGoogle });
