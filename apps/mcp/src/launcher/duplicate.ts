import { z } from "zod";
import { nativePayload, type ExecuteTool } from "./engine";
import type { LaunchPlan, Step, Target } from "./schema";
import { modelSchema } from "../tiktok-writes";
import { TIKTOK_LEGACY_CUTOFF, legacyFlowClosed } from "../tiktok-legacy-flow";
import { OPENAI_ADS_DEFINITIONS, openaiAdsWriteBidding } from "@get-mcp-ads/db/openai-ads";
import { REDDIT_SCHEMA, validateNative } from "../sources/reddit_ads/validation";
import { toMinorUnits } from "../money";

export type DuplicateRequest = {
  platform: "meta_ads" | "tiktok_ads" | "google_ads" | "snapchat_ads" | "x_ads" | "pinterest_ads" | "openai_ads" | "bing_ads" | "reddit_ads";
  accountId: string;
  level?: "campaign" | "adset" | "ad";
  campaignId: string;
  name?: string;
  adSetIds?: string[];
  adIds?: string[];
  intoCampaignId?: string;
  intoAdSetId?: string;
  includeAds: boolean;
  intoRef?: unknown;
  overrides?: { start?: string; end?: string | null; dailyBudget?: number; lifetimeBudget?: number; budgetOn?: "campaign" | "adsets" };
};
export type CopyLevel = NonNullable<DuplicateRequest["level"]>;
export function copyRequest(request: DuplicateRequest): DuplicateRequest & { level: CopyLevel } {
  const level = request.level ?? "campaign";
  const one = (ids: string[] | undefined) => (ids?.length ?? 0) === 1;
  if (level === "campaign") {
    if (!request.name) throw new Error("A campaign copy needs the name of the new campaign. Nothing was prepared.");
    if (request.adIds?.length || request.intoCampaignId || request.intoAdSetId || request.intoRef !== undefined) throw new Error("A campaign copy creates its own campaign: adIds, intoCampaignId, intoAdSetId and intoRef belong to the adset and ad levels. Nothing was prepared.");
  } else if (level === "adset") {
    if (!request.adSetIds?.length) throw new Error("An ad set copy needs adSetIds, the ad sets of campaignId to copy. Nothing was prepared.");
    if (request.adIds?.length || request.intoAdSetId) throw new Error("adIds and intoAdSetId belong to the ad level. Nothing was prepared.");
    if (request.name && !one(request.adSetIds)) throw new Error("A name renames one copied ad set: copy one ad set, or omit the name to keep each source name. Nothing was prepared.");
  } else {
    if (!one(request.adSetIds) || !request.adIds?.length) throw new Error("An ad copy needs the one ad set holding the ads (adSetIds) and the ads to copy (adIds). Nothing was prepared.");
    if (request.intoCampaignId) throw new Error("intoCampaignId belongs to the adset level; ads go into intoAdSetId. Nothing was prepared.");
    if (request.name && !one(request.adIds)) throw new Error("A name renames one copied ad: copy one ad, or omit the name to keep each source name. Nothing was prepared.");
  }
  return { ...request, level };
}
export const copyTitle = (r: DuplicateRequest & { level: CopyLevel }, sourceName: string) =>
  r.level === "campaign" ? r.name! : r.level === "adset" ? `Copy of ${r.adSetIds!.length === 1 ? r.name ?? `ad set ${r.adSetIds![0]}` : `${r.adSetIds!.length} ad sets`} from ${sourceName}` : `Copy of ${r.adIds!.length === 1 ? r.name ?? `ad ${r.adIds![0]}` : `${r.adIds!.length} ads`} from ${sourceName}`;
type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.filter((x): x is Row => Boolean(x) && typeof x === "object") : [];
const obj = (v: unknown): Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {};

async function metaPages(call: ExecuteTool, tool: string, args: Row, maxPages = 20): Promise<Row[]> {
  const out: Row[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = nativePayload(await call(tool, { ...args, limit: 100, ...(cursor ? { cursor } : {}) }));
    out.push(...rows(result.data));
    const next = obj(obj(result.paging).cursors).after;
    if (!obj(result.paging).next || typeof next !== "string" || next === cursor) return out;
    cursor = next;
  }
  throw new Error(`${tool} returned more than ${maxPages * 100} objects. Copy fewer ad sets at a time with adSetIds.`);
}

function metaFormat(creative: Row): Target["formats"][number] {
  const story = obj(creative.object_story_spec);
  if (typeof creative.object_story_id === "string" || typeof creative.effective_object_story_id === "string" && !Object.keys(story).length && !creative.asset_feed_spec) return "existing_post";
  if (creative.asset_feed_spec) return "flexible";
  if (story.video_data) return "video";
  if (rows(obj(story.link_data).child_attachments).length) return "carousel";
  return "image";
}

async function metaMissing(call: ExecuteTool, id: string, accountId: string) {
  const status = await call("meta_get_campaign_structure", { campaignId: id }).then(r => String(obj(nativePayload(r).campaign).effective_status ?? obj(nativePayload(r).campaign).status ?? ""), () => "");
  if (/^(ARCHIVED|DELETED)$/.test(status)) return `Campaign ${id} is ${status.toLowerCase()} in Meta, and an ${status.toLowerCase()} campaign cannot be copied. Unarchive it in Ads Manager or name a live campaign. Nothing was prepared.`;
  return `Campaign ${id} is not in the selected Meta account ${accountId}. Nothing was prepared.`;
}

const ref = (step: string, path: string) => ({ $ref: `${step}#${path}`, sample: "1" });

export async function metaDuplicatePlan(input: DuplicateRequest, call: ExecuteTool): Promise<LaunchPlan> {
  const request = copyRequest(input);
  const { accountId, campaignId, level } = request;
  const campaigns = await metaPages(call, "meta_get_campaigns", { adAccountId: accountId });
  const campaign = campaigns.find(c => String(c.id) === campaignId);
  if (!campaign) throw new Error(await metaMissing(call, campaignId, accountId));
  if (request.intoCampaignId && !campaigns.some(c => String(c.id) === request.intoCampaignId)) throw new Error(await metaMissing(call, request.intoCampaignId, accountId));
  const account = nativePayload(await call("meta_get_account_details", { adAccountId: accountId }));
  const currency = typeof account.currency === "string" ? account.currency : "";
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Meta did not return the account currency. Nothing was prepared.");

  const adSets = (await metaPages(call, "meta_get_adsets", { adAccountId: accountId, campaignId }))
    .filter(s => !["DELETED", "ARCHIVED"].includes(String(s.status)));
  const wanted = request.adSetIds ? new Set(request.adSetIds) : undefined;
  if (wanted) {
    const missing = [...wanted].filter(id => !adSets.some(s => String(s.id) === id));
    if (missing.length) throw new Error(`Ad sets ${missing.join(", ")} are not in campaign ${campaignId}. Nothing was prepared.`);
  }
  const chosen = adSets.filter(s => !wanted || wanted.has(String(s.id)));
  if (!chosen.length) throw new Error(`Campaign ${campaignId} has no ad set to copy.`);
  const liveAds = async (adSetId: string) => (await metaPages(call, "meta_get_ads", { adAccountId: accountId, adSetId }))
    .filter(a => !["DELETED", "ARCHIVED"].includes(String(a.status)));

  const steps: Step[] = [];
  const formats = new Set<Target["formats"][number]>();
  let adCount = 0;
  if (level === "ad") {
    const source = String(chosen[0].id), into: unknown = request.intoRef ?? request.intoAdSetId ?? source;
    if (request.intoRef === undefined && into !== source) await call("meta_get_adset_configuration", { adAccountId: accountId, adSetId: into });
    const ads = await liveAds(source);
    const missing = request.adIds!.filter(id => !ads.some(a => String(a.id) === id));
    if (missing.length) throw new Error(`Ads ${missing.join(", ")} are not in ad set ${source}. Nothing was prepared.`);
    for (const [j, id] of request.adIds!.entries()) {
      const ad = ads.find(a => String(a.id) === id)!;
      formats.add(metaFormat(obj(ad.creative)));
      adCount++;
      steps.push({ id: `ad_${j + 1}`, label: `Copy ad ${String(ad.name ?? id)}`, tool: "meta_copy_ad", phase: "build", arguments: { adId: id, adSetId: into, keepName: true } });
    }
    if (request.name) steps.push({ id: "ad_1_name", label: `Name the copy ${request.name}`, tool: "meta_rename_ad", phase: "build", arguments: { adId: ref("ad_1", "/result/copied_ad_id"), name: request.name } });
  } else {
    let parent: unknown = request.intoRef ?? request.intoCampaignId ?? campaignId;
    const o = request.overrides, budget = o?.dailyBudget != null ? { dailyBudget: o.dailyBudget } : o?.lifetimeBudget != null ? { lifetimeBudget: o.lifetimeBudget } : null;
    const onCampaign = level === "campaign" && o?.budgetOn === "campaign";
    const share = (b: { dailyBudget?: number; lifetimeBudget?: number }) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Math.floor(v! * 100 / chosen.length) / 100]));
    if (level === "campaign") {
      steps.push(
        { id: "campaign", label: `Copy campaign ${String(campaign.name ?? campaignId)}`, tool: "meta_copy_campaign", phase: "build", arguments: { campaignId, keepName: true } },
        { id: "campaign_name", label: `Name the copy ${request.name}`, tool: "meta_rename_campaign", phase: "build", arguments: { campaignId: ref("campaign", "/result/copied_campaign_id"), name: request.name } },
      );
      if (budget && onCampaign) steps.push({ id: "campaign_budget", label: `Budget of ${request.name}`, tool: "meta_update_campaign_budget", phase: "build", arguments: { campaignId: ref("campaign", "/result/copied_campaign_id"), currency, ...budget } });
      parent = ref("campaign", "/result/copied_campaign_id");
    }
    for (const [i, adSet] of chosen.entries()) {
      const setStep = `adset_${i + 1}`;
      steps.push({ id: setStep, label: `Copy ad set ${String(adSet.name ?? adSet.id)}`, tool: "meta_duplicate_adset", phase: "build",
        arguments: { adSetId: String(adSet.id), campaignId: parent, keepName: true, recreateIfRefused: true, ...(o?.start ? { startTime: o.start } : {}), ...(o?.end ? { endTime: o.end } : {}) } });
      if (level === "adset" && request.name) steps.push({ id: `${setStep}_name`, label: `Name the copy ${request.name}`, tool: "meta_rename_adset", phase: "build", arguments: { adSetId: ref(setStep, "/result/copied_adset_id"), name: request.name } });
      if (budget && !onCampaign) steps.push({ id: `${setStep}_budget`, label: `Budget of ${String(adSet.name ?? adSet.id)}`, tool: "meta_update_adset_budget", phase: "build", arguments: { adSetId: ref(setStep, "/result/copied_adset_id"), currency, ...share(budget) } });
      if (!request.includeAds) continue;
      for (const [j, ad] of (await liveAds(String(adSet.id))).entries()) {
        formats.add(metaFormat(obj(ad.creative)));
        adCount++;
        steps.push({ id: `ad_${i + 1}_${j + 1}`, label: `Copy ad ${String(ad.name ?? ad.id)}`, tool: "meta_copy_ad", phase: "build",
          arguments: { adId: String(ad.id), adSetId: ref(setStep, "/result/copied_adset_id"), keepName: true } });
      }
    }
  }
  if (steps.length > 1200) throw new Error(`This copy needs ${steps.length} steps; the Launcher runs at most 1200 per account. Copy fewer ad sets at a time with adSetIds.`);
  const sourceName = `Meta campaign ${String(campaign.name ?? campaignId)} (${campaignId})`;
  const what = level === "ad" ? `${adCount} ad${adCount === 1 ? "" : "s"} of ad set ${String(chosen[0].name ?? chosen[0].id)}, into ${request.intoRef !== undefined ? "an ad set of this proposal" : request.intoAdSetId ? `ad set ${request.intoAdSetId}` : "the same ad set"}`
    : `${chosen.length} ad set${chosen.length > 1 ? "s" : ""}${request.includeAds ? ` and ${adCount} ad${adCount === 1 ? "" : "s"}` : ", without their ads"}${level === "adset" ? `, into ${request.intoRef !== undefined ? "a campaign of this proposal" : request.intoCampaignId ? `campaign ${request.intoCampaignId}` : "the same campaign"}` : ""}`;
  return {
    title: copyTitle(request, String(campaign.name ?? campaignId)),
    brief: `Copy of ${sourceName}: ${what}, with their native settings and creatives. Everything is created paused.`,
    intent: "create",
    activate: false,
    assets: [],
    targets: [{ id: "meta", platform: "meta_ads", accountId, currency, formats: formats.size ? [...formats] : ["image"], steps }],
  };
}

export type StudyAdsRequest = { accountId: string; studyId: string; adIds: string[]; cellIds?: string[]; skipSourceAdSet: boolean };
export async function metaStudyAdsPlan(input: StudyAdsRequest, call: ExecuteTool): Promise<LaunchPlan> {
  const { accountId, studyId } = input;
  const read = (cellEntityType: "campaigns" | "adsets") => call("meta_interpret_experiment_results", { studyId, includeCellEntities: true, cellEntityType }).then(r => { const out = nativePayload(r); return obj(rows(obj(out.result ?? out).studies)[0]); });
  const study = await read("campaigns");
  if (!study.id) throw new Error(`Study ${studyId} cannot be read with this connection. Nothing was prepared.`);
  const cells = rows(study.cells).filter(c => !input.cellIds || input.cellIds.includes(String(c.id)));
  const unknownCells = (input.cellIds ?? []).filter(id => !rows(study.cells).some(c => String(c.id) === id));
  if (unknownCells.length) throw new Error(`Cells ${unknownCells.join(", ")} are not cells of study ${studyId}. Nothing was prepared.`);
  if (/^(SPLIT_TEST_V2)$/.test(String(study.type))) throw new Error(`Study ${studyId} is a creative test, which compares one ad per cell: adding ads would change what it measures. Nothing was prepared.`);
  const ended = Date.parse(String(study.end_time ?? ""));
  if (Number.isFinite(ended) && ended < Date.now()) throw new Error(`Study ${studyId} ended on ${String(study.end_time).slice(0, 10)}: there is no study in progress to add ads to. Nothing was prepared.`);
  const byCampaign = obj(study.cell_entities);
  const bySet = cells.some(c => !rows(byCampaign[String(c.id)]).length) ? obj((await read("adsets")).cell_entities) : {};
  const campaigns = new Set((await metaPages(call, "meta_get_campaigns", { adAccountId: accountId })).map(c => String(c.id)));
  const account = nativePayload(await call("meta_get_account_details", { adAccountId: accountId }));
  const currency = typeof account.currency === "string" ? account.currency : "";
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Meta did not return the account currency. Nothing was prepared.");
  const targets: { cell: Row; adSet: Row }[] = [];
  for (const cell of cells) {
    const inCampaigns = rows(byCampaign[String(cell.id)]), inSets = rows(bySet[String(cell.id)]);
    if (inCampaigns.length) for (const c of inCampaigns) {
      if (!campaigns.has(String(c.id))) throw new Error(`Campaign ${String(c.id)} of cell ${String(cell.name ?? cell.id)} is not in the selected account ${accountId}. Nothing was prepared.`);
      for (const adSet of (await metaPages(call, "meta_get_adsets", { adAccountId: accountId, campaignId: String(c.id) })).filter(s => !["DELETED", "ARCHIVED"].includes(String(s.status)))) targets.push({ cell, adSet });
    } else for (const s of inSets) {
      const sets = (await metaPages(call, "meta_get_adsets", { adAccountId: accountId, campaignId: String(s.campaign_id ?? "") }).catch(() => [] as Row[]));
      const live = sets.find(x => String(x.id) === String(s.id));
      if (!live || !campaigns.has(String(live.campaign_id))) throw new Error(`Ad set ${String(s.id)} of cell ${String(cell.name ?? cell.id)} is not a live ad set of the selected account ${accountId}. Nothing was prepared.`);
      targets.push({ cell, adSet: live });
    }
  }
  if (!targets.length) throw new Error(`Study ${studyId} has no live ad set in the chosen cells. Nothing was prepared.`);
  const ads = (await metaPages(call, "meta_get_ads", { adAccountId: accountId }, 60)).filter(a => !["DELETED", "ARCHIVED"].includes(String(a.status)));
  const sources = input.adIds.map(id => ads.find(a => String(a.id) === id));
  const missing = input.adIds.filter((id, i) => !sources[i]);
  if (missing.length) throw new Error(`Ads ${missing.join(", ")} are not live ads of the selected account ${accountId}. Nothing was prepared.`);
  const steps: Step[] = [], formats = new Set<Target["formats"][number]>(), full: string[] = [];
  let n = 0;
  for (const { cell, adSet } of targets) {
    const into = sources.filter(a => !(input.skipSourceAdSet && String(a!.adset_id) === String(adSet.id)));
    const count = ads.filter(a => String(a.adset_id) === String(adSet.id)).length;
    if (count + into.length > 50) full.push(`${String(adSet.name ?? adSet.id)} (${count} ads + ${into.length})`);
    for (const ad of into) {
      formats.add(metaFormat(obj(ad!.creative)));
      steps.push({ id: `ad_${++n}`, label: `Copy ${String(ad!.name ?? ad!.id)} into ${String(adSet.name ?? adSet.id)} (cell ${String(cell.name ?? cell.id)})`, tool: "meta_copy_ad", phase: "build", arguments: { adId: String(ad!.id), adSetId: String(adSet.id), keepName: true } });
    }
  }
  if (full.length) throw new Error(`These ad sets would pass Meta's 50 ads: ${full.join(", ")}. Make room first with prepare_ad_rotation. Nothing was prepared.`);
  if (!steps.length) throw new Error("Every chosen ad is already in each ad set of these cells. Nothing was prepared.");
  if (steps.length > 1200) throw new Error(`This needs ${steps.length} copies; the Launcher runs at most 1200 per account. Add fewer ads or choose cells with cellIds.`);
  const into = new Set(steps.map(s => String(s.arguments.adSetId))), sets = into.size;
  const intoCells = new Set(targets.filter(t => into.has(String(t.adSet.id))).map(t => String(t.cell.id))).size;
  return {
    title: `Ads into study ${String(study.name ?? studyId)}`.slice(0, 200),
    brief: `${steps.length} cop${steps.length > 1 ? "ies" : "y"} of ${input.adIds.length} ad${input.adIds.length > 1 ? "s" : ""}, into ${sets} ad set${sets > 1 ? "s" : ""} of ${intoCells} cell${intoCells > 1 ? "s" : ""} of Meta study ${String(study.name ?? studyId)} (${studyId}), with their native settings and creatives. The copies are created paused; the study and its campaigns are unchanged.`,
    intent: "create", activate: false, assets: [],
    targets: [{ id: "meta", platform: "meta_ads", accountId, currency, formats: formats.size ? [...formats] : ["image"], steps }],
  };
}

export function project(schema: z.ZodTypeAny, value: unknown): unknown {
  if (value === null || value === undefined || value === "") return undefined;
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable || schema instanceof z.ZodDefault) return project(schema.unwrap() as z.ZodTypeAny, value);
  if (schema instanceof z.ZodPipe) return project((schema.in instanceof z.ZodTransform ? schema.out : schema.in) as z.ZodTypeAny, value);
  if (schema instanceof z.ZodObject) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const out: Row = {};
    for (const [key, field] of Object.entries(schema.shape as Record<string, z.ZodTypeAny>)) {
      const projected = project(field, (value as Row)[key]);
      if (projected !== undefined) out[key] = projected;
    }
    return Object.keys(out).length ? out : undefined;
  }
  if (schema instanceof z.ZodArray) {
    if (!Array.isArray(value)) return undefined;
    const items = value.map(v => project(schema.element as z.ZodTypeAny, v)).filter(v => v !== undefined);
    return items.length ? items : undefined;
  }
  if (schema instanceof z.ZodString) return typeof value === "string" ? value : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : undefined;
  if (schema instanceof z.ZodNumber) return typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : undefined;
  if (schema instanceof z.ZodBoolean) return typeof value === "boolean" ? value : undefined;
  if (schema instanceof z.ZodEnum) return (schema.options as unknown[]).includes(value) ? value : undefined;
  if (schema instanceof z.ZodRecord) return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  return undefined;
}

async function tiktokPages(call: ExecuteTool, endpoint: string, parameters: Row, maxPages = 20): Promise<Row[]> {
  const out: Row[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const result = nativePayload(await call("tiktok_get_read_endpoint", { endpoint, parameters: { ...parameters, page, page_size: 100 } }));
    let data = obj(result.data);
    if (!Array.isArray(data.list) && obj(data.data).list) data = obj(data.data);
    out.push(...rows(data.list));
    const info = obj(data.page_info);
    if (!rows(data.list).length || Number(info.total_page ?? 1) <= page) return out;
  }
  throw new Error(`${endpoint} returned more than ${maxPages * 100} objects. Copy fewer ad groups at a time with adSetIds.`);
}

const tiktokTime = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const tiktokMs = (v: unknown) => typeof v === "string" && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v) ? Date.parse(v.replace(" ", "T") + "Z") : NaN;
const smartRequestId = () => String(BigInt("0x" + crypto.randomUUID().replace(/-/g, "").slice(0, 15)) + 1n);
const deleted = (row: Row) => /DELETE/.test(String(row.secondary_status ?? row.operation_status ?? row.status ?? ""));

export function tiktokDefaults(value: unknown, campaign: boolean): unknown {
  if (Array.isArray(value)) return value.map(v => tiktokDefaults(v, false));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([k, v]) => !(v === 0 || v === "0" || v === "UNSET" || campaign && v === false && k !== "budget_optimize_on"))
    .map(([k, v]) => [k, tiktokDefaults(v, false)]));
}

function rebuildOverrides(request: DuplicateRequest & { level: CopyLevel }): { start?: number; end?: number | null; budget?: { amount: number; lifetime: boolean; onCampaign: boolean } } {
  if (request.intoRef !== undefined && (request.level === "campaign" || request.intoCampaignId || request.intoAdSetId)) throw new Error("intoRef replaces intoCampaignId or intoAdSetId, at the adset and ad levels only. Nothing was prepared.");
  const o = request.overrides ?? {};
  if (request.level === "ad") return {};
  const date = (key: "start" | "end") => {
    const v = o[key], ms = typeof v === "string" ? Date.parse(v) : NaN;
    if (typeof v !== "string") return undefined;
    if (!/T\d\d:\d\d.*(Z|[+-]\d\d:?\d\d)$/.test(v) || !Number.isFinite(ms)) throw new Error(`overrides.${key} must be an ISO 8601 date with its offset. Nothing was prepared.`);
    return ms;
  };
  const start = date("start"), end = o.end === null ? null : date("end");
  if (start !== undefined && typeof end === "number" && end <= start) throw new Error("overrides.end must follow overrides.start. Nothing was prepared.");
  if (o.dailyBudget != null && o.lifetimeBudget != null) throw new Error("Give the copies a daily or a lifetime budget, not both. Nothing was prepared.");
  const amount = o.dailyBudget ?? o.lifetimeBudget;
  if (amount == null) return { start, end };
  if (!(Number.isFinite(amount) && amount > 0)) throw new Error("The copies' budget must be a positive amount. Nothing was prepared.");
  return { start, end, budget: { amount, lifetime: o.lifetimeBudget != null, onCampaign: request.level === "campaign" && o.budgetOn === "campaign" } };
}
function rebuildShare(amount: number, n: number) {
  const share = Math.floor(Math.round(amount * 100) / n) / 100;
  if (!(share > 0)) throw new Error(`A budget of ${amount} split over ${n} copies leaves less than a cent each. Nothing was prepared.`);
  return share;
}

