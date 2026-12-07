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

export function registerPinterestAdPreviewTool(rawServer: McpServer, config: PinterestConfig): void {
  const server = withParsedInput(rawServer);
  const client = new PinterestClient(config);
  server.tool(
    "pinterest_get_ad_preview",
    "Render how an existing Pinterest ad looks, from the Pin it promotes. Changes nothing on the ad. Returns a preview page served by Pinterest, valid for 7 days, that can be shown in a frame. Collection ads are not supported by Pinterest. Use it to check ads created paused before activating them.",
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
        if (!warnings.length && pinId) {
          const body: Record<string, unknown> = { pin_id: pinId };
          if (creativeType && PREVIEW_CREATIVE_TYPES.has(creativeType)) body.creative_type = creativeType;
          url = pinterestPreviewUrl(await client.postReadQuery(`${base}/ad_previews`, body));
          if (!url) warnings.push({ area: "ad_preview", message: "Pinterest returned no preview for this ad." });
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
          previews,
          count: previews.length,
          warnings,
          limitations: [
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
