import { z } from "zod";
import { builtOnce, zodToJsonSchema } from "../json-schema";

export const platforms = ["meta_ads", "tiktok_ads", "google_ads", "pinterest_ads", "snapchat_ads", "linkedin_ads", "reddit_ads", "bing_ads", "amazon_ads", "apple_ads", "x_ads", "rtb_house", "openai_ads"] as const;
export const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/);
export const nativeMediaSchema = z.object({
  platform: z.enum(["meta_ads", "tiktok_ads", "google_ads", "snapchat_ads"]),
  accountId: z.string().trim().min(1).max(128),
  kind: z.enum(["image", "video"]),
  id: z.string().min(1).max(200).describe("Exact account-owned image hash, TikTok/Snapchat media ID or Google asset ID from list_launcher_account_media. Never a URL."),
}).strict();
const json = z.record(z.string(), z.unknown());
export const ATTACHMENT_HELP = "For a file attached in the conversation, call prepare_launcher_upload with its name, type and exact size in bytes and give the person the upload link, or import it from a Google Drive, SharePoint, OneDrive or Dropbox link with import_launcher_media_from_link.";
export const assetSchema = z.object({
  id: key,
  name: z.string().trim().min(1).max(200),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "video/quicktime", "audio/mpeg"]),
  mediaId: z.string().guid().optional().describe("Ready immutable media ID returned by import_launcher_media/get_launcher_media_import. Preferred for Drive, SharePoint, Dropbox, big files."),
  native: nativeMediaSchema.optional().describe("Reuse an existing medium only in its verified advertising account. Counts as one selected file, with zero incoming bytes. Bind with {$asset: assetId, field: 'nativeId'}; cross-platform reuse requires the original."),
  bytesBase64: z.string().min(4).max(22_369_624).optional(),
  url: z.string().url().startsWith("https://").max(4000).optional(),
  fileId: z.string().min(1).max(300).optional().describe("ChatGPT attachment file_id from the top-level files input. The server imports its download_url; never transcribe file bytes."),
  reuse: z.literal(true).optional().describe("On revise only, reuse this asset ID's saved immutable bytes without sending them again. Keep its MIME type unchanged."),
}).strict().refine(a => [a.bytesBase64, a.url, a.fileId, a.reuse, a.mediaId, a.native].filter(Boolean).length === 1, `Supply exactly one of bytesBase64, url, fileId, mediaId, native, or reuse for each asset. ${ATTACHMENT_HELP}`);
export const stepSchema = z.object({
  id: key,
  label: z.string().trim().min(1).max(200),
  tool: z.string().min(1).max(100),
  phase: z.enum(["build", "activate", "check"]).default("build"),
  arguments: json.describe('Native tool arguments without account/confirm. A scalar ID may be {"$ref":"earlier_step#/result/id","sample":"1"}: an absolute JSON pointer into the whole saved tool result of that earlier step, wrapper included (not relative to result), of the same type as sample; resultExample in get_launcher_options(platform, toolName) shows the recorded result of each tool. Frozen media may be {"$asset":"hero","field":"bytesBase64"} or field "url" for native URL imports. Never reference status, budget, account or targeting.'),
  ready: z.object({ path: z.string().startsWith("/"), equals: z.union([z.string(), z.number(), z.boolean()]) }).strict().optional().describe("For a read-only media processing check: JSON pointer and required value. The pointer reads the check tool's own result and the value is compared strictly; resultExample gives each check's condition. An unready result waits for a later continuation; it never triggers another upload."),
}).strict();
export const targetSchema = z.object({
  id: key,
  platform: z.enum(platforms),
  accountId: z.string().trim().min(1).max(128),
  currency: z.string().regex(/^[A-Z]{3}$/),
  formats: z.array(z.enum(["image", "video", "carousel", "story", "flexible", "collection", "existing_post", "text", "responsive", "app_store", "product_feed"])).min(1).max(10),
  destination: z.enum(["web", "app", "web_and_app"]).optional().describe("Meta: web_and_app counts website and app conversions; ad sets, creatives (applink_treatment) and ads (trackingSpecs) are completed from the target ad set's own ads, else Meta defaults. Omit to keep steps as written"),
  steps: z.array(stepSchema).min(1).max(1200),
}).strict();
export const planSchema = z.object({
  title: z.string().trim().min(1).max(200),
  brief: z.string().trim().min(1).max(8000),
  intent: z.enum(["create", "edit", "pause", "activate"]).default("create"),
  activate: z.boolean().default(false).describe("False by default. True only when the user explicitly requests activation. Creation keeps delivery paused; an explicitly approved Pinterest Performance+ group may be ACTIVE only under a verified PAUSED campaign. Activation steps run after every target has finished building and cannot share a proposal with that exception."),
  assets: z.array(assetSchema).max(200).default([]),
  creativeGroups: z.array(z.object({
    id: key, label: z.string().trim().min(1).max(200),
    format: z.enum(["image","video","carousel","story","collection"]),
    media: z.array(z.object({assetId:key,role:z.enum(["variant","card","cover"]),placement:z.string().max(100).optional().describe('Exact native association, e.g. instagram.story through Meta asset customization rules, or PLACEMENT_TIKTOK through this ad’s group. Unverifiable mappings are refused.'),ratio:z.string().regex(/^\d+(?:\.\d+)?[:/]\d+(?:\.\d+)?$/).max(20).optional().describe('Requested width:height ratio, e.g. 1:1 or 9:16. Verified against source bytes or account-owned native dimensions; never inferred from the filename.')}).strict()).min(1).max(200),
    uses: z.array(z.object({targetId:key,stepId:key,path:z.string().startsWith('/').max(1000).optional().describe('Native arguments JSON pointer isolating this creative/ad within a batch, especially Google operations. Omit for a single creative step.')}).strict()).min(1).max(200),
  }).strict()).max(200).optional().describe("Logical creative groups for visual review. Variants are one creative, carousel media order is authoritative, collection media is its cover. Uses point to native ad/creative steps; the server verifies media references. Update native arguments and groups together when revising."),
  provenance: z.record(z.string(), z.object({source:z.enum(["user","client_settings","provider","proposal"]),reference:z.string().max(300).optional()}).strict()).optional().describe("Origins of significant native fields, keyed by target/step/JSON pointer. Proposed copy or inferred values must be identified as proposals."),
  requirements: z.object({
    dailyBudget: z.object({currency:z.string().regex(/^[A-Z]{3}$/),maximum:z.number().finite().positive()}).strict().optional(),
    fields: z.array(z.object({targetId:key,stepId:key,path:z.string().startsWith('/').max(1000),value:z.union([z.string().max(8000),z.number().finite(),z.boolean(),z.array(z.union([z.string().max(1000),z.number().finite()])).max(200)]),reason:z.string().min(1).max(500)}).strict()).max(1000).default([]),
  }).strict().optional().describe("Explicit user constraints, checked against native arguments before approval and execution. dailyBudget caps the sum of proposed daily allocations in one currency (a daily budget is not a platform-guaranteed daily spend ceiling). fields bind exact requested names, countries/languages, dates, UTM, placements, card URLs or other values to native JSON pointers. Missing/mismatched values block creation. Include every explicit constraint from the brief; do not infer constraints from client defaults."),
  targets: z.array(targetSchema).min(1).max(12),
}).strict();
export type LaunchPlan = Omit<z.infer<typeof planSchema>, "assets"> & { assets: Asset[] };
export type Target = LaunchPlan["targets"][number];
export type Step = Target["steps"][number];
export type Asset = z.infer<typeof assetSchema> & { frozen?: {sha256: string; byteLength: number; expiresAt: string; dimensions?: {width:number;height:number}}; nativeVerified?: { width?: number; height?: number; signature?: string } };
export type StepState = { status: "pending" | "running" | "succeeded" | "waiting" | "blocked" | "unknown"; result?: unknown; error?: string; startedAt?: string; settledAt?: string; retryableMedia?: boolean; retryAt?: string; indexPendingSince?: string; uploadLookupSince?: string; attempt?: string; recovery?: { attempt: string; validatedAt: string; rejection: unknown; awaitingContinuation?: boolean }; superseded?: { status: string; attempt?: string; error?: string; result?: unknown; revision: number } };
export type Launch = { id: string; revision: number; hash: string; requestId: string; plan: LaunchPlan; approvedAt: string | null; cancelledAt?: string | null; createdAt: string; updatedAt?: string; steps: Record<string, StepState> };
export const stepKey = (target: Pick<Target, "id">, step: Pick<Step, "id">) => `${target.id}/${step.id}`;
export const launchStatuses = ["draft", "running", "in_progress", "needs_attention", "created_paused", "completed", "activation_submitted", "cancelled"] as const;
export type LaunchStatus = typeof launchStatuses[number];

