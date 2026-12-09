import {
  RTB_ALERT_ALIASES,
  RTB_ALERT_BREAKDOWNS,
  SNAP_ALERT_BREAKDOWNS,
  REDDIT_ALERT_BREAKDOWNS,
  validateRrsAlert,
} from "./alert-rrs";
export * from "./alert-rrs";
import {
  PINTEREST_ALERT_TARGETS,
  BING_PRODUCT_BREAKDOWNS,
  BING_ALERT_BREAKDOWNS,
  BING_ALERT_ALIASES,
  bingAlertResource,
  validateExtendedAlert,
} from "./alert-platforms";
export * from "./alert-platforms";
import { z } from "zod";
import { DataError, type Sql } from "./contracts";
export { workspaceRecipients } from "@get-mcp-ads/db/workspaces";
import {
  alertChannelsSchema,
  alertRecipientsSchema,
  namingAlertSchema,
  destinationsAlertSchema,
  CHAT_CHANNELS,
  type KindAlertConfig,
  type KindAlertResult,
} from "./alert-kinds";
export * from "./alert-kinds";
export * from "./alert-output";
import { validateReportFields } from "./catalog";
import { NATIVE_ALERT_FIELDS } from "./report-fields.generated";
export const ALERT_METRICS = [
  ...new Set([
    "spend",
    "purchases",
    "purchase_value",
    "cpa",
    "roas",
    ...Object.keys(NATIVE_ALERT_FIELDS.meta_ads.metrics).filter(
      (key) =>
        ![
          "actions",
          "action_values",
          "unique_actions",
          "cost_per_action_type",
          "cost_per_unique_action_type",
          "quality_ranking",
          "engagement_rate_ranking",
          "conversion_rate_ranking",
          "results",
          "result_rate",
          "cost_per_result",
          "conversions",
          "conversion_values",
        ].includes(key),
    ),
  ]),
];
export const ALERT_BREAKDOWNS = Object.entries(
  NATIVE_ALERT_FIELDS.meta_ads.breakdowns ?? {},
)
  .filter(
    ([key, field]) => field.category !== "action" && !key.startsWith("hourly_"),
  )
  .map(([key]) => key);
export const ALERT_SOURCES = [
  "meta_ads",
  "google_ads",
  "tiktok_ads",
  "pinterest_ads",
  "bing_ads",
  "x_ads",
  "apple_ads",
  "rtb_house",
  "reddit_ads",
  "snapchat_ads",
] as const;
export type AlertSource = (typeof ALERT_SOURCES)[number];
export const alertSourceName = (source: string = "meta_ads") =>
  ({
    meta_ads: "Meta Ads",
    google_ads: "Google Ads",
    tiktok_ads: "TikTok Ads",
    pinterest_ads: "Pinterest Ads",
    bing_ads: "Microsoft Advertising",
    x_ads: "X Ads",
    apple_ads: "Apple Search Ads",
    rtb_house: "RTB House",
    reddit_ads: "Reddit Ads",
    snapchat_ads: "Snapchat Ads",
    linkedin_ads: "LinkedIn Ads",
    amazon_ads: "Amazon Ads",
    openai_ads: "ChatGPT Ads",
  })[source] ?? source;
