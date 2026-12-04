import type { Sql } from "./db";
import type { BoundAccount } from "./types";
import { ensureChatgptSchema } from "./chatgpt-schema";

export const SETTINGS_READ_TOOL = "get_plugin_settings";
export const SETTINGS_UPDATE_TOOL = "update_plugin_settings";
export const SETTINGS_CAPABILITY = { readTool: SETTINGS_READ_TOOL, updateTool: SETTINGS_UPDATE_TOOL };

export const PERIODS = {
  last_7_days: "Last 7 days",
  last_14_days: "Last 14 days",
  last_30_days: "Last 30 days",
  month_to_date: "Month to date",
  last_month: "Last month",
} as const;
export type PeriodKey = keyof typeof PERIODS;

export const KPI_FOCUS = {
  performance: { label: "Performance: spend, results, CPA", metrics: ["spend", "conversions", "cpa"] },
  reach: { label: "Reach: impressions, CPM, spend", metrics: ["impressions", "cpm", "spend"] },
  engagement: { label: "Engagement: clicks, CTR, CPC", metrics: ["clicks", "ctr", "cpc"] },
} as const;
export type KpiFocus = keyof typeof KPI_FOCUS;

export const ASK_EACH_TIME = "Ask each time";

export type PluginSettings = {
  defaultWorkspaceId: string | null;
  period: PeriodKey;
  kpiFocus: KpiFocus;
  comparePrevious: boolean;
};

export const DEFAULT_SETTINGS: PluginSettings = {
  defaultWorkspaceId: null,
  period: "last_7_days",
  kpiFocus: "performance",
  comparePrevious: true,
};

type Workspace = { id: string; name: string };
type Row = Record<string, unknown>;

function ownerKey(account: BoundAccount) {
  return { org: account.orgId, user: account.userId ?? account.clerkUserId };
}

function sanitize(raw: unknown, workspaces: Workspace[]): PluginSettings {
  const row = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw as Row : {};
  const period = typeof row.period === "string" && Object.hasOwn(PERIODS, row.period) ? row.period as PeriodKey : DEFAULT_SETTINGS.period;
  const kpiFocus = typeof row.kpiFocus === "string" && Object.hasOwn(KPI_FOCUS, row.kpiFocus) ? row.kpiFocus as KpiFocus : DEFAULT_SETTINGS.kpiFocus;
  const workspace = typeof row.defaultWorkspaceId === "string" && workspaces.some((w) => w.id === row.defaultWorkspaceId) ? row.defaultWorkspaceId : null;
  return {
    defaultWorkspaceId: workspace,
    period,
    kpiFocus,
    comparePrevious: typeof row.comparePrevious === "boolean" ? row.comparePrevious : DEFAULT_SETTINGS.comparePrevious,
  };
}

export function workspaceLabels(workspaces: Workspace[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const w of workspaces) counts.set(w.name, (counts.get(w.name) ?? 0) + 1);
  return new Map(workspaces.map((w) => [w.id, (counts.get(w.name) ?? 0) > 1 ? `${w.name} (${w.id.slice(0, 6)})` : w.name]));
}

export async function readPluginSettings(sql: Sql | null, account: BoundAccount): Promise<PluginSettings> {
  const workspaces = account.workspaces ?? [];
  if (!sql || account.dev) return sanitize({}, workspaces);
  if (!await ensureChatgptSchema(sql)) return sanitize({}, workspaces);
  const { org, user } = ownerKey(account);
  try {
    const rows = await sql`SELECT settings FROM mcp_user_settings WHERE org_id = ${org} AND user_id = ${user} LIMIT 1` as { settings: unknown }[];
    return sanitize(rows[0]?.settings ?? {}, workspaces);
  } catch (error) {
    console.error("[settings] read failed", error instanceof Error ? error.message : String(error));
    return sanitize({}, workspaces);
  }
}

export class SettingsError extends Error {}

export async function updatePluginSettings(sql: Sql | null, account: BoundAccount, set: Row): Promise<PluginSettings> {
  const workspaces = account.workspaces ?? [];
  const current = await readPluginSettings(sql, account);
  const next: PluginSettings = { ...current };
  const labels = workspaceLabels(workspaces);
  for (const [key, value] of Object.entries(set)) {
    if (key === "default_workspace") {
      if (value === ASK_EACH_TIME) { next.defaultWorkspaceId = null; continue; }
      const match = [...labels.entries()].find(([, label]) => label === value) ?? workspaces.filter((w) => w.id === value).map((w) => [w.id, w.name] as const)[0];
      if (!match) throw new SettingsError(`Unknown client "${String(value)}". Choose one of: ${[ASK_EACH_TIME, ...labels.values()].join(", ")}.`);
      next.defaultWorkspaceId = match[0];
    } else if (key === "default_period") {
      const entry = Object.entries(PERIODS).find(([k, label]) => value === label || value === k);
      if (!entry) throw new SettingsError(`Unknown period. Choose one of: ${Object.values(PERIODS).join(", ")}.`);
      next.period = entry[0] as PeriodKey;
    } else if (key === "kpi_focus") {
      const entry = Object.entries(KPI_FOCUS).find(([k, focus]) => value === focus.label || value === k);
      if (!entry) throw new SettingsError(`Unknown KPI focus. Choose one of: ${Object.values(KPI_FOCUS).map((f) => f.label).join(", ")}.`);
      next.kpiFocus = entry[0] as KpiFocus;
    } else if (key === "compare_previous") {
      if (typeof value !== "boolean") throw new SettingsError("compare_previous must be true or false.");
      next.comparePrevious = value;
    } else {
      throw new SettingsError(`Unknown setting "${key}".`);
    }
  }
  if (!sql || account.dev) throw new SettingsError("Settings are saved with your Get MCP Ads account. Connect with OAuth to save them.");
  if (!await ensureChatgptSchema(sql)) throw new SettingsError("Settings storage is temporarily unavailable. Retry in a moment.");
  const { org, user } = ownerKey(account);
  await sql`
    INSERT INTO mcp_user_settings (org_id, user_id, settings, revision, updated_at)
    VALUES (${org}, ${user}, ${JSON.stringify(next)}::jsonb, 1, now())
    ON CONFLICT (org_id, user_id) DO UPDATE
      SET settings = EXCLUDED.settings, revision = mcp_user_settings.revision + 1, updated_at = now()`;
  return next;
}

