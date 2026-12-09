import {
  auditResult,
  AUDIT_LOOKBACK_DAYS,
  platformLink,
  type AuditFinding,
  type DestinationsAlertConfig,
  type KindAlertConfig,
  type KindAlertResult,
  type NamingAlertConfig,
} from "@get-mcp-ads/data/alerts";
import { checkNames, NamesError, type ConventionLookup } from "./naming-compliance";
import { checkDestinations, DestinationsError, type UtmLookup } from "./ad-destinations";
import { conventionsOf, utmOf } from "./launcher/settings";
import { normalizeStatus } from "./entity-status";
import type { Sql } from "./db";
import type { BoundAccount } from "./types";

export type KindCall = (tool: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
export type KindContext = { sql: Sql; account: BoundAccount; call: KindCall; now: Date; fetchPage?: typeof fetch };

const DAY = 86_400_000;
const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export async function readAlertKind(config: KindAlertConfig, ctx: KindContext): Promise<{ result: KindAlertResult }> {
  if (config.kind === "naming") return { result: await readNaming(config, ctx) };
  return { result: await readDestinations(config, ctx) };
}

const INACTIVE = new Set(["paused", "archived", "ended", "inactive", "deleted", "removed"]);
const isInactive = (status: string | null | undefined) => {
  if (!status) return false;
  const normalized = normalizeStatus(status) ?? status.toLowerCase();
  return INACTIVE.has(normalized);
};
const auditPeriod = (now: Date) => {
  const until = utcDay(now.getTime() - DAY);
  return { since: utcDay(Date.parse(`${until}T00:00:00Z`) - (AUDIT_LOOKBACK_DAYS - 1) * DAY), until };
};
const DRILL = new Set(["meta_ads", "google_ads", "tiktok_ads"]);
const LIMITS = { rows: 5000, chars: Number.MAX_SAFE_INTEGER };

async function readNaming(config: NamingAlertConfig, ctx: KindContext): Promise<KindAlertResult> {
  const checkedAt = new Date().toISOString();
  const period = DRILL.has(config.source) ? auditPeriod(ctx.now) : null;
  const saved: ConventionLookup = async (platform, accountId) => (await conventionsOf(ctx.sql, ctx.account))({ platform: platform as never, accountId });
  let data: Awaited<ReturnType<typeof checkNames>>;
  try {
    data = await checkNames(ctx.call, { platform: config.source, account_id: config.account_id, ...(config.levels ? { levels: config.levels } : {}), ...(period ?? {}) }, saved, LIMITS);
  } catch (error) {
    if (error instanceof NamesError || (error instanceof Error && error.message.startsWith("Several client naming conventions")))
      return { kind: "naming", state: "insufficient_data", value: null, reference: null, threshold: null, checked_at: checkedAt, reason: error.message.replace(/ Save the client's convention.*$/, " Save the client's naming convention in the Launcher settings.") };
    throw error;
  }
  const findings: AuditFinding[] = data.rows
    .filter((r) => r.verdict === "fix" || (config.include_rewrite && r.verdict === "rewrite"))
    .filter((r) => !isInactive(r.status) && r.spend !== 0)
    .map((r) => ({
      key: `naming:${r.level}:${r.id}:${r.name}`,
      level: r.level, id: r.id, name: r.name, verdict: r.verdict,
      problem: r.verdict === "rewrite" ? `Old writing: rewrite as ${r.rewritten ?? r.suggestion?.name ?? "the convention's form"}` : (r.problems?.length ? r.problems.join("; ") : "Does not follow the convention"),
      campaign: r.campaign, suggestion: r.suggestion?.name ?? r.rewritten ?? null, spend: r.spend,
      link: platformLink(config.source, config.account_id, r.level, r.id),
    }));
  const counts: Record<string, number> = {};
  for (const level of Object.values(data.summary) as { fix: number; rewrite: number; follows: number }[])
    for (const verdict of ["fix", "rewrite", "follows"] as const) counts[verdict] = (counts[verdict] ?? 0) + level[verdict];
  return auditResult(config, { findings, checked: data.coverage.names, period, warnings: data.warnings, checkedAt, counts });
}

function destinationProblem(row: { verdict: string; destinations: { url: string; page: string; status?: number; utm: { missing: string[]; mismatched: { param: string; found: string; expected: string }[]; none?: true } }[] }) {
  if (row.verdict === "no_destination") return "No landing page found";
  if (row.verdict === "broken") {
    const d = row.destinations.find((x) => x.page === "missing" || x.page === "unreachable");
    return d ? `${d.page === "missing" ? `Page answers ${d.status ?? "an error"}` : "Page does not answer"}: ${d.url}` : "Broken landing page";
  }
  const d = row.destinations.find((x) => x.utm.missing.length || x.utm.mismatched.length || x.utm.none);
  if (!d) return "UTM parameters differ from the template";
  if (d.utm.none) return `No UTM parameter: ${d.url}`;
  return [
    ...(d.utm.missing.length ? [`missing ${d.utm.missing.join(", ")}`] : []),
    ...d.utm.mismatched.map((m) => `${m.param} is ${m.found}, expected ${m.expected}`),
  ].join("; ").replace(/^./, (c) => c.toUpperCase());
}

async function readDestinations(config: DestinationsAlertConfig, ctx: KindContext): Promise<KindAlertResult> {
  const checkedAt = new Date().toISOString();
  const period = auditPeriod(ctx.now);
  const saved: UtmLookup = async (platform, accountId) => (await utmOf(ctx.sql, ctx.account))(platform, accountId);
  let data: Awaited<ReturnType<typeof checkDestinations>>;
  try {
    data = await checkDestinations(ctx.call, { platform: config.source, account_id: config.account_id, ...period, check_pages: config.findings.includes("broken") }, saved, ctx.fetchPage ?? fetch, LIMITS);
  } catch (error) {
    if (error instanceof DestinationsError || (error instanceof Error && error.message.startsWith("Several client UTM templates")))
      return { kind: "destinations", state: "insufficient_data", value: null, reference: null, threshold: null, checked_at: checkedAt, reason: error.message };
    throw error;
  }
  const wanted = new Set<string>(config.findings);
  const findings: AuditFinding[] = data.rows
    .filter((r) => wanted.has(r.verdict) && !isInactive(r.status))
    .map((r) => ({
      key: `destinations:${r.verdict}:${r.level}:${r.id}`,
      level: r.level, id: r.id, name: r.name, verdict: r.verdict, problem: destinationProblem(r),
      campaign: r.campaign, url: r.destinations[0]?.url ?? null, spend: r.spend,
      link: platformLink(config.source, config.account_id, r.level, r.id),
    }));
  const s = data.summary;
  const counts = { broken: s.broken.ads, utm: s.utm.ads, no_destination: s.noDestination.ads, catalog: s.catalog.ads, hosted: s.hosted.ads, ok: s.ok.ads };
  return auditResult(config, { findings, checked: data.coverage.ads, period, counts, warnings: [...(data.utmTemplate.params ? [] : [`UTM template: ${data.utmTemplate.source}.`]), ...data.warnings], checkedAt });
}
