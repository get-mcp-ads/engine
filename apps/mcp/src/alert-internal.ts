import { alertReportJobs } from "./alert-report-jobs";
import { z } from "zod";
import { createAlertSourceReader } from "./alert-sources";
import { readAlertKind } from "./alert-kinds";
import { DataError, requireAccounts, type Sql } from "@get-mcp-ads/data";
import {
  dashboardPrincipal,
  requireAdmin,
  requireUserWrite,
} from "@get-mcp-ads/data/keys";
import {
  alertConfigSchema,
  alertLevel,
  validAlertEntityId,
  googleAlertResource,
  alertEntityId,
  alertWindows,
  evaluateAlert,
  requireAlertAccess,
  isMetricAlert,
  metricConfig,
  type MetricAlertConfig as AlertConfig,
  type AlertObservation,
  type AlertResult,
  type Window,
} from "@get-mcp-ads/data/alerts";
import {
  finiteNumber,
  metaActionValue,
  metaMetricValue,
  metaRequestedMetrics,
  requireMetaGranularity,
} from "@get-mcp-ads/data/meta-values";
import { callTool } from "./gateway";
import { parseNativeArguments, platformOf } from "./registry";
import type { Env } from "./types";
import type { Sql as GatewaySql } from "./db";

export const alertReadSchema = z
  .object({
    orgId: z.string().guid(),
    workspaceId: z.string().guid(),
    userId: z.string().guid(),
    config: alertConfigSchema,
    at: z.string().datetime(),
    runId: z.string().guid().optional(),
    leaseToken: z.string().guid().optional(),
  })
  .strict()
  .refine(
    (v) => Boolean(v.runId) === Boolean(v.leaseToken),
    "Run and lease must be supplied together.",
  );
export type AlertReadInput = z.infer<typeof alertReadSchema>;
const KIND_CALL_BUDGET = 80;

