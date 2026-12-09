import { alertSubject, alertSummary, type AlertConfig, type AlertResult } from "@get-mcp-ads/data/alerts";
import { appUrl, mcpOrigin } from "./urls";
import type { Env } from "./types";
import { sourceScope } from "./plugin-account";
import { entityStatuses } from "./entity-status";
import { PLANS, type Plan } from "@get-mcp-ads/db/plans";
import { usageSummary } from "./metering";
import { canUseAlerts } from "./alert-tools";
import { loadBusinessSource } from "./business-review";
import { ADJUST_BREAKDOWNS, adjustOptionsSchema, type AdjustOptions } from "@get-mcp-ads/data/adjust";
import { APPSFLYER_BREAKDOWNS, appsFlyerOptionsSchema, type AppsFlyerOptions } from "@get-mcp-ads/data/appsflyer";
import type { BusinessSource } from "./business-schema";
import type { ToolCall } from "./creative-performance";
import { previousPeriod } from "./creative-trends";
import type { Sql } from "./db";
import { listSubscriptions } from "./events";
import { launchView } from "./launcher/engine";
import { fromRow } from "./launcher/store";
import { indexEntities } from "./mentions";
import { KPI_FOCUS, readPluginSettings, resolvePeriod, settingsValues, type PeriodKey, type PluginSettings } from "./plugin-settings";
import { PLATFORM_SPECS, type PlatformKey } from "./registry";
import type { BoundAccount } from "./types";

type Row = Record<string, unknown>;

export const COCKPIT_ROUTES = ["overview", "accounts", "alerts", "automations", "launches", "exports", "reviews"] as const;
export type CockpitRoute = (typeof COCKPIT_ROUTES)[number];

export const SNAPSHOT_PLATFORMS: PlatformKey[] = ["meta_ads", "google_ads", "tiktok_ads", "pinterest_ads", "ga4", "search_console", "adjust", "appsflyer", "openai_ads"];

export const PLATFORM_LABELS: Record<string, string> = {
  openai_ads: "ChatGPT Ads",
  adjust: "Adjust",
  appsflyer: "AppsFlyer",
  shopify: "Shopify",
  meta_ads: "Meta", google_ads: "Google Ads", tiktok_ads: "TikTok", pinterest_ads: "Pinterest", snapchat_ads: "Snapchat",
  linkedin_ads: "LinkedIn", reddit_ads: "Reddit", bing_ads: "Microsoft Advertising", amazon_ads: "Amazon Ads",
  apple_ads: "Apple Ads", x_ads: "X Ads", rtb_house: "RTB House", ga4: "Google Analytics", search_console: "Search Console",
};

const LOGO_FILES: Record<string, string> = {
  openai_ads: "chatgpt",
  adjust: "adjust",
  appsflyer: "appsflyer",
  meta_ads: "meta", google_ads: "google-ads", tiktok_ads: "tiktok", pinterest_ads: "pinterest", snapchat_ads: "snapchat",
  linkedin_ads: "linkedin", reddit_ads: "reddit", bing_ads: "microsoft", amazon_ads: "amazon-ads", apple_ads: "apple-ads",
  rtb_house: "rtb-house", ga4: "ga4", search_console: "search-console",
};

type UrlEnv = Pick<Env, "APP_BASE_URL" | "MCP_PUBLIC_URL" | "MCP_ISSUER">;

export function platformLogo(platform: string, env: UrlEnv = {}): string {
  const file = LOGO_FILES[platform];
  if (file) return appUrl(env, `/home/assets/${file}.svg`) ?? `/home/assets/${file}.svg`;
  try { return `${mcpOrigin(env)}/icon.svg`; } catch { return "/icon.svg"; }
}

export type InventoryWorkspace = {
  id: string;
  name: string;
  permission: "read" | "write";
  connections: { platform: string; allowedAccounts: string[]; accounts: { id: string; name: string; currency?: string }[] }[];
};

