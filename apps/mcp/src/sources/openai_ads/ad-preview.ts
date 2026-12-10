import { OpenAIAdsError, type OpenAIAdsClient } from "@get-mcp-ads/db/openai-ads";

export const OPENAI_PREVIEW_FRAME_HOSTS = ["https://ads.openai.com"];

const PREVIEW_HOURS = 24;
const IMAGE_HOST = /(^|\.)oaiusercontent\.com$/;

type Warning = { area: string; message: string; suggestion?: string };
type Crop = { x: number; y: number; width: number; height: number };
export type ChatCardImage = { url: string; fileId?: string; crop?: Crop };
export type ChatCardRender = {
  kind: "chat_card";
  format: "single_image" | "multi_image" | "product";
  advertiser?: string;
  title?: string;
  body?: string;
  price?: string;
  link?: string;
  domain?: string;
  learnMore: boolean;
  ctaLabel?: string;
  fromFeed?: true;
  images: ChatCardImage[];
};
export type ChatGPTPreviewFrame = { format: "CHATGPT_CONVERSATION"; label: string; url: string; width: number; height: number; frameable: true; expiresAt: string };

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

const FEED_FIELD = /\{\{[^{}]*\}\}/;

function literal(value: unknown): string | undefined {
  const found = text(value);
  return found && !FEED_FIELD.test(found) ? found : undefined;
}

function attribute(tag: string, name: string): string | undefined {
  const found = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i"));
  const raw = found ? found[2] ?? found[3] : undefined;
  return raw?.replace(/&amp;/g, "&");
}

function dimension(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 100 && n <= 2000 ? n : fallback;
}

export function openaiPreviewFrame(response: unknown, now = Date.now()): ChatGPTPreviewFrame | null {
  const data = record(response)?.data;
  const first = Array.isArray(data) ? record(data[0]) : undefined;
  const body = text(first?.body);
  const tag = body?.match(/<iframe\b[^>]*>/i)?.[0];
  const src = tag ? attribute(tag, "src") : undefined;
  if (!tag || !src) return null;
  try {
    const url = new URL(src);
    if (url.protocol !== "https:" || !OPENAI_PREVIEW_FRAME_HOSTS.includes(url.origin) || !url.pathname.startsWith("/previews/")) return null;
    return {
      format: "CHATGPT_CONVERSATION",
      label: "ChatGPT conversation",
      url: url.toString(),
      width: dimension(attribute(tag, "width"), 390),
      height: dimension(attribute(tag, "height"), 220),
      frameable: true,
      expiresAt: new Date(now + PREVIEW_HOURS * 3_600_000).toISOString(),
    };
  } catch {
    return null;
  }
}

function imageUrl(value: unknown, now: number): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !IMAGE_HOST.test(url.hostname)) return undefined;
    const expiry = url.searchParams.get("se");
    return !expiry || Date.parse(expiry) > now ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function crop(value: unknown): Crop | undefined {
  const c = record(value);
  if (!c) return undefined;
  const parts = [c.x, c.y, c.width, c.height];
  if (!parts.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1)) return undefined;
  const [x, y, width, height] = parts as number[];
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

