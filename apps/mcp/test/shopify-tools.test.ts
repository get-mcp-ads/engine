import { describe, expect, it, vi } from "vitest";
import { registerShopifyReads, registerShopifyWrites, type ShopifyConfig } from "../src/sources/shopify/tools";
import { startOfDay } from "../src/sources/shopify/sales";
import { allTools, collect, writeToolNames } from "../src/registry";

const SHOP = "my-store.myshopify.com";
type Call = { name: string; query: string; variables: Record<string, any> };

function shopify(answers: Record<string, unknown | ((variables: Record<string, any>, nth: number) => unknown)>) {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe(`https://${SHOP}/admin/api/2026-10/graphql.json`);
    const { query, variables } = JSON.parse(init.body as string) as { query: string; variables: Record<string, any> };
    const name = /^(?:query|mutation)\s+(\w+)/.exec(query)![1];
    const nth = calls.filter((c) => c.name === name).length;
    calls.push({ name, query, variables });
    const answer = answers[name];
    if (answer === undefined) throw new Error(`No answer prepared for ${name}`);
    return new Response(JSON.stringify({ data: typeof answer === "function" ? answer(variables, nth) : answer }), { status: 200 });
  });
  const tools = new Map<string, (args: Record<string, unknown>) => Promise<any>>();
  const collector = { tool: (name: string, _d: string, _s: unknown, handler: (args: Record<string, unknown>) => Promise<unknown>) => { tools.set(name, handler); } };
  const config: ShopifyConfig = { shop: SHOP, accessToken: "shpat_x", fetch: fetcher as unknown as typeof fetch };
  registerShopifyReads(collector, config);
  registerShopifyWrites(collector, config);
  const run = async (name: string, args: Record<string, unknown>) => JSON.parse((await tools.get(name)!({ shop: SHOP, ...args })).content[0].text);
  const mutations = () => calls.filter((c) => c.query.startsWith("mutation"));
  return { run, calls, mutations, tools };
}

const product = { id: "gid://shopify/Product/10", title: "Linen shirt", handle: "linen-shirt", status: "DRAFT", vendor: "Atelier", productType: "Shirts", tags: ["Summer", "linen"], descriptionHtml: "<p>Soft.</p>", updatedAt: "2026-11-01T00:00:00Z", seo: { title: null, description: null } };
const variants = [
  { id: "gid://shopify/ProductVariant/100", title: "S", displayName: "Linen shirt - S", sku: "LS-S", price: "49.00", compareAtPrice: null },
  { id: "gid://shopify/ProductVariant/101", title: "M", displayName: "Linen shirt - M", sku: "LS-M", price: "49.00", compareAtPrice: "59.00" },
];
const prices = { shop: { currencyCode: "EUR" }, product: { id: product.id, title: product.title, status: "ACTIVE", variants: { nodes: variants, pageInfo: { hasNextPage: false } } } };

describe("the Shopify tools", () => {
  it("are eleven reads and five changes, and every change is registered as a write", () => {
    const store = shopify({});
    expect(store.tools.size).toBe(16);
    expect(collect("shopify", { shop: SHOP, accessToken: "x" }).length).toBe(16);
    expect(writeToolNames("shopify").sort()).toEqual(["shopify_create_discount_code", "shopify_set_inventory", "shopify_update_product", "shopify_update_product_tags", "shopify_update_variant_prices"]);
  });

  it("refuse a store other than the connected one before any request leaves", async () => {
    const store = shopify({});
    await expect(store.tools.get("shopify_get_shop")!({ shop: "other-store.myshopify.com" })).rejects.toThrow(/not the one this connection reaches/);
    await expect(store.tools.get("shopify_update_product")!({ shop: "other-store.myshopify.com", productId: "10", title: "x", confirm: true })).rejects.toThrow(/not the one/);
    expect(store.calls).toEqual([]);
  });

  it("refuse an argument they do not know, and an ID of another kind", async () => {
    const store = shopify({ ProductState: { product } });
    await expect(store.run("shopify_update_product", { productId: "10", title: "x", delete: true })).rejects.toThrow();
    await expect(store.run("shopify_update_product", { productId: "gid://shopify/Order/10", title: "x" })).rejects.toThrow(/Product ID/);
    await expect(store.run("shopify_get_order", { orderId: "10; DROP" })).rejects.toThrow();
    expect(store.calls).toEqual([]);
  });
});

