import { z } from "zod";
import { builtOnce, zodToJsonSchema } from "../json-schema";
import { refuse } from "../errors";

export const OPEN_AD_PREVIEW_TOOL = "open_ad_preview";
export const AD_PREVIEW_PLATFORMS = ["meta_ads", "tiktok_ads", "google_ads", "pinterest_ads", "openai_ads"] as const;
export type AdPreviewPlatform = typeof AD_PREVIEW_PLATFORMS[number];

export const AD_PREVIEW_TOOLS: Record<AdPreviewPlatform, string> = {
  meta_ads: "meta_get_ad_preview",
  tiktok_ads: "tiktok_get_ad_preview",
  google_ads: "google_ads_get_ad_preview",
  pinterest_ads: "pinterest_get_ad_preview",
  openai_ads: "openai_ads_get_ad_preview",
};

const LABELS: Record<AdPreviewPlatform, string> = { meta_ads: "Meta", tiktok_ads: "TikTok", google_ads: "Google Ads", pinterest_ads: "Pinterest", openai_ads: "ChatGPT Ads" };

const nativeId = z.string().trim().regex(/^\d{1,30}$/);
const openaiAdId = /^ad_[A-Za-z0-9_-]{1,128}$/;

export const openAdPreviewSchema = z.object({
  platform: z.enum(AD_PREVIEW_PLATFORMS).describe("Platform of the ad."),
  accountId: z.string().trim().min(1).max(128).describe("Selected ad account that owns the ad, as listed for the workspace."),
  adId: z.string().trim().regex(/^(\d{1,30}|ad_[A-Za-z0-9_-]{1,128})$/).optional().describe("Native ID of the ad (ChatGPT Ads: ad_...). Required on Meta, TikTok, Pinterest and ChatGPT Ads. On Google Ads, give this or assetGroupId."),
  assetGroupId: nativeId.optional().describe("Google Ads Performance Max only: the asset group to preview, instead of adId."),
}).strict().superRefine((args, ctx) => {
  if (args.platform === "google_ads") {
    if (Boolean(args.adId) === Boolean(args.assetGroupId)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Google Ads needs exactly one of adId or assetGroupId (Performance Max asset group)." });
    else if (args.adId && openaiAdId.test(args.adId)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["adId"], message: "Google Ads needs a numeric adId." });
    return;
  }
  if (!args.adId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["adId"], message: `${LABELS[args.platform]} needs adId.` });
  else if ((args.platform === "openai_ads") !== openaiAdId.test(args.adId)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["adId"], message: args.platform === "openai_ads" ? "ChatGPT Ads needs an ad_ ID." : `${LABELS[args.platform]} needs a numeric adId.` });
  if (args.assetGroupId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["assetGroupId"], message: "assetGroupId is for Google Ads Performance Max only." });
});
export type OpenAdPreviewArgs = z.infer<typeof openAdPreviewSchema>;

export const OPEN_AD_PREVIEW_DEFINITION = {
  name: OPEN_AD_PREVIEW_TOOL,
  description: "Show how an existing ad looks in its placements, drawn in the Launcher card with the platform's own preview where it has one. Works for any ad of a selected ad account, including ads not created with the Launcher. Changes nothing. Meta, TikTok, Pinterest and ChatGPT Ads take adId; Google Ads takes adId, or assetGroupId for a Performance Max asset group.",
  get inputSchema() { return builtOnce(this, () => zodToJsonSchema(openAdPreviewSchema, { $refStrategy: "none" }) as Record<string, unknown>); },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
};

type Block = { type: string; text?: string; [key: string]: unknown };
export type PreviewResult = { content: Block[]; isError?: boolean; structuredContent?: Record<string, unknown>; _meta?: Record<string, unknown> };

