import { z } from "zod";
import { openaiAdsAttributionSchema, type OpenAIAdsAttribution, type OpenAIAdsBreakdown } from "@get-mcp-ads/db/openai-ads";
import { adjustOptionsSchema, adjustMetric } from "./adjust";
import { appsFlyerOptionsSchema } from "./appsflyer";

export type Sql = <T = Record<string, unknown>>(
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<T[]>;
export const SOURCES = [
  "openai_ads",
  "google_ads",
  "meta_ads",
  "tiktok_ads",
  "ga4",
  "search_console",
  "pinterest_ads",
  "snapchat_ads",
  "bing_ads",
  "reddit_ads",
  "linkedin_ads",
  "x_ads",
  "rtb_house",
  "apple_ads",
  "amazon_ads",
  "adjust",
  "appsflyer",
] as const;
export const sourceSchema = z.enum(SOURCES);
export type Source = z.infer<typeof sourceSchema>;
export const SCOPES = [
  "accounts:read",
  "catalog:read",
  "reports:read",
  "exports:create",
  "exports:read",
  "syncs:read",
  "syncs:write",
  "destinations:read",
  "usage:read",
] as const;
export type Scope = (typeof SCOPES)[number];
export const accountGrantSchema = z
  .object({ source: sourceSchema, account_id: z.string().min(1).max(512) })
  .strict();
export type AccountGrant = z.infer<typeof accountGrantSchema>;
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "Use a real calendar date in YYYY-MM-DD format.");
export const QUERY_LIMITS = {
  dimensions: 12,
  metrics: 30,
  account_ids: 100,
  filters: 20,
  filter_groups: 10,
  filters_per_group: 20,
  entity_ids: 100,
} as const;
const field = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_.]*$/)
  .max(100);
export const filterSchema = z
  .object({
    field: z.union([field, adjustMetric]),
    operator: z.enum([
      "eq",
      "ne",
      "in",
      "not_in",
      "contains",
      "not_contains",
      "gt",
      "gte",
      "lt",
      "lte",
    ]),
    value: z.union([
      z.string().max(500),
      z.number().finite(),
      z.array(z.string().max(500)).min(1).max(100),
    ]),
  })
  .strict();
export const reportObjectSchema = z
  .object({
    source: sourceSchema,
    account_ids: z
      .array(z.string().min(1).max(512))
      .min(1)
      .max(QUERY_LIMITS.account_ids)
      .refine(
        (a) => new Set(a).size === a.length,
        "Duplicate accounts are not allowed.",
      ),
    date_range: z.object({ start: isoDate, end: isoDate }).strict(),
    level: z
      .enum(["account", "campaign", "ad_group", "ad"])
      .default("campaign"),
    dimensions: z
      .array(field)
      .min(1)
      .max(QUERY_LIMITS.dimensions)
      .default(["date", "campaign_id", "campaign_name"]),
    metrics: z
      .array(z.union([field, adjustMetric]))
      .min(1)
      .max(QUERY_LIMITS.metrics)
      .default(["spend", "impressions", "clicks"]),
    resource: z
      .string()
      .regex(/^[a-z_]+$/)
      .max(100)
      .optional(),
    report_type: z
      .string()
      .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
      .max(100)
      .optional()
      .describe(
        "Native report type from get_sheet_export_options catalog.query_options.",
      ),
    attribution_days: z
      .enum(["1", "7", "14", "30"])
      .optional()
      .describe("Amazon attribution window; SB and SD require 14."),
    placement: z.enum(["ALL_ON_TWITTER", "PUBLISHER_NETWORK"]).optional(),
    entity_ids: z
      .array(
        z
          .string()
          .regex(/^[a-zA-Z0-9_-]+$/)
          .max(100),
      )
      .min(1)
      .max(QUERY_LIMITS.entity_ids)
      .optional(),
    count_convention: z
      .enum(["ATTRIBUTED", "POST_VIEW", "ALL_POST_CLICK", "ALL_CONVERSIONS"])
      .optional(),
    purchase_event: z
      .enum(["omni_purchase", "offsite_conversion.fb_pixel_purchase"])
      .optional(),
    adjust_options: adjustOptionsSchema.optional().describe("Adjust measurement settings, retained on saved reports and every refresh. Currency defaults to the application's native currency."),
    appsflyer_options: appsFlyerOptionsSchema.optional().describe("AppsFlyer Master currency, timezone and native filters, retained for every refresh. USD and UTC by default."),
    openai_ads_options: openaiAdsAttributionSchema.optional().describe("ChatGPT Ads reporting attribution, retained on every export and refresh. Click: 7/14/30 days; view: 0/1 day; dates: ad_event_time/conversion_time. Defaults: 30/1/ad_event_time. Does not modify campaign goals."),
    filters: z.array(filterSchema).max(QUERY_LIMITS.filters).default([]),
    filter_groups: z
      .array(z.array(filterSchema).min(1).max(QUERY_LIMITS.filters_per_group))
      .max(QUERY_LIMITS.filter_groups)
      .optional(),
  })
  .strict();
