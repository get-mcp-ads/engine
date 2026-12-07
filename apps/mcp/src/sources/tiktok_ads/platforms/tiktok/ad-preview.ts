import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { formatMcpToolError } from "../../core/errors.js";
import { TikTokApiException, type TikTokClient } from "./client.js";
import { tiktokCreative, tiktokRender, type TikTokRender } from "./ad-render.js";

type ToolResult = { content: Array<{ type: "text"; text: string }> };

export const TIKTOK_PREVIEW_FRAME_HOSTS = ["https://ads.tiktok.com"];

const PREVIEW_DAYS = 30;

type Warning = { area: string; message: string; suggestion?: string };

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function tiktokPreviewUrl(response: unknown): string | null {
  const data = record(record(response)?.data);
  const candidates: unknown[] = [data?.preview_link];
  const frame = typeof data?.iframe === "string" ? data.iframe.match(/\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i) : null;
  if (frame) candidates.push(frame[1] ?? frame[2]);
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    try {
      const url = new URL(candidate.replace(/&amp;/g, "&"));
      if (url.protocol === "https:" && TIKTOK_PREVIEW_FRAME_HOSTS.includes(url.origin)) return url.toString();
    } catch {
      continue;
    }
  }
  return null;
}

function tips(response: unknown): string[] {
  const list = record(record(response)?.data)?.tips;
  if (!Array.isArray(list)) return [];
  return list.flatMap((tip) => {
    const messages = record(tip)?.messages;
    return Array.isArray(messages) ? messages.filter((m): m is string => typeof m === "string").slice(0, 5) : [];
  }).slice(0, 8);
}

function refusal(error: unknown): string {
  if (error instanceof TikTokApiException) return `${error.message}${error.code ? ` (code ${error.code})` : ""}`;
  return error instanceof Error ? error.message : String(error);
}

async function smartPlusParent(client: TikTokClient, advertiserId: string, adId: string): Promise<string | undefined> {
  try {
    const params = new URLSearchParams({
      advertiser_id: advertiserId,
      fields: JSON.stringify(["ad_id", "smart_plus_ad_id"]),
      filtering: JSON.stringify({ ad_ids: [adId], primary_status: "STATUS_ALL" }),
      page_size: "10",
    });
    const list = record(record(await client.fetchUrl(`/ad/get/?${params.toString()}`))?.data)?.list;
    const row = Array.isArray(list) ? list.map(record).find((r) => String(r?.ad_id ?? "") === adId) : undefined;
    const parent = row?.smart_plus_ad_id;
    return typeof parent === "string" && /^\d+$/.test(parent) ? parent : typeof parent === "number" ? String(parent) : undefined;
  } catch {
    return undefined;
  }
}

function query(path: string, params: Record<string, unknown>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, typeof v === "string" ? v : JSON.stringify(v));
  return `${path}?${q.toString()}`;
}

async function quietly(client: TikTokClient, path: string, params: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
  try {
    return record(record(await client.fetchUrl(query(path, params)))?.data);
  } catch {
    return undefined;
  }
}

const AD_RENDER_FIELDS = ["ad_id", "ad_name", "campaign_name", "operation_status", "smart_plus_ad_id", "ad_text", "ad_texts", "call_to_action", "video_id", "image_ids", "identity_id", "identity_type", "identity_authorized_bc_id", "display_name", "landing_page_url"];

type AdFacts = { name?: string; campaignName?: string; status?: string };

