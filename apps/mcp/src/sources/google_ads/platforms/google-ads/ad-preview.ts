import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { accountIsSelected } from "../../../../account-scope";
import { formatMcpToolError } from "../../core/errors.js";
import type { GoogleAdsClient } from "./client.js";

type ToolResult = { content: Array<{ type: "text"; text: string }> };

export const GOOGLE_PREVIEW_HOSTS = ["https://ads.google.com"];

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function googlePreviewResult(response: unknown): { url: string; expiresAt?: string } | null {
  const previews = record(record(response)?.result)?.previews;
  const first = Array.isArray(previews) ? record(previews[0]) : undefined;
  const raw = record(first?.uiPreviewResult)?.shareablePreviewUrl;
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !GOOGLE_PREVIEW_HOSTS.includes(url.origin)) return null;
    const expiry = typeof first?.expirationDateTime === "string" ? first.expirationDateTime : undefined;
    const iso = expiry ? new Date(expiry.replace(" ", "T") + "Z") : undefined;
    return { url: url.toString(), expiresAt: iso && !Number.isNaN(iso.getTime()) ? iso.toISOString() : undefined };
  } catch {
    return null;
  }
}

export function registerGoogleAdsAdPreviewTool(server: McpServer, client: GoogleAdsClient, allowedAccountIds: string[] | undefined, ok: (data: unknown) => ToolResult): void {
  server.tool(
    "google_ads_get_ad_preview",
    "Render how an existing Performance Max asset group looks across Google surfaces. Changes nothing. Returns a shareable preview page served by Google, valid about 14 days, that opens in a browser (Google forbids showing it inside a frame). Responsive Search, Display and Demand Gen ads have no preview through the API.",
    {
      customerId: z.string().trim().regex(/^\d[\d-]*\d$/).describe("Google Ads customer that owns the asset group"),
      assetGroupId: z.string().trim().regex(/^\d+$/).describe("Performance Max asset group ID to preview"),
    },
    async ({ customerId, assetGroupId }) => {
      try {
        const customer = customerId.replace(/-/g, "");
        if (!accountIsSelected("google_ads", allowedAccountIds, customer)) {
          return ok({ previews: [], count: 0, warnings: [{ area: "ad_preview", message: "This Google Ads account is not selected for this connection.", suggestion: "Choose an account returned by google_ads_list_accounts." }] });
        }
        const response = await client.runReadOnlyService(`customers/${customer}:generateShareablePreviews`, "POST", {
          operation: { shareablePreviews: [{ assetGroup: `customers/${customer}/assetGroups/${assetGroupId}`, previewType: "UI_PREVIEW" }] },
        });
        const preview = googlePreviewResult(response);
        const previews = preview ? [{ format: "GOOGLE_PMAX", label: "Google surfaces", url: preview.url, frameable: false, expiresAt: preview.expiresAt }] : [];
        return ok({
          assetGroup: { id: assetGroupId },
          adAccountId: customer,
          previews,
          count: previews.length,
          warnings: previews.length ? [] : [{ area: "ad_preview", message: "Google returned no preview for this asset group.", suggestion: "Check that the asset group belongs to a Performance Max campaign of this account." }],
          limitations: [
            "The page opens in a browser only: Google refuses to show it inside a frame.",
            "The link opens without a login for anyone who has it until it expires: share it only with intended reviewers.",
            "Only Performance Max asset groups have an API preview; Demand Gen, Search and Display ads do not.",
          ],
        });
      } catch (e) {
        return formatMcpToolError(e);
      }
    },
  );
}
