import { z } from "zod";
import { memoryTarget, normalizeAccount, type MemoryTarget, type PlanPeriod } from "@get-mcp-ads/db/client-memory";
import { PLAN_LINK_LIMITS, type PlanTargetRow } from "@get-mcp-ads/db/plan-sheet-links";
import { colLetters, type Cell, type Grid, type Sheet } from "../media-plan/grid";

const column = z.string().trim().min(1).max(120).describe("Column letter (D) or the exact header text of header_row.");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use dates as YYYY-MM-DD.");

export const planMapping = z
  .object({
    header_row: z.number().int().min(1).max(5000).describe("Row holding the column headers (1-based)."),
    first_row: z.number().int().min(1).max(100_000).optional().describe("First data row. Default: the row after header_row."),
    last_row: z.number().int().min(1).max(100_000).optional().describe("Last data row. Default: the last filled row."),
    platform: z
      .object({
        column,
        values: z.record(z.string().max(120), z.string().max(40).nullable()).describe("Each value of the column mapped to a source key (meta_ads, google_ads, tiktok_ads...), to client for a whole-client row, or to null to skip the row (a total, a share row)."),
      })
      .strict()
      .optional()
      .describe("Without it, every row is a whole-client budget."),
    account_id: column.optional().describe("Column of the ad account ID. Empty cell: a budget for the whole platform."),
    group: z.object({ field: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/, "Use the naming field's name, such as market."), column }).strict().optional().describe("Naming field and the column holding its value (a market, a phase): a budget for the campaigns whose name carries that value."),
    month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Use the month as YYYY-MM.").optional().describe("The month of every row, when the sheet holds one month."),
    month_column: column.optional().describe("Column holding each row's month (a date or YYYY-MM)."),
    from_column: column.optional().describe("Row-per-period layout: column of each period's first day."),
    to_column: column.optional().describe("Row-per-period layout: column of each period's last day."),
    periods: z.array(z.object({ column, from: day, to: day }).strict()).min(1).max(31).optional().describe("Column-per-period layout: each period column with its first and last day, covering one month day after day."),
    shares_row: z.number().int().min(1).max(100_000).optional().describe("Column-per-period layout: the row holding each period's share of the monthly budget (0.18 or 18%). Each row's periods are then its amount times these shares, whatever its own period cells hold; use it when those cells are empty or hold formulas without saved values."),
    amount: column.optional().describe("Budget column: the monthly budget (with periods, optional and checked against their sum), or the period's amount in the row-per-period layout."),
    revenue: column.optional().describe("Projected revenue column, if the plan has one."),
    currency: z.string().regex(/^[A-Za-z]{3}$/, "Use an ISO currency code such as EUR.").transform((s) => s.toUpperCase()),
  })
  .strict();
export type PlanMapping = z.infer<typeof planMapping>;

export type PlanLayout = "periods" | "period_rows" | "monthly";
export type ParsedTarget = PlanTargetRow & { rows: number[] };
export type MonthSummary = { month: string; client: number | null; scopes: number; platforms: Record<string, number>; groups: number; revenue: number | null };
export type ParsedPlan = {
  sheet: string;
  layout: PlanLayout | null;
  targets: ParsedTarget[];
  months: MonthSummary[];
  skipped: { row: number; reason: string }[];
  warnings: string[];
  errors: string[];
};
export type ParseOptions = {
  tab?: string | null;
  platforms: ReadonlySet<string>;
  allowed?: (platform: string, accountId: string) => boolean;
};

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const LETTERS = /^[A-Z]{1,3}$/;
const colIndex = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(round2(n)));
const DAY_MS = 86_400_000;
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const serialDay = (n: number) => new Date(Math.round((n - 25569) * DAY_MS)).toISOString().slice(0, 10);

