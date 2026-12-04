import { describe, expect, it } from "vitest";
import { DOCUMENTS, inventoryLevelsQuery } from "../src/sources/shopify/queries";

const PERSONAL = [
  "email", "phone", "firstName", "lastName", "defaultEmailAddress", "defaultPhoneNumber", "defaultAddress", "addresses", "addressesV2",
  "billingAddress", "shippingAddress", "displayAddress", "address1", "address2", "zip", "latitude", "longitude", "clientIp", "customerLocale",
  "note", "multipassIdentifier", "image", "formattedArea", "company", "paymentDetails", "billingAddressMatchesShippingAddress",
];
const ALLOWED_MUTATIONS = ["productUpdate", "productVariantsBulkUpdate", "tagsAdd", "tagsRemove", "inventorySetQuantities", "discountCodeBasicCreate"];

const words = (document: string) => new Set(document.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []);
function selectionOf(document: string, field: string): string | null {
  const start = document.search(new RegExp(`\\b${field}\\s*(\\([^)]*\\))?\\s*\\{`));
  if (start < 0) return null;
  let depth = 0;
  for (let i = document.indexOf("{", start); i < document.length; i++) {
    if (document[i] === "{") depth++;
    if (document[i] === "}" && --depth === 0) return document.slice(document.indexOf("{", start) + 1, i);
  }
  return null;
}

describe("Shopify documents", () => {
  const all = { ...DOCUMENTS, INVENTORY_LEVELS_MAX: inventoryLevelsQuery(25) };

  it.each(Object.entries(all))("%s reads no personal data", (_name, document) => {
    const used = words(document);
    const found = PERSONAL.filter((field) => used.has(field) && !(field === "image" && /featuredMedia \{ preview \{ image \{/.test(document)));
    expect(found).toEqual([]);
  });

  it("reads of a customer only an identifier, counts and what the store itself set", () => {
    for (const name of ["ORDERS", "ORDER"] as const) expect(selectionOf(DOCUMENTS[name], "customer")?.trim()).toBe("id numberOfOrders");
    expect(DOCUMENTS.SALES_ORDERS).not.toMatch(/\bcustomer\s*\{/);
    const customer = selectionOf(DOCUMENTS.CUSTOMERS, "nodes")!;
    expect([...words(customer)].sort()).toEqual([
      "amount", "amountSpent", "createdAt", "currencyCode", "id", "lifetimeDuration", "locale", "numberOfOrders", "predictedSpendTier",
      "productSubscriberStatus", "rfmGroup", "state", "statistics", "tags", "taxExempt", "updatedAt", "verifiedEmail",
    ]);
  });

  it("changes a store through six mutations and no other", () => {
    const mutations = Object.values(DOCUMENTS).filter((d) => d.trimStart().startsWith("mutation"));
    const roots = mutations.map((d) => /\{\s*([A-Za-z]+)\(/.exec(d)![1]).sort();
    expect(roots).toEqual([...ALLOWED_MUTATIONS].sort());
    for (const document of mutations) expect(document).not.toMatch(/delete|cancel|refund|orderClose|orderMarkAsPaid|deactivate|appUninstall/i);
  });

  it("sends the idempotency key Shopify requires with every stock change", () => {
    expect(DOCUMENTS.INVENTORY_SET).toContain("@idempotent(key: $key)");
  });

  it("keeps every read under Shopify's cost limit by bounding each list", () => {
    for (const document of Object.values(all)) {
      for (const [, first] of document.matchAll(/\bfirst:\s*(\d+)/g)) expect(Number(first)).toBeLessThanOrEqual(250);
    }
    expect(inventoryLevelsQuery(25).match(/inventoryItem\(/g)).toHaveLength(25);
  });
});