export function alertMetrics(source: AlertSource = "meta_ads"): string[] {
  if (source === "meta_ads") return ALERT_METRICS;
  if (source === "rtb_house")
    return [
      ...new Set([
        ...Object.keys(RTB_ALERT_ALIASES),
        ...Object.keys(NATIVE_ALERT_FIELDS.rtb_house.metrics),
      ]),
    ];
  return [
    ...new Set([
      "spend",
      ...(source === "google_ads"
        ? ["cpc", "cpm", "cpa"]
        : source === "bing_ads"
          ? Object.keys(BING_ALERT_ALIASES)
          : []),
      ...Object.entries(NATIVE_ALERT_FIELDS[source].metrics)
        .filter(
          ([key, f]) =>
            !["string", "enum", "array", "object"].includes(f.format ?? "") &&
            key !== "interactionEventTypes" &&
            (source !== "bing_ads" ||
              f.compatibleResources?.some(
                (r) => r !== "KeywordPerformanceReportRequest",
              )),
        )
        .map(([key]) => key),
    ]),
  ];
}
export function alertBreakdowns(source: AlertSource = "meta_ads"): string[] {
  if (source === "meta_ads") return ALERT_BREAKDOWNS;
  if (source === "rtb_house") return RTB_ALERT_BREAKDOWNS;
  if (source === "reddit_ads") return REDDIT_ALERT_BREAKDOWNS;
  if (source === "snapchat_ads") return Object.keys(SNAP_ALERT_BREAKDOWNS);
  if (source === "pinterest_ads") return Object.keys(PINTEREST_ALERT_TARGETS);
  if (source === "bing_ads") return BING_ALERT_BREAKDOWNS;
  return Object.entries(NATIVE_ALERT_FIELDS[source].dimensions)
    .filter(([, f]) =>
      source === "google_ads"
        ? f.apiField.startsWith("segments.") && f.category !== "time"
        : !["id", "time"].includes(f.category ?? ""),
    )
    .map(([key]) => key);
}
export const GOOGLE_CATALOG_BREAKDOWNS = Object.entries(
  NATIVE_ALERT_FIELDS.google_ads.dimensions,
)
  .filter(
    ([, field]) =>
      field.category === "shopping" &&
      field.compatibleResources?.includes("shopping_performance_view"),
  )
  .map(([key]) => key);
export function googleAlertResource(c: {
  source?: string;
  level?: string;
  resource?: string;
  breakdowns?: string[];
  catalog_filters?: unknown[];
}) {
  if (c.source !== "google_ads") return undefined;
  return (
    c.resource ??
    ((c.breakdowns ?? []).some((key) =>
      GOOGLE_CATALOG_BREAKDOWNS.includes(key),
    ) || c.catalog_filters?.length
      ? "shopping_performance_view"
      : (
          {
            account: "customer",
            campaign: "campaign",
            ad_group: "ad_group",
            ad: "ad_group_ad",
          } as Record<string, string>
        )[c.level ?? "campaign"])
  );
}
export function alertCatalogContext(c: {
  source?: string;
  level?: string;
  resource?: string;
  breakdowns?: string[];
  catalog_filters?: { field: string; values: string[] }[];
}) {
  if (bingAlertResource(c) === "ProductDimensionPerformanceReportRequest")
    return `Microsoft product catalogue · grouped by ${(c.breakdowns ?? []).join(", ")}${c.catalog_filters?.length ? ` · filters: ${c.catalog_filters.map((f) => `${f.field} in ${JSON.stringify(f.values)}`).join("; ")}` : ""}`;
  if (googleAlertResource(c) !== "shopping_performance_view") return undefined;
  return `Google product catalogue · grouped by ${(c.breakdowns ?? []).join(", ")}${c.catalog_filters?.length ? ` · filters: ${c.catalog_filters.map((f) => `${f.field} in ${JSON.stringify(f.values)}`).join("; ")}` : ""}`;
}
export const alertAttribution = (source: string = "meta_ads") =>
  source === "rtb_house"
    ? "RTB House native metrics in account currency, UTC reporting. Conversion attribution uses the saved count_convention; native rates retain fractions."
    : source === "reddit_ads"
      ? "Reddit account attribution settings, complete UTC periods; app/web fields remain distinct. Native SPEND is micros; spend/cpc/cpm aliases use account currency. Other native fields retain provider units."
      : source === "snapchat_ads"
        ? "Snapchat reporting in the account timezone. Native defaults: 28-day swipe, 2-day engaged view and 1-day view attribution, impression report time. Monetary values are converted from micros; calculated rates use percentage points."
        : source === "x_ads"
          ? "X native attribution; complete UTC days. Default placement ALL_ON_TWITTER; x_placement selects PUBLISHER_NETWORK, or placement breakdown monitors both separately. cpa means cost per website purchase. Missing metrics are unavailable, not zero."
          : source === "apple_ads"
            ? "Apple App Store native attribution in the account timezone (ORTZ). Tap-through, view-through and total installs remain distinct. cpa means spend/total installs, not purchases. Rates named ttr/tapInstallRate/totalInstallRate are fractions."
            : source === "meta_ads"
              ? "Meta account attribution settings; action report time: impression."
              : source === "google_ads"
                ? "Google Ads native conversion actions and attribution. Conversions are not necessarily purchases."
                : source === "pinterest_ads"
                  ? "Pinterest reporting in UTC; 30-day click, 30-day engagement, 1-day view; TIME_OF_AD_ACTION. Checkout is distinct from all conversions."
                  : source === "bing_ads"
                    ? "Microsoft native conversion goals. Reporting uses the mapped account timezone; unsupported or absent zones use the explicitly displayed America/Los_Angeles provider default. Conversions are not necessarily purchases."
                    : "TikTok native attribution. App, website and Shop conversion metrics retain their separate definitions.";
