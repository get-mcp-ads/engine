import { auditRetentionDays } from "@get-mcp-ads/db/workspaces";
import type { Sql } from "./db";
import { memberRole } from "./plugin-account";
import type { BoundAccount } from "./types";

type Row = Record<string, unknown>;
export type ChangeEntry = {
  id: string;
  at: string;
  who: { name: string | null; email: string | null } | null;
  tool: string;
  label: string;
  platform: string | null;
  accountId: string | null;
  workspace: string | null;
  entity: { level: string; id: string; name: string | null } | null;
  status: "applied" | "failed" | "unknown";
  detail: string | null;
  reason: string | null;
};

const LEVELS: Record<string, string> = {
  ad_account: "ad account", campaign_group: "campaign group", campaign: "campaign", adset: "ad set", adgroup: "ad group", ad_group: "ad group",
  asset_group: "asset group", adsquad: "ad squad", line_item: "line item", advertiser: "advertiser", account: "account", ad: "ad",
};
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const PLATFORM_PREFIX = /^(meta|tiktok|google_ads|openai_ads|pinterest|snapchat|linkedin|reddit|bing|amazon_ads|apple_ads|x_ads|rtb_house|ga4|gsc)_/;

export function changeLabel(action: string, requested: Row): { label: string; level: string | null } {
  if (action.includes(".")) {
    const [noun, verb] = action.split(".");
    const said = verb.endsWith("ed") ? verb : verb === "rename" ? "renamed" : verb === "archive" ? "archived" : verb;
    return { label: `${said[0].toUpperCase()}${said.slice(1).replace(/_/g, " ")} ${noun.replace(/_/g, " ").replace(/s$/, "")}`, level: null };
  }
  const rest = action.replace(PLATFORM_PREFIX, "");
  const level = Object.keys(LEVELS).find((k) => new RegExp(`(^|_)${k}(_|$)`).test(rest)) ?? null;
  const thing = level ? LEVELS[level] : "item";
  const status = String(requested.status ?? requested.operation_status ?? "").toUpperCase();
  if (/status/.test(rest) && status) return { label: `${/PAUSE|DISABLE/.test(status) ? "Paused" : /ACTIVE|ENABLE/.test(status) ? "Activated" : "Changed status of"} ${thing}`, level };
  if (/budget/.test(rest)) return { label: `Changed ${thing} budget`, level };
  if (/^rename/.test(rest)) return { label: `Renamed ${thing}`, level };
  if (/^create/.test(rest)) return { label: `Created ${thing}`, level };
  if (/^duplicate/.test(rest)) return { label: `Duplicated ${thing}`, level };
  if (/schedule/.test(rest)) return { label: `Changed ${thing} schedule`, level };
  if (/^delete|^remove/.test(rest)) return { label: `Removed ${thing}`, level };
  const words = rest.replace(/_/g, " ");
  return { label: words[0].toUpperCase() + words.slice(1), level };
}

function changeDetail(requested: Row): string | null {
  const budget = requested.dailyBudget ?? requested.daily_budget ?? requested.budget;
  if (budget !== undefined && budget !== null) return `Daily budget ${budget}${requested.currency ? ` ${requested.currency}` : ""}`;
  if (typeof requested.name === "string" && requested.name) return `Name: ${requested.name.slice(0, 120)}`;
  return null;
}

export async function changeHistory(sql: Sql, account: BoundAccount, args: { workspace_id?: string; platform?: string; account_id?: string; limit?: number; cursor?: string }) {
  const role = await memberRole(sql, account);
  if (role !== "owner" && role !== "admin") return { restricted: true as const, message: "Only Owners and Admins can see the change history.", entries: [] as ChangeEntry[], nextCursor: null };
  const days = auditRetentionDays(account.plan);
  const filtering = true;
  const allowed = (account.workspaces ?? []).map((w) => w.id);
  const workspace = args.workspace_id && (!allowed.length || allowed.includes(args.workspace_id)) ? args.workspace_id : null;
  const platform = filtering ? args.platform ?? null : null;
  const accountId = filtering ? args.account_id ?? null : null;
  const limit = Math.min(Math.max(args.limit ?? 20, 1), 50);
  const [at, id] = (args.cursor ?? "").split("|");
  const cursor = at && id && /^[0-9a-f-]{36}$/.test(id) ? { at, id } : null;
  const rows = await sql`SELECT e.id::text, e.created_at::text AS at, e.action, e.resource_id, e.platform, e.account_id, e.before_state, e.outcome, e.reason,
      u.name AS user_name, u.email AS user_email, w.name AS workspace_name
    FROM audit_events e
    LEFT JOIN users u ON u.id = e.user_id
    LEFT JOIN workspaces w ON w.id = e.workspace_id AND w.org_id = e.org_id
    WHERE e.org_id::text = ${account.orgId}
      AND e.created_at >= now() - ${days} * interval '1 day'
      AND (cardinality(${allowed}::text[]) = 0 OR e.workspace_id::text = ANY(${allowed}::text[]))
      AND (${workspace}::text IS NULL OR e.workspace_id::text = ${workspace})
      AND (${platform}::text IS NULL OR e.platform = ${platform})
      AND (${accountId}::text IS NULL OR e.account_id = ${accountId})
      AND (${cursor?.at ?? null}::timestamptz IS NULL OR (e.created_at, e.id) < (${cursor?.at ?? null}::timestamptz, ${cursor?.id ?? null}::uuid))
    ORDER BY e.created_at DESC, e.id DESC LIMIT ${limit + 1}` as Row[];
  const entries: ChangeEntry[] = rows.slice(0, limit).map((r) => {
    const requested = obj(obj(r.before_state).requested);
    const { label, level } = changeLabel(String(r.action), requested);
    const outcome = String(r.outcome ?? "");
    return {
      id: String(r.id),
      at: new Date(String(r.at)).toISOString(),
      who: r.user_name || r.user_email ? { name: r.user_name ? String(r.user_name) : null, email: r.user_email ? String(r.user_email) : null } : null,
      tool: String(r.action),
      label,
      platform: r.platform ? String(r.platform) : null,
      accountId: r.account_id ? String(r.account_id) : null,
      workspace: r.workspace_name ? String(r.workspace_name) : null,
      entity: r.resource_id ? { level: level ? LEVELS[level] : "item", id: String(r.resource_id), name: typeof requested.name === "string" ? requested.name.slice(0, 200) : null } : null,
      status: outcome === "succeeded" ? "applied" : outcome === "failed" ? "failed" : "unknown",
      detail: changeDetail(requested),
      reason: r.reason ? String(r.reason).slice(0, 300) : null,
    };
  });
  const last = rows.length > limit ? rows[limit - 1] : null;
  return { restricted: false as const, retentionDays: days, filtering, entries, nextCursor: last ? `${new Date(String(last.at)).toISOString()}|${last.id}` : null };
}
