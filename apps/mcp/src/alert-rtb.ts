import { DataError } from "@get-mcp-ads/data";
import {
  alertLevel,
  RTB_ALERT_ALIASES,
  RTB_CONVERSION_METRICS,
  type MetricAlertConfig as AlertConfig,
  type Window,
} from "@get-mcp-ads/data/alerts";
import { finiteNumber } from "@get-mcp-ads/data/meta-values";
import type { AlertSourceCall } from "./alert-sources";
type Row = Record<string, any>;
const fail = (message: string): never => {
  throw new DataError("INVALID_ALERT_REPORT", message, 502);
};
const id = (v: unknown) =>
  typeof v === "string" && /^[a-zA-Z0-9_]{1,128}$/.test(v)
    ? v
    : fail("RTB returned an invalid hash.");
export async function createRtbAlertReader(
  call: AlertSourceCall,
  c: AlertConfig,
) {
  const base = { advertiserId: c.account_id },
    account = await call("rtb_house_get_advertiser", base),
    level = alertLevel(c);
  if (
    id(account.hash) !== c.account_id ||
    !/^[A-Z]{3}$/.test(account.currency ?? "")
  )
    return fail("RTB account scope/currency mismatch.");
  if (
    RTB_CONVERSION_METRICS.includes(c.metric) &&
    !account.features?.countConvention?.RTB?.some(
      (v: Row) => v.value === c.count_convention,
    )
  )
    return fail(
      "RTB attribution convention is not enabled for this advertiser.",
    );
  const campaigns =
    level === "account" ? [] : await call("rtb_house_get_campaigns", base);
  if (
    !Array.isArray(campaigns) ||
    campaigns.length > 1000 ||
    new Set(campaigns.map((p) => id(p.hash))).size !== campaigns.length
  )
    return fail("RTB campaign inventory is incomplete.");
  if (c.campaign_id && !campaigns.some((p) => p.hash === c.campaign_id))
    return fail("RTB campaign does not belong to this advertiser.");
  const creatives =
    level === "ad"
      ? await call("rtb_house_get_creatives", {
          ...base,
          activeOnly: false,
          campaignIds: [c.campaign_id],
        })
      : [];
  if (
    !Array.isArray(creatives) ||
    creatives.length > 1000 ||
    new Set(creatives.map((p) => id(p.hash))).size !== creatives.length
  )
    return fail("RTB creative inventory is incomplete.");
  if (c.ad_id && !creatives.some((p) => p.hash === c.ad_id))
    return fail("RTB creative is unavailable in this campaign.");
  const active = (r: Row) => {
    if (!["ACTIVE", "PAUSED", "NEW", "READY"].includes(r.status))
      return fail("RTB active status is unknown.");
    return r.status === "ACTIVE";
  };
  const metric = RTB_ALERT_ALIASES[c.metric] ?? c.metric;
  return {
    metadata: { currency: account.currency as string, timezone: "UTC" },
    read: async (w: Window) => {
      if (
        c.scope === "all_active" &&
        (!active(account) ||
          !campaigns.some(
            (p) => (!c.campaign_id || p.hash === c.campaign_id) && active(p),
          ))
      )
        return { data: [], reporting_context: { pagination_exhausted: true } };
      const groupBy = [
        ...(level === "account"
          ? ["advertiser"]
          : level === "campaign"
            ? ["subcampaign"]
            : ["subcampaign", "creative"]),
        ...(c.breakdowns ?? []),
      ];
      const body = await call("rtb_house_get_insights", {
        ...base,
        dayFrom: w.since,
        dayTo: w.until,
        groupBy,
        metrics: [...new Set(["campaignCost", metric])],
        ...(RTB_CONVERSION_METRICS.includes(c.metric)
          ? { countConvention: c.count_convention }
          : {}),
        utcOffsetHours: 0,
        ...(c.campaign_id ? { campaignIds: [c.campaign_id] } : {}),
        limit: 1001,
      });
      if (
        body.advertiserId !== c.account_id ||
        body.currency !== account.currency ||
        body.utcOffsetHours !== 0 ||
        body.partial !== false ||
        body.truncated !== false ||
        body.unavailableMetrics?.length ||
        !Array.isArray(body.rows) ||
        body.totalRows !== body.rows.length ||
        body.rows.length > 1000
      )
        return fail("RTB returned partial, oversized or inconsistent metrics.");
      if (
        RTB_CONVERSION_METRICS.includes(c.metric) &&
        body.countConvention !== c.count_convention
      )
        return fail("RTB attribution differs from the selected convention.");
      const data: Row[] = [],
        seen = new Set<string>();
      for (const r of body.rows) {
        const campaign =
          level === "account"
            ? undefined
            : campaigns.find((p) => p.hash === id(r.subcampaignHash));
        if (
          (level !== "account" && !campaign) ||
          (c.campaign_id && campaign?.hash !== c.campaign_id)
        )
          return fail("RTB report is outside the selected campaign scope.");
        const creative =
          level === "ad"
            ? creatives.find((p) => p.hash === id(r.creative))
            : undefined;
        if (level === "ad" && !creative)
          return fail("RTB returned an unknown creative.");
        if (c.ad_id && creative?.hash !== c.ad_id) continue;
        if (
          c.scope === "all_active" &&
          (!active(account) ||
            !active(campaign) ||
            (creative && !active(creative)))
        )
          continue;
        const dims: Row = {};
        for (const k of c.breakdowns ?? []) {
          if (
            r[k] === undefined ||
            (r[k] !== null && !["string", "number"].includes(typeof r[k]))
          )
            return fail("RTB omitted a requested segment.");
          dims[k] = r[k];
        }
        const row = {
          account_id: c.account_id,
          account_name: account.name,
          campaign_id: campaign?.hash,
          campaign_name: campaign?.name,
          ad_id: creative?.hash,
          ad_name: r.creativeName ?? creative?.hash,
          ...dims,
          spend: finiteNumber(r.campaignCost),
          _alert_value: finiteNumber(r[metric]),
        };
        const key = JSON.stringify([
          row.campaign_id,
          row.ad_id,
          ...(c.breakdowns ?? []).map((k) => dims[k]),
        ]);
        if (seen.has(key)) return fail("RTB returned duplicate period totals.");
        seen.add(key);
        data.push(row);
      }
      return { data, reporting_context: { pagination_exhausted: true } };
    },
  };
}
