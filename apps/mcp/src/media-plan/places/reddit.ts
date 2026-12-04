import { nativePayload } from "../../launcher/engine";
import { register, type PlaceQuery, type Resolved } from "./index";

type Geo = { id: string; name: string; country: string; city: string; region: string; dma: number; postal_code: string };
type Unresolved = Resolved["unresolved"];
type Call = Parameters<Parameters<typeof register>[1]["resolve"]>[0];

export const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const ISO_REGION = /^([A-Za-z]{2})-([A-Za-z0-9]{1,3})$/;
const rows = (v: unknown) => (Array.isArray(v) ? v : []).filter((g): g is Geo => !!g && typeof g === "object" && typeof (g as Geo).id === "string");
const kindOf = (g: Geo) => g.postal_code ? "postal code" : g.city ? "city" : g.dma ? "metro" : g.region ? "region" : "country";
const names = (g: Geo) => { const n = norm(g.name.replace(new RegExp(`,\\s*${g.country}\\s*$`), "")); return g.dma ? [n, norm(g.name.split(",")[0])] : [n]; };
const shown = (g: Geo) => `${g.name.trim()} (${kindOf(g)} ${g.id})`;

export async function resolveReddit(call: Call, accountId: string, q: PlaceQuery): Promise<Resolved> {
  const read = async (args: Record<string, unknown>) => rows(nativePayload(await call("reddit_get_targeting_options", { adAccountId: accountId, ...args }) as never).data);
  const unresolved: Unresolved = [];
  const all = await read({ kind: "geolocations" });
  const where = q.countries.join(", ");
  const places: string[] = [], inside = new Set<string>();
  const pick = (kind: Unresolved[number]["kind"], value: string, found: Geo[], none: string) => {
    const uniq = [...new Map(found.map(g => [g.id, g])).values()];
    if (uniq.length === 1) { places.push(uniq[0].id); inside.add(uniq[0].country); return; }
    unresolved.push({ kind, value, reason: uniq.length ? `${uniq.length} places match on Reddit (${uniq.slice(0, 3).map(shown).join(", ")}): give the exact one` : none });
  };
  const countries = q.countries.filter(c => {
    if (all.some(g => g.id === c && g.country === c && kindOf(g) === "country")) return true;
    unresolved.push({ kind: "country", value: c, reason: "Reddit lists no such country" });
    return false;
  });
  for (const v of q.regions) {
    const code = v.trim().match(ISO_REGION);
    if (code && !q.countries.includes(code[1].toUpperCase())) { unresolved.push({ kind: "region", value: v, reason: `not in this market's countries (${where})` }); continue; }
    const pool = all.filter(g => q.countries.includes(g.country) && (kindOf(g) === "region" || kindOf(g) === "metro"));
    const found = code
      ? pool.filter(g => !g.dma && g.country === code[1].toUpperCase() && (g.id === v.trim().toUpperCase() || g.region.split("-").pop() === code[2].toUpperCase()))
      : pool.filter(g => names(g).includes(norm(v)));
    pick("region", v, found, code ? `Reddit lists no region coded ${v.trim().toUpperCase()}` : `Reddit lists no region or metro named ${v} in ${where}`);
  }
  for (const v of q.cities) pick("city", v, all.filter(g => g.city && q.countries.includes(g.country) && norm(g.city) === norm(v)), `Reddit's geolocation list names no city ${v} in ${where}: target its region or metro instead`);
  if (q.postalCodes.length && q.countries.length !== 1) for (const v of q.postalCodes) unresolved.push({ kind: "postal_code", value: v, reason: `postal codes belong to one country, and this market has ${where}: give each country its own market` });
  else if (q.postalCodes.length) {
    const key = (s: string) => s.replace(/[\s-]+/g, "").toUpperCase();
    const codes = new Map<string, Geo[]>();
    for (const g of await read({ kind: "geolocations", country: q.countries[0] })) if (g.postal_code && g.country === q.countries[0]) codes.set(key(g.postal_code), [...(codes.get(key(g.postal_code)) ?? []), g]);
    for (const v of q.postalCodes) pick("postal_code", v, codes.get(key(v)) ?? [], `Reddit lists no postal code ${v} in ${q.countries[0]}`);
  }
  let language: Resolved["language"];
  if (q.languages.length) {
    const known = new Set((nativePayload(await call("reddit_get_targeting_options", { adAccountId: accountId, kind: "languages" }) as never).data as { code?: unknown }[] ?? []).map(l => String(l?.code ?? "").toUpperCase()));
    const codes = q.languages.flatMap(l => {
      const code = l.trim().slice(0, 2).toUpperCase();
      if (/^[A-Z]{2}$/.test(code) && known.has(code)) return [code];
      unresolved.push({ kind: "language", value: l, reason: `Reddit targets ${[...known].join(", ")} only` });
      return [];
    });
    if (codes.length) language = { languages: [...new Set(codes)] };
  }
  const geolocations = [...new Set([...countries.filter(c => !inside.has(c)), ...places])];
  return { geo: geolocations.length ? { geolocations } : {}, ...(language ? { language } : {}), unresolved };
}

register("reddit_ads", { kinds: ["country", "region", "city", "postal_code", "language"], resolve: resolveReddit });
