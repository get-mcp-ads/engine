import { z } from "zod";

export const ALERT_KINDS = ["metric", "naming", "destinations"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const NAMING_ALERT_SOURCES = [
  "meta_ads", "google_ads", "tiktok_ads",
  "pinterest_ads", "snapchat_ads", "linkedin_ads", "reddit_ads", "x_ads", "apple_ads", "amazon_ads", "bing_ads", "openai_ads",
] as const;
export const DESTINATION_ALERT_SOURCES = ["meta_ads", "google_ads", "tiktok_ads"] as const;
export const ALERT_CHANNELS = ["email", "slack", "teams"] as const;
export type AlertChannel = (typeof ALERT_CHANNELS)[number];
export const CHAT_CHANNELS = ["slack", "teams"] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];
export const AUDIT_LOOKBACK_DAYS = 7;
export const MAX_ALERT_FINDINGS = 1000;

export const ALERT_KIND_CADENCE: Record<AlertKind, string> = {
  metric: "hourly",
  naming: "daily or weekly (cadence)",
  destinations: "daily or weekly (cadence)",
};

export const alertRecipientsSchema = z
  .array(z.string().trim().toLowerCase().email())
  .max(10)
  .refine((list) => new Set(list).size === list.length, "List each recipient once.")
  .optional()
  .describe("Teammates who also get the alert email, at most 10: members of this workspace only (get_alert_options members). The creator always gets it.");

export const alertChannelsSchema = z
  .array(z.enum(ALERT_CHANNELS))
  .min(1)
  .max(3)
  .refine((list) => new Set(list).size === list.length, "List each channel once.")
  .optional()
  .describe("Also post to the workspace's slack or teams channel; email always goes.");

function accountIssue(source: string, account: string): string | null {
  if (source === "meta_ads") return /^(act_)?\d+$/.test(account) ? null : "Invalid account ID for this source.";
  if (account.startsWith("act_")) return "Meta account IDs cannot be used for this source.";
  return /^[\w.:-]{1,128}$/.test(account) ? null : "Invalid account ID for this source.";
}

export const namingAlertSchema = z
  .object({
    kind: z.literal("naming"),
    name: z.string().trim().min(1).max(120),
    source: z.enum(NAMING_ALERT_SOURCES),
    account_id: z.string().min(1).max(128),
    cadence: z.enum(["daily", "weekly"]).default("weekly"),
    levels: z.array(z.enum(["campaign", "adset", "ad"])).min(1).max(3).optional(),
    include_rewrite: z.boolean().default(false),
    recipients: alertRecipientsSchema,
    channels: alertChannelsSchema,
  })
  .strict()
  .superRefine((c, ctx) => {
    const issue = accountIssue(c.source, c.account_id);
    if (issue) ctx.addIssue({ code: "custom", message: issue });
    if (c.levels && new Set(c.levels).size !== c.levels.length) ctx.addIssue({ code: "custom", message: "List each level once." });
  });

export const destinationsAlertSchema = z
  .object({
    kind: z.literal("destinations"),
    name: z.string().trim().min(1).max(120),
    source: z.enum(DESTINATION_ALERT_SOURCES),
    account_id: z.string().min(1).max(128),
    cadence: z.enum(["daily", "weekly"]).default("weekly"),
    findings: z.array(z.enum(["broken", "utm", "no_destination"])).min(1).max(3).default(["broken", "utm"]),
    recipients: alertRecipientsSchema,
    channels: alertChannelsSchema,
  })
  .strict()
  .superRefine((c, ctx) => {
    const issue = accountIssue(c.source, c.account_id);
    if (issue) ctx.addIssue({ code: "custom", message: issue });
    if (new Set(c.findings).size !== c.findings.length) ctx.addIssue({ code: "custom", message: "List each finding once." });
  });