const iso = (value: unknown) => (value ? new Date(String(value)).toISOString() : null);
const text = (value: unknown, max = 200) => (typeof value === "string" ? value.slice(0, max) : value === null || value === undefined ? "" : String(value).slice(0, max));

async function safe<T>(label: string, fallback: T, run: () => Promise<T>, failed?: string[]): Promise<T> {
  try { return await run(); }
  catch (error) {
    console.warn(`[cockpit] ${label} unavailable`, error instanceof Error ? error.message : String(error));
    failed?.push(label);
    return fallback;
  }
}

type SourceRef = { platform: string; accountId: string | null };

function exportSources(config: Row): SourceRef[] {
  const query = (config.query ?? {}) as Row;
  const ids = Array.isArray(query.account_ids) ? query.account_ids.map(String) : [];
  if (typeof query.source !== "string") return [];
  return ids.length ? ids.map((id) => ({ platform: String(query.source), accountId: id })) : [{ platform: query.source, accountId: null }];
}

function reviewSources(report: Row): SourceRef[] {
  return (Array.isArray(report.sources) ? report.sources : []).flatMap((s) => {
    const source = ((s as Row)?.source ?? {}) as Row;
    return typeof source.platform === "string" ? [{ platform: source.platform, accountId: typeof source.account_id === "string" ? source.account_id : null }] : [];
  });
}

export function reachability(inventory: InventoryWorkspace[]) {
  const platforms = new Set(inventory.flatMap((w) => w.connections.map((c) => c.platform)));
  const accounts = new Set(inventory.flatMap((w) => w.connections.flatMap((c) => c.accounts.map((a) => `${c.platform}|${a.id}`))));
  const one = (s: SourceRef) => platforms.has(s.platform) && (!s.accountId || accounts.has(`${s.platform}|${s.accountId}`));
  return (sources: SourceRef[]) => sources.every(one);
}

export type CockpitArgs = { workspace_id?: string; view?: CockpitRoute; period?: PeriodKey };