export const reportSchema = reportObjectSchema
  .superRefine((v, ctx) => {
    if (v.date_range.start > v.date_range.end)
      ctx.addIssue({
        code: "custom",
        message: "The start date must not follow the end date.",
        path: ["date_range"],
      });
    const fields = [...v.dimensions, ...v.metrics];
    if (new Set(fields).size !== fields.length)
      ctx.addIssue({ code: "custom", message: "Fields must be unique." });
    for (const f of [...v.filters, ...(v.filter_groups || []).flat()]) {
      if (!fields.includes(f.field))
        ctx.addIssue({
          code: "custom",
          message: "Filter fields must be selected in the report.",
        });
      if (["in", "not_in"].includes(f.operator) && !Array.isArray(f.value))
        ctx.addIssue({
          code: "custom",
          message: "The in operator requires an array.",
        });
      if (!["in", "not_in"].includes(f.operator) && Array.isArray(f.value))
        ctx.addIssue({
          code: "custom",
          message: "Only the in operator accepts an array.",
        });
    }
  });
export type ReportQuery = z.infer<typeof reportSchema>;
export type DataRow = Record<string, string | number | boolean | null>;
export type Column = {
  name: string;
  type: "string" | "number" | "date" | "boolean";
  description?: string;
};
export type ReportResult = {
  schema_version: "1";
  columns: Column[];
  rows: DataRow[];
  metadata: {
    source: Source;
    account_ids: string[];
    extracted_at: string;
    complete: boolean;
    warnings: string[];
    date_range: { start: string; end: string };
    row_count: number;
    measurement?: {
      environment: "sandbox" | "production"; currency: string | null; utc_offset: string;
      attribution: import("@get-mcp-ads/db/adjust").AdjustReport["attribution"]; os_names: string[];
    } | { api: "master"; currencyMode: "USD" | "preferred"; timezoneMode: "UTC" | "preferred"; dateBasis: string; freshness: string; nativeColumns?: Record<string, string>; currency: string | null; timezone: string | null };
    native_totals?: Record<string, number | null>;
    openai_ads?: { attribution: OpenAIAdsAttribution; breakdown: OpenAIAdsBreakdown | null };
  };
};
export type DataErrorDetails = {
  provider_message?: string;
  fields?: string[];
  invalid_fields?: { field: string; reason: string }[];
};
export class DataError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public retryAfter?: number,
    public details?: DataErrorDetails,
  ) {
    super(message);
    this.name = "DataError";
  }
}
export const keyAccountScopeSchema = z.enum(["listed", "workspace"]);
export type KeyAccountScope = z.infer<typeof keyAccountScopeSchema>;
const keyAccountsRule = (
  v: { account_scope?: KeyAccountScope; accounts?: AccountGrant[] },
  ctx: z.RefinementCtx,
) => {
  if (v.account_scope === "workspace" && v.accounts?.length)
    ctx.addIssue({
      code: "custom",
      path: ["accounts"],
      message:
        'Leave accounts empty with account_scope "workspace": the key follows the workspace selection.',
    });
  if (v.account_scope !== "workspace" && v.accounts && !v.accounts.length)
    ctx.addIssue({
      code: "custom",
      path: ["accounts"],
      message: 'Choose at least one account, or use account_scope "workspace".',
    });
};
export const keyInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    account_scope: keyAccountScopeSchema.default("listed"),
    accounts: z.array(accountGrantSchema).max(100).default([]),
    scopes: z.array(z.enum(SCOPES)).min(1).max(SCOPES.length),
    expires_at: z
      .string()
      .datetime()
      .refine((v) => Date.parse(v) > Date.now(), "Choose a future expiry.")
      .nullable()
      .default(null),
    requests_per_minute: z.number().int().min(1).max(120).default(30),
    rows_per_month: z.number().int().min(1).max(10000000).default(100000),
    max_concurrent: z.number().int().min(1).max(10).default(2),
    allowed_ips: z.array(z.union([z.ipv4(), z.ipv6()])).max(20).default([]),
    destination_ids: z.array(z.string().guid()).max(50).default([]),
    environment: z.enum(["live", "test"]).default("live"),
  })
  .strict()
  .superRefine(keyAccountsRule);