export function amountOf(cell: Cell | undefined): number | null | "invalid" {
  if (!cell) return null;
  if (typeof cell.value === "number") return cell.value;
  if (typeof cell.value === "boolean") return "invalid";
  let text = String(cell.value).replace(/[\s\u00a0\u202f']/g, "").replace(/(EUR|USD|GBP|CHF|\u20ac|\$|\u00a3)/gi, "");
  if (!text || text === "-" || text === "\u2014") return null;
  const negative = /^-|^\(.*\)$/.test(text);
  text = text.replace(/^[-(]|\)$/g, "");
  if (!/^\d[\d.,]*$/.test(text)) return "invalid";
  const lastDot = text.lastIndexOf("."), lastComma = text.lastIndexOf(",");
  let decimal: "." | "," | null = null;
  if (lastDot >= 0 && lastComma >= 0) decimal = lastDot > lastComma ? "." : ",";
  else if (lastComma >= 0) decimal = /^\d{1,3}(,\d{3})+$/.test(text) ? null : ",";
  else if (lastDot >= 0) decimal = /^\d{1,3}(\.\d{3})+$/.test(text) ? null : ".";
  const thousands = decimal === "." ? /,/g : decimal === "," ? /\./g : /[.,]/g;
  const value = Number(text.replace(thousands, "").replace(",", "."));
  if (!Number.isFinite(value)) return "invalid";
  return negative ? -value : value;
}

function shareOf(cell: Cell | undefined): number | null | "invalid" {
  if (!cell) return null;
  if (typeof cell.value === "string" && /%\s*$/.test(cell.value)) {
    const value = amountOf({ ...cell, value: cell.value.replace(/%\s*$/, "") });
    return typeof value === "number" ? value / 100 : value;
  }
  const value = amountOf(cell);
  return typeof value === "number" && value < 0 ? "invalid" : value;
}

export function dayOf(cell: Cell | undefined): string | null | "invalid" {
  if (!cell) return null;
  if (cell.date) return cell.date;
  if (typeof cell.value === "number") return cell.value > 20000 && cell.value < 80000 ? serialDay(cell.value) : "invalid";
  const text = String(cell.value).trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return isDay(`${iso[1]}-${iso[2]}-${iso[3]}`) ? `${iso[1]}-${iso[2]}-${iso[3]}` : "invalid";
  const eu = text.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
  if (eu) {
    const out = `${eu[3]}-${eu[2].padStart(2, "0")}-${eu[1].padStart(2, "0")}`;
    return isDay(out) ? out : "invalid";
  }
  return "invalid";
}

export function monthOf(cell: Cell | undefined): string | null | "invalid" {
  if (!cell) return null;
  const text = typeof cell.value === "string" ? cell.value.trim() : "";
  const ym = text.match(/^(20\d{2})-(0[1-9]|1[0-2])$/);
  if (ym) return `${ym[1]}-${ym[2]}`;
  const my = text.match(/^(0?[1-9]|1[0-2])[/.](20\d{2})$/);
  if (my) return `${my[2]}-${my[1].padStart(2, "0")}`;
  const d = dayOf(cell);
  return d && d !== "invalid" ? d.slice(0, 7) : d;
}

function idOf(cell: Cell | undefined): string | null | "imprecise" {
  if (!cell) return null;
  if (typeof cell.value === "number") return Number.isSafeInteger(cell.value) ? String(cell.value) : "imprecise";
  const text = String(cell.value).trim();
  return text || null;
}

function pickSheet(grid: Grid, tab: string | null | undefined): Sheet | string {
  const visible = grid.sheets.filter((s) => !s.hidden);
  if (!tab) return visible[0] ?? grid.sheets[0] ?? "The file has no readable tab.";
  const found = grid.sheets.find((s) => s.name === tab) ?? grid.sheets.find((s) => norm(s.name) === norm(tab));
  return found ?? `No tab named "${tab}". Tabs: ${grid.sheets.map((s) => `"${s.name}"`).join(", ")}.`;
}

type Key = { platform: string | null; account: string | null; targetPlatform: string | null; group: { field: string; value: string } | null; month: string };
type Bucket = Key & { rows: number[]; amount: number; periods: Map<string, PlanPeriod>; revenue: number | null; revenuePeriods: Map<string, PlanPeriod>; noSplit: boolean };

export function parsePlan(grid: Grid, mapping: PlanMapping, options: ParseOptions): ParsedPlan {
  const errors: string[] = [], warnings: string[] = [...grid.warnings], skipped: ParsedPlan["skipped"] = [];
  const picked = pickSheet(grid, options.tab);
  if (typeof picked === "string") return { sheet: options.tab ?? "", layout: null, targets: [], months: [], skipped, warnings, errors: [picked] };
  const sheet = picked;
  const empty = (layout: PlanLayout | null): ParsedPlan => ({ sheet: sheet.name, layout, targets: [], months: [], skipped, warnings, errors });

  const byRow = new Map<number, Map<number, Cell>>();
  for (const cell of sheet.cells) {
    if (!byRow.has(cell.row)) byRow.set(cell.row, new Map());
    byRow.get(cell.row)!.set(cell.col, cell);
  }
  const headers = byRow.get(mapping.header_row) ?? new Map<number, Cell>();
  const resolve = (ref: string, role: string): number | null => {
    if (LETTERS.test(ref)) return colIndex(ref);
    const hit = [...headers.values()].find((c) => norm(c.text) === norm(ref));
    if (hit) return hit.col;
    const names = [...headers.values()].sort((a, b) => a.col - b.col).map((c) => `${colLetters(c.col)} "${c.text.replace(/\s+/g, " ").slice(0, 40)}"`);
    errors.push(`${role}: no column "${ref}" in row ${mapping.header_row} of "${sheet.name}". ${names.length ? `Headers there: ${names.join(", ")}.` : "That row is empty: check header_row."} Use a column letter or the exact header text.`);
    return null;
  };

  const layout: PlanLayout | null = mapping.periods ? "periods" : mapping.from_column || mapping.to_column ? "period_rows" : mapping.month || mapping.month_column ? "monthly" : null;
  if (!layout) {
    errors.push("Say where each row's month or periods are: periods (a column per week or period), from_column and to_column (a row per period), month (one month for the whole sheet) or month_column.");
    return empty(null);
  }
  if (layout === "periods" && (mapping.from_column || mapping.to_column || mapping.month_column)) errors.push("periods cannot be combined with from_column, to_column or month_column: the periods give the month.");
  if (layout === "period_rows" && (!mapping.from_column || !mapping.to_column)) errors.push("A row-per-period layout needs both from_column and to_column.");
  if (layout === "period_rows" && (mapping.month || mapping.month_column)) errors.push("from_column and to_column give the month: omit month and month_column.");
  if (layout === "monthly" && mapping.month && mapping.month_column) errors.push("Pass month or month_column, not both.");
  if (layout !== "periods" && !mapping.amount) errors.push("amount is required: the column holding the budget.");
  if (mapping.shares_row && (layout !== "periods" || !mapping.amount)) errors.push("shares_row needs periods and amount: each row's monthly budget is split by the shares of that row.");

  let fixedMonth: string | null = mapping.month ?? null;
  if (mapping.periods) {
    const months = new Set(mapping.periods.flatMap((p) => [p.from.slice(0, 7), p.to.slice(0, 7)]));
    if (months.size !== 1) errors.push(`The period columns span ${[...months].sort().join(" and ")}: a column-per-period plan covers one month. Link one tab per month, or use a row per period.`);
    for (const p of mapping.periods) if (!isDay(p.from) || !isDay(p.to) || p.from > p.to) errors.push(`Period ${p.column} (${p.from} to ${p.to}) is not a valid range of days.`);
    const month = [...months][0];
    if (mapping.month && month && mapping.month !== month) errors.push(`month is ${mapping.month} but the periods fall in ${month}.`);
    fixedMonth = month ?? null;
  }

  for (const [key, value] of Object.entries(mapping.platform?.values ?? {}))
    if (value !== null && value !== "client" && !options.platforms.has(value)) errors.push(`platform.values maps "${key}" to "${value}", which is not a source key. Use a key such as meta_ads, google_ads or tiktok_ads, client, or null.`);

  const col = {
    platform: mapping.platform ? resolve(mapping.platform.column, "platform.column") : null,
    account: mapping.account_id ? resolve(mapping.account_id, "account_id") : null,
    group: mapping.group ? resolve(mapping.group.column, "group.column") : null,
    month: mapping.month_column ? resolve(mapping.month_column, "month_column") : null,
    from: mapping.from_column ? resolve(mapping.from_column, "from_column") : null,
    to: mapping.to_column ? resolve(mapping.to_column, "to_column") : null,
    amount: mapping.amount ? resolve(mapping.amount, "amount") : null,
    revenue: mapping.revenue ? resolve(mapping.revenue, "revenue") : null,
    periods: (mapping.periods ?? []).map((p) => ({ ...p, col: resolve(p.column, `periods ${p.column}`) })),
  };
  if (errors.length) return empty(layout);

  let shares: number[] | null = null;
  if (mapping.shares_row) {
    const row = byRow.get(mapping.shares_row);
    const read = col.periods.map((p) => shareOf(row?.get(p.col!)));
    const missing = col.periods.filter((_, i) => read[i] === null || read[i] === "invalid").map((p) => `${colLetters(p.col!)}${mapping.shares_row}`);
    if (missing.length) errors.push(`shares_row ${mapping.shares_row}: ${missing.join(", ")} ${missing.length > 1 ? "hold" : "holds"} no share (use 0.18 or 18%).`);
    else {
      let values = read as number[];
      const total = values.reduce((a, b) => a + b, 0);
      if (Math.abs(total - 100) <= 0.5) values = values.map((v) => v / 100);
      const sum = values.reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 1) > 0.005) errors.push(`The shares in row ${mapping.shares_row} add up to ${round2(sum * 100)}%: they must add up to 100%.`);
      shares = values;
    }
    if (errors.length) return empty(layout);
  }

  const lookup = new Map(Object.entries(mapping.platform?.values ?? {}).map(([k, v]) => [norm(k), v]));
  const first = mapping.first_row ?? mapping.header_row + 1;
  const last = Math.min(mapping.last_row ?? sheet.rows, sheet.rows);
  const buckets = new Map<string, Bucket>();
  const ref = (c: number | null, row: number) => (c ? `${colLetters(c)}${row}` : `row ${row}`);

  for (let row = first; row <= last; row++) {
    const cells = byRow.get(row);
    if (!cells || row === mapping.shares_row) continue;
    const at = (c: number | null) => (c ? cells.get(c) : undefined);
    const money = (c: number | null): number | null | "invalid" => (c ? amountOf(at(c)) : null);
    const amount = money(col.amount);
    const revenue = money(col.revenue);
    const periodAmounts = shares ? col.periods.map(() => null) : col.periods.map((p) => money(p.col));
    const values = [amount, revenue, ...periodAmounts];
    if (values.every((v) => v === null)) continue;
    const bad = [[col.amount, amount], [col.revenue, revenue], ...col.periods.map((p, i) => [p.col, periodAmounts[i]] as const)].filter(([, v]) => v === "invalid");
    if (bad.length) { errors.push(`${bad.map(([c]) => ref(c as number, row)).join(", ")}: not a number (${bad.map(([c]) => `"${at(c as number)?.text.slice(0, 30)}"`).join(", ")}).`); continue; }
    const negative = values.some((v) => typeof v === "number" && v < 0);
    if (negative) { errors.push(`Row ${row} has a negative amount.`); continue; }

    let platform: string | null = null, account: string | null = null, targetPlatform: string | null = null;
    if (mapping.platform) {
      const label = at(col.platform)?.text.trim() ?? "";
      if (!label) { warnings.push(`Row ${row} has amounts but no ${mapping.platform.column} value: skipped.`); skipped.push({ row, reason: "no platform" }); continue; }
      const mapped = lookup.get(norm(label));
      if (mapped === undefined) { warnings.push(`Row ${row}: "${label.slice(0, 60)}" is not in the platform mapping: skipped. Add it to platform.values (a source key, client, or null).`); skipped.push({ row, reason: `"${label.slice(0, 60)}" not mapped` }); continue; }
      if (mapped === null) { skipped.push({ row, reason: `"${label.slice(0, 60)}" mapped to skip` }); continue; }
      if (mapped !== "client") {
        const id = idOf(at(col.account));
        if (id === "imprecise") { errors.push(`${ref(col.account, row)}: the account ID is stored as a number too long to read exactly. Format that column as text in the sheet.`); continue; }
        if (id) {
          if (options.allowed && !options.allowed(mapped, id)) { warnings.push(`Row ${row}: ${mapped} account ${id} is not selected in this workspace: skipped.`); skipped.push({ row, reason: "account not selected" }); continue; }
          platform = mapped; account = normalizeAccount(mapped, id);
        } else targetPlatform = mapped;
      }
    }
    const groupValue = col.group ? at(col.group)?.text.replace(/\s+/g, " ").trim() || null : null;
    const group = groupValue && mapping.group ? { field: mapping.group.field, value: groupValue.slice(0, 80) } : null;

    let month = fixedMonth;
    let period: PlanPeriod | null = null;
    if (layout === "monthly" && col.month) {
      const m = monthOf(at(col.month));
      if (!m || m === "invalid") { errors.push(`${ref(col.month, row)}: ${m ? `"${at(col.month)?.text.slice(0, 30)}" is not a month` : "no month"} (use a date or YYYY-MM).`); continue; }
      month = m;
    }
    if (layout === "period_rows") {
      const from = dayOf(at(col.from)), to = dayOf(at(col.to));
      if (!from || from === "invalid" || !to || to === "invalid") { errors.push(`Row ${row}: ${!from || from === "invalid" ? ref(col.from, row) : ref(col.to, row)} is not a date (use a date cell or YYYY-MM-DD).`); continue; }
      if (from > to) { errors.push(`Row ${row}: the period ends (${to}) before it starts (${from}).`); continue; }
      if (from.slice(0, 7) !== to.slice(0, 7)) { errors.push(`Row ${row}: the period ${from} to ${to} crosses two months. Split it at the end of the month.`); continue; }
      month = from.slice(0, 7);
      period = { from, to, amount: (amount as number | null) ?? 0 };
    }
    if (!month) continue;

    const key = [platform ?? "", account ?? "", targetPlatform ?? "", group ? `${group.field}=${group.value.toLowerCase()}` : "", month].join("|");
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { platform, account, targetPlatform, group, month, rows: [], amount: 0, periods: new Map(), revenue: null, revenuePeriods: new Map(), noSplit: false };
      buckets.set(key, bucket);
    }
    bucket.rows.push(row);
    if (typeof revenue === "number") bucket.revenue = (bucket.revenue ?? 0) + revenue;
    if (layout === "period_rows" && period) {
      const pk = `${period.from}|${period.to}`;
      const prev = bucket.periods.get(pk);
      bucket.periods.set(pk, { ...period, amount: (prev?.amount ?? 0) + (period.amount ?? 0) });
      bucket.amount += period.amount ?? 0;
      if (typeof revenue === "number") {
        const rp = bucket.revenuePeriods.get(pk);
        bucket.revenuePeriods.set(pk, { from: period.from, to: period.to, amount: (rp?.amount ?? 0) + revenue });
      }
    } else if (layout === "periods") {
      const split = shares && typeof amount === "number" ? shares.map((share) => round2(amount * share)) : periodAmounts.every((v) => v === null) ? null : periodAmounts.map((v) => (typeof v === "number" ? v : 0));
      const sum = split ? split.reduce((a, b) => a + b, 0) : 0;
      if (!split) {
        if (typeof amount !== "number") continue;
        bucket.noSplit = true;
        warnings.push(`Row ${row}: no amount in the period columns (${col.periods.map((p) => colLetters(p.col!)).join(", ")}), so its budget is paced on a straight line. If they hold formulas, open and save the file so their values are stored.`);
      } else {
        col.periods.forEach((p, i) => {
          const pk = `${p.from}|${p.to}`;
          const prev = bucket!.periods.get(pk);
          bucket!.periods.set(pk, { from: p.from, to: p.to, amount: (prev?.amount ?? 0) + split[i] });
        });
      }
      bucket.amount += typeof amount === "number" ? amount : sum;
    } else bucket.amount += typeof amount === "number" ? amount : 0;
  }

  const targets: ParsedTarget[] = [];
  const revenueNotes = new Set<string>();
  for (const b of buckets.values()) {
    const where = `${b.platform ? `${b.platform} ${b.account}` : b.targetPlatform ?? "whole client"}${b.group ? `, ${b.group.field} ${b.group.value}` : ""}, ${b.month} (row${b.rows.length > 1 ? "s" : ""} ${b.rows.join(", ")})`;
    if (layout === "periods" && b.noSplit && b.periods.size) { errors.push(`${where}: some rows have a weekly split and others do not; fill the period columns of every row of this budget.`); continue; }
    const phasing = [...b.periods.values()].sort((x, y) => x.from.localeCompare(y.from)).map((p) => ({ from: p.from, to: p.to, amount: round2(p.amount ?? 0) }));
    const usePhasing = phasing.length > 0 && !(phasing.every((p) => p.amount === 0) && b.amount === 0);
    const budget: Record<string, unknown> = {
      metric: "budget_month", value: round2(b.amount), direction: "exact", currency: mapping.currency, month: b.month,
      ...(b.targetPlatform ? { platform: b.targetPlatform } : {}),
      ...(b.group ? { group: b.group } : {}),
      ...(usePhasing ? { phasing } : {}),
    };
    if (layout === "periods" && usePhasing && mapping.amount) {
      const sum = phasing.reduce((s, p) => s + p.amount, 0);
      if (Math.abs(sum - b.amount) > Math.max(0.005 * b.amount, 0.01))
        errors.push(`${where}: the periods add up to ${fmt(sum)}, not the monthly budget of ${fmt(b.amount)} in ${mapping.amount}. Fix the sheet, or leave amount out of the mapping to use the periods' sum.`);
    }
    const checked = memoryTarget.safeParse(budget);
    if (!checked.success) { errors.push(`${where}: ${checked.error.issues.map((i) => i.message).join(" ")}`); continue; }
    targets.push({ platform: b.platform, account_id: b.account, target: checked.data as MemoryTarget, rows: b.rows });
    if (b.revenue !== null && mapping.revenue) {
      if (b.group) { revenueNotes.add("Revenue is not saved for a group of campaigns: only budgets can target a naming group."); continue; }
      const revPhasing = [...b.revenuePeriods.values()].sort((x, y) => x.from.localeCompare(y.from)).map((p) => ({ from: p.from, to: p.to, amount: round2(p.amount ?? 0) }));
      const revenueTarget = {
        metric: "revenue", value: round2(b.revenue), direction: "min", currency: mapping.currency, month: b.month,
        ...(b.targetPlatform ? { platform: b.targetPlatform } : {}),
        ...(revPhasing.length && revPhasing.some((p) => p.amount > 0) ? { phasing: revPhasing } : {}),
      };
      const rev = memoryTarget.safeParse(revenueTarget);
      if (rev.success) targets.push({ platform: b.platform, account_id: b.account, target: rev.data as MemoryTarget, rows: b.rows });
      else revenueNotes.add(`The revenue column ${mapping.revenue} was read but not saved: ${rev.error.issues[0]?.message ?? "revenue targets are not accepted here."}`);
    }
  }
  warnings.push(...revenueNotes);
  if (!targets.length && !errors.length) errors.push(`No budget found in rows ${first} to ${last} of "${sheet.name}" with this mapping.`);
  if (targets.length > PLAN_LINK_LIMITS.targets) errors.push(`This mapping makes ${targets.length} targets; a linked sheet writes ${PLAN_LINK_LIMITS.targets} at most. Narrow first_row and last_row, or link one tab per year.`);

  const months = summarize(targets);
  for (const m of months) {
    const parts = Object.values(m.platforms).reduce((a, b) => a + b, 0);
    if (m.client !== null && m.scopes > 1 && Math.abs(parts - m.client) > Math.max(0.005 * m.client, 1))
      warnings.push(`${m.month}: the whole-client budget (${fmt(m.client)}) is not the sum of the platform and account budgets (${fmt(parts)}).`);
  }
  targets.sort((a, b) => (a.target.month ?? "").localeCompare(b.target.month ?? "") || (a.platform ?? a.target.platform ?? "").localeCompare(b.platform ?? b.target.platform ?? "") || a.target.metric.localeCompare(b.target.metric) || (a.target.group?.value ?? "").localeCompare(b.target.group?.value ?? ""));
  return { sheet: sheet.name, layout, targets, months, skipped, warnings, errors };
}

export function summarize(targets: PlanTargetRow[]): MonthSummary[] {
  const out = new Map<string, MonthSummary>();
  for (const { platform, target } of targets) {
    const month = target.month ?? "recurring";
    const m = out.get(month) ?? { month, client: null, scopes: 0, platforms: {}, groups: 0, revenue: null };
    out.set(month, m);
    if (target.metric === "revenue") { if (!platform && !target.platform) m.revenue = (m.revenue ?? 0) + target.value; continue; }
    if (target.group) { m.groups++; continue; }
    m.scopes++;
    const source = platform ?? target.platform;
    if (!source) m.client = (m.client ?? 0) + target.value;
    else m.platforms[source] = round2((m.platforms[source] ?? 0) + target.value);
  }
  return [...out.values()].sort((a, b) => a.month.localeCompare(b.month));
}

export function planFingerprint(targets: PlanTargetRow[]): string {
  return JSON.stringify(targets.map((t) => [t.platform, t.account_id, t.target]));
}

