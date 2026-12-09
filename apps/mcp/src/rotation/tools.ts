import { z } from "zod";
import { builtOnce, zodToJsonSchema } from "../json-schema";
import type { Sql } from "../db";
import type { BoundAccount } from "../types";
import { nativePayload, type NativeResponse } from "../launcher/engine";
import { zonedToUtc } from "../media-plan/translate";
import { chooseRetirements, DEFAULT_SETTINGS, META_ADS_PER_ADSET, RANKINGS, type AdFacts, type AdSetFacts, type AdSetRotation, type RotationSettings } from "./choose";
import { ensureRotationSchema } from "./schema-sql";

type Row = Record<string, unknown>;
export type RotationDeps = { sql: Sql; account: BoundAccount; call: (name: string, args: Row) => Promise<NativeResponse>; now?: number };
export class RotationError extends Error { constructor(public code: string, message: string, public extra: Row = {}) { super(message); } }

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const id = z.string().trim().regex(/^\d{1,30}$/);
const settingsShape = {
  free_slots: z.number().int().min(0).max(49).default(DEFAULT_SETTINGS.freeSlots).describe("Free places wanted in each ad set after the rotation: the week's new ads. Default 10, so an ad set keeps 40 ads."),
  lookback_days: z.number().int().min(7).max(90).default(DEFAULT_SETTINGS.lookbackDays).describe("Days of delivery read for each ad. Default 28."),
  protect_days: z.number().int().min(0).max(60).default(DEFAULT_SETTINGS.protectDays).describe("Ads younger than this are never proposed. Default 14."),
  rank_by: z.enum(RANKINGS).default(DEFAULT_SETTINGS.rankBy).describe("What makes an ad the weakest of its ad set: cpa (cost per purchase, default), roas, ctr or spend (least used)."),
  include_active: z.boolean().default(false).describe("Also propose ads still switched on when the paused ones do not free enough places. Only when the person asks."),
};
export const rotationSchemas = {
  prepare_ad_rotation: z.object({
    requestId: z.string().guid().describe("New UUID; reuse only to retry."),
    account_id: z.string().trim().min(1).max(40).describe("Meta ad account (act_… or bare ID), as list_accounts gives it."),
    campaign_ids: z.array(id).min(1).max(50).optional().describe("Only the ad sets of these campaigns. Omit for the whole account."),
    adset_ids: z.array(id).min(1).max(200).optional().describe("Only these ad sets."),
    ...settingsShape,
    weekly: z.object({
      weekday: z.enum(WEEKDAYS).describe("Day the proposal is prepared each week."),
      hour: z.number().int().min(0).max(23).default(8).describe("Hour of that day, in timezone. Default 8."),
      timezone: z.string().trim().min(1).max(60).default("Europe/Paris").describe("IANA time zone of the team."),
    }).strict().nullable().optional().describe("Prepare this proposal every week with the same settings, so the team finds it ready; it never archives by itself. null stops the weekly proposal."),
  }).strict(),
  apply_ad_rotation: z.object({
    rotation_id: z.string().guid().describe("Proposal from prepare_ad_rotation or get_ad_rotation."),
    ad_ids: z.array(id).min(1).max(500).optional().describe("Only these proposed ads, when the person kept some. Omit to archive every proposed ad."),
    confirm: z.literal(true).describe("True only after the person approved archiving these exact ads. Archiving cannot be undone in Meta."),
  }).strict(),
  get_ad_rotation: z.object({
    rotation_id: z.string().guid().optional().describe("A proposal. Omit for the latest one of account_id."),
    account_id: z.string().trim().min(1).max(40).optional().describe("Meta ad account: its latest proposal, its weekly schedule and the ads archived through rotations."),
    archived_limit: z.number().int().min(0).max(200).default(50).describe("Archived ads to return, newest first, with their snapshot."),
  }).strict(),
};
type Name = keyof typeof rotationSchemas;
const descriptions: Record<Name, string> = {
  prepare_ad_rotation: "Weekly rotation of a Meta ad account: reads every ad set and its ads (Meta holds at most 50 non-archived ads per ad set), and proposes, in each ad set near or at the limit, the ads to archive to free the places asked: rejected ads first, then paused ads without delivery, then the weakest paused ads by the chosen metric. Ads younger than protect_days and ads switched on are kept unless include_active. Reads only: show the proposal and ask the person which ads to archive; nothing changes before apply_ad_rotation. weekly saves the same settings so the proposal is prepared every week.",
  apply_ad_rotation: "Archive the proposed ads the person approved. Each ad is read again first: its creative, texts, link and figures (over the proposal's period and since it started) are saved in Get MCP Ads, then it is set to ARCHIVED in Meta, which frees its place in the ad set and keeps it readable there. An ad no longer in its ad set, or switched on since the proposal, is skipped. Archiving cannot be undone in Meta; deletion is never used.",
  get_ad_rotation: "Reopen a rotation proposal and its results, the weekly schedule of an account, and the ads archived through rotations with their saved snapshot (creative, texts, figures), so an archived ad stays analysable.",
};
export const ROTATION_TOOLS = (Object.keys(rotationSchemas) as Name[]).map(name => ({
  name, description: descriptions[name],
  get inputSchema() { return builtOnce(this, () => zodToJsonSchema(rotationSchemas[name], { $refStrategy: "none" })); },
  annotations: { readOnlyHint: name === "get_ad_rotation", destructiveHint: name === "apply_ad_rotation", idempotentHint: name !== "apply_ad_rotation", openWorldHint: name !== "get_ad_rotation" },
}));
export const isRotationTool = (name: string): name is Name => Object.hasOwn(rotationSchemas, name);
export const ROTATION_WRITE_TOOLS = new Set(["apply_ad_rotation"]);

