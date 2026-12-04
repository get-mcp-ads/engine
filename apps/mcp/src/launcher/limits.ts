import { LAUNCHER_LIMITS } from '@get-mcp-ads/db/launcher';
import type { Sql } from '../db';
import type { BoundAccount } from '../types';
import { launchAdCount } from './ad-count';
import { MediaError } from './errors';
import { retiredMetaPlacements, retiredPlacementMessage } from '../meta-writes';
import { mediaPeriod } from './media-store';
import { stepKey, type Launch, type LaunchPlan, type Step, type Target } from './schema';

const META_ADS_PER_ADSET = 50, META_ADSETS_PER_CAMPAIGN = 200, TIKTOK_ADS_PER_CALL = 20, TIKTOK_ADS_PER_ADGROUP = 50, TIKTOK_ADS_PER_SMART_PLUS_ADGROUP = 30, BING_ADS_PER_ADGROUP = 100, GOOGLE_ENABLED_RSAS = 3;
export const LARGE_LAUNCH_ADS = 500;

type Parent = { step?: Step; id?: string };
function parentOf(target: Target, value: unknown): Parent | null {
  if (typeof value === 'string' && value.trim()) return { id: value.trim() };
  const ref = (value as { $ref?: unknown } | null)?.$ref;
  if (typeof ref !== 'string') return null;
  const step = target.steps.find(s => s.id === ref.split('#')[0]);
  return step ? { step } : null;
}
function parentName(p: Parent) {
  if (!p.step) return String(p.id);
  const a = p.step.arguments as Record<string, any>;
  const name = a.name ?? a.configuration?.adgroup_name ?? a.data?.Name;
  return `"${typeof name === 'string' && name.trim() ? name.trim() : p.step.label}"`;
}
function tally(counts: Map<string, { parent: Parent; n: number; smart?: boolean }>, target: Target, value: unknown, n: number, smart = false) {
  const parent = parentOf(target, value);
  if (!parent) return;
  const key = `${target.id}/${parent.step ? 'step:' + parent.step.id : 'id:' + parent.id}`;
  const entry = counts.get(key) ?? { parent, n: 0 };
  entry.n += n; entry.smart ||= smart;
  counts.set(key, entry);
}

export function validateStructureLimits(plan: LaunchPlan) {
  const breaches: string[] = [];
  for (const target of plan.targets) {
    const adSets = new Map<string, { parent: Parent; n: number; smart?: boolean }>(), campaigns = new Map<string, { parent: Parent; n: number }>();
    for (const step of target.steps) {
      if (step.phase !== 'build') continue;
      const a = step.arguments as Record<string, any>;
      if (target.platform === 'meta_ads') {
        if (step.tool === 'meta_create_ad' || step.tool === 'meta_copy_ad') tally(adSets, target, a.adSetId, 1);
        if (step.tool === 'meta_create_adset' || step.tool === 'meta_duplicate_adset') tally(campaigns, target, a.campaignId, 1);
      } else if (target.platform === 'tiktok_ads') {
        if (step.tool === 'tiktok_create_ads') {
          const n = Array.isArray(a.configuration?.creatives) ? a.configuration.creatives.length : 0;
          if (n > TIKTOK_ADS_PER_CALL) breaches.push(`TikTok step "${step.label}" sends ${n} ads in one call; TikTok creates at most ${TIKTOK_ADS_PER_CALL} per call. Split it into several tiktok_create_ads steps.`);
          tally(adSets, target, a.configuration?.adgroup_id, n);
        }
        if (step.tool === 'tiktok_create_smart_plus_ad') tally(adSets, target, a.configuration?.adgroup_id, 1, true);
      } else if (target.platform === 'bing_ads' && step.tool === 'bing_create_ad') tally(adSets, target, a.adGroupId, 1);
    }
    for (const { parent, n, smart } of adSets.values()) {
      const name = parentName(parent);
      if (target.platform === 'meta_ads' && n > META_ADS_PER_ADSET) breaches.push(`Meta ad set ${name} gets ${n} new ads in this proposal; Meta allows at most ${META_ADS_PER_ADSET} ads per ad set. Spread them over several ad sets.`);
      if (target.platform === 'bing_ads' && n > BING_ADS_PER_ADGROUP) breaches.push(`Microsoft Advertising ad group ${name} gets ${n} new ads in this proposal; Microsoft allows at most ${BING_ADS_PER_ADGROUP} ads per ad group. Spread them over several ad groups.`);
      if (target.platform === 'tiktok_ads') {
        const smartGroup = smart || parent.step?.tool === 'tiktok_create_smart_plus_adgroup', limit = smartGroup ? TIKTOK_ADS_PER_SMART_PLUS_ADGROUP : TIKTOK_ADS_PER_ADGROUP;
        if (n > limit) breaches.push(`TikTok ${smartGroup ? 'Smart+ ' : ''}ad group ${name} gets ${n} new ads in this proposal; TikTok allows at most ${limit} ads per ${smartGroup ? 'Smart+ ' : ''}ad group. Spread them over several ad groups.`);
      }
    }
    for (const { parent, n } of campaigns.values()) if (n > META_ADSETS_PER_CAMPAIGN)
      breaches.push(`Meta campaign ${parentName(parent)} gets ${n} new ad sets in this proposal; Meta allows at most ${META_ADSETS_PER_CAMPAIGN} ad sets per campaign. Spread them over several campaigns.`);
  }
  if (breaches.length) throw new MediaError('PLATFORM_STRUCTURE_LIMIT', breaches.join(' '));
}

