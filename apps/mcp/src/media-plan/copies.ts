import { duplicatePlan, type DuplicateRequest } from "../launcher/duplicate";
import type { ExecuteTool } from "../launcher/engine";
import type { PlanDocument, PlanLine } from "./document";
import { budgetOf, key, type Asset, type Group, type LaunchPlanInput, type Step } from "./targets/shared";
import type { CampaignPlan } from "./translate";

type Call = (name: string, args: Record<string, unknown>) => Promise<unknown>;
export type CopyOf = NonNullable<PlanLine["copyOf"]>;
export type Count = { campaigns: number; adSets: number; ads: number };
const PARENT = "plan_parent";
const parentRef = { $ref: `${PARENT}#/result/id`, sample: "1" };

export function stepKind(tool: string, args: Record<string, any>): [keyof Count, number][] {
  if (tool === "google_ads_apply_plan") {
    const ops: { kind?: string; create?: unknown }[] = Array.isArray(args?.operations) ? args.operations : [];
    const n = (kind: string) => ops.filter(o => o.kind === kind && o.create).length;
    return ([["campaigns", n("campaignOperation")], ["adSets", n("adGroupOperation") + n("assetGroupOperation")], ["ads", n("adGroupAdOperation")]] as [keyof Count, number][]).filter(([, v]) => v > 0);
  }
  if (/create_campaign|^meta_copy_campaign$/.test(tool)) return [["campaigns", 1]];
  if (/create_adset|create_adgroup|create_ad_group|create_adsquad|create_line_item|create_asset_group|^meta_duplicate_adset$/.test(tool)) return [["adSets", 1]];
  if (/^(meta|bing|pinterest|openai_ads|snapchat|reddit)_create_ad$|^meta_copy_ad$|^tiktok_create_smart_plus_ad$/.test(tool)) return [["ads", 1]];
  if (tool === "tiktok_create_ads") return [["ads", Array.isArray(args?.configuration?.creatives) ? args.configuration.creatives.length : 1]];
  if (tool === "x_ads_promote_post") return [["ads", Array.isArray(args?.tweet_ids) ? args.tweet_ids.length : 1]];
  return [];
}
const countOf = (steps: { tool: string; arguments: Record<string, unknown> }[]): Count => {
  const n: Count = { campaigns: 0, adSets: 0, ads: 0 };
  for (const s of steps) for (const [k, v] of stepKind(s.tool, s.arguments)) n[k] += v;
  return n;
};

type Plan = { platform: string; accountId: string; currency: string; name?: string; overrides?: DuplicateRequest["overrides"] };
function requestOf(c: CopyOf, p: Plan): DuplicateRequest {
  return {
    platform: p.platform as DuplicateRequest["platform"], accountId: p.accountId, level: c.level, campaignId: c.campaignId, includeAds: c.includeAds,
    ...(c.adSetIds ? { adSetIds: c.adSetIds } : {}), ...(c.adIds ? { adIds: c.adIds } : {}),
    ...(c.level === "campaign" ? { name: p.name ?? "Copy" } : { intoRef: parentRef, ...(p.name ? { name: p.name } : {}) }),
    ...(p.overrides ? { overrides: p.overrides } : {}),
  };
}
const accountOf = (doc: PlanDocument, line: PlanLine) => doc.accounts.find(a => a.id === line.accountRef);
const said = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 400);

export async function readCopies(call: Call, doc: PlanDocument, at = new Date().toISOString()) {
  for (const line of doc.lines) {
    const c = line.copyOf, account = accountOf(doc, line);
    if (!c || c.found || c.issue || !line.platform || !account?.accountId) continue;
    try {
      const plan = await duplicatePlan(requestOf(c, { platform: line.platform, accountId: account.accountId, currency: account.currency ?? "" }), call as ExecuteTool);
      c.found = { ...countOf(plan.targets.flatMap(t => t.steps)), source: plan.brief.slice(0, 400), at };
    } catch (e) { c.issue = { reason: said(e) }; }
  }
  return doc;
}

export type CopyBuild = { plan: LaunchPlanInput } | { error: string };
export async function buildCopies(call: Call, doc: PlanDocument, campaigns: CampaignPlan[]) {
  const out = new Map<string, CopyBuild>();
  for (const c of campaigns) for (const s of c.adSets) {
    const line = doc.lines.find(l => l.id === s.lineId), copy = line?.copyOf, account = line && accountOf(doc, line);
    if (!line || !copy || !account?.accountId || out.has(line.id)) continue;
    const own = budgetOf(doc, s), cb = c.budget;
    const budget = cb.level === "campaign" ? (copy.level === "campaign" ? cb.mode === "daily" ? { dailyBudget: cb.dailyBudget } : { lifetimeBudget: cb.lifetimeBudget } : {})
      : own ? "daily" in own ? { dailyBudget: own.daily } : { lifetimeBudget: own.lifetime } : {};
    const overrides: DuplicateRequest["overrides"] = { start: s.flight.startUtc, end: s.flight.endUtc, ...(copy.level === "ad" ? {} : budget), budgetOn: cb.level === "campaign" ? "campaign" : "adsets" };
    try {
      const plan = await duplicatePlan(requestOf(copy, { platform: line.platform!, accountId: account.accountId, currency: account.currency ?? "", name: copy.level === "campaign" ? c.campaignName : copy.level === "adset" && copy.adSetIds?.length === 1 ? s.name : undefined, overrides }), call as ExecuteTool);
      out.set(line.id, { plan: plan as LaunchPlanInput });
    } catch (e) { out.set(line.id, { error: said(e) }); }
  }
  return out;
}

