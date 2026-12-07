import { z } from "zod";
import {
  DataError,
  requireAccounts,
  type Principal,
  type Sql,
} from "@get-mcp-ads/data";
import {
  dashboardPrincipal,
  requireAdmin,
  requireUserWrite,
} from "@get-mcp-ads/data/keys";
import {
  alertToolSchemas,
  ALERT_SOURCES,
  BING_PRODUCT_BREAKDOWNS,
  GOOGLE_CATALOG_BREAKDOWNS,
  alertMetrics,
  alertBreakdowns,
  alertAttribution,
  alertSourceName,
  ALERT_PERIODS,
  alertSummary,
  alertChanges,
  requireAlertAccess,
  workspaceRecipients,
  type AlertRule,
  type AlertResult,
  type AlertConfig,
} from "@get-mcp-ads/data/alerts";
import type { Env } from "./types";
import { dashboardToken } from "@get-mcp-ads/data/crypto";

export type AlertQueueMessage =
  | { alertRunId: string }
  | { alertEmailId: string };
export const ALERT_EMAIL_SETUP =
  "Alert emails are not configured on this deployment. Configure SMTP on the dashboard (SMTP_URL, or SMTP_HOST with SMTP_USER and SMTP_PASSWORD, plus EMAIL_FROM), then set EMAIL_DELIVERY_ENABLED=true on the data worker.";