export type KeyInput = z.infer<typeof keyInputSchema>;
export const keyAccessSchema = z
  .object({
    account_scope: keyAccountScopeSchema.optional(),
    accounts: z.array(accountGrantSchema).max(100).optional(),
  })
  .strict()
  .refine(
    (v) => v.account_scope !== undefined || v.accounts !== undefined,
    "Provide account_scope, accounts or both.",
  )
  .superRefine(keyAccountsRule);
export type KeyAccessInput = z.infer<typeof keyAccessSchema>;
export type Principal = {
  workspaceId?: string;
  permission?: "read" | "write";
  orgId: string;
  userId?: string;
  keyId?: string;
  identityId?: string;
  plan: string;
  orgCreatedAt: string;
  extraAccounts: number;
  scopes: Scope[];
  accounts: AccountGrant[];
  destinationIds: string[];
  environment: "live" | "test";
  admin: boolean;
  requestsPerMinute: number;
  rowsPerMonth: number;
  maxConcurrent: number;
};
export const destinationSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("google_sheets"),
      spreadsheet_id: z.string().regex(/^[\w-]{15,200}$/),
      sheet_name: z.string().min(1).max(80),
      sheet_id: z.number().int().min(0).max(2147483647).optional(),
      mode: z.literal("replace").default("replace"),
    })
    .strict(),
  z
    .object({
      type: z.literal("bigquery"),
      project_id: z.string().regex(/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/),
      dataset: z.string().regex(/^[A-Za-z_][\w]{0,1023}$/),
      table: z.string().regex(/^[A-Za-z_][\w]{0,1023}$/),
      location: z.string().regex(/^[A-Za-z0-9-]{2,40}$/),
      mode: z.enum(["replace", "merge"]).default("merge"),
    })
    .strict(),
  z
    .object({
      type: z.literal("gcs"),
      bucket: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/),
      prefix: z
        .string()
        .regex(/^[A-Za-z0-9_/-]*$/)
        .max(200)
        .default("getmcpads"),
      format: z.enum(["csv", "jsonl"]).default("jsonl"),
    })
    .strict(),
]);
export type DestinationConfig = z.infer<typeof destinationSchema>;
export function grantsFor(
  q: Pick<ReportQuery, "source" | "account_ids">,
): AccountGrant[] {
  return q.account_ids.map((account_id) => ({ source: q.source, account_id }));
}
export function accountKey(a: AccountGrant): string {
  return `${a.source}:${a.account_id}`;
}
export function requireScope(p: Principal, scope: Scope): void {
  if (!p.scopes.includes(scope))
    throw new DataError("FORBIDDEN", `This credential requires ${scope}.`, 403);
}
export function requireAccounts(p: Principal, accounts: AccountGrant[]): void {
  const granted = new Set(p.accounts.map(accountKey));
  if (accounts.some((a) => !granted.has(accountKey(a))))
    throw new DataError(
      "ACCOUNT_NOT_ALLOWED",
      "One or more accounts are outside this credential's current access.",
      403,
    );
}