export async function tiktokDuplicatePlan(input: DuplicateRequest, call: ExecuteTool, now = Date.now()): Promise<LaunchPlan> {
  const request = copyRequest(input), plan = rebuildOverrides(request);
  const { accountId: advertiserId, campaignId, level } = request;
  const filter = (key: string, ids: string[]) => ({ advertiser_id: advertiserId, filtering: { [key]: ids, primary_status: "STATUS_ALL" } });
  const read = async (kind: "campaign" | "adgroup", id: string) => {
    const find = async (endpoint: string) => (await tiktokPages(call, endpoint, filter(`${kind}_ids`, [id]), 1)).find(r => String(r[`${kind}_id`]) === id);
    const smartRow = await find(`smart_plus/${kind}/get`), row = smartRow ?? await find(`${kind}/get`);
    return row && (row.advertiser_id === undefined || String(row.advertiser_id) === advertiserId) ? { row, smart: Boolean(smartRow) } : undefined;
  };
  const source = await read("campaign", campaignId);
  if (!source) throw new Error(`Campaign ${campaignId} is not in the selected TikTok advertiser ${advertiserId}. Nothing was prepared.`);
  const { row: campaign, smart } = source;
  if (!smart && legacyFlowClosed(campaign)) throw new Error(`Campaign ${campaignId} is a classic ${String(campaign.objective_type)} campaign, and since ${TIKTOK_LEGACY_CUTOFF} TikTok no longer creates classic campaigns of this objective outside Search, nor ad groups or ads under them. Rebuild it as upgraded Smart+ (tiktok_create_smart_plus_campaign, tiktok_create_smart_plus_adgroup, tiktok_create_smart_plus_ad) in prepare_campaign_launch. Nothing was prepared.`);
  const info = (await tiktokPages(call, "advertiser/info", { advertiser_ids: [advertiserId], fields: ["advertiser_id", "currency"] }, 1)).find(a => String(a.advertiser_id) === advertiserId);
  const currency = typeof info?.currency === "string" ? info.currency : "";
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("TikTok did not return the advertiser currency. Nothing was prepared.");
  const catalog = (c: Row) => c.campaign_product_source === "CATALOG" || c.catalog_enabled === true;
  if (catalog(campaign)) throw new Error("This campaign promotes a product catalog. Catalog campaigns are not copied; prepare them from the catalog instead.");

  const prefix = smart ? "smart_plus/" : "";
  const groups = (await tiktokPages(call, `${prefix}adgroup/get`, filter("campaign_ids", [campaignId]))).filter(g => !deleted(g));
  const wanted = request.adSetIds ? new Set(request.adSetIds) : undefined;
  if (wanted) {
    const missing = [...wanted].filter(id => !groups.some(g => String(g.adgroup_id) === id));
    if (missing.length) throw new Error(`Ad groups ${missing.join(", ")} are not in campaign ${campaignId}. Nothing was prepared.`);
  }
  const chosen = groups.filter(g => !wanted || wanted.has(String(g.adgroup_id)));
  if (!chosen.length) throw new Error(`Campaign ${campaignId} has no ad group to copy.`);

  const model = (level: string) => modelSchema(`${smart ? "SmartPlus" : ""}${level}CreateBody`);
  const configuration = (level: string, row: Row) => {
    const p = obj(tiktokDefaults(project(model(level), row), level === "Campaign"));
    for (const key of ["advertiser_id", "operation_status", "request_id", "campaign_id", "adgroup_id"]) delete p[key];
    if (!(Number(p.budget) > 0)) delete p.budget;
    if (smart && level !== "Ad") p.request_id = smartRequestId();
    return p;
  };
  const objective = (c: Row) => ["objective_type", "sales_destination", "app_promotion_type"].map(k => c[k]).filter(v => v != null && v !== "").join(" ");
  const fits = (what: string, kind: boolean, parent: Row) => {
    if (kind !== smart) throw new Error(`${what} is ${kind ? "Smart+" : "classic"} and the copies are ${smart ? "Smart+" : "classic"}: TikTok creates them only under a parent of the same kind. Nothing was prepared.`);
    if (objective(parent) !== objective(campaign)) throw new Error(`${what} has the objective ${objective(parent)}, the copies ${objective(campaign)}: their goals and destinations belong to their objective. Nothing was prepared.`);
    if (catalog(parent)) throw new Error(`${what} promotes a product catalog, and catalog ad groups and ads are not copied. Nothing was prepared.`);
  };

  const steps: Step[] = [];
  const formats = new Set<Target["formats"][number]>();
  const skipped: string[] = [];
  let adCount = 0;
  const adsOf = async (adgroupId: string) => (await tiktokPages(call, `${prefix}ad/get`, filter("adgroup_ids", [adgroupId]))).filter(a => !deleted(a));
  const adStep = (ad: Row, id: string, adgroupId: unknown, rename?: string) => {
    const name = String(ad.ad_name ?? ad.smart_plus_ad_id ?? ad.ad_id);
    const smartCatalog = obj(ad.ad_configuration).product_info_enabled === "CATALOG" || obj(ad.ad_configuration).catalog_creative_toggle === true
      || rows(ad.creative_list).some(c => /CATALOG|DPA/.test(String(obj(c.creative_info).ad_format ?? "")));
    if (ad.catalog_id || ad.product_set_id || smartCatalog || /CATALOG|DPA/.test(String(ad.ad_format ?? ad.creative_type ?? ""))) { skipped.push(name); return; }
    const step = { id, label: `Create ad ${rename ?? name}`, phase: "build" as const };
    if (smart) {
      const adConfig = configuration("Ad", ad);
      const enhancements = obj(ad.ad_configuration).creative_auto_enhancement_strategy_list;
      if (Array.isArray(enhancements) && !enhancements.length) adConfig.ad_configuration = { ...obj(adConfig.ad_configuration), creative_auto_enhancement_strategy_list: [] };
      if (rename) adConfig.ad_name = rename;
      steps.push({ ...step, tool: "tiktok_create_smart_plus_ad", arguments: { configuration: { ...adConfig, adgroup_id: adgroupId } } });
      formats.add("flexible");
    } else {
      const creative = obj(tiktokDefaults(project((modelSchema("AdCreateBody").shape.creatives as z.ZodArray<z.ZodTypeAny>).element, ad), false));
      delete creative.operation_status;
      if (rename) creative.ad_name = rename;
      steps.push({ ...step, tool: "tiktok_create_ads", arguments: { configuration: { adgroup_id: adgroupId, creatives: [creative] } } });
      formats.add(creative.tiktok_item_id ? "existing_post" : creative.ad_format === "CAROUSEL_ADS" ? "carousel" : creative.ad_format === "SINGLE_IMAGE" ? "image" : "video");
    }
    adCount++;
  };

  if (level === "ad") {
    const group = chosen[0], groupId = String(group.adgroup_id), parent: unknown = request.intoRef ?? request.intoAdSetId ?? groupId;
    if (request.intoRef === undefined && parent !== groupId) {
      const target = await read("adgroup", String(parent)), owner = target && await read("campaign", String(target.row.campaign_id));
      if (!target || !owner) throw new Error(`Ad group ${parent} is not in the selected TikTok advertiser ${advertiserId}. Nothing was prepared.`);
      fits(`Ad group ${parent}`, target.smart, owner.row);
      if (target.row.promotion_type && group.promotion_type && target.row.promotion_type !== group.promotion_type) throw new Error(`Ad group ${parent} promotes ${String(target.row.promotion_type)} and the ads' own ad group ${String(group.promotion_type)}: an ad's destination follows its ad group. Nothing was prepared.`);
    }
    const ads = await adsOf(groupId), adId = (a: Row) => String(smart ? a.smart_plus_ad_id : a.ad_id);
    const missing = request.adIds!.filter(id => !ads.some(a => adId(a) === id));
    if (missing.length) throw new Error(`Ads ${missing.join(", ")} are not in ad group ${groupId}. Nothing was prepared.`);
    request.adIds!.forEach((id, j) => adStep(ads.find(a => adId(a) === id)!, `ad_${j + 1}`, parent, request.name));
    if (!steps.length) throw new Error(`Ads ${request.adIds!.join(", ")} promote a product catalog. Catalog ads are not copied. Nothing was prepared.`);
  } else {
    const parent = level === "campaign" ? ref("campaign", "/result/campaign_id") : request.intoRef ?? request.intoCampaignId ?? campaignId;
    const receivingId = request.intoCampaignId ?? campaignId;
    let receiving: Row | undefined = level === "adset" && request.intoRef === undefined ? campaign : undefined;
    if (receiving && receivingId !== campaignId) {
      const target = await read("campaign", receivingId);
      if (!target) throw new Error(`Campaign ${receivingId} is not in the selected TikTok advertiser ${advertiserId}. Nothing was prepared.`);
      fits(`Campaign ${receivingId}`, target.smart, target.row);
      receiving = target.row;
    }
    const campaignConfig: Row = { ...configuration("Campaign", campaign), campaign_name: request.name };
    if (level === "campaign" && plan.budget) {
      const cbo = plan.budget.onCampaign;
      delete campaignConfig.budget;
      Object.assign(campaignConfig, { budget_optimize_on: cbo, budget_mode: !cbo ? "BUDGET_MODE_INFINITE" : plan.budget.lifetime ? "BUDGET_MODE_TOTAL" : smart ? "BUDGET_MODE_DYNAMIC_DAILY_BUDGET" : "BUDGET_MODE_DAY", ...(cbo ? { budget: plan.budget.amount } : {}) });
    }
    const per = plan.budget && !plan.budget.onCampaign ? rebuildShare(plan.budget.amount, chosen.length) : 0;
    const dated = plan.start !== undefined || plan.end !== undefined;
    const configs = chosen.map(group => {
      const g: Row = { ...configuration("Adgroup", group), campaign_id: parent };
      if (g.product_source === "CATALOG") delete g.product_source;
      delete g.catalog_id; delete g.catalog_authorized_bc_id;
      if (level === "adset" && request.name) g.adgroup_name = request.name;
      const name = String(g.adgroup_name ?? group.adgroup_id);
      let start = tiktokMs(g.schedule_start_time), end = tiktokMs(g.schedule_end_time);
      if (plan.start !== undefined) { if (plan.end === undefined && Number.isFinite(start)) end = plan.start + end - start; start = plan.start; }
      if (plan.end !== undefined) end = plan.end ?? NaN;
      const moved = Number.isFinite(start) && start < now + 15 * 60_000;
      if (moved) {
        const at = Math.ceil((now + 30 * 60_000) / 60_000) * 60_000;
        if (Number.isFinite(end)) end = at + Math.max(end - start, 24 * 3600_000);
        start = at;
      }
      if (moved || dated) {
        if (Number.isFinite(start)) g.schedule_start_time = tiktokTime(start);
        if (Number.isFinite(end)) g.schedule_end_time = tiktokTime(end); else if (dated) delete g.schedule_end_time;
      }
      if (dated) {
        if (Number.isFinite(start) && Number.isFinite(end) && end <= start) throw new Error(`overrides.end comes before the start of ad group ${name}. Nothing was prepared.`);
        g.schedule_type = Number.isFinite(end) ? "SCHEDULE_START_END" : "SCHEDULE_FROM_NOW";
      }
      if (plan.budget) {
        delete g.budget; delete g.budget_mode;
        if (plan.budget.onCampaign) { if (smart) g.budget_mode = "BUDGET_MODE_INFINITE"; }
        else Object.assign(g, { budget_mode: plan.budget.lifetime ? "BUDGET_MODE_TOTAL" : smart ? "BUDGET_MODE_DYNAMIC_DAILY_BUDGET" : "BUDGET_MODE_DAY", budget: per });
        if (g.budget_mode === "BUDGET_MODE_TOTAL") {
          if (!g.schedule_end_time) throw new Error(`A lifetime budget needs an end date, and ad group ${name} has none. Nothing was prepared.`);
          g.schedule_type = "SCHEDULE_START_END";
        }
      }
      return g;
    });
    if (receiving) {
      const cbo = receiving.budget_optimize_on === true;
      if (receiving.smart_plus_adgroup_mode === "SINGLE") throw new Error(`Campaign ${receivingId} is a Smart+ campaign of a single ad group and takes no other. Nothing was prepared.`);
      for (const g of configs) {
        const name = String(g.adgroup_name), own = Number(g.budget) > 0;
        if (cbo && own) throw new Error(`Campaign ${receivingId} spreads its own budget over its ad groups (budget optimization), where TikTok refuses an ad group budget, and ad group ${name} has one. Copy it into a campaign without budget optimization. Nothing was prepared.`);
        if (!cbo && !own) throw new Error(`Campaign ${receivingId} leaves the budget to its ad groups, and ad group ${name} has none of its own: it comes from a campaign with budget optimization. Copy it into such a campaign. Nothing was prepared.`);
        if (receiving.budget_mode === "BUDGET_MODE_DAY" && g.budget_mode === "BUDGET_MODE_TOTAL") throw new Error(`Campaign ${receivingId} has a daily budget, under which TikTok takes daily ad groups only, and ad group ${name} has a lifetime budget. Nothing was prepared.`);
      }
    }
    if (level === "campaign") steps.push({ id: "campaign", label: `Create campaign ${request.name}`, tool: smart ? "tiktok_create_smart_plus_campaign" : "tiktok_create_campaign_advanced", phase: "build", arguments: { currency, configuration: campaignConfig } });
    for (const [i, group] of chosen.entries()) {
      const groupStep = `adgroup_${i + 1}`;
      steps.push({ id: groupStep, label: `Create ad group ${String(configs[i].adgroup_name ?? group.adgroup_id)}`, tool: smart ? "tiktok_create_smart_plus_adgroup" : "tiktok_create_adgroup", phase: "build", arguments: { currency, configuration: configs[i] } });
      if (!request.includeAds) continue;
      for (const [j, ad] of (await adsOf(String(group.adgroup_id))).entries()) adStep(ad, `ad_${i + 1}_${j + 1}`, ref(groupStep, "/result/adgroup_id"));
    }
  }
  groupTikTokAds(steps);
  if (steps.length > 1200) throw new Error(`This copy needs ${steps.length} steps; the Launcher runs at most 1200 per account. Copy fewer ad groups at a time with adSetIds.`);
  const where = level === "ad" ? `, into ${request.intoRef !== undefined ? "an ad group of this proposal" : request.intoAdSetId && request.intoAdSetId !== String(chosen[0].adgroup_id) ? `ad group ${request.intoAdSetId}` : "the same ad group"}`
    : level === "adset" ? `, into ${request.intoRef !== undefined ? "a campaign of this proposal" : request.intoCampaignId && request.intoCampaignId !== campaignId ? `campaign ${request.intoCampaignId}` : "the same campaign"}` : "";
  const what = level === "ad" ? `${adCount} ad${adCount === 1 ? "" : "s"} of ad group ${String(chosen[0].adgroup_name ?? chosen[0].adgroup_id)}${where}`
    : `${chosen.length} ad group${chosen.length > 1 ? "s" : ""}${request.includeAds ? ` and ${adCount} ad${adCount === 1 ? "" : "s"}` : ", without their ads"}${where}`;
  const planned = [plan.start !== undefined || plan.end !== undefined ? "dates" : "", plan.budget ? "budget" : ""].filter(Boolean).join(" and ");
  return {
    title: copyTitle(request, String(campaign.campaign_name ?? campaignId)),
    brief: `Copy of TikTok ${smart ? "Smart+ " : ""}campaign ${String(campaign.campaign_name ?? campaignId)} (${campaignId}): ${what}, recreated from their own settings and creatives.${planned ? ` Their ${planned} come from the media plan.` : ""} Everything is created disabled.${level === "ad" ? "" : " Schedules already started begin 30 minutes after this proposal, with their duration kept."}${skipped.length ? ` Catalog ads not copied: ${skipped.join(", ")}.` : ""}`,
    intent: "create",
    activate: false,
    assets: [],
    targets: [{ id: "tiktok", platform: "tiktok_ads", accountId: advertiserId, currency, formats: formats.size ? [...formats] : ["video"], steps }],
  };
}

export function groupTikTokAds(steps: Step[]) {
  const grouped: Step[] = [];
  for (const step of steps) {
    const last = grouped[grouped.length - 1];
    const group = (s: Step | undefined) => s?.tool === "tiktok_create_ads" ? JSON.stringify((s.arguments.configuration as Row).adgroup_id) : null;
    const lastCreatives = last && group(last) !== null ? (last.arguments.configuration as Row).creatives as Row[] : [];
    if (last && group(step) !== null && group(step) === group(last) && lastCreatives.length < 20) {
      lastCreatives.push(...((step.arguments.configuration as Row).creatives as Row[]));
      last.label = `Create ${lastCreatives.length} ads`;
    } else grouped.push(group(step) !== null ? { ...step, arguments: { ...step.arguments, configuration: { ...(step.arguments.configuration as Row), creatives: [...((step.arguments.configuration as Row).creatives as Row[])] } } } : step);
  }
  steps.splice(0, steps.length, ...grouped);
}

const G_CAMPAIGN = ["name", "advertising_channel_type", "advertising_channel_sub_type", "bidding_strategy", "bidding_strategy_type", "manual_cpc.enhanced_cpc_enabled",
  "maximize_conversions.target_cpa_micros", "maximize_conversion_value.target_roas", "target_cpa.target_cpa_micros", "target_roas.target_roas", "target_spend.cpc_bid_ceiling_micros",
  "target_impression_share.location", "target_impression_share.location_fraction_micros", "target_impression_share.cpc_bid_ceiling_micros",
  "network_settings.target_google_search", "network_settings.target_search_network", "network_settings.target_content_network", "network_settings.target_partner_search_network",
  "network_settings.target_youtube", "network_settings.target_google_tv_network", "geo_target_type_setting.positive_geo_target_type", "geo_target_type_setting.negative_geo_target_type",
  "start_date_time", "end_date_time", "tracking_url_template", "final_url_suffix", "url_custom_parameters", "frequency_caps", "targeting_setting.target_restrictions",
  "audience_setting.use_audience_grouped", "contains_eu_political_advertising", "brand_guidelines_enabled", "optimization_goal_setting.optimization_goal_types",
  "demand_gen_campaign_settings.upgraded_targeting", "shopping_setting.merchant_id", "asset_automation_settings", "keyword_match_type", "ai_max_setting.enable_ai_max",
  "dynamic_search_ads_setting.domain_name", "dynamic_search_ads_setting.language_code"].map(f => "campaign." + f);
const G_BUDGET = ["name", "amount_micros", "delivery_method", "explicitly_shared", "period", "total_amount_micros"].map(f => "campaign_budget." + f);
const G_CRITERION_TYPES = ["location.geo_target_constant", "language.language_constant", "keyword.text", "keyword.match_type", "device.type", "ad_schedule.day_of_week", "ad_schedule.start_hour",
  "ad_schedule.start_minute", "ad_schedule.end_hour", "ad_schedule.end_minute", "age_range.type", "gender.type", "user_list.user_list", "placement.url", "topic.topic_constant",
  "user_interest.user_interest_category", "mobile_app_category.mobile_app_category_constant", "parental_status.type", "income_range.type", "youtube_channel.channel_id", "youtube_video.video_id"];
const G_CAMPAIGN_CRITERION = ["type", "negative", "bid_modifier", ...G_CRITERION_TYPES, "proximity.radius", "proximity.radius_units", "proximity.geo_point.longitude_in_micro_degrees",
  "proximity.geo_point.latitude_in_micro_degrees", "ip_block.ip_address", "content_label.type", "brand_list.shared_set"].map(f => "campaign_criterion." + f);
const G_AD_GROUP = ["name", "type", "cpc_bid_micros", "cpm_bid_micros", "cpv_bid_micros", "target_cpa_micros", "target_roas", "target_cpm_micros", "percent_cpc_bid_micros", "ad_rotation_mode",
  "tracking_url_template", "final_url_suffix", "url_custom_parameters", "targeting_setting.target_restrictions",
  ...["gmail", "discover", "display", "youtube_in_feed", "youtube_in_stream", "youtube_shorts"].map(c => "demand_gen_ad_group_settings.channel_controls.selected_channels." + c),
  "demand_gen_ad_group_settings.channel_controls.channel_strategy", "ai_max_ad_group_setting.disable_search_term_matching"].map(f => "ad_group." + f);
const G_AD_GROUP_CRITERION = ["type", "negative", "bid_modifier", "cpc_bid_micros", "cpm_bid_micros", "cpv_bid_micros", "percent_cpc_bid_micros", "final_urls", "final_mobile_urls",
  "tracking_url_template", "final_url_suffix", "url_custom_parameters", ...G_CRITERION_TYPES.filter(f => !/^(device|ad_schedule)\./.test(f)), "audience.audience",
  "custom_audience.custom_audience", "combined_audience.combined_audience", "webpage.criterion_name", "webpage.conditions"].map(f => "ad_group_criterion." + f);
const G_AD_TYPES: Record<string, string[]> = {
  responsive_search_ad: ["headlines", "descriptions", "path1", "path2"],
  expanded_dynamic_search_ad: ["description", "description2"],
  image_ad: ["image_asset.asset"],
  responsive_display_ad: ["marketing_images", "square_marketing_images", "logo_images", "square_logo_images", "headlines", "long_headline", "descriptions", "youtube_videos", "business_name",
    "main_color", "accent_color", "allow_flexible_color", "call_to_action_text", "price_prefix", "promo_text", "format_setting", "control_spec.enable_asset_enhancements", "control_spec.enable_autogen_video"],
  demand_gen_multi_asset_ad: ["marketing_images", "square_marketing_images", "portrait_marketing_images", "tall_portrait_marketing_images", "logo_images", "headlines", "descriptions", "business_name", "call_to_action_text"],
  demand_gen_video_responsive_ad: ["headlines", "long_headlines", "descriptions", "videos", "logo_images", "breadcrumb1", "breadcrumb2", "business_name", "call_to_actions"],
  demand_gen_carousel_ad: ["business_name", "logo_image", "headline", "description", "call_to_action_text", "carousel_cards"],
};
const G_AD = ["type", "name", "final_urls", "final_mobile_urls", "display_url", "tracking_url_template", "final_url_suffix", "url_custom_parameters",
  ...Object.entries(G_AD_TYPES).flatMap(([type, fields]) => fields.map(f => `${type}.${f}`))].map(f => "ad_group_ad.ad." + f);
