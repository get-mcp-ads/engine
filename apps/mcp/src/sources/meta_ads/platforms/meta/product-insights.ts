export const PRODUCT_GROUPINGS = [
  "product_id",
  "product_group_content_id_breakdown",
  "product_brand_breakdown",
  "product_category_breakdown",
] as const;
export type ProductGrouping = (typeof PRODUCT_GROUPINGS)[number];

export const PRODUCT_SORTS = ["spend", "impressions", "clicks", "purchases", "purchase_value"] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export const BLOCK_DAYS = 30;
export const MAX_RANGE_DAYS = 92;

const ACTIONS = {
  purchases: "omni_purchase",
  add_to_cart: "omni_add_to_cart",
  view_content: "omni_view_content",
} as const;

export const PRODUCT_INSIGHT_FIELDS = ["spend", "impressions", "clicks", "actions", "action_values"];

export interface DateRange { since: string; until: string }

export interface ProductRow {
  key: string;
  spend: number;
  impressions: number;
  clicks: number;
  purchases: number;
  purchase_value: number;
  add_to_cart: number;
  view_content: number;
}

export interface ProductCursor {
  v: 1;
  account: string;
  group: ProductGrouping;
  sort: ProductSort;
  match: string | null;
  size: number;
  offset: number;
  campaigns: string[];
  blocks: Array<DateRange & { run: string }>;
  started: number;
}

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function toDate(value: string): number {
  if (!DATE.test(value)) throw new Error(`Invalid date ${value}; use YYYY-MM-DD.`);
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) throw new Error(`Invalid date ${value}.`);
  return time;
}

function fromDate(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

export function todayIn(timeZone: string, now: Date): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function lastDaysRange(days: number, today: string): DateRange {
  const end = toDate(today) - DAY_MS;
  return { since: fromDate(end - (days - 1) * DAY_MS), until: fromDate(end) };
}

export function rangeBlocks(range: DateRange, blockDays = BLOCK_DAYS): DateRange[] {
  const start = toDate(range.since);
  const end = toDate(range.until);
  if (start > end) throw new Error("since must not be after until.");
  const days = (end - start) / DAY_MS + 1;
  if (days > MAX_RANGE_DAYS) throw new Error(`The period covers ${days} days; at most ${MAX_RANGE_DAYS} are supported.`);
  const blocks: DateRange[] = [];
  for (let from = start; from <= end; from += blockDays * DAY_MS) {
    blocks.push({ since: fromDate(from), until: fromDate(Math.min(end, from + (blockDays - 1) * DAY_MS)) });
  }
  return blocks;
}

export function asyncReportParams(group: ProductGrouping, range: DateRange, campaignIds: string[]): Record<string, string> {
  return {
    level: "account",
    fields: PRODUCT_INSIGHT_FIELDS.join(","),
    breakdowns: group,
    time_range: JSON.stringify(range),
    time_increment: "all_days",
    export_format: "csv",
    ...(campaignIds.length ? { filtering: JSON.stringify([{ field: "campaign.id", operator: "IN", value: campaignIds }]) } : {}),
  };
}

function num(value: unknown): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

function actionValue(list: unknown, type: string): number {
  if (!Array.isArray(list)) return 0;
  const hit = list.find((item) => item && typeof item === "object" && (item as Record<string, unknown>).action_type === type) as Record<string, unknown> | undefined;
  return hit ? num(hit.value) : 0;
}

export function groupKey(row: Record<string, unknown>, group: ProductGrouping): string {
  const raw = row[group] ?? row[group.replace(/_breakdown$/, "")];
  return raw === undefined || raw === null || raw === "" ? "(not set)" : String(raw);
}

export function mergeProductRows(blocks: Record<string, unknown>[][], group: ProductGrouping): ProductRow[] {
  const merged = new Map<string, ProductRow>();
  for (const rows of blocks) {
    for (const row of rows) {
      const key = groupKey(row, group);
      const into = merged.get(key) ?? { key, spend: 0, impressions: 0, clicks: 0, purchases: 0, purchase_value: 0, add_to_cart: 0, view_content: 0 };
      into.spend += num(row.spend);
      into.impressions += num(row.impressions);
      into.clicks += num(row.clicks);
      into.purchases += actionValue(row.actions, ACTIONS.purchases);
      into.purchase_value += actionValue(row.action_values, ACTIONS.purchases);
      into.add_to_cart += actionValue(row.actions, ACTIONS.add_to_cart);
      into.view_content += actionValue(row.actions, ACTIONS.view_content);
      merged.set(key, into);
    }
  }
  return [...merged.values()];
}

export function selectRows(rows: ProductRow[], sort: ProductSort, match: string | null): ProductRow[] {
  const needle = match?.trim().toLowerCase();
  return rows
    .filter((row) => !needle || row.key.toLowerCase().includes(needle))
    .sort((a, b) => b[sort] - a[sort] || a.key.localeCompare(b.key));
}

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

export function presentRow(row: ProductRow) {
  return {
    key: row.key,
    spend: round(row.spend),
    impressions: row.impressions,
    clicks: row.clicks,
    ctr: row.impressions ? round((row.clicks / row.impressions) * 100) : null,
    cpc: row.clicks ? round(row.spend / row.clicks) : null,
    purchases: round(row.purchases),
    purchase_value: round(row.purchase_value),
    roas: row.spend ? round(row.purchase_value / row.spend) : null,
    add_to_cart: round(row.add_to_cart),
    view_content: round(row.view_content),
  };
}

export function totalsOf(rows: ProductRow[]) {
  const sum = rows.reduce<ProductRow>((acc, row) => ({
    key: "total",
    spend: acc.spend + row.spend,
    impressions: acc.impressions + row.impressions,
    clicks: acc.clicks + row.clicks,
    purchases: acc.purchases + row.purchases,
    purchase_value: acc.purchase_value + row.purchase_value,
    add_to_cart: acc.add_to_cart + row.add_to_cart,
    view_content: acc.view_content + row.view_content,
  }), { key: "total", spend: 0, impressions: 0, clicks: 0, purchases: 0, purchase_value: 0, add_to_cart: 0, view_content: 0 });
  const { key: _key, ...rest } = presentRow(sum);
  return rest;
}

function b64url(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(text: string): string {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  return new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)));
}

