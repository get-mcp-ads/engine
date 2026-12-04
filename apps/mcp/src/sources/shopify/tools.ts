import { z } from "zod";
import { ShopifyClient, shopifyShopDomain } from "@get-mcp-ads/db/shopify";
import type { ToolShape } from "../../registry";
import * as Q from "./queries";
import { salesReport, SALES_GROUPS } from "./sales";

type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (args: Record<string, unknown>) => Promise<unknown>): void };

export type ShopifyConfig = { shop: string; accessToken: string; fetch?: typeof fetch };

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });

function register(c: Collector, name: string, description: string, shape: ToolShape, handler: (args: Record<string, any>) => Promise<unknown>) {
  const schema = z.object(shape).strict();
  c.tool(name, description, shape, async args => handler(schema.parse(args)));
}

const shop = { shop: z.string().trim().min(1).max(80).describe("The connected store's myshopify.com domain, for example my-store.myshopify.com.") };
const id = (kind: string) => z.string().trim().regex(/^(gid:\/\/shopify\/[A-Za-z]+\/)?\d{1,20}$/, `Use the ${kind} ID, numeric or gid://shopify/${kind}/…`);
const productId = id("Product").describe("The product, by its numeric ID or gid://shopify/Product/… ID.");
const search = (example: string) => z.string().trim().max(500).optional().describe(`Shopify search filter, for example ${example}.`);
const after = z.string().max(2000).optional().describe("Cursor of the previous page (pageInfo.endCursor), to read the next one.");
const limit = (max: number, fallback: number) => z.number().int().min(1).max(max).default(fallback).describe(`Rows per page, ${max} at most.`);
const confirm = z.boolean().default(false).describe("False previews the change and applies nothing. True applies the change the person approved.");
const amount = z.union([z.string().trim().regex(/^\d{1,9}(\.\d{1,3})?$/), z.number().nonnegative().max(999_999_999)]);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, "Use a real date, YYYY-MM-DD.");

function gid(kind: string, value: string): string {
  const match = /^(?:gid:\/\/shopify\/([A-Za-z]+)\/)?(\d{1,20})$/.exec(value);
  if (!match || (match[1] && match[1] !== kind)) throw new Error(`Expected a Shopify ${kind} ID.`);
  return `gid://shopify/${kind}/${match[2]}`;
}

type UserError = { message: string; field?: string[] | null; code?: string | null };
const userErrorText = (errors: UserError[]) => errors.slice(0, 5).map(e => `${e.message}${e.field?.length ? ` (${e.field.join(".")})` : ""}`).join("; ");
function refuseOn(errors: UserError[] | undefined | null, what: string, suffix = "Nothing was changed.") {
  if (errors?.length) throw new Error(`Shopify refused ${what}: ${userErrorText(errors)}. ${suffix}`);
}

const money = (value: string | number) => (typeof value === "number" ? String(Math.round(value * 1000) / 1000) : value);
const sameMoney = (a: unknown, b: unknown) => a != null && b != null && Number(a) === Number(b);

function client(config: ShopifyConfig, args: Record<string, any>): ShopifyClient {
  if (shopifyShopDomain(args.shop) !== config.shop) throw new Error("This store is not the one this connection reaches.");
  return new ShopifyClient(config.shop, config.accessToken, { fetch: config.fetch });
}