export function settingsReadResult(settings: PluginSettings, workspaces: Workspace[]) {
  const labels = workspaceLabels(workspaces);
  const workspaceValues = [ASK_EACH_TIME, ...labels.values()];
  return {
    schema: {
      type: "object" as const,
      properties: {
        default_workspace: {
          type: "string",
          title: "Default client",
          description: "The client workspace to use when a request does not name one.",
          enum: workspaceValues,
        },
        default_period: {
          type: "string",
          title: "Default reporting period",
          description: "Used when a request gives no dates. Days are complete days in each source's reporting timezone.",
          enum: Object.values(PERIODS),
        },
        kpi_focus: {
          type: "string",
          title: "KPI focus",
          description: "Columns of the Ads cockpit and default creative KPIs.",
          enum: Object.values(KPI_FOCUS).map((f) => f.label),
        },
        compare_previous: {
          type: "boolean",
          title: "Compare with the previous period",
          description: "Load the equal-length previous period next to each snapshot.",
        },
      },
      required: ["default_workspace", "default_period", "kpi_focus", "compare_previous"],
    },
    values: settingsValues(settings, workspaces),
    layout: [
      {
        kind: "group" as const,
        title: "Reporting defaults",
        items: [
          { kind: "property" as const, property: "default_workspace" },
          { kind: "property" as const, property: "default_period" },
          { kind: "property" as const, property: "kpi_focus" },
          { kind: "property" as const, property: "compare_previous" },
        ],
      },
      {
        kind: "group" as const,
        title: "Accounts and plan",
        items: [
          { kind: "tool" as const, tool: "open_ads_cockpit", title: "Open the Ads cockpit", description: "Every client, account, alert and automation in one place." },
          { kind: "tool" as const, tool: "get_connection_status", title: "Check connected sources", description: "Connected platforms, selected accounts and plan limits." },
        ],
      },
    ],
  };
}

export function settingsValues(settings: PluginSettings, workspaces: Workspace[]) {
  const labels = workspaceLabels(workspaces);
  return {
    default_workspace: settings.defaultWorkspaceId ? labels.get(settings.defaultWorkspaceId) ?? ASK_EACH_TIME : ASK_EACH_TIME,
    default_period: PERIODS[settings.period],
    kpi_focus: KPI_FOCUS[settings.kpiFocus].label,
    compare_previous: settings.comparePrevious,
  };
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (date: Date, days: number) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days));

export function resolvePeriod(key: PeriodKey, now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  let since: Date;
  let until: Date;
  if (key === "month_to_date") {
    since = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    until = today;
  } else if (key === "last_month") {
    since = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
    until = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0));
  } else {
    const days = key === "last_7_days" ? 7 : key === "last_14_days" ? 14 : 30;
    until = addDays(today, -1);
    since = addDays(until, -(days - 1));
  }
  const length = Math.round((until.getTime() - since.getTime()) / 86_400_000) + 1;
  const previousUntil = addDays(since, -1);
  const previousSince = addDays(previousUntil, -(length - 1));
  return {
    key,
    label: PERIODS[key],
    since: isoDay(since),
    until: isoDay(until),
    previous: { since: isoDay(previousSince), until: isoDay(previousUntil) },
  };
}

export function preferencesSummary(settings: PluginSettings, workspaces: Workspace[], now = new Date()) {
  const period = resolvePeriod(settings.period, now);
  const workspace = workspaces.find((w) => w.id === settings.defaultWorkspaceId);
  return {
    defaultClient: workspace ? { workspace_id: workspace.id, name: workspace.name } : null,
    defaultPeriod: { label: period.label, since: period.since, until: period.until },
    kpiFocus: { label: KPI_FOCUS[settings.kpiFocus].label, metrics: [...KPI_FOCUS[settings.kpiFocus].metrics] },
    comparePrevious: settings.comparePrevious,
    note: "Personal defaults from the Get MCP Ads plugin settings. Apply them only when the request names no client or dates; an explicit request always wins.",
  };
}
