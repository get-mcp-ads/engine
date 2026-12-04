const LIGATURES: Record<string, string> = { "\u0153": "oe", "\u00e6": "ae", "\u00df": "ss" };

export function foldForSearch(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\u0153\u00e6\u00df]/g, (letter) => LIGATURES[letter] ?? letter)
    .replace(/\s+/g, " ")
    .trim();
}

function words(value: string): string {
  return ` ${value.replace(/[^\p{L}\p{N}]+/gu, " ")}`;
}

function compact(value: string): string {
  return value.replace(/[^\p{L}\p{N}]+/gu, "");
}

function rank(name: string, query: string): number {
  const bare = compact(query);
  if (name.startsWith(query)) return 0;
  if (bare && words(name).includes(` ${words(query).trim()}`)) return 1;
  if (name.includes(query)) return 2;
  if (bare && compact(name).includes(bare)) return 2;
  return -1;
}

export function filterByName<T extends { name: string }>(
  items: readonly T[],
  query: string,
): T[] {
  const folded = foldForSearch(query);
  if (!folded) return [...items];
  return items
    .map((item, index) => ({
      item,
      index,
      rank: rank(foldForSearch(item.name), folded),
    }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.item);
}