export function registerShopifyReads(c: Collector, config: ShopifyConfig) {
  register(c, "shopify_get_shop", "Read a Shopify store's identity: name, domains, currency, timezone, Shopify plan and number of products.", shop,
    async a => {
      const { data } = await client(config, a).graphql<any>(Q.SHOP);
      return ok({ shop: data.shop, productsCount: data.productsCount });
    });

  register(c, "shopify_list_products", "List a Shopify store's products with status, vendor, type, tags, total stock, price range and main image. Filter with Shopify's search syntax and page with the cursor.", {
    ...shop, query: search("status:active tag:summer, or title:hoodie*"),
    sortBy: z.enum(["UPDATED_AT", "CREATED_AT", "TITLE", "INVENTORY_TOTAL", "PUBLISHED_AT", "VENDOR", "PRODUCT_TYPE"]).default("UPDATED_AT"),
    descending: z.boolean().default(true).describe("True puts the highest or most recent first."),
    limit: limit(50, 25), after,
  }, async a => {
    const { data } = await client(config, a).graphql<any>(Q.PRODUCTS, { first: a.limit, after: a.after ?? null, query: a.query ?? null, sortKey: a.sortBy, reverse: a.descending });
    return ok({ shop: config.shop, products: data.products.nodes, pageInfo: data.products.pageInfo });
  });

  register(c, "shopify_get_product", "Read one Shopify product: description, SEO fields, collections, and each variant with price, compare-at price, SKU, stock and its inventory item.", {
    ...shop, productId: id("Product"), variantLimit: limit(100, 50), after,
  }, async a => {
    const { data } = await client(config, a).graphql<any>(Q.PRODUCT, { id: gid("Product", a.productId), variants: a.variantLimit, after: a.after ?? null });
    if (!data.product) throw new Error("This product does not exist in this store.");
    const { variants, ...product } = data.product;
    return ok({ shop: config.shop, product, variants: variants.nodes, pageInfo: variants.pageInfo });
  });

  register(c, "shopify_list_collections", "List a Shopify store's collections with their handle and number of products.", {
    ...shop, query: search("title:sale*"), limit: limit(100, 50), after,
  }, async a => {
    const { data } = await client(config, a).graphql<any>(Q.COLLECTIONS, { first: a.limit, after: a.after ?? null, query: a.query ?? null });
    return ok({ shop: config.shop, collections: data.collections.nodes, pageInfo: data.collections.pageInfo });
  });

  register(c, "shopify_list_locations", "List the locations where a Shopify store keeps stock, with their city and country and whether they fulfil online orders.", {
    ...shop, includeInactive: z.boolean().default(false),
  }, async a => {
    const { data } = await client(config, a).graphql<any>(Q.LOCATIONS, { first: 50, includeInactive: a.includeInactive });
    return ok({ shop: config.shop, locations: data.locations.nodes, possiblyTruncated: data.locations.pageInfo.hasNextPage });
  });

  register(c, "shopify_get_inventory", "Read stock by variant and location in a Shopify store: available, on hand, committed and incoming quantities. Filter by product, or by variant search such as a SKU.", {
    ...shop, productId: id("Product").optional().describe("Only the variants of this product."),
    query: search("sku:TSHIRT-M, or inventory_quantity:<5"), limit: limit(20, 20), after,
  }, async a => {
    const filter = [a.productId ? `product_id:${gid("Product", a.productId).split("/").pop()}` : "", a.query ?? ""].filter(Boolean).join(" ");
    const { data } = await client(config, a).graphql<any>(Q.INVENTORY, { first: a.limit, after: a.after ?? null, query: filter || null });
    const variants = data.productVariants.nodes.map((v: any) => ({
      variantId: v.id, name: v.displayName, sku: v.sku, product: v.product, inventoryItemId: v.inventoryItem.id, tracked: v.inventoryItem.tracked,
      sellsWhenOutOfStock: v.inventoryPolicy === "CONTINUE", totalAvailable: v.inventoryQuantity,
      locations: v.inventoryItem.inventoryLevels.nodes.map((l: any) => ({ locationId: l.location.id, location: l.location.name, ...Object.fromEntries(l.quantities.map((q: any) => [q.name, q.quantity])) })),
      moreLocations: v.inventoryItem.inventoryLevels.pageInfo.hasNextPage,
    }));
    return ok({ shop: config.shop, variants, pageInfo: data.productVariants.pageInfo });
  });

  register(c, "shopify_list_orders", "List a Shopify store's orders from the last 60 days: status, totals in the store currency, discount codes, sales channel, and the visit that led to the order with its UTM parameters. No customer name, e-mail, phone or address is read.", {
    ...shop, query: search("created_at:>=2026-11-01 financial_status:paid, or discount_code:WELCOME10"),
    sortBy: z.enum(["CREATED_AT", "PROCESSED_AT", "UPDATED_AT", "TOTAL_PRICE", "ORDER_NUMBER"]).default("CREATED_AT"),
    descending: z.boolean().default(true).describe("True puts the most recent or highest first."),
    limit: limit(50, 25), after,
  }, async a => {
    const { data } = await client(config, a).graphql<any>(Q.ORDERS, { first: a.limit, after: a.after ?? null, query: a.query ?? null, sortKey: a.sortBy, reverse: a.descending });
    return ok({ shop: config.shop, orders: data.orders.nodes, pageInfo: data.orders.pageInfo, window: "Shopify gives this app the orders created in the last 60 days." });
  });

  register(c, "shopify_get_order", "Read one Shopify order with its line items: products, variants, SKUs, quantities, unit prices and discounts, plus totals and the visit that led to it. No customer name, e-mail, phone or address is read.", {
    ...shop, orderId: id("Order"), lineLimit: limit(100, 50), after,
  }, async a => {
    const { data } = await client(config, a).graphql<any>(Q.ORDER, { id: gid("Order", a.orderId), lines: a.lineLimit, after: a.after ?? null });
    if (!data.order) throw new Error("This order does not exist in this store, or is older than the 60 days Shopify gives this app.");
    const { lineItems, ...order } = data.order;
    return ok({ shop: config.shop, order, lineItems: lineItems.nodes, pageInfo: lineItems.pageInfo });
  });

  register(c, "shopify_get_sales_report", "Total a Shopify store's orders over a period, grouped by day, UTM source, medium or campaign, traffic source, sales channel, discount code or new versus returning customers. Returns orders, sales, refunds, units and average order value in the store currency, and says whether every order of the period was read. Covers the last 60 days.", {
    ...shop, since: date.describe("First day, inclusive, YYYY-MM-DD, in the store's timezone."), until: date.describe("Last day, inclusive, YYYY-MM-DD, in the store's timezone."),
    groupBy: z.enum(SALES_GROUPS).default("day").describe("How to split the period. UTM and source values come from the last visit before the order."),
    maxOrders: z.number().int().min(250).max(5000).default(2500).describe("Orders read at most, oldest first. A period with more is reported as partial."),
  }, async a => ok(await salesReport(client(config, a), a as { since: string; until: string; groupBy: (typeof SALES_GROUPS)[number]; maxOrders: number })));

  register(c, "shopify_list_customers", "List a Shopify store's customers as anonymous records: number of orders, amount spent, tags, account state, locale and Shopify's spend tier and RFM group. No name, e-mail, phone or address is read.", {
    ...shop, query: search("orders_count:>3, or tag:vip"),
    sortBy: z.enum(["UPDATED_AT", "CREATED_AT", "ID"]).default("UPDATED_AT"),
    descending: z.boolean().default(true), limit: limit(50, 25), after,
  }, async a => {
    const { data } = await client(config, a).graphql<any>(Q.CUSTOMERS, { first: a.limit, after: a.after ?? null, query: a.query ?? null, sortKey: a.sortBy, reverse: a.descending });
    return ok({ shop: config.shop, customers: data.customers.nodes, pageInfo: data.customers.pageInfo });
  });

  register(c, "shopify_list_discounts", "List a Shopify store's discounts, code and automatic: title, status, dates, summary, and for codes the code, uses so far and usage limit.", {
    ...shop, query: search("status:active, or title:BLACKFRIDAY*"), limit: limit(50, 25), after,
  }, async a => {
    const { data } = await client(config, a).graphql<any>(Q.DISCOUNTS, { first: a.limit, after: a.after ?? null, query: a.query ?? null });
    const discounts = data.discountNodes.nodes.map((n: any) => {
      const { __typename, codes, ...rest } = n.discount ?? {};
      return { id: n.id, type: __typename, ...rest, ...(codes ? { codes: codes.nodes.map((x: any) => x.code) } : {}) };
    });
    return ok({ shop: config.shop, discounts, pageInfo: data.discountNodes.pageInfo });
  });
}

