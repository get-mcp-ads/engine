import { z } from "zod";
import { builtOnce, zodToJsonSchema } from "./json-schema";
import { refuse } from "./errors";

export const OPEN_PRODUCT_SET_TOOL = "open_product_set";
export const PRODUCT_SET_DATA_TOOL = "meta_get_product_set_products";

const nativeId = z.string().trim().regex(/^\d{1,30}$/);

export const openProductSetSchema = z.object({
  accountId: z.string().trim().min(1).max(128).describe("Selected Meta ad account, as listed for the workspace (act_ prefix optional)."),
  productSetId: nativeId.optional().describe("Product set to show. Give this or catalogId."),
  catalogId: nativeId.optional().describe("Catalog to show whole, when no product set is meant."),
  after: z.string().max(2000).optional().describe("Cursor for the next page, from a previous page."),
  before: z.string().max(2000).optional().describe("Not needed: to go back, pass the after cursor that led to the previous page."),
  limit: z.number().int().min(1).max(50).optional().describe("Products per page, 10 by default."),
}).strict().superRefine((args, ctx) => {
  if (Boolean(args.productSetId) === Boolean(args.catalogId)) ctx.addIssue({ code: "custom", message: "Give exactly one of productSetId or catalogId." });
});
export type OpenProductSetArgs = z.infer<typeof openProductSetSchema>;

export const OPEN_PRODUCT_SET_DEFINITION = {
  name: OPEN_PRODUCT_SET_TOOL,
  title: "Product set preview",
  description: "Show the products of a Meta catalog product set (or of a whole catalog) in an interactive card: thumbnail, price and sale price, availability, and each product's eligibility for ads with Meta's issue labels, plus the set's filter in plain words and a link to Commerce Manager. The card pages through every product on its own. Read-only. " +
    "Use it when the person wants to see, browse or check the products of a set or catalog. Find set IDs with meta_get_catalog_products (includeProductSets) or from the ad set's promoted_object; never guess them. For counts or totals without the card, use meta_get_product_set_products.",
  get inputSchema() { return builtOnce(this, () => zodToJsonSchema(openProductSetSchema, { $refStrategy: "none" }) as Record<string, unknown>); },
  annotations: { title: "Product set preview", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
};

type Row = Record<string, unknown>;
type Block = { type: string; text?: string; [key: string]: unknown };
export type ProductSetResult = { content: Block[]; isError?: boolean; structuredContent?: Row; _meta?: Row };

const rec = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? v as Row : {});
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);

export type FilterCondition = { field: string; label: string; text: string; values?: string[]; negative?: boolean };
export type FilterRule = { match: "all" | "any"; summary: string; conditions: FilterCondition[] };

const FIELD_LABELS: Record<string, string> = {
  price_amount: "Price", sale_price_amount: "Sale price", brand: "Brand", name: "Name", product_type: "Product type",
  availability: "Availability", currency: "Currency", retailer_id: "Content ID", category: "Category", condition: "Condition",
  gender: "Gender", color: "Color", size: "Size", google_product_category: "Google category", description: "Description",
};
const fieldLabel = (field: string) => FIELD_LABELS[field] ?? field;
const plural = (field: string) => field === "brand" ? "brands" : field === "name" ? "names" : `${fieldLabel(field).toLowerCase()} terms`;

const NEGATIVE = new Set(["neq", "not_contains", "i_not_contains", "is_not_any", "not_starts_with", "i_not_starts_with"]);
const OPS: Record<string, string> = {
  eq: "is", neq: "is not", gt: ">", gte: "≥", lt: "<", lte: "≤", contains: "contains", i_contains: "contains",
  not_contains: "doesn't contain", i_not_contains: "doesn't contain", starts_with: "starts with", i_starts_with: "starts with",
  not_starts_with: "doesn't start with", i_not_starts_with: "doesn't start with", is_any: "is any of", is_not_any: "is none of",
};

type Leaf = { field: string; op: string; value: string | string[] };
type Node = { leaf: Leaf } | { group: "and" | "or"; children: Node[] };

function parseNode(raw: unknown): Node[] {
  const out: Node[] = [];
  for (const [key, value] of Object.entries(rec(raw))) {
    if ((key === "and" || key === "or") && Array.isArray(value)) {
      out.push({ group: key, children: value.flatMap(parseNode) });
      continue;
    }
    for (const [op, v] of Object.entries(rec(value))) out.push({ leaf: { field: key, op, value: Array.isArray(v) ? v.map(String) : String(v) } });
  }
  return out;
}

