import type { PlanCells, PlanDocument, PlanLine } from "./document";

export const CELL_TAG = "cell:";
export const cellParent = (line: Pick<PlanLine, "id" | "tags">) => line.tags.find(t => t.startsWith("cell-of:"))?.slice(8);
export const sameLine = (id: string, line: Pick<PlanLine, "id" | "tags">) => line.id === id || cellParent(line) === id;

const cents = (n: number) => Math.round(n * 100);
export function cellAmounts(amount: number, shares: number[]) {
  const total = cents(amount), out = shares.map(s => Math.floor(total * s + 1e-6));
  out[out.length - 1] += total - out.reduce((a, b) => a + b, 0);
  return out.map(c => c / 100);
}
export function cellShares(cells: PlanCells) {
  const given = cells.list.map(c => c.share);
  return given.every(s => s == null) ? cells.list.map(() => 1 / cells.list.length) : given.map(s => s ?? 0);
}

export function cellChecks(doc: PlanDocument) {
  const out: { code: string; message: string }[] = [];
  for (const line of doc.lines) {
    const cells = line.cells;
    if (!cells) continue;
    const ids = cells.list.map(c => c.id), codes = cells.list.map(c => c.code.toLowerCase());
    if (new Set(ids).size !== ids.length || new Set(codes).size !== codes.length) out.push({ code: "CELLS_DUPLICATE", message: `Line ${line.id}: two of its cells share an id or a code.` });
    const shares = cells.list.map(c => c.share);
    if (shares.some(s => s != null) && (shares.some(s => s == null) || Math.abs(shares.reduce<number>((a, b) => a + (b ?? 0), 0) - 1) > 0.001)) out.push({ code: "CELLS_SHARES", message: `Line ${line.id}: give every cell its share of the budget, summing to 1, or none for an even split.` });
    if (cells.split === "adset" && line.budget.level === "campaign") out.push({ code: "CELLS_CAMPAIGN_BUDGET", message: `Line ${line.id}: its cells are ad sets of one campaign, so each needs its own budget. Put the budget at ad set level, or split the cells into campaigns.` });
    if (line.copyOf && line.copyOf.level !== "campaign" && cells.split === "adset") out.push({ code: "CELLS_COPY", message: `Line ${line.id}: a copy into ad sets cannot also be split into ad set cells. Split the cells into campaigns.` });
    for (const c of cells.list) {
      for (const a of c.audienceIds ?? []) if (!doc.audiences.some(x => x.id === a)) out.push({ code: "UNKNOWN_REFERENCE", message: `Cell ${c.id} of line ${line.id} names audience ${a}, which the plan does not define.` });
      for (const cr of c.creativeIds ?? []) if (!doc.creatives.some(x => x.id === cr)) out.push({ code: "UNKNOWN_REFERENCE", message: `Cell ${c.id} of line ${line.id} names creative ${cr}, which the plan does not define.` });
    }
  }
  return out;
}

export function expandCells(doc: PlanDocument): PlanDocument {
  if (!doc.lines.some(l => l.cells)) return doc;
  const lines: PlanLine[] = [];
  for (const raw of doc.lines) {
    const { cells, ...line } = raw;
    if (!cells) { lines.push(raw); continue; }
    const amounts = cellAmounts(line.budget.amount, cellShares(cells));
    const shares = cellShares(cells);
    cells.list.forEach((c, i) => {
      lines.push({
        ...structuredClone(line),
        id: `${line.id}#${c.id}`.slice(0, 64), label: `${line.label} · ${c.label}`,
        campaignKey: cells.split === "campaign" ? `${line.campaignKey}#${c.id}`.slice(0, 64) : line.campaignKey,
        budget: { ...line.budget, amount: amounts[i], ...(line.budget.splits ? { splits: line.budget.splits.map(s => ({ ...s, amount: Math.round(s.amount * shares[i] * 100) / 100 })) } : {}) },
        ...(c.audienceIds ? { audienceIds: c.audienceIds } : {}), ...(c.creativeIds ? { creativeIds: c.creativeIds } : {}),
        ...(c.placements ? { placements: c.placements } : {}),
        ...(c.destinationUrl ? { destination: { ...line.destination, url: c.destinationUrl } } : {}),
        attributes: { ...(line.attributes ?? {}), cell: c.code },
        tags: [...line.tags.filter(t => !t.startsWith(CELL_TAG) && !t.startsWith("cell-of:")), `${CELL_TAG}${cells.split}`, `cell-of:${line.id}`].slice(-20),
      } as PlanLine);
    });
  }
  return { ...doc, lines };
}
export const cellSplit = (line: Pick<PlanLine, "tags">) => line.tags.find(t => t.startsWith(CELL_TAG))?.slice(CELL_TAG.length) as "campaign" | "adset" | undefined;