export function alertEmailEnabled(env: Env) {
  return (
    env.EMAIL_DELIVERY_ENABLED === "true" &&
    Boolean(env.DATA_INTERNAL_SECRET && env.APP_BASE_URL)
  );
}
export function requireAlertEmail(env: Env) {
  if (!alertEmailEnabled(env))
    throw new DataError("EMAIL_UNAVAILABLE", ALERT_EMAIL_SETUP, 503);
}
function publicRule(rule: AlertRule) {
  return {
    id: rule.id,
    revision: rule.revision,
    config: rule.config,
    summary: alertSummary(rule.config),
    state: rule.state,
    next_run_at: rule.next_run_at,
    last_checked_at: rule.last_checked_at,
    last_result: rule.last_result,
    incident_open: rule.incident_open,
  };
}
type UpdateReceipt = {
  rule_id: string;
  expected_revision: number;
  revision: number;
  previous_config: AlertConfig;
  config: AlertConfig;
};
function updateResponse(
  rule: AlertRule,
  receipt: UpdateReceipt,
  replayed: boolean,
) {
  return {
    alert: publicRule(rule),
    applied_revision: receipt.revision,
    replayed,
    changes: alertChanges(receipt.previous_config, receipt.config),
    notice: replayed
      ? "This update was already applied. The returned alert shows its current state."
      : "Updated in place. Monitoring keeps its previous state. An active alert is checked again within the next scheduler cycle. No advertising changes.",
  };
}
async function principal(sql: Sql, p: Principal) {
  requireAdmin(p);
  requireUserWrite(p);
  return requireAlertAccess(sql, p.userId, p.orgId);
}
async function ruleFor(sql: Sql, p: Principal, id: string) {
  const [rule] =
    await sql<AlertRule>`SELECT * FROM alert_rules WHERE id=${id} AND org_id=${p.orgId} AND workspace_id=${p.workspaceId} AND user_id=${p.userId}`;
  if (!rule) throw new DataError("NOT_FOUND", "This alert was not found.", 404);
  return rule;
}
async function preview(sql: Sql, env: Env, p: Principal, config: AlertConfig) {
  requireAccounts(p, [
    { source: config.source, account_id: config.account_id },
  ]);
  if (!env.SOURCE_GATEWAY?.alertRead)
    throw new DataError(
      "SOURCE_UNAVAILABLE",
      "Source reporting is temporarily unavailable.",
      503,
    );
  return env.SOURCE_GATEWAY.alertRead({
    orgId: p.orgId,
    workspaceId: p.workspaceId!,
    userId: p.userId!,
    config,
    at: new Date().toISOString(),
  });
}
export async function alertOperation(
  sql: Sql,
  env: Env,
  p: Principal,
  name: string,
  raw: unknown,
  only?: string,
): Promise<Record<string, unknown>> {
  return executeAlertOperation(sql, env, p, name, raw, only);
}
async function executeAlertOperation(
  sql: Sql,
  env: Env,
  p: Principal,
  name: string,
  raw: unknown,
  only?: string,
): Promise<Record<string, unknown>> {
  const access = await principal(sql, p);
  if (!Object.hasOwn(alertToolSchemas, name))
    throw new DataError("NOT_FOUND", "Unknown alert operation.", 404);
  const args: any =
    alertToolSchemas[name as keyof typeof alertToolSchemas].parse(raw);
  if (only) {
    if (
      !(ALERT_SOURCES as readonly string[]).includes(only) ||
      (args.config && args.config.source !== only) ||
      (args.source && args.source !== only)
    )
      throw new DataError(
        "ALERTS_UNAVAILABLE",
        "Use the matching source endpoint for this alert.",
        404,
      );
    p = { ...p, accounts: p.accounts.filter((a) => a.source === only) };
    if (name === "get_alert_options") args.source = only;
  }
  if (name === "get_alert_options") {
    const [user] = await sql<{
      email: string;
    }>`SELECT email FROM users WHERE id=${p.userId}`;
    const source = args.source ?? "meta_ads";
    const capabilities = (source: (typeof ALERT_SOURCES)[number]) => ({
      source,
      name: alertSourceName(source),
      metrics: alertMetrics(source),
      breakdowns: alertBreakdowns(source),
      levels:
        source === "rtb_house"
          ? ["account", "campaign", "ad"]
          : source === "meta_ads"
            ? ["account", "campaign", "adset", "ad"]
            : ["account", "campaign", "ad_group", "ad"],
      attribution: alertAttribution(source),
    });
    return {
      sources: ALERT_SOURCES.map(capabilities),
      source,
      accounts: p.accounts.filter((a) =>
        args.source
          ? a.source === source
          : (ALERT_SOURCES as readonly string[]).includes(a.source),
      ),
      max_active: access.max_active,
      cadence: "hourly",
      recipient: user?.email,
      members: (await workspaceRecipients(sql as unknown as Parameters<typeof workspaceRecipients>[0], p.orgId, p.workspaceId)).map((m) => m.email).filter((email) => email !== user?.email?.toLowerCase()).slice(0, 100),
      metrics: alertMetrics(source),
      levels: capabilities(source).levels,
      scopes: ["entity", "all_active"],
      breakdowns: alertBreakdowns(source),
      ...(source === "google_ads"
        ? {
            catalogue: {
              resource: "shopping_performance_view",
              levels: ["account", "campaign", "ad_group"],
              breakdowns: GOOGLE_CATALOG_BREAKDOWNS,
              instructions:
                "Product breakdowns automatically select shopping_performance_view; resource may also be explicit. Choose productItemId (SKU), productBrand, productCategoryLevel1–5, productTypeL1–5 or productCustomAttribute0–4. Up to three compatible breakdowns. Each entity/segment is checked independently. Use catalog_filters:[{field,values}] for exact matches (OR within a values list; AND across fields). Filter fields must also be in breakdowns. Empty string matches products without that attribute; category values are native productCategoryConstants resource names. Preserve SKU case and leading zeros. At account level, group values aggregate across campaigns and Merchant Center feeds/markets; add merchant/country/language grouping or filters if they must remain separate. Account/campaign reporting includes PMAX feed products; ad_group is for standard Shopping and does not cover PMAX asset groups. all_active describes campaign/ad-group status, not current product eligibility. Historical feed attributes can change between periods. This is performance reporting, not stock, feed health or product disapproval monitoring. More than 1,000 rows fails explicitly: narrow by campaign or catalogue filters, never silently evaluate a top-N subset. Product impressions/clicks have product-specific attribution and need not equal campaign totals.",
            },
          }
        : {}),
      ...(source === "bing_ads"
        ? {
            catalogue: {
              resource: "ProductDimensionPerformanceReportRequest",
              levels: ["account", "campaign", "ad_group"],
              breakdowns: BING_PRODUCT_BREAKDOWNS,
              instructions:
                "Product dimensions select the native product report. SKU=MerchantProductId; Brand; ProductCategory1–5; ProductType1–5; CustomLabel0–4. catalog_filters supports exact values on selected product breakdowns. Account/campaign product reporting retains PMAX by omitting standard ad-group/ad columns. ad_group is standard Shopping, not PMAX asset groups. Product performance is not feed health or stock. Native report compatibility and account eligibility apply. Filters run on complete reports only; reports over 1,000 rows fail before filtering. Narrow by campaign_id.",
            },
          }
        : {}),
      ...(source === "pinterest_ads"
        ? {
            limitations:
              "Synchronous numeric metrics and calculated ratios from the Pinterest catalogue. One native targeting breakdown per rule, including combined ageAndGender; separate distributions are never joined. UTC reporting, 30-day click/engagement and 1-day view attribution. Alerts do not yet cover product-item/group or restricted conversion-product reports. Ad-level reporting includes eligible shopping ads but does not imply product/SKU attribution.",
          }
        : {}),
      ...(source === "bing_ads"
        ? {
            limitations:
              "Summary reports, bounded asynchronous polling, native numeric metrics and calculated cpc/cpm/cpa/roas/ctr. Report time zone is explicitly mapped from the account and displayed in each preview/email; unsupported or absent native zones use America/Los_Angeles. Pending, failed or partial jobs do not trigger or resolve alerts. PMAX campaign and product reporting is distinct from asset-group reporting; asset-group alerts are not exposed.",
          }
        : {}),
      ...(source === "x_ads"
        ? {
            limitations:
              "Synchronous additive engagement, billing, video and explicit website conversion counts; calculated rates/costs. Complete UTC days only. ad_group means line item; ad means promoted-post association, not tweet ID. Default ALL_ON_TWITTER; set x_placement=PUBLISHER_NETWORK for that network, or breakdowns=[placement] to monitor both separately. Other demographic/product breakdowns, mobile conversion groups, reach/frequency and conversion revenue/ROAS are not exposed. Missing values remain unavailable; no top-N truncation.",
          }
        : {}),
      ...(source === "apple_ads"
        ? {
            limitations:
              "App Store campaign, ad-group and ad reporting, including the account total aggregated from the complete campaign inventory. Tap/view/total installs and downloads remain separate. Account/campaign/ad_group support native audience/geographic groupings; ad supports storefront/countryOrRegion only. Each metric/placement remains subject to Apple availability and privacy thresholds. Default ads with native ID -1 use default_ad_<campaign_id>_<ad_group_id>; provide both parent IDs for one such ad. Keyword/search-term-level alerts, Apple Maps and revenue/ROAS are not exposed.",
          }
        : {}),
      ...(source === "rtb_house"
        ? {
            count_conventions: [
              "ATTRIBUTED",
              "POST_VIEW",
              "ALL_POST_CLICK",
              "ALL_CONVERSIONS",
            ],
            limitations:
              "RTB native advertiser/account, subcampaign/campaign and creative/ad levels; no ad_group. Creative alerts require campaign_id because a creative can be reused. Conversion metrics require explicit count_convention; advertiser feature availability is checked each run. UTC periods and native ratios/fractions; ratios and reach are requested at period grain, never summed. Up to four native grouping axes including entity axes. No offer/SKU stock or feed-health monitoring.",
          }
        : {}),
      ...(source === "reddit_ads"
        ? {
            limitations:
              "Numeric native reporting catalogue plus calculated spend/impressions/clicks/cpc/cpm/ctr/cost_per_purchase_click. Native SPEND retains micros; other native fields retain provider units, including conversion-value fields. No inferred revenue unit or fabricated ROAS. Up to three native breakdowns including the entity axis; incompatible audience combinations are rejected. Account attribution settings apply. Complete UTC periods; late conversions can revise historical totals. More than 1,000 complete rows fails rather than evaluating a top-N subset.",
          }
        : {}),
      ...(source === "snapchat_ads"
        ? {
            limitations:
              "Account, campaign, adsquad/ad_group and ad. Curated additive counts/currency metrics plus calculated CPC (per swipe), CPM, purchase CPA/ROAS, swipe CTR and video completion rate. One native audience/geographic/device/interest breakdown. Account spend is native; other account totals/ratios use the complete campaign breakdown. No reach/frequency summation. Historic delivery data must be finalized when the provider returns a watermark; pending/partial/split reports do not trigger or resolve alerts. Not product/SKU or feed-health monitoring.",
          }
        : {}),
      max_entities_per_rule: 1000,
      quota_unit:
        "One active rule, including all_active monitoring, uses one active-alert slot.",
      periods:
        source === "x_ads"
          ? ALERT_PERIODS.filter((p) => p !== "today")
          : ALERT_PERIODS,
      comparisons: ["above", "below", "decrease_percent", "increase_percent"],
      purchase_events:
        source === "meta_ads"
          ? ["omni_purchase", "offsite_conversion.fb_pixel_purchase"]
          : [],
      attribution: alertAttribution(source),
      units:
        "Spend, cpc/cpm/cpa aliases and calculated currency metrics use account currency. Google native metrics retain native units (micros or fractional rates); e.g. costMicros is micros, ctr is a fraction, costDollars/averageCpcDollars are account currency despite their legacy names. TikTok retains native metric units. Calculated percentage metrics use 0–100. Pinterest currency values in micros are converted to account currency when the catalogue declares currency; explicit Micro metrics retain micros. Pinterest native rate columns retain native numeric units. Microsoft native percentages retain percentage points; bounded or missing values are unavailable. X billed_charge_local_micro retains micros; calculated costs use account currency, calculated rates use percentage points. Apple spend/costs use account currency, ttr/tapInstallRate/totalInstallRate retain fractions; explicitly named percentage metrics and ctr use percentage points. Apple account ratios are recomputed from sums, never summed. RTB currency metrics use account currency; native rates retain fractions. Reddit native units are preserved (SPEND in micros); named currency aliases convert once. Snapchat money is converted from micros into account currency; calculated rates use percentage points.",
      instructions:
        "Select source first, then account/campaign/ad or adset (Meta) / ad_group (non-Meta sources). ad_group_id filters non-Meta sources groups. Use one entity ID, or scope=all_active to evaluate every active entity with spend separately in one rule and one quota slot. Parent campaign_id/adset_id can narrow all_active. Recheck membership each run; new ads are included automatically. min_spend is a per-entity guard, never the sum of all ads. Optional breakdowns evaluate each entity/segment separately. Read source catalogs for metric/dimension compatibility; structured action arrays are not scalar alert thresholds. Use the selected source entity tools to resolve IDs. A field in one source does not imply availability in another. Google campaign reporting includes Performance Max; its asset groups are not ad groups and require a separate reporting resource. Ask only for missing thresholds or ambiguous purchase definitions. Spend/cost are synonymous; Meta CPA is spend/purchases; Google cpa is spend/native conversions (not necessarily purchases). For TikTok select an explicit app, website or Shop metric. Percentage changes compare the selected complete-day window with the preceding window of the same duration. Today supports delivery metrics only. One digest email reports newly breached entities; repeated breaches do not resend. Unknown data never resolves an existing incident. No advertising mutations. The creator always gets the alert email; when members lists other people of this workspace, name them and ask once which of them should also get it, then pass their emails as recipients; never add anyone the person did not choose. For creation, prepare, show the exact summary and preview, then start the reviewed revision when requested. To modify an existing alert, use update_alert with its current ID/revision and full config, preserving unchanged fields. Never create a replacement unless explicitly asked to duplicate. A precise edit request authorizes preview_only=false; ask only about ambiguity.",
      dashboard_url: env.APP_BASE_URL ? `${env.APP_BASE_URL.replace(/\/+$/, "")}/dashboard` : null,
      email_configured: alertEmailEnabled(env),
      ...(alertEmailEnabled(env) ? {} : { email_setup: ALERT_EMAIL_SETUP }),
    };
  }
  if (name === "list_alerts") {
    const rules =
      await sql<AlertRule>`SELECT * FROM alert_rules WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId} AND user_id=${p.userId} AND state<>'archived' ORDER BY created_at DESC LIMIT 100`;
    return {
      alerts: rules
        .filter((r) => !only || (r.config.source ?? "meta_ads") === only)
        .map(publicRule),
      max_active: access.max_active,
    };
  }
  if (name === "prepare_alert") {
    requireAccounts(p, [
      { source: args.config.source, account_id: args.config.account_id },
    ]);
    await requireRecipients(sql, p, args.config);
    const [existing] =
      await sql<AlertRule>`SELECT * FROM alert_rules WHERE id=${args.request_id}`;
    if (existing) {
      if (
        existing.user_id !== p.userId ||
        existing.org_id !== p.orgId ||
        existing.workspace_id !== p.workspaceId ||
        JSON.stringify(existing.config) !== JSON.stringify(args.config)
      ) {
        const [same] =
          await sql`SELECT id FROM alert_rules WHERE id=${args.request_id} AND user_id=${p.userId} AND org_id=${p.orgId} AND workspace_id=${p.workspaceId} AND config=${JSON.stringify(args.config)}::jsonb`;
        if (!same)
          throw new DataError(
            "REQUEST_CONFLICT",
            "Use a new request ID for a different alert.",
            409,
          );
      }
      return { alert: publicRule(existing), preview: existing.last_result };
    }
    const [count] = await sql<{
      n: number;
    }>`SELECT count(*)::int AS n FROM alert_rules WHERE user_id=${p.userId} AND state<>'archived'`;
    if (count.n >= 100)
      throw new DataError(
        "ALERT_LIMIT",
        "Archive an unused alert before preparing another.",
        409,
      );
    const observation = await preview(sql, env, p, args.config);
    const [saved] =
      await sql<AlertRule>`INSERT INTO alert_rules(id,org_id,workspace_id,user_id,config,last_result)
      VALUES(${args.request_id},${p.orgId},${p.workspaceId},${p.userId},${JSON.stringify(args.config)}::jsonb,${JSON.stringify(observation.result)}::jsonb)
      ON CONFLICT(id) DO NOTHING RETURNING *`;
    if (!saved)
      throw new DataError(
        "REQUEST_CONFLICT",
        "Retry the same request to reopen its draft.",
        409,
      );
    return {
      alert: publicRule(saved),
      preview: observation.result,
      notice:
        "Draft only. No monitoring or email until activation. Purchase data may change as the source updates attribution.",
    };
  }
  const rule = await ruleFor(sql, p, args.id);
  if (only && (rule.config.source ?? "meta_ads") !== only)
    throw new DataError(
      "NOT_FOUND",
      "This alert was not found on this source.",
      404,
    );
  if (name === "open_alert") {
    const runs =
      await sql`SELECT id,revision,scheduled_at,state,result,error,duration_ms,source_calls,created_at,finished_at FROM alert_runs WHERE rule_id=${rule.id} ORDER BY created_at DESC LIMIT 30`;
    const incidents =
      await sql`SELECT id,run_id,kind,evidence,created_at,email_state,email_error,delivery_state,delivery_updated_at,delivery_error FROM alert_incidents WHERE rule_id=${rule.id} ORDER BY created_at DESC LIMIT 30`;
    const updates =
      await sql`SELECT request_id,revision,previous_config,config,created_at FROM alert_rule_updates WHERE rule_id=${rule.id} AND previous_config<>config ORDER BY revision DESC LIMIT 30`;
    return { alert: publicRule(rule), runs, incidents, updates };
  }
  if (name === "update_alert") {
    requireAccounts(p, [
      { source: args.config.source, account_id: args.config.account_id },
    ]);
    await requireRecipients(sql, p, args.config);
    const [receipt] =
      await sql<UpdateReceipt>`SELECT * FROM alert_rule_updates WHERE request_id=${args.request_id}`;
    if (receipt) {
      if (
        receipt.rule_id !== rule.id ||
        receipt.expected_revision !== args.revision ||
        alertChanges(receipt.config, args.config).length
      )
        throw new DataError(
          "REQUEST_CONFLICT",
          "This request ID was used for another update. Use a new request ID.",
          409,
        );
      return updateResponse(rule, receipt, true);
    }
    if (rule.state === "archived")
      throw new DataError(
        "ALERT_ARCHIVED",
        "Archived alerts cannot be edited.",
        409,
      );
    if (rule.revision !== args.revision)
      throw new DataError(
        "ALERT_REVISION_CONFLICT",
        "This alert changed. Reopen it before editing.",
        409,
      );
    const changes = alertChanges(rule.config, args.config);
    const semanticChange = changes.some((change) => change.field !== "name" && change.field !== "recipients");
    const observation = semanticChange
      ? (await preview(sql, env, p, args.config)).result
      : rule.last_result;
    if (args.preview_only)
      return {
        alert: publicRule(rule),
        proposed: { config: args.config, summary: alertSummary(args.config) },
        changes,
        preview: observation,
        preview_only: true,
        notice:
          "Preview only. The existing alert is unchanged. Apply the same ID, revision and config with preview_only=false when the user requests this edit.",
      };
    const fresh = await dashboardPrincipal(
      sql,
      p.orgId,
      p.userId!,
      p.workspaceId,
    );
    await principal(sql, fresh);
    requireAccounts(fresh, [
      { source: args.config.source, account_id: args.config.account_id },
    ]);
    try {
      const [saved] = await sql<{
        result: { rule: AlertRule; receipt: UpdateReceipt; replayed: boolean };
      }>`SELECT update_alert_rule(${p.userId}::uuid,${p.orgId}::uuid,${p.workspaceId}::uuid,${rule.id}::uuid,${args.revision}::integer,${args.request_id}::uuid,${JSON.stringify(args.config)}::jsonb,${JSON.stringify(observation)}::jsonb) AS result`;
      return {
        ...updateResponse(
          saved.result.rule,
          saved.result.receipt,
          saved.result.replayed,
        ),
        preview: observation,
      };
    } catch (error) {
      const message = String(error);
      if (
        message.includes("REQUEST_CONFLICT") ||
        message.includes("alert_rule_updates_pkey")
      )
        throw new DataError(
          "REQUEST_CONFLICT",
          "This request ID was used for another update. Use a new request ID.",
          409,
        );
      if (message.includes("ALERT_ARCHIVED"))
        throw new DataError(
          "ALERT_ARCHIVED",
          "Archived alerts cannot be edited.",
          409,
        );
      if (message.includes("ALERT_REVISION_CONFLICT"))
        throw new DataError(
          "ALERT_REVISION_CONFLICT",
          "This alert changed during the preview. Reopen it before editing.",
          409,
        );
      throw new DataError(
        "ALERT_CHANGE_FAILED",
        "The alert could not be updated. Retry the same request ID.",
        409,
      );
    }
  }
  const operation = name === "start_alert" ? "start" : args.action;
  if (["start", "resume", "run_once"].includes(operation)) {
    requireAccounts(p, [
      { source: rule.config.source, account_id: rule.config.account_id },
    ]);
    requireAlertEmail(env);
  }
  if (operation === "run_once") {
    if (rule.state !== "active" || rule.revision !== args.revision)
      throw new DataError(
        "ALERT_REVISION_CONFLICT",
        "Open the active alert and use its current revision.",
        409,
      );
    const [existing] = await sql<{
      rule_id: string;
    }>`SELECT rule_id FROM alert_runs WHERE id=${args.request_id}`;
    if (existing) {
      if (existing.rule_id !== rule.id)
        throw new DataError(
          "REQUEST_CONFLICT",
          "Request ID already used.",
          409,
        );
      return { alert: publicRule(rule), run_id: args.request_id };
    }
    const [run] = await sql<{
      id: string;
    }>`INSERT INTO alert_runs(id,rule_id,revision,scheduled_at)
      SELECT ${args.request_id},id,revision,now() FROM alert_rules WHERE id=${rule.id} AND state='active' AND revision=${args.revision}
      AND NOT EXISTS(SELECT 1 FROM alert_runs WHERE rule_id=${rule.id} AND (state IN ('queued','running') OR created_at>now()-interval '1 minute'))
      ON CONFLICT DO NOTHING RETURNING id`;
    if (!run)
      throw new DataError(
        "ALERT_BUSY",
        "A check is already pending or was requested in the last minute.",
        409,
      );
    return { alert: publicRule(rule), run_id: run.id, status: "queued" };
  }
  try {
    const [changed] =
      await sql<AlertRule>`SELECT * FROM manage_alert_rule(${p.userId}::uuid,${p.orgId}::uuid,${p.workspaceId}::uuid,${rule.id}::uuid,${args.revision}::integer,${operation}::text)`;
    return { alert: publicRule(changed) };
  } catch (error) {
    const message = String(error);
    if (message.includes("ALERT_QUOTA"))
      throw new DataError(
        "ALERT_QUOTA",
        `Your subscription includes ${access.max_active} active alerts shared across all its workspaces.`,
        409,
      );
    if (message.includes("ALERT_REVISION_CONFLICT"))
      throw new DataError(
        "ALERT_REVISION_CONFLICT",
        "This alert changed. Reopen it before continuing.",
        409,
      );
    throw new DataError(
      "ALERT_CHANGE_FAILED",
      "The alert could not be changed. Reopen it and retry.",
      409,
    );
  }
}

