import type { MemoryRule } from "@get-mcp-ads/db/client-memory";

export type RuleRow = { id: string; text: string; rule: MemoryRule };
export type RuleFinding = { id: string; text: string; why: string };
export type RuleVerdict = { blocked: RuleFinding[]; warnings: RuleFinding[] };

export type WriteFacts = {
  platform: string;
  tool: string;
  args: Record<string, unknown>;
  state: unknown;
  baseline?: unknown;
  currency?: string | null;
};

const ARG_ID_KEYS = ["campaignId", "campaign_id", "campaignGroupId", "adSetId", "adsetId", "adGroupId", "adgroupId", "ad_group_id", "adgroup_id", "adSquadId", "assetGroupId", "adId", "ad_id", "entityId", "budgetId", "budget_id", "smartPlusAdId", "line_item_id", "campaignHash"];
const ENTITY_ID_KEYS = ["id", "campaign_id", "campaignId", "adset_id", "adSetId", "adgroup_id", "adGroupId", "ad_group_id", "ad_id", "adId", "budget_id", "budgetId"];
const NAME_KEYS = ["name", "campaign_name", "campaignName", "adset_name", "adsetName", "adgroup_name", "adGroupName", "ad_group_name", "ad_name", "adName"];
const ARG_NAME_KEYS = ["name", "campaignName", "campaign_name", "adSetName", "adsetName", "adGroupName", "adgroup_name", "adName", "ad_name", "newName"];

function entityOf(state: unknown): Record<string, unknown> | null {
  const value = state as { availability?: string; entity?: unknown } | null;
  return value?.availability === "captured" && value.entity && typeof value.entity === "object" ? (value.entity as Record<string, unknown>) : null;
}

function availability(state: unknown): string {
  return String((state as { availability?: unknown } | null)?.availability ?? "unavailable");
}

function namesOf(entity: Record<string, unknown>, depth = 0): string[] {
  if (depth > 2) return [];
  const out: string[] = [];
  for (const [key, value] of Object.entries(entity)) {
    if (NAME_KEYS.includes(key) && typeof value === "string" && value.trim()) out.push(value);
    else if (["campaign", "adset", "adgroup", "adGroup", "ad_group"].includes(key) && value && typeof value === "object" && !Array.isArray(value))
      out.push(...namesOf(value as Record<string, unknown>, depth + 1));
  }
  return out;
}

function idsOf(args: Record<string, unknown>, entity: Record<string, unknown> | null): Set<string> {
  const ids = new Set<string>();
  for (const key of ARG_ID_KEYS) if (typeof args[key] === "string" || typeof args[key] === "number") ids.add(String(args[key]));
  if (entity) {
    for (const key of ENTITY_ID_KEYS) if (typeof entity[key] === "string" || typeof entity[key] === "number") ids.add(String(entity[key]));
    for (const parent of ["campaign", "adset", "adgroup", "adGroup"]) {
      const nested = entity[parent] as Record<string, unknown> | undefined;
      if (nested && typeof nested === "object" && (typeof nested.id === "string" || typeof nested.id === "number")) ids.add(String(nested.id));
    }
  }
  return ids;
}

