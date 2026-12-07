import { DataError } from "@get-mcp-ads/data";
import {
  alertLevel,
  SNAP_ALERT_BREAKDOWNS,
  type MetricAlertConfig as AlertConfig,
  type Window,
} from "@get-mcp-ads/data/alerts";
import { NATIVE_ALERT_FIELDS } from "@get-mcp-ads/data/catalog";
import { finiteNumber } from "@get-mcp-ads/data/meta-values";
import { snapMidnight } from "./sources/snapchat_ads/report";
import type { AlertSourceCall } from "./alert-sources";
type Row = Record<string, any>;
const fields = NATIVE_ALERT_FIELDS.snapchat_ads.metrics;
const fail = (message: string): never => {
  throw new DataError("INVALID_ALERT_REPORT", message, 502);
};
const id = (v: unknown) =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
    ? v
    : fail("Snapchat omitted a valid entity UUID.");
const success = (b: Row) => {
  if (String(b?.request_status).toUpperCase() !== "SUCCESS")
    return fail("Snapchat request was not complete.");
};
export function snapAlertValue(key: string, row: Row): number | null {
  const f = fields[key];
  if (f.type !== "calculated") {
    const n = finiteNumber(row[f.apiField]);
    return n === null ? null : f.format === "currency" ? n / 1e6 : n;
  }
  const [a, b] = (f.requiredFields ?? []).map((k) => snapAlertValue(k, row));
  return a !== null && a !== undefined && b !== null && b !== undefined && b > 0
    ? (a / b) * (key === "cpm" ? 1000 : f.format === "percentage" ? 100 : 1)
    : null;
}
export async function createSnapAlertReader(
  call: AlertSourceCall,
  c: AlertConfig,
) {
  const base = { adAccountId: c.account_id },
    account = await call("snapchat_health_check", base),
    level = alertLevel(c);
  if (
    id(account.id) !== c.account_id ||
    !/^[A-Z]{3}$/.test(account.currency ?? "")
  )
    return fail("Snapchat account scope/currency mismatch.");
  if (typeof account.timezone !== "string")
    return fail("Snapchat account timezone is missing.");
  new Intl.DateTimeFormat("en", { timeZone: account.timezone }).format();
  async function inventory(kind: string) {
    const list: Row[] = [],
      seen = new Set<string>();
    let cursor: string | undefined;
    const plural = kind + "s";
    do {
      const b = await call("snapchat_get_" + plural, {
        ...base,
        limit: 1000,
        ...(cursor ? { cursor } : {}),
      });
      success(b);
      if (!Array.isArray(b[plural]) || !b.paging)
        return fail("Snapchat inventory pagination is incomplete.");
      for (const wrapper of b[plural]) {
        if (
          String(wrapper.sub_request_status).toUpperCase() !== "SUCCESS" ||
          !wrapper[kind]
        )
          return fail("Snapchat returned a partial inventory.");
        id(wrapper[kind].id);
        list.push(wrapper[kind]);
      }
      if (list.length > 1000)
        return fail("Snapchat inventory exceeds 1,000 entities.");
      if (b.paging.next_link) {
        const url = new URL(b.paging.next_link);
        if (
          url.origin !== "https://adsapi.snapchat.com" ||
          url.pathname !== `/v1/adaccounts/${c.account_id}/${plural}` ||
          url.username ||
          url.password ||
          url.hash
        )
          return fail("Snapchat pagination scope mismatch.");
        cursor = url.searchParams.get("cursor") ?? undefined;
        if (!cursor) return fail("Snapchat omitted a cursor.");
      } else cursor = undefined;
      if (cursor && (seen.has(cursor) || !b[plural].length))
        return fail("Snapchat inventory cursor did not advance.");
      if (cursor) seen.add(cursor);
    } while (cursor);
    if (new Set(list.map((r) => r.id)).size !== list.length)
      return fail("Snapchat inventory has duplicate IDs.");
    return list;
  }
  const directAccount =
    level === "account" && c.metric === "spend" && !c.breakdowns?.length;
  const campaigns = directAccount ? [] : await inventory("campaign"),
    groups = ["ad_group", "ad"].includes(level)
      ? await inventory("adsquad")
      : [],
    ads = level === "ad" ? await inventory("ad") : [];
  if (campaigns.some((p) => p.ad_account_id !== c.account_id))
    return fail("Snapchat campaign belongs to another account.");
  const raw = directAccount
      ? [account]
      : level === "account" || level === "campaign"
        ? campaigns
        : level === "ad_group"
          ? groups
          : ads,
    entities = new Map<string, Row>();
  const active = (r: Row) => {
    if (!["ACTIVE", "PAUSED", "DELETED"].includes(r.status))
      return fail("Snapchat entity status is unknown.");
    return r.status === "ACTIVE";
  };
  for (const e of raw) {
    const group =
        level === "ad"
          ? groups.find((g) => g.id === e.ad_squad_id)
          : level === "ad_group"
            ? e
            : undefined,
      campaign = directAccount
        ? undefined
        : level === "account" || level === "campaign"
          ? e
          : campaigns.find((p) => p.id === group?.campaign_id);
    if (!directAccount && (!campaign || (level === "ad" && !group)))
      return fail("Snapchat parent membership is incomplete.");
    if (
      (c.campaign_id && campaign?.id !== c.campaign_id) ||
      (c.ad_group_id && group?.id !== c.ad_group_id) ||
      (c.ad_id && e.id !== c.ad_id)
    )
      continue;
    if (
      c.scope === "all_active" &&
      [e, campaign, group].filter(Boolean).some((p) => !active(p!))
    )
      continue;
    entities.set(e.id, { ...e, _campaign: campaign, _group: group });
  }
  if (c.scope !== "all_active" && level !== "account" && !entities.size)
    return fail("Snapchat entity is unavailable in the requested scope.");
  return {
    metadata: {
      currency: account.currency as string,
      timezone: account.timezone as string,
    },
    read: async (w: Window) => {
      if (!entities.size)
        return { data: [], reporting_context: { pagination_exhausted: true } };
      const f = fields[c.metric],
        columns = [
          ...new Set([
            "spend",
            ...(f.type === "calculated" ? f.requiredFields! : [f.apiField]),
          ]),
        ],
        dim = c.breakdowns?.[0],
        dimension = dim ? SNAP_ALERT_BREAKDOWNS[dim] : undefined;
      const breakdown = directAccount
        ? undefined
        : level === "ad_group"
          ? "adsquad"
          : level === "ad"
            ? "ad"
            : "campaign";
      const endDay = new Date(Date.parse(w.until) + 86400000)
          .toISOString()
          .slice(0, 10),
        endTime = snapMidnight(endDay, account.timezone);
      const body = await call("snapchat_get_insights", {
        ...base,
        level: "adaccounts",
        granularity: "TOTAL",
        startTime: snapMidnight(w.since, account.timezone),
        endTime,
        fields: columns,
        ...(breakdown ? { breakdown } : {}),
        ...(dimension ? { reportDimension: dimension.parameter } : {}),
      });
      const b = body.data;
      success(b);
      if (
        !Array.isArray(b.total_stats) ||
        b.total_stats.length !== 1 ||
        b.paging?.next_link ||
        b.split_results?.length
      )
        return fail("Snapchat totals are incomplete or split.");
      const wrapper = b.total_stats[0],
        root = wrapper.total_stat;
      if (
        String(wrapper.sub_request_status).toUpperCase() !== "SUCCESS" ||
        !root ||
        id(root.id) !== c.account_id ||
        root.granularity !== "TOTAL" ||
        root.paging?.next_link ||
        root.split_results?.length
      )
        return fail("Snapchat report scope or completeness mismatch.");
      if (
        c.period !== "today" &&
        root.finalized_data_end_time &&
        (!Number.isFinite(Date.parse(root.finalized_data_end_time)) ||
          Date.parse(root.finalized_data_end_time) < Date.parse(endTime))
      )
        throw new DataError(
          "SOURCE_DATA_PENDING",
          "Snapchat has not finalized delivery data for the full requested period. No alert decision was made.",
          503,
        );
      const reports = breakdown ? root.breakdown_stats?.[breakdown] : [root];
      if (!Array.isArray(reports) || reports.length > 1000)
        return fail("Snapchat entity breakdown is incomplete or oversized.");
      const data: Row[] = [],
        seen = new Set<string>();
      for (const report of reports) {
        const entityId = id(report.id);
        if (report.paging?.next_link || report.split_results?.length)
          return fail("Snapchat entity totals are incomplete or split.");
        if (report.granularity !== "TOTAL")
          return fail(
            "Snapchat returned a time series instead of period totals.",
          );
        const e = entities.get(entityId);
        if (!e) {
          if (!raw.some((r) => r.id === entityId))
            return fail("Snapchat returned an unknown entity.");
          continue;
        }
        const segments = dimension ? report.dimension_stats : [report.stats];
        if (
          !Array.isArray(segments) ||
          segments.some((r) => !r || typeof r !== "object")
        )
          return fail("Snapchat omitted requested dimension totals.");
        for (const r of segments) {
          const dv = dimension ? r[dimension.field] : undefined;
          if (
            dimension &&
            (dv === undefined ||
              (dv !== null && !["string", "number"].includes(typeof dv)))
          )
            return fail("Snapchat omitted the requested dimension value.");
          const key = JSON.stringify([entityId, dv]);
          if (seen.has(key)) return fail("Snapchat returned duplicate totals.");
          seen.add(key);
          data.push({
            account_id: c.account_id,
            account_name: account.name,
            campaign_id: e._campaign?.id,
            campaign_name: e._campaign?.name,
            ad_group_id: e._group?.id,
            ad_group_name: e._group?.name,
            ad_id: level === "ad" ? e.id : undefined,
            ad_name: level === "ad" ? e.name : undefined,
            ...(dim ? { [dim]: dv } : {}),
            _raw: r,
          });
          if (data.length > 1000)
            return fail("Snapchat report exceeds 1,000 entity/segment rows.");
        }
      }
      let output = data;
      if (level === "account" && !directAccount) {
        const totals = new Map<string, Row>();
        for (const row of data) {
          const key = JSON.stringify(dim ? row[dim] : null),
            old = totals.get(key);
          if (!old) {
            totals.set(key, {
              ...row,
              campaign_id: undefined,
              campaign_name: undefined,
              _raw: Object.fromEntries(
                columns.map((k) => [k, finiteNumber(row._raw[k])]),
              ),
            });
            continue;
          }
          for (const k of columns) {
            const n = finiteNumber(row._raw[k]);
            old._raw[k] =
              old._raw[k] === null || n === null ? null : old._raw[k] + n;
          }
        }
        output = [...totals.values()];
      }
      return {
        data: output.map(({ _raw, ...r }) => ({
          ...r,
          spend: snapAlertValue("spend", _raw),
          _alert_value: snapAlertValue(c.metric, _raw),
        })),
        reporting_context: { pagination_exhausted: true },
      };
    },
  };
}
