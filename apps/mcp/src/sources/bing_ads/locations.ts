export type LocationQuery = { kind: "region" | "city" | "postal_code"; name: string; countryCode: string };
export type LocationRow = { locationId: string; displayName: string; type: string };
export type LocationAnswer = { countries: { countryCode: string; candidates: LocationRow[] }[]; places: (LocationQuery & { candidates: LocationRow[] })[] };

const DOC = "AF Afghanistan|AL Albania|DZ Algeria|AS American Samoa|AD Andorra|AO Angola|AI Anguilla|AQ Antarctica|AG Antigua and Barbuda|AR Argentina|AM Armenia|AW Aruba|AU Australia|AT Austria|AZ Azerbaijan|BS Bahamas, The|BH Bahrain|BD Bangladesh|BB Barbados|BY Belarus|BE Belgium|BZ Belize|BJ Benin|BM Bermuda|BT Bhutan|BO Bolivia|AN Bonaire, Curacao, Saba, Sint Eustatius, Sint Maarten|BA Bosnia and Herzegovina|BW Botswana|BR Brazil|BN Brunei|BG Bulgaria|BF Burkina Faso|BI Burundi|CV Cabo Verde|KH Cambodia|CM Cameroon|CA Canada|KY Cayman Islands|CF Central African Republic|TD Chad|CL Chile|CN China|CX Christmas Island|CC Cocos (Keeling) Islands|CO Colombia|KM Comoros|CG Congo|CD Congo (DRC)|CK Cook Islands|CR Costa Rica|CI Cote d'Ivoire|HR Croatia|CY Cyprus|CZ Czech Republic|DK Denmark|DJ Djibouti|DM Dominica|DO Dominican Republic|EC Ecuador|EG Egypt|SV El Salvador|GQ Equatorial Guinea|ER Eritrea|EE Estonia|ET Ethiopia|FK Falkland Islands|FO Faroe Islands|FJ Fiji Islands|FI Finland|FR France|GF French Guiana|PF French Polynesia|GA Gabon|GM Gambia, The|GE Georgia|DE Germany|GH Ghana|GI Gibraltar|GR Greece|GL Greenland|GD Grenada|GP Guadeloupe|GU Guam|GT Guatemala|GN Guinea|GW Guinea-Bissau|GY Guyana|HT Haiti|HN Honduras|HK Hong Kong SAR|HU Hungary|IS Iceland|IN India|ID Indonesia|IQ Iraq|IE Ireland|IL Israel|IT Italy|JM Jamaica|JP Japan|JO Jordan|KZ Kazakhstan|KE Kenya|KI Kiribati|KR Korea|KW Kuwait|KG Kyrgyzstan|LA Laos|LV Latvia|LB Lebanon|LS Lesotho|LR Liberia|LY Libya|LI Liechtenstein|LT Lithuania|LU Luxembourg|MO Macao SAR|MK North Macedonia, Former Yugoslav Republic of|MG Madagascar|MW Malawi|MY Malaysia|MV Maldives|ML Mali|MT Malta|MH Marshall Islands|MQ Martinique|MR Mauritania|MU Mauritius|YT Mayotte|MX Mexico|FM Micronesia|MD Moldova|MC Monaco|MN Mongolia|ME Montenegro|MS Montserrat|MA Morocco|MZ Mozambique|MM Myanmar|NA Namibia|NR Nauru|NP Nepal|NL Netherlands|NC New Caledonia|NZ New Zealand|NI Nicaragua|NE Niger|NG Nigeria|NU Niue|NF Norfolk Island|MP Northern Mariana Islands|NO Norway|OM Oman|PK Pakistan|PW Palau|PS Palestinian Authority|PA Panama|PG Papua New Guinea|PY Paraguay|PE Peru|PH Philippines|PN Pitcairn Islands|PL Poland|PT Portugal|PR Puerto Rico|QA Qatar|RE Reunion|RO Romania|RU Russia|RW Rwanda|SH Saint Helena|KN Saint Kitts and Nevis|LC Saint Lucia|PM Saint Pierre and Miquelon|VC Saint Vincent and the Grenadines|WS Samoa|SM San Marino|ST Sao Tome and Principe|SA Saudi Arabia|SN Senegal|RS Serbia|SC Seychelles|SL Sierra Leone|SG Singapore|SK Slovakia|SI Slovenia|SB Solomon Islands|SO Somalia|ZA South Africa|ES Spain|LK Sri Lanka|SR Suriname|SZ Swaziland|SE Sweden|CH Switzerland|TW Taiwan|TJ Tajikistan|TZ Tanzania|TH Thailand|TL Timor-Leste|TG Togo|TK Tokelau|TO Tonga|TT Trinidad and Tobago|TN Tunisia|TR Turkiye|TM Turkmenistan|TC Turks and Caicos Islands|TV Tuvalu|UG Uganda|UA Ukraine|AE United Arab Emirates|GB United Kingdom|US United States|UY Uruguay|UZ Uzbekistan|VU Vanuatu|VA Vatican City|VE Venezuela|VN Vietnam|VG Virgin Islands, British|VI Virgin Islands, U.S.|WF Wallis and Futuna|YE Yemen|ZM Zambia|ZW Zimbabwe";
const COUNTRY_NAMES: Record<string, string> = Object.fromEntries(DOC.split("|").map(e => [e.slice(0, 2), e.slice(3)]));
export const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/&/g, " and ").replace(/\bst\.?\s/g, "saint ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const regionNames = (() => { try { return new Intl.DisplayNames(["en"], { type: "region" }); } catch { return null; } })();
export const countryNames = (cc: string) => new Set([COUNTRY_NAMES[cc], (() => { try { return regionNames?.of(cc); } catch { return undefined; } })()].filter((x): x is string => !!x).map(norm));
const typeOf = (t: string) => t.toLowerCase().replace(/[^a-z]/g, "");
const REGION = new Set(["state", "subgeography", "region", "province"]);
const postal = (s: string) => s.toUpperCase().replace(/\s+/g, "");
const MAX_BYTES = 400 * 1024 * 1024, MAX_CANDIDATES = 20;

export function csvLine(line: string): string[] {
  const out: string[] = []; let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch; }
    else if (ch === '"') quoted = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out;
}

