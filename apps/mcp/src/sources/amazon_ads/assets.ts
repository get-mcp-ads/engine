import { z } from "zod";
import type { Creative } from "../../creatives";
import { account, ok, register, scoped, type AmazonConfig, type Collector } from "./shared";

export const amazonAssetId = z.string().regex(/^amzn1\.assetlibrary\.[A-Za-z0-9._-]{1,180}$/);
const asin = z.string().regex(/^[A-Z0-9]{10}$/);
type Row = Record<string, any>;

export function amazonMediaUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && !u.port &&
      (u.hostname === "m.media-amazon.com" || u.hostname === "images-na.ssl-images-amazon.com" || u.hostname === "images-eu.ssl-images-amazon.com") ? u.href : null;
  } catch { return null; }
}

export function amazonAsset(row: Row): Creative | null {
  const id = row.assetId ?? row.assetIdentifier?.assetId;
  if (typeof id !== "string") return null;
  const kind = row.assetType === "VIDEO" || /video|mp4|mov/i.test(row.fileMetadata?.contentType ?? row.fileMetadata?.extension ?? "") ? "video" : "image";
  const locations = row.storageLocationUrls ?? {};
  const variants: [string, unknown][] = [...Object.entries(locations.processedUrls ?? {}), ...(row.assetFiles?.processedFiles ?? []).map((f: Row) => [f.profile, f.url])];
  const original = amazonMediaUrl(locations.defaultUrl ?? row.assetFiles?.defaultUrl ?? row.url);
  const thumbnail = variants.filter(([profile]) => /THUMBNAIL|COVER/i.test(profile)).map(([, url]) => amazonMediaUrl(url)).find(Boolean) ?? (kind === "image" ? original : null);
  const video = kind === "video" ? variants.filter(([profile]) => /^MP4/i.test(profile)).map(([, url]) => amazonMediaUrl(url)).find(Boolean) ?? original : null;
  if (!thumbnail && !video) return null;
  return { id, nativeAssetId: id, ...(typeof row.assetIdentifier?.version === "string" ? {nativeAssetVersion:row.assetIdentifier.version} : {}), platform: "amazon_ads", kind, name: row.name || id, nameSource: "asset",
    thumbnail, link: video ?? original ?? thumbnail, assetUrl: original, ...(video ? { video } : {}),
    width: row.fileMetadata?.width || row.fileMetadata?.resolutionWidth || undefined,
    height: row.fileMetadata?.height || row.fileMetadata?.resolutionHeight || undefined };
}

export function amazonProductAssets(products: Row[]): Creative[] {
  return products.flatMap(p => {
    const url = amazonMediaUrl(p.imageUrl);
    if (!url || typeof p.asin !== "string") return [];
    return [{ id: p.asin, nativeAssetId: p.asin, platform: "amazon_ads" as const, kind: "image" as const,
      name: p.title || p.asin, nameSource: "asset" as const, thumbnail: url, link: url, assetUrl: url }];
  });
}

