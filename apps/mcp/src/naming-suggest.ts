import type { PlanNaming } from "./media-plan/document";
import { ascii, builtInToken, type NameLevel } from "./media-plan/naming";
import { fieldRequired, readName } from "./launcher/naming-check";

export type Suggestion = { name: string; state: "ready" | "incomplete" | "needs_person"; missing: string[]; unplaced?: string[]; problems?: string[] };
export type SuggestContext = { known?: Record<string, string> };

const CODE_TOKENS: Record<string, string> = { platformCode: "platform", objectiveCode: "objective", campaignTypeCode: "campaignType", matchTypeCode: "matchType", budgetLevelCode: "budgetLevel", buyingTypeCode: "buyingType", optimizationCode: "optimization", placementCode: "placement", formatCode: "format", mediaCode: "media" };
const COUNTRIES = new Set("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UK UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW EU".split(" "));
const AMBIGUOUS_COUNTRIES = new Set("AD AI AM AS AT BE BY CO DO ID IN IS IT ME MY NO PM PR PS QA SO TO TV UM".split(" "));
export const SUGGESTION_PLACEHOLDER = "TBD";

const lower = (s: string) => s.toLowerCase();
type Part = { token: string; key: string; fmt?: string; slot: number };
const MONTH = /^20\d{2}-?(0[1-9]|1[0-2])$/;
const platformLabel = (platform: string) => platform.replace(/_ads$/, "").toUpperCase();

