type Row = Record<string, unknown>;
const obj = (v: unknown): Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {};
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.map(obj) : [];
const str = (...vs: unknown[]): string | undefined => {
  for (const v of vs) {
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return undefined;
};
const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

const MEDIA_HOST = /(^|\.)(tiktokcdn(-eu|-us)?\.com|ibyteimg\.com|byteimg\.com)$/;

export type TikTokRenderImage = { url: string; width?: number; height?: number };
export type TikTokRender = {
  kind: "tiktok";
  mediaType: "video" | "image" | "carousel";
  identity?: { displayName?: string; username?: string; avatar?: string };
  text?: string;
  texts: string[];
  link?: string;
  domain?: string;
  callToAction?: string;
  cover?: TikTokRenderImage;
  video?: { url: string; durationSeconds?: number; width?: number; height?: number };
  images: TikTokRenderImage[];
  variants: { texts: number; media: number };
};

export function tiktokMedia(url: unknown, width?: unknown, height?: unknown): TikTokRenderImage | undefined {
  if (typeof url !== "string" || !url) return undefined;
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol) || !MEDIA_HOST.test(parsed.hostname)) return undefined;
    parsed.protocol = "https:";
    return { url: parsed.toString(), width: num(width), height: num(height) };
  } catch {
    return undefined;
  }
}

export function tiktokCtaLabel(value: unknown): string | undefined {
  const raw = str(value);
  if (!raw || /^\d+$/.test(raw) || /^(UNSPECIFIED|NONE)$/.test(raw)) return undefined;
  return raw.toLowerCase().split("_").join(" ").replace(/^./, (c) => c.toUpperCase());
}

function cleanLink(link?: string): string | undefined {
  if (!link) return undefined;
  try {
    const url = new URL(link);
    if (!/^https?:$/.test(url.protocol)) return undefined;
    for (const key of [...url.searchParams.keys()]) if (/^utm_/i.test(key) || /__[A-Z_]+__/.test(url.searchParams.get(key) ?? "")) url.searchParams.delete(key);
    return url.toString();
  } catch {
    return undefined;
  }
}

export type TikTokCreative = {
  texts: string[];
  link?: string;
  callToAction?: string;
  videoId?: string;
  imageIds: string[];
  coverUri?: string;
  identity?: { id: string; type: string; bcId?: string };
  displayName?: string;
  materials: number;
};

export function tiktokCreative(ad: Row | undefined, smartPlus: Row | undefined, adId: string): TikTokCreative | null {
  if (smartPlus) {
    const list = rows(smartPlus.creative_list);
    const material = list.find((m) => str(m.smart_plus_creative_id, m.ad_material_id) === adId || str(m.ad_material_id) === adId)
      ?? list.find((m) => /VIDEO/.test(str(obj(m.creative_info).ad_format) ?? "")) ?? list[0];
    const info = obj(material?.creative_info), config = obj(smartPlus.ad_configuration);
    const identityId = str(info.identity_id, config.identity_id), identityType = str(info.identity_type, config.identity_type);
    return {
      texts: [...new Set(rows(smartPlus.ad_text_list).map((t) => str(t.ad_text)).filter((t): t is string => !!t))],
      link: str(...rows(smartPlus.landing_page_url_list).map((l) => l.landing_page_url)),
      videoId: str(obj(info.video_info).video_id),
      imageIds: rows(info.image_info).map((i) => str(i.web_uri)).filter((i): i is string => !!i),
      coverUri: str(rows(info.image_info)[0]?.web_uri),
      identity: identityId && identityType ? { id: identityId, type: identityType, bcId: str(info.identity_authorized_bc_id, config.identity_authorized_bc_id) } : undefined,
      materials: list.length,
    };
  }
  if (!ad) return null;
  const identityId = str(ad.identity_id), identityType = str(ad.identity_type);
  return {
    texts: [str(ad.ad_text), ...(Array.isArray(ad.ad_texts) ? ad.ad_texts.map((t) => str(t)) : [])].filter((t, i, a): t is string => !!t && a.indexOf(t) === i),
    link: str(ad.landing_page_url),
    callToAction: tiktokCtaLabel(ad.call_to_action),
    videoId: str(ad.video_id),
    imageIds: Array.isArray(ad.image_ids) ? ad.image_ids.map((i) => str(i)).filter((i): i is string => !!i) : [],
    identity: identityId && identityType ? { id: identityId, type: identityType, bcId: str(ad.identity_authorized_bc_id) } : undefined,
    displayName: str(ad.display_name),
    materials: 1,
  };
}

export type TikTokLookups = { video?: Row; images: Row[]; identity?: Row };

export function tiktokRender(creative: TikTokCreative, look: TikTokLookups): TikTokRender | null {
  const video = obj(look.video), identity = obj(look.identity);
  const rank = (i: Row) => { const at = creative.imageIds.indexOf(str(i.image_id, i.web_uri) ?? ""); return at < 0 ? creative.imageIds.length : at; };
  const images = [...look.images].sort((a, b) => rank(a) - rank(b)).map((i) => tiktokMedia(i.image_url ?? i.url, i.width, i.height)).filter((i): i is TikTokRenderImage => !!i).slice(0, 10);
  const cover = tiktokMedia(video.video_cover_url, video.width, video.height) ?? images[0];
  const file = creative.videoId ? tiktokMedia(video.preview_url, video.width, video.height) : undefined;
  if (!cover && !file) return null;
  const link = cleanLink(creative.link);
  let domain: string | undefined;
  try { domain = link ? new URL(link).hostname.replace(/^www\./, "") : undefined; } catch { domain = undefined; }
  const displayName = str(identity.display_name, creative.displayName), username = str(identity.username);
  const avatar = tiktokMedia(identity.profile_image_url ?? identity.profile_image)?.url;
  return {
    kind: "tiktok",
    mediaType: creative.videoId ? "video" : images.length > 1 ? "carousel" : "image",
    identity: displayName || username || avatar ? { displayName, username, avatar } : undefined,
    text: creative.texts[0],
    texts: creative.texts.slice(0, 5),
    link,
    domain,
    callToAction: creative.callToAction,
    cover,
    video: file ? { url: file.url, durationSeconds: num(video.duration), width: file.width, height: file.height } : undefined,
    images: creative.videoId ? [] : images,
    variants: { texts: creative.texts.length, media: creative.materials },
  };
}