const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const act = (accountId: string) => `act_${accountId.replace(/^act_/, "")}`;
const GONE = new Set(["ARCHIVED", "DELETED"]);
async function pages(deps: RotationDeps, tool: string, args: Row, max = 40): Promise<Row[]> {
  const out: Row[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < max; page++) {
    const result = nativePayload(await deps.call(tool, { ...args, limit: tool === "meta_get_ads" ? 500 : 100, ...(cursor ? { cursor } : {}) }));
    out.push(...rows(result.data));
    const next = obj(obj(result.paging).cursors).after;
    if (!obj(result.paging).next || typeof next !== "string" || next === cursor) return out;
    cursor = next;
  }
  throw new RotationError("TOO_MANY_OBJECTS", `${tool} returned more than ${max} pages. Prepare the rotation for fewer campaigns with campaign_ids.`);
}
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
function metaAction(row: Row, field: "actions" | "action_values", type: string): number | null {
  const items = row[field];
  if (!Array.isArray(items)) return row.spend !== undefined || row.impressions !== undefined ? 0 : null;
  const hit = (items as Row[]).find((a) => a?.action_type === type);
  if (!hit) return 0;
  const value = hit.value;
  return value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
}
const OMNI_PURCHASE = "omni_purchase", WEBSITE_PURCHASE = "offsite_conversion.fb_pixel_purchase";
function metaConversions(row: Row) {
  return {
    omni_purchases: metaAction(row, "actions", OMNI_PURCHASE), omni_revenue: metaAction(row, "action_values", OMNI_PURCHASE),
    website_purchases: metaAction(row, "actions", WEBSITE_PURCHASE), website_revenue: metaAction(row, "action_values", WEBSITE_PURCHASE),
  };
}
type Figures = Pick<AdFacts, "spend" | "impressions" | "clicks" | "purchases" | "revenue">;
const NONE: Figures = { spend: 0, impressions: 0, clicks: 0, purchases: 0, revenue: 0 };
async function adFigures(deps: RotationDeps, accountId: string, filter: { adsetIds?: string[]; adIds?: string[] }, period: { timeRange: { since: string; until: string } } | { datePreset: string }) {
  const out = new Map<string, Figures>();
  const key = filter.adsetIds ? "adsetIds" : "adIds", ids = filter.adsetIds ?? filter.adIds ?? [];
  for (let i = 0; i < ids.length; i += 100) {
    const result = nativePayload(await deps.call("meta_get_insights", { adAccountId: accountId, level: "ad", metrics: ["spend", "impressions", "clicks", "purchases", "purchase_value"], [key]: ids.slice(i, i + 100), ...period, limit: 5000 }));
    for (const r of rows(result.data)) {
      const adId = String(r.ad_id ?? r.id ?? "");
      if (!adId) continue;
      const c = metaConversions(r);
      const purchases = c.omni_purchases ?? c.website_purchases ?? num(r.purchases), revenue = c.omni_revenue ?? c.website_revenue ?? num(r.purchase_value);
      const seen = out.get(adId) ?? NONE;
      out.set(adId, { spend: seen.spend + num(r.spend), impressions: seen.impressions + num(r.impressions), clicks: seen.clicks + num(r.clicks), purchases: seen.purchases + num(purchases), revenue: seen.revenue + num(revenue) });
    }
  }
  return out;
}
async function readAdSets(deps: RotationDeps, accountId: string, input: { campaign_ids?: string[]; adset_ids?: string[] }) {
  const sets = input.campaign_ids
    ? (await Promise.all(input.campaign_ids.map(campaignId => pages(deps, "meta_get_adsets", { adAccountId: accountId, campaignId })))).flat()
    : await pages(deps, "meta_get_adsets", { adAccountId: accountId });
  const live = sets.filter(s => !GONE.has(String(s.status)) && (!input.adset_ids || input.adset_ids.includes(String(s.id))));
  if (input.adset_ids) {
    const missing = input.adset_ids.filter(x => !live.some(s => String(s.id) === x));
    if (missing.length) throw new RotationError("ADSET_NOT_FOUND", `Ad sets ${missing.join(", ")} are not live ad sets of ${accountId}${input.campaign_ids ? " in these campaigns" : ""}.`);
  }
  const ads = input.adset_ids && input.adset_ids.length <= 10
    ? (await Promise.all(input.adset_ids.map(adSetId => pages(deps, "meta_get_ads", { adAccountId: accountId, adSetId })))).flat()
    : await pages(deps, "meta_get_ads", { adAccountId: accountId }, 60);
  const bySet = new Map<string, Row[]>();
  for (const ad of ads) if (!GONE.has(String(ad.status)) && !GONE.has(String(ad.effective_status))) bySet.set(String(ad.adset_id), [...(bySet.get(String(ad.adset_id)) ?? []), ad]);
  return live.map(s => ({ set: s, ads: bySet.get(String(s.id)) ?? [] }));
}
const facts = (ad: Row, f: Figures = NONE): AdFacts => ({
  id: String(ad.id), name: String(ad.name ?? ad.id), status: String(ad.status ?? ""), effectiveStatus: String(ad.effective_status ?? ""),
  ...(typeof ad.created_time === "string" ? { createdTime: ad.created_time.replace(/([+-]\d{2})(\d{2})$/, "$1:$2") } : {}), ...f,
});

