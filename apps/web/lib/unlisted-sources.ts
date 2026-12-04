import { SOURCES, type Source } from "@/lib/site";

export type HeldSource = Omit<Source, "id"> & { id: Source["id"] | "shopify" };

export const SHOPIFY_SOURCE: HeldSource = {
  id: "shopify",
  name: "Shopify",
  reach: "Products, variants, collections, inventory by location, orders of the last 60 days, sales by day, campaign or channel, customer segments without personal data, and discounts.",
  writes: "Update product details, tags, prices and inventory, and create discount codes. Every change is previewed and applied only after confirmation.",
  status: "live",
};

export const UNLISTED_SOURCES: HeldSource[] = [SHOPIFY_SOURCE];

export const heldSource = (id: string): HeldSource | undefined => SOURCES.find((s) => s.id === id) ?? UNLISTED_SOURCES.find((s) => s.id === id);
