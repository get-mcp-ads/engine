import type { PlanNaming } from "./document";

export type NameLevel = "campaign" | "adSet" | "ad";
const LEVEL_TOKENS: Record<NameLevel, Set<string>> = {
  campaign: new Set(["planCode", "brand", "brandCode", "market", "country", "platform", "platformCode", "objective", "objectiveCode", "funnel", "flight", "flightCode", "start", "end", "budgetLevelCode", "buyingTypeCode", "seq", "cell", "campaignType", "campaignTypeCode"]),
  adSet: new Set(),
  ad: new Set(),
};
LEVEL_TOKENS.adSet = new Set([...LEVEL_TOKENS.campaign, "lineId", "sourceKey", "audience", "audienceCode", "optimizationCode", "placementCode", "language", "matchType", "matchTypeCode"]);
LEVEL_TOKENS.ad = new Set([...LEVEL_TOKENS.adSet, "creative", "creativeCode", "creativeVersion", "formatCode", "ratio", "mediaCode"]);
export const builtInToken = (token: string) => LEVEL_TOKENS.ad.has(token.split(":")[0]);
export const ascii = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\u0153/g, "oe").replace(/\u0152/g, "OE").replace(/\u00e6/g, "ae").replace(/\u00c6/g, "AE").replace(/\u00df/g, "ss");
const pad = (n: number, w = 2) => String(n).padStart(w, "0");
export function formatDay(day: string, fmt: string) {
  const [y, m, d] = day.split("-");
  const map: Record<string, string> = { YYYY: y, YY: y.slice(2), MM: m, DD: d, YYYYMM: y + m, YYMM: y.slice(2) + m, YYYYMMDD: y + m + d, YYMMDD: y.slice(2) + m + d, DDMMYYYY: d + m + y, DDMMYY: d + m + y.slice(2), MMYYYY: m + y };
  return map[fmt];
}
export type NameResult = { name: string; unresolved: string[]; misplaced: string[] };
export function renderName(level: NameLevel, naming: Pick<PlanNaming, "campaign" | "adSet" | "ad" | "separator" | "case" | "asciiOnly" | "custom"> & { placeholder?: string; fields?: PlanNaming["fields"] }, values: Record<string, string | number | undefined | null>, dates: { start?: string; end?: string } = {}): NameResult {
  const unresolved: string[] = [], misplaced: string[] = [];
  const clean = (raw: string, field?: string) => {
    let v = naming.asciiOnly ? ascii(raw.trim()) : raw.trim();
    if (!(field && naming.fields?.[field]?.keepSeparator)) v = v.split(naming.separator).join("-");
    v = v.replace(/\s+/g, "-");
    const sep = field && naming.fields?.[field]?.keepSeparator ? naming.separator.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&") : "";
    v = naming.asciiOnly ? v.replace(new RegExp(`[^A-Za-z0-9+.${sep}-]`, "g"), "") : v.replace(new RegExp(`[^\\p{L}\\p{N}+.${sep}-]`, "gu"), "");
    return v.replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  };
  let name = naming[level].replace(/\{([a-zA-Z0-9_.]+)(?::([A-Z]+))?\}/g, (_, token: string, fmt?: string) => {
    if (token.startsWith("custom.")) { const v = naming.custom?.[token.slice(7)]; if (v == null) { unresolved.push(token); return ""; } return clean(v); }
    if (token.startsWith("attr.")) { const v = values[token]; if (v == null || v === "") { unresolved.push(token); return ""; } return clean(String(v), token.slice(5)); }
    if (!LEVEL_TOKENS[level].has(token)) {
      if (LEVEL_TOKENS.ad.has(token)) { misplaced.push(token); return ""; }
      const v = values[`attr.${token}`];
      if (v == null || v === "") { unresolved.push(token); return ""; }
      return clean(String(v), token);
    }
    if ((token === "start" || token === "end") && fmt) { const d = dates[token]; const v = d && formatDay(d, fmt); if (!v) { unresolved.push(`${token}:${fmt}`); return ""; } return v; }
    const v = values[token];
    if (v == null || v === "") { unresolved.push(token); return ""; }
    return clean(String(v));
  });
  if (naming.placeholder) name = name.split(naming.separator).map(p => p || naming.placeholder!).join(naming.separator);
  else if (unresolved.length || misplaced.length) name = name.split(naming.separator).filter(Boolean).join(naming.separator);
  if (naming.asciiOnly) name = ascii(name);
  if (naming.case === "upper") name = name.toUpperCase(); else if (naming.case === "lower") name = name.toLowerCase();
  return { name, unresolved, misplaced };
}
export function templatePattern(template: string, separator: string) {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const seen = new Set<string>();
  let body = "", last = 0;
  template.replace(/\{([a-zA-Z0-9_.]+)(?::([A-Z]+))?\}/g, (m, token: string, _f, at: number) => {
    body += esc(template.slice(last, at)); last = at + m.length;
    const group = token.replace(/\W/g, "_");
    body += seen.has(group) ? `[^${esc(separator)}]+` : `(?<${group}>[^${esc(separator)}]+)`; seen.add(group);
    return m;
  });
  body += esc(template.slice(last));
  return new RegExp(`^${body}$`, "i");
}