export async function cockpitSnapshot(sql: Sql | null, account: BoundAccount, inventory: InventoryWorkspace[], args: CockpitArgs = {}, mode: "cockpit" | "panel" = "cockpit", modelTools: Set<string> | null = null, env: UrlEnv = {}) {
  const opens = (tool: string) => !modelTools || modelTools.has(tool);
  const [settings, alertsEntitled, member, managesSources, usage] = await Promise.all([
    readPluginSettings(sql, account) as Promise<PluginSettings>,
    sql && !account.dev ? safe("alerts entitlement", false, () => canUseAlerts(sql, account)) : Promise.resolve(false),
    account.dev ? Promise.resolve({ role: "owner" as string | null, name: null as string | null }) : sql ? safe("role", { role: null as string | null, name: null as string | null }, async () => {
      const rows = await sql`SELECT m.role, u.name FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.org_id::text = ${account.orgId} AND m.user_id::text = ${account.userId} LIMIT 1` as { role: string; name: string | null }[];
      return { role: rows[0]?.role ?? null, name: rows[0]?.name ?? null };
    }) : Promise.resolve({ role: null as string | null, name: null as string | null }),
    account.dev ? Promise.resolve(true) : sql ? safe("source scope", false, async () => (await sourceScope(sql, account)).manage) : Promise.resolve(false),
    sql && !account.dev ? safe("usage", null, () => usageSummary(sql, account.orgId, account.plan as Plan, account.orgCreatedAt)) : Promise.resolve(null),
  ]);
  const workspaces = inventory.map((w) => ({
    id: w.id,
    name: w.name,
    permission: w.permission,
    isDefault: w.id === settings.defaultWorkspaceId,
    isOrgDefault: w.id === account.orgId,
    accounts: w.connections.flatMap((c) => c.accounts.map((a) => ({
      platform: c.platform,
      platformLabel: PLATFORM_LABELS[c.platform] ?? c.platform,
      logoUrl: platformLogo(c.platform, env),
      accountId: a.id,
      name: a.name || a.id,
      currency: a.currency ?? null,
      snapshot: SNAPSHOT_PLATFORMS.includes(c.platform as PlatformKey),
    }))),
  }));
  const selected = typeof args.workspace_id === "string" && workspaces.some((w) => w.id === args.workspace_id)
    ? args.workspace_id
    : settings.defaultWorkspaceId && workspaces.some((w) => w.id === settings.defaultWorkspaceId)
      ? settings.defaultWorkspaceId
      : workspaces.length === 1 ? workspaces[0].id : null;
  const period = resolvePeriod(args.period ?? settings.period);
  const scope = workspaces.map((w) => w.id);
  const plan = PLANS[account.plan];
  const reach = reachability(inventory);

  const role = member.role;
  const firstName = member.name?.trim().split(/\s+/)[0]?.slice(0, 40) || null;
  const unavailable: string[] = [];
  const [alerts, automations, launches, exports, reviews] = await Promise.all([
    alertsEntitled && sql ? safe("alerts", { active: 0, activeByWorkspace: {} as Record<string, number>, rules: [] as Row[], recent: [] as Row[] }, () => recentAlerts(sql, account, scope, selected, env), unavailable) : Promise.resolve({ active: 0, activeByWorkspace: {} as Record<string, number>, rules: [] as Row[], recent: [] as Row[] }),
    safe("automations", [], () => listSubscriptions(sql, account), unavailable),
    sql && !account.dev ? safe("launches", [] as Row[], () => recentLaunches(sql, account, scope, selected), unavailable) : Promise.resolve([] as Row[]),
    sql && !account.dev ? safe("exports", [] as Row[], () => recentExports(sql, account, scope, selected), unavailable) : Promise.resolve([] as Row[]),
    sql && !account.dev ? safe("reviews", [] as Row[], () => recentReviews(sql, account, scope, selected), unavailable) : Promise.resolve([] as Row[]),
  ]);

  return {
    kind: "getmcpads_cockpit",
    version: 1,
    mode,
    unavailable,
    generatedAt: new Date().toISOString(),
    route: args.view ?? "overview",
    plan: { id: account.plan, label: plan?.label ?? account.plan, writes: Boolean(plan?.writes), alerts: alertsEntitled },
    person: { firstName },
    access: { role, canManageSources: managesSources, writes: Boolean(plan?.writes),
      canCreateClients: role === "owner" || role === "admin",
      canMoveBetweenClients: role === "owner" || role === "admin" },
    usage,
    settings: { ...settingsValues(settings, workspaces), kpiMetrics: [...KPI_FOCUS[settings.kpiFocus].metrics], comparePrevious: settings.comparePrevious },
    period,
    periods: (["last_7_days", "last_14_days", "last_30_days", "month_to_date", "last_month"] as PeriodKey[]).map((key) => ({ key, label: resolvePeriod(key).label })),
    workspaces,
    selectedWorkspaceId: selected,
    alerts: { entitled: alertsEntitled, active: alerts.active, activeByWorkspace: alerts.activeByWorkspace, rules: alerts.rules.filter((r) => reach([{ platform: String(r.platform), accountId: r.accountId ? String(r.accountId) : null }])), limit: plan?.activeAlerts ?? null, recent: alerts.recent.filter((a) => reach([{ platform: String(a.platform), accountId: a.accountId ? String(a.accountId) : null }])) },
    automations,
    launches: opens("open_campaign_launch") ? launches.filter((l) => reach(((l.platforms ?? []) as string[]).map((platform) => ({ platform, accountId: null })))) : [],
    exports: exports.filter((e) => reach((e.sources ?? []) as SourceRef[])),
    reviews: reviews.filter((r) => opens(String(r.openTool)) && reach((r.sources ?? []) as SourceRef[])),
    links: {
      dashboard: appUrl(env, "/dashboard") ?? null,
      sources: appUrl(env, "/dashboard/sources") ?? null,
      alerts: appUrl(env, "/dashboard") ?? null,
    },
  };
}