export async function dispatchAlerts(sql: Sql, env: Env) {
  if (new Date().getUTCMinutes() === 0)
    await sql`DELETE FROM alert_runs WHERE created_at<now()-interval '30 days' AND state IN ('completed','failed','cancelled') AND NOT EXISTS(SELECT 1 FROM alert_incidents i WHERE i.run_id=alert_runs.id)`;

  await sql`UPDATE alert_rules SET state='paused',revision=revision+1,next_run_at=NULL,updated_at=now()
    WHERE state='active' AND NOT alert_user_entitled(user_id,org_id)`;

  const [work] = await sql<{
    pending: boolean;
  }>`SELECT EXISTS(SELECT 1 FROM alert_rules a WHERE a.state='active')
    OR EXISTS(SELECT 1 FROM alert_runs WHERE state IN ('queued','running')) OR EXISTS(SELECT 1 FROM alert_incidents WHERE email_state IN ('pending','sending')) AS pending`;
  if (!work?.pending) return;
  await sql`WITH due AS (
    SELECT a.id FROM alert_rules a
    WHERE a.state='active' AND a.next_run_at<=now() AND NOT EXISTS(SELECT 1 FROM alert_runs r WHERE r.rule_id=a.id AND r.state IN ('queued','running'))
    ORDER BY a.next_run_at LIMIT 25 FOR UPDATE OF a SKIP LOCKED
  ), advance AS (
    UPDATE alert_rules a SET next_run_at=now()+interval '1 hour' FROM due WHERE a.id=due.id RETURNING a.id,a.revision
  ) INSERT INTO alert_runs(rule_id,revision,scheduled_at) SELECT id,revision,now() FROM advance ON CONFLICT DO NOTHING`;
  await sql`UPDATE alert_runs SET state='queued',lease_token=NULL,lease_until=NULL,dispatched_at=NULL WHERE state='running' AND lease_until<now() AND attempts<3`;
  await sql`UPDATE alert_runs SET state='failed',error='Execution could not complete after three attempts.',finished_at=now() WHERE (state='running' AND lease_until<now() OR state='queued') AND attempts>=3`;
  await sql`UPDATE alert_runs r SET state='cancelled',finished_at=now() FROM alert_rules a WHERE r.rule_id=a.id AND r.state IN ('queued','running') AND (a.state<>'active' OR a.revision<>r.revision OR NOT alert_user_entitled(a.user_id,a.org_id))`;
  const runs = await sql<{
    id: string;
  }>`WITH pending AS (SELECT id FROM alert_runs WHERE state='queued' AND (dispatched_at IS NULL OR dispatched_at<now()-interval '5 minutes') ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED)
    UPDATE alert_runs SET dispatched_at=now() FROM pending WHERE alert_runs.id=pending.id RETURNING alert_runs.id`;
  for (const run of runs)
    try {
      await env.DATA_QUEUE.send({ alertRunId: run.id });
    } catch {
      await sql`UPDATE alert_runs SET dispatched_at=NULL WHERE id=${run.id} AND state='queued'`;
    }
  await sql`UPDATE alert_incidents SET email_state='failed',email_error='Delivery retry window expired; inspect delivery before retrying.' WHERE email_state IN ('pending','sending') AND created_at<now()-interval '23 hours'`;
  await sql`UPDATE alert_incidents SET email_state='pending',email_lease_token=NULL WHERE email_state='sending' AND email_lease_until<now() AND email_attempts<5`;
  await sql`UPDATE alert_incidents SET email_state='failed',email_error='Email acceptance remains unknown after five attempts.' WHERE email_state='sending' AND email_lease_until<now() AND email_attempts>=5`;
  const emails = await sql<{
    id: string;
  }>`SELECT id FROM alert_incidents WHERE email_state='pending' AND email_retry_at<=now() ORDER BY created_at LIMIT 10`;
  for (const email of emails)
    await env.DATA_QUEUE.send({ alertEmailId: email.id });
}