const G_AD_FORMAT: Record<string, Target["formats"][number]> = { RESPONSIVE_SEARCH_AD: "text", EXPANDED_DYNAMIC_SEARCH_AD: "text", IMAGE_AD: "image", RESPONSIVE_DISPLAY_AD: "responsive", DEMAND_GEN_MULTI_ASSET_AD: "image", DEMAND_GEN_VIDEO_RESPONSIVE_AD: "video", DEMAND_GEN_CAROUSEL_AD: "carousel" };
const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const CRITERION_KEYS = new Set([...G_CRITERION_TYPES, "proximity.x", "ip_block.x", "content_label.x", "brand_list.x", "audience.x", "custom_audience.x", "combined_audience.x", "webpage.x"].map(f => camel(f.split(".")[0])));
const AD_KEYS = new Set(Object.keys(G_AD_TYPES).map(camel));
function adAssets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(adAssets);
  if (!value || typeof value !== "object") return value;
  const v = value as Row;
  if (typeof v.text === "string") return { text: v.text, ...(v.pinnedField ? { pinnedField: v.pinnedField } : {}) };
  if (typeof v.asset === "string") return { asset: v.asset };
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, adAssets(x)]));
}
const DEMOGRAPHIC_IDS: Record<string, Record<string, string>> = {
  parentalStatus: { 300: "PARENT", 301: "NOT_A_PARENT", 302: "UNDETERMINED" },
  gender: { 10: "MALE", 11: "FEMALE", 20: "UNDETERMINED" },
  ageRange: { 503001: "AGE_RANGE_18_24", 503002: "AGE_RANGE_25_34", 503003: "AGE_RANGE_35_44", 503004: "AGE_RANGE_45_54", 503005: "AGE_RANGE_55_64", 503006: "AGE_RANGE_65_UP", 503999: "AGE_RANGE_UNDETERMINED" },
};
function demographic(c: Row): Row {
  for (const [key, ids] of Object.entries(DEMOGRAPHIC_IDS)) {
    if (obj(c[key]).type !== "UNKNOWN") continue;
    const type = ids[String(c.resourceName ?? "").split("~").pop() ?? ""];
    const { [key]: _unknown, ...rest } = c;
    return type ? { ...rest, [key]: { type } } : rest;
  }
  return c;
}
const pick = (row: Row, keys: string[]) => Object.fromEntries(keys.filter(k => row[k] !== undefined).map(k => [k, row[k]]));
const positive = (v: unknown) => Number(v) > 0;
const googleDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const googleMicros = (n: number) => String(Math.round(n * 100) * 10000);
function googleLocal(ms: number, timeZone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
function copyNames(given: string | undefined, where: string, taken: unknown[]) {
  const used = new Set(taken.map(n => String(n).toLowerCase())), renamed: string[] = [];
  const take = (name: string) => (used.add(name.toLowerCase()), name);
  return {
    renamed,
    name(source: string, kind: string, max: number) {
      if (given) {
        if (used.has(given.toLowerCase())) throw new Error(`${where[0].toUpperCase()}${where.slice(1)} already has an ${kind} named "${given}": choose another name. Nothing was prepared.`);
        return take(given);
      }
      if (!used.has(source.toLowerCase())) return take(source);
      const base = source.replace(/ #\d+$/, "");
      for (let n = 2; ; n++) {
        const suffix = ` #${n}`, name = base.slice(0, max - suffix.length) + suffix;
        if (!used.has(name.toLowerCase())) { renamed.push(`${source} as ${name}`); return take(name); }
      }
    },
  };
}

export async function googleDuplicatePlan(input: DuplicateRequest, call: ExecuteTool, now = Date.now()): Promise<LaunchPlan> {
  const request = copyRequest(input), { level } = request, plan = request.overrides;
  const cid = request.accountId.replace(/^customers\//, "").replace(/-/g, "");
  if (!/^\d{10}$/.test(cid)) throw new Error("Use the ten-digit Google Ads customer ID.");
  const id = request.campaignId;
  const gaql = async (select: string[], from: string, where: string) => {
    const fields = [...new Set([...(where.includes("campaign.id") && from !== "campaign" ? ["campaign.id"] : []), ...select])];
    return rows(nativePayload(await call("google_ads_run_gaql", { customerId: cid, query: `SELECT ${fields.join(", ")} FROM ${from} WHERE ${where}` })).data);
  };
  const dated = level === "campaign" && (plan?.start !== undefined || plan?.end !== undefined);
  const customer = (await gaql(["customer.currency_code", ...(dated ? ["customer.time_zone"] : [])], "customer", "customer.id = " + cid))[0];
  const currency = String(obj(customer?.customer).currencyCode ?? "");
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Google did not return the account currency. Nothing was prepared.");
  const source = (await gaql(["campaign.id", "campaign.status", ...G_CAMPAIGN, ...G_BUDGET], "campaign", `campaign.id = ${id}`))[0];
  const campaign = obj(source?.campaign), budget = obj(source?.campaignBudget);
  if (!source || campaign.status === "REMOVED") throw new Error(`Campaign ${id} is not in the selected Google Ads account ${cid}. Nothing was prepared.`);
  const channel = String(campaign.advertisingChannelType);
  if (obj(campaign.shoppingSetting).merchantId) throw new Error("This campaign advertises a Merchant Center feed (Shopping or retail Performance Max). Feed campaigns are not copied.");
  if (!["SEARCH", "DISPLAY", "DEMAND_GEN", "PERFORMANCE_MAX"].includes(channel)) throw new Error(`Copying a ${channel} campaign is not available: the Google Ads API cannot create it, or it needs settings this copy does not read. Search, Display, Demand Gen and Performance Max can be copied.`);
  const pmax = channel === "PERFORMANCE_MAX", demandGen = channel === "DEMAND_GEN";
  if (level === "ad" && pmax) throw new Error("Performance Max has no ads of its own: copy its asset groups with level adset. Nothing was prepared.");
  const prefix = `customers/${cid}/`;
  const notes: string[] = [];
  const kind = (c: string) => c.replace(/_/g, " ").toLowerCase();

  const into = request.intoCampaignId ?? id;
  let receiving = campaign;
  if (level === "adset" && request.intoRef === undefined && into !== id) {
    receiving = obj((await gaql(["campaign.id", "campaign.status", "campaign.advertising_channel_type", "campaign.shopping_setting.merchant_id", "campaign.brand_guidelines_enabled", "campaign.ai_max_setting.enable_ai_max",
      "campaign.dynamic_search_ads_setting.domain_name"], "campaign", `campaign.id = ${into}`))[0]?.campaign);
    if (!receiving.id || receiving.status === "REMOVED") throw new Error(`Campaign ${into} is not in the selected Google Ads account ${cid}. Nothing was prepared.`);
    if (receiving.advertisingChannelType !== channel) throw new Error(`Campaign ${into} is a ${kind(String(receiving.advertisingChannelType))} campaign: ${pmax ? "asset" : "ad"} groups of a ${kind(channel)} campaign go only into a ${kind(channel)} campaign. Nothing was prepared.`);
    if (obj(receiving.shoppingSetting).merchantId) throw new Error(`Campaign ${into} advertises a Merchant Center feed: copied groups go only into a campaign without one. Nothing was prepared.`);
    if (pmax && Boolean(receiving.brandGuidelinesEnabled) !== Boolean(campaign.brandGuidelinesEnabled)) throw new Error(`Campaign ${into} ${receiving.brandGuidelinesEnabled ? "uses" : "does not use"} brand guidelines and campaign ${id} ${campaign.brandGuidelinesEnabled ? "does" : "does not"}, which decides whether the business name and logo sit on the campaign or on each asset group: copy into a Performance Max campaign of the same kind. Nothing was prepared.`);
  }
  const where = request.intoRef !== undefined ? "the media plan's campaign" : into === id ? "the same campaign" : `campaign ${into}`;
  const aiMax = channel === "SEARCH" && obj(receiving.aiMaxSetting).enableAiMax === true;
  const steps: Step[] = [];
  const formats = new Set<Target["formats"][number]>();
  const campaignTemp = `${prefix}campaigns/-2`;
  const head: Row[] = [], campaignOps: Row[] = [];
  let parent: unknown = request.intoRef ?? `${prefix}campaigns/${into}`;
  if (level === "campaign") {
    const body: Row = pick(campaign, ["advertisingChannelType", "advertisingChannelSubType", "biddingStrategy", "manualCpc", "maximizeConversions", "maximizeConversionValue", "targetCpa", "targetRoas",
      "targetSpend", "targetImpressionShare", "networkSettings", "geoTargetTypeSetting", "trackingUrlTemplate", "finalUrlSuffix", "urlCustomParameters", "frequencyCaps", "targetingSetting",
      "audienceSetting", "containsEuPoliticalAdvertising", "brandGuidelinesEnabled", "optimizationGoalSetting", "demandGenCampaignSettings", "assetAutomationSettings", "keywordMatchType", "dynamicSearchAdsSetting"]);
    body.name = request.name;
    if (aiMax) body.aiMaxSetting = { enableAiMax: true };
    const schemes: Record<string, string> = { MANUAL_CPC: "manualCpc", MANUAL_CPM: "manualCpm", MANUAL_CPV: "manualCpv", MAXIMIZE_CONVERSIONS: "maximizeConversions", MAXIMIZE_CONVERSION_VALUE: "maximizeConversionValue", TARGET_SPEND: "targetSpend", TARGET_CPA: "targetCpa", TARGET_ROAS: "targetRoas", TARGET_IMPRESSION_SHARE: "targetImpressionShare" };
    const scheme = schemes[String(campaign.biddingStrategyType)];
    if (!body.biddingStrategy && scheme) body[scheme] ??= {};
    if (pmax || demandGen) delete body.networkSettings;
    if (!pmax) delete body.brandGuidelinesEnabled;
    if (dated) {
      const zone = String(obj(customer?.customer).timeZone ?? ""), start = plan!.start ? Date.parse(plan!.start) : NaN, end = plan!.end ? Date.parse(plan!.end) : NaN;
      if (!zone) throw new Error("Google did not return the account time zone, which the plan's dates need. Nothing was prepared.");
      if (plan!.start && !Number.isFinite(start) || plan!.end && !Number.isFinite(end)) throw new Error("The plan's dates must be ISO 8601 with their offset. Nothing was prepared.");
      if (end <= Math.max(now, Number.isFinite(start) ? start : now)) throw new Error("The plan's end has passed or comes before its start. Nothing was prepared.");
      if (start > now) body.startDateTime = googleLocal(start, zone);
      else if (Number.isFinite(start)) notes.push("The plan's start has passed: the copy starts when it is created.");
      if (Number.isFinite(end)) body.endDateTime = googleLocal(end, zone);
      notes.push(`Dates from the media plan, in the account time zone (${zone}).`);
    } else {
      const ahead = now + 36 * 3_600_000;
      const start = Date.parse(String(campaign.startDateTime ?? "").replace(" ", "T") + "Z"), end = Date.parse(String(campaign.endDateTime ?? "").replace(" ", "T") + "Z");
      if (Number.isFinite(start) && start > ahead) body.startDateTime = campaign.startDateTime;
      if (Number.isFinite(end)) {
        if (end > ahead && (body.startDateTime || !Number.isFinite(start) || start <= now)) body.endDateTime = campaign.endDateTime;
        else {
          const days = Math.max(1, Math.ceil((end - (Number.isFinite(start) ? start : end)) / 86_400_000));
          body.endDateTime = `${googleDay(now + days * 86_400_000)} 23:59:59`;
          notes.push(`The original dates have passed or are too close: the copy starts today and runs for the same ${days} day${days > 1 ? "s" : ""}.`);
        }
      }
    }
    const daily = plan?.dailyBudget, total = plan?.lifetimeBudget, own = daily ?? total;
    if (daily !== undefined && total !== undefined) throw new Error("Give the copy a daily or a lifetime budget, not both. Nothing was prepared.");
    if (own !== undefined && !(own > 0)) throw new Error("The plan's budget must be a positive amount. Nothing was prepared.");
    if (total !== undefined && !body.endDateTime) throw new Error("A lifetime budget needs an end date on Google Ads. Nothing was prepared.");
    if (own === undefined && budget.explicitlyShared && !demandGen) body.campaignBudget = budget.resourceName;
    else {
      head.push({ kind: "campaignBudgetOperation", create: { resourceName: `${prefix}campaignBudgets/-1`, name: `${request.name} budget ${crypto.randomUUID().slice(0, 8)}`, explicitlyShared: false,
        ...(own === undefined ? pick(budget, ["amountMicros", "deliveryMethod", "period", "totalAmountMicros"]) : total !== undefined ? { deliveryMethod: "STANDARD", period: "CUSTOM_PERIOD", totalAmountMicros: googleMicros(total) } : { deliveryMethod: "STANDARD", period: "DAILY", amountMicros: googleMicros(daily!) }) } });
      body.campaignBudget = `${prefix}campaignBudgets/-1`;
      if (own !== undefined) notes.push(`${total !== undefined ? "Lifetime" : "Daily"} budget from the media plan.`);
    }
    head.push({ kind: "campaignOperation", create: { resourceName: campaignTemp, ...body } });
    const campaignIndex = head.length - 1;

    const criteria = (await gaql(G_CAMPAIGN_CRITERION, "campaign_criterion", `campaign.id = ${id} AND campaign_criterion.status != 'REMOVED'`)).map(r => obj(r.campaignCriterion));
    const deviceBids: Row[] = [];
    let otherCriteria = 0;
    for (const c of criteria) {
      if (c.type === "DEVICE") {
        const criterion = String(c.resourceName ?? "").split("~").pop() ?? "";
        if (c.bidModifier !== undefined && /^\d+$/.test(criterion))
          deviceBids.push({ kind: "campaignCriterionOperation", update: { resourceName: `${prefix}campaignCriteria/-2~${criterion}`, bidModifier: c.bidModifier }, updateMask: "bidModifier" });
        continue;
      }
      const kind = Object.keys(c).filter(k => CRITERION_KEYS.has(k));
      if (kind.length !== 1) { otherCriteria++; continue; }
      campaignOps.push({ kind: "campaignCriterionOperation", create: { campaign: campaignTemp, ...pick(c, ["negative", "bidModifier", ...kind]) } });
    }
    head.push(...deviceBids);
    if (otherCriteria) notes.push(`${otherCriteria} campaign targeting criteria of other types are not copied.`);
    for (const a of (await gaql(["campaign_asset.asset", "campaign_asset.field_type", "campaign_asset.source"], "campaign_asset", `campaign.id = ${id} AND campaign_asset.status != 'REMOVED'`)).map(r => obj(r.campaignAsset)))
      if (!a.source || a.source === "ADVERTISER") campaignOps.push({ kind: "campaignAssetOperation", create: { campaign: campaignTemp, asset: a.asset, fieldType: a.fieldType } });
    parent = { $ref: `campaign#/result/mutateOperationResponses/${campaignIndex}/campaignResult/resourceName`, sample: `${prefix}campaigns/1` };
  } else if (plan && Object.values(plan).some(v => v !== undefined)) notes.push(level === "ad" ? "The plan's dates and budget do not apply to ads." : `The plan's dates and budget stay with ${where}: Google ad groups have neither.`);

  const swapCampaign = (op: Row) => obj(op.create).campaign === undefined ? op : { ...op, create: { ...obj(op.create), campaign: parent } };
  let what = "";
  let names: ReturnType<typeof copyNames> | undefined;
  const groupsOf = async () => {
    const assets = await gaql(["asset_group.resource_name", "asset_group.name", "asset_group.final_urls", "asset_group.final_mobile_urls", "asset_group.path1", "asset_group.path2", "asset_group_asset.asset", "asset_group_asset.field_type", "asset_group_asset.source"],
      "asset_group_asset", `campaign.id = ${id} AND asset_group.status != 'REMOVED' AND asset_group_asset.status != 'REMOVED'`);
    const groups = new Map<string, { group: Row; assets: Row[] }>();
    for (const r of assets) {
      const group = obj(r.assetGroup), link = obj(r.assetGroupAsset);
      const entry = groups.get(String(group.resourceName)) ?? { group, assets: [] };
      if (!link.source || link.source === "ADVERTISER") entry.assets.push(link);
      groups.set(String(group.resourceName), entry);
    }
    return [...groups.values()];
  };
  if (pmax) {
    const groupId = (g: { group: Row }) => String(g.group.resourceName).split("/").pop() ?? "";
    const all = await groupsOf();
    const missing = level === "adset" ? request.adSetIds!.filter(x => !all.some(g => groupId(g) === x)) : [];
    if (missing.length) throw new Error(`Asset groups ${missing.join(", ")} are not in campaign ${id}. Nothing was prepared.`);
    const groups = all.filter(g => !request.adSetIds || request.adSetIds.includes(groupId(g)));
    if (!groups.length) throw new Error(`Campaign ${id} has no asset group to copy.`);
    const signals = (await gaql(["asset_group.resource_name", "asset_group_signal.search_theme.text", "asset_group_signal.audience.audience"], "asset_group_signal", `campaign.id = ${id}`))
      .map(r => ({ group: String(obj(r.assetGroup).resourceName), signal: obj(r.assetGroupSignal) }));
    if (level === "adset") names = copyNames(request.name, where, request.intoRef !== undefined ? [] : (await gaql(["asset_group.name"], "asset_group", `campaign.id = ${into}`)).map(r => obj(r.assetGroup).name));
    const named = groups.map(g => names ? names.name(String(g.group.name), "asset group", 128) : String(g.group.name));
    const units = groups.map((g, i): Row[] => {
      const temp = `${prefix}assetGroups/-${i + 3}`;
      return [{ kind: "assetGroupOperation", create: { resourceName: temp, campaign: level === "campaign" ? campaignTemp : parent, ...pick(g.group, ["name", "finalUrls", "finalMobileUrls", "path1", "path2"]), ...(names ? { name: named[i] } : {}) } },
        ...g.assets.map(a => ({ kind: "assetGroupAssetOperation", create: { assetGroup: temp, asset: a.asset, fieldType: a.fieldType } })),
        ...signals.filter(x => x.group === String(g.group.resourceName)).flatMap(({ signal }): Row[] =>
          typeof obj(signal.searchTheme).text === "string" ? [{ kind: "assetGroupSignalOperation", create: { assetGroup: temp, searchTheme: { text: obj(signal.searchTheme).text } } }]
          : typeof obj(signal.audience).audience === "string" ? [{ kind: "assetGroupSignalOperation", create: { assetGroup: temp, audience: { audience: obj(signal.audience).audience } } }] : [])];
    });
    if (level === "campaign") {
      const first = [...head, ...campaignOps, ...units[0]];
      if (first.length > 100) throw new Error("This Performance Max campaign needs more than 100 operations in one request. Copy it with fewer asset groups (adSetIds).");
      steps.push({ id: "campaign", label: `Create campaign ${request.name} with ${units[0].length > 0 ? "its first asset group" : "its settings"}`, tool: "google_ads_apply_plan", phase: "build", arguments: { currency, operations: first } });
    }
    const rest = level === "campaign" ? 1 : 0;
    units.slice(rest).forEach((unit, i) => {
      if (unit.length > 100) throw new Error("An asset group of this campaign needs more than 100 operations.");
      steps.push({ id: `asset_group_${i + 1 + rest}`, label: `Create asset group ${named[i + rest]}`, tool: "google_ads_apply_plan", phase: "build", arguments: { currency, operations: unit.map(swapCampaign) } });
    });
    formats.add("responsive");
    what = `${groups.length} asset group${groups.length > 1 ? "s" : ""}, into ${where}`;
  } else {
    if (level === "campaign") {
      const first = [...head, ...campaignOps.slice(0, 100 - head.length)];
      steps.push({ id: "campaign", label: `Create campaign ${request.name}`, tool: "google_ads_apply_plan", phase: "build", arguments: { currency, operations: first } });
      for (let i = 100 - head.length, k = 2; i < campaignOps.length; i += 100, k++)
        steps.push({ id: `campaign_targeting_${k}`, label: `Add campaign targeting, part ${k}`, tool: "google_ads_apply_plan", phase: "build", arguments: { currency, operations: campaignOps.slice(i, i + 100).map(swapCampaign) } });
    }

    const adGroups = (await gaql(["ad_group.id", ...G_AD_GROUP], "ad_group", `campaign.id = ${id} AND ad_group.status != 'REMOVED'`)).map(r => obj(r.adGroup));
    const wanted = request.adSetIds ? new Set(request.adSetIds) : undefined;
    if (wanted) {
      const missing = [...wanted].filter(g => !adGroups.some(a => String(a.id) === g));
      if (missing.length) throw new Error(`Ad groups ${missing.join(", ")} are not in campaign ${id}. Nothing was prepared.`);
    }
    const chosen = adGroups.filter(g => !wanted || wanted.has(String(g.id)));
    if (!chosen.length) throw new Error(`Campaign ${id} has no ad group to copy.`);
    const adOp = (ad: Row): Row | undefined => {
      const format = Object.keys(ad).filter(k => AD_KEYS.has(k));
      if (format.length !== 1) return undefined;
      formats.add(G_AD_FORMAT[String(ad.type)] ?? "responsive");
      return obj(adAssets(pick(ad, ["name", "finalUrls", "finalMobileUrls", "displayUrl", "trackingUrlTemplate", "finalUrlSuffix", "urlCustomParameters", ...format])));
    };
    if (level === "ad") {
      const group = chosen[0], from = String(group.id), intoGroup = request.intoAdSetId ?? from;
      if (request.intoRef === undefined && intoGroup !== from) {
        const r = (await gaql(["ad_group.id", "ad_group.type", "ad_group.status", "campaign.status", "campaign.advertising_channel_type"], "ad_group", `ad_group.id = ${intoGroup}`))[0];
        const g = obj(r?.adGroup), c = obj(r?.campaign);
        if (!g.id || g.status === "REMOVED" || c.status === "REMOVED") throw new Error(`Ad group ${intoGroup} is not in the selected Google Ads account ${cid}. Nothing was prepared.`);
        if (c.advertisingChannelType !== channel || g.type !== group.type) throw new Error(`Ad group ${intoGroup} is a ${kind(String(g.type ?? c.advertisingChannelType))} ad group: ads of ad group ${from} (${kind(String(group.type ?? channel))}) go only into an ad group of the same type. Nothing was prepared.`);
      }
      const ads = new Map((await gaql(["ad_group.id", "ad_group_ad.ad.id", ...G_AD], "ad_group_ad", `campaign.id = ${id} AND ad_group.id = ${from} AND ad_group_ad.status != 'REMOVED'`))
        .filter(r => String(obj(r.adGroup).id) === from).map(r => [String(obj(obj(r.adGroupAd).ad).id), obj(obj(r.adGroupAd).ad)]));
      const missing = request.adIds!.filter(a => !ads.has(a));
      if (missing.length) throw new Error(`Ads ${missing.join(", ")} are not in ad group ${from}. Nothing was prepared.`);
      const adGroupValue = request.intoRef ?? `${prefix}adGroups/${intoGroup}`;
      const ops = request.adIds!.map(adId => {
        const source = ads.get(adId)!, ad = adOp(source);
        if (!ad) throw new Error(`Ad ${adId} is a ${String(source.type)}, a type the API cannot create again (for example expanded text or video ads). Nothing was prepared.`);
        if (request.name && !source.name) throw new Error(`Google Ads gives no name to a ${String(source.type)} such as ad ${adId}: copy it without a name. Nothing was prepared.`);
        if (request.name) ad.name = request.name;
        return { kind: "adGroupAdOperation", create: { adGroup: adGroupValue, ad } };
      });
      const target = request.intoRef !== undefined ? "the media plan's ad group" : intoGroup === from ? "the same ad group" : `ad group ${intoGroup}`;
      for (let k = 0; k * 100 < ops.length; k++)
        steps.push({ id: `ads_${k + 1}`, label: `Create ${Math.min(100, ops.length - k * 100)} ad${ops.length - k * 100 > 1 ? "s" : ""} in ${target}`, tool: "google_ads_apply_plan", phase: "build", arguments: { currency, operations: ops.slice(k * 100, k * 100 + 100) } });
      what = `${ops.length} ad${ops.length > 1 ? "s" : ""} of ad group ${String(group.name ?? from)}, into ${target}`;
    } else {
      if (receiving !== campaign && chosen.some(g => g.type === "SEARCH_DYNAMIC_ADS") && !obj(receiving.dynamicSearchAdsSetting).domainName) throw new Error(`Campaign ${into} has no dynamic search ads domain, which a dynamic search ad group needs. Nothing was prepared.`);
      if (level === "adset") names = copyNames(request.name, where, request.intoRef !== undefined ? [] : (await gaql(["ad_group.name"], "ad_group", `campaign.id = ${into}`)).map(r => obj(r.adGroup).name));
      const groupCriteria = await gaql(["ad_group.id", ...G_AD_GROUP_CRITERION], "ad_group_criterion", `campaign.id = ${id} AND ad_group_criterion.status != 'REMOVED'`);
      const ads = request.includeAds ? await gaql(["ad_group.id", ...G_AD], "ad_group_ad", `campaign.id = ${id} AND ad_group_ad.status != 'REMOVED'`) : [];
      let skippedAds = 0, skippedCriteria = 0, adCount = 0;
      for (const [i, g] of chosen.entries()) {
        const temp = `${prefix}adGroups/-1`, name = names ? names.name(String(g.name), "ad group", 255) : String(g.name);
        const group: Row = { resourceName: temp, campaign: parent, ...pick(g, ["name", "type", "adRotationMode", "trackingUrlTemplate", "finalUrlSuffix", "urlCustomParameters", "targetingSetting"]) };
        if (names) group.name = name;
        for (const bid of ["cpcBidMicros", "cpmBidMicros", "cpvBidMicros", "targetCpaMicros", "targetRoas", "targetCpmMicros", "percentCpcBidMicros"]) if (positive(g[bid])) group[bid] = g[bid];
        if (g.demandGenAdGroupSettings) { const controls = { ...obj(obj(g.demandGenAdGroupSettings).channelControls) }; delete controls.channelConfig; group.demandGenAdGroupSettings = { channelControls: controls }; }
        if (demandGen) delete group.type;
        if (aiMax && g.aiMaxAdGroupSetting) group.aiMaxAdGroupSetting = pick(obj(g.aiMaxAdGroupSetting), ["disableSearchTermMatching"]);
        const ops: Row[] = [{ kind: "adGroupOperation", create: group }];
        for (const r of groupCriteria.filter(r => String(obj(r.adGroup).id) === String(g.id))) {
          const c = demographic(obj(r.adGroupCriterion)), kind = Object.keys(c).filter(k => CRITERION_KEYS.has(k));
          if (kind.length !== 1) { skippedCriteria++; continue; }
          ops.push({ kind: "adGroupCriterionOperation", create: { adGroup: temp, ...pick(c, ["negative", "bidModifier", "cpcBidMicros", "cpmBidMicros", "cpvBidMicros", "percentCpcBidMicros", "finalUrls", "finalMobileUrls", "trackingUrlTemplate", "finalUrlSuffix", "urlCustomParameters", ...kind]) } });
        }
        for (const r of ads.filter(r => String(obj(r.adGroup).id) === String(g.id))) {
          const ad = adOp(obj(obj(r.adGroupAd).ad));
          if (!ad) { skippedAds++; continue; }
          adCount++;
          ops.push({ kind: "adGroupAdOperation", create: { adGroup: temp, ad } });
        }
        const groupStep = `ad_group_${i + 1}`;
        const groupRef = { $ref: `${groupStep}#/result/mutateOperationResponses/0/adGroupResult/resourceName`, sample: `${prefix}adGroups/1` };
        for (let k = 0; k * 100 < ops.length; k++) {
          const chunk = ops.slice(k * 100, k * 100 + 100).map(op => k === 0 ? op : { ...op, create: { ...obj(op.create), adGroup: groupRef } });
          steps.push({ id: k ? `${groupStep}_part_${k + 1}` : groupStep, label: k ? `Add to ad group ${name}, part ${k + 1}` : `Create ad group ${name}`, tool: "google_ads_apply_plan", phase: "build", arguments: { currency, operations: chunk } });
        }
      }
      if (skippedAds) notes.push(`${skippedAds} ad${skippedAds > 1 ? "s" : ""} of a type the API cannot create again (for example expanded text or video ads) are not copied.`);
      if (skippedCriteria) notes.push(`${skippedCriteria} ad group criteria of other types (for example product groups) are not copied.`);
      what = `${chosen.length} ad group${chosen.length > 1 ? "s" : ""}${request.includeAds ? ` and ${adCount} ad${adCount === 1 ? "" : "s"}` : ", without their ads"}`;
      if (level === "campaign") notes.unshift(`${what}.`);
      else what += `, into ${where}`;
    }
  }
  if (names?.renamed.length) notes.push(`Renamed to stay unique in ${where}: ${names.renamed.join(", ")}.`);
  if (steps.length > 1200) throw new Error(`This copy needs ${steps.length} steps; the Launcher runs at most 1200 per account. Copy fewer ad groups at a time with adSetIds.`);
  const sourceName = `Google Ads ${kind(channel)} campaign ${String(campaign.name ?? id)} (${id})`;
  return {
    title: copyTitle(request, String(campaign.name ?? id)),
    brief: (level === "campaign" ? `Copy of ${sourceName}, recreated from its own settings, targeting, assets and ads in atomic Google requests. Everything is created paused. ${notes.join(" ")}`
      : `Copy of ${sourceName}: ${what}, recreated from their own ${level === "ad" ? "content" : pmax ? "assets and signals" : request.includeAds ? "settings, targeting and ads" : "settings and targeting"} in atomic Google requests. Everything is created paused. ${notes.join(" ")}`).trim(),
    intent: "create",
    activate: false,
    assets: [],
    targets: [{ id: "google", platform: "google_ads", accountId: cid, currency, formats: formats.size ? [...formats] : ["responsive"], steps }],
  };
}

const BING_TYPES = ["Search", "Audience", "PerformanceMax", "Shopping", "Hotel", "App"] as const;
const BING_TARGETS = ["Location", "Radius", "LocationIntent", "Age", "Gender", "DayTime", "Device"] as const;
const BING_AUDIENCES = ["RemarketingList", "CustomAudience", "InMarketAudience", "ProductAudience"] as const;
const BING_IMAGE_SUBTYPES: Record<string, string[]> = {
  Audience: ["OriginalImage", "LandscapeImageMedia", "SquareImageMedia", "ImageMedia201X100", "ImageMedia120X100", "ImageMedia200X100", "ImageMedia169X100", "ImageMedia124X100", "ImageMedia153X100", "LandscapeLogoMedia", "SquareLogoMedia"],
  Search: ["LandscapeImageMedia", "ImageMedia4X1", "SquareImageMedia", "ImageMedia1X2", "LandscapeLogoMedia", "SquareLogoMedia"],
};
function bingClean(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(bingClean).filter(v => v !== undefined);
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "object") return value;
  const out = Object.fromEntries(Object.entries(value).filter(([k]) => !/^(Id|Status|EditorialStatus|AssetPerformanceLabel|ForwardCompatibilityMap|CampaignId|AdGroupId|LocationType|DisplayName|EnclosedLocationIds|InheritedBidStrategyType|AudienceType)$/.test(k))
    .map(([k, v]) => [k, bingClean(v)]).filter(([, v]) => v !== undefined));
  return Object.keys(out).length ? out : undefined;
}
function bingAssets(links: unknown, keep?: string[]): Row[] | undefined {
  const out = rows(links).flatMap((link): Row[] => {
    const asset = obj(link.Asset);
    if (asset.Type === "TextAsset" && typeof asset.Text === "string") return [{ Asset: { Type: "TextAsset", Text: asset.Text }, ...(link.PinnedField ? { PinnedField: link.PinnedField } : {}) }];
    if (!asset.Id || keep && !keep.includes(String(asset.SubType))) return [];
    return [{ Asset: { ...obj(bingClean({ ...asset, Name: undefined })), Id: String(asset.Id) } }];
  });
  return out.length ? out : undefined;
}
const pickClean = (row: Row, keys: string[]) => obj(bingClean(pick(row, keys)));

const BING_SCAN = 50;

export async function bingDuplicatePlan(input: DuplicateRequest, call: ExecuteTool, now = Date.now()): Promise<LaunchPlan> {
  const request = copyRequest(input), { accountId, campaignId, level } = request, plan = request.overrides;
  if (level === "ad" && request.name) throw new Error("Microsoft Advertising ads have no name: copy the ad without one. Nothing was prepared.");
  const read = async (tool: string, args: Row) => nativePayload(await call(tool, { accountId, ...args }));
  const currency = String(obj((await read("bing_health_check", {})).Account).CurrencyCode ?? "");
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Microsoft did not return the account currency. Nothing was prepared.");
  let campaign: Row | undefined, sameType: Row[] = [];
  for (const campaignType of BING_TYPES) {
    const found = await read("bing_get_campaigns", { campaignType }).catch((error): Row => { if (campaignType === "App") return {}; throw error; });
    sameType = rows(found.Campaigns);
    campaign = sameType.find(c => String(c.Id) === campaignId);
    if (campaign) break;
  }
  if (!campaign) throw new Error(`Campaign ${campaignId} is not in the selected Microsoft Advertising account ${accountId}. Nothing was prepared.`);
  const type = String(campaign.CampaignType);
  const feed = (c: Row) => rows(c.Settings).some(s => /^(ShoppingSetting|HotelSetting|AppSetting)$/.test(String(s.Type)));
  if (["Shopping", "Hotel", "App"].includes(type) || feed(campaign))
    throw new Error(`This ${type} campaign depends on a store, hotel feed or app. Feed, Lodging and App campaigns are not copied; Search, Audience and Performance Max without a feed are.`);
  const pmax = type === "PerformanceMax", video = campaign.SubType === "AudienceVideoAds";
  if (level === "ad" && pmax) throw new Error("Performance Max has no ads of its own: copy its asset groups with level adset. Nothing was prepared.");
  const notes: string[] = [];
  const scope = { campaignType: type }, article = /^[AEIOU]/.test(type) ? "an" : "a";
  const search = type === "Search";

  const into = request.intoCampaignId ?? campaignId;
  let receiving = campaign;
  if (level === "adset" && request.intoRef === undefined && into !== campaignId) {
    const found = sameType.find(c => String(c.Id) === into && c.Status !== "Deleted");
    if (!found) throw new Error(`Campaign ${into} is not ${article} ${type} campaign of the selected Microsoft Advertising account ${accountId}: ${pmax ? "an asset" : "an ad"} group goes only into a campaign of its own type. Nothing was prepared.`);
    if ((found.SubType === "AudienceVideoAds") !== video) throw new Error(`Campaign ${into} ${video ? "is not" : "is"} a video campaign and campaign ${campaignId} ${video ? "is" : "is not"}: ad groups go only into a campaign of the same kind. Nothing was prepared.`);
    if (feed(found)) throw new Error(`Campaign ${into} depends on a store, hotel feed or app: copied groups go only into a campaign without one. Nothing was prepared.`);
    receiving = found;
  }
  const where = request.intoRef !== undefined ? "the media plan's campaign" : into === campaignId ? "the same campaign" : `campaign ${into}`;

  const planDay = (iso: string) => { if (!/^\d{4}-\d\d-\d\d/.test(iso)) throw new Error("The plan's dates must be ISO 8601. Nothing was prepared."); const [Year, Month, Day] = iso.slice(0, 10).split("-").map(Number); return { Year, Month, Day }; };
  const utcDay = (d: Row) => Date.UTC(Number(d.Year), Number(d.Month) - 1, Number(d.Day));
  const dated = level !== "ad" && (plan?.start !== undefined || plan?.end !== undefined);
  const start = dated && plan!.start ? planDay(plan!.start) : undefined, end = dated && plan!.end ? planDay(plan!.end) : undefined;
  if (end && (utcDay(end) + 86_400_000 <= now || start && utcDay(end) < utcDay(start))) throw new Error("The plan's end date has passed or comes before its start. Nothing was prepared.");
  const ownDates = (): Row => {
    if (start && utcDay(start) <= now) notes.push("The plan's start has passed: the copied groups start when they are created.");
    return { ...(start && utcDay(start) > now ? { StartDate: start } : {}), ...(end ? { EndDate: end } : {}) };
  };
  let groupDates: Row | undefined;

  const steps: Step[] = [];
  let parent: unknown = request.intoRef ?? into;
  if (level === "campaign") {
    const body: Row = { ...pickClean(campaign, ["CampaignType", "TimeZone", "Languages", "BiddingScheme", "Settings", "TrackingUrlTemplate", "FinalUrlSuffix", "UrlCustomParameters", "AudienceAdsBidAdjustment", "AdScheduleUseSearcherTimeZone", "MultimediaAdsBidAdjustment"]), Name: request.name };
    if (video) body.SubType = "AudienceVideoAds";
    const scheme = obj(body.BiddingScheme);
    if (scheme.Type === "MaxConversionValue" || scheme.Type === "TargetImpressionShare") body.BiddingScheme = { ...scheme, Type: `${scheme.Type}BiddingScheme` };
    const daily = plan?.dailyBudget, total = plan?.lifetimeBudget, own = daily ?? total;
    if (daily !== undefined && total !== undefined) throw new Error("Give the copy a daily or a lifetime budget, not both. Nothing was prepared.");
    if (own !== undefined && !(own > 0)) throw new Error("The plan's budget must be a positive amount. Nothing was prepared.");
    if (own !== undefined) { Object.assign(body, { BudgetType: total !== undefined ? "LifetimeBudgetStandard" : "DailyBudgetStandard", DailyBudget: own }); notes.push(`${total !== undefined ? "Lifetime" : "Daily"} budget from the media plan.`); }
    else if (Number(campaign.BudgetId) > 0) body.BudgetId = String(campaign.BudgetId);
    else Object.assign(body, pickClean(campaign, ["BudgetType", "DailyBudget"]));
    const lifetime = own !== undefined ? total !== undefined : campaign.BudgetType === "LifetimeBudgetStandard";
    if (lifetime && dated) {
      if (!end) throw new Error("A lifetime budget needs the plan's end date on Microsoft Advertising. Nothing was prepared.");
      const tomorrow = Date.parse(new Date(now + 86_400_000).toISOString().slice(0, 10)), from = start && utcDay(start) > now + 86_400_000 ? utcDay(start) : tomorrow;
      if (utcDay(end) < from) throw new Error("The plan ends before tomorrow, the first day Microsoft gives a lifetime budget. Nothing was prepared.");
      Object.assign(body, { UseCampaignLevelDates: true, StartDate: new Date(from).toISOString().slice(0, 19), EndDate: new Date(utcDay(end)).toISOString().slice(0, 19) });
      if (!start || from !== utcDay(start)) notes.push("The lifetime budget starts tomorrow, the first day Microsoft accepts.");
      groupDates = {};
    } else if (lifetime) {
      const utc = (d: unknown) => typeof d === "string" ? Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(d) ? d : `${d.slice(0, 19)}Z`) : NaN;
      const start = utc(campaign.StartDate), end = utc(campaign.EndDate);
      const days = Number.isFinite(start) && Number.isFinite(end) ? Math.max(1, Math.round((end - start) / 86_400_000)) : 7;
      const from = Number.isFinite(start) && start > now + 86_400_000 ? start : Date.parse(new Date(now + 86_400_000).toISOString().slice(0, 10));
      Object.assign(body, { UseCampaignLevelDates: true, StartDate: new Date(from).toISOString().slice(0, 19), EndDate: new Date(from + days * 86_400_000).toISOString().slice(0, 19) });
      if (from !== start) notes.push(`The lifetime budget runs ${days} day${days > 1 ? "s" : ""} from tomorrow.`);
    } else if (dated) { groupDates = ownDates(); notes.push("The copied groups take the plan's dates."); }
    steps.push({ id: "campaign", label: `Create campaign ${request.name}`, tool: "bing_create_campaign", phase: "build", arguments: { data: body } });
    parent = ref("campaign", "/CampaignIds/0");
  } else {
    if (dated) { groupDates = ownDates(); notes.push("The copied groups take the plan's dates."); }
    if (plan?.dailyBudget !== undefined || plan?.lifetimeBudget !== undefined || level === "ad" && (plan?.start !== undefined || plan?.end !== undefined))
      notes.push(level === "ad" ? "The plan's dates and budget do not apply to ads." : `The plan's budget stays with ${where}: Microsoft budgets the campaign.`);
  }

  const criteria = async (target: Row, prefix: string, adGroupRef?: Row, group?: Row) => {
    const tool = adGroupRef ? "bing_add_ad_group_targeting" : "bing_add_campaign_targeting";
    const under = { campaignId: parent, ...scope, ...(adGroupRef ? { adGroupId: adGroupRef } : {}) };
    const kinds: [string, string][] = [...BING_TARGETS.map(k => [k, "Targets"] as [string, string]), ...BING_AUDIENCES.map(k => [k, "Audience"] as [string, string]),
      ...(group?.AdGroupType === "SearchDynamic" ? [["Webpage", "Webpage"]] as [string, string][] : []), ...(adGroupRef && video ? [["Genre", "Targets"]] as [string, string][] : [])];
    for (const [criterionType, category] of kinds) {
      if (pmax && category !== "Targets") continue;
      const read_ = await read("bing_get_targeting", { campaignId, ...scope, ...target, criterionType });
      const found = rows(adGroupRef ? read_.AdGroupCriterions : read_.CampaignCriterions);
      const data = found.map(c => obj(bingClean(c))).filter(c => Object.keys(c).length);
      if (!data.length) continue;
      if (criterionType === "Device" && video) {
        const note = "Device bid adjustments of video ad groups are not copied: Microsoft creates them with each group.";
        if (!notes.includes(note)) notes.push(note);
        continue;
      }
      const sets = criterionType === "Device" ? [data] : data.map(d => [d]);
      sets.forEach((set, i) => steps.push({ id: `${prefix}_${criterionType.toLowerCase()}_${i + 1}`, label: `${adGroupRef ? "Ad group" : "Campaign"} ${criterionType} targeting`, tool, phase: "build", arguments: { ...under, criterionType: category, data: set.length === 1 ? set[0] : set } }));
    }
  };
  const extensions = async (target: Row, prefix: string, adGroupRef?: Row) => {
    const found = await read("bing_get_ad_extensions", { campaignId, ...scope, ...target });
    const ids = [...new Set(rows(found.AdExtensionAssociationCollection).flatMap(c => rows(c.AdExtensionAssociations)).map(a => obj(a.AdExtension).Id).filter(Boolean).map(String))];
    ids.forEach((id, i) => steps.push({ id: `${prefix}_extension_${i + 1}`, label: `Attach ad extension ${id}`, tool: "bing_associate_ad_extension", phase: "build", arguments: { campaignId: parent, ...scope, ...(adGroupRef ? { adGroupId: adGroupRef } : {}), adExtensionId: id } }));
  };
  const negatives = async (target: Row, prefix: string, adGroupRef?: Row) => {
    const found = await read("bing_get_negative_keywords", { campaignId, ...scope, ...target });
    const keywords = rows(found.EntityNegativeKeywords).flatMap(e => rows(e.NegativeKeywords)).map(k => ({ text: String(k.Text), matchType: String(k.MatchType) })).filter(k => ["Exact", "Phrase"].includes(k.matchType));
    for (let i = 0; i < keywords.length; i += 100)
      steps.push({ id: `${prefix}_negatives_${i / 100 + 1}`, label: "Negative keywords", tool: "bing_add_negative_keywords", phase: "build", arguments: { campaignId: parent, ...scope, ...(adGroupRef ? { adGroupId: adGroupRef } : {}), keywords: keywords.slice(i, i + 100) } });
  };
  if (level === "campaign") {
    await criteria({}, "campaign");
    if (search) { await negatives({}, "campaign"); await extensions({}, "campaign"); }
  }

  const formats = new Set<Target["formats"][number]>();
  const adData = (ad: Row): Row | "type" | "empty" => {
    if (!["ResponsiveSearch", "ResponsiveAd", "DynamicSearch"].includes(String(ad.Type))) return "type";
    if (ad.Type === "ResponsiveAd" && ["Headlines", "LongHeadlines", "Descriptions", "Images", "Videos", "FinalUrls"].every(f => !Array.isArray(ad[f]) || !(ad[f] as unknown[]).length)) return "empty";
    const data: Row = pickClean(ad, ["Type", "Path1", "Path2", ...(ad.Type === "DynamicSearch" ? ["Text", "TextPart2"] : []), "FinalUrls", "FinalMobileUrls", "TrackingUrlTemplate", "FinalUrlSuffix", "UrlCustomParameters", "BusinessName", "CallToAction", "CallToActionLanguage", "AdSubType"]);
    for (const field of ["Headlines", "Descriptions", "LongHeadlines"]) { const links = bingAssets(ad[field]); if (links) data[field] = links; }
    const images = bingAssets(ad.Images, BING_IMAGE_SUBTYPES[type]), videos = bingAssets(ad.Videos);
    if (images) data.Images = images;
    if (videos) data.Videos = videos;
    formats.add(ad.Type === "ResponsiveAd" ? videos ? "video" : "image" : "text");
    return data;
  };
  const adTypes = ["ResponsiveSearch", "ResponsiveAd", "DynamicSearch", "ExpandedText", "Text", "Product", "AppInstall"];
  const wanted = request.adSetIds ? new Set(request.adSetIds) : undefined;
  let what = "", names: ReturnType<typeof copyNames> | undefined;
  if (pmax) {
    const groups = rows((await read("bing_get_asset_groups", { campaignId })).AssetGroups).filter(g => g.Status !== "Deleted");
    const missing = [...wanted ?? []].filter(id => !groups.some(g => String(g.Id) === id));
    if (missing.length) throw new Error(`Asset groups ${missing.join(", ")} are not in campaign ${campaignId}. Nothing was prepared.`);
    const chosen = groups.filter(g => !wanted || wanted.has(String(g.Id)));
    if (!chosen.length) throw new Error(`Campaign ${campaignId} has no asset group to copy.`);
    if (level === "adset") names = copyNames(request.name, where, request.intoRef !== undefined ? [] : (into === campaignId ? groups : rows((await read("bing_get_asset_groups", { campaignId: into })).AssetGroups).filter(g => g.Status !== "Deleted")).map(g => g.Name));
    chosen.forEach((g, i) => {
      const data: Row = { ...pickClean(g, ["Name", "FinalUrls", "FinalMobileUrls", "Path1", "Path2", "BusinessName", "CallToAction", "TrackingUrlTemplate", "FinalUrlSuffix", "UrlCustomParameters"]) };
      if (names) data.Name = names.name(String(g.Name ?? g.Id), "asset group", 128);
      if (groupDates) Object.assign(data, groupDates);
      for (const field of ["Headlines", "LongHeadlines", "Descriptions", "Images", "Videos"]) { const links = bingAssets(g[field]); if (links) data[field] = links; }
      const themes = rows(g.AssetGroupSearchThemes).map(t => ({ SearchTheme: t.SearchTheme })).filter(t => typeof t.SearchTheme === "string");
      if (themes.length) data.AssetGroupSearchThemes = themes;
      steps.push({ id: `asset_group_${i + 1}`, label: `Create asset group ${String((names ? data.Name : g.Name) ?? g.Id)}`, tool: "bing_create_asset_group", phase: "build", arguments: { campaignId: parent, data } });
    });
    formats.add("responsive");
    what = `${chosen.length} asset group${chosen.length > 1 ? "s" : ""}`;
    if (level === "campaign") notes.push(`${what}. Audience signals of asset groups are not copied.`);
    else { what += `, into ${where}`; notes.push("Audience signals of asset groups are not copied."); }
  } else {
    const groups = rows((await read("bing_get_ad_groups", { campaignId, ...scope })).AdGroups).filter(g => g.Status !== "Deleted");
    const missing = [...wanted ?? []].filter(id => !groups.some(g => String(g.Id) === id));
    if (missing.length) throw new Error(`Ad groups ${missing.join(", ")} are not in campaign ${campaignId}. Nothing was prepared.`);
    const chosen = groups.filter(g => !wanted || wanted.has(String(g.Id)));
    if (!chosen.length) throw new Error(`Campaign ${campaignId} has no ad group to copy.`);
    if (level === "ad") {
      const group = chosen[0], from = String(group.Id), intoGroup = request.intoAdSetId ?? from;
      let groupCampaign: unknown = campaignId, groupId: unknown = intoGroup;
      if (request.intoRef !== undefined) {
        const r = obj(request.intoRef);
        if (r.campaignId === undefined || r.adGroupId === undefined) throw new Error("On Microsoft Advertising an ad is written under its campaign and ad group: pass intoRef as { campaignId, adGroupId }. Nothing was prepared.");
        groupCampaign = r.campaignId; groupId = r.adGroupId;
      } else if (intoGroup !== from) {
        let found = groups.find(g => String(g.Id) === intoGroup), home = campaignId;
        const others = sameType.filter(c => String(c.Id) !== campaignId && c.Status !== "Deleted" && (c.SubType === "AudienceVideoAds") === video && !feed(c));
        for (const c of others.slice(0, BING_SCAN)) {
          if (found) break;
          found = rows((await read("bing_get_ad_groups", { campaignId: String(c.Id), ...scope })).AdGroups).find(g => String(g.Id) === intoGroup && g.Status !== "Deleted");
          home = String(c.Id);
        }
        if (!found) throw new Error(`Ad group ${intoGroup} is not in ${article} ${type}${video ? " video" : ""} campaign of the selected Microsoft Advertising account ${accountId}${others.length > BING_SCAN ? ` (campaign ${campaignId} and ${BING_SCAN} others were read)` : ""}: ads go only into an ad group of their own kind. Nothing was prepared.`);
        if (found.AdGroupType !== group.AdGroupType) throw new Error(`Ad group ${intoGroup} is a ${String(found.AdGroupType)} ad group and ad group ${from} a ${String(group.AdGroupType)} one: ads go only into an ad group of the same type. Nothing was prepared.`);
        groupCampaign = home;
      }
      const ads = rows((await read("bing_get_ads", { campaignId, ...scope, adGroupId: from, adTypes })).Ads).filter(a => a.Status !== "Deleted");
      const missing = request.adIds!.filter(x => !ads.some(a => String(a.Id) === x));
      if (missing.length) throw new Error(`Ads ${missing.join(", ")} are not in ad group ${from}. Nothing was prepared.`);
      request.adIds!.forEach((adId, j) => {
        const ad = ads.find(a => String(a.Id) === adId)!, data = adData(ad);
        if (data === "type") throw new Error(`Ad ${adId} is a ${String(ad.Type)} ad, which Microsoft no longer creates or which needs a feed or an app. Nothing was prepared.`);
        if (data === "empty") throw new Error(`Ad ${adId} is the empty responsive ad Microsoft adds to each dynamic search ad group: it has nothing to copy. Nothing was prepared.`);
        steps.push({ id: `ad_${j + 1}`, label: `Create ${String(ad.Type)} ad`, tool: "bing_create_ad", phase: "build", arguments: { campaignId: groupCampaign, ...scope, adGroupId: groupId, data } });
      });
      const n = request.adIds!.length;
      what = `${n} ad${n > 1 ? "s" : ""} of ad group ${String(group.Name ?? from)}, into ${request.intoRef !== undefined ? "the media plan's ad group" : intoGroup === from ? "the same ad group" : `ad group ${intoGroup}`}`;
    } else {
      if (receiving !== campaign && chosen.some(g => g.AdGroupType === "SearchDynamic") && !rows(receiving.Settings).some(s => s.Type === "DynamicSearchAdsSetting"))
        throw new Error(`Campaign ${into} has no dynamic search ads setting, which a dynamic search ad group needs. Nothing was prepared.`);
      if (level === "adset") names = copyNames(request.name, where, request.intoRef !== undefined ? [] : (into === campaignId ? groups : rows((await read("bing_get_ad_groups", { campaignId: into, ...scope })).AdGroups).filter(g => g.Status !== "Deleted")).map(g => g.Name));
      let adCount = 0, skipped = 0;
      for (const [i, g] of chosen.entries()) {
        const groupStep = `ad_group_${i + 1}`, groupRef = ref(groupStep, "/AdGroupIds/0"), adGroupId = String(g.Id);
        const data: Row = pickClean(g, ["Name", "AdGroupType", "Language", "Network", "AdRotation", "TrackingUrlTemplate", "FinalUrlSuffix", "UrlCustomParameters", "Settings", "UsePredictiveTargeting", "AudienceAdsBidAdjustment"]);
        if (names) data.Name = names.name(String(g.Name ?? g.Id), "ad group", 256);
        for (const bid of ["CpcBid", "CpmBid", "CpvBid"]) if (Number(obj(g[bid]).Amount) > 0) data[bid] = { Amount: Number(obj(g[bid]).Amount) };
        if (groupDates) Object.assign(data, groupDates);
        else {
          const day = (d: unknown) => { const v = obj(d); return v.Year ? Date.UTC(Number(v.Year), Number(v.Month) - 1, Number(v.Day)) : NaN; };
          if (day(g.StartDate) > now) data.StartDate = g.StartDate;
          if (day(g.EndDate) > now) data.EndDate = g.EndDate;
          else if (Number.isFinite(day(g.EndDate))) notes.push(`Ad group ${String(g.Name)} had ended; its copy has no end date.`);
        }
        steps.push({ id: groupStep, label: `Create ad group ${String((names ? data.Name : g.Name) ?? g.Id)}`, tool: "bing_create_ad_group", phase: "build", arguments: { campaignId: parent, ...scope, data } });
        await criteria({ adGroupId }, groupStep, groupRef, g);
        if (search) {
          const keywords = rows((await read("bing_get_keywords", { campaignId, ...scope, adGroupId })).Keywords).filter(k => k.Status !== "Deleted");
          keywords.forEach((k, j) => {
            const kw: Row = pickClean(k, ["Text", "MatchType", "Param1", "Param2", "Param3", "FinalUrls", "FinalMobileUrls", "TrackingUrlTemplate", "FinalUrlSuffix", "UrlCustomParameters"]);
            for (const p of ["Param1", "Param2", "Param3"]) if (kw[p] === "") delete kw[p];
            if (Number(obj(k.Bid).Amount) > 0) kw.Bid = { Amount: Number(obj(k.Bid).Amount) };
            steps.push({ id: `${groupStep}_keyword_${j + 1}`, label: `Keyword ${String(k.Text)}`, tool: "bing_create_keyword", phase: "build", arguments: { campaignId: parent, ...scope, adGroupId: groupRef, data: kw } });
          });
          await negatives({ adGroupId }, groupStep, groupRef);
          await extensions({ adGroupId }, groupStep, groupRef);
        }
        if (!request.includeAds) continue;
        const ads = rows((await read("bing_get_ads", { campaignId, ...scope, adGroupId, adTypes })).Ads).filter(a => a.Status !== "Deleted");
        ads.forEach((ad, j) => {
          const data = adData(ad);
          if (data === "type") { skipped++; return; }
          if (data === "empty") return;
          adCount++;
          steps.push({ id: `${groupStep}_ad_${j + 1}`, label: `Create ${String(ad.Type)} ad`, tool: "bing_create_ad", phase: "build", arguments: { campaignId: parent, ...scope, adGroupId: groupRef, data } });
        });
      }
      if (skipped) notes.push(`${skipped} ad${skipped > 1 ? "s" : ""} of a type Microsoft no longer creates or that needs a feed or an app (expanded text, product, app install) are not copied.`);
      what = `${chosen.length} ad group${chosen.length > 1 ? "s" : ""}${request.includeAds ? ` and ${adCount} ad${adCount === 1 ? "" : "s"}` : ", without their ads"}`;
      if (level === "campaign") notes.unshift(`${what}.`);
      else what += `, into ${where}`;
    }
  }
  if (names?.renamed.length) notes.push(`Renamed to stay unique in ${where}: ${names.renamed.join(", ")}.`);
  if (steps.length > 1200) throw new Error(`This copy needs ${steps.length} steps; the Launcher runs at most 1200 per account. Copy fewer ad groups at a time with adSetIds.`);
  const sourceName = `Microsoft Advertising ${type} campaign ${String(campaign.Name ?? campaignId)} (${campaignId})`;
  return {
    title: copyTitle(request, String(campaign.Name ?? campaignId)),
    brief: (level === "campaign" ? `Copy of ${sourceName}, recreated from its own ${search ? "settings, targeting, keywords, negative keywords and ads; the copy is attached to the same ad extensions" : pmax ? "settings, targeting and asset groups" : "settings, targeting and ads"}. Everything is created paused. ${notes.join(" ")}`
      : `Copy of ${sourceName}: ${what}, recreated from their own ${level === "ad" ? "content" : pmax ? "settings and assets" : `settings, targeting${search ? ", keywords, negative keywords" : ""}${request.includeAds ? " and ads" : ""}${search ? ", and attached to the same ad extensions" : ""}`}. Everything is created paused. ${notes.join(" ")}`).trim(),
    intent: "create",
    activate: false,
    assets: [],
    targets: [{ id: "microsoft", platform: "bing_ads", accountId, currency, formats: formats.size ? [...formats] : ["text"], steps }],
  };
}

const SNAP_CAMPAIGN = ["start_time", "end_time", "daily_budget_micro", "lifetime_spend_cap_micro", "objective_v2_properties", "buy_model", "measurement_spec", "regulations", "pacing_level", "shared_properties", "mobile_app_properties"];
const SNAP_SQUAD = ["type", "start_time", "end_time", "targeting", "placement_v2", "billing_event", "optimization_goal", "bid_strategy", "bid_micro", "daily_budget_micro", "lifetime_budget_micro", "delivery_constraint", "event_sources", "pixel_id", "pacing_type", "conversion_window", "brand_safety_config", "forced_view_setting", "cap_and_exclusion_config", "ad_scheduling_config"];
const snapRef = (step: string, path: string) => ({ $ref: `${step}#${path}`, sample: "00000000-0000-4000-8000-000000000000" });
const snapBudget = /^(daily_budget_micro|lifetime_budget_micro|lifetime_spend_cap_micro|bid_micro)$/;

async function snapPages(call: ExecuteTool, tool: string, collection: string, singular: string, adAccountId: string, maxPages = 20): Promise<Row[]> {
  const out: Row[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = nativePayload(await call(tool, { adAccountId, limit: 1000, ...(cursor ? { cursor } : {}) }));
    out.push(...rows(result[collection]).map(r => obj(r[singular])).filter(r => typeof r.id === "string"));
    const link = obj(result.paging).next_link;
    const next = typeof link === "string" ? new URL(link).searchParams.get("cursor") ?? undefined : undefined;
    if (!next || next === cursor) return out;
    cursor = next;
  }
  throw new Error(`${tool} returned more than ${maxPages * 1000} objects. Copy fewer ad squads at a time with adSetIds.`);
}
const snapEntity = async (call: ExecuteTool, adAccountId: string, kind: string, entityId: string) => nativePayload(await call("snapchat_get_entity", { adAccountId, kind, entityId }));

const snapCompact = (value: unknown): unknown => Array.isArray(value) ? value.map(snapCompact)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, snapCompact(v)])) : value;