export function chatCardRender(ad: Record<string, unknown>, advertiser: string | undefined, now = Date.now()): ChatCardRender | null {
  const creative = record(ad.creative);
  if (!creative) return null;
  const type = text(creative.type);
  if (type !== "chat_card" && type !== "product_ad_template") return null;
  const images: ChatCardImage[] = [];
  for (const item of Array.isArray(creative.images) ? creative.images : []) {
    const entry = record(item);
    const url = imageUrl(entry?.image_url, now);
    const fileId = text(entry?.file_id);
    if (url) images.push({ url, ...(fileId ? { fileId } : {}) });
  }
  if (!images.length) {
    const url = imageUrl(creative.image_url, now);
    const square = crop(creative.image_crop);
    const fileId = text(creative.file_id);
    if (url) images.push({ url, ...(fileId ? { fileId } : {}), ...(square ? { crop: square } : {}) });
  }
  const format = type === "product_ad_template" ? "product" : images.length > 1 ? "multi_image" : "single_image";
  const link = text(creative.target_url);
  let domain: string | undefined;
  try { domain = link ? new URL(link).hostname.replace(/^www\./, "") : undefined; } catch { domain = undefined; }
  const fromFeed = type === "product_ad_template" && [creative.title, creative.body, creative.price].some((v) => typeof v === "string" && FEED_FIELD.test(v));
  const field = fromFeed ? () => undefined : type === "product_ad_template" ? literal : text;
  const title = field(creative.title);
  const body = field(creative.body);
  const price = field(creative.price);
  if (fromFeed) images.length = 0;
  const ctaLabel = text(creative.cta_label);
  if (!title && !images.length && !fromFeed) return null;
  return {
    kind: "chat_card",
    format,
    ...(advertiser ? { advertiser } : {}),
    ...(title ? { title } : {}),
    ...(body ? { body } : {}),
    ...(price ? { price } : {}),
    ...(link ? { link } : {}),
    ...(domain ? { domain } : {}),
    learnMore: format !== "product" && !!link,
    ...(ctaLabel && format !== "product" && link ? { ctaLabel: ctaLabel.slice(0, 40) } : {}),
    ...(fromFeed ? { fromFeed: true as const } : {}),
    images: images.slice(0, 6),
  };
}

function reason(error: unknown): string {
  return error instanceof OpenAIAdsError ? error.message : "ChatGPT Ads returned an error.";
}

export async function openaiAdPreview(client: OpenAIAdsClient, adAccountId: string, adId: string) {
  const ad = await client.entity(adAccountId, "ads", adId);
  if (ad.id !== adId) throw new OpenAIAdsError(502, "INVALID_RESPONSE", "The ad readback returned another ad.");
  const warnings: Warning[] = [];
  const [page, advertiser] = await Promise.all([
    client.adPreview(adAccountId, adId).then((response) => {
      const frame = openaiPreviewFrame(response);
      if (!frame) warnings.push({ area: "ad_preview_page", message: "ChatGPT Ads returned no preview frame for this ad." });
      return frame;
    }, (error: unknown) => {
      warnings.push({ area: "ad_preview_page", message: `ChatGPT Ads did not return its preview: ${reason(error)}`, suggestion: "ChatGPT Ads previews only submitted ads; a draft must be submitted first (it can stay paused)." });
      return null;
    }),
    client.account(adAccountId).then((account) => text(account.name), () => undefined),
  ]);
  const render = chatCardRender(ad, advertiser);
  if (!page && !render) warnings.push({ area: "ad_preview", message: "ChatGPT Ads returned nothing to show for this ad." });
  const previews = page ? [page] : [];
  const creative = record(ad.creative);
  const name = text(ad.name);
  const status = text(ad.status);
  const reviewStatus = text(ad.review_status);
  const creativeType = text(creative?.type);
  return {
    source: "openai_ads",
    readOnly: true,
    ad: { id: adId, ...(name ? { name } : {}), ...(status ? { status } : {}), ...(reviewStatus ? { reviewStatus } : {}), ...(creativeType ? { creativeType } : {}) },
    adAccountId,
    ...(render ? { render } : {}),
    previews,
    count: previews.length,
    warnings,
    limitations: [
      "The preview frame is ChatGPT's own rendering of the ad and expires 24 hours after it is created; identical requests reuse the same snapshot.",
      "render holds the ad's own title, description, images, price and link, ready to draw where a host refuses the frame. Image links expire within hours.",
      "ChatGPT adds Learn more to single-image and multi-image ads; no API field controls it.",
      "A catalogue product ad is filled from the product feed when it serves: render then carries fromFeed and no product text or image, and only OpenAI's preview shows a real product.",
      "Creating a preview changes nothing on the ad. Delivery can still differ by conversation and device.",
    ],
  };
}