function label(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

async function drawableTikTokAd(client: TikTokClient, advertiserId: string, adId: string, smartPlusHint?: string): Promise<{ render: TikTokRender | null; facts: AdFacts }> {
  const adList = (await quietly(client, "/ad/get/", { advertiser_id: advertiserId, fields: AD_RENDER_FIELDS, filtering: { ad_ids: [adId], primary_status: "STATUS_ALL" }, page_size: 10 }))?.list;
  const ad = Array.isArray(adList) ? adList.map(record).find((r) => String(r?.ad_id ?? "") === adId) : undefined;
  const smartPlusId = typeof ad?.smart_plus_ad_id === "string" && /^\d+$/.test(ad.smart_plus_ad_id) ? ad.smart_plus_ad_id : smartPlusHint;
  let smartPlus: Record<string, unknown> | undefined;
  if (smartPlusId) {
    const list = (await quietly(client, "/smart_plus/ad/get/", { advertiser_id: advertiserId, filtering: { smart_plus_ad_ids: [smartPlusId] } }))?.list;
    smartPlus = Array.isArray(list) ? list.map(record).find((r) => String(r?.smart_plus_ad_id ?? "") === smartPlusId) : undefined;
  }
  const facts: AdFacts = { name: label(ad?.ad_name) ?? label(smartPlus?.ad_name), campaignName: label(ad?.campaign_name) ?? label(smartPlus?.campaign_name), status: label(ad?.operation_status) ?? label(smartPlus?.operation_status) };
  const creative = tiktokCreative(ad, smartPlus, adId);
  if (!creative) return { render: null, facts };
  const [videoInfo, imageInfo, identityInfo] = await Promise.all([
    creative.videoId ? quietly(client, "/file/video/ad/info/", { advertiser_id: advertiserId, video_ids: [creative.videoId] }) : Promise.resolve(undefined),
    !creative.videoId && creative.imageIds.length ? quietly(client, "/file/image/ad/info/", { advertiser_id: advertiserId, image_ids: creative.imageIds.slice(0, 10) }) : Promise.resolve(undefined),
    creative.identity ? quietly(client, "/identity/info/", { advertiser_id: advertiserId, identity_id: creative.identity.id, identity_type: creative.identity.type, identity_authorized_bc_id: creative.identity.bcId }) : Promise.resolve(undefined),
  ]);
  const video = Array.isArray(videoInfo?.list) ? record(videoInfo.list[0]) : undefined;
  const listed = (info: Record<string, unknown> | undefined) => Array.isArray(info?.list) ? info.list.map(record).filter((r): r is Record<string, unknown> => !!r) : [];
  let images = listed(imageInfo);
  if (!images.length && !creative.videoId && creative.imageIds.length > 1) {
    const one = await Promise.all(creative.imageIds.slice(0, 10).map((id) => quietly(client, "/file/image/ad/info/", { advertiser_id: advertiserId, image_ids: [id] })));
    images = one.flatMap(listed);
  }
  return { render: tiktokRender(creative, { video, images, identity: record(identityInfo?.identity_info) }), facts };
}

export function registerTikTokAdPreviewTool(server: McpServer, client: TikTokClient, ok: (data: unknown) => ToolResult): void {
  server.tool(
    "tiktok_get_ad_preview",
    "Render how an existing TikTok ad looks in the TikTok feed, for a regular ad or an upgraded Smart+ ad. Changes nothing on the ad. Returns the ad's own video, cover, text and account ready to draw, plus a shareable preview link served by TikTok, valid for 30 days. Use it to check ads created paused before activating them.",
    {
      advertiserId: z.string().trim().regex(/^\d+$/).describe("Advertiser that owns the ad"),
      adId: z.string().trim().regex(/^\d+$/).describe("Ad ID, or upgraded Smart+ ad ID, to preview"),
      kind: z.enum(["auto", "regular", "smart_plus"]).optional().describe("auto (default) tries a regular ad, then an upgraded Smart+ ad"),
    },
    async ({ advertiserId, adId, kind }) => {
      try {
        const warnings: Warning[] = [];
        const order: Array<"regular" | "smart_plus"> = kind === "regular" ? ["regular"] : kind === "smart_plus" ? ["smart_plus"] : ["regular", "smart_plus"];
        let response: unknown;
        let used: "regular" | "smart_plus" | undefined;
        let smartPlusId = adId;
        for (const attempt of order) {
          if (attempt === "smart_plus" && kind !== "smart_plus") smartPlusId = await smartPlusParent(client, advertiserId, adId) ?? adId;
          try {
            response = await client.previewExistingAd(advertiserId, attempt === "smart_plus" ? smartPlusId : adId, attempt);
            used = attempt;
            break;
          } catch (error) {
            if (!(error instanceof TikTokApiException)) throw error;
            warnings.push({ area: `ad_preview_${attempt}`, message: `TikTok refused the ${attempt === "smart_plus" ? "Smart+" : "regular"} preview: ${refusal(error)}` });
          }
        }
        const url = used ? tiktokPreviewUrl(response) : null;
        const { render, facts } = await drawableTikTokAd(client, advertiserId, adId, used === "smart_plus" ? smartPlusId : undefined);
        if (used && !url) warnings.push({ area: "ad_preview", message: "TikTok returned no preview link for this ad." });
        const advice = tips(response);
        const previews = url ? [{
          format: "TIKTOK_FEED",
          label: "TikTok feed",
          url,
          frameable: true,
          expiresAt: new Date(Date.now() + PREVIEW_DAYS * 86_400_000).toISOString(),
        }] : [];
        if (!previews.length && !render && !warnings.some((w) => w.area === "ad_preview")) {
          warnings.push({ area: "ad_preview", message: "TikTok could not render a preview for this ad.", suggestion: "Check that the ad exists in this advertiser and that the connection has Operator or Admin access to it." });
        }
        return ok({
          ad: { id: adId, kind: used === "smart_plus" ? "smart_plus" : used === "regular" ? "regular" : undefined, smartPlusAdId: used === "smart_plus" ? smartPlusId : undefined, ...facts },
          adAccountId: advertiserId,
          ...(render ? { render } : {}),
          previews,
          count: previews.length,
          tips: advice,
          warnings: previews.length || render ? [] : warnings,
          limitations: [
            "render holds the ad's own video, cover, text, link and TikTok account, ready to draw where TikTok's page cannot be framed; media links are signed and expire.",
            "The link is valid for 30 days and opens without a login for anyone who has it: share it only with intended reviewers.",
            "TikTok renders the ad in its feed; delivery can still differ with Smart+ creative automation.",
          ],
        });
      } catch (e) {
        return formatMcpToolError(e);
      }
    },
  );
}