export function previewCall(args: OpenAdPreviewArgs): { name: string; arguments: Record<string, string> } {
  const name = AD_PREVIEW_TOOLS[args.platform];
  if (args.platform === "meta_ads") return { name, arguments: { adAccountId: args.accountId, adId: args.adId! } };
  if (args.platform === "tiktok_ads") return { name, arguments: { advertiserId: args.accountId, adId: args.adId! } };
  if (args.platform === "pinterest_ads" || args.platform === "openai_ads") return { name, arguments: { adAccountId: args.accountId, adId: args.adId! } };
  return { name, arguments: args.assetGroupId ? { customerId: args.accountId, assetGroupId: args.assetGroupId } : { customerId: args.accountId, adId: args.adId! } };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function label(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function parsed(result: PreviewResult): Record<string, unknown> | undefined {
  const inline = record(result.structuredContent?.result);
  if (inline) return inline;
  const first = result.content.find((block) => block.type === "text" && typeof block.text === "string");
  try { return record(JSON.parse(String(first?.text))); } catch { return undefined; }
}

function summary(args: OpenAdPreviewArgs, preview: Record<string, unknown>, name: string | undefined): string {
  const what = args.assetGroupId ? `asset group ${name ?? args.assetGroupId}` : `ad ${name ?? args.adId}`;
  const previews = Array.isArray(preview.previews) ? preview.previews.length : 0;
  const drawn = record(preview.render) ? " and a drawing from its own media" : "";
  const head = `${LABELS[args.platform]} ${what} (account ${args.accountId}): ${previews} placement preview${previews === 1 ? "" : "s"}${drawn}. Shown in the card.`;
  if (previews || drawn) return head;
  const reasons = (Array.isArray(preview.warnings) ? preview.warnings : []).map((w) => label(record(w)?.message)).filter(Boolean).slice(0, 3);
  return reasons.length ? `${head} Nothing to show: ${reasons.join(" ")}` : head;
}

export async function openAdPreview(raw: Record<string, unknown>, deps: {
  workspaceId: string;
  admit: (platform: AdPreviewPlatform, accountId: string) => Promise<PreviewResult | null>;
  call: (tool: string, args: Record<string, unknown>) => Promise<PreviewResult>;
}): Promise<PreviewResult> {
  const input = openAdPreviewSchema.safeParse(raw);
  if (!input.success) {
    const message = input.error.issues.map((issue) => issue.message).join(" ");
    return refuse(`Invalid ad preview request: ${message} Nothing was read.`, {
      code: "BAD_ARGUMENTS", recoverable: false, human_action_required: false,
      next_action: "Retry with platform, the selected accountId and adId (Google Ads Performance Max: assetGroupId instead).",
    });
  }
  const args = input.data;
  const refused = await deps.admit(args.platform, args.accountId);
  if (refused) return refused;
  const call = previewCall(args);
  const result = await deps.call(call.name, call.arguments);
  if (result.isError) return result;
  const preview = parsed(result);
  if (!preview) {
    return refuse(`${LABELS[args.platform]} returned no readable preview for this ad.`, {
      code: "PLATFORM_ERROR", recoverable: true, human_action_required: false,
      next_action: "Retry the same call once; if it fails again, check the ad in the platform's own ads manager.",
    });
  }
  const facts = record(preview.ad) ?? record(preview.assetGroup) ?? {};
  const name = label(facts.name);
  const campaignName = label(facts.campaignName);
  const status = label(facts.status) ?? label(facts.effectiveStatus);
  const adPreview = {
    platform: args.platform,
    accountId: args.accountId,
    workspaceId: deps.workspaceId,
    ad: {
      id: (args.assetGroupId ?? args.adId)!,
      kind: args.assetGroupId ? "assetGroup" as const : "ad" as const,
      ...(name ? { name } : {}),
      ...(campaignName ? { campaignName } : {}),
      ...(status ? { status } : {}),
    },
    previewTool: call,
    preview,
  };
  return {
    content: [
      { type: "text", text: summary(args, preview, name) },
      { type: "text", text: JSON.stringify({ adPreview }) },
    ],
    structuredContent: { adPreview },
  };
}