function money(cents: string, currency: string | undefined): string {
  const n = Number(cents) / 100;
  if (!Number.isFinite(n)) return cents;
  const amount = Number.isInteger(n) ? String(n) : n.toFixed(2);
  return currency === "EUR" ? `€${amount}` : currency === "USD" ? `$${amount}` : currency === "GBP" ? `£${amount}` : currency ? `${amount} ${currency}` : amount;
}

const allLeaves = (nodes: Node[]): Leaf[] => nodes.flatMap(n => "leaf" in n ? [n.leaf] : allLeaves(n.children));

function phrase(c: FilterCondition): string {
  if (c.field === "group") return `${c.label}: ${c.text}`;
  if (c.negative && c.values && c.text.startsWith("excludes")) return `Excludes ${c.values.length} ${plural(c.field)}`;
  return `${c.label} ${c.text}`;
}

function describeNodes(nodes: Node[], group: "and" | "or", currency: string | undefined): FilterCondition[] {
  const shown = (l: Leaf) => l.field.endsWith("_amount") && typeof l.value === "string" ? money(l.value, currency) : Array.isArray(l.value) ? l.value.join(", ") : `"${l.value}"`;
  const single = (l: Leaf): FilterCondition => ({ field: l.field, label: fieldLabel(l.field), text: `${OPS[l.op] ?? l.op} ${shown(l)}`, negative: NEGATIVE.has(l.op), ...(Array.isArray(l.value) ? { values: l.value } : {}) });
  const leaves = nodes.filter((n): n is { leaf: Leaf } => "leaf" in n).map(n => n.leaf);
  const out: FilterCondition[] = [];
  const used = new Set<Leaf>();
  if (group === "and") {
    const byBound = new Map<string, Leaf[]>();
    for (const l of leaves) if ((l.field === "price_amount" || l.field === "sale_price_amount") && typeof l.value === "string") byBound.set(`${l.op}:${l.value}`, [...(byBound.get(`${l.op}:${l.value}`) ?? []), l]);
    for (const ls of byBound.values()) {
      if (ls.length < 2 || new Set(ls.map(l => l.field)).size < 2) continue;
      out.push({ field: "price_amount", label: "Price", text: `${OPS[ls[0].op] ?? ls[0].op} ${shown(ls[0])}`, negative: false });
      ls.forEach(l => used.add(l));
    }
  }
  const buckets = new Map<string, Leaf[]>();
  for (const l of leaves) {
    if (used.has(l)) continue;
    const key = `${l.field}|${l.op}`;
    buckets.set(key, [...(buckets.get(key) ?? []), l]);
  }
  for (const ls of buckets.values()) {
    const l = ls[0];
    if (ls.length === 1) { out.push(single(l)); continue; }
    const values = ls.flatMap(x => Array.isArray(x.value) ? x.value : [x.value]);
    const negative = NEGATIVE.has(l.op);
    const op = OPS[l.op] ?? l.op;
    const text = negative && group === "and" ? `excludes ${values.length}` : negative ? `${op} at least one of ${values.length}` : group === "or" ? `${op} any of ${values.length}` : `${op} all of ${values.length}`;
    out.push({ field: l.field, label: fieldLabel(l.field), text, values, negative });
  }
  for (const n of nodes) {
    if ("leaf" in n) continue;
    const inner = describeNodes(n.children, n.group, currency);
    if (n.group === group || inner.length === 1) { out.push(...inner); continue; }
    out.push({ field: "group", label: n.group === "or" ? "Any of" : "All of", text: inner.map(phrase).join(n.group === "or" ? " or " : " and "), values: inner.map(phrase) });
  }
  return out;
}

export function describeFilter(filter: string | undefined): FilterRule | null {
  if (!filter) return null;
  let tree: unknown;
  try { tree = JSON.parse(filter); } catch { return null; }
  let nodes = parseNode(tree);
  let match: "all" | "any" = "all";
  if (nodes.length === 1 && "group" in nodes[0]) { match = nodes[0].group === "or" ? "any" : "all"; nodes = nodes[0].children; }
  if (!nodes.length) return null;
  const currency = allLeaves(nodes).find(l => l.field === "currency" && l.op === "eq" && typeof l.value === "string")?.value as string | undefined;
  const conditions = describeNodes(nodes, match === "any" ? "or" : "and", currency);
  return { match, summary: conditions.map(phrase).join(match === "any" ? " or " : " · "), conditions };
}