export function encodeCursor(cursor: ProductCursor): string {
  return b64url(JSON.stringify(cursor));
}

export function decodeCursor(value: string): ProductCursor {
  let parsed: unknown;
  try { parsed = JSON.parse(unb64url(value)); } catch { throw new Error("The cursor is not valid; start the report again without it."); }
  const c = parsed as Partial<ProductCursor>;
  const ok = c && c.v === 1
    && typeof c.account === "string"
    && PRODUCT_GROUPINGS.includes(c.group as ProductGrouping)
    && PRODUCT_SORTS.includes(c.sort as ProductSort)
    && (c.match === null || typeof c.match === "string")
    && Number.isInteger(c.size) && (c.size as number) >= 1 && (c.size as number) <= 500
    && Number.isInteger(c.offset) && (c.offset as number) >= 0
    && Array.isArray(c.campaigns) && c.campaigns.every((id) => typeof id === "string" && /^\d+$/.test(id))
    && Array.isArray(c.blocks) && c.blocks.length >= 1 && c.blocks.length <= 4
    && c.blocks.every((b) => b && /^\d+$/.test(String(b.run)) && DATE.test(String(b.since)) && DATE.test(String(b.until)))
    && typeof c.started === "number";
  if (!ok) throw new Error("The cursor is not valid; start the report again without it.");
  return c as ProductCursor;
}

type Metric = Exclude<keyof ProductRow, "key">;
const METRICS: Metric[] = ["spend", "impressions", "clicks", "purchases", "purchase_value", "add_to_cart", "view_content"];

const KEY_PATTERNS: Record<ProductGrouping, RegExp[]> = {
  product_id: [/^product[ _]id$/, /^product$/],
  product_group_content_id_breakdown: [/^product[ _]group[ _]content[ _]id/, /^product[ _]group/, /item[ _]group/],
  product_brand_breakdown: [/^product[ _]brand/, /^brand$/],
  product_category_breakdown: [/^product[ _]category/, /^category$/],
};

const NAME_PATTERNS = [/^product[ _]name$/, /^product[ _]title$/, /^title$/];

const METRIC_PATTERNS: Record<Metric, RegExp[]> = {
  spend: [/^amount spent/, /^spend$/],
  impressions: [/^impressions$/],
  clicks: [/^clicks \(all\)$/, /^clicks$/],
  purchases: [/^(actions?[:_ ])?omni_purchase$/, /^purchases$/],
  purchase_value: [/^action[ _]values?[:_ ]omni_purchase$/, /^purchases conversion value$/],
  add_to_cart: [/^(actions?[:_ ])?omni_add_to_cart$/, /^adds to cart$/],
  view_content: [/^(actions?[:_ ])?omni_view_content$/, /^content views$/],
};

