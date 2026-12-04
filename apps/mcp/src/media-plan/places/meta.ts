import { nativePayload } from "../../launcher/engine";
import { register, type Place, type PlaceQuery, type PlaceResolver, type Resolved } from "./index";
import { norm, regionOf, within } from "./subdivisions";

type Row = Record<string, unknown>;
type Call = Parameters<PlaceResolver["resolve"]>[0];
type Miss = Place["unresolved"][number];
const MAX_SEARCHES = 1000;
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : [];
const short = (values: string[]) => (values.length > 6 ? `${values.slice(0, 6).join(", ")} and ${values.length - 6} more` : values.join(", ")).slice(0, 200);

async function search(call: Call, accountId: string, type: "adgeolocation" | "adlocale", queries: string[], extra: Row = {}) {
  const out = new Map<string, Row[] | string>();
  const todo = [...new Set(queries)];
  for (let i = 0; i < todo.length; i += 50) {
    const r = nativePayload(await call("meta_search_locations", { adAccountId: accountId, type, queries: todo.slice(i, i + 50), ...extra }) as never);
    for (const x of rows(r.results)) out.set(String(x.query), typeof x.error === "string" ? x.error : rows(x.data));
  }
  return out;
}
const label = (r: Row) => [r.name, r.region, r.country_code].filter(x => typeof x === "string" && x).join(", ");

function pick(found: Row[], kind: Miss["kind"], value: string, word: string): { key: string } | Miss {
  const keys = new Map(found.map(r => [String(r.key), r]));
  if (keys.size === 1) return { key: [...keys.keys()][0] };
  if (!keys.size) return { kind, value, reason: `Meta lists no ${word} by that name in the market's countries` };
  return { kind, value, reason: `${keys.size} ${word === "city" ? "cities" : `${word}s`} match (${[...keys.values()].slice(0, 4).map(label).join("; ")}): ${kind === "region" ? "give its ISO code" : `write it "${within(value).name}, <region>"`}` };
}

