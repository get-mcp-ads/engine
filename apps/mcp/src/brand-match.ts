const WORD = "0-9a-z\u00e0-\u00f6\u00f8-\u00ff\u0153";
const GAP = `[^${WORD}]`;
const ACCENTS: Record<string, string> = { a: "a\u00e0-\u00e4", e: "e\u00e8-\u00eb", i: "i\u00ec-\u00ef", o: "o\u00f2-\u00f6", u: "u\u00f9-\u00fc", c: "c\u00e7", n: "n\u00f1", y: "y\u00ff" };
const PATTERN_BYTES = 6000;
export const SEARCH_CONSOLE_BYTES = 2000;
export const SEARCH_CONSOLE_RETRY_BYTES = 600;
const MAX_STEM_FILTERS = 4;

export const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

export function foldBrand(text: string): string {
  return text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\u0153/g, "oe").replace(/\u00e6/g, "ae").replace(/\u00df/g, "ss").replace(/[^0-9a-z]+/g, " ").trim();
}
export const brandTokens = (text: string) => foldBrand(text).split(" ").filter(Boolean);
export const singular = (token: string) => (token.length >= 4 && token.endsWith("s") && !token.endsWith("ss") ? token.slice(0, -1) : token);

function wordAtoms(token: string): string[] {
  const base = singular(token);
  const atoms = [...base].map((ch) => (ACCENTS[ch] ? `[${ACCENTS[ch]}]` : ch));
  return /[a-z]$/.test(base) && base.length >= 3 ? [...atoms, "s?"] : atoms;
}
export const tokenPattern = (token: string) => wordAtoms(token).join("");

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

function termSequences(tokens: string[], reorder: boolean): string[][] {
  const orders = reorder && tokens.length >= 2 && tokens.length <= 3 && tokens.every((t) => t.length >= 3) && new Set(tokens).size === tokens.length
    ? permutations(tokens) : [tokens];
  return orders.map((order) => order.flatMap((t, i) => (i ? [`${GAP}*`, ...wordAtoms(t)] : wordAtoms(t))));
}

function oneGroup(p: string): boolean {
  if (!p.startsWith("(?:")) return false;
  let depth = 0, inClass = false;
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (inClass) { if (ch === "]") inClass = false; continue; }
    if (ch === "[") inClass = true;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0 && i < p.length - 1) return false;
  }
  return true;
}
function topLevelAlternation(p: string): boolean {
  let depth = 0, inClass = false;
  for (const ch of p) {
    if (inClass) { if (ch === "]") inClass = false; continue; }
    if (ch === "[") inClass = true;
    else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "|" && depth === 0) return true;
  }
  return false;
}
const grouped = (p: string) => (oneGroup(p) ? p : `(?:${p})`);

export function factorAlternatives(sequences: string[][]): string {
  const memo = new Map<string, string>();
  const key = (s: string[]) => s.join("\u0001");
  const factor = (list: string[][]): string => {
    const unique = [...new Map(list.map((s) => [key(s), s])).values()].sort((a, b) => key(a).localeCompare(key(b)));
    const id = unique.map(key).join("\u0002");
    const known = memo.get(id);
    if (known !== undefined) return known;
    let out: string;
    if (unique.length === 1) out = unique[0].join("");
    else {
      const first = unique[0];
      let head = 0;
      while (unique.every((s) => head < s.length && s[head] === first[head])) head++;
      let tail = 0;
      while (unique.every((s) => tail < s.length - head && s[s.length - 1 - tail] === first[first.length - 1 - tail])) tail++;
      if (head || tail) {
        const middles = unique.map((s) => s.slice(head, s.length - tail));
        const empty = middles.some((m) => !m.length), rest = middles.filter((m) => m.length);
        const inner = factor(rest);
        const plain = rest.length === 1 && rest[0].length === 1 && !/[?*]$/.test(rest[0][0]);
        const middle = empty ? (plain ? `${inner}?` : `${grouped(inner)}?`) : topLevelAlternation(inner) ? grouped(inner) : inner;
        out = first.slice(0, head).join("") + middle + first.slice(first.length - tail).join("");
      } else {
        const tries: string[] = [];
        for (const end of [0, 1]) {
          const sets = new Map<string, string[][]>();
          for (const s of unique) {
            const piece = end ? s[s.length - 1] : s[0];
            sets.set(piece, [...(sets.get(piece) ?? []), s]);
          }
          if (sets.size < unique.length) tries.push(`(?:${[...sets.values()].map(factor).join("|")})`);
        }
        out = tries.length ? tries.reduce((a, b) => (b.length < a.length ? b : a)) : `(?:${unique.map((s) => s.join("")).join("|")})`;
      }
    }
    memo.set(id, out);
    return out;
  };
  return factor(sequences);
}