function parsed(result: ProductSetResult): Row | undefined {
  const inline = rec(result.structuredContent?.result);
  if (Object.keys(inline).length) return inline;
  const first = result.content.find(b => b.type === "text" && typeof b.text === "string");
  try { const body = rec(JSON.parse(String(first?.text))); return Object.keys(rec(body.result)).length ? rec(body.result) : body; } catch { return undefined; }
}

export function productSetModelText(data: Row): string {
  const set = rec(data.product_set), catalog = rec(data.catalog), counts = rec(data.eligibility);
  const what = str(set.name) ? `Product set "${set.name}" (${set.id})` : `Catalog "${catalog.name ?? catalog.id}"`;
  const total = typeof data.total === "number" ? `${data.total.toLocaleString("en-US")} products` : "products";
  const shown = Array.isArray(data.products) ? data.products.length : 0;
  const issues = Number(counts.not_approved ?? 0) + Number(counts.issues ?? 0);
  const page = issues ? ` On this page: ${counts.not_approved ?? 0} not approved, ${counts.issues ?? 0} with issues.` : " Every product on this page is eligible.";
  return `${what} in catalog "${catalog.name ?? catalog.id}": ${total}. The card shows them ${shown} at a time with eligibility, prices and availability, and pages on its own.${page} Do not list the products again; answer in one or two sentences.`;
}

export async function openProductSet(raw: Record<string, unknown>, deps: {
  workspaceId: string;
  accountName?: (accountId: string) => Promise<string | null>;
  sealThumbnail?: (accountId: string, catalogId: string, productId: string) => Promise<string | null>;
  admit: (accountId: string) => Promise<ProductSetResult | null>;
  call: (tool: string, args: Record<string, unknown>) => Promise<ProductSetResult>;
}): Promise<ProductSetResult> {
  const input = openProductSetSchema.safeParse(raw);
  if (!input.success) {
    return refuse(`Invalid product set request: ${input.error.issues.map(i => i.message).join(" ")} Nothing was read.`, {
      code: "BAD_ARGUMENTS", recoverable: false, human_action_required: false,
      next_action: "Retry with accountId and one of productSetId or catalogId.",
    });
  }
  const args = input.data;
  const refused = await deps.admit(args.accountId);
  if (refused) return refused;
  const result = await deps.call(PRODUCT_SET_DATA_TOOL, {
    adAccountId: args.accountId,
    ...(args.productSetId ? { productSetId: args.productSetId } : { catalogId: args.catalogId }),
    limit: args.limit ?? 10,
    ...(args.before ? { before: args.before } : args.after ? { after: args.after } : {}),
  });
  if (result.isError) return result;
  const page = parsed(result);
  const error = page?.error;
  if (!page || error) {
    const message = typeof error === "string" ? error : str(rec(error).message) ?? "Meta returned no readable product list.";
    return refuse(`${message} Nothing is shown.`, {
      code: "PLATFORM_ERROR", recoverable: true, human_action_required: false,
      next_action: "Check the set ID with meta_get_catalog_products (includeProductSets), then retry once.",
    });
  }
  const filter = describeFilter(str(rec(page.product_set).filter));
  const catalogId = str(rec(page.catalog).id);
  if (deps.sealThumbnail && catalogId && Array.isArray(page.products)) {
    page.products = await Promise.all(page.products.map(async (p: unknown) => {
      const row = rec(p);
      const id = str(row.id);
      const link = id ? await deps.sealThumbnail!(args.accountId, catalogId, id) : null;
      return link ? { ...row, thumbnail: link } : row;
    }));
  }
  const data: Row = {
    platform: "meta_ads",
    workspaceId: deps.workspaceId,
    account: { id: args.accountId, name: (await deps.accountName?.(args.accountId)) ?? null },
    request: { productSetId: args.productSetId ?? null, catalogId: args.catalogId ?? null, limit: args.limit ?? 10 },
    ...page,
    product_set: page.product_set ? { ...rec(page.product_set), filter: undefined, filter_rule: filter } : null,
    read_at: new Date().toISOString(),
  };
  return { content: [{ type: "text", text: productSetModelText(data) }], structuredContent: data };
}