export async function resolveMeta(call: Call, accountId: string, q: PlaceQuery): Promise<Resolved> {
  const unresolved: Miss[] = [];
  let budget = MAX_SEARCHES;
  const byCountry = async (pairs: (readonly [string, string])[], types: string[]) => {
    const got = new Map<string, Row[] | string>();
    for (const c of [...new Set(pairs.map(p => p[0]))]) {
      const qs = [...new Set(pairs.filter(p => p[0] === c).map(p => p[1]))].slice(0, Math.max(0, budget));
      budget -= qs.length;
      if (!qs.length) continue;
      for (const [k, v] of await search(call, accountId, "adgeolocation", qs, { locationTypes: types, countryCode: c })) got.set(`${c}|${k}`, v);
    }
    return got;
  };
  const keysOf = async (want: { regions: string[]; cities: string[]; postalCodes: string[] }, tag = (v: string) => v) => {
    const regions: { key: string }[] = [], cities: { key: string }[] = [], zips: { key: string }[] = [];
    const asks = want.regions.map(value => ({ value, spec: regionOf(value, q.countries) }));
    const regionQueries = asks.flatMap(({ spec }) => "reason" in spec ? [] : (spec.country ? [spec.country] : q.countries).flatMap(c => spec.names.map(n => [c, n] as const)));
    for (const a of asks) if ("reason" in a.spec) unresolved.push({ kind: "region", value: tag(a.value), reason: a.spec.reason });
    if (regionQueries.length) {
      const got = await byCountry(regionQueries, ["region"]);
      for (const a of asks) {
        if ("reason" in a.spec) continue;
        const spec = a.spec, wanted = new Set(spec.names.map(norm));
        const lists = (spec.country ? [spec.country] : q.countries).flatMap(c => spec.names.map(n => got.get(`${c}|${n}`)));
        if (lists.some(l => l === undefined)) { unresolved.push({ kind: "region", value: tag(a.value), reason: "not looked up: too many places in this market for one preparation" }); continue; }
        const error = lists.find((l): l is string => typeof l === "string");
        if (error) { unresolved.push({ kind: "region", value: tag(a.value), reason: `Meta refused the search: ${error}`.slice(0, 400) }); continue; }
        const p = pick((lists as Row[][]).flat().filter(r => r.type === "region" && wanted.has(norm(String(r.name ?? ""))) && (spec.country ? r.country_code === spec.country : q.countries.includes(String(r.country_code)))), "region", a.value, "region");
        if ("key" in p) regions.push(p); else unresolved.push({ ...p, value: tag(p.value) });
      }
    }
    if (want.cities.length) {
      const parts = want.cities.map(value => ({ value, ...within(value) }));
      const got = await byCountry(parts.flatMap(p => q.countries.map(c => [c, p.name] as const)), ["city"]);
      for (const p of parts) {
        const lists = q.countries.map(c => got.get(`${c}|${p.name}`));
        if (lists.some(l => l === undefined)) { unresolved.push({ kind: "city", value: tag(p.value), reason: "not looked up: too many places in this market for one preparation" }); continue; }
        const error = lists.find((l): l is string => typeof l === "string");
        if (error) { unresolved.push({ kind: "city", value: tag(p.value), reason: `Meta refused the search: ${error}`.slice(0, 400) }); continue; }
        const found = (lists as Row[][]).flat().filter(r => r.type === "city" && q.countries.includes(String(r.country_code)) && norm(String(r.name ?? "")) === norm(p.name) && (!p.parent || norm(String(r.region ?? "")) === norm(p.parent)));
        const c = pick(found, "city", p.value, "city");
        if ("key" in c) cities.push(c); else unresolved.push({ ...c, value: tag(c.value) });
      }
    }
    if (want.postalCodes.length && q.countries.length !== 1) unresolved.push({ kind: "postal_code", value: tag(short(want.postalCodes)), reason: `postal codes belong to one country, and this market has ${q.countries.join(", ")}: give each country its own market` });
    else if (want.postalCodes.length) {
      const cc = q.countries[0], codes = want.postalCodes.map(c => c.replace(/\s+/g, " ").trim().toUpperCase());
      const got = await byCountry(codes.map(c => [cc, c] as const), ["zip"]);
      const over: string[] = [];
      for (const code of codes) {
        const l = got.get(`${cc}|${code}`);
        if (l === undefined) { over.push(code); continue; }
        if (typeof l === "string") { unresolved.push({ kind: "postal_code", value: tag(code), reason: `Meta refused the search: ${l}`.slice(0, 400) }); continue; }
        const found = l.filter(r => r.type === "zip" && r.country_code === cc && norm(String(r.name ?? "")) === norm(code));
        const z = pick(found, "postal_code", code, "postal code");
        if ("key" in z) zips.push(z); else unresolved.push({ ...z, value: tag(z.value) });
      }
      if (over.length) unresolved.push({ kind: "postal_code", value: tag(short(over)), reason: `not looked up: more than ${MAX_SEARCHES} searches for one market on Meta` });
    }
    return { ...(regions.length ? { regions } : {}), ...(cities.length ? { cities } : {}), ...(zips.length ? { zips } : {}) };
  };
  const included = await keysOf(q);
  if (q.radius && included.cities) included.cities = included.cities.map(c => ({ ...c, radius: q.radius!.value, distance_unit: q.radius!.unit === "km" ? "kilometer" : "mile" }));
  const excluded = q.exclude ? await keysOf(q.exclude, v => `${v} (excluded)`) : {};
  let language: Resolved["language"];
  if (q.languages.length) {
    const names = new Map(q.languages.map(l => [l, languageName(l)]));
    const got = await search(call, accountId, "adlocale", [...names.values()].filter((n): n is string => !!n));
    language = {};
    for (const [iso, name] of names) {
      const l = name ? got.get(name) : undefined;
      if (!name) { unresolved.push({ kind: "language", value: iso, reason: "not an ISO 639-1 language code" }); continue; }
      if (typeof l === "string") { unresolved.push({ kind: "language", value: iso, reason: `Meta refused the search: ${l}`.slice(0, 400) }); continue; }
      const all = (l ?? []).filter(r => norm(String(r.name ?? "")) === norm(`${name} (All)`)), exact = (l ?? []).filter(r => norm(String(r.name ?? "")) === norm(name));
      const hit = all.length === 1 ? all[0] : exact.length === 1 ? exact[0] : undefined;
      if (hit && Number.isFinite(Number(hit.key))) language[iso] = { locales: [Number(hit.key)] };
      else unresolved.push({ kind: "language", value: iso, reason: (l ?? []).length ? `Meta has no single locale for ${name} (${(l ?? []).slice(0, 4).map(r => r.name).join(", ")})` : `Meta lists no locale named ${name}` });
    }
  }
  const inside = q.regions.length || q.cities.length || q.postalCodes.length;
  const geo_locations = inside ? included : { countries: q.countries };
  return { geo: { geo_locations, ...(Object.keys(excluded).length ? { excluded_geo_locations: excluded } : {}) }, ...(language ? { language } : {}), unresolved };
}

export function languageName(iso: string): string | undefined {
  if (!/^[a-z]{2}$/.test(iso)) return undefined;
  try { const n = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" }).of(iso); return n && n !== iso ? n : undefined; } catch { return undefined; }
}

register("meta_ads", { kinds: ["country", "region", "city", "postal_code", "language", "exclusion"], radiusKm: { min: 16, max: 805, source: "Meta: 10 to 500 miles" }, resolve: resolveMeta });