function build(terms: string[], reorder: boolean) {
  const alt = grouped(factorAlternatives(terms.flatMap((t) => termSequences(t.split(" "), reorder))));
  return {
    any: `(?i).*(?:^|${GAP})${alt}(?:${GAP}|$).*`,
    pure: `(?i)^${GAP}*(?:www[.])?${alt}(?:[.][a-z]{2,6}(?:[.][a-z]{2})?)?${GAP}*$`,
  };
}

export type BrandSegment = "pure" | "modifier";
export type BrandMatcher = {
  terms: string[];
  any: string;
  pure: string;
  stems: (bytes?: number) => string[];
  matches: (query: string) => boolean;
  segment: (query: string) => BrandSegment | null;
};

const js = (pattern: string) => new RegExp(pattern.replace(/^\(\?i\)/, ""), "iu");

export function brandMatcher(input: string[]): BrandMatcher {
  const folded = [...new Set(input.map(foldBrand).filter((t) => t.length >= 2))];
  if (!folded.length) throw new Error("brand_terms holds no letters or digits.");
  const kept: string[] = [];
  for (const term of folded) if (!kept.some((k) => js(build([k], true).pure).test(term))) kept.push(term);
  let reorder = true;
  let patterns = build(kept, true);
  if (utf8Bytes(patterns.pure) > PATTERN_BYTES) { reorder = false; patterns = build(kept, false); }
  if (utf8Bytes(patterns.pure) > PATTERN_BYTES) throw new Error("brand_terms are too many or too long to match in one read: keep the brand's names and its frequent misspellings.");
  const words = [...new Set(kept.map((t) => t.split(" ").map(singular).reduce((a, b) => (b.length > a.length ? b : a))))].sort((a, b) => a.length - b.length);
  const loose = words.filter((w, i) => !words.slice(0, i).some((shorter) => w.includes(shorter)));
  const stems = (bytes = SEARCH_CONSOLE_RETRY_BYTES): string[] => {
    const listed = (atom: string) => atom.replace(/(.)-(.)/gu, (_, a: string, b: string) => Array.from({ length: b.codePointAt(0)! - a.codePointAt(0)! + 1 }, (_, i) => String.fromCodePoint(a.codePointAt(0)! + i)).join(""));
    const filter = (list: string[]) => `(?i).*${grouped(factorAlternatives(list.map((w) => wordAtoms(w).filter((a) => a !== "s?").map(listed))))}.*`;
    const cut: string[][] = [];
    for (const w of loose) {
      const last = cut[cut.length - 1];
      if (last && utf8Bytes(filter([...last, w])) <= bytes) last.push(w);
      else if (utf8Bytes(filter([w])) <= bytes) cut.push([w]);
      else throw new Error(`The brand word "${w}" does not fit a Search Console filter of ${bytes} bytes.`);
    }
    if (cut.length > MAX_STEM_FILTERS) throw new Error(`The brand terms need more than ${MAX_STEM_FILTERS} Search Console filters of ${bytes} bytes: keep the brand's names and its frequent misspellings.`);
    return cut.map(filter);
  };
  const any = js(patterns.any), pure = js(patterns.pure);
  const clean = (q: string) => q.normalize("NFC");
  return {
    terms: kept, any: patterns.any, pure: patterns.pure, stems,
    matches: (q) => any.test(clean(q)),
    segment: (q) => (pure.test(clean(q)) ? "pure" : any.test(clean(q)) ? "modifier" : null),
  };
}