type Proposal = { accountId: string; period: { since: string; until: string }; settings: RotationSettings; adSets: AdSetRotation[]; totals: { adSets: number; full: number; near: number; toArchive: number; short: number }; thumbnails: Record<string, string> };
const settingsOf = (a: z.infer<typeof rotationSchemas.prepare_ad_rotation>): RotationSettings => ({ freeSlots: a.free_slots, lookbackDays: a.lookback_days, protectDays: a.protect_days, rankBy: a.rank_by, includeActive: a.include_active });
export async function buildProposal(deps: RotationDeps, accountId: string, scope: { campaign_ids?: string[]; adset_ids?: string[] }, settings: RotationSettings): Promise<Proposal> {
  const now = deps.now ?? Date.now();
  const period = { since: day(now - settings.lookbackDays * 86_400_000), until: day(now - 86_400_000) };
  const read = await readAdSets(deps, accountId, scope);
  const keep = META_ADS_PER_ADSET - settings.freeSlots;
  const crowded = read.filter(r => r.ads.length > keep).map(r => String(r.set.id));
  const figures = crowded.length ? await adFigures(deps, accountId, { adsetIds: crowded }, { timeRange: period }) : new Map<string, Figures>();
  const sets: AdSetFacts[] = read.map(({ set, ads }) => ({ id: String(set.id), name: String(set.name ?? set.id), campaignId: String(set.campaign_id ?? ""), status: String(set.status ?? ""), ads: ads.map(ad => facts(ad, figures.get(String(ad.id)))) }));
  const adSets = chooseRetirements(sets, settings, now).sort((a, b) => b.ads - a.ads);
  const thumbnails: Record<string, string> = {};
  for (const { ads } of read) for (const ad of ads) { const t = obj(ad.creative).thumbnail_url; if (typeof t === "string" && adSets.some(s => s.retire.some(r => r.id === String(ad.id)))) thumbnails[String(ad.id)] = t; }
  return {
    accountId, period, settings, adSets: adSets.filter(s => s.state !== "ok" || s.ads >= keep - 5),
    totals: { adSets: adSets.length, full: adSets.filter(s => s.state === "full").length, near: adSets.filter(s => s.state === "near").length, toArchive: adSets.reduce((n, s) => n + s.retire.length, 0), short: adSets.reduce((n, s) => n + s.short, 0) },
    thumbnails,
  };
}
function view(row: Row, extra: Row = {}) {
  const proposal = row.proposal as Proposal, results = rows(row.results);
  const done = new Set(results.filter(r => r.state === "archived").map(r => String(r.adId)));
  const toArchive = proposal.adSets.flatMap(s => s.retire.map(r => r.id)).filter(x => !done.has(x)).length;
  return {
    kind: "ad_rotation" as const, rotation_id: String(row.id), platform: "meta_ads", account_id: proposal.accountId, state: String(row.state),
    created_at: new Date(String(row.created_at)).toISOString(), ...(row.applied_at ? { applied_at: new Date(String(row.applied_at)).toISOString() } : {}),
    period: proposal.period, settings: proposal.settings, totals: proposal.totals,
    adSets: proposal.adSets.map(s => ({ ...s, retire: s.retire.map(r => ({ ...r, ...(proposal.thumbnails[r.id] ? { thumbnailUrl: proposal.thumbnails[r.id] } : {}), ...(results.find(x => x.adId === r.id) ? { result: results.find(x => x.adId === r.id) } : {}) })) })),
    ...(results.length ? { results } : {}),
    nextAction: toArchive
      ? `Show the person each ad set (ads, limit, places freed) and the ${toArchive} ad(s) proposed with their reason, then ask which to archive. Archive only what they approve, with apply_ad_rotation(rotation_id, ad_ids if they kept some, confirm:true). Archiving cannot be undone in Meta; each ad's snapshot stays readable with get_ad_rotation.`
      : proposal.totals.short ? "Nothing to archive without asking: the places left are held by young ads or by ads still switched on. Ask the person before preparing again with include_active." : "No ad set needs room: nothing to archive.",
    ...extra,
  };
}

