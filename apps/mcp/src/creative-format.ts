import type { CreativeFormat } from "./creatives";

type Row = Record<string, unknown>;

const text = (value: unknown) => (typeof value === "string" ? value.trim().toUpperCase() : "");
const present = (value: unknown) => (typeof value === "string" || typeof value === "number") && !["", "0"].includes(String(value).trim());

export function tiktokAdFormat(ad: Row): CreativeFormat | undefined {
  const format = text(ad.ad_format);
  if (format === "CATALOG_CAROUSEL" || present(ad.catalog_id)) return "catalog";
  if (present(ad.tiktok_item_id)) return "spark";
  if (format === "CAROUSEL_ADS") return "carousel";
  if (format === "SINGLE_VIDEO" || format === "SINGLE_IMAGE") return "single";
  if (present(ad.smart_plus_ad_id) || text(ad.campaign_automation_type).includes("SMART_PLUS")) return "automated";
  return undefined;
}

export function pinterestFormat(creativeType: unknown, mediaType?: unknown): CreativeFormat | undefined {
  const type = text(creativeType), media = text(mediaType);
  if (type === "SHOPPING" || type === "SHOP_THE_PIN") return "catalog";
  if (type.includes("COLLECTION")) return "collection";
  if (type === "IDEA") return "story";
  if (type === "CAROUSEL" || media === "CAROUSEL" || media === "MIXED") return "carousel";
  if (["REGULAR", "VIDEO", "MAX_VIDEO"].includes(type)) return "single";
  return undefined;
}

const SNAP_SINGLE = new Set(["SNAP_AD", "APP_INSTALL", "LONGFORM_VIDEO", "WEB_VIEW", "DEEP_LINK", "REMOTE_WEBPAGE",
  "AD_TO_LENS", "AD_TO_CALL", "AD_TO_MESSAGE", "AD_TO_PLACE", "LEAD_GENERATION"]);

export function snapchatFormat(adType: unknown, creative: Row): CreativeFormat | undefined {
  const types = [text(adType), text(creative.type)].filter(Boolean);
  if (creative.dynamic_render_properties || types.some((t) => /DYNAMIC|CATALOG/.test(t))) return "catalog";
  if (types.some((t) => t === "STORY" || t === "COMPOSITE")) return "story";
  if (types.includes("COLLECTION")) return "collection";
  if (types.some((t) => t.startsWith("LENS"))) return "lens";
  if (types.includes("FILTER")) return "filter";
  if (types.some((t) => SNAP_SINGLE.has(t))) return "single";
  return undefined;
}

export function demandGenFormat(adType: unknown): CreativeFormat | undefined {
  switch (text(adType)) {
    case "DEMAND_GEN_VIDEO_RESPONSIVE_AD": case "DEMAND_GEN_MULTI_ASSET_AD": return "responsive";
    case "DEMAND_GEN_CAROUSEL_AD": return "carousel";
    case "DEMAND_GEN_PRODUCT_AD": return "catalog";
    default: return undefined;
  }
}

export function sharedFormat(formats: (CreativeFormat | undefined)[]): CreativeFormat | undefined {
  const unique = new Set(formats);
  return unique.size === 1 ? [...unique][0] : undefined;
}
