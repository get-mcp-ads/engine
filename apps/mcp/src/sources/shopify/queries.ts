const MONEY = "{ shopMoney { amount currencyCode } }";

const VISIT = "{ occurredAt source sourceType referrerUrl landingPage utmParameters { source medium campaign content term } }";

export const SHOP = `query Shop {
  shop {
    id name myshopifyDomain url currencyCode enabledPresentmentCurrencies ianaTimezone taxesIncluded weightUnit createdAt shipsToCountries
    primaryDomain { host url }
    plan { publicDisplayName partnerDevelopment shopifyPlus }
  }
  productsCount { count precision }
}`;

const PRODUCT_ROW = `id title handle status vendor productType tags totalInventory tracksInventory createdAt updatedAt publishedAt onlineStoreUrl
  variantsCount { count }
  priceRangeV2 { minVariantPrice { amount currencyCode } maxVariantPrice { amount currencyCode } }
  featuredMedia { preview { image { url altText width height } } }`;

export const PRODUCTS = `query Products($first: Int!, $after: String, $query: String, $sortKey: ProductSortKeys!, $reverse: Boolean!) {
  products(first: $first, after: $after, query: $query, sortKey: $sortKey, reverse: $reverse) {
    nodes { ${PRODUCT_ROW} }
    pageInfo { hasNextPage endCursor }
  }
}`;

const VARIANT_ROW = `id title displayName sku price compareAtPrice inventoryQuantity inventoryPolicy availableForSale position updatedAt
  selectedOptions { name value }
  inventoryItem { id tracked unitCost { amount currencyCode } }`;

export const PRODUCT = `query Product($id: ID!, $variants: Int!, $after: String) {
  product(id: $id) {
    ${PRODUCT_ROW}
    description(truncateAt: 2000)
    hasOnlyDefaultVariant
    seo { title description }
    collections(first: 20) { nodes { id title handle } }
    variants(first: $variants, after: $after) { nodes { ${VARIANT_ROW} } pageInfo { hasNextPage endCursor } }
  }
}`;

export const PRODUCT_STATE = `query ProductState($id: ID!) {
  product(id: $id) { id title handle status vendor productType tags descriptionHtml updatedAt seo { title description } }
}`;

export const PRODUCT_PRICES = `query ProductPrices($id: ID!) {
  shop { currencyCode }
  product(id: $id) {
    id title status
    variants(first: 250) { nodes { id title displayName sku price compareAtPrice } pageInfo { hasNextPage } }
  }
}`;