export function registerAmazonAssets(c: Collector, config: AmazonConfig) {
  register(c, "amazon_ads_list_creative_assets", "Search the Amazon creative asset library: images, logos and videos, native download/playback URLs, sizes and moderation metadata. One page; continue with nextToken using the same filters. Uploaded assets are not proof of campaign use or delivery. Sponsored Products images come from get_product_metadata instead.", {
    ...account, text: z.string().max(200).optional(), assetType: z.enum(["IMAGE", "VIDEO"]).optional(),
    limit: z.number().int().min(1).max(100).default(50), nextToken: z.string().min(1).max(8192).optional(),
  }, async a => {
    const { api, region, profileId } = scoped(config, a.accountId);
    const result = await api.request<Row>(region, "/assets/search", profileId, "POST", {
      ...(a.text ? { text: a.text } : {}), ...(a.assetType ? { filterCriteria: { valueFilters: [{ valueField: "ASSET_TYPE", values: [a.assetType] }] } } : {}),
      pageCriteria: { size: a.limit, ...(a.nextToken ? { identifier: { token: a.nextToken } } : {}) }, sortCriteria: { field: "CREATED_TIME", order: "DESC" },
    }, "application/json", "application/vnd.creativeassetssearchassetsresponse.v3+json");
    if (!Array.isArray(result.assetList)) throw new Error("Amazon returned an invalid asset library response.");
    const assets = result.assetList.map(amazonAsset).filter(Boolean);
    return ok({ accountId: a.accountId, assets, metadata: result.assetList, nextToken: result.token ?? null,
      totalRecords: result.totalRecords, partial: Boolean(result.token), unresolvedAssets: result.assetList.length - assets.length,
      notes: ["Library assets may be unused. Moderation status does not prove ad eligibility. Refresh by asset ID when URLs expire."] });
  });
  register(c, "amazon_ads_get_creative_asset", "Refresh one native Amazon image/video asset in the selected profile. Returns every version and its files; no guessed URLs and no cross-profile fallback. Pass its native assetId from list_creative_assets.", {
    ...account, assetId: amazonAssetId,
  }, async a => {
    const { api, region, profileId } = scoped(config, a.accountId);
    const result = await api.request<Row>(region, `/assets?${new URLSearchParams({ assetId: a.assetId })}`, profileId, "GET", undefined, "application/vnd.creativeassetsgetresponse.v3+json");
    if (result.assetGlobal?.assetId !== a.assetId || !Array.isArray(result.assetVersionList)) throw new Error("Amazon asset ID mismatch or malformed response.");
    const versions = result.assetVersionList.map((v: Row) => ({ ...v, assetId: a.assetId, assetType: result.assetGlobal.assetType }));
    return ok({ accountId: a.accountId, assetId: a.assetId, assets: versions.map(amazonAsset).filter(Boolean), versions,
      notes: ["Versions are not separate ads. Video covers do not establish motion or audio."] });
  });
  register(c, "amazon_ads_get_product_metadata", "Read advertised product titles, native image URLs, stock, price and eligibility from the advertiser's Amazon catalog. Retrieves Sponsored Products visuals without scraping retail pages. Page through pageIndex or Amazon's cursorToken; product images are not complete rendered ads.", {
    ...account, asins: z.array(asin).min(1).max(100).optional(), search: z.string().min(1).max(200).optional(),
    adProduct: z.enum(["SP", "SB", "SD"]).default("SP"), pageIndex: z.number().int().min(0).max(99).default(0),
    limit: z.number().int().min(1).max(100).default(50), cursorToken: z.string().min(1).max(8192).optional(),
  }, async a => {
    if (a.asins && a.search) throw new Error("Use ASINs or search, not both.");
    const { api, region, profileId } = scoped(config, a.accountId);
    const result = await api.request<Row>(region, "/product/metadata", profileId, "POST", {
      adType: a.adProduct, checkItemDetails: true, checkEligibility: true, pageIndex: a.pageIndex, pageSize: a.limit,
      ...(a.asins ? { asins: a.asins } : {}), ...(a.search ? { searchStr: a.search } : {}), ...(a.cursorToken ? { cursorToken: a.cursorToken } : {}),
    }, "application/vnd.productmetadatarequest.v1+json", "application/vnd.productmetadataresponse.v1+json");
    if (!Array.isArray(result.ProductMetadataList)) throw new Error("Amazon returned an invalid product metadata response.");
    const products = result.ProductMetadataList;
    const hasMore = Boolean(result.cursorToken) || (typeof result.totalCount === "number" ? (a.pageIndex + 1) * a.limit < result.totalCount : products.length === a.limit);
    return ok({ accountId: a.accountId, products, assets: amazonProductAssets(products), totalCount: result.totalCount,
      cursorToken: result.cursorToken ?? null, nextPageIndex: hasMore && !result.cursorToken ? a.pageIndex + 1 : null, partial: hasMore,
      notes: ["These are catalog product images, not complete ad previews. Names are product titles, not campaign/ad names."] });
  });
}
