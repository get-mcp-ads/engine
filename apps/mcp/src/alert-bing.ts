import { BING_ALERT_TIMEZONES } from "./sources/bing_ads/reporting";
import type { AlertReportJobs } from "./alert-report-jobs";
import { DataError } from "@get-mcp-ads/data";
import {
  alertLevel,
  bingAlertColumns,
  bingAlertResource,
  type MetricAlertConfig as AlertConfig,
  type Window,
} from "@get-mcp-ads/data/alerts";
import { BING_REPORT_COLUMNS } from "./sources/bing_ads/catalog";
import type { AlertSourceCall } from "./alert-sources";
type Row = Record<string, any>;
const fail = (message: string): never => {
  throw new DataError("INVALID_ALERT_REPORT", message, 502);
};
export function bingAlertNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (
    typeof value !== "string" ||
    !/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?%?$/.test(value.trim())
  )
    return null;
  const n = Number(value.trim().replaceAll(",", "").replace(/%$/, ""));
  return Number.isFinite(n) ? n : null;
}
export function bingAlertValue(key: string, r: Row): number | null {
  const n = (field: string) => bingAlertNumber(r[field]);
  const alias = (
    {
      spend: "Spend",
      impressions: "Impressions",
      clicks: "Clicks",
      conversions: "Conversions",
    } as Record<string, string>
  )[key];
  if (alias) return n(alias);
  const ratios: Record<string, [string, string, number]> = {
    cpc: ["Spend", "Clicks", 1],
    cpm: ["Spend", "Impressions", 1000],
    cpa: ["Spend", "Conversions", 1],
    roas: ["Revenue", "Spend", 1],
    ctr: ["Clicks", "Impressions", 100],
  };
  if (!ratios[key]) return n(key);
  const [a, b, scale] = ratios[key];
  return n(a) !== null && n(b) !== null && n(b)! > 0
    ? (n(a)! / n(b)!) * scale
    : null;
}
export async function createBingAlertReader(
  call: AlertSourceCall,
  c: AlertConfig,
  sleep = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms)),
  jobs?: AlertReportJobs,
) {
  const base = { accountId: c.account_id };
  const health = await call("bing_health_check", base),
    account = health.Account;
  if (!account || String(account.Id) !== c.account_id)
    return fail("Microsoft account scope mismatch.");
  const reportTimeZone = Object.hasOwn(
    BING_ALERT_TIMEZONES,
    account.TimeZone ?? "",
  )
    ? (account.TimeZone as string)
    : "PacificTimeUSCanadaTijuana";
  const level = alertLevel(c),
    reportType = bingAlertResource(c)!;
  const available =
    BING_REPORT_COLUMNS.reports[
      reportType as keyof typeof BING_REPORT_COLUMNS.reports
    ]?.columns;
  if (!available) return fail("Microsoft alert report is unavailable.");
  const columns = [
    ...new Set([
      ...bingAlertColumns(c),
      ...[
        "CurrencyCode",
        ...(c.scope === "all_active"
          ? ["AccountStatus", "CampaignStatus", "AdGroupStatus", "AdStatus"]
          : []),
      ].filter(
        (k) =>
          available.includes(k) &&
          (!k.startsWith("AdGroup") || ["ad_group", "ad"].includes(level)) &&
          (k !== "AdStatus" || level === "ad") &&
          (k !== "CampaignStatus" || level !== "account"),
      ),
    ]),
  ];
  const groups = new Map<string, Row>();
  let campaigns: Row[] | undefined;
  async function groupStatus(r: Row) {
    if (r.AdGroupStatus) return r.AdGroupStatus;
    if (!campaigns) {
      campaigns = [];
      for (const campaignType of [
        "Search",
        "Shopping",
        "Audience",
        "PerformanceMax",
        "Hotel",
      ]) {
        const body = await call("bing_get_campaigns", {
          ...base,
          campaignType,
        });
        if (!Array.isArray(body.Campaigns))
          return fail("Microsoft campaign membership is incomplete.");
        campaigns.push(
          ...body.Campaigns.map((e: Row) => ({ ...e, _type: campaignType })),
        );
      }
    }
    const campaign = campaigns.find((e) => String(e.Id) === r.CampaignId);
    if (!campaign) return fail("Microsoft group parent is unavailable.");
    if (!groups.has(r.CampaignId)) {
      const body = await call("bing_get_ad_groups", {
        ...base,
        campaignId: r.CampaignId,
        campaignType: campaign._type,
      });
      if (!Array.isArray(body.AdGroups))
        return fail("Microsoft group membership is incomplete.");
      groups.set(r.CampaignId, body);
    }
    return groups
      .get(r.CampaignId)!
      .AdGroups.find((e: Row) => String(e.Id) === r.AdGroupId)?.Status;
  }
  return {
    metadata: {
      currency: account.CurrencyCode,
      timezone: BING_ALERT_TIMEZONES[reportTimeZone],
    },
    read: async (w: Window) => {
      const args = {
        ...base,
        reportType,
        columns,
        since: w.since,
        until: w.until,
        aggregation: "Summary",
        reportTimeZone,
        returnOnlyCompleteData: c.period !== "today",
        ...(c.campaign_id ? { campaignId: c.campaign_id } : {}),
      };
      const jobKey = JSON.stringify(args);
      let receipt = await jobs?.get(jobKey);
      if (!receipt) {
        const submitted = await call("bing_get_insights", args);
        if (
          submitted.status !== "Submitted" ||
          typeof submitted.receipt !== "string"
        )
          return fail("Microsoft did not acknowledge the reporting job.");
        receipt = submitted.receipt as string;
        await jobs?.put(jobKey, receipt);
      }
      let body: Row = {};
      for (let attempt = 0; attempt < 8; attempt++) {
        if (attempt) await sleep(Math.min(attempt * 2000, 12000));
        body = await call("bing_get_report", { ...base, receipt });
        if (body.status !== "Pending") break;
      }
      if (body.status !== "Success")
        return fail(
          "Microsoft report is pending or failed; no alert or recovery was evaluated. The scheduler will retry.",
        );
      if (
        !Array.isArray(body.rows) ||
        body.truncated === true ||
        body.rowCount !== body.rows.length ||
        body.rows.length > 1000
      )
        return fail(
          "Microsoft report is incomplete or exceeds 1,000 rows. Narrow the campaign scope.",
        );
      const rows: Row[] = [];
      const headerNames = new Map(
        [...available, "AccountId", "AccountNumber"].map((k) => [
          k.toLowerCase(),
          k,
        ]),
      );
      for (const raw of body.rows) {
        const r = Object.fromEntries(
          Object.entries(raw).map(([k, v]) => [
            headerNames.get(k.replaceAll(" ", "").toLowerCase()) ?? k,
            v,
          ]),
        );
        if (Object.keys(r).length !== Object.keys(raw).length)
          return fail("Microsoft returned ambiguous duplicate headers.");
        if (columns.some((k) => !Object.hasOwn(r, k)))
          return fail("Microsoft omitted a requested report column.");
        if (
          !Object.hasOwn(
            r,
            reportType === "ProductDimensionPerformanceReportRequest"
              ? "AccountNumber"
              : "AccountId",
          )
        )
          return fail("Microsoft omitted the report account identity.");
        if (r.AccountId !== undefined && String(r.AccountId) !== c.account_id)
          return fail("Microsoft report account scope mismatch.");
        if (
          r.AccountNumber !== undefined &&
          String(r.AccountNumber) !== String(account.Number)
        )
          return fail("Microsoft product report account number mismatch.");
        if (
          r.CurrencyCode !== undefined &&
          r.CurrencyCode !== account.CurrencyCode
        )
          return fail("Microsoft report currency mismatch.");
        for (const key of ["CampaignId", "AdGroupId", "AdId"])
          if (
            r[key] !== undefined &&
            (typeof r[key] !== "string" || !/^\d+$/.test(r[key]))
          )
            return fail("Microsoft report entity ID is invalid.");
        if (
          (c.campaign_id && r.CampaignId !== c.campaign_id) ||
          (c.ad_group_id && r.AdGroupId !== c.ad_group_id) ||
          (c.ad_id && r.AdId !== c.ad_id)
        )
          continue;
        if (
          (c.catalog_filters ?? []).some(
            (f) => !f.values.includes(String(r[f.field])),
          )
        )
          continue;
        if (c.scope === "all_active") {
          const statuses = [
            r.AccountStatus,
            r.CampaignStatus,
            ...(["ad_group", "ad"].includes(level)
              ? [await groupStatus(r)]
              : []),
            ...(level === "ad" ? [r.AdStatus] : []),
          ];
          if (
            statuses.some(
              (s) =>
                ![
                  "Active",
                  "Paused",
                  "Deleted",
                  "Suspended",
                  "Inactive",
                  "Pending",
                  "Draft",
                  "Expired",
                  "Canceled",
                  "Cancelled",
                ].includes(s),
            )
          )
            return fail("Microsoft active membership is unknown.");
          if (statuses.some((s) => s !== "Active")) continue;
        }
        rows.push({
          ...Object.fromEntries((c.breakdowns ?? []).map((k) => [k, r[k]])),
          account_id: c.account_id,
          account_name: account.Name,
          campaign_id: r.CampaignId,
          ad_group_id: r.AdGroupId,
          ad_id: r.AdId,
          spend: bingAlertValue("spend", r),
          _alert_value: bingAlertValue(c.metric, r),
        });
      }
      return { data: rows, reporting_context: { pagination_exhausted: true } };
    },
  };
}