export const ALERT_PERIODS = [
  "today",
  "last_3_complete_days",
  "last_7_complete_days",
  "last_14_complete_days",
  "last_30_complete_days",
] as const;
export function validAlertEntityId(
  source: string,
  level: string,
  value: unknown,
): boolean {
  const id = String(value ?? "");
  if (source === "snapchat_ads")
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      id,
    );
  if (source === "rtb_house") return /^[a-zA-Z0-9_]{1,128}$/.test(id);
  if (source === "reddit_ads")
    return /^[\w.-]{1,128}$/.test(id) && !id.includes("..");
  return (
    source === "x_ads"
      ? /^[a-zA-Z0-9]{1,64}$/
      : source === "apple_ads" && level === "ad"
        ? /^(?:\d+|default_ad_\d+_\d+)$/
        : /^\d+$/
  ).test(id);
}
export const alertLevel = (c: { level?: string }) => c.level ?? "campaign";
export const alertDays = (c: { period: string }) =>
  c.period === "today" ? 1 : Number(c.period.split("_")[1]);
export const alertEntityId = (c: {
  level?: string;
  campaign_id?: string;
  adset_id?: string;
  ad_group_id?: string;
  ad_id?: string;
  account_id: string;
}) =>
  ({
    account: c.account_id,
    campaign: c.campaign_id,
    adset: c.adset_id,
    ad_group: c.ad_group_id,
    ad: c.ad_id,
  })[alertLevel(c)];
export function alertMetricLabel(
  key: string,
  source: AlertSource = "meta_ads",
) {
  if (source === "apple_ads" && key === "cpa") return "Cost per total install";
  if (source === "x_ads" && key === "cpa") return "Cost per website purchase";
  if (source === "x_ads" && key === "billed_charge_local_micro")
    return "Billed spend [micros]";
  if (source !== "meta_ads") {
    const field = NATIVE_ALERT_FIELDS[source].metrics[key];
    const label =
      (
        {
          spend: "Spend",
          cpa: "Cost per conversion",
          cpc: "Cost per click",
          cpm: "Cost per 1,000 impressions",
        } as Record<string, string>
      )[key] ??
      field?.name?.replace("($)", "(account currency)") ??
      key;
    return source === "google_ads" && field?.type !== "calculated"
      ? `${label}${googleNativeUnit(field) === "micros" ? " [micros]" : googleNativeUnit(field) === "fraction" ? " [fraction]" : ""}`
      : label;
  }
  return (
    (
      {
        spend: "Spend",
        purchases: "Purchases",
        purchase_value: "Purchase value",
        cpa: "Cost per purchase",
        roas: "Purchase ROAS",
      } as Record<string, string>
    )[key] ??
    NATIVE_ALERT_FIELDS.meta_ads.metrics[key]?.name ??
    key
  );
}
function googleNativeUnit(
  field: { apiField: string; format?: string } | undefined,
) {
  if (field?.format === "percentage") return "fraction";
  if (
    field?.format === "currency" &&
    /micros$|^metrics\.(average_|cost_per_|active_view_cpm|hotel_average_lead_value|trueview_average_cpv)/.test(
      field.apiField,
    )
  )
    return "micros";
  return field?.format ?? "number";
}
export function alertMetricFormat(
  key: string,
  source: AlertSource = "meta_ads",
) {
  if (
    source === "rtb_house" &&
    [
      "campaignCost",
      "conversionsValue",
      "ecpc",
      "ecpm",
      "ecpa",
      "ecps",
      "ecpv",
      "ecpl",
      "evcpm",
      "evccpm",
      "cpvisit",
    ].includes(key)
  )
    return "currency";
  if (["spend", "cpc", "cpm", "cpa", "purchase_value"].includes(key))
    return "currency";
  if (key === "roas") return "ratio";
  const field = NATIVE_ALERT_FIELDS[source].metrics[key];
  if (
    source === "google_ads" &&
    field?.type !== "calculated" &&
    ["micros", "fraction"].includes(googleNativeUnit(field))
  )
    return "number";
  if (
    source === "pinterest_ads" &&
    field?.type !== "calculated" &&
    field?.format === "percentage"
  )
    return "number";
  return field?.format ?? "number";
}