const identity = { id: z.string().guid().describe("Saved proposal ID returned by the Launcher.") };
const reviewed = { ...identity, revision: z.number().int().positive().describe("Exact displayed proposal revision."), approvalHash: z.string().regex(/^[a-f0-9]{64}$/).describe("Exact approvalHash returned for the displayed proposal; changes invalidate it.") };
const requestId = z.string().guid().describe("Stable UUID for this logical draft creation. Reuse it on retries to avoid duplicate proposals.");
const plan = planSchema.describe("Complete proposed native campaign graph, supplied media and optional activation steps. Derived from the user's brief; every advertising parameter is included in the approval hash.");
export const attachmentSchema = z.object({
  download_url: z.string().url().startsWith("https://").max(4000),
  file_id: z.string().min(1).max(300),
  mime_type: z.string().max(100).optional(),
  file_name: z.string().max(300).optional(),
}).strict();
const files = z.array(attachmentSchema).max(30).optional().describe("Files supplied by the ChatGPT host. Match each asset.fileId to its file_id. Other MCP hosts may supply asset.url or bytesBase64 directly.");
export const launcherFileMeta = (name: string) => ["prepare_campaign_launch", "revise_campaign_launch"].includes(name) ? { "openai/fileParams": ["files"] } : {};
const nativeCopyId = (prefix: "cmpn" | "adgrp" | "ad") => new RegExp(`^(?:[A-Za-z0-9]{1,40}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|${prefix}_[A-Za-z0-9_-]{1,128})$`);
export const launcherSchemas = {
  get_launcher_options: z.object({ platform: z.enum(platforms).optional(), toolName: z.string().min(1).max(100).optional().describe("Exact listed tool; requires platform.") }).strict(),
  prepare_campaign_launch: z.object({ requestId, plan, files, media_plan: z.object({ choice: z.literal("off_plan"), plan_id: z.string().guid() }).strict().optional().describe("Only after PLAN_CHOICE_REQUIRED, when the person chose to create outside the media plan covering this account.") }).strict(),
  open_campaign_launch: z.object(identity).strict(),
  revise_campaign_launch: z.object({ ...reviewed, plan, files }).strict(),
  set_campaign_launch_destination: z.object({ ...reviewed, targetId: key.describe("Meta target ID in this proposal."), destination: z.enum(["web", "web_and_app"]).describe("Explicit choice: website only, or website and app (cross-channel conversions, app links and app tracking).") }).strict(),
  set_campaign_launch_activation: z.object({ ...reviewed, activate: z.boolean().describe("Explicit user choice to activate after all paused creations succeed; false keeps everything paused.") }).strict(),
  duplicate_campaign_launch: z.object({ ...identity, requestId, title: z.string().trim().min(1).max(200) }).strict(),
  prepare_campaign_duplicate: z.object({
    requestId,
    platform: z.enum(["meta_ads", "tiktok_ads", "google_ads", "snapchat_ads", "x_ads", "pinterest_ads", "openai_ads", "bing_ads", "reddit_ads"]).describe("Platform of the live objects to copy."),
    accountId: z.string().trim().min(1).max(128).describe("Selected ad account that owns them, as listed by list_accounts. The copies are created in the same account."),
    level: z.enum(["campaign", "adset", "ad"]).default("campaign").describe("What to copy: campaign (default) copies a campaign with its ad sets and ads into a new campaign; adset copies ad sets, with their ads, into a campaign; ad copies ads into an ad set."),
    campaignId: z.string().trim().regex(nativeCopyId("cmpn")).describe("Native ID of the source campaign (Snapchat: its UUID): the campaign to copy, or the campaign holding the ad sets or ads to copy."),
    name: z.string().trim().min(1).max(400).optional().describe("Campaign level: exact name of the new campaign (required). Ad set and ad levels: new name of the one copied ad set or ad; omit to keep the source names. Ad sets and ads copied with a campaign keep their names."),
    adSetIds: z.array(z.string().regex(nativeCopyId("adgrp"))).min(1).max(200).optional().describe("Ad sets (TikTok, Google, Microsoft, Pinterest, Reddit and ChatGPT Ads: ad groups; Performance Max: asset groups; Snapchat: ad squads; X: line items) of campaignId. Campaign level: copy only these (omit for all). Ad set level: the ad sets to copy (required). Ad level: the one ad set holding the ads to copy (required)."),
    adIds: z.array(z.string().regex(nativeCopyId("ad"))).min(1).max(200).optional().describe("Ad level: the ads of that ad set to copy (required)."),
    intoCampaignId: z.string().trim().regex(nativeCopyId("cmpn")).optional().describe("Ad set level: campaign of the same account that receives the copies. Omit to copy into campaignId."),
    intoAdSetId: z.string().trim().regex(nativeCopyId("adgrp")).optional().describe("Ad level: ad set of the same account that receives the copies. Omit to copy into the source ad set."),
    includeAds: z.boolean().default(true).describe("Campaign and ad set levels: false copies without their ads."),
  }).strict(),
  prepare_study_ads: z.object({
    requestId,
    accountId: z.string().trim().regex(/^(act_)?\d{1,30}$/).describe("Selected Meta ad account of the study, as listed by list_accounts."),
    studyId: z.string().trim().regex(/^\d{1,30}$/).describe("Meta study (A/B test or Lift study) in progress, from meta_get_ad_studies."),
    adIds: z.array(z.string().regex(/^\d{1,30}$/)).min(1).max(50).describe("Live ads of this account to add to every ad set of the study's cells: typically the new ads made once in one cell."),
    cellIds: z.array(z.string().regex(/^\d{1,30}$/)).min(1).max(150).optional().describe("Only these cells of the study. Omit for every cell."),
    skipSourceAdSet: z.boolean().default(true).describe("Leave out the ad set an ad already sits in (default)."),
  }).strict(),
  publish_campaign_launch: z.object({ ...reviewed, confirm: z.literal(true).describe("True only after the user approves this exact displayed proposal."), confirmAdCount: z.number().int().positive().optional().describe("Over 500 ads only: the exact usage.ads the person confirmed.") }).strict(),
  continue_campaign_launch: z.object(reviewed).strict(),
  reconcile_campaign_launch_step: z.object({...reviewed,targetId:key.describe('Target ID in the exact reviewed launch.'),stepId:key.describe('Unknown step whose acknowledged creation receipt must be re-read.')}).strict(),
  retry_campaign_launch_step: z.object({...reviewed,targetId:key.describe('Target ID containing the refused step in this reviewed launch.'),stepId:key.describe('Blocked step whose saved receipt proves the platform created nothing.'),attempt:z.string().guid().describe('Exact failed attempt returned for this blocked step. A newer attempt invalidates this request.'),noReplacementCreated:z.literal(true).describe('The user confirmed that this object was not created separately while the launch was blocked.'),confirm:z.literal(true).describe('The user explicitly requested retrying this step after fixing the cause of the refusal.')}).strict(),
  cancel_campaign_launch: z.object({...reviewed,confirm:z.literal(true).describe("The user explicitly requested stopping this launch. Already-created ads remain paused.")}).strict(),
  list_campaign_launches: z.object({
    cursor: z.string().min(1).max(200).optional().describe("nextCursor from the previous page."),
    status: z.enum(launchStatuses).optional().describe("Only launches in this status. needs_attention: a step was refused or its outcome is unknown."),
    platform: z.enum(platforms).optional().describe("Only launches with a target on this platform."),
  }).strict(),
};
const instructions = "Use the user's brief and supplied media to prepare the complete campaign, groups, creatives and ads with native tool schemas from get_launcher_options(platform, toolName). ChatGPT attachments use top-level files and matching asset.fileId; other hosts use accessible trusted URLs or actual bytes. Never invent attachment URLs or transcribe media bytes from visual context. Resolve missing budget, destination, targeting and identities in chat. Never invent provider IDs. Encode explicit user constraints in requirements and identify field origins in provenance. Resolve common carousel settings into each native card, retaining explicit exceptions and order. Exclude DPA/catalog-only ads except the documented ChatGPT Ads product_feed path, which requires an account-owned ingested feed, matching eligible products and product_ad_template. Other collections need explicit image/video plus products. Prepare every requested platform together. Creation keeps delivery paused; activation is a separate explicit option. Pinterest Performance+ rejects PAUSED groups: obtain explicit approval before using performancePlusUnderPausedCampaign:true, which creates an ACTIVE group only under a verified PAUSED campaign, with ads still PAUSED. Never silently relax a strict all-levels-PAUSED requirement. Approval is required after every revision. ";
const descriptions: Record<keyof typeof launcherSchemas, string> = {
  retry_campaign_launch_step: 'After the person fixed the cause of a conclusive refusal (a Meta certification or security checkpoint accepted, an access granted) and confirmed no replacement was created separately, re-arm that one blocked step of the same approved launch, on any platform. Requires its exact revision, approvalHash and failed attempt; earlier steps must have succeeded and the refused receipt name no created object. Meta steps are first checked with validate_only where Meta offers it. Creates and activates nothing; background jobs cannot release it. Explicitly call continue_campaign_launch to send the step once more. Uncertain, unknown and successful outcomes never qualify: reconcile them instead.',
  reconcile_campaign_launch_step: 'Re-read objects from an acknowledged Meta/TikTok/Pinterest/Snapchat/ChatGPT Ads write receipt whose verification failed: exact account, paused status and reviewed fields, with no advertising mutation (ChatGPT Ads also checks its durable receipt and parent inventory). Updates the checkpoint only when every field matches. Never guesses IDs or retries POSTs. A lost receipt stays unresolved (inspect it), except on Google Ads and Microsoft: after 10 min, no live campaign or ad group of the planned name proves the write created nothing.',
  cancel_campaign_launch: "Stop future work on this exact saved launch. Does not delete or activate native objects. In-flight requests may finish; their receipts remain saved. Releases only unused quota, retaining uncertain outcomes. Requires explicit confirm=true; cannot be undone by a continuation.",
  get_launcher_options: "Start here for a campaign launch from images/videos and a brief. Returns supported native build/change tools and platform restrictions in priority order: Meta, TikTok, Google Ads (Demand Gen first), then the other sources. " + instructions,
  prepare_campaign_launch: "Save a complete proposed campaign launch and render its media, campaign structure and exact parameters in the conversation/MCP App. Does not write to an ad platform. " + instructions + "Use earlier-step JSON-pointer references for generated IDs: the pointer reads that step's whole tool result, wrapper included; get_launcher_options(platform, toolName).resultExample shows it. Check steps wait for media readiness. Supplied HTTPS media is imported into immutable private storage from configured media hosts. Call directly to render the preview. Obtain human approval before publish_campaign_launch.",
  open_campaign_launch: "Reopen the saved campaign proposal, exact approved revision and per-platform execution results in the MCP App. No advertising calls. Unknown outcomes must be reconciled before any replacement creation.",
  revise_campaign_launch: "Replace an unapproved proposal using its revision and approvalHash. When the person ticked items in the proposal, change exactly those: the background context lists each one's targetId, stepIds and path. Returns a new revision/hash requiring human review. After a provider conclusively refused a step of an approved proposal, revise it too: keep succeeded steps unchanged (never recreated), change unfinished steps or add new ones, no extra ads; then get approval and publish the new revision. Otherwise prepare a separate edit/pause/activation plan for the returned IDs.",
  set_campaign_launch_destination: "Change the website / website and app choice of one Meta target on an unapproved proposal. Web and app makes its new ad sets count pixel and app conversions (the account's only advertisable app is used; with several, revise the ad sets with the chosen app), gives creatives applink_treatment and ads pixel plus app trackingSpecs, from the target ad set's own ads when it exists. Website removes those fields again. Reads Meta, never writes. Returns a new revision/hash to review before publishing.",
  set_campaign_launch_activation: "Change the optional activation choice on an unapproved proposal. Defaults to false. Enabling requires explicit activation steps for every target. Returns a new revision/hash to review before publishing; this tool never activates ads.",
  prepare_study_ads: "Add ads to a Meta study in progress (A/B test or Lift study): reads the study's cells and their campaigns or ad sets, checks each is in the account and that no ad set passes Meta's 50 ads, then saves as a Launcher proposal the copy of the chosen ads into every ad set of the cells, shown in the MCP App like prepare_campaign_launch. The study and its campaigns are not changed; the copies are created paused, only after publish_campaign_launch with the person's approval. A creative test (one ad per cell) is refused.",
  prepare_campaign_duplicate: "Copy live objects at the level asked: a campaign with its ad sets and ads (level campaign), ad sets with their ads into a campaign (level adset), or ads into an ad set (level ad). The sources are read, then the copy is saved as a Launcher proposal shown in the MCP App, like prepare_campaign_launch. Settings, targeting, budgets and creatives are copied natively; the new campaign takes the given name, ad sets and ads keep theirs. No advertising write until publish_campaign_launch with the person's approval; everything is created paused. Meta copies natively; TikTok has no copy endpoint, so its campaign, ad groups and ads are recreated from their own settings (classic and Smart+, catalog ads excluded). Google Ads recreates Search, Display, Demand Gen and Performance Max campaigns with their targeting, assets and ads; Shopping, feed, video and app campaigns are not copied. Microsoft Advertising recreates Search, Audience and Performance Max without a feed (keywords, negatives, targeting, ads, asset groups) and attaches the same ad extensions. Snapchat recreates the campaign and its ad squads from their own settings, and its ads on their own creatives (catalog excluded). X Ads recreates the campaign, line items and targeting, and promotes the same posts again. Pinterest recreates the campaign, ad groups and ads on their own Pins (Performance+ and catalog ads excluded). ChatGPT Ads recreates the campaign, ad groups and ads, chat cards and product templates, from their own settings. Reddit recreates the campaign, ad groups and ads from their own settings and targeting, its ads promoting the same posts again (catalog and lead generation excluded).",
  duplicate_campaign_launch: "Copy a creation proposal to a new unapproved draft, reset all generated IDs/results, and remove activation. Reuses original supplied media. Review and rename campaign/group/ad parameters with revise_campaign_launch before approving if needed. No advertising call.",
  publish_campaign_launch: "After explicit human approval of the displayed proposal, approve and execute precisely its revision and approvalHash. New entities are created paused. Optional activation is a separate final phase only if the reviewed proposal explicitly requests it. Platforms run independently in parallel. Never describe partial/unknown outcomes as success. Use continue_campaign_launch when needsContinuation=true; never prepare another copy to retry.",
  continue_campaign_launch: "Continue the exact already-approved proposal. Resumes only pending/check steps, never replays successful or uncertain mutations. No new human approval needed for the unchanged approved revision. Return actual progress and created IDs. Stops safely at unknown outcomes.",
  list_campaign_launches: "This user's launches in this workspace, newest first, 50 per page. Open one to inspect, resume (never recreate) or close it.",
};
export const LAUNCHER_TOOLS = Object.entries(launcherSchemas).map(([name, schema]) => ({
  name, description: descriptions[name as keyof typeof descriptions], get inputSchema() { return builtOnce(this, () => zodToJsonSchema(schema, { $refStrategy: "none" })); },
  _meta: launcherFileMeta(name),
  annotations: { readOnlyHint: ["get_launcher_options", "open_campaign_launch", "list_campaign_launches"].includes(name), destructiveHint: ["publish_campaign_launch", "continue_campaign_launch", "revise_campaign_launch", "set_campaign_launch_activation", "set_campaign_launch_destination", "cancel_campaign_launch", "retry_campaign_launch_step"].includes(name), idempotentHint: true, openWorldHint: ["prepare_campaign_launch", "publish_campaign_launch", "continue_campaign_launch", "retry_campaign_launch_step", "set_campaign_launch_destination"].includes(name) },
}));
