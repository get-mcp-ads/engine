import { z } from "zod";
import { XAdsClient, XAdsError, xRateLimited, type XAdsResult } from "@get-mcp-ads/db/x-ads";
import specs from "./specs.json";
import type { ToolShape } from "../../registry";
import { registerXMedia } from "./media";
import { renamePreview } from "../../rename";
import { registerXAudienceMembers } from "./audiences";
import { registerXUsers } from "./users";
import { registerXDeletes, X_ADS_DELETES } from "./deletes";
export const DEFERRED_X_ADS_WRITES = new Set([...specs.filter(s => s.write).map(s => `x_ads_${s.name}`), "x_ads_upload_media", "x_ads_update_custom_audience_users", ...Object.keys(X_ADS_DELETES)]);
export type XAdsConfig = { accessToken: string; allowedAccountIds: string[]; scope: string };
type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (args: Record<string, unknown>) => Promise<unknown>): void; resource?(name: string, uri: string, read: () => Promise<unknown>): void };
type Field = { type: string; description?: string; enum?: string[] };
const mediaKey = z.string().regex(/^\d+_\d+$/);
const destination = z.object({ type: z.literal("WEBSITE"), url: z.string().url().max(2048).refine(v => /^https?:\/\//.test(v)) }).strict();
const components = z.tuple([
  z.union([z.object({ type: z.literal("MEDIA"), media_key: mediaKey }).strict(), z.object({ type: z.literal("SWIPEABLE_MEDIA"), media_keys: z.array(mediaKey).min(2).max(6) }).strict()]),
  z.object({ type: z.literal("DETAILS"), title: z.string().min(1).max(70), destination }).strict(),
]);
const ok = (data: unknown) => ({ content: [{ type: "text", text: JSON.stringify(data) }] });
const CARD_OWN_ID = " A card URL that must carry an ad ID takes two launches: launch 1 creates the campaign and line item (or the post whose ID is needed); read the ID from its results; launch 2 creates the card with that ID in its URL, then the post with its card_uri, promoted into that line item. A post cannot carry its own post ID: its card exists first.";
const TRANSIENT = /^(?:SERVICE_UNAVAILABLE|INTERNAL_ERROR|OVER_CAPACITY|TIMEOUT|REQUEST_TIMEOUT)$/;
const RATE = /^(?:TOO_MANY_REQUESTS|RATE_LIMIT\w*)$/;
type XWriteResult = XAdsResult & { _meta?: Record<string, unknown> };
export function xRefusal(result: XAdsResult): XWriteResult {
  let body: { errors?: { code?: unknown; message?: unknown }[]; data?: unknown; request?: unknown; status?: unknown };
  try { body = JSON.parse(result.content[0]?.text ?? ""); } catch { return result; }
  if (!body || typeof body !== "object" || body.data !== undefined) return result;
  const errors = Array.isArray(body.errors) ? body.errors : [];
  if (body.status === 429 || body.status === "429" || errors.length && errors.every(e => typeof e?.code === "string" && RATE.test(e.code))) return xRateLimited();
  if (!result.isError || !errors.length || errors.some(e => typeof e?.code !== "string" || TRANSIENT.test(e.code) || RATE.test(e.code))) return result;
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ applied: false, outcome: "rejected", error: errors.map(e => String(e.message ?? e.code)).join(" "), errors, request: body.request }) }] };
}
async function xWrite(api: XAdsClient, name: string, args: Record<string, unknown>): Promise<XWriteResult> {
  try { return xRefusal(await api.call(name, args)); }
  catch (error) { if (error instanceof XAdsError && error.status === 429) return xRateLimited(error.retryAfterSeconds); throw error; }
}
export function unfundedInstrument(f: Record<string, unknown> | undefined) {
  return typeof f?.description === "string" && /no payment method/i.test(f.description);
}
export const UNFUNDED_NOTE = "X lists this instrument as able_to_fund, but its description says no payment method is set up: campaigns billed to it can read RUNNING and servable and still deliver nothing. Add the card to this ads account in X Ads Manager, check that x_ads_list_funding_instruments lists it with its card description, then bill the campaigns to it (x_ads_update_campaign funding_instrument_id).";
export function flagUnfunded(result: XAdsResult): XAdsResult {
  let body: { data?: unknown };
  try { body = JSON.parse(result.content[0]?.text ?? ""); } catch { return result; }
  if (!body || !Array.isArray(body.data) || !body.data.some(f => unfundedInstrument(f))) return result;
  const data = body.data.map(f => unfundedInstrument(f) ? { ...f, payment_method_missing: true } : f);
  return { ...result, content: [{ type: "text", text: JSON.stringify({ ...body, data, warning: UNFUNDED_NOTE }) }] };
}
function shapeFor(spec: typeof specs[number]): ToolShape {
  const required = new Set<string>(spec.inputSchema.required ?? []);
  return Object.fromEntries(Object.entries(spec.inputSchema.properties).map(([key, raw]) => {
    const field = raw as Field;
    let schema: z.ZodTypeAny;
    if (key === "components") schema = components.describe("Website card: MEDIA or SWIPEABLE_MEDIA followed by DETAILS with title and WEBSITE destination. App/lead cards are not yet supported.");
    else if (field.enum?.length) schema = z.enum(field.enum as [string, ...string[]]);
    else if (field.type === "string") schema = z.string().max(100_000);
    else if (field.type === "integer") schema = z.number().int().safe();
    else if (field.type === "boolean") schema = z.boolean();
    else throw new Error(`Unsupported reviewed X schema: ${key}`);
    if (key === "account_id") schema = z.string().regex(/^[a-zA-Z0-9]+$/).max(64);
    if (key === "media_keys") schema = z.preprocess(v => Array.isArray(v) && v.length >= 1 && v.length <= 4 && v.every(k => mediaKey.safeParse(k).success) ? v.join(",") : v, z.string().max(1000));
    if (key === "count") schema = z.number().int().min(1).max(spec.name === "list_media_library" ? 50 : spec.name === "list_cards" ? 200 : 1000);
    if (key.endsWith("_local_micro")) schema = z.number().int().safe().nonnegative();
    const description = field.description ?? ({
      account_id: "X Ads account ID selected in Sources.",
      campaign_id: "Campaign ID belonging to the selected X Ads account.",
      line_item_id: "Line item ID belonging to the selected X Ads account.",
      targeting_criterion_id: "Targeting criterion ID belonging to the selected X Ads account.",
      card_id: "Card ID belonging to the selected X Ads account.",
      promoted_tweet_id: "Promoted post association ID belonging to the selected X Ads account.",
      media_key: "Uploaded media key registered in the selected account's media library.",
      web_event_tag_id: "Website conversion event ID belonging to the selected X Ads account.",
    } as Record<string, string>)[key];
    if (description) schema = schema.describe(description.replaceAll("—", ";"));
    if (spec.name === "create_card" && ["name", "components"].includes(key)) required.add(key);
    if (spec.name === "create_media_library_item" && key === "media_key") required.add(key);
    if (spec.name === "create_line_item" && key === "bid_strategy") schema = schema.default("AUTO");
    else if (!required.has(key)) schema = schema.optional();
    return [key, schema];
  }));
}
function register(c: Collector, config: XAdsConfig, writes: boolean) {
  const api = new XAdsClient(config.accessToken);
  for (const spec of specs.filter(s => s.write === writes)) {
    const name = `x_ads_${spec.name}`;
    const shape: ToolShape = spec.name === "list_ads_accounts" ? { account_ids: z.string().optional().describe("Optional comma-separated IDs, restricted to selected accounts. Returns all selected accounts when omitted.") } : shapeFor(spec);
    if (writes) shape.confirm = z.boolean().default(false).describe("False previews only; true applies this exact change after explicit human confirmation.");
    const accountFree = spec.name !== "list_ads_accounts" && !("account_id" in spec.inputSchema.properties);
    if (accountFree) shape.account_id = z.string().optional().describe("Optional, checked, not sent to X.");
    const schema = z.object(shape).strict();
    c.tool(name, spec.description.replaceAll("—", ";") + (spec.name === "create_card" ? CARD_OWN_ID : "") + (writes ? " Preview by default. Ask the user to approve the exact account, target and parameters before confirm:true." : " Native X fields and pagination are preserved; monetary fields ending in _micro are millionths of the account currency."), shape, async raw => {
      const { confirm, ...args } = schema.parse(raw);
      if (spec.name === "create_line_item" && args.product_type === undefined && args.objective === "FOLLOWERS") args.product_type = "PROMOTED_ACCOUNT";
      if (!config.allowedAccountIds?.length) throw new Error("Select X Ads accounts in Sources first.");
      if (args.account_id !== undefined && !config.allowedAccountIds.includes(String(args.account_id))) throw new Error("This X Ads account is not selected.");
      if (!config.scope?.split(" ").includes("ads.read")) throw new Error("Reconnect X Ads with ads.read permission.");
      if (accountFree) delete args.account_id;
      if (spec.name === "list_ads_accounts") {
        const requested = typeof args.account_ids === "string" ? args.account_ids.split(",").map(s => s.trim()) : config.allowedAccountIds;
        if (!requested.length || requested.some(id => !config.allowedAccountIds.includes(id))) throw new Error("Only selected X Ads accounts can be listed.");
        const rows = (await api.accounts(requested)).filter(a => requested.includes(a.id));
        return ok({ data: rows, next_cursor: null, selected_accounts_only: true });
      }
      if (writes) {
        if (!config.scope.split(" ").includes("ads.write")) throw new Error("Reconnect X Ads with ads.write permission.");
        if (!confirm) return ok({ applied: false, action: name, account_id: args.account_id, parameters: args, activationMaySpend: spec.name.startsWith("activate_"), message: `Preview only. Ask the user to confirm these exact parameters; repeat with confirm:true to apply.${spec.name.startsWith("delete_") ? " Deleting is permanent and cannot be undone." : spec.name.startsWith("activate_") ? " This turns delivery on and can spend." : spec.name.startsWith("create_") ? " Budgets are in micros of the account currency. New campaigns and line items are created paused." : " Budgets are in micros of the account currency."}` });
      }
      if (spec.name === "list_funding_instruments") return flagUnfunded(await api.call(spec.name, args));
      return writes ? xWrite(api, spec.name, args) : api.call(spec.name, args);
    });
  }
}
export function registerXAdsReads(c: Collector, config: XAdsConfig) {
  register(c, config, false);
  registerXMedia(c, config, false);
  registerXUsers(c, config);
  c.resource?.("X Ads reporting and writes", "x-ads://guide", async () => ({ contents: [{ uri: "x-ads://guide", mimeType: "text/plain", text: "X Ads uses the official Ads MCP for advertising operations and the X media API for uploads. Only selected accounts are exposed. Discover the full inventory with get_capabilities(platform=x_ads), then describe_tool and run_tool. Read and manage campaigns, groups, promoted posts, targeting (x_ads_list_promotable_users gives the as_user_id values and own handles; x_ads_lookup_users resolves handles to IDs for FOLLOWERS_OF_USER when the connection holds users.read), website cards, media libraries and conversion-event tags. Preview and confirm each write. Campaigns and groups are created paused; activation is separate. Budgets and schedules live on line items. Upload PNG/JPEG (5 MB), GIF (15 MB) or MP4 (16 MiB) files with x_ads_upload_media; older connections need media.write reauthorization. Wait for processing to succeed with x_ads_get_media_upload_status, register media_key with x_ads_create_media_library_item, create a post or website card, then attach it with x_ads_promote_post. Cards support one media item or 2–6 carousel media keys with one website destination. Cards are immutable; create replacements. Promoted-only posts stay off followers timelines. ACTIVE promotion associations cannot deliver through paused parents. Preserve native pagination and attribution. Monetary _micro fields use millionths of account currency; do not sum reach or ratios. Reporting end_time is exclusive. Free permits reads; paid plans permit writes within provider permissions. X API credits, campaign budgets and advertiser verification are separate. HTTP 402 on media concerns the developer application; do not automatically retry partial uploads. App objectives need an eligible mobile app. App/lead cards and multi-destination carousels are unsupported. X Ads is not included in multisource business reviews or creative galleries." }] }));
}
export function registerXAdsWrites(c: Collector, config: XAdsConfig) { register(c, config, true); registerXMedia(c, config, true); registerXRenames(c, config); registerXAudienceMembers(c, config); registerXDeletes(c, config); }

