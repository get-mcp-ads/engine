import { nativePayload, type NativeResponse } from "../../launcher/engine";
import { register, type Place, type PlaceQuery, type Resolved } from "./index";

type Row = { locationId: string; displayName: string; type: string };
type Answer = { countries: { countryCode: string; candidates: Row[] }[]; places: { kind: "region" | "city" | "postal_code"; name: string; countryCode: string; candidates: Row[] }[] };
type Call = (name: string, args: Record<string, unknown>) => Promise<unknown>;
type Unresolved = Place["unresolved"];
const ISO_REGION = /^[A-Z]{2}-[A-Z0-9]{1,3}$/;
const languageNames = (() => { try { return new Intl.DisplayNames(["en"], { type: "language" }); } catch { return null; } })();
const flat = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z]/g, "");
const where = (r: Row) => r.displayName.split("|").slice(1).join(", ");

export function adLanguages(schema: Record<string, any>): string[] {
  const text = String(schema?.fields?.Languages?.description ?? "");
  const list = text.match(/supported language strings[^:]*:\s*([^.]+)\./i)?.[1] ?? "";
  return list.split(/,\s*(?:and\s+)?|\s+and\s+/).map(s => s.trim()).filter(s => /^[A-Za-z]+$/.test(s));
}

export async function resolveMicrosoft(call: Call, accountId: string, q: PlaceQuery): Promise<Resolved> {
  const unresolved: Unresolved = [], miss = (kind: Unresolved[number]["kind"], value: string, reason: string) => unresolved.push({ kind, value, reason });
  const asks: Answer["places"] = [], value = new Map<string, string>();
  const ask = (kind: Answer["places"][number]["kind"], name: string, countryCode: string, as = name) => { asks.push({ kind, name, countryCode, candidates: [] }); value.set(`${kind}|${name}|${countryCode}`, as); };
  for (const r of q.regions) {
    if (ISO_REGION.test(r)) miss("region", r, "Microsoft names regions without ISO 3166-2 codes: write the region's English name (for example California)");
    else for (const cc of q.countries) ask("region", r, cc);
  }
  for (const c of q.cities) for (const cc of q.countries) ask("city", c, cc);
  if (q.postalCodes.length && q.countries.length !== 1) for (const p of q.postalCodes) miss("postal_code", p, `postal codes belong to one country, and this market has ${q.countries.length}: give each country its own market`);
  else for (const p of new Set(q.postalCodes)) ask("postal_code", p, q.countries[0]);
  const found = nativePayload(await call("bing_search_locations", { accountId, countries: q.countries, places: asks.map(({ kind, name, countryCode }) => ({ kind, name, countryCode })) }) as NativeResponse) as unknown as Answer;
  const countries = new Map<string, Row>();
  for (const c of found.countries ?? []) {
    const ids = [...new Map(c.candidates.map(r => [r.locationId, r])).values()];
    if (ids.length === 1) countries.set(c.countryCode, ids[0]);
    else miss("country", c.countryCode, ids.length ? `${ids.length} Microsoft countries match this code` : "Microsoft's location file has no country under this code's name");
  }
  for (const cc of q.countries) if (!found.countries?.some(c => c.countryCode === cc)) miss("country", cc, "Microsoft did not answer for this country");
  const inside: { row: Row; countryCode: string; value: string }[] = [];
  const groups = new Map<string, Answer["places"]>();
  for (const p of found.places ?? []) { const k = `${p.kind}|${p.name}`; groups.set(k, [...(groups.get(k) ?? []), p]); }
  for (const [k, ps] of groups) {
    const kind = ps[0].kind, name = ps[0].name;
    const hits = [...new Map(ps.flatMap(p => p.candidates.map(r => [r.locationId, { row: r, countryCode: p.countryCode }] as const))).values()];
    if (hits.length === 1) inside.push({ ...hits[0], value: value.get(`${k}|${hits[0].countryCode}`) ?? name });
    else if (hits.length) miss(kind, name, `${hits.length} Microsoft ${kind === "city" ? "cities" : kind === "region" ? "regions" : "postal codes"} named ${name} (${hits.slice(0, 5).map(h => where(h.row)).join("; ")})${kind === "city" ? `: write it with its region, as in "${name}, ${hits[0].row.displayName.split("|")[1] ?? ""}"` : ""}`);
    else miss(kind, name, `Microsoft's location file has no ${kind === "postal_code" ? "postal code" : kind} ${name} in ${[...new Set(ps.map(p => p.countryCode))].join(", ")}`);
  }
  const covered = new Set([...inside.map(p => p.countryCode), ...(q.countries.length === 1 && (q.regions.length || q.cities.length || q.postalCodes.length) ? q.countries : [])]);
  const targets = [...q.countries.filter(cc => !covered.has(cc) && countries.has(cc)).map(cc => ({ id: countries.get(cc)!.locationId, label: `${countries.get(cc)!.displayName} (${cc})` })),
    ...inside.map(p => ({ id: p.row.locationId, label: `${p.row.displayName.replace(/\|/g, ", ")} (${p.value})` }))];
  const seen = new Set<string>(), kept = targets.filter(t => !seen.has(t.id) && !!seen.add(t.id));
  const geo = { criteria: kept.map(t => ({ Type: "LocationCriterion", LocationId: t.id })), labels: kept.map(t => t.label) };
  if (!q.languages.length) return { geo, unresolved };
  const supported = adLanguages(nativePayload(await call("bing_get_write_schema", { entity: "campaign" }) as NativeResponse));
  const Languages: Record<string, string> = {};
  for (const l of q.languages) {
    const names = [l, l.split(/[-_]/)[0]].flatMap(c => { try { const n = languageNames?.of(c); return n ? [n, n.split(/[\s(]/)[0]] : []; } catch { return []; } });
    const hit = names.map(n => supported.find(s => flat(s) === flat(n))).find(Boolean);
    if (hit) Languages[l] = hit; else miss("language", l, `Microsoft Search ads are written in ${supported.join(", ") || "its listed ad languages"}, and not in this language`);
  }
  return { geo, language: { Languages }, unresolved };
}

register("bing_ads", { kinds: ["country", "region", "city", "postal_code", "language"], resolve: resolveMicrosoft });