export function nameMatches(pattern: string, name: string): boolean {
  const p = pattern.trim().toLowerCase();
  const n = name.trim().toLowerCase();
  if (!p) return false;
  if (!p.includes("*")) return n.includes(p);
  const body = p.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${body}$`).test(n);
}

type Budget = { kind: "daily" | "lifetime" | "any"; amount: number };

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

export function requestedBudget(args: Record<string, unknown>): Budget | null {
  const daily = num(args.dailyBudget) ?? num(args.dailyAmount);
  if (daily !== null) return { kind: "daily", amount: daily };
  const lifetime = num(args.lifetimeBudget);
  if (lifetime !== null) return { kind: "lifetime", amount: lifetime };
  const budget = num(args.budget);
  if (budget !== null) {
    const mode = String(args.budgetMode ?? args.budget_mode ?? "");
    return { kind: /TOTAL|LIFETIME/i.test(mode) ? "lifetime" : /DAY/i.test(mode) ? "daily" : "any", amount: budget };
  }
  return null;
}

const META_OFFSET_ONE = new Set(["CLP", "COP", "CRC", "HUF", "ISK", "IDR", "JPY", "KRW", "PYG", "TWD", "VND"]);

export function currentBudget(platform: string, entity: Record<string, unknown> | null, kind: Budget["kind"], currency?: string | null): number | null {
  if (!entity) return null;
  const pick = (daily: string[], lifetime: string[]) => {
    const keys = kind === "lifetime" ? lifetime : kind === "daily" ? daily : [...daily, ...lifetime];
    for (const key of keys) {
      const value = num(entity[key]);
      if (value !== null && value > 0) return value;
    }
    return null;
  };
  if (platform === "meta_ads") {
    const minor = pick(["daily_budget"], ["lifetime_budget"]);
    return minor === null ? null : META_OFFSET_ONE.has(String(currency ?? "").toUpperCase()) ? minor : minor / 100;
  }
  if (platform === "google_ads") {
    const micros = pick(["amountMicros", "amount_micros"], ["totalAmountMicros", "total_amount_micros"]);
    return micros === null ? null : micros / 1e6;
  }
  if (platform === "pinterest_ads") {
    const micros = pick(["daily_spend_cap", "budget_in_micro_currency"], ["lifetime_spend_cap", "budget_in_micro_currency"]);
    return micros === null ? null : micros / 1e6;
  }
  if (platform === "tiktok_ads") return pick(["budget"], ["budget"]);
  return null;
}

export function evaluateRules(rules: RuleRow[], facts: WriteFacts): RuleVerdict {
  const verdict: RuleVerdict = { blocked: [], warnings: [] };
  const entity = entityOf(facts.state);
  const status = availability(facts.state);
  for (const row of rules) {
    const rule = row.rule;
    if (rule.kind === "protect") {
      const ids = idsOf(facts.args, entity);
      const hit = rule.entity_ids?.find((id) => ids.has(id));
      if (hit) {
        verdict.blocked.push({ id: row.id, text: row.text, why: `object ${hit} is protected` });
        continue;
      }
      if (!rule.name_pattern) continue;
      if (entity) {
        const name = namesOf(entity).find((n) => nameMatches(rule.name_pattern!, n));
        if (name) verdict.blocked.push({ id: row.id, text: row.text, why: `"${name}" matches ${rule.name_pattern}` });
        continue;
      }
      if (status === "no_single_entity") {
        const name = ARG_NAME_KEYS.map((key) => facts.args[key]).find((v): v is string => typeof v === "string" && nameMatches(rule.name_pattern!, v));
        if (name) verdict.blocked.push({ id: row.id, text: row.text, why: `"${name}" matches ${rule.name_pattern}` });
        continue;
      }
      verdict.blocked.push({ id: row.id, text: row.text, why: `the target's name could not be read to check ${rule.name_pattern}` });
      continue;
    }
    const requested = requestedBudget(facts.args);
    if (!requested || status === "no_single_entity") continue;
    const base = currentBudget(facts.platform, entityOf(facts.baseline) ?? entity, requested.kind, facts.currency);
    if (base === null) {
      verdict.warnings.push({ id: row.id, text: row.text, why: "the current budget could not be read, so the cap was not verified" });
      continue;
    }
    const increase = ((requested.amount - base) / base) * 100;
    if (increase > rule.percent + 0.01)
      verdict.blocked.push({
        id: row.id,
        text: row.text,
        why: `${round(base)} to ${round(requested.amount)} is +${Math.round(increase)}% within ${rule.window_hours} h, above +${rule.percent}%`,
      });
  }
  return verdict;
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}

export function targetId(args: Record<string, unknown>): string | null {
  for (const key of ARG_ID_KEYS) if (typeof args[key] === "string" || typeof args[key] === "number") return String(args[key]);
  return null;
}

export function windowHours(rules: RuleRow[]): number | null {
  const caps = rules.flatMap((row) => (row.rule.kind === "max_budget_increase" ? [row.rule.window_hours] : []));
  return caps.length ? Math.max(...caps) : null;
}

export function entityName(state: unknown): string | null {
  const entity = entityOf(state);
  return entity ? namesOf(entity)[0] ?? null : null;
}

const STATUS_KEYS = ["status", "effective_status", "operation_status", "primary_status", "configured_status"];
const CHANGE_FIELDS: [string, string][] = [
  ["status", "status"], ["dailyBudget", "daily budget"], ["dailyAmount", "daily budget"], ["lifetimeBudget", "lifetime budget"], ["budget", "budget"],
  ["newName", "name"], ["name", "name"], ["bidAmount", "bid"], ["bid", "bid"], ["startTime", "start"], ["endTime", "end"], ["startDate", "start"], ["endDate", "end"],
];

export function describeChange(tool: string, args: Record<string, unknown>, state: unknown, platform = "", currency?: string | null): string {
  const entity = entityOf(state);
  const verb = tool.replace(/^(meta|google_ads|openai_ads|tiktok|pinterest|snapchat|reddit|bing|linkedin|amazon_ads|apple_ads|x_ads|rtb_house)_/, "").replace(/_/g, " ");
  const name = entityName(state);
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const [key, label] of CHANGE_FIELDS) {
    const value = args[key];
    if (value === undefined || value === null || typeof value === "object" || seen.has(label)) continue;
    seen.add(label);
    let before: string | null = null;
    if (label === "status" && entity) {
      const found = STATUS_KEYS.map((k) => entity[k]).find((v) => typeof v === "string");
      before = typeof found === "string" ? found : null;
    } else if (label.includes("budget") && entity) {
      const kind = label.startsWith("lifetime") ? "lifetime" : label.startsWith("daily") ? "daily" : "any";
      const current = currentBudget(platform, entity, kind, currency);
      before = current === null ? null : String(Math.round(current * 100) / 100);
    }
    parts.push(before && before !== String(value) ? `${label} ${before} → ${value}` : `${label} → ${value}`);
  }
  return `${verb}${name ? ` "${name}"` : ""}${parts.length ? `: ${parts.join(", ")}` : ""}`.slice(0, 300);
}