export type NamingAlertConfig = z.infer<typeof namingAlertSchema>;
export type DestinationsAlertConfig = z.infer<typeof destinationsAlertSchema>;
export type KindAlertConfig = NamingAlertConfig | DestinationsAlertConfig;

export type KindEntity = {
  key: string;
  id: string;
  name: string;
  state: "ok" | "breach" | "insufficient_data";
  value: number | null;
  reference: number | null;
  threshold: number | null;
  spend: number | null;
  reason?: string;
};

export type AuditFinding = {
  key: string;
  level: string;
  id: string;
  name: string;
  problem: string;
  verdict: string;
  campaign?: string | null;
  suggestion?: string | null;
  url?: string | null;
  link?: string | null;
  spend?: number | null;
};

export type KindAlertResult = {
  kind: Exclude<AlertKind, "metric">;
  state: "ok" | "breach" | "insufficient_data";
  value: number | null;
  reference: number | null;
  threshold: number | null;
  reason?: string;
  checked_at: string;
  findings?: AuditFinding[];
  counts?: Record<string, number>;
  checked?: number;
  period?: { since: string; until: string } | null;
  warnings?: string[];
  scope?: "findings";
  entity_count?: number;
  breach_count?: number;
  insufficient_count?: number;
  entities?: KindEntity[];
  open_entity_keys?: string[];
  new_entity_keys?: string[];
};

export function auditResult(
  config: NamingAlertConfig | DestinationsAlertConfig,
  input: { findings: AuditFinding[]; checked: number; period: { since: string; until: string } | null; warnings: string[]; checkedAt: string; counts?: Record<string, number> },
): KindAlertResult {
  const unique = [...new Map(input.findings.map((f) => [f.key, f])).values()];
  const kept = unique.slice(0, MAX_ALERT_FINDINGS);
  return {
    kind: config.kind, state: kept.length ? "breach" : "ok", value: unique.length, reference: null, threshold: null, checked_at: input.checkedAt,
    scope: "findings", findings: kept, ...(input.counts ? { counts: input.counts } : {}), checked: input.checked, period: input.period, warnings: input.warnings.slice(0, 10),
    entity_count: input.checked, breach_count: unique.length, insufficient_count: 0,
    entities: kept.map((f) => ({ key: f.key, id: f.id, name: f.name, state: "breach" as const, value: f.spend ?? null, reference: null, threshold: null, spend: f.spend ?? null })),
    ...(unique.length > kept.length ? { reason: `${unique.length} findings; the first ${MAX_ALERT_FINDINGS} are kept.` } : {}),
  };
}

export function keepOpenFindings(result: KindAlertResult, previous: { open_entity_keys?: unknown } | null | undefined): KindAlertResult {
  if (result.state !== "insufficient_data" || result.entities) return result;
  const keys = Array.isArray(previous?.open_entity_keys) ? (previous!.open_entity_keys as unknown[]).filter((k): k is string => typeof k === "string") : [];
  return {
    ...result,
    entities: keys.map((key) => ({ key, id: "", name: "", state: "insufficient_data" as const, value: null, reference: null, threshold: null, spend: null })),
    entity_count: keys.length, breach_count: 0, insufficient_count: keys.length,
  };
}

export const COHORT_KINDS: readonly AlertKind[] = ["naming", "destinations"];

const bareMeta = (id: string) => id.replace(/^act_/, "");
export function platformLink(source: string, accountId: string, level: string, id: string): string | null {
  if (source !== "meta_ads" || !/^\d+$/.test(id)) return null;
  const path = level === "campaign" ? "campaigns" : level === "adset" ? "adsets" : level === "ad" ? "ads" : null;
  if (!path) return null;
  const param = level === "campaign" ? "selected_campaign_ids" : level === "adset" ? "selected_adset_ids" : "selected_ad_ids";
  return `https://adsmanager.facebook.com/adsmanager/manage/${path}?act=${bareMeta(accountId)}&${param}=${id}`;
}