const DEPTH = { selected: 12, other: 4, total: 60 };
const depthFor = (selected: string | null) => ({ selected: selected ?? "", deep: DEPTH.selected, other: selected ? DEPTH.other : DEPTH.other + 2 });

const RULES_LIMIT = 50;

async function recentAlerts(sql: Sql, account: BoundAccount, scope: string[], selected: string | null = null, env: UrlEnv = {}) {
  const d = depthFor(selected);
  const counts = await sql`SELECT workspace_id::text AS ws, count(*)::int AS n FROM alert_rules
    WHERE org_id::text = ${account.orgId} AND workspace_id::text = ANY(${scope}::text[]) AND state = 'active'
    GROUP BY workspace_id` as { ws: string; n: number }[];
  const activeByWorkspace: Record<string, number> = Object.fromEntries(counts.map((c) => [String(c.ws), Number(c.n)]));
  const active = counts.reduce((sum, c) => sum + Number(c.n), 0);
  const rows = await sql`
    SELECT * FROM (
      SELECT i.id, i.kind, i.created_at, i.evidence, r.id AS rule_id, r.workspace_id, r.config, r.state, r.revision AS rule_revision,
        row_number() OVER (PARTITION BY r.workspace_id ORDER BY i.created_at DESC) AS n
      FROM alert_incidents i JOIN alert_rules r ON r.id = i.rule_id
      WHERE r.org_id::text = ${account.orgId} AND r.workspace_id::text = ANY(${scope}::text[])
    ) ranked
    WHERE n <= CASE WHEN workspace_id::text = ${d.selected} THEN ${d.deep}::int ELSE ${d.other}::int END
    ORDER BY created_at DESC LIMIT ${DEPTH.total}` as Row[];
  const ruleRows = await sql`SELECT id, workspace_id, config, state, revision, next_run_at, last_checked_at, incident_open, updated_at FROM alert_rules
    WHERE org_id::text = ${account.orgId} AND workspace_id::text = ANY(${scope}::text[]) AND state IN ('active','paused')
    ORDER BY (state = 'active') DESC, updated_at DESC LIMIT ${RULES_LIMIT}` as Row[];
  const rules = ruleRows.map((row) => {
    const config = (row.config ?? {}) as unknown as AlertConfig;
    let condition = "";
    try { condition = alertSummary(config); } catch { condition = ""; }
    return {
      id: String(row.id),
      name: text((config as unknown as Row).name, 200) || "Alert",
      state: text(row.state, 20),
      revision: typeof row.revision === "number" ? row.revision : Number(row.revision ?? 1),
      workspaceId: String(row.workspace_id),
      platform: text(config.source, 40),
      platformLabel: PLATFORM_LABELS[String(config.source)] ?? text(config.source, 40),
      accountId: text(config.account_id, 120),
      metric: text(alertSubject(config), 60),
      condition: condition.slice(0, 400),
      firing: row.incident_open === true,
      nextCheckAt: iso(row.next_run_at),
      lastCheckedAt: iso(row.last_checked_at),
      url: appUrl(env, `/dashboard`) ?? null,
    };
  });
  return {
    active,
    activeByWorkspace,
    rules,
    recent: rows.map((row) => {
      const evidence = (row.evidence ?? {}) as Row;
      const config = ((evidence.config ?? row.config) ?? {}) as unknown as AlertConfig;
      const result = evidence.result as AlertResult | undefined;
      let condition = "";
      try { condition = alertSummary(config); } catch { condition = ""; }
      return {
        id: String(row.id),
        alertId: String(row.rule_id),
        name: text((config as unknown as Row).name, 200) || "Alert",
        kind: row.kind === "resolved" ? "resolved" : "triggered",
        state: text(row.state, 20),
        ruleState: text(row.state, 20),
        ruleRevision: typeof row.rule_revision === "number" ? row.rule_revision : row.rule_revision ? Number(row.rule_revision) : null,
        workspaceId: String(row.workspace_id),
        platform: text(config.source, 40),
        platformLabel: PLATFORM_LABELS[String(config.source)] ?? text(config.source, 40),
        accountId: text(config.account_id, 120),
        metric: text(alertSubject(config), 60),
        condition: condition.slice(0, 400),
        value: typeof result?.value === "number" ? result.value : null,
        threshold: typeof result?.threshold === "number" ? result.threshold : null,
        currency: typeof result?.current?.currency === "string" ? result.current.currency : null,
        at: iso(row.created_at),
        url: appUrl(env, `/dashboard`) ?? null,
      };
    }),
  };
}