function registerXRenames(c: Collector, config: XAdsConfig) {
  const api = new XAdsClient(config.accessToken);
  for (const [level, param, update] of [["campaign", "campaign_id", "update_campaign"], ["line_item", "line_item_id", "update_line_item"]] as const) {
    const name = `x_ads_rename_${level}`;
    const shape = {
      account_id: z.string().regex(/^[a-zA-Z0-9]+$/).max(64).describe("X Ads account ID selected in Sources."),
      [param]: z.string().regex(/^[a-zA-Z0-9]+$/).max(64).describe(`${level === "campaign" ? "Campaign" : "Line item (ad group)"} ID belonging to the selected X Ads account.`),
      name: z.string().min(1).max(255).describe("New name, 1 to 255 characters. This is the only thing the call changes."),
      confirm: z.boolean().default(false).describe("False previews only; true applies this exact rename after explicit human confirmation."),
    };
    const schema = z.object(shape).strict();
    c.tool(name, `Rename an X Ads ${level === "campaign" ? "campaign" : "line item (ad group)"}. The name is the only thing that changes. Previews by default.`, shape, async raw => {
      const a = schema.parse(raw) as { account_id: string; name: string; confirm: boolean } & Record<string, unknown>;
      if (!config.allowedAccountIds?.includes(a.account_id)) throw new Error("This X Ads account is not selected.");
      if (!config.scope?.split(" ").includes("ads.write")) throw new Error("Reconnect X Ads with ads.write permission.");
      if (!a.confirm) return ok(renamePreview(name, String(a[param]), a.name, { account_id: a.account_id }));
      return xWrite(api, update, { account_id: a.account_id, [param]: a[param], name: a.name });
    });
  }
}
