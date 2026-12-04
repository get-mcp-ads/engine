import { register, type Place, type PlaceQuery } from "./index";
import { body, byName, ISO_REGION, type Call, type Row } from "./match";

const PAGE = 1000, MAX_PAGES = 50;
const ALIAS: Record<string, string> = { GB: "uk" };

async function list(call: Call, accountId: string, category: string, countryCode?: string, enough?: (page: Row[]) => boolean) {
  const rows: Row[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const r = body(await call("snapchat_get_targeting_options", { adAccountId: accountId, category, ...(countryCode ? { countryCode } : {}), limit: PAGE, ...(cursor ? { cursor } : {}) }));
    const page = (r.targeting_dimensions ?? []) as Row[];
    rows.push(...page);
    const next = r.paging?.next_link;
    cursor = typeof next === "string" ? new URL(next).searchParams.get("cursor") : null;
    if (enough?.(page) || !cursor) return { rows, complete: !cursor };
  }
  return { rows, complete: false };
}

register("snapchat_ads", {
  kinds: ["country", "region", "postal_code", "language"],
  async resolve(call, accountId, q: PlaceQuery) {
    const unresolved: Place["unresolved"] = [], miss = (kind: Place["unresolved"][number]["kind"], value: string, reason: string) => { unresolved.push({ kind, value, reason }); };
    const listed = (await list(call, accountId, "countries")).rows.map(r => r.country?.country as Row).filter(c => typeof c?.code2 === "string");
    const code = new Map<string, string>();
    for (const c of q.countries) {
      const hit = listed.find(x => x.code2.toLowerCase() === c.toLowerCase()) ?? (ALIAS[c] ? listed.find(x => x.code2.toLowerCase() === ALIAS[c]) : undefined);
      if (hit) code.set(c, hit.code2.toLowerCase()); else miss("country", c, "not among Snapchat's targetable countries");
    }
    const regions = new Map<string, string[]>(), postal = new Map<string, string[]>();
    if (q.regions.length) {
      const of = new Map<string, Row[]>();
      for (const c of q.countries) if (code.has(c)) of.set(c, (await list(call, accountId, "regions", code.get(c))).rows.map(r => r.region?.region as Row).filter(r => r?.id != null));
      for (const v of q.regions) {
        const iso = v.trim().match(ISO_REGION);
        let hits: [string, Row][];
        if (iso) {
          const c = iso[1].toUpperCase();
          if (!q.countries.includes(c)) { miss("region", v, `${c} is not a country of this market`); continue; }
          hits = (of.get(c) ?? []).filter(r => String(r.code ?? "").toLowerCase() === iso[2].toLowerCase()).map(r => [c, r]);
          if (!hits.length) { miss("region", v, `no Snapchat region coded ${iso[2].toLowerCase()} in ${c}: give its name`); continue; }
        } else {
          hits = [...of].flatMap(([c, rs]) => byName(rs, r => String(r.name ?? ""), v).map(r => [c, r] as [string, Row]));
          if (!hits.length) { miss("region", v, `no Snapchat region of this name in ${q.countries.join(", ")}`); continue; }
        }
        if (hits.length > 1) { miss("region", v, `${hits.length} Snapchat regions match (${hits.map(([c, r]) => `${r.name}, ${c}`).slice(0, 4).join("; ")}): give its ISO code`); continue; }
        const [c, r] = hits[0];
        regions.set(c, [...new Set([...(regions.get(c) ?? []), String(r.id)])]);
      }
    }
    if (q.postalCodes.length) {
      const c = q.countries[0];
      if (q.countries.length !== 1) q.postalCodes.forEach(p => miss("postal_code", p, `postal codes belong to one country, and this market has ${q.countries.join(", ")}: give each country its own market`));
      else if (q.regions.length) q.postalCodes.forEach(p => miss("postal_code", p, "this market also names regions: keep its regions or its postal codes"));
      else if (code.has(c)) {
        const key = (p: string) => p.replace(/\s+/g, "").toUpperCase(), want = new Map(q.postalCodes.map(p => [key(p), p])), found = new Map<string, string>();
        const { complete } = await list(call, accountId, "postal_codes", code.get(c), page => {
          for (const r of page) { const p = r.postal_code?.postalCode; if (typeof p === "string" && want.has(key(p))) found.set(key(p), p); }
          return found.size === want.size;
        });
        for (const [k, p] of want) if (!found.has(k)) miss("postal_code", p, complete ? `not among Snapchat's postal codes for ${c}` : `not in the first ${PAGE * MAX_PAGES} Snapchat postal codes for ${c}`);
        if (found.size) postal.set(c, [...found.values()]);
      }
    }
    let language: Record<string, unknown> | undefined;
    if (q.languages.length) {
      const langs = (await list(call, accountId, "languages")).rows.map(r => r.languages as Row).filter(l => typeof l?.id === "string");
      const ids: string[] = [];
      for (const l of q.languages) {
        const hit = langs.find(x => x.id.toLowerCase() === l.toLowerCase()) ?? langs.find(x => x.id.toLowerCase() === l.split(/[-_]/)[0].toLowerCase());
        if (hit) ids.push(hit.id); else miss("language", l, "not among Snapchat's targeting languages");
      }
      if (ids.length) language = { languages: [...new Set(ids)] };
    }
    const geos = q.countries.filter(c => code.has(c)).map(c => ({ country_code: code.get(c)!, ...(regions.has(c) ? { region_id: regions.get(c) } : {}), ...(postal.has(c) ? { postal_code: postal.get(c) } : {}) }));
    return { geo: { geos }, ...(language ? { language } : {}), unresolved };
  },
});
