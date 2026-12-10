import { describe, expect, it } from "vitest";
import { describeFilter, openProductSet, productSetModelText } from "../src/product-set";

const RULE = JSON.stringify({ and: [
  { price_amount: { gte: "8000" } }, { sale_price_amount: { gte: "8000" } },
  { and: [{ brand: { i_not_contains: "acme" } }, { brand: { i_not_contains: "globex" } }, { brand: { i_not_contains: "initech" } }] },
  { and: [{ name: { i_not_contains: "water" } }, { name: { i_not_contains: "lighter" } }] },
  { or: [{ product_type: { i_contains: "apparel" } }, { product_type: { i_contains: "shoes" } }] },
  { custom_label_4: { neq: "to cut" } },
  { and: [{ product_type: { i_not_contains: "toys" } }, { product_type: { i_not_contains: "tv" } }] },
  { currency: { eq: "EUR" } },
] });

describe("product set card", () => {
  it("writes a set's filter in plain words, one condition per idea", () => {
    const rule = describeFilter(RULE)!;
    expect(rule.match).toBe("all");
    expect(rule.conditions.map(c => `${c.label}: ${c.text}`)).toEqual([
      "Price: ≥ €80",
      "custom_label_4: is not \"to cut\"",
      "Currency: is \"EUR\"",
      "Brand: excludes 3",
      "Name: excludes 2",
      "Product type: contains any of 2",
      "Product type: excludes 2",
    ]);
    expect(rule.conditions[3].values).toEqual(["acme", "globex", "initech"]);
    expect(rule.summary).toBe("Price ≥ €80 · custom_label_4 is not \"to cut\" · Currency is \"EUR\" · Excludes 3 brands · Excludes 2 names · Product type contains any of 2 · Excludes 2 product type terms");
    expect(describeFilter("not json")).toBeNull();
    expect(describeFilter(undefined)).toBeNull();
  });

  it("keeps inclusions apart from exclusions, numbers in values, and nested any-of groups", () => {
    const mixed = describeFilter(JSON.stringify({ and: [{ brand: { is_any: ["3M", "Nike"] } }, { brand: { is_not_any: ["Acme"] } }] }))!;
    expect(mixed.conditions.map(c => `${c.label} ${c.text}`)).toEqual(["Brand is any of 3M, Nike", "Brand is none of Acme"]);
    expect(mixed.conditions[0].negative).toBe(false);
    expect(mixed.conditions[1].negative).toBe(true);
    const any = describeFilter(JSON.stringify({ or: [{ brand: { eq: "A" } }, { name: { contains: "B" } }] }))!;
    expect(any.match).toBe("any");
    expect(any.summary).toBe("Brand is \"A\" or Name contains \"B\"");
    const nested = describeFilter(JSON.stringify({ and: [{ availability: { eq: "in stock" } }, { or: [{ brand: { eq: "A" } }, { name: { contains: "B" } }] }] }))!;
    expect(nested.conditions.map(c => `${c.label}: ${c.text}`)).toEqual(["Availability: is \"in stock\"", "Any of: Brand is \"A\" or Name contains \"B\""]);
  });

  it("reads the page through the data tool and hands the card its rows", async () => {
    const calls: Record<string, unknown>[] = [];
    const page = { catalog: { id: "9", name: "Main" }, product_set: { id: "1", name: "Premium", product_count: 3, filter: RULE }, total: 3,
      products: [{ id: "a", eligibility: "eligible", issues: [] }], paging: { has_next: true, after: "A" }, eligibility: { eligible: 1, issues: 0, not_approved: 0, pending: 0 } };
    const result = await openProductSet({ accountId: "act_1", productSetId: "1", after: "Z" }, {
      workspaceId: "w", admit: async () => null, accountName: async () => "acquisition",
      call: async (tool, args) => { calls.push({ tool, ...args }); return { content: [{ type: "text", text: JSON.stringify(page) }] }; },
    });
    expect(calls).toEqual([{ tool: "meta_get_product_set_products", adAccountId: "act_1", productSetId: "1", limit: 10, after: "Z" }]);
    const data = result.structuredContent as Record<string, any>;
    expect(data.account).toEqual({ id: "act_1", name: "acquisition" });
    expect(data.product_set.filter).toBeUndefined();
    expect(data.product_set.filter_rule.conditions[0].text).toBe("≥ €80");
    expect(result.content[0].text).toContain("Do not list the products again");
  });

  it("gives each product a signed thumbnail link of ours when the gateway can seal one", async () => {
    const page = { catalog: { id: "9" }, product_set: null, products: [{ id: "1", image_url: "https://shop.example/1.jpg" }, { id: "2" }], paging: {}, eligibility: {} };
    const sealed: string[] = [];
    const result = await openProductSet({ accountId: "act_5", catalogId: "9" }, {
      workspaceId: "w", admit: async () => null,
      sealThumbnail: async (accountId, catalogId, productId) => { sealed.push(`${accountId}/${catalogId}/${productId}`); return productId === "1" ? "https://mcp.getmcpads.com/products/thumbnails/t1" : null; },
      call: async () => ({ content: [{ type: "text", text: JSON.stringify(page) }] }),
    });
    expect(sealed).toEqual(["act_5/9/1", "act_5/9/2"]);
    const products = (result.structuredContent as Record<string, any>).products;
    expect(products[0].thumbnail).toBe("https://mcp.getmcpads.com/products/thumbnails/t1");
    expect(products[1].thumbnail).toBeUndefined();
  });

  it("refuses a request without exactly one target, and an unreadable page", async () => {
    const deps = { workspaceId: "w", admit: async () => null, call: async () => ({ content: [{ type: "text", text: JSON.stringify({ error: "This catalog is neither owned by nor shared with the Business of the selected ad account." }) }] }) };
    expect((await openProductSet({ accountId: "1" }, deps)).isError).toBe(true);
    const refused = await openProductSet({ accountId: "1", catalogId: "9" }, deps);
    expect(refused.isError).toBe(true);
    expect(String(refused.content[0].text)).toContain("neither owned");
  });

  it("tells the model what the page holds without repeating it", () => {
    expect(productSetModelText({ product_set: { id: "1", name: "S" }, catalog: { name: "C" }, total: 178681, products: [{}, {}], eligibility: { not_approved: 1, issues: 2 } }))
      .toBe("Product set \"S\" (1) in catalog \"C\": 178,681 products. The card shows them 2 at a time with eligibility, prices and availability, and pages on its own. On this page: 1 not approved, 2 with issues. Do not list the products again; answer in one or two sentences.");
  });
});
