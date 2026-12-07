import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PinterestConfig } from "../../config.js";
import { formatMcpToolError } from "../../core/errors.js";
import { accountIsSelected } from "../../../../account-scope";
import { PinterestClient } from "./client.js";
import { redactPinterestSecrets } from "./privacy.js";
import { withParsedInput } from "./surface-tools.js";

export const PINTEREST_PREVIEW_FRAME_HOSTS = ["https://ads.pinterest.com"];

const PREVIEW_DAYS = 7;

const PREVIEW_CREATIVE_TYPES = new Set(["SHOPPING", "MAX_VIDEO", "CTV_VIDEO"]);

type Warning = { area: string; message: string; suggestion?: string };

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function pinterestPreviewUrl(response: unknown): string | null {
  const raw = record(response)?.url;
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && PINTEREST_PREVIEW_FRAME_HOSTS.includes(url.origin) ? url.toString() : null;
  } catch {
    return null;
  }
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : typeof value === "number" ? String(value) : undefined;
}

function reply(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify({ source: "pinterest_ads", apiVersion: "v5", readOnly: true, ...record(redactPinterestSecrets(data)) }, null, 2) }] };
}


const PIN_IMAGE_HOST = "i.pinimg.com";

type PinImage = { url: string; width?: number; height?: number };
export type PinRender = {
  kind: "pin";
  mediaType: "image" | "video" | "carousel";
  title?: string;
  description?: string;
  link?: string;
  domain?: string;
  owner?: string;
  dominantColor?: string;
  callToAction?: string;
  image?: PinImage;
  images: PinImage[];
  video?: { cover: PinImage; durationMs?: number };
};

function size(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function pinImage(url: unknown, width?: unknown, height?: unknown): PinImage | undefined {
  if (typeof url !== "string") return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname !== PIN_IMAGE_HOST || /\/originals\//.test(parsed.pathname)) return undefined;
    return { url: parsed.toString(), width: size(width), height: size(height) };
  } catch {
    return undefined;
  }
}

function bestImage(images: unknown): PinImage | undefined {
  const sizes = record(images);
  if (!sizes) return undefined;
  for (const key of ["1200x", "600x", "736x", "564x", "400x300", "150x150"]) {
    const entry = record(sizes[key]);
    const found = entry && pinImage(entry.url, entry.width, entry.height);
    if (found) return found;
  }
  return undefined;
}

function ctaText(value: unknown): string | undefined {
  const raw = text(value);
  if (!raw || /^(UNSPECIFIED|NONE|UNKNOWN)$/.test(raw)) return undefined;
  return raw.toLowerCase().split("_").join(" ").replace(/^./, (c) => c.toUpperCase());
}

export function pinRender(pin: Record<string, unknown> | undefined, ad: Record<string, unknown>): PinRender | null {
  if (!pin) return null;
  const media = record(pin.media);
  const type = text(media?.media_type) ?? "image";
  const render: PinRender = { kind: "pin", mediaType: "image", images: [] };
  if (/multiple|carousel/i.test(type) || Array.isArray(media?.items)) {
    render.mediaType = "carousel";
    for (const item of Array.isArray(media?.items) ? media!.items as unknown[] : []) {
      const img = bestImage(record(item)?.images);
      if (img) render.images.push(img);
    }
    render.images = render.images.slice(0, 5);
    render.image = render.images[0];
  } else if (/video/i.test(type)) {
    render.mediaType = "video";
    const cover = pinImage(media?.cover_image_url, media?.width, media?.height) ?? bestImage(media?.images);
    if (cover) render.video = { cover, durationMs: size(media?.duration) };
    render.image = cover;
  } else {
    render.image = bestImage(media?.images);
  }
  if (!render.image) return null;
  render.title = text(pin.title);
  render.description = text(pin.description);
  render.link = text(ad.destination_url) ?? text(pin.link);
  try { render.domain = render.link ? new URL(render.link).hostname.replace(/^www\./, "") : undefined; } catch { render.domain = undefined; }
  render.owner = text(record(pin.board_owner)?.username);
  render.dominantColor = typeof pin.dominant_color === "string" && /^#[0-9a-f]{6}$/i.test(pin.dominant_color) ? pin.dominant_color : undefined;
  render.callToAction = ctaText(ad.customizable_cta_type);
  return render;
}

