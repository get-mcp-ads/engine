import { nativePayload } from "../../launcher/engine";
import { register, type PlaceQuery, type Resolved } from "./index";

type Hit = { id: string; type: string; name: string; canonical_name?: string; country_code: string; region_code?: string | null };
type Unresolved = Resolved["unresolved"];
type Call = Parameters<Parameters<typeof register>[1]["resolve"]>[0];

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const ISO_REGION = /^([A-Za-z]{2})-[A-Za-z0-9]{1,3}$/;
const MAX_CALLS = 300;
const hits = (v: unknown) => (Array.isArray(v) ? v : []).filter((h): h is Hit => !!h && typeof h === "object" && typeof (h as Hit).id === "string" && typeof (h as Hit).type === "string");
const english = (code: string) => { try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code); } catch { return undefined; } };
const shown = (h: Hit) => `${h.canonical_name ?? h.name} (${h.type.replace("_", " ")} ${h.id})`;

export async function resolveOpenAI(call: Call, accountId: string, q: PlaceQuery): Promise<Resolved> {
  let calls = 0;
  const search = async (text: string) => {
    if (++calls > MAX_CALLS) throw new Error(`more than ${MAX_CALLS} ChatGPT Ads location lookups for one market: split it`);
    return hits(nativePayload(await call("openai_ads_search_locations", { adAccountId: accountId, query: { q: text.slice(0, 200), limit: 100 } }) as never).results);
  };
  const unresolved: Unresolved = [];
  const where = q.countries.join(", ");
  const include: Record<string, unknown>[] = [], inside = new Set<string>();
  const pick = (kind: Unresolved[number]["kind"], value: string, found: Hit[], none: string) => {
    const uniq = [...new Map(found.map(h => [h.id, h])).values()];
    if (uniq.length === 1) {
      const h = uniq[0];
      include.push({ id: h.id, type: h.type, name: h.name, country_code: h.country_code, ...(h.region_code ? { region_code: h.region_code } : {}) });
      inside.add(h.country_code); return;
    }
    unresolved.push({ kind, value, reason: uniq.length ? `${uniq.length} ChatGPT Ads locations match (${uniq.slice(0, 3).map(shown).join(", ")}): give the exact one` : none });
  };
  const countries: string[] = [];
  for (const c of q.countries) {
    const isIt = (h: Hit) => h.type === "country" && h.country_code === c;
    const name = english(c);
    if ((name && name !== c && (await search(name)).some(isIt)) || (await search(c)).some(isIt)) countries.push(c);
    else unresolved.push({ kind: "country", value: c, reason: "ChatGPT Ads lists no such country" });
  }
  for (const v of q.regions) {
    const code = v.trim().match(ISO_REGION);
    if (code && !q.countries.includes(code[1].toUpperCase())) { unresolved.push({ kind: "region", value: v, reason: `not in this market's countries (${where})` }); continue; }
    const found = (await search(v.trim())).filter(h => q.countries.includes(h.country_code) && (code
      ? h.type === "region" && h.region_code?.toUpperCase() === v.trim().toUpperCase()
      : (h.type === "region" || h.type === "market") && norm(h.name) === norm(v)));
    pick("region", v, found, code ? `ChatGPT Ads lists no region coded ${v.trim().toUpperCase()}` : `ChatGPT Ads lists no region or metro named ${v} in ${where}`);
  }
  if (q.postalCodes.length && q.countries.length !== 1) for (const v of q.postalCodes) unresolved.push({ kind: "postal_code", value: v, reason: `postal codes belong to one country, and this market has ${where}: give each country its own market` });
  else for (const v of q.postalCodes) {
    const c = q.countries[0], key = (s: string) => s.replace(/[\s-]+/g, "").toUpperCase();
    const found = (await search(v.trim())).filter(h => h.type === "postal_code" && h.country_code === c && (key(h.name) === key(v) || key(h.region_code ?? "") === key(v)));
    pick("postal_code", v, found, `ChatGPT Ads lists no postal code ${v} in ${c}`);
  }
  const whole = countries.filter(c => !inside.has(c));
  const locations = { ...(whole.length ? { countries: whole } : {}), ...(include.length ? { include } : {}) };
  return { geo: whole.length || include.length ? { locations } : {}, unresolved };
}

register("openai_ads", { kinds: ["country", "region", "postal_code"], resolve: resolveOpenAI });
