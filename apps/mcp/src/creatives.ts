import type { PlatformKey } from "./registry";
import { metaImageFileUrl } from "./sources/meta_ads/platforms/meta/creative-media";
import { demandGenFormat, pinterestFormat } from "./creative-format";

export type Creative = {
  id: string;
  platform: PlatformKey;
  nativeAssetId?: string;
  nativeAssetVersion?: string;
  kind: "image" | "video";
  name: string;
  nameSource?: "ad" | "asset_group" | "asset";
  assetName?: string;
  relatedAds?: CreativeReference[];
  relatedAssetGroups?: CreativeReference[];
  thumbnail: string | null;
  link: string | null;
  assetUrl?: string | null;
  landingPageUrl?: string;
  video?: string;
  format?: CreativeFormat;
  videoId?: string;
  pageId?: string;
  embed?: string;
  width?: number;
  height?: number;
};

export type CreativeFormat = "single" | "carousel" | "collection" | "flexible" | "automated" | "responsive"
  | "spark" | "catalog" | "story" | "lens" | "filter" | "asset";

const FORMATS = new Set<string>(["single", "carousel", "collection", "flexible", "automated", "responsive", "spark", "catalog", "story", "lens", "filter", "asset"]);
export function creativeFormat(value: unknown): CreativeFormat | undefined {
  return typeof value === "string" && FORMATS.has(value) ? value as CreativeFormat : undefined;
}

export type CreativeReference = { id: string; name: string | null };

export function withBusinessNames(creative: Creative, references: CreativeReference[], source: "ad" | "asset_group"): Creative {
  const unique = new Map<string, CreativeReference>();
  for (const reference of references) {
    const name = typeof reference.name === "string" && reference.name.trim() ? reference.name : null;
    const key = reference.id || name;
    if (key && (!unique.has(key) || name)) unique.set(key, { id: reference.id, name });
  }
  const related = [...unique.values()];
  const noun = source === "ad" ? "Ad" : "Asset group";
  const labels = [...new Set(related.map(({ id, name }) => name ?? `${noun} ${id}`))];
  return { ...creative, assetName: creative.assetName ?? creative.name,
    name: labels.join(" / ") || `${noun} name unavailable`, nameSource: source,
    ...(source === "ad" ? { relatedAds: related } : { relatedAssetGroups: related }) };
}

type Row = Record<string, unknown>;

function record(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;
}

function pick(row: Row, paths: string[]): string | null {
  for (const path of paths) {
    let cursor: unknown = row;
    for (const segment of path.split(".")) {
      const index = Number(segment);
      if (Number.isInteger(index) && Array.isArray(cursor)) cursor = cursor[index];
      else cursor = record(cursor)?.[segment];
      if (cursor === undefined || cursor === null) break;
    }
    if (typeof cursor === "string" && cursor.trim() !== "") return cursor;
    if (typeof cursor === "number") return String(cursor);
  }
  return null;
}

function size(row: Row, paths: string[]): number | undefined {
  const raw = pick(row, paths);
  const n = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function absolute(url: string | null, base: string): string | null {
  if (!url) return null;
  return /^https?:\/\//i.test(url) ? url : `${base}${url.startsWith("/") ? "" : "/"}${url}`;
}

export function platformImageUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;

  const host = parsed.hostname.toLowerCase();
  const known = CREATIVE_IMAGE_HOSTS.some((pattern) => {
    const domain = pattern.replace("https://", "");
    return domain.startsWith("*.")
      ? host === domain.slice(2) || host.endsWith(domain.slice(1))
      : host === domain;
  });
  if (!known) return null;

  parsed.protocol = "https:";
  return parsed.toString();
}

type Extractor = {
  platform: PlatformKey;
  arrays: {
    key: string;
    kind: "image" | "video";
    id: string[];
    name: string[];
    thumbnail: string[];
    link?: string[];
    landingPage?: string[];
    width?: string[];
    height?: string[];
    base?: string;
    video?: string[];
    embed?: string[];
    kindField?: string[];
  }[];
};

