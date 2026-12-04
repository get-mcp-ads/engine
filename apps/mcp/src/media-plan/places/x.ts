import { nativePayload } from "../../launcher/engine";
import { register, type PlaceQuery, type Resolved } from "./index";

type Row = { country_code: string; location_type: string; name: string; targeting_value: string };
type Unresolved = Resolved["unresolved"];
type Call = Parameters<Parameters<typeof register>[1]["resolve"]>[0];
export type XCriterion = { targeting_type: "LOCATION" | "LANGUAGE"; targeting_value: string; name?: string };

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const ISO_REGION = /^[A-Za-z]{2}-[A-Za-z0-9]{1,3}$/;
const MAX_CALLS = 300;
const rows = (v: unknown) => (Array.isArray(v) ? v : []).filter((r): r is Row => !!r && typeof r === "object" && typeof (r as Row).targeting_value === "string" && typeof (r as Row).name === "string");
const listed = (r: Row) => {
  const base = r.name.replace(new RegExp(`,\\s*${r.country_code}\\s*$`), "");
  const alts = base.split(" / ").map(norm);
  return r.location_type === "METROS" ? [...alts, ...alts.map(a => a.replace(/ [a-z]{2}$/, ""))] : alts;
};
const first = (r: Row) => norm(r.name.split(",")[0]);

export async function resolveX(call: Call, _accountId: string, q: PlaceQuery): Promise<Resolved> {
  let calls = 0;
  const unresolved: Unresolved = [];
  const search = async (args: Record<string, unknown>, pages = 5) => {
    const out: Row[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < pages; page++) {
      if (++calls > MAX_CALLS) throw new Error(`more than ${MAX_CALLS} X location lookups for one market: split it`);
      const r = nativePayload(await call("x_ads_search_targeting_locations", { ...args, count: 1000, ...(cursor ? { cursor } : {}) }) as never);
      out.push(...rows(r.data));
      if (typeof r.next_cursor !== "string" || !r.next_cursor || r.next_cursor === cursor) break;
      cursor = r.next_cursor;
    }
    return out;
  };
  const where = q.countries.join(", ");
  const places: XCriterion[] = [], inside = new Set<string>();
  const pick = (kind: Unresolved[number]["kind"], value: string, found: Row[], none: string) => {
    const uniq = [...new Map(found.map(r => [r.targeting_value, r])).values()];
    if (uniq.length === 1) { places.push({ targeting_type: "LOCATION", targeting_value: uniq[0].targeting_value, name: uniq[0].name }); inside.add(uniq[0].country_code); return; }
    unresolved.push({ kind, value, reason: uniq.length ? `${uniq.length} X locations match (${uniq.slice(0, 3).map(r => r.name).join("; ")}): give the exact one` : none });
  };
  const countries: (XCriterion & { country: string })[] = [];
  for (const c of q.countries) {
    const row = (await search({ country_code: c, location_type: "COUNTRIES" }, 1)).find(r => r.country_code === c && r.location_type === "COUNTRIES");
    if (row) countries.push({ country: c, targeting_type: "LOCATION", targeting_value: row.targeting_value, name: row.name });
    else unresolved.push({ kind: "country", value: c, reason: "X lists no such country" });
  }
  if (q.regions.length) {
    const pool: Row[] = [];
    for (const c of q.countries) for (const type of ["REGIONS", "METROS"]) pool.push(...(await search({ country_code: c, location_type: type })).filter(r => r.country_code === c));
    for (const v of q.regions) {
      if (ISO_REGION.test(v.trim())) { unresolved.push({ kind: "region", value: v, reason: "X names regions, not ISO codes: write the region's name" }); continue; }
      pick("region", v, pool.filter(r => listed(r).includes(norm(v))), `X lists no region or metro named ${v} in ${where}`);
    }
  }
  for (const v of q.cities) {
    const found: Row[] = [];
    for (const c of q.countries) {
      let hits = await search({ q: v, country_code: c, location_type: "CITIES" }, 1);
      if (!hits.length && /[-'’]/.test(v)) hits = await search({ q: v.replace(/[-'’]+/g, " "), country_code: c, location_type: "CITIES" }, 1);
      found.push(...hits.filter(r => r.country_code === c && first(r) === norm(v)));
    }
    pick("city", v, found, `X lists no city named ${v} in ${where}`);
  }
  if (q.postalCodes.length && q.countries.length !== 1) for (const v of q.postalCodes) unresolved.push({ kind: "postal_code", value: v, reason: `postal codes belong to one country, and this market has ${where}: give each country its own market` });
  else for (const v of q.postalCodes) {
    const c = q.countries[0], code = v.replace(/\s+/g, "").toUpperCase();
    const hits = (await search({ q: v, country_code: c, location_type: "POSTAL_CODES" }, 1)).filter(r => r.country_code === c);
    const named = hits.filter(r => r.name.split(",")[0].replace(/\s+/g, "").toUpperCase() === code);
    pick("postal_code", v, named.length ? named : hits.length === 1 ? hits : [], hits.length ? `${hits.length} X postal codes start with ${v} in ${c} and none is named by it` : `X lists no postal code ${v} in ${c}`);
  }
  const languages = q.languages.flatMap(l => {
    const code = l.trim().toLowerCase();
    if (/^[a-z]{2}(?:[-_].*)?$/.test(code)) return [code.slice(0, 2)];
    unresolved.push({ kind: "language", value: l, reason: "X targets languages by their ISO 639-1 code" });
    return [];
  });
  const geo = [...countries.filter(c => !inside.has(c.country)).map(({ country: _, ...c }) => c), ...places];
  return {
    geo: geo.length ? { criteria: [...new Map(geo.map(g => [g.targeting_value, g])).values()] } : {},
    ...(languages.length ? { language: { criteria: [...new Set(languages)].map(l => ({ targeting_type: "LANGUAGE", targeting_value: l })) } } : {}),
    unresolved,
  };
}

register("x_ads", { kinds: ["country", "region", "city", "postal_code", "language"], resolve: resolveX });