export function nextRun(weekday: number, hour: number, timezone: string, now: number): number {
  for (let i = 0; i <= 8; i++) {
    const d = day(now + i * 86_400_000);
    const at = zonedToUtc(d, `${String(hour).padStart(2, "0")}:00:00`, timezone);
    if (new Date(`${d}T00:00:00Z`).getUTCDay() === weekday && at > now) return at;
  }
  return now + 7 * 86_400_000;
}
async function saveSchedule(deps: RotationDeps, accountId: string, settings: RotationSettings, scope: Row, weekly: { weekday: (typeof WEEKDAYS)[number]; hour: number; timezone: string }) {
  try { new Intl.DateTimeFormat("en", { timeZone: weekly.timezone }); } catch { throw new RotationError("TIMEZONE_INVALID", `${weekly.timezone} is not a time zone. Use an IANA name such as Europe/Paris.`); }
  const weekday = WEEKDAYS.indexOf(weekly.weekday), next = nextRun(weekday, weekly.hour, weekly.timezone, deps.now ?? Date.now());
  const ws = deps.account.workspaceId ?? deps.account.orgId;
  await deps.sql`INSERT INTO ad_rotation_schedules (org_id, workspace_id, platform, account_id, settings, weekday, hour, timezone, created_by, next_run_at)
    VALUES (${deps.account.orgId}, ${ws}, 'meta_ads', ${accountId}, ${JSON.stringify({ ...settings, scope })}::jsonb, ${weekday}, ${weekly.hour}, ${weekly.timezone}, ${deps.account.clerkUserId}, ${new Date(next).toISOString()}::timestamptz)
    ON CONFLICT (org_id, workspace_id, platform, account_id) DO UPDATE SET settings = EXCLUDED.settings, weekday = EXCLUDED.weekday, hour = EXCLUDED.hour, timezone = EXCLUDED.timezone, created_by = EXCLUDED.created_by, next_run_at = EXCLUDED.next_run_at, last_error = NULL`;
  return { weekday: weekly.weekday, hour: weekly.hour, timezone: weekly.timezone, next_run_at: new Date(next).toISOString() };
}
async function scheduleOf(deps: RotationDeps, accountId: string) {
  const [s] = await deps.sql`SELECT weekday, hour, timezone, next_run_at, last_run_at, last_rotation_id, last_error FROM ad_rotation_schedules WHERE org_id = ${deps.account.orgId} AND workspace_id = ${deps.account.workspaceId ?? deps.account.orgId} AND platform = 'meta_ads' AND account_id = ${accountId}` as Row[];
  return s ? { weekday: WEEKDAYS[Number(s.weekday)], hour: Number(s.hour), timezone: String(s.timezone), next_run_at: new Date(String(s.next_run_at)).toISOString(), ...(s.last_run_at ? { last_run_at: new Date(String(s.last_run_at)).toISOString() } : {}), ...(s.last_rotation_id ? { last_rotation_id: String(s.last_rotation_id) } : {}), ...(s.last_error ? { last_error: String(s.last_error) } : {}) } : null;
}