export const COLLECTIONS = `query Collections($first: Int!, $after: String, $query: String) {
  collections(first: $first, after: $after, query: $query, sortKey: TITLE) {
    nodes { id title handle updatedAt sortOrder productsCount { count precision } }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const LOCATIONS = `query Locations($first: Int!, $includeInactive: Boolean!) {
  locations(first: $first, includeInactive: $includeInactive) {
    nodes { id name isActive fulfillsOnlineOrders shipsInventory hasActiveInventory address { city provinceCode countryCode } }
    pageInfo { hasNextPage }
  }
}`;

const LEVELS = `inventoryLevels(first: 10) {
  nodes { id location { id name } quantities(names: ["available", "on_hand", "committed", "incoming"]) { name quantity } }
  pageInfo { hasNextPage }
}`;

export const INVENTORY = `query Inventory($first: Int!, $after: String, $query: String) {
  productVariants(first: $first, after: $after, query: $query) {
    nodes {
      id displayName sku inventoryQuantity inventoryPolicy
      product { id title status }
      inventoryItem { id tracked ${LEVELS} }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

export function inventoryLevelsQuery(count: number): string {
  const vars = Array.from({ length: count }, (_, i) => `$item${i}: ID!, $location${i}: ID!`).join(", ");
  const fields = Array.from({ length: count }, (_, i) => `i${i}: inventoryItem(id: $item${i}) {
    id sku tracked
    variants(first: 1) { nodes { id displayName product { id title } } }
    inventoryLevel(locationId: $location${i}) { id location { id name } quantities(names: ["available", "on_hand"]) { name quantity } }
  }`).join("\n  ");
  return `query InventoryLevels(${vars}) {\n  ${fields}\n}`;
}

const ORDER_ROW = `id name createdAt processedAt cancelledAt cancelReason closedAt test confirmed fullyPaid
  displayFinancialStatus displayFulfillmentStatus returnStatus currencyCode
  currentSubtotalLineItemsQuantity
  currentTotalPriceSet ${MONEY} currentSubtotalPriceSet ${MONEY} totalDiscountsSet ${MONEY} totalShippingPriceSet ${MONEY} totalTaxSet ${MONEY} totalRefundedSet ${MONEY}
  discountCodes tags sourceName
  app { name }
  customer { id numberOfOrders }
  customerJourneySummary { ready customerOrderIndex daysToConversion firstVisit ${VISIT} lastVisit ${VISIT} }`;

export const ORDERS = `query Orders($first: Int!, $after: String, $query: String, $sortKey: OrderSortKeys!, $reverse: Boolean!) {
  orders(first: $first, after: $after, query: $query, sortKey: $sortKey, reverse: $reverse) {
    nodes { ${ORDER_ROW} }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const ORDER = `query Order($id: ID!, $lines: Int!, $after: String) {
  order(id: $id) {
    ${ORDER_ROW}
    lineItems(first: $lines, after: $after) {
      nodes {
        id title variantTitle sku vendor quantity currentQuantity
        product { id } variant { id }
        originalUnitPriceSet ${MONEY} discountedTotalSet ${MONEY} totalDiscountSet ${MONEY}
      }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

export const SALES_ORDERS = `query SalesOrders($first: Int!, $after: String, $query: String!) {
  orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: false) {
    nodes {
      id createdAt cancelledAt test sourceName discountCodes currentSubtotalLineItemsQuantity
      currentTotalPriceSet ${MONEY} totalRefundedSet ${MONEY}
      customerJourneySummary { customerOrderIndex lastVisit { source utmParameters { source medium campaign } } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const SHOP_ZONE = `query ShopZone { shop { currencyCode ianaTimezone } }`;

export const SALES_SCOPE = `query SalesScope($query: String!) {
  ordersCount(query: $query, limit: null) { count precision }
}`;

export const CUSTOMERS = `query Customers($first: Int!, $after: String, $query: String, $sortKey: CustomerSortKeys!, $reverse: Boolean!) {
  customers(first: $first, after: $after, query: $query, sortKey: $sortKey, reverse: $reverse) {
    nodes {
      id createdAt updatedAt state locale tags numberOfOrders verifiedEmail taxExempt lifetimeDuration productSubscriberStatus
      amountSpent { amount currencyCode }
      statistics { predictedSpendTier rfmGroup }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const DISCOUNT_APP = "title status startsAt endsAt";
const DISCOUNT_COMMON = `${DISCOUNT_APP} summary`;
const CODES = "asyncUsageCount usageLimit appliesOncePerCustomer codes(first: 5) { nodes { code } }";
const DISCOUNT_CODE = `${DISCOUNT_COMMON} ${CODES}`;

export const DISCOUNTS = `query Discounts($first: Int!, $after: String, $query: String) {
  discountNodes(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
    nodes {
      id
      discount {
        __typename
        ... on DiscountCodeBasic { ${DISCOUNT_CODE} }
        ... on DiscountCodeBxgy { ${DISCOUNT_CODE} }
        ... on DiscountCodeFreeShipping { ${DISCOUNT_CODE} }
        ... on DiscountCodeApp { ${DISCOUNT_APP} ${CODES} }
        ... on DiscountAutomaticBasic { ${DISCOUNT_COMMON} asyncUsageCount }
        ... on DiscountAutomaticBxgy { ${DISCOUNT_COMMON} asyncUsageCount }
        ... on DiscountAutomaticFreeShipping { ${DISCOUNT_COMMON} asyncUsageCount }
        ... on DiscountAutomaticApp { ${DISCOUNT_APP} asyncUsageCount }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const DISCOUNT_BY_CODE = `query DiscountByCode($code: String!) {
  shop { currencyCode }
  codeDiscountNodeByCode(code: $code) { id }
}`;

export const PRODUCT_UPDATE = `mutation ProductUpdate($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
    product { id title handle status vendor productType tags updatedAt seo { title description } }
    userErrors { field message }
  }
}`;

export const VARIANT_PRICES_UPDATE = `mutation VariantPricesUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants, allowPartialUpdates: false) {
    productVariants { id displayName sku price compareAtPrice }
    userErrors { code field message }
  }
}`;

export const TAGS_ADD = `mutation TagsAdd($id: ID!, $tags: [String!]!) {
  tagsAdd(id: $id, tags: $tags) { node { id } userErrors { field message } }
}`;

export const TAGS_REMOVE = `mutation TagsRemove($id: ID!, $tags: [String!]!) {
  tagsRemove(id: $id, tags: $tags) { node { id } userErrors { field message } }
}`;

export const INVENTORY_SET = `mutation InventorySet($input: InventorySetQuantitiesInput!, $key: String!) {
  inventorySetQuantities(input: $input) @idempotent(key: $key) {
    inventoryAdjustmentGroup { id createdAt reason changes { name delta quantityAfterChange item { id sku } location { id name } } }
    userErrors { code field message }
  }
}`;

export const DISCOUNT_CODE_CREATE = `mutation DiscountCodeCreate($discount: DiscountCodeBasicInput!) {
  discountCodeBasicCreate(basicCodeDiscount: $discount) {
    codeDiscountNode { id codeDiscount { ... on DiscountCodeBasic { title status startsAt endsAt summary usageLimit appliesOncePerCustomer codes(first: 1) { nodes { code } } } } }
    userErrors { code field message extraInfo }
  }
}`;

export const DOCUMENTS = {
  SHOP, PRODUCTS, PRODUCT, PRODUCT_STATE, PRODUCT_PRICES, COLLECTIONS, LOCATIONS, INVENTORY, ORDERS, ORDER, SALES_ORDERS, SALES_SCOPE, SHOP_ZONE,
  CUSTOMERS, DISCOUNTS, DISCOUNT_BY_CODE, PRODUCT_UPDATE, VARIANT_PRICES_UPDATE, TAGS_ADD, TAGS_REMOVE, INVENTORY_SET, DISCOUNT_CODE_CREATE,
  INVENTORY_LEVELS: inventoryLevelsQuery(2),
} as const;