describe("shopify_update_product", () => {
  it("previews each changed field with its current value and changes nothing", async () => {
    const store = shopify({ ProductState: { product } });
    const preview = await store.run("shopify_update_product", { productId: "10", title: "Linen shirt, washed", status: "ACTIVE", vendor: "Atelier" });
    expect(preview.applied).toBe(false);
    expect(preview.change.changes).toEqual({ title: { from: "Linen shirt", to: "Linen shirt, washed" }, status: { from: "DRAFT", to: "ACTIVE" } });
    expect(preview.change.effect).toMatch(/goes on sale/);
    expect(store.mutations()).toEqual([]);
  });

  it("applies only what differs, once the person has approved", async () => {
    const store = shopify({ ProductState: { product }, ProductUpdate: { productUpdate: { product: { ...product, title: "New" }, userErrors: [] } } });
    const done = await store.run("shopify_update_product", { productId: "10", title: "New", vendor: "Atelier", seoTitle: "Linen shirt | Atelier", confirm: true });
    expect(done.applied).toBe(true);
    expect(store.mutations().map((c) => c.variables)).toEqual([{ product: { id: product.id, title: "New", seo: { title: "Linen shirt | Atelier" } } }]);
  });

  it("sends nothing when the product already has these values, even confirmed", async () => {
    const store = shopify({ ProductState: { product } });
    expect(await store.run("shopify_update_product", { productId: "10", title: "Linen shirt", confirm: true })).toMatchObject({ applied: false, unchanged: true });
    expect(store.mutations()).toEqual([]);
  });

  it("reports Shopify's own refusal, and that nothing changed", async () => {
    const store = shopify({ ProductState: { product }, ProductUpdate: { productUpdate: { product: null, userErrors: [{ field: ["product", "title"], message: "Title can't be blank" }] } } });
    await expect(store.run("shopify_update_product", { productId: "10", title: "x", confirm: true })).rejects.toThrow(/Title can't be blank \(product\.title\)\. Nothing was changed\./);
    await expect(shopify({ ProductState: { product: null } }).run("shopify_update_product", { productId: "11", title: "x" })).rejects.toThrow(/does not exist/);
  });
});

describe("shopify_update_product_tags", () => {
  it("adds and removes without touching the other tags, comparing as Shopify does", async () => {
    const store = shopify({ ProductState: { product }, TagsAdd: { tagsAdd: { node: { id: product.id }, userErrors: [] } }, TagsRemove: { tagsRemove: { node: { id: product.id }, userErrors: [] } } });
    const preview = await store.run("shopify_update_product_tags", { productId: "10", add: ["Sale", "LINEN", "sale"], remove: ["summer", "winter"] });
    expect(preview.change).toMatchObject({ adding: ["sale"], removing: ["Summer"], tagsAfter: ["linen", "sale"], notOnProduct: ["winter"] });
    expect(store.mutations()).toEqual([]);
    await store.run("shopify_update_product_tags", { productId: "10", add: ["Sale"], remove: ["summer"], confirm: true });
    expect(store.mutations().map((c) => [c.name, c.variables.tags])).toEqual([["TagsAdd", ["Sale"]], ["TagsRemove", ["Summer"]]]);
  });

  it("refuses a tag both added and removed, and an empty request", async () => {
    const store = shopify({ ProductState: { product } });
    await expect(store.run("shopify_update_product_tags", { productId: "10", add: ["Sale"], remove: ["sale"] })).rejects.toThrow(/both added and removed/);
    await expect(store.run("shopify_update_product_tags", { productId: "10" })).rejects.toThrow(/at least one tag/);
  });
});

describe("shopify_update_variant_prices", () => {
  it("previews current and new prices with the change in percent", async () => {
    const store = shopify({ ProductPrices: prices });
    const preview = await store.run("shopify_update_variant_prices", { productId: "10", variants: [{ variantId: "100", price: 39.2 }, { variantId: "101", compareAtPrice: null }] });
    expect(preview.change.currency).toBe("EUR");
    expect(preview.change.variants[0]).toMatchObject({ currentPrice: "49.00", newPrice: "39.2", priceChangePercent: -20, changes: true });
    expect(preview.change.variants[1]).toMatchObject({ currentCompareAtPrice: "59.00", newCompareAtPrice: null, priceChangePercent: 0, changes: true });
    expect(store.mutations()).toEqual([]);
  });

  it("applies only with the price seen in the preview, and never over a price that moved", async () => {
    const store = shopify({ ProductPrices: prices, VariantPricesUpdate: { productVariantsBulkUpdate: { productVariants: variants, userErrors: [] } } });
    await expect(store.run("shopify_update_variant_prices", { productId: "10", variants: [{ variantId: "100", price: "39.00" }], confirm: true })).rejects.toThrow(/expected price is missing/);
    await expect(store.run("shopify_update_variant_prices", { productId: "10", variants: [{ variantId: "100", price: "39.00", expectedPrice: "45.00" }], confirm: true })).rejects.toThrow(/no longer current/);
    expect(store.mutations()).toEqual([]);
    const done = await store.run("shopify_update_variant_prices", { productId: "10", variants: [{ variantId: "100", price: "39.00", expectedPrice: 49 }, { variantId: "101", price: "49.00", expectedPrice: "49.00" }], confirm: true });
    expect(done.applied).toBe(true);
    expect(store.mutations().map((c) => c.variables)).toEqual([{ productId: product.id, variants: [{ id: variants[0].id, price: "39.00" }] }]);
    expect(store.mutations()[0].query).toContain("allowPartialUpdates: false");
  });

  it("refuses a variant of another product, a variant listed twice and a negative price", async () => {
    const store = shopify({ ProductPrices: prices });
    await expect(store.run("shopify_update_variant_prices", { productId: "10", variants: [{ variantId: "999", price: 1 }] })).rejects.toThrow(/does not belong to this product/);
    await expect(store.run("shopify_update_variant_prices", { productId: "10", variants: [{ variantId: "100", price: 1 }, { variantId: "100", price: 2 }] })).rejects.toThrow(/listed twice/);
    await expect(store.run("shopify_update_variant_prices", { productId: "10", variants: [{ variantId: "100", price: -1 }] })).rejects.toThrow();
    await expect(store.run("shopify_update_variant_prices", { productId: "10", variants: [{ variantId: "100" }] })).rejects.toThrow(/Give a price/);
  });
});

describe("shopify_set_inventory", () => {
  const level = (available: number, tracked = true) => ({ id: "gid://shopify/InventoryItem/7", sku: "LS-S", tracked, variants: { nodes: [{ id: variants[0].id, displayName: "Linen shirt - S", product: { id: product.id, title: product.title } }] },
    inventoryLevel: { id: "gid://shopify/InventoryLevel/1", location: { id: "gid://shopify/Location/3", name: "Paris" }, quantities: [{ name: "available", quantity: available }, { name: "on_hand", quantity: available + 2 }] } });
  const line = { inventoryItemId: "7", locationId: "3", quantity: 12 };

  it("previews the current quantity and the difference", async () => {
    const store = shopify({ InventoryLevels: { i0: level(5) } });
    const preview = await store.run("shopify_set_inventory", { items: [line] });
    expect(preview.change.items[0]).toMatchObject({ location: "Paris", variant: "Linen shirt - S", currentAvailable: 5, newAvailable: 12, difference: 7 });
    expect(store.mutations()).toEqual([]);
  });

  it("hands Shopify the quantity seen in the preview, so stock that moved is refused by Shopify itself", async () => {
    const store = shopify({ InventoryLevels: { i0: level(5) }, InventorySet: (_v, nth) => ({ inventorySetQuantities: nth === 0
      ? { inventoryAdjustmentGroup: { id: "gid://shopify/InventoryAdjustmentGroup/1", changes: [] }, userErrors: [] }
      : { inventoryAdjustmentGroup: null, userErrors: [{ code: "CHANGE_FROM_QUANTITY_STALE", message: "stale" }] } }) });
    await expect(store.run("shopify_set_inventory", { items: [line], confirm: true })).rejects.toThrow(/needs expectedQuantity/);
    expect(store.mutations()).toEqual([]);
    expect((await store.run("shopify_set_inventory", { items: [{ ...line, expectedQuantity: 5 }], adjustmentReason: "received", confirm: true })).applied).toBe(true);
    const [sent] = store.mutations();
    expect(sent.variables.input).toEqual({ name: "available", reason: "received", quantities: [{ inventoryItemId: "gid://shopify/InventoryItem/7", locationId: "gid://shopify/Location/3", quantity: 12, changeFromQuantity: 5 }] });
    expect(sent.variables.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.query).toContain("@idempotent(key: $key)");
    await expect(store.run("shopify_set_inventory", { items: [{ ...line, expectedQuantity: 5 }], confirm: true })).rejects.toThrow(/Stock moved since the preview/);
  });

  it("refuses an item not stocked at the location, untracked stock, a line listed twice and a negative quantity", async () => {
    await expect(shopify({ InventoryLevels: { i0: { ...level(5), inventoryLevel: null } } }).run("shopify_set_inventory", { items: [line] })).rejects.toThrow(/not stocked at location/);
    await expect(shopify({ InventoryLevels: { i0: level(5, false) } }).run("shopify_set_inventory", { items: [line] })).rejects.toThrow(/does not track stock/);
    await expect(shopify({ InventoryLevels: { i0: null } }).run("shopify_set_inventory", { items: [line] })).rejects.toThrow(/does not exist/);
    await expect(shopify({}).run("shopify_set_inventory", { items: [line, line] })).rejects.toThrow(/listed twice/);
    await expect(shopify({}).run("shopify_set_inventory", { items: [{ ...line, quantity: -1 }] })).rejects.toThrow();
  });

  it("declares no parameter the gateway keeps for itself", () => {
    const names = allTools().filter((t) => t.platform === "shopify").flatMap((t) => Object.keys((t.inputSchema.properties ?? {}) as object));
    expect(names.length).toBeGreaterThan(40);
    expect(names.filter((n) => n === "reason" || n === "override_rules")).toEqual([]);
  });
});

describe("shopify_create_discount_code", () => {
  const free = { shop: { currencyCode: "EUR" }, codeDiscountNodeByCode: null };
  const created = { discountCodeBasicCreate: { codeDiscountNode: { id: "gid://shopify/DiscountCodeNode/1", codeDiscount: { title: "WELCOME15", status: "ACTIVE", codes: { nodes: [{ code: "WELCOME15" }] } } }, userErrors: [] } };

  it("previews what the code gives and warns when it has no end and no limit", async () => {
    const store = shopify({ DiscountByCode: free });
    const preview = await store.run("shopify_create_discount_code", { code: "WELCOME15", percentage: 15 });
    expect(preview.change).toMatchObject({ gives: "15% off", appliesTo: "the whole order", endsAt: null, usageLimit: null, eligibleCustomers: "everyone" });
    expect(preview.change.warnings).toEqual(["No end date and no usage limit: the code keeps working until someone ends it in Shopify."]);
    expect(store.mutations()).toEqual([]);
  });

  it("creates a percentage as Shopify's fraction, limited to the chosen products", async () => {
    const store = shopify({ DiscountByCode: free, DiscountCodeCreate: created });
    await store.run("shopify_create_discount_code", { code: "WELCOME15", percentage: 15, productIds: ["10"], usageLimit: 100, oncePerCustomer: true, minimumSubtotal: "50", startsAt: "2026-12-01T00:00:00+01:00", endsAt: "2026-12-31T23:59:59+01:00", confirm: true });
    expect(store.mutations()[0].variables.discount).toEqual({
      title: "WELCOME15", code: "WELCOME15", startsAt: "2026-12-01T00:00:00+01:00", endsAt: "2026-12-31T23:59:59+01:00", usageLimit: 100, appliesOncePerCustomer: true,
      context: { all: "ALL" }, combinesWith: { productDiscounts: false, orderDiscounts: false, shippingDiscounts: false },
      minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: "50" } },
      customerGets: { value: { percentage: 0.15 }, items: { products: { productsToAdd: ["gid://shopify/Product/10"] } } },
    });
  });

  it("creates a fixed amount off the whole order", async () => {
    const store = shopify({ DiscountByCode: free, DiscountCodeCreate: created });
    await store.run("shopify_create_discount_code", { code: "TEN-OFF", amountOff: 10, confirm: true });
    expect(store.mutations()[0].variables.discount.customerGets).toEqual({ value: { discountAmount: { amount: "10", appliesOnEachItem: false } }, items: { all: true } });
  });

  it("refuses a code that exists, both or neither value, mixed targets and dates that cannot work", async () => {
    const taken = shopify({ DiscountByCode: { shop: { currencyCode: "EUR" }, codeDiscountNodeByCode: { id: "gid://shopify/DiscountCodeNode/9" } } });
    await expect(taken.run("shopify_create_discount_code", { code: "WELCOME15", percentage: 15, confirm: true })).rejects.toThrow(/already exists/);
    expect(taken.mutations()).toEqual([]);
    const store = shopify({ DiscountByCode: free });
    await expect(store.run("shopify_create_discount_code", { code: "ABC", percentage: 10, amountOff: 5 })).rejects.toThrow(/either percentage or amountOff/);
    await expect(store.run("shopify_create_discount_code", { code: "ABC" })).rejects.toThrow(/either percentage or amountOff/);
    await expect(store.run("shopify_create_discount_code", { code: "ABC", percentage: 101 })).rejects.toThrow();
    await expect(store.run("shopify_create_discount_code", { code: "ABC", amountOff: 0 })).rejects.toThrow(/above zero/);
    await expect(store.run("shopify_create_discount_code", { code: "ABC", percentage: 10, productIds: ["1"], collectionIds: ["2"] })).rejects.toThrow(/not both/);
    await expect(store.run("shopify_create_discount_code", { code: "ABC", percentage: 10, startsAt: "2027-01-02T00:00:00Z", endsAt: "2027-01-01T00:00:00Z" })).rejects.toThrow(/after startsAt/);
    await expect(store.run("shopify_create_discount_code", { code: "ABC", percentage: 10, startsAt: "2020-01-01T00:00:00Z", endsAt: "2020-02-01T00:00:00Z" })).rejects.toThrow(/in the past/);
    await expect(store.run("shopify_create_discount_code", { code: "a b", percentage: 10 })).rejects.toThrow();
  });
});