export const metricAlertSchema = z
  .object({
    kind: z.literal("metric").optional(),
    name: z.string().trim().min(1).max(120),
    source: z.enum(ALERT_SOURCES).default("meta_ads"),
    account_id: z.string().min(1).max(128),
    count_convention: z
      .enum(["ATTRIBUTED", "POST_VIEW", "ALL_POST_CLICK", "ALL_CONVERSIONS"])
      .optional(),
    x_placement: z.enum(["ALL_ON_TWITTER", "PUBLISHER_NETWORK"]).optional(),
    level: z
      .enum(["account", "campaign", "adset", "ad_group", "ad"])
      .optional(),
    scope: z.enum(["entity", "all_active"]).optional(),
    resource: z
      .enum([
        "shopping_performance_view",
        "ProductDimensionPerformanceReportRequest",
      ])
      .optional(),
    catalog_filters: z
      .array(
        z
          .object({
            field: z.string(),
            values: z
              .array(
                z
                  .string()
                  .max(300)
                  .refine(
                    (v) => !/[\x00-\x1f\x7f]/.test(v),
                    "Filter values cannot contain control characters.",
                  ),
              )
              .min(1)
              .max(100),
          })
          .strict(),
      )
      .max(3)
      .optional(),
    campaign_id: z.string().min(1).max(128).optional(),
    adset_id: z.string().min(1).max(128).optional(),
    ad_group_id: z.string().min(1).max(128).optional(),
    ad_id: z.string().min(1).max(128).optional(),
    breakdowns: z
      .array(z.string())
      .max(3)
      .refine(
        (keys) => new Set(keys).size === keys.length,
        "Breakdowns must be unique.",
      )
      .optional(),
    metric: z.string(),
    period: z.enum(ALERT_PERIODS),
    comparison: z.enum([
      "above",
      "below",
      "decrease_percent",
      "increase_percent",
    ]),
    threshold: z.number().finite().nonnegative().max(1e12),
    min_spend: z.number().finite().nonnegative().max(1e12).default(0),
    purchase_event: z
      .enum(["omni_purchase", "offsite_conversion.fb_pixel_purchase"])
      .optional(),
    recipients: alertRecipientsSchema,
    channels: alertChannelsSchema,
  })
  .strict()
  .superRefine((c, ctx) => {
    const level = alertLevel(c);
    if (c.x_placement && c.source !== "x_ads")
      ctx.addIssue({
        code: "custom",
        message: "x_placement is for X Ads only.",
      });
    if (c.x_placement && c.breakdowns?.includes("placement"))
      ctx.addIssue({
        code: "custom",
        message:
          "Choose a single x_placement or the placement breakdown, not both.",
      });
    const group = c.ad_group_id ?? c.adset_id;
    const issue = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if (
      !(c.source === "meta_ads"
        ? /^(act_)?\d+$/.test(c.account_id)
        : validAlertEntityId(c.source, "account", c.account_id))
    )
      issue("Invalid account ID for this source.");
    for (const key of [
      "campaign_id",
      "adset_id",
      "ad_group_id",
      "ad_id",
    ] as const) {
      if (
        c[key] &&
        !validAlertEntityId(c.source, key === "ad_id" ? "ad" : "entity", c[key])
      )
        issue(`Invalid ${key} for this source.`);
    }
    if (
      c.source === "apple_ads" &&
      c.ad_id?.startsWith("default_ad_") &&
      c.ad_id !== `default_ad_${c.campaign_id}_${c.ad_group_id}`
    )
      issue(
        "Apple default ads require their matching campaign_id and ad_group_id.",
      );
    if (!alertMetrics(c.source).includes(c.metric))
      issue("Choose a numeric metric for this source from get_alert_options.");
    if (
      (c.breakdowns ?? []).some(
        (key) => !alertBreakdowns(c.source).includes(key),
      )
    )
      issue("Choose a breakdown for this source from get_alert_options.");
    if (
      c.source === "meta_ads"
        ? level === "ad_group" || Boolean(c.ad_group_id)
        : level === "adset" || Boolean(c.adset_id)
    )
      issue(
        "Use adset/adset_id for Meta; ad_group/ad_group_id for non-Meta sources.",
      );
    if (
      c.source !== "meta_ads" &&
      (c.purchase_event || c.account_id.startsWith("act_"))
    )
      issue(
        "Meta account IDs and purchase_event cannot be used for this source.",
      );
    const catalogue = googleAlertResource(c) === "shopping_performance_view";
    const bingCatalogue =
      bingAlertResource(c) === "ProductDimensionPerformanceReportRequest";
    if (
      (c.resource === "shopping_performance_view" &&
        c.source !== "google_ads") ||
      (c.resource === "ProductDimensionPerformanceReportRequest" &&
        c.source !== "bing_ads") ||
      (c.catalog_filters && !["google_ads", "bing_ads"].includes(c.source))
    )
      issue(
        "Choose the matching Google or Microsoft product catalogue resource.",
      );
    if (c.source === "bing_ads" && c.catalog_filters?.length && !bingCatalogue)
      issue(
        "Microsoft catalogue filters require a product catalogue breakdown.",
      );
    if (bingCatalogue) {
      if (
        !(c.breakdowns ?? []).some((key) =>
          BING_PRODUCT_BREAKDOWNS.includes(key),
        )
      )
        issue("Choose a Microsoft product catalogue breakdown.");
      for (const f of c.catalog_filters ?? []) {
        if (
          !BING_PRODUCT_BREAKDOWNS.includes(f.field) ||
          !c.breakdowns?.includes(f.field)
        )
          issue(
            "Each Microsoft catalogue filter must be a selected product breakdown.",
          );
        if (new Set(f.values).size !== f.values.length)
          issue("Catalogue filter values must be unique.");
      }
      if (
        new Set(c.catalog_filters?.map((f) => f.field)).size !==
        (c.catalog_filters?.length ?? 0)
      )
        issue("Catalogue filter fields must be unique.");
    }
    for (const message of [...validateExtendedAlert(c), ...validateRrsAlert(c)])
      issue(message);
    if (catalogue) {
      if (!["account", "campaign", "ad_group"].includes(level))
        issue(
          "Google catalogue alerts support account, campaign and Shopping ad_group levels. PMAX has no standard ad groups.",
        );
      if (
        !(c.breakdowns ?? []).some((key) =>
          GOOGLE_CATALOG_BREAKDOWNS.includes(key),
        )
      )
        issue(
          "Choose at least one product catalogue breakdown (SKU, brand, category, type or label).",
        );
      if (c.metric === "spendShare")
        issue(
          "Product catalogue spendShare is undefined; choose spend or another compatible metric.",
        );
      for (const f of c.catalog_filters ?? []) {
        if (!GOOGLE_CATALOG_BREAKDOWNS.includes(f.field))
          issue("Choose a product catalogue field for each filter.");
        if (!c.breakdowns?.includes(f.field))
          issue(
            "Each catalogue filter field must also be in breakdowns, so the grouping remains explicit.",
          );
        if (new Set(f.values).size !== f.values.length)
          issue("Catalogue filter values must be unique.");
      }
      if (
        new Set(c.catalog_filters?.map((f) => f.field)).size !==
        (c.catalog_filters?.length ?? 0)
      )
        issue("Catalogue filter fields must be unique.");
    }
    if (c.source === "google_ads" || c.source === "tiktok_ads") {
      try {
        validateReportFields({
          source: c.source,
          account_ids: [c.account_id],
          level: level as "account" | "campaign" | "ad_group" | "ad",
          ...(c.source === "google_ads"
            ? { resource: googleAlertResource(c) }
            : {}),
          dimensions: c.breakdowns ?? [],
          metrics: [
            "spend",
            ...(["cpc", "cpm", "cpa"].includes(c.metric)
              ? [
                  c.metric === "cpa"
                    ? "conversions"
                    : c.metric === "cpc"
                      ? "clicks"
                      : "impressions",
                ]
              : [c.metric]),
          ],
          filters: [],
        });
      } catch (error) {
        issue(
          error instanceof Error ? error.message : "Invalid source fields.",
        );
      }
      if (c.metric === "spendShare" && c.breakdowns?.length)
        issue("Share metrics require an unsegmented report.");
    }
    if (c.scope !== "all_active" && !alertEntityId(c))
      issue("Select an entity ID at the requested level, or scope all_active.");
    if (
      c.scope === "all_active" &&
      (level === "account" ||
        (level === "campaign" && c.campaign_id) ||
        (["adset", "ad_group"].includes(level) && group) ||
        c.ad_id)
    )
      issue(
        "all_active monitors all eligible entities at the selected level; only parent IDs may narrow its scope.",
      );
    if (
      (level === "account" && (c.campaign_id || group || c.ad_id)) ||
      (level === "campaign" && (group || c.ad_id)) ||
      (["adset", "ad_group"].includes(level) && c.ad_id)
    )
      issue("Entity filters cannot be more detailed than the alert level.");
    const levels =
      c.source === "meta_ads"
        ? NATIVE_ALERT_FIELDS.meta_ads.metrics[c.metric]?.levels
        : undefined;
    if (levels && !levels.includes(level))
      issue(`${c.metric} is available at: ${levels.join(", ")}.`);
    for (const key of c.source === "meta_ads" ? (c.breakdowns ?? []) : []) {
      const field = NATIVE_ALERT_FIELDS.meta_ads.breakdowns?.[key];
      if (field?.levels && !field.levels.includes(level))
        issue(`${key} is available at: ${field.levels.join(", ")}.`);
      for (const required of field?.requiresCombination ?? [])
        if (!c.breakdowns?.includes(required))
          issue(`${key} requires ${required} in breakdowns.`);
    }
    if (
      ["spendShare", "purchaseValueShare"].includes(c.metric) &&
      c.breakdowns?.length
    )
      issue("Share metrics require an unsegmented report; remove breakdowns.");
    if (
      c.comparison.endsWith("_percent") &&
      (c.period === "today" || c.threshold > 1000)
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Percentage comparisons require complete days and a percentage no greater than 1000.",
      });
    if (c.comparison === "decrease_percent" && c.threshold > 100)
      ctx.addIssue({
        code: "custom",
        message: "A percentage decrease cannot exceed 100.",
      });
    if (
      c.period === "today" &&
      ![
        "spend",
        "impressions",
        "clicks",
        "ctr",
        "cpc",
        "cpm",
        "reach",
        "frequency",
      ].includes(c.metric)
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Today supports delivery metrics. Conversion metrics use complete days.",
      });
  })
  .transform((c) => ({
    ...c,
    purchase_event:
      c.source === "meta_ads"
        ? (c.purchase_event ?? "omni_purchase")
        : undefined,
  }));