const PRODUCT_STATUS = ["ACTIVE", "DRAFT", "ARCHIVED", "UNLISTED"] as const;
const INVENTORY_REASONS = ["correction", "cycle_count_available", "received", "restock", "damaged", "shrinkage", "promotion", "quality_control", "safety_stock", "other"] as const;

export function registerShopifyWrites(c: Collector, config: ShopifyConfig) {
  register(c, "shopify_update_product", "Change a Shopify product's title, status, vendor, product type, description or SEO fields. The preview lists each field with its current and new value; nothing changes until the person approves it. ACTIVE puts the product on sale where it is published; ARCHIVED or DRAFT takes it off sale. Prices, stock and tags have their own tools; nothing is ever deleted.", {
    ...shop, productId,
    title: z.string().trim().min(1).max(255).optional().describe("New product title."),
    status: z.enum(PRODUCT_STATUS).optional().describe("ACTIVE sells the product; DRAFT and ARCHIVED hide it; UNLISTED keeps it reachable by link only."),
    vendor: z.string().trim().max(255).optional().describe("New vendor name."), productType: z.string().trim().max(255).optional().describe("New product type, the store's own category."),
    descriptionHtml: z.string().max(50_000).optional().describe("The whole description, as HTML. It replaces the current one."),
    seoTitle: z.string().trim().max(255).optional().describe("Title shown by search engines."), seoDescription: z.string().trim().max(1000).optional().describe("Description shown by search engines."),
    confirm,
  }, async a => {
    const api = client(config, a), productId = gid("Product", a.productId);
    const { data } = await api.graphql<any>(Q.PRODUCT_STATE, { id: productId });
    const current = data.product;
    if (!current) throw new Error("This product does not exist in this store.");
    const wanted: Record<string, [unknown, unknown]> = {
      title: [current.title, a.title], status: [current.status, a.status], vendor: [current.vendor, a.vendor], productType: [current.productType, a.productType],
      descriptionHtml: [current.descriptionHtml, a.descriptionHtml], seoTitle: [current.seo?.title ?? null, a.seoTitle], seoDescription: [current.seo?.description ?? null, a.seoDescription],
    };
    const changed = Object.entries(wanted).filter(([, [from, to]]) => to !== undefined && to !== from);
    const short = (v: unknown) => (typeof v === "string" && v.length > 400 ? `${v.slice(0, 400)}… (${v.length} characters)` : v);
    const change = { shop: config.shop, productId, productTitle: current.title, changes: Object.fromEntries(changed.map(([field, [from, to]]) => [field, { from: short(from), to: short(to) }])),
      ...(a.status && a.status !== current.status ? { effect: a.status === "ACTIVE" ? "The product goes on sale on the channels it is published to." : "The product stops being sold." } : {}) };
    if (!changed.length) return ok({ applied: false, unchanged: true, action: "shopify_update_product", change, message: "The product already has these values." });
    if (!a.confirm) return ok({ applied: false, action: "shopify_update_product", change, message: "Preview only. Show these changes to the person; apply them with confirm:true once approved." });
    const fields = Object.fromEntries(changed.filter(([f]) => !f.startsWith("seo")).map(([field, [, to]]) => [field, to]));
    const seo = Object.fromEntries(changed.filter(([f]) => f.startsWith("seo")).map(([field, [, to]]) => [field === "seoTitle" ? "title" : "description", to]));
    const result = await api.graphql<any>(Q.PRODUCT_UPDATE, { product: { id: productId, ...fields, ...(Object.keys(seo).length ? { seo } : {}) } }, { write: true });
    refuseOn(result.data.productUpdate?.userErrors, "the product update");
    return ok({ applied: true, action: "shopify_update_product", change, product: result.data.productUpdate.product });
  });

  register(c, "shopify_update_product_tags", "Add tags to a Shopify product, remove tags from it, or both, leaving its other tags untouched. The preview shows the tags before and after; nothing changes until the person approves it.", {
    ...shop, productId,
    add: z.array(z.string().trim().min(1).max(255)).max(50).default([]).describe("Tags to add."),
    remove: z.array(z.string().trim().min(1).max(255)).max(50).default([]).describe("Tags to remove."),
    confirm,
  }, async a => {
    const api = client(config, a), productId = gid("Product", a.productId);
    if (!a.add.length && !a.remove.length) throw new Error("Give at least one tag to add or remove.");
    const { data } = await api.graphql<any>(Q.PRODUCT_STATE, { id: productId });
    if (!data.product) throw new Error("This product does not exist in this store.");
    const key = (t: string) => t.toLowerCase();
    const currentTags: string[] = data.product.tags;
    const has = new Set(currentTags.map(key)), removing = new Set((a.remove as string[]).map(key));
    const clash = (a.add as string[]).filter(t => removing.has(key(t)));
    if (clash.length) throw new Error(`The same tag is both added and removed: ${clash.join(", ")}.`);
    const toAdd = [...new Map((a.add as string[]).filter(t => !has.has(key(t))).map(t => [key(t), t])).values()];
    const toRemove = currentTags.filter(t => removing.has(key(t)));
    const change = { shop: config.shop, productId, productTitle: data.product.title, tagsBefore: currentTags, adding: toAdd, removing: toRemove,
      tagsAfter: [...currentTags.filter(t => !removing.has(key(t))), ...toAdd], notOnProduct: (a.remove as string[]).filter(t => !has.has(key(t))) };
    if (!toAdd.length && !toRemove.length) return ok({ applied: false, unchanged: true, action: "shopify_update_product_tags", change, message: "The product's tags already match." });
    if (!a.confirm) return ok({ applied: false, action: "shopify_update_product_tags", change, message: "Preview only. Show the tags before and after to the person; apply with confirm:true once approved." });
    if (toAdd.length) {
      const added = await api.graphql<any>(Q.TAGS_ADD, { id: productId, tags: toAdd }, { write: true });
      refuseOn(added.data.tagsAdd?.userErrors, "the new tags");
    }
    if (toRemove.length) {
      const removed = await api.graphql<any>(Q.TAGS_REMOVE, { id: productId, tags: toRemove }, { write: true });
      refuseOn(removed.data.tagsRemove?.userErrors, "the tag removal", toAdd.length ? `The tags to add (${toAdd.join(", ")}) were added; no tag was removed.` : "Nothing was changed.");
    }
    const after = await api.graphql<any>(Q.PRODUCT_STATE, { id: productId }).catch(() => null);
    return ok({ applied: true, action: "shopify_update_product_tags", change, tags: after?.data.product?.tags ?? null, verified: Boolean(after) });
  });

  register(c, "shopify_update_variant_prices", "Change the price or compare-at price of one or more variants of a Shopify product, in the store currency. The preview shows each variant's current and new price and the change in percent. Applying requires the current price seen in the preview, so a price that moved meanwhile is never overwritten. All variants change together or none does.", {
    ...shop, productId,
    variants: z.array(z.object({
      variantId: id("ProductVariant"),
      price: amount.optional().describe("New price, in the store currency."),
      compareAtPrice: amount.nullable().optional().describe("New compare-at price (the crossed-out one). Null removes it."),
      expectedPrice: amount.optional().describe("Required to apply: the variant's current price shown by the preview."),
    }).strict()).min(1).max(50).describe("The variants to reprice, 50 at most, all of this product."),
    confirm,
  }, async a => {
    const api = client(config, a), productId = gid("Product", a.productId);
    const { data } = await api.graphql<any>(Q.PRODUCT_PRICES, { id: productId });
    if (!data.product) throw new Error("This product does not exist in this store.");
    const known = new Map<string, any>(data.product.variants.nodes.map((v: any) => [v.id, v]));
    const seen = new Set<string>();
    const rows = (a.variants as any[]).map(v => {
      const variantId = gid("ProductVariant", v.variantId), current = known.get(variantId);
      if (!current) throw new Error(data.product.variants.pageInfo.hasNextPage
        ? `Variant ${variantId} is not among this product's first 250 variants, which is as far as this tool reads.`
        : `Variant ${variantId} does not belong to this product.`);
      if (seen.has(variantId)) throw new Error(`Variant ${variantId} is listed twice.`);
      seen.add(variantId);
      if (v.price === undefined && v.compareAtPrice === undefined) throw new Error(`Give a price or a compare-at price for variant ${variantId}.`);
      const price = v.price === undefined ? undefined : money(v.price);
      const compareAtPrice = v.compareAtPrice === undefined ? undefined : v.compareAtPrice === null ? null : money(v.compareAtPrice);
      const priceChanges = price !== undefined && !sameMoney(price, current.price);
      const compareChanges = compareAtPrice !== undefined && !(compareAtPrice === null ? current.compareAtPrice === null : sameMoney(compareAtPrice, current.compareAtPrice));
      const finalPrice = Number(price ?? current.price), finalCompare = compareAtPrice === undefined ? current.compareAtPrice : compareAtPrice;
      return { variantId, name: current.displayName, sku: current.sku, expectedPrice: v.expectedPrice, priceChanges, compareChanges,
        currentPrice: current.price, newPrice: priceChanges ? price : current.price,
        currentCompareAtPrice: current.compareAtPrice, newCompareAtPrice: finalCompare,
        priceChangePercent: priceChanges && Number(current.price) > 0 ? Math.round((finalPrice / Number(current.price) - 1) * 1000) / 10 : priceChanges ? null : 0,
        ...(finalCompare !== null && Number(finalCompare) <= finalPrice ? { note: "The compare-at price is not above the price, so no crossed-out price is shown." } : {}),
        input: { id: variantId, ...(priceChanges ? { price } : {}), ...(compareChanges ? { compareAtPrice } : {}) } };
    });
    const changing = rows.filter(r => r.priceChanges || r.compareChanges);
    const view = rows.map(({ input, expectedPrice, priceChanges, compareChanges, ...row }) => ({ ...row, changes: priceChanges || compareChanges }));
    const change = { shop: config.shop, productId, productTitle: data.product.title, currency: data.shop.currencyCode, variants: view };
    if (!changing.length) return ok({ applied: false, unchanged: true, action: "shopify_update_variant_prices", change, message: "These variants already have these prices." });
    if (!a.confirm) return ok({ applied: false, action: "shopify_update_variant_prices", change, message: "Preview only. Show the current and new prices to the person. To apply, repeat with confirm:true and each variant's expectedPrice set to its currentPrice." });
    const stale = changing.filter(r => r.expectedPrice === undefined || !sameMoney(r.expectedPrice, r.currentPrice));
    if (stale.length) throw new Error(`The expected price is missing or no longer current for ${stale.map(r => r.name).join(", ")}. Preview again before confirming. Nothing was changed.`);
    const result = await api.graphql<any>(Q.VARIANT_PRICES_UPDATE, { productId, variants: changing.map(r => r.input) }, { write: true });
    refuseOn(result.data.productVariantsBulkUpdate?.userErrors, "the price change");
    return ok({ applied: true, action: "shopify_update_variant_prices", change, variants: result.data.productVariantsBulkUpdate.productVariants });
  });

  register(c, "shopify_set_inventory", "Set the available stock of inventory items at given locations in a Shopify store, to exact quantities. The preview shows the current quantity and the difference for each line. Applying requires the current quantity seen in the preview: Shopify refuses the change if stock moved meanwhile, for example after a sale.", {
    ...shop,
    items: z.array(z.object({
      inventoryItemId: id("InventoryItem"), locationId: id("Location"),
      quantity: z.number().int().min(0).max(1_000_000_000).describe("The available quantity to set."),
      expectedQuantity: z.number().int().min(-1_000_000_000).max(1_000_000_000).optional().describe("Required to apply: the current available quantity shown by the preview."),
    }).strict()).min(1).max(25).describe("The stock lines to set, 25 at most: one inventory item at one location each."),
    adjustmentReason: z.enum(INVENTORY_REASONS).default("correction").describe("Why the stock changes, as recorded in Shopify's inventory history."),
    confirm,
  }, async a => {
    const api = client(config, a);
    const items = (a.items as any[]).map(i => ({ ...i, inventoryItemId: gid("InventoryItem", i.inventoryItemId), locationId: gid("Location", i.locationId) }));
    const keys = items.map(i => `${i.inventoryItemId}|${i.locationId}`);
    if (new Set(keys).size !== keys.length) throw new Error("The same inventory item and location is listed twice.");
    const { data } = await api.graphql<any>(Q.inventoryLevelsQuery(items.length), Object.fromEntries(items.flatMap((i, n) => [[`item${n}`, i.inventoryItemId], [`location${n}`, i.locationId]])));
    const rows = items.map((item, n) => {
      const found = data[`i${n}`];
      if (!found) throw new Error(`Inventory item ${item.inventoryItemId} does not exist in this store.`);
      if (!found.inventoryLevel) throw new Error(`Inventory item ${item.inventoryItemId} is not stocked at location ${item.locationId}. Stock it there in Shopify first.`);
      if (!found.tracked) throw new Error(`Shopify does not track stock for ${found.variants.nodes[0]?.displayName ?? item.inventoryItemId}. Turn on inventory tracking for it in Shopify first.`);
      const quantities = Object.fromEntries(found.inventoryLevel.quantities.map((q: any) => [q.name, q.quantity]));
      return { inventoryItemId: item.inventoryItemId, locationId: item.locationId, location: found.inventoryLevel.location.name,
        variant: found.variants.nodes[0]?.displayName ?? null, product: found.variants.nodes[0]?.product?.title ?? null, sku: found.sku,
        currentAvailable: quantities.available as number, onHand: quantities.on_hand as number, newAvailable: item.quantity as number,
        difference: item.quantity - quantities.available, expectedQuantity: item.expectedQuantity as number | undefined };
    });
    const changing = rows.filter(r => r.difference !== 0);
    const change = { shop: config.shop, reason: a.adjustmentReason, items: rows.map(({ expectedQuantity, ...row }) => row) };
    if (!changing.length) return ok({ applied: false, unchanged: true, action: "shopify_set_inventory", change, message: "Stock is already at these quantities." });
    if (!a.confirm) return ok({ applied: false, action: "shopify_set_inventory", change, message: "Preview only. Show the current and new quantities to the person. To apply, repeat with confirm:true and each line's expectedQuantity set to its currentAvailable." });
    const missing = changing.filter(r => r.expectedQuantity === undefined);
    if (missing.length) throw new Error("Each line needs expectedQuantity, the current quantity from the preview. Nothing was changed.");
    const result = await api.graphql<any>(Q.INVENTORY_SET, {
      input: { name: "available", reason: a.adjustmentReason, quantities: changing.map(r => ({ inventoryItemId: r.inventoryItemId, locationId: r.locationId, quantity: r.newAvailable, changeFromQuantity: r.expectedQuantity })) },
      key: crypto.randomUUID(),
    }, { write: true });
    const errors: UserError[] = result.data.inventorySetQuantities?.userErrors ?? [];
    if (errors.some(e => e.code === "CHANGE_FROM_QUANTITY_STALE")) throw new Error("Stock moved since the preview, so Shopify applied nothing. Preview again to see the current quantities.");
    refuseOn(errors, "the stock change");
    return ok({ applied: true, action: "shopify_set_inventory", change, adjustment: result.data.inventorySetQuantities.inventoryAdjustmentGroup });
  });

  register(c, "shopify_create_discount_code", "Create a discount code in a Shopify store: a percentage or a fixed amount off the whole order, or off chosen products or collections. The preview states exactly what the code gives, to whom and until when; nothing is created until the person approves it. Existing discounts are never changed or deleted.", {
    ...shop,
    code: z.string().trim().regex(/^[A-Za-z0-9_-]{3,40}$/, "Use 3 to 40 letters, digits, hyphens or underscores.").describe("The code customers type at checkout."),
    title: z.string().trim().min(1).max(255).optional().describe("Internal name of the discount. Defaults to the code."),
    percentage: z.number().gt(0).max(100).optional().describe("Percent off, for example 15 for 15%. Give this or amountOff, not both."),
    amountOff: amount.optional().describe("Fixed amount off, in the store currency. Give this or percentage, not both."),
    productIds: z.array(id("Product")).max(50).optional().describe("Limit the discount to these products. Omit for the whole order."),
    collectionIds: z.array(id("Collection")).max(50).optional().describe("Limit the discount to these collections. Omit for the whole order."),
    minimumSubtotal: amount.optional().describe("Minimum order subtotal for the code to apply, in the store currency."),
    startsAt: z.string().datetime({ offset: true }).optional().describe("When the code starts working, ISO 8601 with offset. Defaults to now."),
    endsAt: z.string().datetime({ offset: true }).optional().describe("When the code stops working, ISO 8601 with offset. Omit for no end date."),
    usageLimit: z.number().int().min(1).max(10_000_000).optional().describe("Total number of times the code can be used. Omit for no limit."),
    oncePerCustomer: z.boolean().default(false).describe("True lets each customer use the code once."),
    combinesWithProductDiscounts: z.boolean().default(false).describe("True lets the code be used together with product discounts."),
    combinesWithOrderDiscounts: z.boolean().default(false).describe("True lets the code be used together with other order discounts."),
    combinesWithShippingDiscounts: z.boolean().default(false).describe("True lets the code be used together with shipping discounts."),
    confirm,
  }, async a => {
    const api = client(config, a);
    if ((a.percentage === undefined) === (a.amountOff === undefined)) throw new Error("Give either percentage or amountOff.");
    if (a.productIds?.length && a.collectionIds?.length) throw new Error("Limit the discount to products or to collections, not both.");
    if (a.amountOff !== undefined && Number(a.amountOff) <= 0) throw new Error("amountOff must be above zero.");
    const startsAt = a.startsAt ?? new Date().toISOString();
    if (a.endsAt && Date.parse(a.endsAt) <= Date.parse(startsAt)) throw new Error("endsAt must be after startsAt.");
    if (a.endsAt && Date.parse(a.endsAt) <= Date.now()) throw new Error("endsAt is in the past.");
    const { data } = await api.graphql<any>(Q.DISCOUNT_BY_CODE, { code: a.code });
    if (data.codeDiscountNodeByCode) throw new Error(`The code ${a.code} already exists in this store (${data.codeDiscountNodeByCode.id}). Choose another code. Nothing was created.`);
    const products = (a.productIds as string[] | undefined)?.map(p => gid("Product", p)) ?? [], collections = (a.collectionIds as string[] | undefined)?.map(p => gid("Collection", p)) ?? [];
    const currency = data.shop.currencyCode;
    const warnings = [
      ...(!a.endsAt && !a.usageLimit ? ["No end date and no usage limit: the code keeps working until someone ends it in Shopify."] : []),
      ...(a.percentage !== undefined && a.percentage >= 50 ? [`${a.percentage}% is a large discount.`] : []),
      ...(a.percentage === 100 ? ["100% makes the discounted items free."] : []),
    ];
    const change = { shop: config.shop, code: a.code, title: a.title ?? a.code,
      gives: a.percentage !== undefined ? `${a.percentage}% off` : `${money(a.amountOff)} ${currency} off`,
      appliesTo: products.length ? { products } : collections.length ? { collections } : "the whole order",
      minimumSubtotal: a.minimumSubtotal !== undefined ? `${money(a.minimumSubtotal)} ${currency}` : null,
      startsAt, endsAt: a.endsAt ?? null, usageLimit: a.usageLimit ?? null, oncePerCustomer: a.oncePerCustomer, eligibleCustomers: "everyone",
      combinesWith: { productDiscounts: a.combinesWithProductDiscounts, orderDiscounts: a.combinesWithOrderDiscounts, shippingDiscounts: a.combinesWithShippingDiscounts }, warnings };
    if (!a.confirm) return ok({ applied: false, action: "shopify_create_discount_code", change, message: "Preview only. Show what the code gives, its dates and its limits to the person; create it with confirm:true once approved." });
    const result = await api.graphql<any>(Q.DISCOUNT_CODE_CREATE, { discount: {
      title: a.title ?? a.code, code: a.code, startsAt, ...(a.endsAt ? { endsAt: a.endsAt } : {}),
      ...(a.usageLimit ? { usageLimit: a.usageLimit } : {}), appliesOncePerCustomer: a.oncePerCustomer,
      context: { all: "ALL" },
      combinesWith: change.combinesWith,
      ...(a.minimumSubtotal !== undefined ? { minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: money(a.minimumSubtotal) } } } : {}),
      customerGets: {
        value: a.percentage !== undefined ? { percentage: Math.round(a.percentage * 100) / 10_000 } : { discountAmount: { amount: money(a.amountOff), appliesOnEachItem: false } },
        items: products.length ? { products: { productsToAdd: products } } : collections.length ? { collections: { add: collections } } : { all: true },
      },
    } }, { write: true });
    refuseOn(result.data.discountCodeBasicCreate?.userErrors, "the discount code", "Nothing was created.");
    const node = result.data.discountCodeBasicCreate.codeDiscountNode;
    return ok({ applied: true, action: "shopify_create_discount_code", change, discount: { id: node?.id, ...(node?.codeDiscount ?? {}), codes: node?.codeDiscount?.codes?.nodes?.map((x: any) => x.code) } });
  });
}
