import { nativePayload } from "../../launcher/engine";
import { register, type Place, type PlaceQuery, type PlaceResolver, type Resolved } from "./index";
import { norm, regionOf, within } from "./subdivisions";

type Row = Record<string, unknown>;
type Call = Parameters<PlaceResolver["resolve"]>[0];
type Miss = Place["unresolved"][number];
const obj = (v: unknown): Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {};
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : [];
const dataOf = (r: Row) => { const d = obj(r.data); return Object.keys(obj(d.data)).length ? obj(d.data) : d; };
const short = (values: string[]) => (values.length > 6 ? `${values.slice(0, 6).join(", ")} and ${values.length - 6} more` : values.join(", ")).slice(0, 200);
const OFFER = { placements: ["PLACEMENT_TIKTOK"], objective_type: "TRAFFIC" };

async function catalogue(call: Call, accountId: string, levelRange: string) {
  const r = nativePayload(await call("tiktok_get_targeting_catalog", { catalog: "locations", advertiserId: accountId, parameters: { ...OFFER, level_range: levelRange } }) as never);
  return rows(dataOf(r).region_info);
}

function pick(found: Row[], kind: Miss["kind"], value: string, word: string, where: string): string | Miss {
  const ids = new Map(found.map(r => [String(r.location_id), r]));
  if (ids.size === 1) return [...ids.keys()][0];
  if (!ids.size) return { kind, value, reason: `TikTok lists no ${word} by that name in ${where}` };
  return { kind, value, reason: `${ids.size} ${word === "city" ? "cities" : `${word}s`} named so in ${where}: ${kind === "region" ? "give its ISO code" : `write it "${within(value).name}, <region>"`}` };
}

export async function resolveTikTok(call: Call, accountId: string, q: PlaceQuery): Promise<Resolved> {
  const unresolved: Miss[] = [], places: string[] = [];
  const countryIds: string[] = [];
  const zipsOnly = q.postalCodes.length > 0 && !q.regions.length && !q.cities.length;
  if (!zipsOnly) {
    const all = await catalogue(call, accountId, q.cities.length ? "TO_CITY" : q.regions.length ? "TO_PROVINCE" : "TO_COUNTRY");
    const byId = new Map(all.map(r => [String(r.location_id), r]));
    for (const c of q.countries) {
      const row = all.find(r => r.level === "COUNTRY" && r.region_code === c);
      if (row) countryIds.push(String(row.location_id)); else unresolved.push({ kind: "country", value: c, reason: "TikTok does not offer this country to this account" });
    }
    for (const value of q.regions) {
      const spec = regionOf(value, q.countries);
      if ("reason" in spec) { unresolved.push({ kind: "region", value, reason: spec.reason }); continue; }
      const inCountries = spec.country ? [spec.country] : q.countries, names = new Set(spec.names.map(norm));
      const p = pick(all.filter(r => r.level === "PROVINCE" && inCountries.includes(String(r.region_code)) && names.has(norm(String(r.name ?? "")))), "region", value, "region", inCountries.join(", "));
      if (typeof p === "string") places.push(p); else unresolved.push(p);
    }
    for (const value of q.cities) {
      const { name, parent } = within(value);
      const found = all.filter(r => r.level === "CITY" && q.countries.includes(String(r.region_code)) && norm(String(r.name ?? "")) === norm(name)
        && (!parent || norm(String(byId.get(String(r.parent_id))?.name ?? "")) === norm(parent)));
      const p = pick(found, "city", value, "city", q.countries.join(", "));
      if (typeof p === "string") places.push(p); else unresolved.push(p);
    }
  }
  const zips: string[] = [];
  if (q.postalCodes.length && q.countries.length !== 1) unresolved.push({ kind: "postal_code", value: short(q.postalCodes), reason: `postal codes belong to one country, and this market has ${q.countries.join(", ")}: give each country its own market` });
  else if (q.postalCodes.length) {
    const cc = q.countries[0], codes = [...new Set(q.postalCodes.map(c => c.replace(/\s+/g, " ").trim().toUpperCase()))];
    const tags: Row[] = [];
    for (let i = 0; i < Math.min(codes.length, 2000); i += 100) {
      const r = nativePayload(await call("tiktok_search_locations", { advertiserId: accountId, keywords: codes.slice(i, i + 100), regionCodes: [cc] }) as never);
      const d = dataOf(r);
      tags.push(...rows(d.targeting_tag_list ?? d.list));
    }
    const zipTags = tags.map(t => ({ t, geo: obj(t.geo) })).filter(({ t, geo }) => /ZIP|POSTAL/i.test(String(geo.geo_type ?? t.geo_type ?? "")) && (geo.region_code ?? t.region_code ?? cc) === cc && obj(t.status_info).status !== "DISABLED");
    for (const code of codes.slice(0, 2000)) {
      const ids = new Set(zipTags.filter(({ t, geo }) => norm(String(t.name ?? geo.name ?? "")) === norm(code)).map(({ t, geo }) => String(geo.geo_id ?? t.geo_id ?? t.id ?? "")).filter(Boolean));
      if (ids.size === 1) zips.push([...ids][0]);
      else unresolved.push({ kind: "postal_code", value: code, reason: ids.size > 1 ? `TikTok returns ${ids.size} postal codes ${code} in ${cc}` : zipTags.length ? `TikTok finds no postal code ${code} in ${cc}` : `TikTok targets no postal codes in ${cc} for this account (it does in a few countries only)` });
    }
    if (codes.length > 2000) unresolved.push({ kind: "postal_code", value: short(codes.slice(2000)), reason: "not looked up: more than 2 000 postal codes for one market on TikTok" });
  }
  let language: Resolved["language"];
  if (q.languages.length) {
    const r = nativePayload(await call("tiktok_get_targeting_catalog", { catalog: "languages", advertiserId: accountId }) as never);
    const offered = rows(dataOf(r).languages).map(l => String(l.code ?? ""));
    language = {};
    for (const iso of q.languages) {
      const code = offered.find(c => c.toLowerCase() === iso.toLowerCase());
      if (code) language[iso] = { languages: [code] }; else unresolved.push({ kind: "language", value: iso, reason: "TikTok does not offer this language for targeting" });
    }
  }
  const location_ids = places.length ? [...new Set(places)] : zipsOnly ? [] : countryIds;
  return { geo: { ...(location_ids.length ? { location_ids } : {}), ...(zips.length ? { zipcode_ids: [...new Set(zips)] } : {}) }, ...(language ? { language } : {}), unresolved };
}

register("tiktok_ads", { kinds: ["country", "region", "city", "postal_code", "language"], resolve: resolveTikTok });