describe("shopify_get_sales_report", () => {
  const order = (createdAt: string, total: string, extra: Record<string, unknown> = {}) => ({ id: `gid://shopify/Order/${createdAt}`, createdAt, cancelledAt: null, test: false, sourceName: "web", discountCodes: [], currentSubtotalLineItemsQuantity: 2,
    currentTotalPriceSet: { shopMoney: { amount: total, currencyCode: "EUR" } }, totalRefundedSet: { shopMoney: { amount: "0.0", currencyCode: "EUR" } },
    customerJourneySummary: { customerOrderIndex: 1, lastVisit: { source: "google", utmParameters: { source: "google", medium: "cpc", campaign: "brand" } } }, ...extra });
  const zone = { shop: { currencyCode: "EUR", ianaTimezone: "Europe/Paris" } };

  it("starts each day at the store's midnight, daylight saving included", () => {
    expect(startOfDay("2026-11-01", "Europe/Paris").toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(startOfDay("2026-07-01", "Europe/Paris").toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(startOfDay("2026-10-25", "Europe/Paris").toISOString()).toBe("2026-10-24T22:00:00.000Z");
    expect(startOfDay("2026-10-26", "Europe/Paris").toISOString()).toBe("2026-10-25T23:00:00.000Z");
    expect(startOfDay("2026-03-08", "America/New_York").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(startOfDay("2026-11-20", "Pacific/Auckland").toISOString()).toBe("2026-11-19T11:00:00.000Z");
  });

  it("totals the period by day in the store's timezone, leaving out cancelled and test orders", async () => {
    const store = shopify({ ShopZone: zone, SalesScope: { ordersCount: { count: 5, precision: "EXACT" } }, SalesOrders: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
      order("2026-11-01T08:00:00Z", "100.10"), order("2026-11-01T22:30:00Z", "50.20"),
      order("2026-11-01T23:30:00Z", "10.00", { customerJourneySummary: { customerOrderIndex: 4, lastVisit: null } }),
      order("2026-11-02T10:00:00Z", "999.00", { cancelledAt: "2026-11-02T11:00:00Z" }), order("2026-11-02T10:00:00Z", "999.00", { test: true }),
    ] } } });
    const report = await store.run("shopify_get_sales_report", { since: "2026-11-01", until: "2026-11-02" });
    expect(store.calls.find((c) => c.name === "SalesOrders")!.variables.query).toBe("created_at:>='2026-10-31T23:00:00.000Z' created_at:<'2026-11-02T23:00:00.000Z'");
    expect(report.rows).toEqual([
      { day: "2026-11-01", orders: 2, sales: 150.3, refunded: 0, units: 4, averageOrderValue: 75.15, newCustomerOrders: 2 },
      { day: "2026-11-02", orders: 1, sales: 10, refunded: 0, units: 2, averageOrderValue: 10, newCustomerOrders: 0 },
    ]);
    expect(report.totals).toMatchObject({ orders: 3, sales: 160.3 });
    expect(report.coverage).toMatchObject({ complete: true, ordersRead: 5, ordersInPeriod: 5, excluded: { cancelledOrders: 1, testOrders: 1 } });
    expect(report).toMatchObject({ currency: "EUR", timeZone: "Europe/Paris" });
  });

  it("groups by campaign, and says a missing value is only what Shopify recorded", async () => {
    const store = shopify({ ShopZone: zone, SalesScope: { ordersCount: { count: 3, precision: "EXACT" } }, SalesOrders: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
      order("2026-11-01T08:00:00Z", "100"), order("2026-11-01T09:00:00Z", "30", { customerJourneySummary: { customerOrderIndex: 2, lastVisit: null } }), order("2026-11-01T10:00:00Z", "20"),
    ] } } });
    const report = await store.run("shopify_get_sales_report", { since: "2026-11-01", until: "2026-11-01", groupBy: "utm_campaign" });
    expect(report.rows.map((r: any) => [r.utm_campaign, r.orders, r.sales])).toEqual([["brand", 2, 120], ["(none)", 1, 30]]);
    expect(report.definitions.attribution).toMatch(/not that the order had no marketing source/);
  });

  it("says so, and up to when it read, when the period holds more orders than it may read", async () => {
    const page = (cursor: string | null, n: number) => ({ orders: { pageInfo: { hasNextPage: true, endCursor: `c${n}` }, nodes: Array.from({ length: 250 }, (_, i) => order(`2026-11-0${n}T0${i % 9}:00:00Z`, "1")) } });
    const store = shopify({ ShopZone: zone, SalesScope: { ordersCount: { count: 4000, precision: "EXACT" } }, SalesOrders: (v, nth) => page(v.after, nth + 1) });
    const report = await store.run("shopify_get_sales_report", { since: "2026-11-01", until: "2026-11-09", maxOrders: 500 });
    expect(store.calls.filter((c) => c.name === "SalesOrders").map((c) => [c.variables.first, c.variables.after])).toEqual([[250, null], [250, "c1"]]);
    expect(report.coverage).toMatchObject({ complete: false, ordersRead: 500, ordersInPeriod: 4000, stoppedBecause: "maxOrders reached" });
    expect(report.coverage.readUpTo).toBe("2026-11-02T06:00:00Z");
  });

  it("warns that orders older than sixty days are not in the figures, and refuses a period that ends before it starts", async () => {
    const store = shopify({ ShopZone: zone, SalesScope: { ordersCount: { count: 0, precision: "EXACT" } }, SalesOrders: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } });
    const old = new Date(Date.now() - 80 * 86_400_000).toISOString().slice(0, 10), recent = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    expect((await store.run("shopify_get_sales_report", { since: old, until: recent })).warnings[0]).toMatch(/last 60 days/);
    expect((await store.run("shopify_get_sales_report", { since: recent, until: recent })).warnings).toEqual([]);
    await expect(store.run("shopify_get_sales_report", { since: recent, until: old })).rejects.toThrow(/ordered period/);
    await expect(store.run("shopify_get_sales_report", { since: "2026-02-30", until: "2026-03-01" })).rejects.toThrow();
  });
});