function completeRows(body: Record<string, any>): Record<string, any>[] {
  if (
    body.error ||
    body.errors?.length ||
    body.reporting_context?.pagination_exhausted !== true ||
    !Array.isArray(body.data)
  )
    throw new DataError(
      "INCOMPLETE_META_REPORT",
      "Meta did not return a complete report.",
      502,
    );
  if (body.data.length > 1000)
    throw new DataError(
      "ALERT_SCOPE_TOO_LARGE",
      "This rule exceeds 1,000 entity/segment rows. Narrow it with a campaign or ad set filter; no partial alert was evaluated.",
      422,
    );
  return body.data;
}
function observation(
  row: Record<string, any> | undefined,
  config: AlertConfig,
  window: Window,
  metadata: { currency: string; timezone: string },
  at: string,
): AlertObservation {
  const level = alertLevel(config),
    entityId = String(
      row?.[`${level}_id`] ?? alertEntityId(config) ?? config.account_id,
    );
  const scalar =
    config.source === "meta_ads"
      ? metaMetricValue(row ?? {}, config.metric, config.purchase_event)
      : finiteNumber(row?._alert_value);
  const segment = (config.breakdowns ?? [])
    .map(
      (key) =>
        `${key}: ${typeof row?.[key] === "object" ? JSON.stringify(row?.[key]) : row?.[key] === "" && googleAlertResource(config) === "shopping_performance_view" ? "(not set)" : (row?.[key] ?? "unknown")}`,
    )
    .join(" · ");
  const name = String(row?.[`${level}_name`] ?? entityId);
  return {
    spend: finiteNumber(row?.spend),
    purchases:
      config.source === "meta_ads"
        ? metaActionValue(
            row?.actions,
            config.purchase_event ?? "omni_purchase",
          )
        : null,
    purchase_value:
      config.source === "meta_ads"
        ? metaActionValue(
            row?.action_values,
            config.purchase_event ?? "omni_purchase",
          )
        : null,
    metric_value: typeof scalar === "number" ? scalar : null,
    ...metadata,
    campaign_id: String(row?.campaign_id ?? config.campaign_id ?? ""),
    campaign_name: String(row?.campaign_name ?? config.campaign_id ?? ""),
    level,
    entity_id: entityId,
    entity_name: segment ? `${name} · ${segment}` : name,
    window,
    extracted_at: at,
  };
}
export function metaObservation(
  body: Record<string, any>,
  config: AlertConfig,
  window: Window,
  metadata: { currency: string; timezone: string },
  at: string,
): AlertObservation {
  const id = alertEntityId(config);
  const allRows = completeRows(body);
  if (
    config.source !== "meta_ads" &&
    allRows.some((row) =>
      ["campaign_id", "ad_group_id", "ad_id"].some(
        (field) =>
          (config as Record<string, unknown>)[field] &&
          String(row[field]) !== (config as Record<string, unknown>)[field],
      ),
    )
  )
    throw new DataError(
      "INVALID_ALERT_REPORT",
      "The source returned an entity outside the requested scope.",
      502,
    );
  const rows = allRows.filter(
    (row) =>
      alertLevel(config) === "account" ||
      String(row[`${alertLevel(config)}_id`]) === id,
  );
  if (rows.length > 1)
    throw new DataError(
      "INVALID_META_REPORT",
      "Expected one entity total for this period.",
      502,
    );
  return observation(rows[0], config, window, metadata, at);
}
export function evaluateMetaScope(
  config: AlertConfig,
  currentBody: Record<string, any>,
  previousBody: Record<string, any> | undefined,
  windows: ReturnType<typeof alertWindows>,
  metadata: { currency: string; timezone: string },
  at: string,
): AlertResult {
  if (config.scope !== "all_active" && !config.breakdowns?.length)
    return evaluateAlert(
      config,
      metaObservation(currentBody, config, windows.current, metadata, at),
      previousBody && windows.previous
        ? metaObservation(previousBody, config, windows.previous, metadata, at)
        : undefined,
    );
  const rows = completeRows(currentBody),
    before = previousBody ? completeRows(previousBody) : [];
  for (const row of [...rows, ...before]) {
    if (
      alertLevel(config) !== "account" &&
      !validAlertEntityId(
        config.source,
        alertLevel(config),
        row[`${alertLevel(config)}_id`],
      )
    )
      throw new DataError(
        "INVALID_META_REPORT",
        "The entity identifier is missing.",
        502,
      );
    for (const field of [
      "campaign_id",
      "adset_id",
      "ad_group_id",
      "ad_id",
    ] as const)
      if (config[field] && String(row[field]) !== config[field])
        throw new DataError(
          "INVALID_META_REPORT",
          "Meta returned an entity outside the requested scope.",
          502,
        );
    if ((config.breakdowns ?? []).some((d) => row[d] === undefined))
      throw new DataError(
        "INVALID_META_REPORT",
        "Meta omitted a requested segment; no aggregate total was substituted.",
        502,
      );
  }
  const key = (row: Record<string, any>) =>
    JSON.stringify([
      String(row[`${alertLevel(config)}_id`] ?? config.account_id),
      ...(config.breakdowns ?? []).map((d) => row[d] ?? null),
    ]);
  if (
    new Set(rows.map(key)).size !== rows.length ||
    new Set(before.map(key)).size !== before.length
  )
    throw new DataError(
      "INVALID_META_REPORT",
      "Duplicate entity/segment totals; no alert was evaluated.",
      502,
    );
  const previousByKey = new Map(before.map((row) => [key(row), row]));
  const results = rows
    .filter(
      (row) =>
        config.scope !== "all_active" ||
        finiteNumber(row.spend) === null ||
        finiteNumber(row.spend)! > 0,
    )
    .map((row) => {
      const current = observation(row, config, windows.current, metadata, at),
        prior = previousByKey.get(key(row));
      const result = evaluateAlert(
        config,
        current,
        prior && windows.previous
          ? observation(prior, config, windows.previous, metadata, at)
          : undefined,
      );
      return { key: key(row), result };
    });
  const breaches = results.filter((r) => r.result.state === "breach"),
    unknown = results.filter((r) => r.result.state === "insufficient_data");
  const representative =
    (breaches[0] ?? unknown[0] ?? results[0])?.result ??
    evaluateAlert(
      config,
      observation(undefined, config, windows.current, metadata, at),
    );
  return {
    ...representative,
    state: breaches.length
      ? "breach"
      : unknown.length
        ? "insufficient_data"
        : "ok",
    reason: unknown.length
      ? `${unknown.length} entities have insufficient data; their previous incidents remain open.`
      : results.length
        ? undefined
        : "No eligible entities with spend in this period.",
    scope: config.scope === "all_active" ? "all_active" : "segments",
    entity_count: results.length,
    breach_count: breaches.length,
    insufficient_count: unknown.length,
    entities: results.map(({ key, result }) => ({
      key,
      id: result.current.entity_id!,
      name: result.current.entity_name!,
      state: result.state,
      value: result.value,
      reference: result.reference,
      threshold: result.threshold,
      spend: result.current.spend,
      ...(result.reason ? { reason: result.reason } : {}),
    })),
  };
}