export function registerPinterestAdPreviewTool(rawServer: McpServer, config: PinterestConfig): void {
  const server = withParsedInput(rawServer);
  const client = new PinterestClient(config);
  server.tool(
    "pinterest_get_ad_preview",
    "Show how an existing Pinterest ad looks, from the Pin it promotes. Changes nothing on the ad. Returns the Pin's own image, title, description, link and owner ready to draw, plus Pinterest's preview page (valid for 7 days). Collection ads are not supported by Pinterest. Use it to check ads created paused before activating them.",
    {
      adAccountId: z.string().trim().regex(/^\d+$/).describe("Ad account that owns the ad"),
      adId: z.string().trim().regex(/^\d+$/).describe("Pinterest ad ID to preview"),
    },
    async ({ adAccountId, adId }) => {
      try {
        if (!accountIsSelected("pinterest_ads", config.allowedAccountIds, adAccountId)) {
          return reply({ previews: [], count: 0, warnings: [{ area: "ad_preview", message: "This ad account is not selected for this connection.", suggestion: "Choose an ad account returned by pinterest_list_ad_accounts." }] });
        }
        const base = `/ad_accounts/${encodeURIComponent(adAccountId)}`;
        const ad = record(await client.getResource(`${base}/ads/${encodeURIComponent(adId)}`));
        const pinId = text(ad?.pin_id);
        const creativeType = text(ad?.creative_type);
        const name = text(ad?.name);
        const warnings: Warning[] = [];
        if (!ad || text(ad.ad_account_id) && text(ad.ad_account_id) !== adAccountId) {
          return reply({ previews: [], count: 0, warnings: [{ area: "ad_preview", message: `This ad does not belong to ${adAccountId}.`, suggestion: "Pass the ad account that owns it." }] });
        }
        if (creativeType && /COLLECTION/.test(creativeType)) {
          warnings.push({ area: "ad_preview", message: "Pinterest does not preview collection ads.", suggestion: "Check this ad in Pinterest Ads Manager." });
        } else if (!pinId) {
          warnings.push({ area: "ad_preview", message: "This ad has no Pin to preview." });
        } else if (ad.is_pin_deleted === true) {
          warnings.push({ area: "ad_preview", message: "The Pin this ad promotes was deleted, so Pinterest cannot preview it." });
        }
        let url: string | null = null;
        let render: PinRender | null = null;
        if (!warnings.length && pinId) {
          const body: Record<string, unknown> = { pin_id: pinId };
          if (creativeType && PREVIEW_CREATIVE_TYPES.has(creativeType)) body.creative_type = creativeType;
          const [page, pin] = await Promise.all([
            client.postReadQuery(`${base}/ad_previews`, body).then(pinterestPreviewUrl, (error: unknown) => {
              warnings.push({ area: "ad_preview_page", message: `Pinterest did not return its preview page: ${error instanceof Error ? error.message : String(error)}` });
              return null;
            }),
            client.getResource(`/pins/${encodeURIComponent(pinId)}`, { ad_account_id: adAccountId }).then(record, (error: unknown) => {
              warnings.push({ area: "ad_preview_pin", message: `Pinterest did not return the Pin: ${error instanceof Error ? error.message : String(error)}` });
              return undefined;
            }),
          ]);
          url = page;
          render = pinRender(pin, ad);
          if (!url && !render) warnings.push({ area: "ad_preview", message: "Pinterest returned no preview for this ad." });
        }
        const previews = url ? [{
          format: "PINTEREST_FEED",
          label: "Pinterest feed",
          url,
          frameable: true,
          expiresAt: new Date(Date.now() + PREVIEW_DAYS * 86_400_000).toISOString(),
        }] : [];
        return reply({
          ad: { id: adId, name, pinId, creativeType, status: text(ad.status) },
          adAccountId,
          ...(render ? { render } : {}),
          previews,
          count: previews.length,
          warnings,
          limitations: [
            "render holds the Pin's own image, title, description and link, ready to draw; Pinterest's preview page can lack the image or the advertiser name for some Pins.",
            "The preview page is valid for 7 days and opens without a login for anyone who has the link: share it only with intended reviewers.",
            "Pinterest renders the Pin as an ad; delivery can still differ by surface and device.",
          ],
        });
      } catch (error) {
        return formatMcpToolError(error);
      }
    }
  );
}
