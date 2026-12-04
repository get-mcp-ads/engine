import type { ShopifyClient } from "@get-mcp-ads/db/shopify";
import * as Q from "./queries";

export const SALES_GROUPS = ["day", "utm_source", "utm_medium", "utm_campaign", "traffic_source", "sales_channel", "discount_code", "customer_type"] as const;
export type SalesGroup = (typeof SALES_GROUPS)[number];

const PAGE = 250;
const TIME_BUDGET_MS = 22_000;
const DAY_MS = 86_400_000;

function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(instant));
  const part = (type: string) => Number(parts.find(p => p.type === type)?.value);
  return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second")) - Math.floor(instant / 1000) * 1000;
}

export function startOfDay(day: string, timeZone: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d);
  const first = wall - zoneOffsetMs(wall, timeZone);
  return new Date(wall - zoneOffsetMs(first, timeZone));
}

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

function validZone(timeZone: unknown): string {
  try { new Intl.DateTimeFormat("en-US", { timeZone: String(timeZone) }); return String(timeZone); } catch { return "UTC"; }
}

const milli = (bag: any) => Math.round(Number(bag?.shopMoney?.amount ?? 0) * 1000);
const fromMilli = (value: number) => Math.round(value) / 1000;

type Row = { orders: number; sales: number; refunded: number; units: number; newCustomerOrders: number };
const NONE = "(none)";

function keysOf(order: any, groupBy: SalesGroup, dayOf: (iso: string) => string): string[] {
  const visit = order.customerJourneySummary?.lastVisit;
  switch (groupBy) {
    case "day": return [dayOf(order.createdAt)];
    case "utm_source": return [visit?.utmParameters?.source || NONE];
    case "utm_medium": return [visit?.utmParameters?.medium || NONE];
    case "utm_campaign": return [visit?.utmParameters?.campaign || NONE];
    case "traffic_source": return [visit?.source || NONE];
    case "sales_channel": return [order.sourceName || NONE];
    case "discount_code": return order.discountCodes?.length ? [...new Set<string>(order.discountCodes)] : [NONE];
    case "customer_type": return [order.customerJourneySummary?.customerOrderIndex == null ? "unknown" : order.customerJourneySummary.customerOrderIndex <= 1 ? "new" : "returning"];
  }
}

export async function salesReport(api: ShopifyClient, input: { since: string; until: string; groupBy: SalesGroup; maxOrders: number }, now: () => number = Date.now) {
  const span = (Date.parse(input.until) - Date.parse(input.since)) / DAY_MS;
  if (span < 0 || span > 92) throw new Error("Choose an ordered period of at most 93 days.");
  const started = now();
  const zone = await api.graphql<any>(Q.SHOP_ZONE);
  const timeZone = validZone(zone.data.shop.ianaTimezone), currency: string = zone.data.shop.currencyCode;
  const from = startOfDay(input.since, timeZone), to = startOfDay(nextDay(input.until), timeZone);
  const filter = `created_at:>='${from.toISOString()}' created_at:<'${to.toISOString()}'`;
  const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const dayOf = (iso: string) => dayFormat.format(new Date(iso));

  const scope = await api.graphql<any>(Q.SALES_SCOPE, { query: filter });
  const groups = new Map<string, Row>();
  const total: Row = { orders: 0, sales: 0, refunded: 0, units: 0, newCustomerOrders: 0 };
  let read = 0, cancelled = 0, test = 0, cursor: string | null = null, more = true, lastCreatedAt: string | null = null, stopped: "max_orders" | "time" | null = null;
  while (more) {
    if (read >= input.maxOrders) { stopped = "max_orders"; break; }
    if (now() - started > TIME_BUDGET_MS) { stopped = "time"; break; }
    const page: { data: any } = await api.graphql<any>(Q.SALES_ORDERS, { first: Math.min(PAGE, input.maxOrders - read), after: cursor, query: filter });
    for (const order of page.data.orders.nodes) {
      read++;
      lastCreatedAt = order.createdAt;
      if (order.test) { test++; continue; }
      if (order.cancelledAt) { cancelled++; continue; }
      const add: Row = { orders: 1, sales: milli(order.currentTotalPriceSet), refunded: milli(order.totalRefundedSet), units: order.currentSubtotalLineItemsQuantity ?? 0,
        newCustomerOrders: order.customerJourneySummary?.customerOrderIndex != null && order.customerJourneySummary.customerOrderIndex <= 1 ? 1 : 0 };
      for (const key of keysOf(order, input.groupBy, dayOf)) {
        const row = groups.get(key) ?? { orders: 0, sales: 0, refunded: 0, units: 0, newCustomerOrders: 0 };
        for (const field of Object.keys(add) as (keyof Row)[]) row[field] += add[field];
        groups.set(key, row);
      }
      for (const field of Object.keys(add) as (keyof Row)[]) total[field] += add[field];
    }
    more = page.data.orders.pageInfo.hasNextPage;
    cursor = page.data.orders.pageInfo.endCursor;
  }
  const shape = (key: string | null, row: Row) => ({ ...(key === null ? {} : { [input.groupBy]: key }), orders: row.orders, sales: fromMilli(row.sales), refunded: fromMilli(row.refunded), units: row.units,
    averageOrderValue: row.orders ? Math.round(row.sales / row.orders) / 1000 : null, newCustomerOrders: row.newCustomerOrders });
  const ordered = [...groups.entries()].sort(input.groupBy === "day" ? ([a], [b]) => a.localeCompare(b) : ([, a], [, b]) => b.sales - a.sales || b.orders - a.orders);
  const rows = ordered.map(([key, row]) => shape(key, row));
  const complete = !more;
  const oldestReadable = new Date(now() - 60 * DAY_MS);
  return {
    shop: api.shop, since: input.since, until: input.until, timeZone, currency, groupBy: input.groupBy,
    totals: shape(null, total), rows: rows.slice(0, 200), rowsTruncated: rows.length > 200,
    coverage: {
      complete, ordersRead: read, ordersInPeriod: scope.data.ordersCount?.count ?? null, ordersInPeriodIsExact: scope.data.ordersCount?.precision === "EXACT",
      excluded: { cancelledOrders: cancelled, testOrders: test },
      ...(complete ? {} : { stoppedBecause: stopped === "time" ? "time limit of one request" : "maxOrders reached", readUpTo: lastCreatedAt,
        next: "Orders are read oldest first: the figures cover the period up to readUpTo. Ask for the rest with a later start date, or a shorter period." }),
    },
    definitions: {
      sales: "Current order total in the store currency, after order edits, returns and refunds, taxes and shipping included. Cancelled and test orders are left out.",
      refunded: "Amount refunded on those orders, already deducted from sales.",
      newCustomerOrders: "Orders that are the customer's first, when Shopify knows it.",
      ...(input.groupBy === "discount_code" ? { discount_code: "An order with several codes counts under each of them, so rows can add up to more than the totals." } : {}),
      ...(["utm_source", "utm_medium", "utm_campaign", "traffic_source"].includes(input.groupBy) ? { attribution: `Last visit before the order, as Shopify recorded it. ${NONE} means Shopify recorded no such value, not that the order had no marketing source.` } : {}),
    },
    warnings: from < oldestReadable ? [`Shopify gives this app only the orders created in the last 60 days: nothing before ${oldestReadable.toISOString().slice(0, 10)} is in these figures.`] : [],
  };
}