export function launchIssue(targets: { platform: string; steps: unknown[] }[]): { platform: string; kind: "refused" | "uncertain"; step: string | null; message: string } | null {
  for (const target of targets) {
    for (const raw of target.steps) {
      const step = (raw ?? {}) as { status?: string; error?: unknown; label?: unknown; title?: unknown; tool?: unknown };
      if (step.status !== "blocked" && step.status !== "unknown") continue;
      const said = typeof step.error === "string" ? step.error : "";
      const first = said.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/)[0] ?? "";
      const label = [step.label, step.title, step.tool].find((v): v is string => typeof v === "string" && v.trim() !== "");
      return {
        platform: target.platform,
        kind: step.status === "blocked" ? "refused" : "uncertain",
        step: label ? text(label, 120) : null,
        message: text(first, 220) || (step.status === "blocked" ? "The platform refused this step." : "The outcome of this step is unknown."),
      };
    }
  }
  return null;
}

async function recentLaunches(sql: Sql, account: BoundAccount, scope: string[], selected: string | null = null) {
  const d = depthFor(selected);
  const rows = await sql`SELECT * FROM (
      SELECT *, row_number() OVER (PARTITION BY workspace_id ORDER BY updated_at DESC) AS n FROM campaign_launches
      WHERE org_id::text = ${account.orgId} AND clerk_user_id = ${account.clerkUserId} AND workspace_id::text = ANY(${scope}::text[])
    ) ranked
    WHERE n <= CASE WHEN workspace_id::text = ${d.selected} THEN ${d.deep}::int ELSE ${d.other}::int END
    ORDER BY updated_at DESC LIMIT ${DEPTH.total}` as Row[];
  return rows.map((row) => {
    try {
      const view = launchView(fromRow(row));
      const steps = view.targets.flatMap((t) => t.steps as { status?: string }[]);
      return {
        id: view.id,
        title: text(view.title, 200) || "Campaign launch",
        status: view.status,
        intent: view.intent,
        workspaceId: String(row.workspace_id),
        platforms: [...new Set(view.targets.map((t) => t.platform))],
        succeededSteps: steps.filter((s) => s.status === "succeeded").length,
        totalSteps: steps.length,
        updatedAt: iso(row.updated_at),
        ...(view.status === "needs_attention" ? { issue: launchIssue(view.targets), close: { revision: view.revision, approvalHash: view.approvalHash } } : {}),
      };
    } catch {
      return { id: String(row.id), title: "Campaign launch", status: "unknown", workspaceId: String(row.workspace_id), platforms: [], succeededSteps: 0, totalSteps: 0, updatedAt: iso(row.updated_at) };
    }
  });
}