function snapshotOf(ad: Row) {
  const creative = obj(ad.creative), story = obj(creative.object_story_spec), feed = obj(creative.asset_feed_spec);
  const link = obj(story.link_data), video = obj(story.video_data);
  const texts = (k: string) => rows(feed[k]).map(x => x.text).filter((x): x is string => typeof x === "string");
  return {
    adId: String(ad.id), name: String(ad.name ?? ""), status: String(ad.status ?? ""), effectiveStatus: String(ad.effective_status ?? ""), createdTime: ad.created_time ?? null,
    adSetId: String(ad.adset_id ?? ""), campaignId: String(ad.campaign_id ?? ""),
    creative: {
      id: creative.id ?? null, name: creative.name ?? null, thumbnailUrl: creative.thumbnail_url ?? null,
      pageId: story.page_id ?? null, imageHash: link.image_hash ?? video.image_hash ?? null, videoId: video.video_id ?? null,
      primaryText: link.message ?? video.message ?? texts("bodies")[0] ?? null, headline: link.name ?? video.title ?? texts("titles")[0] ?? null,
      description: link.description ?? texts("descriptions")[0] ?? null, link: link.link ?? obj(obj(video.call_to_action).value).link ?? rows(feed.link_urls)[0]?.website_url ?? null,
      callToAction: obj(link.call_to_action).type ?? obj(video.call_to_action).type ?? (Array.isArray(feed.call_to_action_types) ? feed.call_to_action_types[0] : null),
      ...(Object.keys(feed).length ? { bodies: texts("bodies"), titles: texts("titles"), images: rows(feed.images).map(i => i.hash).filter(Boolean), videos: rows(feed.videos).map(v => v.video_id).filter(Boolean) } : {}),
    },
  };
}
async function apply(deps: RotationDeps, a: z.infer<typeof rotationSchemas.apply_ad_rotation>) {
  const ws = deps.account.workspaceId ?? deps.account.orgId;
  const [row] = await deps.sql`SELECT * FROM ad_rotations WHERE id = ${a.rotation_id}::uuid AND org_id = ${deps.account.orgId} AND workspace_id = ${ws}` as Row[];
  if (!row) throw new RotationError("ROTATION_NOT_FOUND", "This rotation proposal does not exist in this workspace.");
  const proposal = row.proposal as Proposal;
  const proposed = proposal.adSets.flatMap(s => s.retire.map(r => ({ ...r, adSetId: s.id })));
  const unknown = (a.ad_ids ?? []).filter(x => !proposed.some(p => p.id === x));
  if (unknown.length) throw new RotationError("AD_NOT_PROPOSED", `Ads ${unknown.join(", ")} are not in this proposal. Prepare a new rotation to archive other ads.`);
  const previous = rows(row.results);
  const chosen = proposed.filter(p => (!a.ad_ids || a.ad_ids.includes(p.id)) && !previous.some(r => r.adId === p.id && r.state === "archived"));
  const results: Row[] = previous.filter(r => !chosen.some(c => c.id === r.adId));
  const accountId = proposal.accountId;
  const current = new Map<string, Row>();
  for (const setId of [...new Set(chosen.map(c => c.adSetId))]) for (const ad of await pages(deps, "meta_get_ads", { adAccountId: accountId, adSetId: setId })) current.set(String(ad.id), ad);
  const lifetime = chosen.length ? await adFigures(deps, accountId, { adIds: chosen.map(c => c.id) }, { datePreset: "maximum" }) : new Map<string, Figures>();
  for (const c of chosen) {
    const ad = current.get(c.id);
    if (!ad || String(ad.adset_id) !== c.adSetId || GONE.has(String(ad.status))) { results.push({ adId: c.id, state: "skipped", reason: ad ? "No longer a live ad of its ad set." : "No longer in its ad set." }); continue; }
    if (String(ad.status) === "ACTIVE" && c.tier !== "active") { results.push({ adId: c.id, state: "skipped", reason: "Switched on since the proposal: kept." }); continue; }
    const snapshot = snapshotOf(ad);
    const metrics = { period: proposal.period, overPeriod: { spend: c.spend, impressions: c.impressions, clicks: c.clicks, purchases: c.purchases, revenue: c.revenue }, lifetime: lifetime.get(c.id) ?? NONE, reason: c.reason, rankBy: proposal.settings.rankBy };
    await deps.sql`INSERT INTO ad_rotation_archive (org_id, workspace_id, platform, account_id, ad_id, rotation_id, adset_id, campaign_id, name, snapshot, metrics, state, archived_by)
      VALUES (${deps.account.orgId}, ${ws}, 'meta_ads', ${accountId}, ${c.id}, ${a.rotation_id}::uuid, ${c.adSetId}, ${snapshot.campaignId}, ${snapshot.name}, ${JSON.stringify(snapshot)}::jsonb, ${JSON.stringify(metrics)}::jsonb, 'archiving', ${deps.account.clerkUserId})
      ON CONFLICT (org_id, platform, ad_id) DO UPDATE SET snapshot = EXCLUDED.snapshot, metrics = EXCLUDED.metrics, rotation_id = EXCLUDED.rotation_id, state = 'archiving', error = NULL, archived_by = EXCLUDED.archived_by, archived_at = now()`;
    try {
      nativePayload(await deps.call("meta_archive_ad", { adId: c.id, adAccountId: accountId, confirm: true, reason: `Ad rotation ${a.rotation_id}: ${c.reason}` }));
      await deps.sql`UPDATE ad_rotation_archive SET state = 'archived' WHERE org_id = ${deps.account.orgId} AND platform = 'meta_ads' AND ad_id = ${c.id}`;
      results.push({ adId: c.id, state: "archived" });
    } catch (error) {
      const reason = (error instanceof Error ? error.message : String(error)).slice(0, 400);
      await deps.sql`UPDATE ad_rotation_archive SET state = 'failed', error = ${reason} WHERE org_id = ${deps.account.orgId} AND platform = 'meta_ads' AND ad_id = ${c.id}`;
      results.push({ adId: c.id, state: "failed", reason });
    }
  }
  const archived = results.filter(r => r.state === "archived").length;
  const state = archived && archived === proposed.length ? "applied" : archived ? "partial" : String(row.state);
  const [saved] = await deps.sql`UPDATE ad_rotations SET results = ${JSON.stringify(results)}::jsonb, state = ${state}, applied_at = now(), applied_by = ${deps.account.clerkUserId} WHERE id = ${a.rotation_id}::uuid RETURNING *` as Row[];
  return view(saved, { archivedNow: results.filter(r => r.state === "archived" && chosen.some(c => c.id === r.adId)).length });
}

