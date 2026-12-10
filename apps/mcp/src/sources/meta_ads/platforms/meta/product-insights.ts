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