async function recentExports(sql: Sql, account: BoundAccount, scope: string[], selected: string | null = null) {
  const d = depthFor(selected);
  const rows = await sql`
    SELECT * FROM (
      SELECT e.id, e.state, e.revision, e.config, e.spreadsheet_id, e.next_run_at, e.error_message, e.updated_at, e.workspace_id, j.state AS job_state, j.finished_at,
        row_number() OVER (PARTITION BY e.workspace_id ORDER BY e.updated_at DESC) AS n
      FROM data_sheet_exports e LEFT JOIN data_jobs j ON j.id = e.last_job_id
      WHERE e.org_id::text = ${account.orgId} AND e.workspace_id::text = ANY(${scope}::text[]) AND e.state <> 'archived'
    ) ranked
    WHERE n <= CASE WHEN workspace_id::text = ${d.selected} THEN ${d.deep}::int ELSE ${d.other}::int END
    ORDER BY updated_at DESC LIMIT ${DEPTH.total}` as Row[];
  return rows.map((row) => {
    const config = (row.config ?? {}) as Row;
    return {
      id: String(row.id),
      title: text(config.title ?? config.name, 200) || "Google Sheets export",
      state: text(row.state, 20),
      revision: Number(row.revision ?? 1),
      lastRun: text(row.job_state, 20) || null,
      lastRunAt: iso(row.finished_at),
      nextRunAt: iso(row.next_run_at),
      schedule: text(((config.schedule ?? {}) as Row).type, 20) || null,
      error: row.error_message ? text(row.error_message, 300) : null,
      spreadsheetUrl: typeof row.spreadsheet_id === "string" && row.spreadsheet_id ? `https://docs.google.com/spreadsheets/d/${row.spreadsheet_id}` : null,
      workspaceId: String(row.workspace_id),
      sources: exportSources(config),
    };
  });
}

async function recentReviews(sql: Sql, account: BoundAccount, scope: string[], selected: string | null = null) {
  const d = depthFor(selected);
  const [business, creative] = await Promise.all([sql`SELECT * FROM (
      SELECT id, workspace_id, report, created_at, row_number() OVER (PARTITION BY workspace_id ORDER BY created_at DESC) AS n FROM business_reviews
      WHERE org_id::text = ${account.orgId} AND clerk_user_id = ${account.clerkUserId} AND workspace_id::text = ANY(${scope}::text[]) AND deleted_at IS NULL
    ) ranked
    WHERE n <= CASE WHEN workspace_id::text = ${d.selected} THEN ${d.deep}::int ELSE ${d.other}::int END
    ORDER BY created_at DESC LIMIT ${DEPTH.total}` as Promise<Row[]>, sql`SELECT * FROM (
      SELECT id, workspace_id, platform, account_id, report, created_at, row_number() OVER (PARTITION BY workspace_id ORDER BY created_at DESC) AS n FROM creative_reviews
      WHERE org_id::text = ${account.orgId} AND clerk_user_id = ${account.clerkUserId} AND workspace_id::text = ANY(${scope}::text[]) AND deleted_at IS NULL
    ) ranked
    WHERE n <= CASE WHEN workspace_id::text = ${d.selected} THEN ${d.deep}::int ELSE ${d.other}::int END
    ORDER BY created_at DESC LIMIT ${DEPTH.total}` as Promise<Row[]>]);
  const period = (report: Row) => {
    const p = (report.period ?? {}) as Row;
    return typeof p.since === "string" && typeof p.until === "string" ? { since: p.since, until: p.until } : null;
  };
  return [
    ...business.map((row) => {
      const report = (row.report ?? {}) as Row;
      return { id: String(row.id), type: report.kind === "landing_pages" ? "landing" : "business", title: text(report.title, 200) || "Business review", period: period(report), workspaceId: String(row.workspace_id), createdAt: iso(row.created_at), openTool: report.kind === "landing_pages" ? "open_landing_page_review" : "open_business_review", sources: reviewSources(report) };
    }),
    ...creative.map((row) => {
      const report = (row.report ?? {}) as Row;
      return { id: String(row.id), type: "creative", title: text(report.title, 200) || `Creative review · ${PLATFORM_LABELS[String(row.platform)] ?? row.platform}`, period: period(report), workspaceId: String(row.workspace_id), createdAt: iso(row.created_at), openTool: "open_creative_review", sources: [{ platform: String(row.platform), accountId: String(row.account_id) }] };
    }),
  ].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .filter((review, _i, all) => {
      const limit = review.workspaceId === d.selected ? d.deep : d.other;
      return all.filter((r) => r.workspaceId === review.workspaceId).indexOf(review) < limit;
    })
    .slice(0, DEPTH.total);
}

export type SnapshotArgs = { platform: PlatformKey; account_id: string; since: string; until: string; previous?: { since: string; until: string } | null; dimension?: string; adjust_options?: AdjustOptions; appsflyer_options?: AppsFlyerOptions };

