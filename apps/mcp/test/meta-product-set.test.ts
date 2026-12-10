import { describe, expect, it } from "vitest";
import { commerceManagerUrl, productEligibility, productIssues, productRow, readProductSetPage, type GraphGet } from "../src/sources/meta_ads/platforms/meta/product-set";

const SET = "7001000000000001", CATALOG = "7002000000000002", BUSINESS = "7003000000000003";

function graph(overrides: Record<string, Record<string, unknown>> = {}) {
  const calls: { path: string; params: Record<string, unknown> }[] = [];
  const nodes: Record<string, Record<string, unknown>> = {
    "/act_7004000000000004": { id: "act_7004000000000004", business: { id: BUSINESS, name: "Owner" } },
    [`/${SET}`]: { id: SET, name: "Premium set", product_count: 178684, filter: "{\"price_amount\":{\"gte\":\"8000\"}}", product_catalog: { id: CATALOG } },
    [`/${CATALOG}`]: { id: CATALOG, name: "Main catalog", vertical: "commerce", product_count: 538520, business: { id: BUSINESS, name: "Owner" } },
    [`/${SET}/products`]: {
      data: [
        { id: "7005000000000005", retailer_id: "1001001", name: "Shirt", brand: "Northwind", price: "€170.00", sale_price: "€170.00", currency: "EUR", availability: "in stock", image_url: "https://img/1.jpg", review_status: "", visibility: "published", image_fetch_status: "FETCHED" },
        { id: "2", retailer_id: "b", name: "Dress", review_status: "rejected", errors: [{ title: "Missing price", description: "Add a price", severity: "fatal" }] },
        { id: "3", retailer_id: "c", name: "Ring", errors: { data: [{ title: "Low resolution image", severity: "warning" }] } },
      ],
      paging: { cursors: { before: "B", after: "A" }, next: "https://graph/next" },
    },
    ...overrides,
  };
  const get: GraphGet = async (path, params) => {
    calls.push({ path, params });
    const node = nodes[path];
    if (!node) throw new Error(`unexpected ${path}`);
    return node;
  };
  return { get, calls };
}

describe("meta product set page", () => {
  it("reads a set's products with eligibility, totals and paging", async () => {
    const { get, calls } = graph();
    const page = await readProductSetPage(get, { adAccountId: "7004000000000004", productSetId: SET, limit: 25 });
    expect(page.product_set).toMatchObject({ id: SET, name: "Premium set", product_count: 178684 });
    expect(page.catalog).toMatchObject({ id: CATALOG, access: "owned", product_count: 538520 });
    expect(page.total).toBe(178684);
    expect(page.products.map(p => p.eligibility)).toEqual(["eligible", "not_approved", "issues"]);
    expect(page.products[1].issues).toEqual([{ title: "Missing price", description: "Add a price", severity: "error" }]);
    expect(page.paging).toEqual({ after: "A", before: undefined, has_next: true, has_previous: false });
    expect(page.eligibility).toEqual({ eligible: 1, issues: 1, not_approved: 1, pending: 0 });
    expect(page.commerce_manager_url).toBe(`https://business.facebook.com/commerce/catalogs/${CATALOG}/sets/${SET}`);
    expect(calls.find(c => c.path === `/${SET}/products`)?.params).toMatchObject({ limit: 25 });
  });

  it("sends only the before cursor when paging back", async () => {
    const { get, calls } = graph();
    await readProductSetPage(get, { adAccountId: "act_7004000000000004", productSetId: SET, limit: 5, after: "A", before: "B" });
    expect(calls.find(c => c.path === `/${SET}/products`)?.params).toMatchObject({ after: undefined, before: "B" });
  });

  it("offers a previous page only once the person has moved through a cursor", async () => {
    const withPrevious = { [`/${SET}/products`]: { data: [], paging: { cursors: { before: "B", after: "A" }, next: "n", previous: "p" } } };
    const first = await readProductSetPage(graph(withPrevious).get, { adAccountId: "7004000000000004", productSetId: SET, limit: 5 });
    expect(first.paging.has_previous).toBe(false);
    const later = await readProductSetPage(graph(withPrevious).get, { adAccountId: "7004000000000004", productSetId: SET, limit: 5, after: "A" });
    expect(later.paging).toMatchObject({ has_previous: true, before: "B" });
  });

  it("refuses a catalog that the account's Business neither owns nor receives", async () => {
    const { get } = graph({
      [`/${CATALOG}`]: { id: CATALOG, business: { id: "999" } },
      [`/${BUSINESS}/client_product_catalogs`]: { data: [{ id: "111" }] },
    });
    await expect(readProductSetPage(get, { adAccountId: "7004000000000004", productSetId: SET, limit: 5 })).rejects.toThrow(/neither owned by nor shared/);
  });

  it("accepts a catalog shared with the account's Business", async () => {
    const { get } = graph({
      [`/${CATALOG}`]: { id: CATALOG, name: "Shared", business: { id: "999" } },
      [`/${BUSINESS}/client_product_catalogs`]: { data: [{ id: CATALOG }] },
      [`/${CATALOG}/products`]: { data: [] },
    });
    const page = await readProductSetPage(get, { adAccountId: "7004000000000004", catalogId: CATALOG, limit: 5 });
    expect(page.catalog.access).toBe("shared");
    expect(page.product_set).toBeNull();
    expect(page.commerce_manager_url).toBe(`https://business.facebook.com/commerce/catalogs/${CATALOG}/products`);
  });

  it("requires exactly one of productSetId and catalogId", async () => {
    const { get } = graph();
    await expect(readProductSetPage(get, { adAccountId: "1", limit: 5 })).rejects.toThrow(/exactly one/);
    await expect(readProductSetPage(get, { adAccountId: "1", productSetId: SET, catalogId: CATALOG, limit: 5 })).rejects.toThrow(/exactly one/);
  });

  it("derives issues from image fetch status and staging visibility", () => {
    expect(productIssues({ image_fetch_status: "FAILED" })).toEqual([{ title: "Image could not be downloaded", severity: "error" }]);
    expect(productEligibility({ visibility: "staging" })).toBe("not_approved");
    expect(productEligibility({ review_status: "pending" })).toBe("pending");
    expect(productRow({ id: 7, name: "X", price: "€1.00" })).toEqual({ id: "7", name: "X", price: "€1.00", eligibility: "eligible", issues: [] });
    expect(commerceManagerUrl("1")).toBe("https://business.facebook.com/commerce/catalogs/1/products");
  });
});
