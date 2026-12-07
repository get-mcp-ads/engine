import { z } from "zod";
import { DRILL_PLATFORMS, accountEntities, type DrillPlatform } from "./entity-drilldown";
import type { ToolCall } from "./creative-performance";
import { namingSchema, type PlanNaming } from "./media-plan/document";
import type { NameLevel } from "./media-plan/naming";
import { readName } from "./launcher/naming-check";
import { suggestName, type Suggestion } from "./naming-suggest";
import { LISTED_PLATFORMS, NameLister, type ListedPlatform } from "./naming-listers";

export const NAMES_TOOL = "check_campaign_names";
export const NAMES_LEVELS = ["campaign", "adset", "ad"] as const;
type Level = (typeof NAMES_LEVELS)[number];
const LEVEL_OF: Record<Level, NameLevel> = { campaign: "campaign", adset: "adSet", ad: "ad" };
const LEVEL_LABEL: Record<Level, string> = { campaign: "campaigns", adset: "ad sets", ad: "ads" };
export const NAMES_MAX_ROWS = 400;
export const NAMES_MAX_CHARS = 40_000;
const READ_LIMIT = 1000;
export const NAMES_PLATFORMS = [...DRILL_PLATFORMS, ...LISTED_PLATFORMS] as const;
type NamesPlatform = (typeof NAMES_PLATFORMS)[number];
const isDrill = (p: NamesPlatform): p is DrillPlatform => (DRILL_PLATFORMS as readonly string[]).includes(p);

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are YYYY-MM-DD.");
export const namesArgs = z.object({
  platform: z.enum(NAMES_PLATFORMS),
  account_id: z.string().min(1).max(64),
  levels: z.array(z.enum(NAMES_LEVELS)).min(1).max(3).optional(),
  since: date.optional(),
  until: date.optional(),
  campaign_ids: z.array(z.string().min(1).max(64)).max(20).optional(),
  convention: namingSchema.optional(),
}).strict();
export type NamesArgs = z.infer<typeof namesArgs>;