export function checkFileUrl(raw: unknown): URL {
  const u = typeof raw === "string" ? new URL(raw) : null;
  if (!u || u.protocol !== "https:" || u.username || u.password || u.port || !/^[a-z0-9-]+\.blob\.core\.windows\.net$/.test(u.hostname)) throw new Error("Microsoft Advertising returned an unexpected location file link.");
  return u;
}

async function* lines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const first = await reader.read();
  if (first.done) return;
  const head = first.value, rest = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(head); }, async pull(c) { const r = await reader.read(); if (r.done) c.close(); else c.enqueue(r.value); }, cancel(e) { return reader.cancel(e); } });
  const plain = head[0] === 0x1f && head[1] === 0x8b ? rest.pipeThrough(new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>) : rest;
  const text = plain.getReader(), decoder = new TextDecoder("utf-8");
  let carry = "", bytes = 0;
  for (;;) {
    const r = await text.read();
    if (r.done) break;
    bytes += r.value.byteLength;
    if (bytes > MAX_BYTES) { await text.cancel(); throw new Error("Microsoft's location file is larger than expected; nothing was matched."); }
    carry += decoder.decode(r.value, { stream: true });
    const parts = carry.split(/\r?\n/);
    carry = parts.pop() ?? "";
    yield* parts;
  }
  carry += decoder.decode();
  if (carry) yield carry;
}

export async function searchLocations(fileUrl: unknown, countries: string[], places: LocationQuery[], fetcher: typeof fetch = fetch): Promise<LocationAnswer> {
  const url = checkFileUrl(fileUrl);
  const res = await fetcher(url.toString(), { redirect: "manual", signal: AbortSignal.timeout(90_000) });
  if (!res.ok || !res.body) throw new Error(`Microsoft's location file could not be read (HTTP ${res.status}).`);
  const wanted = new Map(countries.map(cc => [cc, countryNames(cc)]));
  const asks = places.map(p => { const [name, ...within] = p.name.split(",").map(norm).filter(Boolean); return { p, name: p.kind === "postal_code" ? postal(p.name) : name, within: p.kind === "city" ? within : [], names: countryNames(p.countryCode), candidates: [] as LocationRow[] }; });
  const byName = new Map<string, typeof asks>();
  for (const a of asks) byName.set(`${a.p.kind}|${a.name}`, [...(byName.get(`${a.p.kind}|${a.name}`) ?? []), a]);
  const found = new Map(countries.map(cc => [cc, [] as LocationRow[]]));
  const kinds = new Set<string>([...(countries.length ? ["country"] : []), ...places.map(p => p.kind)]);
  let col: Record<string, number> | null = null;
  for await (const line of lines(res.body)) {
    if (!line.trim()) continue;
    const cells = csvLine(line.replace(/^﻿/, ""));
    if (!col) {
      col = Object.fromEntries(cells.map((c, i) => [c.trim(), i]));
      if (["Location Id", "Bing Display Name", "Location Type", "Status"].some(k => col![k] == null)) throw new Error("Microsoft's location file does not have the expected columns.");
      continue;
    }
    if (cells[col.Status]?.trim() !== "Active") continue;
    const row: LocationRow = { locationId: cells[col["Location Id"]].trim(), displayName: cells[col["Bing Display Name"]].trim(), type: cells[col["Location Type"]].trim() };
    const type = typeOf(row.type), kind = type === "postalcode" ? "postal_code" : type === "city" ? "city" : REGION.has(type) ? "region" : type === "country" ? "country" : null;
    if (!kind || !kinds.has(kind) || !/^\d+$/.test(row.locationId)) continue;
    if (kind === "country") { for (const [cc, names] of wanted) if (names.has(norm(row.displayName))) found.get(cc)!.push(row); continue; }
    const parts = row.displayName.split("|").map(s => s.trim()), country = norm(parts.at(-1) ?? "");
    for (const a of byName.get(`${kind}|${kind === "postal_code" ? postal(parts[0]) : norm(parts[0])}`) ?? []) {
      if (!a.names.has(country) || a.candidates.length >= MAX_CANDIDATES) continue;
      if (a.within.every(w => parts.slice(1, -1).some(x => norm(x) === w))) a.candidates.push(row);
    }
  }
  return { countries: countries.map(cc => ({ countryCode: cc, candidates: found.get(cc)! })), places: asks.map(a => ({ ...a.p, candidates: a.candidates })) };
}