export const CREATIVE_TOOLS: Record<string, Extractor> = {
  openai_ads_list_ad_creatives: {platform:"openai_ads",arrays:[]},
  amazon_ads_list_creative_assets: {platform:"amazon_ads",arrays:[]},
  amazon_ads_get_creative_asset: {platform:"amazon_ads",arrays:[]},
  amazon_ads_get_product_metadata: {platform:"amazon_ads",arrays:[]},
  linkedin_list_ad_creatives: {platform:"linkedin_ads",arrays:[]},
  bing_list_ad_creatives: {platform:"bing_ads",arrays:[]},
  reddit_list_ad_creatives: {platform:"reddit_ads",arrays:[]},
  snapchat_list_ad_creatives: {platform:"snapchat_ads",arrays:[]},
  meta_get_creative_assets: {
    platform: "meta_ads",
    arrays: [{ key: "assets", kind: "image", id: ["gallery_id", "ad_id", "creative_id"],
      name: ["creative_name", "creative_id"], thumbnail: ["image_url", "thumbnail_url"],
      link: ["source", "image_url", "thumbnail_url"], landingPage: ["link_url"], video: ["source"], kindField: ["media_kind"] }],
  },
  meta_list_ad_images: {
    platform: "meta_ads",
    arrays: [
      {
        key: "images",
        kind: "image",
        id: ["hash", "id"],
        name: ["name", "hash"],
        thumbnail: ["url", "url_128", "permalink_url"],
        width: ["original_width", "width"],
        height: ["original_height", "height"],
      },
    ],
  },
  meta_list_ad_videos: {
    platform: "meta_ads",
    arrays: [
      {
        key: "videos",
        kind: "video",
        id: ["id"],
        name: ["title", "name", "id"],
        thumbnail: ["thumbnail_largest.uri", "thumbnail_preferred.uri", "picture"],
        link: ["permalink_url", "source"],
        video: ["source"],
        base: "https://www.facebook.com",
      },
    ],
  },
  tiktok_list_ad_images: {
    platform: "tiktok_ads",
    arrays: [
      {
        key: "images",
        kind: "image",
        id: ["image_id", "id"],
        name: ["file_name", "image_id"],
        thumbnail: ["image_url"],
        width: ["width"],
        height: ["height"],
      },
    ],
  },
  tiktok_list_ad_videos: {
    platform: "tiktok_ads",
    arrays: [
      {
        key: "videos",
        kind: "video",
        id: ["video_id", "id"],
        name: ["file_name", "video_id"],
        thumbnail: ["cover_url", "video_cover_url"],
        link: ["preview_url"],
        video: ["preview_url"],
      },
    ],
  },
  google_ads_list_image_assets: {
    platform: "google_ads",
    arrays: [
      {
        key: "imageAssets",
        kind: "image",
        id: ["asset.id", "asset.resourceName"],
        name: ["asset.name", "asset.id"],
        thumbnail: ["asset.imageAsset.fullSize.url"],
        width: ["asset.imageAsset.fullSize.widthPixels"],
        height: ["asset.imageAsset.fullSize.heightPixels"],
      },
    ],
  },
  google_ads_list_video_assets: {
    platform: "google_ads",
    arrays: [
      {
        key: "videoAssets",
        kind: "video",
        id: ["asset.id", "asset.resourceName"],
        name: ["asset.name", "asset.id"],
        thumbnail: ["derivedUrls.thumbnail_url", "derivedUrls.thumbnail_fallback_url"],
        link: ["derivedUrls.watch_url", "derivedUrls.embed_url"],
        embed: ["derivedUrls.embed_url"],
      },
    ],
  },
  google_ads_get_demand_gen_assets: {
    platform: "google_ads",
    arrays: [
      { key: "imageAssets", kind: "image", id: ["galleryId", "asset.id"], name: ["asset.name", "asset.id"],
        thumbnail: ["asset.imageAsset.fullSize.url"], width: ["asset.imageAsset.fullSize.widthPixels"], height: ["asset.imageAsset.fullSize.heightPixels"] },
      { key: "videoAssets", kind: "video", id: ["galleryId", "asset.id"], name: ["asset.name", "asset.id"],
        thumbnail: ["asset.derivedUrls.thumbnail_url", "asset.derivedUrls.thumbnail_fallback_url"],
        link: ["asset.derivedUrls.watch_url"], embed: ["asset.derivedUrls.embed_url"] },
    ],
  },
  pinterest_list_ad_creatives: {
    platform: "pinterest_ads",
    arrays: [
      {
        key: "creatives",
        kind: "image",
        id: ["galleryId", "adId", "pinId"],
        name: ["pinTitle", "pinId"],
        thumbnail: ["imageUrls.0", "thumbnailUrl"],
        landingPage: ["destinationUrl"],
        video: ["videoUrl"],
        kindField: ["mediaType"],
      },
    ],
  },
};