export function snapSettings(row: Row, fields: string[]): Row {
  const out: Row = {};
  for (const key of fields) {
    const value = row[key];
    if (value === null || value === undefined || value === "" || snapBudget.test(key) && !(Number(value) > 0)) continue;
    out[key] = snapCompact(value);
  }
  const targeting = obj(out.targeting);
  if (Object.keys(targeting).length) {
    const expansion = Object.fromEntries(Object.entries(obj(targeting.auto_expansion_options)).filter(([, v]) => obj(v).enabled !== true));
    const { auto_expansion_options: _defaults, ...rest } = targeting;
    out.targeting = Object.keys(expansion).length ? { ...rest, auto_expansion_options: expansion } : rest;
  }
  return out;
}

async function snapFormat(call: ExecuteTool, adAccountId: string, creative: Row): Promise<Target["formats"][number]> {
  if (creative.type === "COMPOSITE") return "story";
  if (creative.type === "COLLECTION") return "collection";
  if (["APP_INSTALL", "DEEP_LINK"].includes(String(creative.type))) return "app_store";
  if (typeof creative.top_snap_media_id !== "string") return "image";
  return (await snapEntity(call, adAccountId, "media", creative.top_snap_media_id)).type === "VIDEO" ? "video" : "image";
}

export async function snapDuplicatePlan(input: DuplicateRequest, call: ExecuteTool, now = Date.now()): Promise<LaunchPlan> {
  const request = copyRequest(input), plan = rebuildOverrides(request);
  const { accountId, campaignId, level } = request;
  const campaign = await snapEntity(call, accountId, "campaign", campaignId).catch(() => undefined);
  if (!campaign || campaign.id !== campaignId) throw new Error(`Campaign ${campaignId} is not in the selected Snapchat account ${accountId}. Nothing was prepared.`);
  if (campaign.buy_model === "RESERVED") throw new Error("Reserved (Reach and Frequency) Snapchat campaigns cannot be created through the API. Nothing was prepared.");
  if (Object.keys(obj(campaign.product_properties)).length) throw new Error("This campaign promotes a product catalog. Catalog campaigns are not copied; prepare them from the catalog instead.");
  const account = nativePayload(await call("snapchat_health_check", { adAccountId: accountId }));
  const currency = typeof account.currency === "string" ? account.currency : "";
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Snap did not return the account currency. Nothing was prepared.");

  const squads = (await snapPages(call, "snapchat_get_adsquads", "adsquads", "adsquad", accountId)).filter(s => s.campaign_id === campaignId);
  const wanted = request.adSetIds ? new Set(request.adSetIds) : undefined;
  if (wanted) {
    const missing = [...wanted].filter(id => !squads.some(s => s.id === id));
    if (missing.length) throw new Error(`Ad squads ${missing.join(", ")} are not in campaign ${campaignId}. Nothing was prepared.`);
  }
  const listed = squads.filter(s => !wanted || wanted.has(String(s.id)));
  if (!listed.length) throw new Error(`Campaign ${campaignId} has no ad squad to copy.`);
  const chosen = await Promise.all(listed.map(s => snapEntity(call, accountId, "adsquad", String(s.id))));
  const unbuilt = (s: Row) => Object.keys(obj(s.product_properties)).length || s.story_ad_creative_type || s.delivery_constraint === "REACH_AND_FREQUENCY";
  const skippedSquads = chosen.filter(unbuilt);
  const copied = chosen.filter(s => !skippedSquads.includes(s));
  if (!copied.length) throw new Error(`Campaign ${campaignId} only has catalog or reserved ad squads, which are not copied.`);

  const smart = campaign.pacing_level === "CAMPAIGN";
  const objective = (c: Row) => String(obj(c.objective_v2_properties).objective_v2_type ?? c.objective ?? "");
  const steps: Step[] = [];
  const formats = new Set<Target["formats"][number]>();
  const skipped: string[] = [];
  const creatives = new Map<string, Row>();
  let adCount = 0;
  const adStep = async (ad: Row, id: string, parentId: unknown, rename?: string) => {
    const name = String(ad.name ?? ad.id);
    if (typeof ad.creative_id !== "string" || typeof ad.type !== "string") { skipped.push(name); return; }
    if (!creatives.has(ad.creative_id)) creatives.set(ad.creative_id, await snapEntity(call, accountId, "creative", ad.creative_id));
    const creative = creatives.get(ad.creative_id)!;
    if (creative.render_type === "DYNAMIC" || creative.dynamic_render_properties || Object.keys(obj(creative.product_properties)).length) { skipped.push(name); return; }
    formats.add(await snapFormat(call, accountId, creative));
    steps.push({ id, label: `Create ad ${rename ?? name}`, tool: "snapchat_create_ad", phase: "build", arguments: { parentId, spec: { name: rename ?? name, type: ad.type, creative_id: ad.creative_id } } });
    adCount++;
  };

  if (level === "ad") {
    const squad = copied[0], parent: unknown = request.intoRef ?? request.intoAdSetId ?? squad.id;
    if (request.intoRef === undefined && parent !== squad.id) {
      const target = await snapEntity(call, accountId, "adsquad", String(parent)).catch(() => undefined);
      const owner = target && target.id === parent ? await snapEntity(call, accountId, "campaign", String(target.campaign_id)).catch(() => undefined) : undefined;
      if (!target || !owner) throw new Error(`Ad squad ${parent} is not in the selected Snapchat account ${accountId}. Nothing was prepared.`);
      if (unbuilt(target) || owner.buy_model === "RESERVED") throw new Error(`Ad squad ${parent} is a catalog or reserved ad squad, where copies are not created. Nothing was prepared.`);
      if (target.type !== squad.type) throw new Error(`Ad squad ${parent} is of type ${String(target.type)} and the ads' own ad squad ${String(squad.type)}. Nothing was prepared.`);
      if (objective(owner) !== objective(campaign)) throw new Error(`Ad squad ${parent} belongs to a campaign with the objective ${objective(owner)}, and the ads to one with ${objective(campaign)}: an ad's type follows its campaign's objective. Nothing was prepared.`);
    }
    const ads = (await snapPages(call, "snapchat_get_ads", "ads", "ad", accountId)).filter(a => a.ad_squad_id === squad.id);
    const missing = request.adIds!.filter(id => !ads.some(a => a.id === id));
    if (missing.length) throw new Error(`Ads ${missing.join(", ")} are not in ad squad ${squad.id}. Nothing was prepared.`);
    for (const [j, id] of request.adIds!.entries()) await adStep(ads.find(a => a.id === id)!, `ad_${j + 1}`, parent, request.name);
    if (!steps.length) throw new Error(`Ads ${request.adIds!.join(", ")} are catalog ads, which are not copied. Nothing was prepared.`);
  } else {
    const receivingId = request.intoCampaignId ?? campaignId;
    let receiving: Row | undefined = level === "adset" && request.intoRef === undefined ? campaign : undefined;
    if (receiving && receivingId !== campaignId) {
      const target = await snapEntity(call, accountId, "campaign", receivingId).catch(() => undefined);
      if (!target || target.id !== receivingId) throw new Error(`Campaign ${receivingId} is not in the selected Snapchat account ${accountId}. Nothing was prepared.`);
      if (target.buy_model === "RESERVED" || Object.keys(obj(target.product_properties)).length) throw new Error(`Campaign ${receivingId} is a reserved or catalog campaign, where copies are not created. Nothing was prepared.`);
      if (objective(target) !== objective(campaign)) throw new Error(`Campaign ${receivingId} has the objective ${objective(target)} and the copied ad squads ${objective(campaign)}: their goals and ads follow their objective. Nothing was prepared.`);
      receiving = target;
    }
    const campaignSpec = snapSettings(campaign, SNAP_CAMPAIGN);
    if (!campaignSpec.objective_v2_properties && typeof campaign.objective === "string") campaignSpec.objective = campaign.objective;
    const per = plan.budget && !plan.budget.onCampaign ? Math.round(rebuildShare(plan.budget.amount, copied.length) * 1e6) : 0;
    const squadSpecs = copied.map(s => {
      const spec = snapSettings(s, SNAP_SQUAD);
      if (smart) { delete spec.daily_budget_micro; delete spec.lifetime_budget_micro; if (spec.delivery_constraint !== "LIFETIME_BUDGET") delete spec.delivery_constraint; }
      if (spec.bid_strategy === "AUTO_BID") delete spec.bid_micro;
      if (plan.budget) {
        delete spec.daily_budget_micro; delete spec.lifetime_budget_micro;
        spec.delivery_constraint = plan.budget.lifetime ? "LIFETIME_BUDGET" : "DAILY_BUDGET";
        if (per) spec[plan.budget.lifetime ? "lifetime_budget_micro" : "daily_budget_micro"] = per;
      }
      return { name: level === "adset" && request.name ? request.name : String(s.name ?? s.id), spec };
    });
    if (level === "campaign" && plan.budget) {
      const shared = campaignSpec.shared_properties;
      for (const key of ["daily_budget_micro", "lifetime_spend_cap_micro", "pacing_level", "shared_properties"]) delete campaignSpec[key];
      if (plan.budget.onCampaign) {
        const goals = new Set(squadSpecs.map(s => s.spec.optimization_goal)), bids = new Set(squadSpecs.map(s => s.spec.bid_strategy ?? "AUTO_BID"));
        if (!(smart && shared) && (goals.size > 1 || bids.size > 1)) throw new Error("A Snapchat campaign budget (Smart Budgets) shares one optimization goal and one bid strategy across its ad squads, and the copied ad squads have several. Nothing was prepared.");
        Object.assign(campaignSpec, { pacing_level: "CAMPAIGN", shared_properties: smart && shared ? shared : { shared_optimization_goal: [...goals][0], shared_ad_squad_bid_strategy: [...bids][0] },
          [plan.budget.lifetime ? "lifetime_spend_cap_micro" : "daily_budget_micro"]: Math.round(plan.budget.amount * 1e6) });
      }
    }
    const iso = (ms: number) => new Date(ms).toISOString();
    if (plan.start !== undefined || plan.end !== undefined) {
      for (const { name, spec } of squadSpecs) {
        const start = Date.parse(String(spec.start_time)), end = Date.parse(String(spec.end_time));
        if (plan.start !== undefined) { if (plan.end === undefined && Number.isFinite(start) && Number.isFinite(end)) spec.end_time = iso(plan.start + end - start); spec.start_time = iso(plan.start); }
        if (plan.end === null) delete spec.end_time; else if (plan.end !== undefined) spec.end_time = iso(plan.end);
        if (Date.parse(String(spec.end_time)) <= Date.parse(String(spec.start_time))) throw new Error(`overrides.end comes before the start of ad squad ${name}. Nothing was prepared.`);
      }
      if (level === "campaign") {
        const ends = squadSpecs.map(s => Date.parse(String(s.spec.end_time)));
        if (plan.start !== undefined) campaignSpec.start_time = iso(plan.start);
        if (ends.every(Number.isFinite)) campaignSpec.end_time = iso(Math.max(...ends)); else delete campaignSpec.end_time;
      }
    }
    const windows = [...level === "campaign" ? [campaignSpec] : [], ...squadSpecs.map(s => s.spec)];
    const earliest = Math.min(...windows.map(s => Date.parse(String(s.start_time))).filter(Number.isFinite));
    if (Number.isFinite(earliest) && earliest < now + 15 * 60_000) {
      const shift = Math.ceil((now + 30 * 60_000) / 60_000) * 60_000 - earliest;
      for (const spec of windows)
        for (const key of ["start_time", "end_time"]) if (typeof spec[key] === "string" && Number.isFinite(Date.parse(spec[key]))) spec[key] = new Date(Date.parse(spec[key]) + shift).toISOString();
    }
    const open = plan.budget?.lifetime && squadSpecs.find(s => !s.spec.end_time);
    if (open) throw new Error(`A lifetime budget needs an end date, and ad squad ${open.name} has none. Nothing was prepared.`);
    if (receiving) {
      const pooled = receiving.pacing_level === "CAMPAIGN", shared = obj(receiving.shared_properties);
      const holder = (c: Row) => c.pacing_level !== "CAMPAIGN" ? "ad squad budgets" : Number(c.lifetime_spend_cap_micro) > 0 && !(Number(c.daily_budget_micro) > 0) ? "a lifetime Smart Budget" : "a daily Smart Budget";
      if (plan.budget && pooled) throw new Error(`Campaign ${receivingId} runs on a Smart Budget, where Snap refuses ad squads with a budget of their own. Nothing was prepared.`);
      if (!plan.budget && holder(receiving) !== holder(campaign)) throw new Error(`Campaign ${receivingId} runs on ${holder(receiving)} and the copied ad squads come from a campaign on ${holder(campaign)}: their budgets would not fit. Copy them into a campaign budgeted the same way. Nothing was prepared.`);
      if (pooled) for (const { name, spec } of squadSpecs)
        for (const [native, key] of Object.entries({ optimization_goal: "shared_optimization_goal", bid_strategy: "shared_ad_squad_bid_strategy", conversion_window: "shared_conversion_window", pixel_id: "shared_pixel_id" }))
          if (shared[key] != null && JSON.stringify(shared[key]) !== JSON.stringify(spec[native])) throw new Error(`Campaign ${receivingId} shares ${key} ${String(shared[key])} across its ad squads (Smart Budgets), and ad squad ${name} has ${native} ${String(spec[native] ?? "unset")}. Nothing was prepared.`);
      const ends = Date.parse(String(receiving.end_time ?? "")), first = Math.min(...squadSpecs.map(s => Date.parse(String(s.spec.start_time))).filter(Number.isFinite));
      if (Number.isFinite(ends) && (ends <= now || ends <= first)) throw new Error(`Campaign ${receivingId} ends ${String(receiving.end_time)}, before the copied ad squads would start. Nothing was prepared.`);
    }

    const parent = level === "campaign" ? snapRef("campaign", "/campaigns/0/campaign/id") : request.intoRef ?? receivingId;
    if (level === "campaign") steps.push({ id: "campaign", label: `Create campaign ${request.name}`, tool: "snapchat_create_campaign", phase: "build", arguments: { spec: { ...campaignSpec, name: request.name } } });
    const ads = request.includeAds ? await snapPages(call, "snapchat_get_ads", "ads", "ad", accountId) : [];
    for (const [i, squad] of copied.entries()) {
      const squadStep = `adsquad_${i + 1}`;
      steps.push({ id: squadStep, label: `Create ad squad ${squadSpecs[i].name}`, tool: "snapchat_create_adsquad", phase: "build", arguments: { parentId: parent, spec: { ...squadSpecs[i].spec, name: squadSpecs[i].name } } });
      for (const [j, ad] of ads.filter(a => a.ad_squad_id === squad.id).entries()) await adStep(ad, `ad_${i + 1}_${j + 1}`, snapRef(squadStep, "/adsquads/0/adsquad/id"));
    }
  }
  if (steps.length > 1200) throw new Error(`This copy needs ${steps.length} steps; the Launcher runs at most 1200 per account. Copy fewer ad squads at a time with adSetIds.`);
  const notes = [
    skippedSquads.length ? `Catalog or reserved ad squads not copied: ${skippedSquads.map(s => String(s.name ?? s.id)).join(", ")}.` : "",
    skipped.length ? `Catalog ads not copied: ${skipped.join(", ")}.` : "",
  ].filter(Boolean).join(" ");
  const where = level === "ad" ? `, into ${request.intoRef !== undefined ? "an ad squad of this proposal" : request.intoAdSetId && request.intoAdSetId !== copied[0].id ? `ad squad ${request.intoAdSetId}` : "the same ad squad"}`
    : level === "adset" ? `, into ${request.intoRef !== undefined ? "a campaign of this proposal" : request.intoCampaignId && request.intoCampaignId !== campaignId ? `campaign ${request.intoCampaignId}` : "the same campaign"}` : "";
  const what = level === "ad" ? `${adCount} ad${adCount === 1 ? "" : "s"} of ad squad ${String(copied[0].name ?? copied[0].id)}${where}, recreated on their own creatives`
    : `${copied.length} ad squad${copied.length > 1 ? "s" : ""}${request.includeAds ? ` and ${adCount} ad${adCount === 1 ? "" : "s"}` : ", without their ads"}${where}, recreated from their own settings; the ads reuse their creatives`;
  const planned = [plan.start !== undefined || plan.end !== undefined ? "dates" : "", plan.budget ? "budget" : ""].filter(Boolean).join(" and ");
  return {
    title: copyTitle(request, String(campaign.name ?? campaignId)),
    brief: `Copy of Snapchat ${smart ? "Smart Budgets " : ""}campaign ${String(campaign.name ?? campaignId)} (${campaignId}): ${what}.${planned ? ` Their ${planned} come from the media plan.` : ""} Everything is created paused.${level === "ad" ? "" : " Schedules already started move forward together, durations kept."}${notes ? " " + notes : ""}`,
    intent: "create",
    activate: false,
    assets: [],
    targets: [{ id: "snapchat", platform: "snapchat_ads", accountId, currency, formats: formats.size ? [...formats] : ["image"], steps }],
  };
}