export async function rotationTool(name: string, raw: unknown, deps: RotationDeps): Promise<Record<string, unknown>> {
  if (!(await ensureRotationSchema(deps.sql))) throw new RotationError("ROTATION_STORAGE_UNAVAILABLE", "Ad rotation storage is temporarily unavailable. Nothing was changed; retry shortly.");
  const ws = deps.account.workspaceId ?? deps.account.orgId;
  if (name === "prepare_ad_rotation") {
    const a = rotationSchemas.prepare_ad_rotation.parse(raw);
    const accountId = act(a.account_id);
    const [prior] = await deps.sql`SELECT * FROM ad_rotations WHERE org_id = ${deps.account.orgId} AND workspace_id = ${ws} AND created_by = ${deps.account.clerkUserId} AND request_id = ${a.requestId}` as Row[];
    if (prior) return view(prior, { schedule: await scheduleOf(deps, accountId) });
    const settings = settingsOf(a), scope = { ...(a.campaign_ids ? { campaign_ids: a.campaign_ids } : {}), ...(a.adset_ids ? { adset_ids: a.adset_ids } : {}) };
    const proposal = await buildProposal(deps, accountId, scope, settings);
    const [row] = await deps.sql`INSERT INTO ad_rotations (id, org_id, workspace_id, created_by, request_id, platform, account_id, settings, proposal)
      VALUES (${crypto.randomUUID()}::uuid, ${deps.account.orgId}, ${ws}, ${deps.account.clerkUserId}, ${a.requestId}, 'meta_ads', ${accountId}, ${JSON.stringify({ ...settings, scope })}::jsonb, ${JSON.stringify(proposal)}::jsonb)
      ON CONFLICT (org_id, workspace_id, created_by, request_id) WHERE request_id IS NOT NULL DO UPDATE SET request_id = EXCLUDED.request_id RETURNING *` as Row[];
    let schedule = await scheduleOf(deps, accountId);
    if (a.weekly) schedule = await saveSchedule(deps, accountId, settings, scope, a.weekly) as never;
    else if (a.weekly === null) { await deps.sql`DELETE FROM ad_rotation_schedules WHERE org_id = ${deps.account.orgId} AND workspace_id = ${ws} AND platform = 'meta_ads' AND account_id = ${accountId}`; schedule = null; }
    return view(row, { schedule });
  }
  if (name === "apply_ad_rotation") return apply(deps, rotationSchemas.apply_ad_rotation.parse(raw));
  if (name === "get_ad_rotation") {
    const a = rotationSchemas.get_ad_rotation.parse(raw ?? {});
    if (!a.rotation_id && !a.account_id) throw new RotationError("ROTATION_REQUIRED", "Name the rotation_id, or the account_id whose latest rotation to open.");
    const [row] = a.rotation_id
      ? await deps.sql`SELECT * FROM ad_rotations WHERE id = ${a.rotation_id}::uuid AND org_id = ${deps.account.orgId} AND workspace_id = ${ws}` as Row[]
      : await deps.sql`SELECT * FROM ad_rotations WHERE org_id = ${deps.account.orgId} AND workspace_id = ${ws} AND account_id = ${act(a.account_id!)} ORDER BY created_at DESC LIMIT 1` as Row[];
    if (a.rotation_id && !row) throw new RotationError("ROTATION_NOT_FOUND", "This rotation proposal does not exist in this workspace.");
    const accountId = row ? String(row.account_id) : act(a.account_id!);
    const archived = a.archived_limit ? await deps.sql`SELECT ad_id, adset_id, campaign_id, name, snapshot, metrics, state, error, archived_at, rotation_id FROM ad_rotation_archive
      WHERE org_id = ${deps.account.orgId} AND workspace_id = ${ws} AND account_id = ${accountId} ORDER BY archived_at DESC LIMIT ${a.archived_limit}` as Row[] : [];
    const out = { schedule: await scheduleOf(deps, accountId), archived: archived.map(r => ({ adId: r.ad_id, adSetId: r.adset_id, campaignId: r.campaign_id, name: r.name, state: r.state, ...(r.error ? { error: r.error } : {}), archivedAt: new Date(String(r.archived_at)).toISOString(), rotationId: String(r.rotation_id), snapshot: r.snapshot, metrics: r.metrics })) };
    return row ? view(row, out) : { kind: "ad_rotation" as const, account_id: accountId, state: "none", ...out, nextAction: "No rotation was prepared for this account yet: prepare_ad_rotation reads its ad sets." };
  }
  throw new RotationError("UNKNOWN_TOOL", `Unknown rotation tool ${name}.`);
}
export function rotationError(error: unknown) {
  if (error instanceof RotationError) return { error: { code: error.code, message: error.message, ...error.extra } };
  if (error instanceof z.ZodError) return { error: { code: "INVALID_REQUEST", message: error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join(" ") } };
  return { error: { code: "ROTATION_FAILED", message: (error instanceof Error ? error.message : String(error)).slice(0, 600) } };
}