const PINTEREST_POLLS_MS = [1500, 2500, 4000, 6000];

export async function accountSnapshot(call: ToolCall, args: SnapshotArgs, context: { sql: Sql | null; account: BoundAccount; workspaceId: string; accountName?: string; sleep?: (ms: number) => Promise<void>; env?: UrlEnv }) {
  if (!SNAPSHOT_PLATFORMS.includes(args.platform)) {
    return {
      supported: false,
      platform: args.platform,
      platformLabel: PLATFORM_LABELS[args.platform] ?? args.platform,
      accountId: args.account_id,
      message: `Account snapshots are not available for ${PLATFORM_LABELS[args.platform] ?? args.platform} yet. Ask in the conversation for this account's performance.`,
    };
  }
  const source: BusinessSource = { platform: args.platform as BusinessSource["platform"], account_id: args.account_id, label: context.accountName ?? "",
    ...(["ga4", "adjust", "appsflyer", "openai_ads"].includes(args.platform) && args.dimension ? { dimension: args.dimension } : {}),
    ...(args.platform === "adjust" && args.adjust_options ? { adjust_options: adjustOptionsSchema.parse(args.adjust_options) } : {}),
    ...(args.platform === "appsflyer" && args.appsflyer_options ? { appsflyer_options: appsFlyerOptionsSchema.parse(args.appsflyer_options) } : {}),
    ...(args.platform === "ga4" ? { ga4Totals: true } : {}) } as BusinessSource;
  const period = { since: args.since, until: args.until };
  const comparison = args.previous ?? previousPeriod(period);
  let result = await loadBusinessSource(call, source, period, comparison);
  const sleep = context.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (const wait of PINTEREST_POLLS_MS) {
    if (result.status !== "pending") break;
    await sleep(wait);
    result = await loadBusinessSource(call, source, period, comparison, result);
  }
  if (result.status === "pending") result = { ...result, warnings: ["Pinterest is still preparing this report. Refresh in a minute to see it."] };
  const states = ["meta_ads", "google_ads", "tiktok_ads"].includes(args.platform) && result.breakdown.dimension === "Campaign"
    ? await entityStatuses(call, args.platform, args.account_id, "campaign", result.breakdown.rows.map((row) => row.id), {}, { currency: result.currency }) : new Map();
  const campaigns = result.breakdown.rows.map((row) => ({ id: row.id, name: row.name, ...(states.size ? { status: states.get(row.id)?.status ?? null, statusRaw: states.get(row.id)?.raw ?? null, budget: states.get(row.id)?.budget ?? null } : {}), current: row.current, previous: args.previous ? row.previous : null }));
  if (context.sql && result.breakdown.dimension === "Campaign" && args.platform !== "adjust" && args.platform !== "appsflyer") {
    await indexEntities(context.sql, context.account, context.workspaceId, args.platform, args.account_id, campaigns.map((c) => ({ id: c.id, name: c.name })), "campaign")
      .catch(() => undefined);
  }
  return {
    supported: true,
    platform: args.platform,
    platformLabel: PLATFORM_LABELS[args.platform] ?? args.platform,
    logoUrl: platformLogo(args.platform, context.env),
    accountId: args.account_id,
    accountName: context.accountName ?? args.account_id,
    workspaceId: context.workspaceId,
    status: result.status,
    currency: result.currency,
    timezone: result.timezone,
    period,
    previous: args.previous ?? null,
    metrics: result.metrics.map((m) => ({ key: m.key, label: m.label, format: m.format, definition: m.definition, current: m.current, previous: args.previous ? m.previous : null, relativePercent: args.previous ? m.relativePercent : null })),
    breakdown: { dimension: result.breakdown.dimension, key: args.platform === "appsflyer" ? args.dimension ?? "pid" : args.platform === "adjust" ? args.dimension ?? "os_name" : args.platform === "ga4" ? args.dimension ?? "sessionDefaultChannelGroup" : null, partial: result.breakdown.partial, rows: campaigns },
    findings: args.previous ? result.findings.map((f) => ({ title: f.title, detail: f.detail })) : [],
    warnings: result.warnings.slice(0, 8),
    attribution: result.attribution,
    error: result.error,
  };
}