async function xPages(call: ExecuteTool, tool: string, args: Row, maxPages = 20): Promise<Row[]> {
  const out: Row[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = nativePayload(await call(tool, { ...args, count: 1000, ...(cursor ? { cursor } : {}) }));
    out.push(...rows(result.data));
    const next = result.next_cursor;
    if (typeof next !== "string" || !next || next === cursor) return out;
    cursor = next;
  }
  throw new Error(`${tool} returned more than ${maxPages * 1000} objects. Copy fewer line items at a time with adSetIds.`);
}
const X_LINE_ITEM = ["name", "objective", "product_type", "bid_strategy", "goal", "daily_budget_amount_local_micro", "total_budget_amount_local_micro", "audience_expansion",
  "standard_delivery", "advertiser_domain", "primary_web_event_tag", "android_app_store_identifier", "ios_app_store_identifier"];
const xList = (v: unknown) => Array.isArray(v) ? v.filter(x => typeof x === "string" && x).join(",") : typeof v === "string" ? v : "";

async function readReceiving(call: ExecuteTool, what: string, tool: string, args: Row): Promise<Row> {
  try { return nativePayload(await call(tool, args)); }
  catch (e) { throw new Error(`${what} could not be read in the selected account (${(e instanceof Error ? e.message : String(e)).slice(0, 200)}). Nothing was prepared.`); }
}
function mediaPlanBudget(o: DuplicateRequest["overrides"]): { lifetime: boolean; amount: number } | null {
  if (o?.dailyBudget != null && o.lifetimeBudget != null) throw new Error("A copy takes one budget, daily or lifetime. Nothing was prepared.");
  const amount = o?.dailyBudget ?? o?.lifetimeBudget;
  if (amount == null) return null;
  if (!(amount > 0)) throw new Error("The media plan budget must be positive. Nothing was prepared.");
  return { lifetime: o?.dailyBudget == null, amount };
}
const mediaPlanMicros = (amount: number, count: number) => Math.floor(Math.round(amount * 100) / count) * 10_000;
const mediaPlanTime = (value: string) => {
  const t = Date.parse(value);
  if (!Number.isFinite(t)) throw new Error(`The media plan date ${value} is not a date. Nothing was prepared.`);
  return t;
};