export interface CsvPlan {
  key: number;
  name: number | null;
  metrics: Partial<Record<Metric, number>>;
  headers: string[];
}

const normalizeHeader = (header: string) => header.replace(/^\uFEFF/, "").trim().toLowerCase();

function findColumn(headers: string[], patterns: RegExp[], taken: Set<number>): number {
  for (const pattern of patterns) {
    const index = headers.findIndex((header, i) => !taken.has(i) && pattern.test(header));
    if (index >= 0) return index;
  }
  return -1;
}

export function csvPlan(rawHeaders: string[], group: ProductGrouping): CsvPlan {
  const headers = rawHeaders.map(normalizeHeader);
  const taken = new Set<number>();
  const key = findColumn(headers, KEY_PATTERNS[group], taken);
  if (key < 0) throw new Error(`Meta's CSV has no ${group} column (columns: ${rawHeaders.slice(0, 40).join(" | ")}).`);
  taken.add(key);
  const nameIndex = group === "product_id" ? findColumn(headers, NAME_PATTERNS, taken) : -1;
  if (nameIndex >= 0) taken.add(nameIndex);
  const metrics: Partial<Record<Metric, number>> = {};
  for (const metric of ["purchase_value", ...METRICS.filter((m) => m !== "purchase_value")] as Metric[]) {
    const index = findColumn(headers, METRIC_PATTERNS[metric], new Set([...taken, ...headers.flatMap((h, i) => (/cost|roas|\bcp[cma]\b|ctr|rate|per /.test(h) ? [i] : []))]));
    if (index >= 0) { metrics[metric] = index; taken.add(index); }
  }
  return { key, name: nameIndex >= 0 ? nameIndex : null, metrics, headers: rawHeaders };
}

export function csvNumber(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Number(value.replace(/[\s,]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function addCsvRecord(into: Map<string, ProductRow>, plan: CsvPlan, record: string[]): void {
  const id = record[plan.key]?.trim();
  if (!id && record.every((cell) => !cell.trim())) return;
  const name = plan.name === null ? "" : (record[plan.name] ?? "").trim();
  const key = !id ? "(not set)" : name && !id.includes(name) ? `${id}, ${name}` : id;
  const row = into.get(key) ?? { key, spend: 0, impressions: 0, clicks: 0, purchases: 0, purchase_value: 0, add_to_cart: 0, view_content: 0 };
  for (const metric of METRICS) {
    const index = plan.metrics[metric];
    if (index !== undefined) row[metric] += csvNumber(record[index]);
  }
  into.set(key, row);
}

export async function* csvRecords(stream: ReadableStream<Uint8Array>): AsyncGenerator<string[]> {
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let field = "";
  let record: string[] = [];
  let quoted = false;
  let pendingQuote = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const char of value) {
        if (quoted) {
          if (pendingQuote) {
            pendingQuote = false;
            if (char === '"') { field += '"'; continue; }
            quoted = false;
          } else if (char === '"') { pendingQuote = true; continue; } else { field += char; continue; }
        }
        if (char === '"' && field === "") { quoted = true; continue; }
        if (char === ",") { record.push(field); field = ""; continue; }
        if (char === "\r") continue;
        if (char === "\n") { record.push(field); yield record; record = []; field = ""; continue; }
        field += char;
      }
    }
    if (field !== "" || record.length) { record.push(field); yield record; }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export const MAX_CSV_KEYS = 150_000;

export async function aggregateCsv(stream: ReadableStream<Uint8Array>, group: ProductGrouping, into: Map<string, ProductRow>): Promise<{ plan: CsvPlan | null; records: number }> {
  let plan: CsvPlan | null = null;
  let records = 0;
  for await (const record of csvRecords(stream)) {
    if (!plan) { plan = csvPlan(record, group); continue; }
    addCsvRecord(into, plan, record);
    records += 1;
    if (into.size > MAX_CSV_KEYS) throw new Error(`The report has more than ${MAX_CSV_KEYS} rows; use a shorter period, fewer campaigns or a coarser grouping.`);
  }
  return { plan, records };
}