function demandGenLogoIds(ad: Row): Set<string> {
  const ids = (value: unknown) => (Array.isArray(value) ? value : [])
    .map((item) => String(record(item)?.asset ?? "").split("/").pop() ?? "").filter(Boolean);
  const logos = new Set<string>(), visuals = new Set<string>();
  for (const key of ["demandGenVideoResponsiveAd", "demandGenMultiAssetAd"]) {
    const body = record(ad[key]) ?? {};
    for (const [field, value] of Object.entries(body)) for (const id of ids(value)) (field === "logoImages" ? logos : visuals).add(id);
  }
  for (const id of visuals) logos.delete(id);
  return logos;
}

export function isCreativeTool(name: string): boolean {
  return name in CREATIVE_TOOLS;
}

export function creativesFrom(tool: string, payload: unknown): Creative[] {
  if (tool === "openai_ads_list_ad_creatives") return ((record(payload)?.assets ?? []) as Creative[]).filter(c=>c.thumbnail && c.platform === "openai_ads");
  if (["amazon_ads_list_creative_assets", "amazon_ads_get_creative_asset", "amazon_ads_get_product_metadata"].includes(tool)) return ((record(payload)?.assets ?? []) as Creative[]).filter(c => c.platform === "amazon_ads" && (c.thumbnail || c.video));
  if (tool === "linkedin_list_ad_creatives") return ((record(payload)?.assets ?? []) as Creative[]).filter(c=>c.platform === "linkedin_ads" && (c.thumbnail || c.video));
  if (tool === "bing_list_ad_creatives") return ((record(payload)?.assets ?? []) as Creative[]).filter(c=>c.thumbnail && c.platform === "bing_ads");
  if (tool === "reddit_list_ad_creatives") return ((record(payload)?.assets ?? []) as Creative[]).filter(c=>c.thumbnail && c.platform === "reddit_ads");
  if (tool === "snapchat_list_ad_creatives") return ((record(payload)?.assets ?? []) as Creative[]).filter(c=>c.thumbnail && c.platform === "snapchat_ads");
  const spec = CREATIVE_TOOLS[tool];
  let body = record(payload);
  if (!spec || !body) return [];

  if (tool === "meta_get_creative_assets" && Array.isArray(body.assets)) {
    body = { ...body, assets: body.assets.flatMap((raw) => {
      const row = record(raw) ?? {};
      if (row.creative_format === "catalog_dpa") return [];
      if (Array.isArray(row.media)) return row.media.map(rawMedia => {
        const media = record(rawMedia) ?? {};
        return {...row, image_url:undefined, thumbnail_url:undefined, video_id:undefined, ...media,
          gallery_id:`${row.ad_id ?? row.creative_id}/${media.media_id}`,
          media_kind:media.video_id ? "video" : "image"};
      });
      return [{ ...row, media_kind: row.video_id ? "video" : "image" }];
    }) };
  }
  if (tool === "google_ads_get_demand_gen_assets") {
    const assets = (Array.isArray(body.ads) ? body.ads : []).flatMap((raw) => {
      const row = record(raw) ?? {};
      const ad = record(record(row.adGroupAd)?.ad) ?? {};
      const logos = demandGenLogoIds(ad);
      return (Array.isArray(row.resolvedAssets) ? row.resolvedAssets : [])
        .filter((asset) => !logos.has(String(record(asset)?.id ?? "")))
        .map((asset) => ({
          asset, adId: ad.id, adName: ad.name, galleryId: `${ad.id}/${record(asset)?.id}`, format: demandGenFormat(ad.type),
        }));
    });
    body = { ...body, imageAssets: assets, videoAssets: assets };
  }

  if (tool === "pinterest_list_ad_creatives" && Array.isArray(body.creatives)) {
    body = {...body,creatives:body.creatives.flatMap(raw=>{
      const row=record(raw)??{}, images=Array.isArray(row.imageUrls)?row.imageUrls:[];
      if (/video/i.test(String(row.mediaType)) || images.length<2) return [row];
      return images.map((url,index)=>({...row,galleryId:`${row.adId??row.pinId}/image:${index}`,imageUrls:[url]}));
    })};
  }

  const out: Creative[] = [];
  for (const shape of spec.arrays) {
    const rows = body[shape.key];
    if (!Array.isArray(rows)) continue;

    for (const raw of rows) {
      const row = record(raw);
      if (!row) continue;
      const found = spec.platform === "meta_ads"
        ? metaImageFileUrl(...shape.thumbnail.map(path => absolute(pick(row, [path]), shape.base ?? ""))) ?? null
        : absolute(pick(row, shape.thumbnail), shape.base ?? "");
      const declared = shape.kindField ? pick(row, shape.kindField) : null;
      const isVideo = declared ? /video/i.test(declared) : shape.kind === "video";
      if (!found && !(isVideo && (pick(row, ["video_id"]) || (tool === "meta_list_ad_videos" && pick(row,["id"])) || (shape.video && pick(row,shape.video))))) continue;
      const thumbnail = found ? platformImageUrl(found) ?? found : null;

      const creative: Creative = {
        id: pick(row, shape.id) ?? thumbnail ?? pick(row,["video_id"])!,
        platform: spec.platform,
        nativeAssetId: pick(row, ["asset.id", "video_id", "image_id"]) ?? undefined,
        kind: declared ? (/video/i.test(declared) ? "video" : "image") : shape.kind,
        name: pick(row, shape.name) ?? "Untitled",
        nameSource: "asset",
        thumbnail,
        link: (() => {
          const target = absolute(shape.link ? pick(row, shape.link) : null, shape.base ?? "");
          if (!target) return thumbnail;
          return platformImageUrl(target) ?? target;
        })(),
        width: shape.width ? size(row, shape.width) : undefined,
        height: shape.height ? size(row, shape.height) : undefined,
        video: shape.video ? (platformImageUrl(pick(row, shape.video) ?? "") ?? undefined) : undefined,
        videoId: spec.platform === "meta_ads" && (declared ? /video/i.test(declared) : shape.kind === "video")
          ? (pick(row, tool === "meta_list_ad_videos" ? ["id"] : ["video_id"]) ?? undefined) : undefined,
        pageId: spec.platform === "meta_ads" ? pick(row,["page_id"]) ?? pick(row,["effective_object_story_id"])?.split("_")[0] ?? undefined : undefined,
        embed: shape.embed ? (pick(row, shape.embed) ?? undefined) : undefined,
      };
      creative.assetUrl = creative.kind === "image" ? thumbnail
        : creative.video ?? (spec.platform === "google_ads" && /^https:\/\/www\.youtube\.com\/(watch\?|embed\/)/.test(creative.link ?? "") ? creative.link : null);
      creative.link = creative.assetUrl;
      const format = spec.platform === "meta_ads" ? creativeFormat(pick(row, ["creative_format"]))
        : tool === "pinterest_list_ad_creatives" ? pinterestFormat(row.creativeType, row.mediaType)
        : tool === "google_ads_get_demand_gen_assets" ? creativeFormat(row.format) : undefined;
      if (format) creative.format = format;
      const destination = shape.landingPage ? absolute(pick(row, shape.landingPage), "") : null;
      if (destination && /^https?:\/\//i.test(destination)) creative.landingPageUrl = destination;
      const adId = pick(row, ["ad_id", "adId", "adGroupAd.ad.id", "ad_group_ad.ad.id"]);
      const adName = pick(row, ["ad_name", "adName", "adGroupAd.ad.name", "ad_group_ad.ad.name"]);
      out.push(adId || adName ? withBusinessNames(creative, [{ id: adId ?? "", name: adName }], "ad") : creative);
    }
  }
  return out;
}

export const CREATIVE_IMAGE_HOSTS = [
  "https://*.oaiusercontent.com",
  "https://m.media-amazon.com",
  "https://images-na.ssl-images-amazon.com",
  "https://images-eu.ssl-images-amazon.com",
  "https://*.licdn.com",

  "https://www.facebook.com",
  "https://*.fbcdn.net",
  "https://*.facebook.com",
  "https://*.tiktokcdn.com",
  "https://*.tiktokcdn-eu.com",
  "https://*.tiktokcdn-us.com",
  "https://*.ibyteimg.com",
  "https://*.byteimg.com",
  "https://tpc.googlesyndication.com",
  "https://i.ytimg.com",
  "https://www.bing-exp.com",
  "https://i.pinimg.com",
  "https://storage.googleapis.com",
  "https://adsapi.snapchat.com",
  "https://i.redd.it",
  "https://v.redd.it",
  "https://preview.redd.it",
  "https://external-preview.redd.it",
  "https://packaged-media.redd.it",
  "https://s3.amazonaws.com",
];

export const CREATIVE_FRAME_HOSTS = ["https://www.youtube.com"];