export async function readAlertMeta(sql: Sql, env: Env, raw: unknown) {
  const input = alertReadSchema.parse(raw);
  await requireAlertAccess(sql, input.userId, input.orgId);
  const p = await dashboardPrincipal(
    sql,
    input.orgId,
    input.userId,
    input.workspaceId,
  );
  requireAdmin(p);
  requireUserWrite(p);
  requireAccounts(p, [
    { source: input.config.source, account_id: input.config.account_id },
  ]);
  if (input.runId) {
    const [run] =
      await sql`SELECT r.id FROM alert_runs r JOIN alert_rules a ON a.id=r.rule_id
      WHERE r.id=${input.runId} AND r.lease_token=${input.leaseToken} AND r.lease_until>now() AND r.state='running'
      AND a.state='active' AND a.revision=r.revision AND a.org_id=${p.orgId} AND a.workspace_id=${p.workspaceId} AND a.user_id=${p.userId}
      AND a.config=${JSON.stringify(input.config)}::jsonb`;
    if (!run)
      throw new DataError(
        "ALERT_CANCELLED",
        "This alert execution is no longer authorized.",
        409,
      );
  }
  let sourceCalls = 0;
  if (!isMetricAlert(input.config)) {
    const kindConfig = input.config;
    const account = {
      orgId: p.orgId,
      workspaceId: p.workspaceId,
      userId: p.userId,
      clerkUserId: "alert_service",
      permission: "read" as const,
      plan: p.plan as any,
      orgCreatedAt: p.orgCreatedAt,
      extraAccounts: p.extraAccounts,
      dev: false,
    };
    const kindCall = async (name: string, args: Record<string, unknown>) => {
      if (sourceCalls >= KIND_CALL_BUDGET)
        throw new DataError("ALERT_SCOPE_TOO_LARGE", "This alert exceeds the safe source-call budget.", 422);
      if (platformOf(name) !== kindConfig.source)
        throw new DataError("META_UNAVAILABLE", "The source reporting tool is unavailable.", 503);
      sourceCalls++;
      const response = await callTool(name, args, account, sql as GatewaySql, env, undefined, { ui: false });
      const text = response.content.find((b) => b.type === "text");
      let body: Record<string, any>;
      try { body = JSON.parse(text?.type === "text" ? text.text : ""); } catch { throw new Error(text?.type === "text" ? text.text.slice(0, 300) : `${name} returned an unreadable report.`); }
      if (response.isError || body?.error || body?.success === false) throw new Error(`${name}: ${JSON.stringify(body?.error ?? body).slice(0, 300)}`);
      return body;
    };
    const read = await readAlertKind(kindConfig, { sql: sql as unknown as GatewaySql, account, call: kindCall, now: new Date(input.at) });
    return { result: read.result, source_calls: sourceCalls };
  }
  const metricRule: AlertConfig = metricConfig(input.config);
  const call = async (name: string, args: Record<string, unknown>) => {
    if (sourceCalls >= 40)
      throw new DataError(
        "ALERT_SCOPE_TOO_LARGE",
        "This alert exceeds the safe source-call budget. Narrow its scope.",
        422,
      );
    if (platformOf(name) !== metricRule.source)
      throw new DataError(
        "META_UNAVAILABLE",
        "The source reporting tool is unavailable.",
        503,
      );
    const response = await callTool(
      name,
      parseNativeArguments(name, args),
      {
        orgId: p.orgId,
        workspaceId: p.workspaceId,
        userId: p.userId,
        clerkUserId: "alert_service",
        permission: "read",
        plan: p.plan as any,
        orgCreatedAt: p.orgCreatedAt,
        extraAccounts: p.extraAccounts,
        dev: false,
      },
      sql as GatewaySql,
      env,
    );
    sourceCalls++;
    if (response.isError)
      throw new DataError(
        "META_REPORT_FAILED",
        "The source could not complete the request. Check the connection and retry.",
        502,
      );
    const text = response.content.find((b) => b.type === "text");
    const body = text?.type === "text" ? JSON.parse(text.text) : {};
    if (
      body.error ||
      body.errors?.length ||
      body.success === false ||
      (body.code !== undefined && body.code !== 0)
    )
      throw new DataError(
        "META_REPORT_FAILED",
        "The source could not complete the requested report.",
        502,
      );
    return body;
  };
  if (metricRule.source !== "meta_ads") {
    const reader = await createAlertSourceReader(
      call,
      metricRule,
      input.runId && input.leaseToken
        ? alertReportJobs(sql, input.runId, input.leaseToken)
        : undefined,
    );
    const { currency, timezone } = reader.metadata;
    if (
      typeof currency !== "string" ||
      !/^[A-Z]{3}$/.test(currency) ||
      typeof timezone !== "string"
    )
      throw new DataError(
        "SOURCE_METADATA_MISSING",
        "Source currency or timezone is unavailable.",
        502,
      );
    const windows = alertWindows(metricRule, timezone, new Date(input.at));
    const current = await reader.read(windows.current),
      previous = windows.previous
        ? await reader.read(windows.previous)
        : undefined;
    return {
      result: evaluateMetaScope(
        metricRule,
        current,
        previous,
        windows,
        { currency, timezone },
        new Date().toISOString(),
      ),
      source_calls: sourceCalls,
    };
  }
  const account = await call("meta_get_account_details", {
    adAccountId: metricRule.account_id,
  });
  const currency = account.currency,
    timezone = account.timezone_name;
  if (typeof currency !== "string" || typeof timezone !== "string")
    throw new DataError(
      "META_METADATA_MISSING",
      "Meta account currency or timezone is unavailable.",
      502,
    );
  const windows = alertWindows(metricRule, timezone, new Date(input.at));
  const level = alertLevel(metricRule);
  const read = async (window: Window) => {
    const body = await call("meta_get_insights", {
      adAccountId: metricRule.account_id,
      level,
      ...(metricRule.campaign_id
        ? { campaignIds: [metricRule.campaign_id] }
        : {}),
      ...(metricRule.adset_id ? { adsetIds: [metricRule.adset_id] } : {}),
      ...(metricRule.ad_id ? { adIds: [metricRule.ad_id] } : {}),
      ...(metricRule.scope === "all_active"
        ? { effectiveStatus: "ACTIVE" }
        : {}),
      metrics: [
        ...new Set(["spend", ...metaRequestedMetrics([metricRule.metric])]),
      ],
      breakdowns: metricRule.breakdowns ?? [],
      timeRange: window,
      timeIncrement: "all_days",
      attributionMode: "account",
      actionReportTime: "impression",
      includeAccountTotals: false,
      limit: 1000,
    });
    requireMetaGranularity(body, metricRule.breakdowns ?? []);
    return body;
  };
  const current = await read(windows.current),
    previous = windows.previous ? await read(windows.previous) : undefined;
  return {
    result: evaluateMetaScope(
      metricRule,
      current,
      previous,
      windows,
      { currency, timezone },
      new Date().toISOString(),
    ),
    source_calls: sourceCalls,
  };
}