export async function xDuplicatePlan(input: DuplicateRequest, call: ExecuteTool, now = Date.now()): Promise<LaunchPlan> {
  const request = copyRequest(input);
  const { accountId, campaignId, level } = request;
  if (level === "ad" && request.name) throw new Error("X promoted posts have no name of their own (the post is the ad): omit name to copy them. Nothing was prepared.");
  const campaign = obj(nativePayload(await call("x_ads_get_campaign", { account_id: accountId, campaign_id: campaignId })).data);
  if (String(campaign.id ?? "") !== campaignId || campaign.deleted === true) throw new Error(`Campaign ${campaignId} is not in the selected X Ads account ${accountId}. Nothing was prepared.`);
  const currency = typeof campaign.currency === "string" ? campaign.currency : "";
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("X did not return the campaign currency. Nothing was prepared.");
  if (level === "campaign" && typeof campaign.funding_instrument_id !== "string") throw new Error("X did not return the campaign funding instrument. Nothing was prepared.");

  const items = (await xPages(call, "x_ads_list_line_items", { account_id: accountId, campaign_ids: campaignId })).filter(l => l.deleted !== true && String(l.campaign_id) === campaignId);
  const wanted = request.adSetIds ? new Set(request.adSetIds) : undefined;
  if (wanted) {
    const missing = [...wanted].filter(id => !items.some(l => String(l.id) === id));
    if (missing.length) throw new Error(`Line items ${missing.join(", ")} are not in campaign ${campaignId}. Nothing was prepared.`);
  }
  const chosen = items.filter(l => !wanted || wanted.has(String(l.id)));
  if (!chosen.length) throw new Error(`Campaign ${campaignId} has no line item to copy.`);
  const livePosts = async (lineItemId: string) => (await xPages(call, "x_ads_list_promoted_posts", { account_id: accountId, line_item_ids: lineItemId }))
    .filter(p => p.deleted !== true && typeof p.tweet_id === "string" && String(p.line_item_id) === lineItemId);

  const steps: Step[] = [];
  const notes: string[] = [], plan: string[] = [];
  let adCount = 0;
  if (level === "ad") {
    const source = chosen[0], sourceId = String(source.id), into: unknown = request.intoRef ?? request.intoAdSetId ?? sourceId;
    const posts = await livePosts(sourceId);
    const missing = request.adIds!.filter(id => !posts.some(p => String(p.id) === id));
    if (missing.length) throw new Error(`Promoted posts ${missing.join(", ")} are not in line item ${sourceId}. Nothing was prepared.`);
    const copied = request.adIds!.map(id => posts.find(p => String(p.id) === id)!);
    if (request.intoRef === undefined) {
      let present = posts;
      if (into !== sourceId) {
        const item = obj((await readReceiving(call, `Line item ${into}`, "x_ads_get_line_item", { account_id: accountId, line_item_id: into })).data);
        if (String(item.id ?? "") !== into || item.deleted === true) throw new Error(`Line item ${into} is not in the selected X Ads account ${accountId}. Nothing was prepared.`);
        if (item.objective !== source.objective || item.product_type !== source.product_type) throw new Error(`Line item ${into} is ${String(item.objective)} ${String(item.product_type)}; these posts run on ${String(source.objective)} ${String(source.product_type)}. Copy them into a line item with the same objective. Nothing was prepared.`);
        if (item.entity_status === "ACTIVE") throw new Error(`Line item ${into} is active, and an X promoted post serves as soon as it is attached. Pause the line item or copy into a paused one. Nothing was prepared.`);
        present = await livePosts(String(into));
      }
      const already = copied.filter(p => present.some(q => q.tweet_id === p.tweet_id)).map(p => String(p.tweet_id));
      if (already.length) throw new Error(`Line item ${into} already promotes post${already.length > 1 ? "s" : ""} ${already.join(", ")}, and X promotes a post once per line item: copy into another line item with intoAdSetId. Nothing was prepared.`);
    }
    for (const [j, p] of copied.entries()) {
      steps.push({ id: `promote_${j + 1}`, label: `Promote post ${String(p.tweet_id)}`, tool: "x_ads_promote_post", phase: "build", arguments: { line_item_id: into, tweet_ids: p.tweet_id } });
      adCount++;
    }
  } else {
    let parent: unknown = request.intoRef ?? request.intoCampaignId ?? campaignId;
    if (level === "campaign") {
      steps.push({ id: "campaign", label: `Create campaign ${request.name}`, tool: "x_ads_create_campaign", phase: "build",
        arguments: { funding_instrument_id: campaign.funding_instrument_id, name: request.name, ...(typeof campaign.purchase_order_number === "string" && campaign.purchase_order_number ? { purchase_order_number: campaign.purchase_order_number } : {}) } });
      parent = ref("campaign", "/data/id");
    } else if (request.intoRef === undefined && parent !== campaignId) {
      const into = obj((await readReceiving(call, `Campaign ${parent}`, "x_ads_get_campaign", { account_id: accountId, campaign_id: parent })).data);
      if (String(into.id ?? "") !== parent || into.deleted === true) throw new Error(`Campaign ${parent} is not in the selected X Ads account ${accountId}. Nothing was prepared.`);
      const objectives = new Set((await xPages(call, "x_ads_list_line_items", { account_id: accountId, campaign_ids: String(parent) })).filter(l => l.deleted !== true && String(l.campaign_id) === parent).map(l => String(l.objective)));
      const other = chosen.find(l => objectives.size > 0 && !objectives.has(String(l.objective)));
      if (other) throw new Error(`Campaign ${parent} runs ${[...objectives].join(", ")} line items and line item ${String(other.id)} is ${String(other.objective)}: copy it into a campaign with the same objective. Nothing was prepared.`);
    }
    const o = request.overrides, budget = mediaPlanBudget(o);
    const ids = chosen.map(l => String(l.id)).join(",");
    const criteria = (await xPages(call, "x_ads_list_targeting_criteria", { account_id: accountId, line_item_ids: ids })).filter(c => c.deleted !== true);
    const promoted = request.includeAds ? (await xPages(call, "x_ads_list_promoted_posts", { account_id: accountId, line_item_ids: ids })).filter(p => p.deleted !== true) : [];
    for (const [i, item] of chosen.entries()) {
      const config = Object.fromEntries(X_LINE_ITEM.filter(k => item[k] !== null && item[k] !== undefined && item[k] !== "").map(k => [k, item[k]])) as Row;
      if (level === "adset" && request.name) config.name = request.name;
      if (budget) {
        const share = mediaPlanMicros(budget.amount, chosen.length), daily = Number(config.daily_budget_amount_local_micro);
        if (budget.lifetime) Object.assign(config, { total_budget_amount_local_micro: share, daily_budget_amount_local_micro: daily > 0 ? Math.min(daily, share) : share });
        else { config.daily_budget_amount_local_micro = share; delete config.total_budget_amount_local_micro; }
      }
      if (!(Number(config.daily_budget_amount_local_micro) > 0)) throw new Error(`Line item ${String(item.id)} has no daily budget; X Ads line items are created with one. Nothing was prepared.`);
      if (config.bid_strategy !== "AUTO" && Number(item.bid_amount_local_micro) > 0) config.bid_amount_local_micro = item.bid_amount_local_micro;
      if ((item.objective === "APP_INSTALLS" || item.goal === "LINK_CLICKS" || item.goal === "SITE_VISITS") && typeof item.pay_by === "string") config.pay_by = item.pay_by;
      if (Number(item.frequency_cap) > 0 && Number(item.duration_in_days) > 0) Object.assign(config, { frequency_cap: item.frequency_cap, duration_in_days: item.duration_in_days });
      const placements = xList(item.placements), categories = xList(item.categories);
      if (!placements) throw new Error(`Line item ${String(item.id)} has no placement. Nothing was prepared.`);
      Object.assign(config, { placements, ...(categories ? { categories } : {}) });
      let start = o?.start ? mediaPlanTime(o.start) : Date.parse(String(item.start_time)), end = item.end_time ? Date.parse(String(item.end_time)) : NaN;
      if (!Number.isFinite(start)) throw new Error(`Line item ${String(item.id)} has no start time. Nothing was prepared.`);
      if (!o?.start && start < now + 15 * 60_000) {
        const moved = Math.ceil((now + 30 * 60_000) / 60_000) * 60_000;
        if (Number.isFinite(end)) end = moved + Math.max(end - start, 24 * 3600_000);
        start = moved;
        notes.push(`${String(item.name ?? item.id)} starts ${new Date(start).toISOString()}.`);
      }
      if (o?.end !== undefined) end = o.end === null ? NaN : mediaPlanTime(o.end);
      config.start_time = new Date(start).toISOString().replace(".000Z", "Z");
      if (Number.isFinite(end)) config.end_time = new Date(end).toISOString().replace(".000Z", "Z");
      const itemStep = `line_item_${i + 1}`;
      steps.push({ id: itemStep, label: `Create line item ${String(config.name ?? item.id)}`, tool: "x_ads_create_line_item", phase: "build", arguments: { campaign_id: parent, ...config } });
      const app = Boolean(item.android_app_store_identifier || item.ios_app_store_identifier);
      for (const [j, c] of criteria.filter(c => String(c.line_item_id) === String(item.id)).entries()) {
        if (app && c.targeting_type === "PLATFORM") continue;
        if (typeof c.targeting_type !== "string" || typeof c.targeting_value !== "string") continue;
        steps.push({ id: `targeting_${i + 1}_${j + 1}`, label: `Target ${c.targeting_type} ${String(c.name ?? c.targeting_value)}`, tool: "x_ads_add_targeting_criterion", phase: "build",
          arguments: { line_item_id: ref(itemStep, "/data/id"), targeting_type: c.targeting_type, targeting_value: c.targeting_value, operator_type: typeof c.operator_type === "string" ? c.operator_type : "EQ" } });
      }
      for (const [j, p] of promoted.filter(p => String(p.line_item_id) === String(item.id) && typeof p.tweet_id === "string").entries()) {
        steps.push({ id: `promote_${i + 1}_${j + 1}`, label: `Promote post ${String(p.tweet_id)}`, tool: "x_ads_promote_post", phase: "build", arguments: { line_item_id: ref(itemStep, "/data/id"), tweet_ids: p.tweet_id } });
        adCount++;
      }
    }
    if (budget && o?.budgetOn === "campaign") plan.push("X campaigns carry no budget, so the media plan's budget is split over the line items.");
    const dated = Boolean(o?.start) || o?.end !== undefined;
    if (dated || budget) plan.push(`Each line item takes ${dated ? `the media plan's dates${budget ? " and an equal share of its budget" : ""}` : "an equal share of the media plan's budget"}.`);
  }
  if (steps.length > 1200) throw new Error(`This copy needs ${steps.length} steps; the Launcher runs at most 1200 per account. Copy fewer line items at a time with adSetIds.`);
  const lines = `${chosen.length} line item${chosen.length > 1 ? "s" : ""}${request.includeAds ? ` and ${adCount} promoted post${adCount === 1 ? "" : "s"}` : ", without their posts"}`;
  const what = level === "ad" ? `${adCount} promoted post${adCount === 1 ? "" : "s"} of line item ${String(chosen[0].name ?? chosen[0].id)}, promoted again on ${request.intoRef !== undefined ? "a line item of this proposal" : `line item ${String(request.intoAdSetId ?? chosen[0].id)}`}`
    : level === "adset" ? `${lines}, into ${request.intoRef !== undefined ? "a campaign of this proposal" : request.intoCampaignId ? `campaign ${request.intoCampaignId}` : "the same campaign"}, recreated from their own settings and targeting` : `${lines}, recreated from their own settings and targeting`;
  const schedule = `${plan.length ? ` ${plan.join(" ")}` : ""}${notes.length ? ` Schedules already started: ${notes.join(" ")}` : ""}`;
  return {
    title: copyTitle(request, String(campaign.name ?? campaignId)),
    brief: `Copy of X Ads campaign ${String(campaign.name ?? campaignId)} (${campaignId}): ${what}.${level === "ad" ? " A promoted post has no status of its own: it serves with its line item, which is paused." : " The same posts are promoted again. Everything is created paused."}${schedule}`,
    intent: "create",
    activate: false,
    assets: [],
    targets: [{ id: "x", platform: "x_ads", accountId, currency, formats: ["existing_post"], steps }],
  };
}

const P_CAMPAIGN = ["daily_spend_cap", "lifetime_spend_cap", "is_campaign_budget_optimization", "is_flexible_daily_budgets", "start_time", "end_time", "tracking_urls", "intended_promotion_type"];
const P_AD_GROUP = ["name", "billable_event", "bid_strategy_type", "bid_in_micro_currency", "budget_in_micro_currency", "budget_type", "start_time", "end_time", "lifetime_frequency_cap",
  "optimization_goal_metadata", "pacing_delivery_type", "placement_group", "targeting_spec", "tracking_urls", "auto_targeting_enabled", "targeting_template_ids", "bid_multiplier"];
const P_AD = ["name", "creative_type", "destination_url", "carousel_destination_urls", "carousel_android_deep_links", "carousel_ios_deep_links", "android_deep_link", "ios_deep_link",
  "click_tracking_url", "view_tracking_url", "tracking_urls", "customizable_cta_type", "quiz_pin_data", "lead_form_id", "disclosure_type", "disclosure_url"];
const P_FORMAT: Record<string, Target["formats"][number]> = { REGULAR: "image", CAROUSEL: "carousel", VIDEO: "video", MAX_VIDEO: "video" };
const pinterestCopy = (row: Row, keys: string[]) => Object.fromEntries(keys.map(k => [k, row[k]]).filter(([k, v]) =>
  v !== null && v !== undefined && !(typeof v === "number" && v <= 0 && k !== "bid_multiplier") && !(v && typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length) && !(Array.isArray(v) && !v.length)));

async function pinterestPages(call: ExecuteTool, args: Row, maxPages = 20): Promise<Row[]> {
  const out: Row[] = [];
  let bookmark: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = nativePayload(await call("pinterest_get_account_entities", { ...args, entityStatuses: ["ACTIVE", "PAUSED"], pageSize: 100, ...(bookmark ? { bookmark } : {}) }));
    out.push(...rows(result.items));
    if (typeof result.bookmark !== "string" || !result.bookmark || result.bookmark === bookmark) return out;
    bookmark = result.bookmark;
  }
  throw new Error(`Pinterest returned more than ${maxPages * 100} ${String(args.entity).toLowerCase()} objects. Copy fewer ad groups at a time with adSetIds.`);
}

const P_MATCH_TYPES = ["BROAD", "PHRASE", "EXACT", "EXACT_NEGATIVE", "PHRASE_NEGATIVE"];
async function pinterestKeywords(call: ExecuteTool, accountId: string, parent: { campaignId: string } | { adGroupId: string }, maxPages = 20): Promise<Row[]> {
  const parentId = "campaignId" in parent ? parent.campaignId : parent.adGroupId;
  const out: Row[] = [];
  let bookmark: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = nativePayload(await call("pinterest_get_keyword_intelligence", { adAccountId: accountId, mode: "ASSIGNED", ...parent, pageSize: 100, ...(bookmark ? { bookmark } : {}) }));
    if (!Array.isArray(result.items)) throw new Error(`Pinterest did not return the keywords of ${parentId}. Nothing was prepared.`);
    out.push(...rows(result.items).filter(k => String(k.parent_id) === parentId && k.archived !== true));
    if (typeof result.bookmark !== "string" || !result.bookmark || result.bookmark === bookmark) return out;
    bookmark = result.bookmark;
  }
  throw new Error(`Pinterest returned more than ${maxPages * 100} keywords for ${parentId}. Nothing was prepared.`);
}

function pinterestKeywordSteps(id: string, label: string, parent: Row, keywords: Row[]): Step[] {
  const list = keywords.filter(k => P_MATCH_TYPES.includes(String(k.match_type))).map(k => ({ value: String(k.value), matchType: String(k.match_type) }));
  return Array.from({ length: Math.ceil(list.length / 200) }, (_, n) => ({ id: n ? `${id}_${n + 1}` : id, label, tool: "pinterest_create_keywords", phase: "build" as const, arguments: { ...parent, keywords: list.slice(n * 200, (n + 1) * 200) } }));
}