describe("reads", () => {
  it("list stock by location with each quantity by name", async () => {
    const store = shopify({ Inventory: { productVariants: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: variants[0].id, displayName: "Linen shirt - S", sku: "LS-S", inventoryQuantity: 5, inventoryPolicy: "DENY", product: { id: product.id, title: product.title, status: "ACTIVE" },
      inventoryItem: { id: "gid://shopify/InventoryItem/7", tracked: true, inventoryLevels: { pageInfo: { hasNextPage: false }, nodes: [{ id: "l", location: { id: "gid://shopify/Location/3", name: "Paris" }, quantities: [{ name: "available", quantity: 5 }, { name: "on_hand", quantity: 7 }, { name: "committed", quantity: 2 }, { name: "incoming", quantity: 0 }] }] } } }] } } });
    const result = await store.run("shopify_get_inventory", { productId: "gid://shopify/Product/10", query: "sku:LS-S" });
    expect(store.calls[0].variables.query).toBe("product_id:10 sku:LS-S");
    expect(result.variants[0]).toMatchObject({ inventoryItemId: "gid://shopify/InventoryItem/7", sellsWhenOutOfStock: false, locations: [{ locationId: "gid://shopify/Location/3", location: "Paris", available: 5, on_hand: 7, committed: 2, incoming: 0 }] });
  });

  it("say when an order is out of the sixty days Shopify gives", async () => {
    await expect(shopify({ Order: { order: null } }).run("shopify_get_order", { orderId: "5" })).rejects.toThrow(/older than the 60 days/);
  });
});