export function validateRetiredPlacements(plan: LaunchPlan) {
  const breaches: string[] = [];
  for (const target of plan.targets) {
    if (target.platform !== 'meta_ads') continue;
    for (const step of target.steps) {
      const found = retiredMetaPlacements(step.arguments);
      if (found.length) breaches.push(`Meta step "${step.label}": ${retiredPlacementMessage(found)}`);
    }
  }
  if (breaches.length) throw new MediaError('PLACEMENT_RETIRED', breaches.join(' '));
}

export function structureNotes(plan: LaunchPlan) {
  const notes: string[] = [];
  for (const target of plan.targets) {
    if (target.platform !== 'google_ads') continue;
    const names = new Map<string, string>(), rsas = new Map<string, number>();
    for (const step of target.steps) for (const op of (step.phase === 'build' && step.tool === 'google_ads_apply_plan' ? (step.arguments as Record<string, any>).operations ?? [] : []) as Record<string, any>[]) {
      if (op.kind === 'adGroupOperation' && typeof op.create?.resourceName === 'string') names.set(op.create.resourceName, String(op.create.name ?? op.create.resourceName));
      if (op.kind !== 'adGroupAdOperation' || !op.create?.ad?.responsiveSearchAd) continue;
      const group = op.create.adGroup, key = typeof group === 'string' ? group : typeof group?.$ref === 'string' ? group.$ref : undefined;
      if (key) rsas.set(key, (rsas.get(key) ?? 0) + 1);
    }
    for (const [key, n] of rsas) if (n > GOOGLE_ENABLED_RSAS) notes.push(`${target.id}: ${n} responsive search ads in ad group ${names.get(key) ?? key}; only ${GOOGLE_ENABLED_RSAS} can be enabled at once.`);
  }
  return notes;
}

const PASS_SECONDS = 25, PASS_DELAY_SECONDS = 2, STEP_SECONDS = 6, STEPS_PER_PASS = 4, PARALLEL_TARGETS = 2;
export function estimatedMinutes(stepsPerTarget: number[]) {
  const left = [...stepsPerTarget];
  let seconds = 0;
  while (left.some(n => n > 0)) {
    const clocks = Array(PARALLEL_TARGETS).fill(0) as number[];
    for (let i = 0; i < left.length; i++) {
      if (!left[i]) continue;
      const w = clocks.indexOf(Math.min(...clocks));
      for (let done = 0; left[i] && done < STEPS_PER_PASS && clocks[w] < PASS_SECONDS; done++) { clocks[w] += STEP_SECONDS; left[i]--; }
    }
    seconds += Math.max(...clocks) + PASS_DELAY_SECONDS;
  }
  return Math.ceil(seconds / 60);
}
export const remainingSteps = (launch: Pick<Launch, 'plan' | 'steps'>) =>
  launch.plan.targets.map(t => t.steps.filter(s => (launch.plan.activate || s.phase !== 'activate') && launch.steps?.[stepKey(t, s)]?.status !== 'succeeded').length);

export type LaunchUsage = { ads: number; pendingAds: number; monthlyLimit: number | null; usedThisPeriod: number; remaining: number | null; overQuota: boolean; largeLaunch: boolean; estimatedMinutes: number };
export function usageOf(ads: number, pendingAds: number, minutes: number, plan: BoundAccount['plan'], usedThisPeriod: number): LaunchUsage {
  const monthlyLimit = LAUNCHER_LIMITS[plan].monthlyAds, remaining = monthlyLimit === null ? null : Math.max(0, monthlyLimit - usedThisPeriod);
  return { ads, pendingAds, monthlyLimit, usedThisPeriod, remaining, overQuota: remaining !== null && pendingAds > remaining, largeLaunch: ads > LARGE_LAUNCH_ADS, estimatedMinutes: minutes };
}
export function launchUsage(launch: Launch, plan: BoundAccount['plan'], usedThisPeriod: number, reserved = false) {
  const ads = launchAdCount(launch);
  return usageOf(ads, launch.approvedAt || reserved ? 0 : ads, estimatedMinutes(remainingSteps(launch)), plan, usedThisPeriod);
}
export async function periodAdUsage(sql: Sql, owner: BoundAccount) {
  const period = await mediaPeriod(sql, owner);
  const [row] = await sql`SELECT COALESCE(sum(reserved_ads+confirmed_ads),0) AS ads FROM launcher_runs WHERE org_id=${owner.orgId} AND period_start=${period.start}`;
  return Number(row?.ads ?? 0);
}
export async function reservedLaunches(sql: Sql, owner: BoundAccount, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await sql`SELECT launch_id FROM launcher_runs WHERE org_id=${owner.orgId} AND launch_id::text = ANY(${ids}::text[])`;
  return new Set(rows.map(r => String(r.launch_id)));
}