export const NAMES_DEFINITION = {
  name: NAMES_TOOL,
  title: "Check campaign names",
  description:
    "Reads the names of one ad account's campaigns, ad sets and ads and checks each against the client's naming convention: the one saved with save_launcher_client_settings for this account, or a convention passed in the call to check before saving it. Meta, Google Ads and TikTok: the objects that delivered over a period (since and until), with their spend. Pinterest, Snapchat, LinkedIn, Reddit, X, Apple, Amazon, Microsoft Advertising and ChatGPT Ads: every object active or paused, without spend or period. Each name comes back with its level, ID, status, spend, parents, its verdict (follows, old writing to rewrite, or to fix), what breaks the convention, and the name the convention gives it (ready; incomplete, its missing parts written as a placeholder; or needing a person, with the words of the old name it could not place); a summary counts the names and the spend to fix per level. Names to fix come first, by spend; 400 rows at most, the rest counted. Read-only: renaming is a separate, confirmed step. Use for a naming audit, a compliance report or a naming sheet.",
  inputSchema: {
    type: "object",
    properties: {
      platform: { type: "string", enum: [...NAMES_PLATFORMS], description: "Source of the account." },
      account_id: { type: "string", description: "Selected ad account." },
      levels: { type: "array", items: { type: "string", enum: [...NAMES_LEVELS] }, description: "Levels to check; all three by default." },
      since: { type: "string", description: "Meta, Google Ads and TikTok: first day of the period, YYYY-MM-DD; the objects that delivered in it are read." },
      until: { type: "string", description: "Meta, Google Ads and TikTok: last day of the period, YYYY-MM-DD." },
      campaign_ids: { type: "array", items: { type: "string" }, maxItems: 20, description: "Only these campaigns and what they hold." },
      convention: { type: "object", description: "A naming convention in the media plan's naming format, to check against instead of the saved one (nothing is saved)." },
    },
    required: ["platform", "account_id"],
    additionalProperties: false,
  },
  annotations: { title: "Check campaign names", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
} as const;

export class NamesError extends Error {}

export type Verdict = "follows" | "rewrite" | "fix";
export type NameRow = {
  level: Level; id: string; name: string; verdict: Verdict;
  status: string | null; spend: number | null;
  campaign: string | null; adset: string | null;
  problems?: string[]; rewritten?: string;
  details?: Record<string, string>;
  suggestion?: Suggestion;
};

type Source = { kind: "saved"; clientKey: string } | { kind: "inline" };

export type ConventionLookup = (platform: NamesPlatform, accountId: string) => Promise<{ clientKey: string; naming: PlanNaming } | null>;

export async function checkNames(call: ToolCall, args: NamesArgs, saved: ConventionLookup, limits: { rows: number; chars: number } = { rows: NAMES_MAX_ROWS, chars: NAMES_MAX_CHARS }) {
  const drill = isDrill(args.platform);
  if (drill && (!args.since || !args.until)) throw new NamesError("Give since and until: Meta, Google Ads and TikTok names are read from the objects that delivered over a period.");
  if (args.since && args.until && args.since > args.until) throw new NamesError("since must be on or before until.");
  let naming: PlanNaming, source: Source;
  if (args.convention) { naming = args.convention as PlanNaming; source = { kind: "inline" }; }
  else {
    const found = await saved(args.platform, args.account_id);
    if (!found) throw new NamesError(`No naming convention is saved for ${args.platform} account ${args.account_id}. Save the client's convention with save_launcher_client_settings, or pass it as convention to check against it without saving.`);
    naming = found.naming; source = { kind: "saved", clientKey: found.clientKey };
  }
  const levels = args.levels ?? [...NAMES_LEVELS];
  const rows: NameRow[] = [];
  const warnings: string[] = [];
  const read: Record<string, { names: number; capped: boolean }> = {};
  const lister = drill ? null : new NameLister(call, args.platform as ListedPlatform, args.account_id);
  for (const level of levels) {
    let entities: { id: string; name: string; status: string | null; spend: number | null; campaign: string | null; adset: string | null; details?: Record<string, string> }[];
    if (lister) {
      const result = await lister.list(level, args.campaign_ids);
      if (!result.supported) { warnings.push(result.message); continue; }
      read[level] = { names: result.rows.length, capped: result.capped };
      warnings.push(...result.warnings);
      entities = result.rows.map((r) => ({ id: r.id, name: r.name, status: r.status, spend: null, campaign: r.campaignName, adset: r.adsetName, ...(r.details ? { details: r.details } : {}) }));
    } else {
      const result = await accountEntities(call, {
        platform: args.platform as DrillPlatform, account_id: args.account_id, level, since: args.since!, until: args.until!,
        campaign_ids: args.campaign_ids, previous: null, shown: READ_LIMIT, readLimit: READ_LIMIT,
      });
      if (!result.supported) { warnings.push(result.message); continue; }
      read[level] = { names: result.rows.length, capped: Boolean((result as { capped?: boolean }).capped) };
      warnings.push(...((result as { warnings?: string[] }).warnings ?? []));
      entities = result.rows.map((e) => ({ id: e.id, name: e.name, status: e.status ?? e.statusRaw ?? null, spend: e.current.spend ?? null, campaign: e.campaignName, adset: e.adsetName }));
    }
    const readings = entities.map((entity) => readName(naming, args.platform, LEVEL_OF[level], entity.name));
    const known = knownValues(readings, source);
    entities.forEach((entity, at) => {
      const reading = readings[at];
      const verdict: Verdict = !reading.ok ? "fix" : reading.name !== entity.name ? "rewrite" : "follows";
      rows.push({
        level, id: entity.id, name: entity.name, verdict,
        status: entity.status, spend: entity.spend,
        campaign: level === "campaign" ? null : entity.campaign, adset: level === "ad" ? entity.adset : null,
        ...(reading.problems.length ? { problems: reading.problems } : {}),
        ...(reading.name !== entity.name ? { rewritten: reading.name } : {}),
        ...(entity.details ? { details: entity.details } : {}),
        ...(verdict === "rewrite" ? { suggestion: { name: reading.name, state: "ready" as const, missing: [] } }
          : verdict === "fix" ? { suggestion: suggestName(naming, args.platform, LEVEL_OF[level], entity.name, { known }) } : {}),
      });
    });
  }
  const summary = Object.fromEntries(levels.filter((l) => read[l]).map((level) => {
    const of = rows.filter((r) => r.level === level);
    const spend = (list: NameRow[]) => round(list.reduce((s, r) => s + (r.spend ?? 0), 0));
    const fix = of.filter((r) => r.verdict === "fix"), rewrite = of.filter((r) => r.verdict === "rewrite");
    return [level, { names: of.length, follows: of.length - fix.length - rewrite.length, rewrite: rewrite.length, fix: fix.length, spend: spend(of), spendToFix: spend(fix), capped: read[level].capped }];
  }));
  const order: Record<Verdict, number> = { fix: 0, rewrite: 1, follows: 2 };
  rows.sort((a, b) => order[a.verdict] - order[b.verdict] || (b.spend ?? 0) - (a.spend ?? 0) || a.name.localeCompare(b.name));
  const base = {
    platform: args.platform, account_id: args.account_id, period: drill ? { since: args.since!, until: args.until! } : null,
    convention: {
      source: source.kind === "saved" ? `saved for client ${source.clientKey}` : "passed in the call, not saved",
      templates: templatesOf(naming, args.platform),
      separator: naming.separator ?? "_", enforcement: naming.enforcement ?? "warn",
    },
    summary,
    scope: drill
      ? `Names of the ${levels.map((l) => LEVEL_LABEL[l]).join(", ")} that delivered from ${args.since} to ${args.until}. Objects without delivery in the period are not read.`
      : `Names of every ${levels.map((l) => LEVEL_LABEL[l]).join(", ")} of the account, active or paused; no spend is read. Deleted, archived and canceled objects are left out.`,
    next: "Renaming goes through a preview and the person's confirmation; never rename from this result alone.",
  };
  let kept = rows.slice(0, limits.rows);
  const size = (list: NameRow[]) => JSON.stringify({ ...base, rows: list }).length;
  while (kept.length && size(kept) > limits.chars) kept = kept.slice(0, Math.floor(kept.length * 0.85));
  const left = rows.length - kept.length;
  return { ...base, rows: kept, coverage: { names: rows.length, shown: kept.length, leftOut: left }, warnings: [...new Set(warnings)] };
}

const IDENTITY = ["platform", "client", "brand", "brandCode", "advertiser"];

function knownValues(readings: { ok: boolean; values?: Record<string, string> }[], source: Source) {
  const known: Record<string, string> = {};
  for (const key of IDENTITY) {
    const seen = new Set(readings.filter((r) => r.ok && r.values?.[key]).map((r) => r.values![key]));
    if (seen.size === 1) known[key] = [...seen][0];
  }
  if (source.kind === "saved" && /^[A-Za-z0-9][A-Za-z0-9-]{0,11}$/.test(source.clientKey)) for (const key of ["client", "brand"]) known[key] ??= source.clientKey;
  return known;
}

function templatesOf(naming: PlanNaming, platform: NamesPlatform) {
  const own = (naming.byPlatform as Record<string, Partial<Record<NameLevel, string>>> | undefined)?.[platform];
  return { campaign: own?.campaign ?? naming.campaign, adSet: own?.adSet ?? naming.adSet, ad: own?.ad ?? naming.ad };
}

const round = (n: number) => Math.round(n * 100) / 100;