export async function processAlertRun(sql: Sql, env: Env, id: string) {
  const started = Date.now(),
    token = crypto.randomUUID();
  const [run] = await sql<{
    id: string;
    rule_id: string;
    revision: number;
    scheduled_at: string;
    attempts: number;
  }>`UPDATE alert_runs SET state='running',error=NULL,finished_at=NULL,lease_token=${token},lease_until=now()+interval '5 minutes',attempts=attempts+1
    WHERE id=${id} AND state='queued' AND attempts<3 RETURNING *`;
  if (!run) return;
  try {
    const [rule] =
      await sql<AlertRule>`SELECT * FROM alert_rules WHERE id=${run.rule_id} AND state='active' AND revision=${run.revision}`;
    if (!rule)
      throw new DataError(
        "ALERT_CANCELLED",
        "This alert is no longer active.",
        409,
      );
    const p = await dashboardPrincipal(
      sql,
      rule.org_id,
      rule.user_id,
      rule.workspace_id,
    );
    await principal(sql, p);
    if (!env.SOURCE_GATEWAY?.alertRead) throw new Error("SOURCE_UNAVAILABLE");
    const result = await env.SOURCE_GATEWAY.alertRead({
      orgId: rule.org_id,
      workspaceId: rule.workspace_id,
      userId: rule.user_id,
      config: rule.config,
      at: new Date(run.scheduled_at).toISOString(),
      runId: id,
      leaseToken: token,
    });
    const refreshed = await dashboardPrincipal(
      sql,
      rule.org_id,
      rule.user_id,
      rule.workspace_id,
    );
    await principal(sql, refreshed);
    requireAccounts(refreshed, [
      { source: rule.config.source, account_id: rule.config.account_id },
    ]);
    const [finished] = await sql<{
      ok: boolean;
    }>`SELECT finish_alert_run(${id}::uuid,${token}::uuid,${JSON.stringify(result.result)}::jsonb,${result.source_calls}::integer,${Date.now() - started}::integer) AS ok`;
    if (!finished?.ok)
      await sql`UPDATE alert_runs SET state='cancelled',finished_at=now(),lease_token=NULL WHERE id=${id} AND lease_token=${token}`;
  } catch (error) {
    const permanent =
      error instanceof DataError && [401, 403, 404, 409].includes(error.status);
    const message =
      error instanceof DataError
        ? error.message
        : "The source could not be checked. Verify the connection; automatic retries are limited.";
    await sql`UPDATE alert_runs SET state=${permanent ? "cancelled" : run.attempts >= 3 ? "failed" : "queued"},error=${message},duration_ms=${Date.now() - started},finished_at=now(),dispatched_at=now(),lease_token=NULL,lease_until=NULL WHERE id=${id} AND lease_token=${token}`;
  }
}