export async function pinterestDuplicatePlan(input: DuplicateRequest, call: ExecuteTool, now = Date.now()): Promise<LaunchPlan> {
  const request = copyRequest(input);
  const { accountId, campaignId, level } = request;
  const detail = (entity: string, entityId: string) => ({ adAccountId: accountId, entity, entityId });
  const campaign = obj(nativePayload(await call("pinterest_get_account_entities", detail("CAMPAIGN", campaignId))).data);
  if (String(campaign.id ?? "") !== campaignId || campaign.ad_account_id !== undefined && String(campaign.ad_account_id) !== accountId) throw new Error(`Campaign ${campaignId} is not in the selected Pinterest advertiser ${accountId}. Nothing was prepared.`);
  if (campaign.is_performance_plus === true) throw new Error("Performance+ campaigns are not copied: Pinterest only accepts their ad groups ACTIVE (4073), which needs an explicit exception. Prepare it with prepare_campaign_launch instead.");
  const account = obj(nativePayload(await call("pinterest_get_account_entities", detail("AD_ACCOUNT", accountId))).data);
  const currency = typeof account.currency === "string" ? account.currency : "";
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Pinterest did not return the advertiser currency. Nothing was prepared.");
  const receiving = async (id: string) => {
    const into = obj((await readReceiving(call, `Campaign ${id}`, "pinterest_get_account_entities", detail("CAMPAIGN", id))).data);
    if (String(into.id ?? "") !== id || into.ad_account_id !== undefined && String(into.ad_account_id) !== accountId) throw new Error(`Campaign ${id} is not in the selected Pinterest advertiser ${accountId}. Nothing was prepared.`);
    if (into.is_performance_plus === true) throw new Error(`Campaign ${id} is Performance+, which takes no manual copy (its ad groups run ACTIVE, 4073). Nothing was prepared.`);
    if (into.objective_type !== campaign.objective_type) throw new Error(`Campaign ${id} has the ${String(into.objective_type)} objective and campaign ${campaignId} ${String(campaign.objective_type)}: Pinterest builds billing, optimization and formats for the objective. Copy into a ${String(campaign.objective_type)} campaign. Nothing was prepared.`);
    return into;
  };

  const groups = await pinterestPages(call, { adAccountId: accountId, entity: "AD_GROUP", campaignIds: [campaignId] });
  const wanted = request.adSetIds ? new Set(request.adSetIds) : undefined;
  if (wanted) {
    const missing = [...wanted].filter(id => !groups.some(g => String(g.id) === id));
    if (missing.length) throw new Error(`Ad groups ${missing.join(", ")} are not in campaign ${campaignId}. Nothing was prepared.`);
  }
  const chosen = groups.filter(g => String(g.campaign_id) === campaignId && (!wanted || wanted.has(String(g.id))));
  if (!chosen.length) throw new Error(`Campaign ${campaignId} has no ad group to copy.`);
  const copyable = (ad: Row) => (Boolean(P_FORMAT[String(ad.creative_type)]) || ["QUIZ", "IDEA"].includes(String(ad.creative_type))) && typeof ad.pin_id === "string";
  const liveAds = async (groupId: string) => (await pinterestPages(call, { adAccountId: accountId, entity: "AD", adGroupIds: [groupId] })).filter(a => String(a.ad_group_id) === groupId);

  const steps: Step[] = [];
  const formats = new Set<Target["formats"][number]>();
  const skipped: string[] = [], plan: string[] = [];
  const keywords: Row[] = [];
  let adCount = 0, shift = 0;
  if (level === "ad") {
    const source = chosen[0], sourceId = String(source.id), into: unknown = request.intoRef ?? request.intoAdSetId ?? sourceId;
    if (request.intoRef === undefined && into !== sourceId) {
      const group = obj((await readReceiving(call, `Ad group ${into}`, "pinterest_get_account_entities", detail("AD_GROUP", String(into)))).data);
      if (String(group.id ?? "") !== into || group.ad_account_id !== undefined && String(group.ad_account_id) !== accountId) throw new Error(`Ad group ${into} is not in the selected Pinterest advertiser ${accountId}. Nothing was prepared.`);
      if (String(group.campaign_id) !== campaignId) await receiving(String(group.campaign_id));
    }
    const ads = await liveAds(sourceId);
    const missing = request.adIds!.filter(id => !ads.some(a => String(a.id) === id));
    if (missing.length) throw new Error(`Ads ${missing.join(", ")} are not in ad group ${sourceId}. Nothing was prepared.`);
    const copied = request.adIds!.map(id => ads.find(a => String(a.id) === id)!);
    const refused = copied.filter(a => !copyable(a)).map(a => String(a.name ?? a.id));
    if (refused.length) throw new Error(`Catalog and collection ads are not copied: ${refused.join(", ")}. Nothing was prepared.`);
    for (const [j, ad] of copied.entries()) {
      const name = request.name ?? String(ad.name ?? ad.id);
      formats.add(P_FORMAT[String(ad.creative_type)] ?? "image");
      steps.push({ id: `ad_${j + 1}`, label: `Create ad ${name}`, tool: "pinterest_create_ad", phase: "build", arguments: { adGroupId: into, pinId: ad.pin_id, configuration: { ...pinterestCopy(ad, P_AD), ...(request.name ? { name } : {}) } } });
      adCount++;
    }
  } else {
    const o = request.overrides, budget = mediaPlanBudget(o);
    const onCampaign = level === "campaign" && budget !== null && o?.budgetOn === "campaign";
    const cbo = budget ? onCampaign : campaign.is_campaign_budget_optimization === true;
    let parent: unknown = request.intoRef ?? request.intoCampaignId ?? campaignId;
    if (level === "adset" && request.intoRef === undefined) {
      const into = parent === campaignId ? campaign : await receiving(String(parent));
      if ((into.is_campaign_budget_optimization === true) !== cbo) throw new Error(cbo
        ? `Campaign ${parent} sets a budget on each ad group, and these ad groups run on their CBO campaign's budget: copy them into a CBO campaign. Nothing was prepared.`
        : `Campaign ${parent} optimizes its own budget (CBO), and Pinterest refuses an ad group budget there; these ad groups carry their own: copy them into a campaign without CBO. Nothing was prepared.`);
    }
    const starts = [...level === "campaign" ? [campaign.start_time] : [], ...chosen.map(g => g.start_time)].filter((t): t is number => typeof t === "number" && t > 0);
    const nowSeconds = Math.floor(now / 1000), earliest = starts.length ? Math.min(...starts) : undefined;
    shift = !o?.start && earliest !== undefined && earliest < nowSeconds + 900 ? Math.ceil((nowSeconds + 1800) / 60) * 60 - earliest : 0;
    const dated = (row: Row) => {
      for (const key of ["start_time", "end_time"]) if (typeof row[key] === "number") row[key] += shift;
      if (o?.start) row.start_time = Math.floor(mediaPlanTime(o.start) / 1000);
      if (o?.end === null) delete row.end_time;
      else if (o?.end !== undefined) row.end_time = Math.floor(mediaPlanTime(o.end) / 1000);
      return row;
    };
    if (level === "campaign") {
      const configuration = dated(pinterestCopy(campaign, P_CAMPAIGN));
      if (budget) {
        delete configuration.daily_spend_cap; delete configuration.lifetime_spend_cap;
        configuration.is_campaign_budget_optimization = onCampaign;
        if (onCampaign) configuration[budget.lifetime ? "lifetime_spend_cap" : "daily_spend_cap"] = mediaPlanMicros(budget.amount, 1);
        if (onCampaign && budget.lifetime && typeof configuration.end_time !== "number") throw new Error("Pinterest needs an end date for a lifetime campaign budget. Nothing was prepared.");
      }
      steps.push({ id: "campaign", label: `Create campaign ${request.name}`, tool: "pinterest_create_campaign", phase: "build", arguments: { name: request.name, objective: campaign.objective_type, configuration } });
      const negatives = await pinterestKeywords(call, accountId, { campaignId });
      keywords.push(...negatives);
      steps.push(...pinterestKeywordSteps("keywords_campaign", `Add the campaign negative keywords of ${request.name}`, { level: "campaign", campaignId: ref("campaign", "/result/items/0/data/id") }, negatives));
      parent = ref("campaign", "/result/items/0/data/id");
    }
    for (const [i, group] of chosen.entries()) {
      const groupConfig = dated(pinterestCopy(group, P_AD_GROUP));
      if (level === "adset" && request.name) groupConfig.name = request.name;
      if (groupConfig.budget_type === "CBO_ADGROUP") delete groupConfig.budget_type;
      if (budget) {
        delete groupConfig.budget_in_micro_currency; delete groupConfig.budget_type;
        if (!onCampaign) Object.assign(groupConfig, { budget_in_micro_currency: mediaPlanMicros(budget.amount, chosen.length), budget_type: budget.lifetime ? "LIFETIME" : "DAILY" });
        if (!onCampaign && budget.lifetime && typeof groupConfig.end_time !== "number") throw new Error("Pinterest needs an end date for a lifetime ad group budget. Nothing was prepared.");
      }
      if (cbo && (level !== "campaign" || budget)) { delete groupConfig.start_time; delete groupConfig.end_time; }
      const groupStep = `adgroup_${i + 1}`;
      steps.push({ id: groupStep, label: `Create ad group ${String(groupConfig.name ?? group.id)}`, tool: "pinterest_create_adgroup", phase: "build", arguments: { campaignId: parent, configuration: groupConfig } });
      const groupKeywords = await pinterestKeywords(call, accountId, { adGroupId: String(group.id) });
      keywords.push(...groupKeywords);
      steps.push(...pinterestKeywordSteps(`keywords_${i + 1}`, `Add the keywords of ad group ${String(group.name ?? group.id)}`, { level: "ad_group", adGroupId: ref(groupStep, "/result/items/0/data/id") }, groupKeywords));
      if (!request.includeAds) continue;
      for (const [j, ad] of (await liveAds(String(group.id))).entries()) {
        const name = String(ad.name ?? ad.id);
        if (!copyable(ad)) { skipped.push(name); continue; }
        formats.add(P_FORMAT[String(ad.creative_type)] ?? "image");
        steps.push({ id: `ad_${i + 1}_${j + 1}`, label: `Create ad ${name}`, tool: "pinterest_create_ad", phase: "build", arguments: { adGroupId: ref(groupStep, "/result/items/0/data/id"), pinId: ad.pin_id, configuration: pinterestCopy(ad, P_AD) } });
        adCount++;
      }
    }
    if (level === "adset") plan.push("Campaign negative keywords stay with their campaign.");
    if (budget) plan.push(onCampaign ? "The media plan's budget goes on the campaign, which optimizes it over its ad groups (CBO)." : "Each ad group takes an equal share of the media plan's budget.");
    if (o?.start || o?.end !== undefined) plan.push(cbo ? "The media plan's dates are the CBO campaign's, which its ad groups follow." : level === "campaign" ? "The campaign and each ad group take the media plan's dates." : "Each ad group takes the media plan's dates.");
  }
  if (steps.length > 1200) throw new Error(`This copy needs ${steps.length} steps; the Launcher runs at most 1200 per account. Copy fewer ad groups at a time with adSetIds.`);
  const copiedKeywords = keywords.filter(k => P_MATCH_TYPES.includes(String(k.match_type)));
  const keywordNote = (copiedKeywords.length ? ` ${copiedKeywords.length} keyword${copiedKeywords.length === 1 ? "" : "s"} copied with their match types.` : "")
    + (copiedKeywords.length < keywords.length ? ` Keywords of other types not copied: ${keywords.filter(k => !copiedKeywords.includes(k)).map(k => String(k.value)).join(", ")}.` : "")
    + (copiedKeywords.some(k => typeof k.bid === "number") ? " Custom keyword bids are not copied: those keywords use their ad group bid." : "");
  const what = level === "ad" ? `${adCount} ad${adCount === 1 ? "" : "s"} of ad group ${String(chosen[0].name ?? chosen[0].id)} on their own Pins, into ${request.intoRef !== undefined ? "an ad group of this proposal" : request.intoAdSetId ? `ad group ${request.intoAdSetId}` : "the same ad group"}`
    : `${chosen.length} ad group${chosen.length > 1 ? "s" : ""}${request.includeAds ? ` and ${adCount} ad${adCount === 1 ? "" : "s"} on their own Pins` : ", without their ads"}${level === "adset" ? `, into ${request.intoRef !== undefined ? "a campaign of this proposal" : request.intoCampaignId ? `campaign ${request.intoCampaignId}` : "the same campaign"}` : ""}, recreated from their own settings`;
  return {
    title: copyTitle(request, String(campaign.name ?? campaignId)),
    brief: `Copy of Pinterest campaign ${String(campaign.name ?? campaignId)} (${campaignId}): ${what}. Everything is created paused.${keywordNote}${plan.length ? ` ${plan.join(" ")}` : ""}${shift ? " The started schedule moves forward to 30 minutes after this proposal, with its duration kept." : ""}${skipped.length ? ` Catalog and collection ads not copied: ${skipped.join(", ")}.` : ""}`,
    intent: "create",
    activate: false,
    assets: [],
    targets: [{ id: "pinterest", platform: "pinterest_ads", accountId, currency, formats: formats.size ? [...formats] : ["image"], steps }],
  };
}

const O_DEFS = OPENAI_ADS_DEFINITIONS as Record<string, any>;
function fromSchema(schema: any, value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (schema?.$ref) return fromSchema(O_DEFS[String(schema.$ref).replace("#/components/schemas/", "")], value);
  if (schema?.anyOf) { for (const s of schema.anyOf) { const v = fromSchema(s, value); if (v !== undefined) return v; } return undefined; }
  if (schema?.enum) return schema.enum.includes(value) ? value : undefined;
  if (schema?.type === "array") {
    if (!Array.isArray(value)) return undefined;
    const items = value.map(v => fromSchema(schema.items, v)).filter(v => v !== undefined);
    return items.length ? items : undefined;
  }
  if (schema?.type === "object" || schema?.properties) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const out = Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, s]) => [k, fromSchema(s, (value as Row)[k])]).filter(([, v]) => v !== undefined));
    return Object.keys(out).length ? out : undefined;
  }
  if (schema?.type === "string") return typeof value === "string" && value !== "" ? value : undefined;
  if (schema?.type === "integer") return Number.isSafeInteger(value) ? value : undefined;
  if (schema?.type === "number") return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  if (schema?.type === "boolean") return typeof value === "boolean" ? value : undefined;
  return undefined;
}
const createBody = (definition: string, row: Row, skip: string[]) =>
  obj(fromSchema(O_DEFS[definition], Object.fromEntries(Object.entries(row).filter(([k]) => !skip.includes(k)))));
async function openaiPages(call: ExecuteTool, tool: string, args: Row, maxPages = 20): Promise<Row[]> {
  const out: Row[] = [];
  let after: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = nativePayload(await call(tool, { ...args, limit: 500, ...(after ? { after } : {}) }));
    out.push(...rows(result.data));
    if (result.has_more !== true) return out;
    if (typeof result.last_id !== "string" || result.last_id === after) throw new Error(`${tool} returned an incomplete page. Nothing was prepared.`);
    after = result.last_id;
  }
  throw new Error(`${tool} returned more than ${maxPages * 500} objects. Copy fewer ad groups at a time with adSetIds.`);
}

export async function openaiDuplicatePlan(input: DuplicateRequest, call: ExecuteTool, now = Date.now()): Promise<LaunchPlan> {
  const request = copyRequest(input);
  const { accountId, campaignId, level } = request;
  const account = nativePayload(await call("openai_ads_get_account", { adAccountId: accountId }));
  const currency = typeof account.currency_code === "string" ? account.currency_code : "";
  if (account.id !== accountId || !/^[A-Z]{3}$/.test(currency)) throw new Error("ChatGPT Ads did not return the account and its currency. Nothing was prepared.");
  const campaign = nativePayload(await call("openai_ads_get_campaign", { adAccountId: accountId, campaignId }));
  if (campaign.id !== campaignId) throw new Error(`Campaign ${campaignId} is not in the selected ChatGPT Ads account ${accountId}. Nothing was prepared.`);
  const groups = (await openaiPages(call, "openai_ads_get_ad_groups", { adAccountId: accountId, campaignId })).filter(g => g.status !== "archived");
  const wanted = request.adSetIds ? new Set(request.adSetIds) : undefined;
  if (wanted) {
    const missing = [...wanted].filter(id => !groups.some(g => String(g.id) === id));
    if (missing.length) throw new Error(`Ad groups ${missing.join(", ")} are not in campaign ${campaignId}. Nothing was prepared.`);
  }
  const chosen = groups.filter(g => !wanted || wanted.has(String(g.id)));
  if (!chosen.length) throw new Error(`Campaign ${campaignId} has no ad group to copy.`);
  const liveAds = async (groupId: string) => (await openaiPages(call, "openai_ads_get_ads", { adAccountId: accountId, adGroupId: groupId })).filter(a => a.status !== "archived");

  const steps: Step[] = [];
  const formats = new Set<Target["formats"][number]>();
  const skipped: string[] = [], plan: string[] = [];
  let adCount = 0;
  const adBody = async (listed: Row, adGroupId: unknown, name: string): Promise<Row | null> => {
    const ad = obj(listed.creative).type === "chat_card" && typeof obj(listed.creative).file_id !== "string" && !Array.isArray(obj(listed.creative).images)
      ? nativePayload(await call("openai_ads_get_ad", { adAccountId: accountId, adId: String(listed.id) })) : listed;
    const source = obj(ad.creative);
    const images = rows(source.images).map(i => i.file_id).filter((f): f is string => typeof f === "string");
    const creative = obj(fromSchema(O_DEFS.CreateAdCreativeParams, { ...source, ...(typeof source.file_id !== "string" && images.length ? { file_ids: images } : {}) }));
    if (creative.type === "chat_card" && !creative.file_id && !creative.file_ids) return null;
    if (creative.type === "chat_card") delete creative.price;
    if (creative.file_ids) delete creative.image_crop;
    formats.add(creative.type === "product_ad_template" ? "product_feed" : "image");
    return { ...createBody("CreateAdBody", ad, ["ad_group_id", "name", "status", "creative"]), ad_group_id: adGroupId, name, status: "paused", creative };
  };
  const createAd = (id: string, name: string, body: Row): Step => ({ id, label: `Create ad ${name}`, tool: "openai_ads_create_ad", phase: "build", arguments: { requestId: crypto.randomUUID(), body } });

  if (level === "ad") {
    const source = chosen[0], sourceId = String(source.id), into: unknown = request.intoRef ?? request.intoAdSetId ?? sourceId;
    if (request.intoRef === undefined && into !== sourceId) {
      const group = await readReceiving(call, `Ad group ${into}`, "openai_ads_get_ad_group", { adAccountId: accountId, adGroupId: into });
      if (group.id !== into) throw new Error(`Ad group ${into} is not in the selected ChatGPT Ads account ${accountId}. Nothing was prepared.`);
      if (group.status === "archived") throw new Error(`Ad group ${into} is archived and takes no new ad. Nothing was prepared.`);
      const feed = (g: Row) => String(obj(g.product_set).product_feed_id ?? "");
      if (feed(group) !== feed(source)) throw new Error(`Ad group ${into} ${feed(group) ? `serves product feed ${feed(group)}` : "has no product set"} and ad group ${sourceId} ${feed(source) ? `serves product feed ${feed(source)}` : "has none"}: copy these ads into an ad group of the same kind. Nothing was prepared.`);
    }
    const ads = await liveAds(sourceId);
    const missing = request.adIds!.filter(id => !ads.some(a => String(a.id) === id));
    if (missing.length) throw new Error(`Ads ${missing.join(", ")} are not in ad group ${sourceId}. Nothing was prepared.`);
    const bodies: [string, Row | null][] = [];
    for (const id of request.adIds!) {
      const listed = ads.find(a => String(a.id) === id)!, name = request.name ?? String(listed.name ?? listed.id);
      bodies.push([name, await adBody(listed, into, name)]);
    }
    const refused = bodies.filter(([, b]) => !b).map(([n]) => n);
    if (refused.length) throw new Error(`Ads without a readable image are not copied: ${refused.join(", ")}. Nothing was prepared.`);
    for (const [j, [name, body]] of bodies.entries()) { steps.push(createAd(`ad_${j + 1}`, name, body!)); adCount++; }
  } else {
    const o = request.overrides, budget = mediaPlanBudget(o);
    let parent: unknown = request.intoRef ?? request.intoCampaignId ?? campaignId;
    if (level === "campaign") {
      const body: Row = { ...createBody("CreateCampaignBody", campaign, ["name", "status"]), name: request.name, status: "paused" };
      const nowS = Math.floor(now / 1000), start = Number(body.start_time), end = Number(body.end_time);
      if (o?.start) body.start_time = Math.floor(mediaPlanTime(o.start) / 1000);
      else if (Number.isFinite(start) && start < nowS + 15 * 60) {
        body.start_time = Math.ceil((nowS + 30 * 60) / 60) * 60;
        if (Number.isFinite(end)) body.end_time = Number(body.start_time) + Math.max(end - start, 24 * 3600);
      } else if (!Number.isFinite(start) && Number.isFinite(end) && end < nowS + 3600) body.end_time = Math.ceil((nowS + 24 * 3600) / 60) * 60;
      if (o?.end === null) delete body.end_time;
      else if (o?.end !== undefined) body.end_time = Math.floor(mediaPlanTime(o.end) / 1000);
      if (budget) body.budget = { [budget.lifetime ? "lifetime_spend_limit_micros" : "daily_spend_limit_micros"]: mediaPlanMicros(budget.amount, 1) };
      if (o?.start || o?.end !== undefined || budget) plan.push(`The campaign takes the media plan's ${[o?.start || o?.end !== undefined ? "dates" : "", budget ? "budget" : ""].filter(Boolean).join(" and ")}: ChatGPT Ads schedules and budgets campaigns, not ad groups.`);
      steps.push({ id: "campaign", label: `Create campaign ${request.name}`, tool: "openai_ads_create_campaign", phase: "build", arguments: { requestId: crypto.randomUUID(), body } });
      parent = ref("campaign", "/result/id");
    } else {
      if (request.intoRef === undefined && parent !== campaignId) {
        const into = await readReceiving(call, `Campaign ${parent}`, "openai_ads_get_campaign", { adAccountId: accountId, campaignId: parent });
        if (into.id !== parent) throw new Error(`Campaign ${parent} is not in the selected ChatGPT Ads account ${accountId}. Nothing was prepared.`);
        if (into.status === "archived") throw new Error(`Campaign ${parent} is archived and takes no new ad group. Nothing was prepared.`);
        const differs = ["mode", "product_feed_id", "bidding_type", "billing_event_type"].filter(k => (into[k] ?? null) !== (campaign[k] ?? null));
        if (differs.length) throw new Error(`Campaign ${parent} differs from campaign ${campaignId} on ${differs.join(", ")}, which its ad groups follow: copy them into a campaign with the same settings. Nothing was prepared.`);
      }
      if (o?.start || o?.end !== undefined || budget) plan.push("ChatGPT Ads schedules and budgets campaigns, not ad groups: the copies follow the receiving campaign's dates and budget.");
    }
    for (const [i, group] of chosen.entries()) {
      const groupStep = `ad_group_${i + 1}`, name = level === "adset" && request.name ? request.name : String(group.name ?? group.id);
      steps.push({ id: groupStep, label: `Create ad group ${name}`, tool: "openai_ads_create_ad_group", phase: "build",
        arguments: { requestId: crypto.randomUUID(), body: { ...createBody("CreateAdGroupBody", { ...group, bidding_config: openaiAdsWriteBidding(group.bidding_config) }, ["campaign_id", "name", "status"]), campaign_id: parent, name, status: "paused" } } });
      if (!request.includeAds) continue;
      for (const [j, listed] of (await liveAds(String(group.id))).entries()) {
        const adName = String(listed.name ?? listed.id), body = await adBody(listed, ref(groupStep, "/result/id"), adName);
        if (!body) { skipped.push(adName); continue; }
        steps.push(createAd(`ad_${i + 1}_${j + 1}`, adName, body));
        adCount++;
      }
    }
  }
  if (steps.length > 1200) throw new Error(`This copy needs ${steps.length} steps; the Launcher runs at most 1200 per account. Copy fewer ad groups at a time with adSetIds.`);
  const what = level === "ad" ? `${adCount} ad${adCount === 1 ? "" : "s"} of ad group ${String(chosen[0].name ?? chosen[0].id)}, into ${request.intoRef !== undefined ? "an ad group of this proposal" : request.intoAdSetId ? `ad group ${request.intoAdSetId}` : "the same ad group"}, recreated from their own creatives`
    : `${chosen.length} ad group${chosen.length > 1 ? "s" : ""}${request.includeAds ? ` and ${adCount} ad${adCount === 1 ? "" : "s"}` : ", without their ads"}${level === "adset" ? `, into ${request.intoRef !== undefined ? "a campaign of this proposal" : request.intoCampaignId ? `campaign ${request.intoCampaignId}` : "the same campaign"}` : ""}, recreated from their own settings${level === "campaign" ? ", targeting" : ""} and creatives`;
  const schedule = level === "campaign" && !request.overrides?.start ? " Schedules already started begin 30 minutes after this proposal, with their duration kept." : "";
  return {
    title: copyTitle(request, String(campaign.name ?? campaignId)),
    brief: `Copy of ChatGPT Ads campaign ${String(campaign.name ?? campaignId)} (${campaignId}): ${what} with the account's uploaded images. Everything is created paused.${schedule}${plan.length ? ` ${plan.join(" ")}` : ""}${skipped.length ? ` Ads without a readable image not copied: ${skipped.join(", ")}.` : ""}`,
    intent: "create",
    activate: false,
    assets: [],
    targets: [{ id: "chatgpt", platform: "openai_ads", accountId, currency, formats: formats.size ? [...formats] : [campaign.mode === "product_feed" ? "product_feed" : "image"], steps }],
  };
}

