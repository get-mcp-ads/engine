import type { PlanDocument } from "../document";

export type PlaceKind = "country" | "region" | "city" | "postal_code" | "language" | "radius" | "exclusion";
export type Radius = { value: number; unit: "km" | "mi" };
export type Excluded = { regions: string[]; cities: string[]; postalCodes: string[] };
export type PlaceQuery = { countries: string[]; regions: string[]; cities: string[]; postalCodes: string[]; languages: string[]; radius?: Radius; exclude?: Excluded };
export type Place = NonNullable<PlanDocument["markets"][number]["places"]>[string];
export type Resolved = { geo: Record<string, unknown>; language?: Record<string, unknown>; unresolved: Place["unresolved"] };
type Call = (name: string, args: Record<string, unknown>) => Promise<unknown>;
export type PlaceResolver = {
  kinds: PlaceKind[];
  radiusKm?: { min: number; max: number; source: string };
  resolve(call: Call, accountId: string, q: PlaceQuery): Promise<Resolved>;
};

export const RESOLVERS: Partial<Record<string, PlaceResolver>> = {};
export const register = (platform: string, r: PlaceResolver) => { RESOLVERS[platform] = r; };

type Market = PlanDocument["markets"][number];
export function queryOf(m: Market): PlaceQuery {
  const ex = m.exclude, exclude = ex && (ex.regions?.length || ex.cities?.length || ex.postalCodes?.length) ? { regions: ex.regions ?? [], cities: ex.cities ?? [], postalCodes: ex.postalCodes ?? [] } : undefined;
  return { countries: m.countries, regions: m.regions ?? [], cities: m.cities ?? [], postalCodes: m.postalCodes ?? [], languages: m.languageTargeting ? m.languages : [], ...(m.cityRadius && m.cities?.length ? { radius: { value: m.cityRadius.value, unit: m.cityRadius.unit } } : {}), ...(exclude ? { exclude } : {}) };
}
export const KM_PER_MI = 1.609344;
const inKm = (r: Radius) => r.unit === "km" ? r.value : r.value * KM_PER_MI;
const fmt = (n: number) => String(Math.round(n * 10) / 10);
export const sigOf = (q: PlaceQuery, accountId: string) => JSON.stringify([accountId, q]);
export function placeOf(m: Market, platform: string, accountId: string | null | undefined): { place: Place } | { missing: string } | null {
  const r = RESOLVERS[platform];
  if (!r) return null;
  const p = m.places?.[platform], q = queryOf(m);
  const inside = q.regions.length + q.cities.length + q.postalCodes.length + q.languages.length > 0 || !!q.exclude;
  if ((!p || !accountId || p.sig !== sigOf(q, accountId)) && !inside) return null;
  if (!inside && p!.unresolved.length) return null;
  if (!p || !accountId || p.sig !== sigOf(q, accountId)) return { missing: `Market ${m.id}: its places and languages on this platform are found when the plan is imported, updated or prepared.` };
  return { place: p };
}

const KIND_OF: [keyof PlaceQuery, PlaceKind][] = [["regions", "region"], ["cities", "city"], ["postalCodes", "postal_code"], ["languages", "language"]];
export async function resolvePlaces(call: Call, doc: PlanDocument, at = new Date().toISOString()) {
  const done = new Set<string>();
  for (const line of doc.lines) {
    const m = doc.markets.find(x => x.id === line.marketId), account = doc.accounts.find(a => a.id === line.accountRef), r = line.platform ? RESOLVERS[line.platform] : undefined;
    if (!m || !r || !account?.accountId || !line.platform || done.has(`${line.platform}|${m.id}`)) continue;
    done.add(`${line.platform}|${m.id}`);
    const q = queryOf(m), sig = sigOf(q, account.accountId);
    if (m.places?.[line.platform]?.sig === sig) continue;
    const refused: Place["unresolved"] = KIND_OF.flatMap(([k, kind]) => r.kinds.includes(kind) ? [] : (q[k] as string[]).map(value => ({ kind, value, reason: `not targetable on this platform` })));
    const asked = Object.fromEntries(Object.entries(q).map(([k, v]) => [k, KIND_OF.some(([kk, kind]) => kk === k && !r.kinds.includes(kind)) ? [] : v])) as PlaceQuery;
    if (q.radius) {
      const km = inKm(q.radius), b = r.radiusKm, value = `${q.radius.value} ${q.radius.unit}`;
      if (!b) refused.push({ kind: "radius", value, reason: "a radius around a city is not targetable on this platform from a plan: give the cities without a radius" });
      else if (km < b.min - 1e-9 || km > b.max + 1e-9) refused.push({ kind: "radius", value, reason: `outside the ${fmt(b.min)} to ${fmt(b.max)} km this platform accepts around a city (${b.source})` });
      if (!b || km < b.min - 1e-9 || km > b.max + 1e-9) delete asked.radius;
    }
    if (q.exclude && !r.kinds.includes("exclusion")) {
      refused.push({ kind: "exclusion", value: [...q.exclude.regions, ...q.exclude.cities, ...q.exclude.postalCodes].slice(0, 6).join(", ").slice(0, 200), reason: "excluding places is not prepared on this platform from a plan yet" });
      delete asked.exclude;
    }
    let found: Resolved;
    try { found = await r.resolve(call, account.accountId, asked); }
    catch (e) { found = { geo: {}, unresolved: [{ kind: "country", value: q.countries.join(", "), reason: String((e as Error)?.message ?? e).slice(0, 400) }] }; }
    m.places = { ...(m.places ?? {}), [line.platform]: { sig, geo: found.geo, ...(found.language ? { language: found.language } : {}), unresolved: [...refused, ...found.unresolved].slice(0, 500), at } };
  }
  return doc;
}