export function suggestName(naming: PlanNaming, platform: string, level: NameLevel, name: string, context: SuggestContext = {}): Suggestion {
  const template = naming.byPlatform?.[platform as never]?.[level] ?? naming[level];
  const sep = naming.separator ?? "_";
  const fields = naming.fields ?? {};
  const placeholder = naming.placeholder ?? SUGGESTION_PLACEHOLDER;
  const known = context.known ?? {};
  const structured = name.includes(sep);
  const words = structured
    ? name.split(sep).map((w) => w.trim().replace(/\s+/g, "-")).filter(Boolean)
    : name.split(new RegExp(`[${sep.replace(/[\\\]^-]/g, "\\$&")}_|/\\\\,;\\s]+`)).map((w) => w.trim()).filter(Boolean);
  const segments = template.split(sep).filter((x) => x !== "");
  const parts: Part[] = segments.flatMap((segment, slot) => [...segment.matchAll(/\{([a-zA-Z0-9_.]+)(?::([A-Z]+))?\}/g)].map((m) => ({ token: m[1], key: m[1].replace(/^attr\./, ""), fmt: m[2], slot })));
  const undeclared = parts.some((p) => !p.token.startsWith("custom.") && !fields[p.key] && !builtInToken(p.key) && p.key !== "month");
  const values: Record<string, string> = {};
  const atPlace = (part: Part, i: number) => i === part.slot || (structured && i === words.length - (segments.length - part.slot));
  const countryOf = (word: string) => (/^[A-Za-z]{2}$/.test(word) && COUNTRIES.has(word.toUpperCase()) ? word.toUpperCase() : null);
  const listSep = naming.listSeparator || "+";
  const countryList = (word: string) => {
    const pieces = word.split(new RegExp(`[-${listSep.replace(/[\\\]^-]/g, "\\$&")}]`));
    return pieces.length > 1 && pieces.every((x) => x === x.toUpperCase() && countryOf(x)) ? word : null;
  };
  const guessed = (key: string) => (key === "market" || key === "country") && !fields[key]?.values?.length || (key === "month" && !fields[key]?.values?.length);

  const recognizes = (part: Part, word: string, i: number): string | null => {
    const { key, fmt } = part;
    if (key === "platformCode") { const code = naming.codes?.platform?.[platform] ?? platform.toUpperCase(); return lower(word) === lower(code) ? code : null; }
    if (CODE_TOKENS[key]) {
      const dict = naming.codes?.[CODE_TOKENS[key]] ?? {};
      const byCode = Object.values(dict).find((c) => lower(c) === lower(word));
      if (byCode) return byCode;
      return Object.entries(dict).find(([k]) => lower(k) === lower(word))?.[1] ?? null;
    }
    const spec = fields[key];
    if (spec && !spec.keepSeparator) {
      const parent = spec.dependsOn ? values[spec.dependsOn] : undefined;
      const by = parent ? Object.entries(spec.valuesBy ?? {}).find(([k]) => lower(k) === lower(parent))?.[1] : undefined;
      const listed = by ?? [...(spec.values ?? []), ...Object.values(spec.valuesBy ?? {}).flat()];
      const alias = Object.entries(spec.aliases ?? {}).find(([k]) => lower(k) === lower(word));
      if (alias && (!by || by.some((v) => lower(v) === lower(alias[1])))) return alias[1];
      const hit = listed.find((v) => lower(v) === lower(word));
      if (hit) return hit;
      if (listed.length) return null;
    }
    if ((key === "market" || key === "country") && !spec?.values?.length) {
      if (countryList(word)) return word;
      const code = countryOf(word);
      if (!code) return null;
      return atPlace(part, i) || (word === code && !AMBIGUOUS_COUNTRIES.has(code) && !undeclared) ? code : null;
    }
    if (key === "month" && !spec?.values?.length) return MONTH.test(word) ? word : null;
    if ((key === "start" || key === "end") && fmt) return new RegExp(`^\\d{${fmt.length}}$`).test(word) ? word : null;
    return null;
  };
  const lists = (part: Part) => {
    const spec = fields[part.key];
    return part.key === "platformCode" || Boolean(CODE_TOKENS[part.key]) || guessed(part.key)
      || Boolean(spec && !spec.keepSeparator && ((spec.values?.length ?? 0) + Object.keys(spec.valuesBy ?? {}).length + Object.keys(spec.aliases ?? {}).length > 0))
      || ((part.key === "start" || part.key === "end") && Boolean(part.fmt));
  };

  const used = new Set<number>();
  const missing: string[] = [];
  let cursor = 0;
  let free = null as string | null;
  const takeInPlace = (index: number) => {
    if (!structured || cursor >= words.length || used.has(cursor)) return null;
    const later = parts.slice(index + 1).some((p) => lists(p) && recognizes(p, words[cursor], cursor) !== null);
    if (later) return null;
    used.add(cursor); cursor += 1;
    return words[cursor - 1];
  };
  parts.forEach((part, index) => {
    const { token, key } = part;
    if (token.startsWith("custom.")) { values[token] = naming.custom?.[token.slice(7)] ?? ""; return; }
    const spec = fields[key];
    if (spec?.keepSeparator) { free = token; return; }
    let found: string | null = null;
    if (lists(part)) {
      const order = [...words.keys()].filter((i) => i >= cursor).concat([...words.keys()].filter((i) => i < cursor));
      for (const i of order) {
        if (used.has(i)) continue;
        const v = recognizes(part, words[i], i);
        if (v !== null) { found = v; used.add(i); if (i >= cursor) cursor = i + 1; break; }
      }
      if (found === null && key === "platformCode") found = naming.codes?.platform?.[platform] ?? platform.toUpperCase();
      if (found === null && key === "month" && guessed(key)) found = takeInPlace(index);
    } else found = takeInPlace(index);
    if (found === null && known[key]) found = known[key];
    if (found === null && key === "platform" && !structured) found = naming.codes?.platform?.[platform] ?? platformLabel(platform);
    if (found !== null) { values[token] = found; return; }
    if (fieldRequired(naming, platform, key)) { values[token] = placeholder; missing.push(key); }
    else values[token] = "";
  });
  const left = words.filter((_, i) => !used.has(i));
  if (free) values[free] = left.join(sep);
  const unplaced = free ? [] : left;

  let out = template.replace(/\{([a-zA-Z0-9_.]+)(?::[A-Z]+)?\}/g, (_, token: string) => values[token] ?? "");
  out = out.split(sep).filter(Boolean).join(sep);
  if (naming.asciiOnly) out = ascii(out);
  if (naming.case === "upper") out = out.toUpperCase(); else if (naming.case === "lower") out = out.toLowerCase();
  const reading = readName(naming, platform, level, out);
  const ready = !missing.length && !unplaced.length && reading.ok && reading.name !== name;
  const problems = [
    ...(unplaced.length ? [`${unplaced.map((w) => `"${w}"`).join(", ")} of the old name ${unplaced.length === 1 ? "has" : "have"} no part of the convention: a person decides where ${unplaced.length === 1 ? "it goes" : "they go"}.`] : []),
    ...(missing.length ? [] : !reading.ok ? reading.problems : reading.name === name && !unplaced.length ? ["The convention's parts could not be told apart in this name: edit it by hand."] : []),
  ];
  const state = ready ? "ready" : unplaced.length ? "needs_person" : "incomplete";
  return { name: reading.name, state, missing, ...(unplaced.length ? { unplaced } : {}), ...(problems.length ? { problems } : {}) };
}