type RedditOperation = "campaign_create" | "ad_group_create" | "ad_create";
const REDDIT_POST_FORMAT: Record<string, Target["formats"][number]> = { IMAGE: "image", VIDEO: "video", CAROUSEL: "carousel", TEXT: "text" };
const REDDIT_GONE = /^(DELETED|ARCHIVED)$/;
const REDDIT_CBO = ["goal_type", "bid_strategy", "bid_type", "optimization_goal", "view_through_conversion_type"];

function redditFlat(schema: Row): Row {
  if (!Array.isArray(schema.allOf)) return schema;
  const { allOf, ...out } = schema;
  for (const part of (allOf as Row[]).map(redditFlat)) {
    const properties = { ...obj(out.properties), ...obj(part.properties) };
    Object.assign(out, part);
    if (Object.keys(properties).length) out.properties = properties;
  }
  return out;
}
function redditFit(raw: Row, value: unknown): unknown {
  const schema = redditFlat(raw);
  if (value === null || value === undefined || value === "") return undefined;
  for (const key of ["oneOf", "anyOf"]) if (Array.isArray(schema[key])) {
    const { [key]: branches, ...rest } = schema;
    for (const branch of branches as Row[]) { const fit = redditFit({ ...rest, ...branch }, value); if (fit !== undefined) return fit; }
    return undefined;
  }
  if (schema.const !== undefined) return value === schema.const ? value : undefined;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return undefined;
  const types = [schema.type].flat().filter((t): t is string => typeof t === "string");
  const is = (t: string) => !types.length || types.includes(t);
  if (Array.isArray(value)) {
    if (!is("array")) return undefined;
    const items = value.map(v => schema.items ? redditFit(obj(schema.items), v) : v).filter(v => v !== undefined);
    return items.length ? items : undefined;
  }
  if (typeof value === "object") {
    if (!is("object")) return undefined;
    const fields = schema.properties ? Object.entries(obj(schema.properties)).map(([k, s]) => [k, redditFlat(obj(s)).readOnly ? undefined : redditFit(obj(s), (value as Row)[k])]) : Object.entries(value as Row);
    const out = Object.fromEntries(fields.filter(([, v]) => v !== undefined));
    return Object.keys(out).length ? out : undefined;
  }
  if (typeof value === "number") return (Number.isSafeInteger(value) && is("integer")) || is("number") ? value : undefined;
  return is(typeof value) ? value : undefined;
}
function redditBody(operation: RedditOperation, row: Row): Row {
  const schema = REDDIT_SCHEMA.operations[operation].schema;
  const branches = Array.isArray(schema.oneOf) ? schema.oneOf as Row[] : [schema];
  const branch = branches.find(b => obj(obj(redditFlat(b).properties).type).const === row.type) ?? branches[0];
  const body = obj(redditFit(branch, row));
  for (const key of ["effective_status", "configured_status", "skadnetwork_metadata", "preview_expiry"]) delete body[key];
  return { ...body, configured_status: "PAUSED" };
}
function redditChecked(operation: RedditOperation, data: Row, parent: string | undefined, what: string): Row {
  try { validateNative(operation, parent ? { ...data, [parent]: "1" } : data); }
  catch (error) { throw new Error(`The copy of ${what} does not fit Reddit's create schema (${error instanceof Error ? error.message : "invalid"}). Nothing was prepared.`); }
  return data;
}
async function redditPages(call: ExecuteTool, tool: string, adAccountId: string, maxPages = 20): Promise<Row[]> {
  const out: Row[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = nativePayload(await call(tool, { adAccountId, limit: 100, ...(cursor ? { cursor } : {}) }));
    if (!Array.isArray(result.data)) throw new Error(`${tool} returned no list. Nothing was prepared.`);
    out.push(...rows(result.data));
    const next = result.next_cursor;
    if (typeof next !== "string" || !next || next === cursor) return out;
    cursor = next;
  }
  throw new Error(`${tool} returned more than ${maxPages * 100} objects for account ${adAccountId}. Nothing was prepared.`);
}
async function redditOwned(call: ExecuteTool, adAccountId: string, kind: "campaign" | "ad_group", id: string): Promise<Row> {
  let row: Row | undefined, reason = "";
  try { row = nativePayload(await call(`reddit_get_${kind}`, { adAccountId, id })); }
  catch (error) { reason = ` (${error instanceof Error ? error.message.slice(0, 200) : "refused"})`; }
  if (!row || String(row.id) !== id || row.ad_account_id !== adAccountId) throw new Error(`${kind === "campaign" ? "Campaign" : "Ad group"} ${id} is not in the selected Reddit account ${adAccountId}${reason}. Nothing was prepared.`);
  return row;
}
const redditTime = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "+00:00");
function redditPlanTime(value: string, end = false) {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error(`${value} is not a date. Nothing was prepared.`);
  return redditTime(end && new Date(ms).getUTCSeconds() === 59 ? ms + 1000 : ms);
}
const redditKind = (row: Row) => String(row.type ?? "MANUAL") === "AUTOMATED" ? "a Reddit Max" : "a manual";

export async function redditDuplicatePlan(input: DuplicateRequest, call: ExecuteTool, now = Date.now()): Promise<LaunchPlan> {
  const request = copyRequest(input);
  const { accountId, campaignId, level } = request;
  const planned = request.intoRef !== undefined;
  if (planned && (request.intoCampaignId || request.intoAdSetId)) throw new Error("intoRef replaces intoCampaignId and intoAdSetId: give only one. Nothing was prepared.");
  const account = obj(nativePayload(await call("reddit_health_check", { adAccountId: accountId })).account);
  const currency = typeof account.currency === "string" ? account.currency : "";
  if (account.id !== accountId || !/^[A-Z]{3}$/.test(currency)) throw new Error("Reddit did not return the account and its currency. Nothing was prepared.");
  const campaign = await redditOwned(call, accountId, "campaign", campaignId);
  if (REDDIT_GONE.test(String(campaign.configured_status))) throw new Error(`Campaign ${campaignId} is ${String(campaign.configured_status).toLowerCase()}. Nothing was prepared.`);
  if (campaign.objective === "CATALOG_SALES" || campaign.use_catalog === true) throw new Error("This campaign promotes a product catalog. Catalog campaigns are not copied; prepare them from the catalog instead.");
  if (campaign.objective === "LEAD_GENERATION") throw new Error("Lead generation campaigns are not copied: Reddit stopped onsite lead forms in September 2026. Copy a conversions campaign that sends to a website form instead.");
  if (level === "campaign" && campaign.age_restriction && campaign.age_restriction !== "NO_AGE_RESTRICTION") throw new Error(`Campaign ${campaignId} is age restricted (${String(campaign.age_restriction)}), which Reddit's create schema cannot set: its copy would lose the restriction. Nothing was prepared.`);
  const cbo = campaign.is_campaign_budget_optimization === true;
  const ended = (row: Row) => Number.isFinite(Date.parse(String(row.end_time ?? ""))) && Date.parse(String(row.end_time)) <= now;

  const groups = (await redditPages(call, "reddit_get_ad_groups", accountId)).filter(g => String(g.campaign_id) === campaignId && !REDDIT_GONE.test(String(g.configured_status)));
  const wanted = request.adSetIds ? new Set(request.adSetIds) : undefined;
  if (wanted) {
    const missing = [...wanted].filter(id => !groups.some(g => String(g.id) === id));
    if (missing.length) throw new Error(`Ad groups ${missing.join(", ")} are not in campaign ${campaignId}. Nothing was prepared.`);
  }
  const chosen = groups.filter(g => !wanted || wanted.has(String(g.id)));
  if (!chosen.length) throw new Error(`Campaign ${campaignId} has no ad group to copy.`);

  const notes: string[] = [];
  let parent: unknown, parentCbo = cbo, mirror: Row | undefined;
  if (level === "adset") {
    const into = request.intoCampaignId ?? campaignId;
    if (planned) { parent = request.intoRef; parentCbo = false; }
    else {
      const receiving = into === campaignId ? campaign : await redditOwned(call, accountId, "campaign", into);
      if (REDDIT_GONE.test(String(receiving.configured_status))) throw new Error(`Campaign ${into} is ${String(receiving.configured_status).toLowerCase()}: nothing can be created under it. Nothing was prepared.`);
      if (ended(receiving)) throw new Error(`Campaign ${into} ended on ${String(receiving.end_time)}: ad groups copied under it could not deliver. Nothing was prepared.`);
      if (receiving !== campaign) {
        if (receiving.objective !== campaign.objective) throw new Error(`Campaign ${into} has the objective ${String(receiving.objective)} and campaign ${campaignId} ${String(campaign.objective)}: an ad group bids and optimizes for its own objective only. Nothing was prepared.`);
        if (redditKind(receiving) !== redditKind(campaign)) throw new Error(`Campaign ${into} is ${redditKind(receiving)} campaign and ${campaignId} is ${redditKind(campaign)} one: ad groups do not move between the two. Nothing was prepared.`);
        if ((receiving.is_campaign_budget_optimization === true) !== cbo) throw new Error(`Campaign ${into} ${cbo ? "does not use" : "uses"} campaign budget optimization and campaign ${campaignId} ${cbo ? "does" : "does not"}: Reddit fixes it when a campaign is created, and ad groups hold a budget of their own only without it. Choose a campaign that ${cbo ? "uses" : "does not use"} it. Nothing was prepared.`);
        if (cbo) mirror = receiving;
      }
      parent = into;
    }
  } else if (level === "ad") {
    const source = chosen[0], into = request.intoAdSetId ?? String(source.id);
    if (planned) parent = request.intoRef;
    else {
      const receiving = into === String(source.id) ? source : await redditOwned(call, accountId, "ad_group", into);
      if (REDDIT_GONE.test(String(receiving.configured_status))) throw new Error(`Ad group ${into} is ${String(receiving.configured_status).toLowerCase()}: nothing can be created under it. Nothing was prepared.`);
      if (ended(receiving)) throw new Error(`Ad group ${into} ended on ${String(receiving.end_time)}: ads copied into it could not deliver. Nothing was prepared.`);
      if (receiving !== source) {
        if (redditKind(receiving) !== redditKind(source)) throw new Error(`Ad group ${into} is ${redditKind(receiving)} ad group and ${String(source.id)} is ${redditKind(source)} one: standard and Reddit Max template ads do not move between them. Nothing was prepared.`);
        const home = String(receiving.campaign_id) === campaignId ? campaign : await redditOwned(call, accountId, "campaign", String(receiving.campaign_id));
        if (home.objective !== campaign.objective) throw new Error(`Ad group ${into} is in a campaign with the objective ${String(home.objective)} and these ads in one with ${String(campaign.objective)}: a post is made for its objective. Nothing was prepared.`);
      }
      parent = into;
    }
  }

  const lost: string[] = [], rebid: string[] = [];
  const groupCopies = level === "ad" ? [] : chosen.map(row => {
    const data = redditBody("ad_group_create", row);
    delete data.campaign_id;
    if (level === "adset" && request.name) data.name = request.name;
    if (Object.keys(obj(obj(row.targeting).age_targeting)).length) lost.push(`the age targeting of ad group ${String(row.name ?? row.id)}`);
    if (mirror) {
      if (REDDIT_CBO.some(f => mirror![f] != null && data[f] !== mirror![f])) rebid.push(String(row.name ?? row.id));
      for (const f of REDDIT_CBO) if (mirror[f] != null) data[f] = mirror[f];
      delete data.goal_value;
      if (mirror.bid_value != null) delete data.bid_value;
    }
    return { row, data };
  });
  if (rebid.length) notes.push(`Under budget optimization the campaign sets the bidding: ${rebid.join(", ")} take${rebid.length === 1 ? "s" : ""} the bidding of campaign ${String(mirror!.id)}.`);
  let campaignData: Row | undefined;
  if (level === "campaign") {
    campaignData = { ...redditBody("campaign_create", campaign), name: request.name };
    const special = (Array.isArray(campaign.special_ad_categories) ? campaign.special_ad_categories : []).filter(c => typeof c === "string" && c !== "NONE");
    if (special.length) campaignData.special_ad_categories = special;
    if (typeof campaign.funding_instrument_id === "string" && campaign.funding_instrument_id) notes.push(`The copy is billed to the source campaign's payment method, funding instrument ${campaign.funding_instrument_id}.`);
  }

  const o = request.overrides ?? {};
  const schedules = [...(campaignData && cbo ? [campaignData] : []), ...groupCopies.map(c => c.data)];
  if (o.start !== undefined || o.end !== undefined) {
    for (const s of schedules) {
      delete s.start_time; delete s.end_time;
      if (o.start) s.start_time = redditPlanTime(o.start);
      if (o.end) s.end_time = redditPlanTime(o.end, true);
    }
  } else {
    const earliest = Math.min(...schedules.map(s => Date.parse(String(s.start_time ?? ""))).filter(Number.isFinite));
    if (earliest < now + 15 * 60_000) {
      const shift = Math.ceil((now + 30 * 60_000) / 3_600_000) * 3_600_000 - earliest;
      for (const s of schedules) for (const key of ["start_time", "end_time"]) if (Number.isFinite(Date.parse(String(s[key] ?? "")))) s[key] = redditTime(Date.parse(String(s[key])) + shift);
      notes.push(`The schedule had started: the copies start ${redditTime(earliest + shift)}, durations kept.`);
    }
  }
  const amount = o.dailyBudget ?? o.lifetimeBudget;
  if (amount !== undefined && level !== "ad") {
    const goalType = o.dailyBudget !== undefined ? "DAILY_SPEND" : "LIFETIME_SPEND", micros = Math.round(amount * 1e6);
    if (!(micros > 0)) throw new Error("The plan's budget must be above zero. Nothing was prepared.");
    if (goalType === "LIFETIME_SPEND" && schedules.some(s => !s.end_time)) throw new Error("A Reddit lifetime budget needs an end date. Nothing was prepared.");
    if ((o.budgetOn ?? (parentCbo ? "campaign" : "adsets")) === "campaign") {
      if (level === "campaign") {
        if (!cbo) throw new Error(`Campaign ${campaignId} has no campaign budget, and Reddit sets budget optimization when a campaign is created: put the plan's budget on the ad groups (budgetOn adsets). Nothing was prepared.`);
        Object.assign(campaignData!, { goal_type: goalType, goal_value: micros });
        if (goalType === "LIFETIME_SPEND") delete campaignData!.spend_cap;
      }
      for (const { data } of groupCopies) { data.goal_type = goalType; delete data.goal_value; }
    } else {
      if (parentCbo) throw new Error(`The copied ad groups sit under campaign budget optimization, where Reddit takes no ad group budget: put the plan's budget on the campaign (budgetOn campaign). Nothing was prepared.`);
      const minor = 1e6 / toMinorUnits(1, currency), each = Math.floor(micros / groupCopies.length / minor) * minor;
      if (!(each > 0)) throw new Error(`The plan's budget is too small to split over ${groupCopies.length} ad groups. Nothing was prepared.`);
      for (const { data } of groupCopies) Object.assign(data, { goal_type: goalType, goal_value: each });
    }
  }
  if (campaignData) redditChecked("campaign_create", campaignData, undefined, `campaign ${String(campaign.name ?? campaignId)}`);
  for (const { row, data } of groupCopies) redditChecked("ad_group_create", data, "campaign_id", `ad group ${String(row.name ?? row.id)}`);

  const ads = level === "ad" || request.includeAds ? (await redditPages(call, "reddit_get_ads", accountId, 50)).filter(a => !REDDIT_GONE.test(String(a.configured_status))) : [];
  const posts = new Map<string, Row | null>();
  const formats = new Set<Target["formats"][number]>();
  const adCopy = async (ad: Row, name: string): Promise<{ data: Row } | { skip: string }> => {
    if (ad.shopping_creative || rows(ad.products).length) return { skip: "a catalog ad" };
    const data: Row = { ...redditBody("ad_create", ad), name };
    delete data.ad_group_id;
    let format: Target["formats"][number] | undefined = "flexible";
    if (data.type !== "DYNAMIC_CREATIVE_AD_TEMPLATE") {
      if (typeof data.post_id !== "string") return { skip: "no post" };
      if (!posts.has(data.post_id)) posts.set(data.post_id, await call("reddit_get_post", { adAccountId: accountId, id: data.post_id }).then(nativePayload).catch(() => null));
      const post = posts.get(data.post_id);
      if (!post) return { skip: `post ${data.post_id} is not readable by this account` };
      format = REDDIT_POST_FORMAT[String(obj(post.creative).type)];
      if (!format) return { skip: `post ${data.post_id} is a ${String(obj(post.creative).type ?? "unknown")} post` };
    }
    try { validateNative("ad_create", { ...data, ad_group_id: "1" }); }
    catch (error) { return { skip: `its readback does not fit Reddit's create schema (${error instanceof Error ? error.message : "invalid"})` }; }
    if (ad.extensions) lost.push(`the extensions of ad ${String(ad.name ?? ad.id)}`);
    formats.add(format);
    return { data };
  };
  const steps: Step[] = [];
  const skipped: string[] = [];
  const label = (text: string) => text.slice(0, 200);
  let adCount = 0;
  if (level === "ad") {
    const source = String(chosen[0].id), inGroup = ads.filter(a => String(a.ad_group_id) === source);
    const missing = request.adIds!.filter(id => !inGroup.some(a => String(a.id) === id));
    if (missing.length) throw new Error(`Ads ${missing.join(", ")} are not in ad group ${source}. Nothing was prepared.`);
    for (const [j, id] of request.adIds!.entries()) {
      const ad = inGroup.find(a => String(a.id) === id)!;
      const copy = await adCopy(ad, request.name ?? String(ad.name ?? id));
      if ("skip" in copy) throw new Error(`Ad ${id} cannot be copied: ${copy.skip}. Nothing was prepared.`);
      steps.push({ id: `ad_${j + 1}`, label: label(`Copy ad ${String(ad.name ?? id)}`), tool: "reddit_create_ad", phase: "build", arguments: { data: { ...copy.data, ad_group_id: parent } } });
      adCount++;
    }
  } else {
    if (campaignData) steps.push({ id: "campaign", label: label(`Create campaign ${request.name}`), tool: "reddit_create_campaign", phase: "build", arguments: { data: campaignData } });
    const campaignParent = campaignData ? ref("campaign", "/data/id") : parent;
    for (const [i, { row, data }] of groupCopies.entries()) {
      const groupStep = `ad_group_${i + 1}`;
      steps.push({ id: groupStep, label: label(`Create ad group ${String(data.name)}`), tool: "reddit_create_ad_group", phase: "build", arguments: { data: { ...data, campaign_id: campaignParent } } });
      if (!request.includeAds) continue;
      for (const [j, ad] of ads.filter(a => String(a.ad_group_id) === String(row.id)).entries()) {
        const copy = await adCopy(ad, String(ad.name ?? ad.id));
        if ("skip" in copy) { skipped.push(`${String(ad.name ?? ad.id)} (${copy.skip})`); continue; }
        steps.push({ id: `ad_${i + 1}_${j + 1}`, label: label(`Create ad ${String(ad.name ?? ad.id)}`), tool: "reddit_create_ad", phase: "build", arguments: { data: { ...copy.data, ad_group_id: ref(groupStep, "/data/id") } } });
        adCount++;
      }
    }
  }
  if (steps.length > 1200) throw new Error(`This copy needs ${steps.length} steps; the Launcher runs at most 1200 per account. Copy fewer ad groups at a time with adSetIds.`);
  const s = (n: number) => n === 1 ? "" : "s";
  const where = planned ? `the ${level === "adset" ? "campaign" : "ad group"} this proposal creates` : level === "adset" ? request.intoCampaignId && request.intoCampaignId !== campaignId ? `campaign ${request.intoCampaignId}` : "the same campaign" : request.intoAdSetId && request.intoAdSetId !== String(chosen[0].id) ? `ad group ${request.intoAdSetId}` : "the same ad group";
  const what = level === "ad" ? `${adCount} ad${s(adCount)} of ad group ${String(chosen[0].name ?? chosen[0].id)}, into ${where}`
    : `${groupCopies.length} ad group${s(groupCopies.length)}${request.includeAds ? ` and ${adCount} ad${s(adCount)}` : ", without their ads"}${level === "adset" ? `, into ${where}` : ""}`;
  if (request.overrides && (o.start !== undefined || o.end !== undefined || amount !== undefined) && level !== "ad") notes.push("Dates and budget come from the media plan.");
  if (lost.length) notes.push(`Not copied, since Reddit's create schema has no field for it: ${lost.join(", ")}.`);
  if (skipped.length) notes.push(`Ads not copied: ${skipped.join(", ")}.`);
  return {
    title: copyTitle(request, String(campaign.name ?? campaignId)),
    brief: `Copy of Reddit campaign ${String(campaign.name ?? campaignId)} (${campaignId}): ${what}, recreated from their own settings and targeting; the ads promote the same posts again. Everything is created paused.${notes.length ? " " + notes.join(" ") : ""}`.slice(0, 8000),
    intent: "create",
    activate: false,
    assets: [],
    targets: [{ id: "reddit", platform: "reddit_ads", accountId, currency, formats: formats.size ? [...formats] : ["image"], steps }],
  };
}

const LEVELS = new Set<DuplicateRequest["platform"]>(["meta_ads", "reddit_ads", "google_ads", "bing_ads", "tiktok_ads", "snapchat_ads", "x_ads", "pinterest_ads", "openai_ads"]);
export async function duplicatePlan(input: DuplicateRequest, call: ExecuteTool): Promise<LaunchPlan> {
  const request = copyRequest(input);
  if (request.level !== "campaign" && !LEVELS.has(request.platform)) throw new Error(`Copying ${request.level === "adset" ? "ad sets" : "ads"} on their own is not available on ${request.platform} yet: copy the campaign. Nothing was prepared.`);
  const ids = [request.campaignId, ...request.adSetIds ?? [], ...request.adIds ?? [], ...request.intoCampaignId ? [request.intoCampaignId] : [], ...request.intoAdSetId ? [request.intoAdSetId] : []];
  if (request.platform === "openai_ads") {
    const prefixed = (prefix: string, list: (string | undefined)[]) => list.every(id => id === undefined || new RegExp(`^${prefix}_[A-Za-z0-9_-]{1,128}$`).test(id));
    if (!prefixed("cmpn", [request.campaignId, request.intoCampaignId]) || !prefixed("adgrp", [...request.adSetIds ?? [], request.intoAdSetId]) || !prefixed("ad", request.adIds ?? []))
      throw new Error("ChatGPT Ads campaign IDs start with cmpn_, ad group IDs with adgrp_ and ad IDs with ad_. Nothing was prepared.");
    return openaiDuplicatePlan(request, call);
  }
  if (request.platform === "reddit_ads") {
    if (!ids.every(id => /^\d{1,40}$/.test(id))) throw new Error("Reddit campaign, ad group and ad IDs are numeric, not the t3_ post or a2_ account IDs. Nothing was prepared.");
    return redditDuplicatePlan(request, call);
  }
  if (request.platform === "snapchat_ads" && !ids.every(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) throw new Error("Snapchat campaign and ad squad IDs are UUIDs. Nothing was prepared.");
  if (request.platform !== "x_ads" && request.platform !== "snapchat_ads" && !ids.every(id => /^\d{1,40}$/.test(id))) throw new Error("Meta, TikTok, Google Ads, Microsoft Advertising and Pinterest IDs are numeric. Nothing was prepared.");
  if (request.platform === "google_ads") return googleDuplicatePlan(request, call);
  if (request.platform === "bing_ads") return bingDuplicatePlan(request, call);
  if (request.platform === "meta_ads") return metaDuplicatePlan(request, call);
  if (request.platform === "tiktok_ads") return tiktokDuplicatePlan(request, call);
  if (request.platform === "snapchat_ads") return snapDuplicatePlan(request, call);
  if (request.platform === "x_ads") return xDuplicatePlan(request, call);
  if (request.platform === "pinterest_ads") return pinterestDuplicatePlan(request, call);
  throw new Error(`Copying a ${request.platform} campaign is not available yet.`);
}