export function splice(plan: LaunchPlanInput, prefix: string, parent?: unknown): { steps: Step[]; assets: Asset[]; groups: Group[]; formats: LaunchPlanInput["targets"][number]["formats"] } {
  const target = plan.targets[0];
  const ids = new Set(target.steps.map(s => s.id)), rename = (id: string) => key(`${prefix}${id}`);
  const fix = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(fix);
    if (!v || typeof v !== "object") return v;
    const r = v as Record<string, unknown>;
    if (typeof r.$ref === "string") {
      const [step, path] = r.$ref.split("#");
      if (step === PARENT) return parent;
      if (ids.has(step)) return { ...r, $ref: `${rename(step)}#${path}` };
    }
    return Object.fromEntries(Object.entries(r).map(([k, x]) => [k, fix(x)]));
  };
  return {
    steps: target.steps.map(s => ({ ...s, id: rename(s.id), arguments: fix(s.arguments) as Step["arguments"] })),
    assets: plan.assets ?? [],
    groups: (plan.creativeGroups ?? []).map(g => ({ ...g, uses: g.uses.map(u => ({ ...u, stepId: rename(u.stepId) })) })),
    formats: target.formats,
  };
}
export const copiedAdSet = (steps: Step[]) => steps.find(s => s.tool === "meta_duplicate_adset");
export { countOf };

const lineOf = (doc: PlanDocument, id: string) => doc.lines.find(l => l.id === id);
function waits(c: CopyOf, build: CopyBuild | undefined, prepared: boolean, lineId: string, what: string) {
  const issue = (code: string, message: string) => ({ code, blocking: true, lineId, message });
  if (c.issue) return issue("COPY_SOURCE_UNREADABLE", `${what}: ${c.issue.reason}`);
  if (prepared) return !build ? issue("COPY_NOT_READ", `${what}: the source was not read.`) : "error" in build ? issue("COPY_SOURCE_UNREADABLE", `${what}: ${build.error}`) : null;
  return c.found ? null : issue("COPY_NOT_READ", `${what}: the source is read when the plan is imported or updated.`);
}
export const copyLabel = (c: CopyOf) => c.level === "campaign" ? `Copy of campaign ${c.campaignId}` : c.level === "adset" ? `Copy of ad set${(c.adSetIds?.length ?? 0) > 1 ? "s" : ""} ${(c.adSetIds ?? []).join(", ")}` : `Copy of ad${(c.adIds?.length ?? 0) > 1 ? "s" : ""} ${(c.adIds ?? []).join(", ")}`;

export function copyTarget(doc: PlanDocument, c: CampaignPlan, copies: Map<string, CopyBuild> | undefined, assets: Map<string, Asset>): import("./targets/shared").Built {
  const lineId = c.lineIds[0], line = lineOf(doc, lineId)!, copy = line.copyOf!;
  const out: import("./targets/shared").Built = { steps: [], fields: [], groups: [], provenance: {}, daily: 0, lifetime: false, ads: 0, issues: [] };
  if (c.lineIds.length > 1) { out.issues.push({ code: "COPY_CAMPAIGN_SHARED", blocking: true, lineId, message: `${c.campaignName}: a copied campaign is the copy of one line; the plan puts ${c.lineIds.length} lines in it. Give the other lines their own campaign.` }); return out; }
  const build = copies?.get(lineId), wait = waits(copy, build, !!copies, lineId, copyLabel(copy));
  if (wait) { out.issues.push(wait); return out; }
  const b = c.budget, s = c.adSets[0], own = s && budgetOf(doc, s);
  if (b.level === "campaign") { if (b.mode === "daily") out.daily = b.dailyBudget; else out.lifetime = true; }
  else if (own) { if ("daily" in own) out.daily = own.daily; else out.lifetime = true; }
  if (build && "plan" in build) {
    const sp = splice(build.plan, "c0x_");
    out.steps = sp.steps; out.groups = sp.groups; out.formats = sp.formats;
    for (const a of sp.assets) assets.set(a.id, a);
    const n = countOf(sp.steps); out.ads = n.ads; out.adSets = n.adSets;
  } else { out.ads = copy.found!.ads; out.adSets = copy.found!.adSets; }
  return out;
}

export function metaCopies(doc: PlanDocument, lineId: string, ss: string, into: { campaign: unknown; adSet: unknown }, copies: Map<string, CopyBuild> | undefined) {
  const copy = lineOf(doc, lineId)?.copyOf;
  if (!copy || copy.level === "campaign") return null;
  const parent = copy.level === "adset" ? into.campaign : into.adSet;
  const build = copies?.get(lineId), wait = waits(copy, build, !!copies, lineId, copyLabel(copy));
  if (wait) return { level: copy.level, issue: wait, steps: [] as Step[], adSets: 0, ads: 0, formats: [] as string[], into: undefined as unknown };
  if (build && "plan" in build) {
    const sp = splice(build.plan, `${ss}x_`, parent), n = countOf(sp.steps), set = copiedAdSet(sp.steps);
    return { level: copy.level, issue: null, steps: sp.steps, adSets: n.adSets, ads: n.ads, formats: sp.formats as string[], into: set ? { $ref: `${set.id}#/result/copied_adset_id`, sample: "1" } : undefined };
  }
  return { level: copy.level, issue: null, steps: [] as Step[], adSets: copy.found!.adSets, ads: copy.found!.ads, formats: [] as string[], into: undefined as unknown };
}