export async function sweepRotations(sql: Sql, principal: (row: Row) => Promise<RotationDeps | null>, now = Date.now(), max = 4) {
  if (!(await ensureRotationSchema(sql))) return { prepared: 0, failed: 0 };
  const due = await sql`SELECT * FROM ad_rotation_schedules WHERE next_run_at <= ${new Date(now).toISOString()}::timestamptz ORDER BY next_run_at LIMIT ${max}` as Row[];
  let prepared = 0, failed = 0;
  for (const s of due) {
    const next = new Date(nextRun(Number(s.weekday), Number(s.hour), String(s.timezone), now)).toISOString();
    const claimed = await sql`UPDATE ad_rotation_schedules SET next_run_at = ${next}::timestamptz, last_run_at = now() WHERE org_id = ${s.org_id} AND workspace_id = ${s.workspace_id} AND platform = ${s.platform} AND account_id = ${s.account_id} AND next_run_at = ${s.next_run_at} RETURNING org_id` as Row[];
    if (!claimed.length) continue;
    try {
      const deps = await principal(s);
      if (!deps) throw new RotationError("WORKSPACE_FORBIDDEN", "The workspace or its account is no longer available.");
      const { scope, ...settings } = s.settings as RotationSettings & { scope?: Row };
      const proposal = await buildProposal({ ...deps, now }, String(s.account_id), (scope ?? {}) as never, { ...DEFAULT_SETTINGS, ...settings });
      const rotationId = crypto.randomUUID();
      await sql`INSERT INTO ad_rotations (id, org_id, workspace_id, created_by, platform, account_id, settings, proposal) VALUES (${rotationId}::uuid, ${s.org_id}, ${s.workspace_id}, ${s.created_by}, 'meta_ads', ${s.account_id}, ${JSON.stringify(s.settings)}::jsonb, ${JSON.stringify(proposal)}::jsonb)`;
      await sql`UPDATE ad_rotation_schedules SET last_rotation_id = ${rotationId}::uuid, last_error = NULL WHERE org_id = ${s.org_id} AND workspace_id = ${s.workspace_id} AND platform = ${s.platform} AND account_id = ${s.account_id}`;
      prepared++;
    } catch (error) {
      failed++;
      await sql`UPDATE ad_rotation_schedules SET last_error = ${(error instanceof Error ? error.message : String(error)).slice(0, 400)} WHERE org_id = ${s.org_id} AND workspace_id = ${s.workspace_id} AND platform = ${s.platform} AND account_id = ${s.account_id}`;
    }
  }
  return { prepared, failed };
}