export async function processAlertEmail(
  sql: Sql,
  env: Env,
  id: string,
  send: typeof fetch = fetch,
) {
  const token = crypto.randomUUID();
  const [incident] = await sql<{
    rule_id: string;
    kind: string;
    evidence: { config: AlertConfig; revision: number; result: AlertResult };
    email_attempts: number;
  }>`UPDATE alert_incidents SET email_state='sending',email_lease_token=${token},email_lease_until=now()+interval '2 minutes',email_attempts=email_attempts+1
    WHERE id=${id} AND email_state='pending' AND email_retry_at<=now() AND email_attempts<5 RETURNING *`;
  if (!incident) return;
  try {
    const [rule] =
      await sql<AlertRule>`SELECT * FROM alert_rules WHERE id=${incident.rule_id} AND state='active' AND (revision=${incident.evidence.revision} OR config-'name'=${JSON.stringify(incident.evidence.config)}::jsonb-'name')`;
    if (!rule)
      throw new DataError("ALERT_CANCELLED", "Alert delivery cancelled.", 409);
    const p = await dashboardPrincipal(
      sql,
      rule.org_id,
      rule.user_id,
      rule.workspace_id,
    );
    await principal(sql, p);
    requireAccounts(p, [
      { source: rule.config.source, account_id: rule.config.account_id },
    ]);
    if (!alertEmailEnabled(env) || !env.DATA_INTERNAL_SECRET || !env.APP_BASE_URL)
      throw new Error("EMAIL_UNAVAILABLE");
    const authorization = await dashboardToken(
      rule.org_id,
      rule.user_id,
      env.DATA_INTERNAL_SECRET,
      rule.workspace_id,
    );
    const response = await send(
      `${env.APP_BASE_URL.replace(/\/+$/, "")}/api/internal/alert-email`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authorization}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id, lease_token: token }),
        signal: AbortSignal.timeout(30000),
        redirect: "manual",
      },
    );
    if (!response.ok) {
      console.error("Alert email endpoint rejected delivery", {
        status: response.status,
        incidentId: id,
      });
      throw new Error(`EMAIL_ENDPOINT_${response.status}`);
    }
    const receipt = (await response.json()) as { id?: string };
    if (!receipt.id) throw new Error("EMAIL_RECEIPT_MISSING");
    await sql`WITH sent AS (UPDATE alert_incidents SET email_state='accepted',provider_id=${receipt.id},email_error=NULL,email_lease_token=NULL,email_lease_until=NULL WHERE id=${id} AND email_lease_token=${token} RETURNING id)
      INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,after_state,outcome)
      SELECT ${rule.org_id}::uuid,${rule.workspace_id}::uuid,${rule.user_id}::uuid,'alert_scheduler','alert.email_accepted',${rule.id},${rule.config.source},${rule.config.account_id},jsonb_build_object('incident_id',id),'succeeded' FROM sent`;
  } catch (error) {
    console.error("Alert email delivery failed", {
      incidentId: id,
      reason: error instanceof Error ? error.message.slice(0, 160) : "unknown",
    });
    const cancel =
      error instanceof DataError && [401, 403, 404, 409].includes(error.status);
    await sql`UPDATE alert_incidents SET email_state=${cancel ? "cancelled" : incident.email_attempts >= 5 ? "failed" : "pending"},email_retry_at=now()+interval '10 minutes',email_error=${cancel ? "Delivery no longer authorized." : "Email not confirmed by the provider."},email_lease_token=NULL,email_lease_until=NULL WHERE id=${id} AND email_lease_token=${token}`;
  }
}

export async function requireRecipients(sql: Sql, p: Pick<Principal, "orgId" | "workspaceId">, config: AlertConfig) {
  if (!config.recipients?.length) return;
  const members = new Set((await workspaceRecipients(sql as unknown as Parameters<typeof workspaceRecipients>[0], p.orgId, p.workspaceId)).map((m) => m.email));
  const outside = config.recipients.filter((email) => !members.has(email));
  if (outside.length)
    throw new DataError(
      "RECIPIENT_NOT_MEMBER",
      `Only members of this workspace receive its alerts: ${outside.join(", ")} ${outside.length > 1 ? "are" : "is"} not one. Invite them to the workspace first, or leave them out.`,
      422,
    );
}