export type MetricAlertConfig = z.infer<typeof metricAlertSchema>;
export const alertConfigSchema = z.discriminatedUnion("kind", [metricAlertSchema, namingAlertSchema, destinationsAlertSchema]);
export type AlertConfig = MetricAlertConfig | KindAlertConfig;
export const isMetricAlert = (c: AlertConfig): c is MetricAlertConfig => !c.kind || c.kind === "metric";
export const alertSubject = (c: AlertConfig): string => (isMetricAlert(c) ? c.metric : c.kind);
export function metricConfig(c: AlertConfig): MetricAlertConfig {
  if (!isMetricAlert(c)) throw new DataError("ALERT_KIND_MISMATCH", "This alert kind is not a metric threshold.", 422);
  return c;
}
export type AlertRule = {
  id: string;
  org_id: string;
  workspace_id: string;
  user_id: string;
  revision: number;
  config: AlertConfig;
  state: "draft" | "active" | "paused" | "archived";
  next_run_at: string | null;
  last_checked_at: string | null;
  last_result: AnyAlertResult | null;
  incident_open: boolean;
  created_at: string;
  updated_at: string;
};
const id = z.string().guid();
const revision = z.number().int().positive();
export const alertToolSchemas = {
  get_alert_options: z
    .object({ source: z.enum(ALERT_SOURCES).optional() })
    .strict(),
  prepare_alert: z
    .object({ request_id: id, config: alertConfigSchema })
    .strict(),
  update_alert: z
    .object({
      id,
      revision,
      request_id: id,
      config: alertConfigSchema,
      preview_only: z.boolean().default(true),
    })
    .strict(),
  open_alert: z.object({ id }).strict(),
  start_alert: z.object({ id, revision, confirm: z.literal(true) }).strict(),
  list_alerts: z.object({}).strict(),
  manage_alert: z
    .object({
      id,
      revision,
      action: z.enum(["pause", "resume", "run_once", "archive"]),
      request_id: id,
    })
    .strict(),
  manage_alert_channel: z
    .object({
      channel: z.enum(CHAT_CHANNELS),
      action: z.enum(["set", "test", "remove"]),
      webhook_url: z.string().trim().min(1).max(2048).optional().describe("set only: the incoming webhook URL. Slack: https://hooks.slack.com/services/... or /workflows/...; Teams: a Workflows webhook on *.logic.azure.com/workflows/... or *.environment.api.powerplatform.com/...."),
      request_id: id,
      confirm: z.literal(true),
    })
    .strict()
    .superRefine((v, ctx) => {
      if (v.action === "set" && !v.webhook_url) ctx.addIssue({ code: "custom", message: "set needs webhook_url." });
      if (v.action !== "set" && v.webhook_url) ctx.addIssue({ code: "custom", message: "webhook_url is only for set." });
    }),
};
export function alertChanges(before: AlertConfig, after: AlertConfig) {
  const a = before as Record<string, unknown>, b = after as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((field) => JSON.stringify(a[field]) !== JSON.stringify(b[field]))
    .map((field) => ({ field, before: a[field], after: b[field] }));
}
export async function alertAccess(sql: Sql, userId?: string, orgId?: string): Promise<{max_active:number | null}|null> {
  if (!userId || !orgId) return null;
  const [access] = await sql<{max_active:number | null}>`SELECT NULL::int AS max_active
    FROM orgs o JOIN memberships m ON m.org_id=o.id
    WHERE o.id=${orgId}::uuid AND m.user_id=${userId}::uuid AND m.role IN ('owner','admin')`;
  return access && (access.max_active === null || access.max_active > 0) ? access : null;
}
export async function requireAlertAccess(sql: Sql, userId?: string, orgId?: string) {
  const access = await alertAccess(sql,userId,orgId);
  if (!access) throw new DataError("ALERTS_UNAVAILABLE","Alerts require administrator access to this organization.",403);
  return access;
}
export type Window = { since: string; until: string };
export function alertWindows(
  rule: AlertConfig,
  timezone: string,
  at = new Date(),
): { current: Window; previous?: Window } {
  const config = metricConfig(rule);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const value = (type: string) => parts.find((p) => p.type === type)?.value;
  const today = `${value("year")}-${value("month")}-${value("day")}`;
  const day = (offset: number) =>
    new Date(Date.parse(`${today}T12:00:00Z`) + offset * 86400000)
      .toISOString()
      .slice(0, 10);
  return config.period === "today"
    ? { current: { since: today, until: today } }
    : {
        current: { since: day(-alertDays(config)), until: day(-1) },
        ...(config.comparison.endsWith("_percent")
          ? {
              previous: {
                since: day(-2 * alertDays(config)),
                until: day(-alertDays(config) - 1),
              },
            }
          : {}),
      };
}
export type AlertObservation = {
  spend: number | null;
  purchases: number | null;
  purchase_value: number | null;
  currency: string;
  timezone: string;
  campaign_id: string;
  campaign_name: string;
  entity_id?: string;
  entity_name?: string;
  level?: string;
  metric_value?: number | null;
  window: Window;
  extracted_at: string;
};
export type AlertEntityResult = {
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
export type AnyAlertResult = AlertResult | KindAlertResult;
export const isKindResult = (r: AnyAlertResult | null | undefined): r is KindAlertResult => Boolean(r && "kind" in r && r.kind);
export type AlertResult = {
  state: "ok" | "breach" | "insufficient_data";
  value: number | null;
  reference: number | null;
  threshold: number | null;
  reason?: string;
  current: AlertObservation;
  previous?: AlertObservation;
  metric: MetricAlertConfig["metric"];
  comparison: MetricAlertConfig["comparison"];
  purchase_event: string;
  scope?: "all_active" | "segments";
  entity_count?: number;
  breach_count?: number;
  insufficient_count?: number;
  entities?: AlertEntityResult[];
  open_entity_keys?: string[];
};
function metricValue(
  metric: MetricAlertConfig["metric"],
  o: AlertObservation,
): number | null {
  if (metric === "roas")
    return o.spend && o.purchase_value !== null
      ? o.purchase_value / o.spend
      : null;
  if (metric === "cpa")
    return o.purchases && o.spend !== null ? o.spend / o.purchases : null;
  return metric === "spend" ||
    metric === "purchases" ||
    metric === "purchase_value"
    ? o[metric]
    : (o.metric_value ?? null);
}
export function evaluateAlert(
  rule: AlertConfig,
  current: AlertObservation,
  previous?: AlertObservation,
): AlertResult {
  const config = metricConfig(rule);
  const value =
      config.source === "meta_ads"
        ? metricValue(config.metric, current)
        : (current.metric_value ?? null),
    reference = previous
      ? config.source === "meta_ads"
        ? metricValue(config.metric, previous)
        : (previous.metric_value ?? null)
      : null;
  const base: AlertResult = {
    state: "insufficient_data",
    value,
    reference,
    threshold: null,
    current,
    previous,
    metric: config.metric,
    comparison: config.comparison,
    purchase_event: config.purchase_event ?? "source_native",
  };
  if (value === null || !Number.isFinite(value))
    return {
      ...base,
      reason: "The metric is unavailable or its denominator is zero.",
    };
  if (current.spend === null || current.spend < config.min_spend)
    return { ...base, reason: "The minimum spend has not been reached." };
  if (
    config.comparison.endsWith("_percent") &&
    (reference === null ||
      reference <= 0 ||
      !previous ||
      previous.currency !== current.currency ||
      previous.timezone !== current.timezone)
  )
    return {
      ...base,
      reason: "The previous period is missing, zero or not comparable.",
    };
  const threshold =
    config.comparison === "decrease_percent"
      ? reference! * (1 - config.threshold / 100)
      : config.comparison === "increase_percent"
        ? reference! * (1 + config.threshold / 100)
        : config.threshold;
  const breach = ["above", "increase_percent"].includes(config.comparison)
    ? value > threshold
    : value < threshold;
  return { ...base, threshold, state: breach ? "breach" : "ok" };
}
function kindSummary(c: KindAlertConfig): string {
  const where = `${alertSourceName(c.source)} account ${c.account_id}`;
  const channels = c.channels?.filter((x) => x !== "email").length ? ` · also posted to ${c.channels.filter((x) => x !== "email").map((x) => (x === "slack" ? "Slack" : "Microsoft Teams")).join(" and ")}` : "";
  if (c.kind === "naming") {
    const levels = (c.levels ?? ["campaign", "adset", "ad"]).map((l) => ({ campaign: "campaigns", adset: "ad sets", ad: "ads" })[l]).join(", ");
    return `Active ${levels} whose names break the client's naming convention${c.include_rewrite ? " or use an old writing" : ""} · new findings only · ${where} · ${c.cadence}${channels}`;
  }
  const what = c.findings.map((f) => ({ broken: "broken landing pages", utm: "UTM parameters that differ from the client's template", no_destination: "ads without a landing page" })[f]).join(", ");
  return `Ads that delivered in the last 7 days with ${what} · new findings only · ${where} · ${c.cadence}${channels}`;
}
export function alertSummary(config: AlertConfig) {
  if (!isMetricAlert(config)) return kindSummary(config);
  const c = config;
  const metric = alertMetricLabel(c.metric, c.source);
  const comparison = {
    above: "above",
    below: "below",
    decrease_percent: "decreased by more than",
    increase_percent: "increased by more than",
  }[c.comparison];
  return `${c.source === "rtb_house" && c.count_convention ? `Attribution: ${c.count_convention} · ` : ""}${c.source === "x_ads" ? `X placement: ${c.breakdowns?.includes("placement") ? "each placement separately" : (c.x_placement ?? "ALL_ON_TWITTER")} · ` : ""}${metric} ${comparison} ${c.threshold}${c.comparison.endsWith("_percent") ? `% versus the previous ${alertDays(c)} days` : ""} · ${c.period === "today" ? "today" : `last ${alertDays(c)} complete days`} · ${c.scope === "all_active" ? `all active ${alertLevel(c)} entities${c.campaign_id ? ` in campaign ${c.campaign_id}` : ""}${c.adset_id ? ` in ad set ${c.adset_id}` : ""}${c.ad_group_id ? ` in ad group ${c.ad_group_id}` : ""}` : `${alertLevel(c)} ${alertEntityId(c)}`}${alertCatalogContext(c) ? ` · ${alertCatalogContext(c)}` : c.breakdowns?.length ? ` · by ${c.breakdowns.join(", ")}` : ""}`;
}