export function connectionStatus(account: BoundAccount, inventory: InventoryWorkspace[], env: UrlEnv = {}) {
  const plan = PLANS[account.plan];
  const byPlatform = new Map<string, number>();
  for (const w of inventory) for (const c of w.connections) byPlatform.set(c.platform, (byPlatform.get(c.platform) ?? 0) + c.accounts.length);
  const sources = [...byPlatform.entries()].map(([platform, accounts]) => ({ platform, label: PLATFORM_LABELS[platform] ?? platform, accounts }));
  const total = sources.reduce((sum, s) => sum + s.accounts, 0);
  const listed = sources.map((s) => `${s.label}: ${s.accounts} account${s.accounts === 1 ? "" : "s"}`).join(" · ");
  const manageUrl = appUrl(env, "/dashboard/sources");
  const where = manageUrl ? ` at ${manageUrl}` : " with get_sources and select_ad_accounts";
  const summary = sources.length
    ? `${listed}. Manage sources${where}.`
    : `No source connected yet: connect one${manageUrl ? where : " with connect_source"}.`;
  return {
    plan: { id: account.plan, label: plan?.label ?? account.plan, accountLimit: plan?.adAccounts ?? null, writes: Boolean(plan?.writes) },
    workspaces: inventory.map((w) => ({ id: w.id, name: w.name, accounts: w.connections.reduce((n, c) => n + c.accounts.length, 0) })),
    sources,
    selectedAccounts: total,
    summary,
    ...(manageUrl ? { manageUrl } : {}),
  };
}

export function isPlatformKey(value: unknown): value is PlatformKey {
  return typeof value === "string" && Object.hasOwn(PLATFORM_SPECS, value);
}

export const GA4_BREAKDOWNS = [
  { key: "sessionDefaultChannelGroup", label: "Default channel group", group: "Channels" },
  { key: "sessionSourceMedium", label: "Source / medium", group: "Traffic" },
  { key: "sessionCampaignName", label: "Campaign", group: "Traffic" },
  { key: "landingPage", label: "Landing page", group: "Content" },
  { key: "deviceCategory", label: "Device", group: "Audience" },
  { key: "country", label: "Country", group: "Audience" },
] as const;

export async function breakdownOptions(call: ToolCall, platform: string, accountId: string) {
  if (platform === "openai_ads") return { platform, default: "campaign", dimensions: [{ key: "campaign", label: "Campaign", group: "Delivery" }], warnings: [] };
  if (platform === "appsflyer") return { platform, default: "pid", dimensions: [...APPSFLYER_BREAKDOWNS], warnings: [] };
  if (platform === "adjust") return { platform, default: "os_name", dimensions: [...ADJUST_BREAKDOWNS], warnings: [] };
  if (platform !== "ga4") return { platform, default: null, dimensions: [] as { key: string; label: string; group: string }[] };
  const dimensions: { key: string; label: string; group: string }[] = [...GA4_BREAKDOWNS];
  const warnings: string[] = [];
  try {
    const payload = await call("ga4_get_channel_groups", { propertyId: accountId }) as { channelGroups?: { name?: string; displayName?: string; systemDefined?: boolean }[] };
    for (const g of payload.channelGroups ?? []) {
      const id = String(g.name ?? "").split("/").pop();
      if (!id || !/^\d+$/.test(id) || g.systemDefined) continue;
      dimensions.splice(1, 0, { key: `sessionCustomChannelGroup:${id}`, label: String(g.displayName ?? `Channel group ${id}`).slice(0, 100), group: "Custom channel groups" });
    }
  } catch {
    warnings.push("Custom channel groups could not be read; the standard breakdowns are offered.");
  }
  return { platform, default: "sessionDefaultChannelGroup", dimensions, warnings };
}
