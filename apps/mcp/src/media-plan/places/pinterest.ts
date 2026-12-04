import { register, type Place, type PlaceQuery } from "./index";
import { body, byName, ISO_REGION, type Call, type Row } from "./match";

async function options(call: Call, accountId: string, targetingType: string): Promise<Row> {
  const r = body(await call("pinterest_get_targeting_options", { adAccountId: accountId, targetingType }));
  const maps = (Array.isArray(r.rows) ? r.rows : [r.data]).filter((m: unknown) => m && typeof m === "object" && !Array.isArray(m));
  return Object.assign({}, ...maps);
}

register("pinterest_ads", {
  kinds: ["country", "region", "postal_code", "language"],
  async resolve(call, accountId, q: PlaceQuery) {
    const unresolved: Place["unresolved"] = [], miss = (kind: Place["unresolved"][number]["kind"], value: string, reason: string) => { unresolved.push({ kind, value, reason }); };
    const location = await options(call, accountId, "LOCATION");
    const countries = q.countries.filter(c => Object.hasOwn(location, c));
    for (const c of q.countries) if (!countries.includes(c)) miss("country", c, "not among Pinterest's targetable countries");
    const regions = new Map<string, string>();
    if (q.regions.length) {
      const geo = await options(call, accountId, "GEO");
      const all = Object.entries(geo).flatMap(([parent, v]) => Object.entries(((v as Row)?.regions ?? {}) as Record<string, Row>).map(([code, r]) => ({ code, name: String(r?.name ?? ""), country: q.countries.find(c => c === code.split("-")[0] || c === parent) })));
      const mine = all.filter(r => r.country);
      for (const v of q.regions) {
        const iso = v.trim().match(ISO_REGION);
        if (iso && !q.countries.includes(iso[1].toUpperCase())) { miss("region", v, `${iso[1].toUpperCase()} is not a country of this market`); continue; }
        const hits = iso ? mine.filter(r => r.code.toUpperCase() === v.trim().toUpperCase()) : byName(mine, r => r.name, v);
        if (!hits.length) { miss("region", v, iso ? `no Pinterest region coded ${v.trim().toUpperCase()}: give its name` : `no Pinterest region of this name in ${q.countries.join(", ")}`); continue; }
        if (hits.length > 1) { miss("region", v, `${hits.length} Pinterest regions match (${hits.slice(0, 4).map(r => `${r.name}, ${r.code}`).join("; ")}): give its ISO code`); continue; }
        regions.set(hits[0].code, hits[0].country!);
      }
    }
    for (const p of q.postalCodes) miss("postal_code", p, "Pinterest takes postal codes, but its targeting lookup lists none to check this one against: target its region or country");
    let language: Record<string, unknown> | undefined;
    if (q.languages.length) {
      const locales = Object.keys(await options(call, accountId, "LOCALE")), ids: string[] = [];
      for (const l of q.languages) {
        const hit = locales.find(x => x.toLowerCase() === l.toLowerCase()) ?? locales.find(x => x.toLowerCase() === l.split(/[-_]/)[0].toLowerCase());
        if (hit) ids.push(hit); else miss("language", l, "not among Pinterest's targeting languages");
      }
      if (ids.length) language = { LOCALE: [...new Set(ids)] };
    }
    const inside = new Set(regions.values()), whole = countries.filter(c => !inside.has(c));
    const geo = { ...(whole.length ? { LOCATION: whole } : {}), ...(regions.size ? { GEO: [...regions.keys()] } : {}) };
    return { geo, ...(language ? { language } : {}), unresolved };
  },
});
