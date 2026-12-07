import { DataError } from "@get-mcp-ads/data";
import {
  alertLevel,
  type MetricAlertConfig as AlertConfig,
  type Window,
} from "@get-mcp-ads/data/alerts";
import { finiteNumber } from "@get-mcp-ads/data/meta-values";
import {
  APPLE_ADDITIVE_METRICS,
  APPLE_ALERT_RATIOS,
} from "./sources/apple_ads/alert-catalog";
import type { AlertSourceCall } from "./alert-sources";
type Row = Record<string, any>;
const fail = (message: string): never => {
  throw new DataError("INVALID_ALERT_REPORT", message, 502);
};
const id = (v: unknown) => {
  if (typeof v === "number" && !Number.isSafeInteger(v))
    return fail("Apple returned an unsafe entity ID.");
  const s = String(v ?? "");
  return /^\d+$/.test(s) ? s : fail("Apple omitted a valid entity ID.");
};
export function appleAdId(v: unknown, campaign: string, group: string) {
  return String(v) === "-1" ? `default_ad_${id(campaign)}_${id(group)}` : id(v);
}
export function appleMetrics(
  raw: Row,
  currency: string,
): Record<string, number | null> {
  const result: Record<string, number | null> = {};
  const money = raw.localSpend;
  if (money && money.currency !== currency)
    return fail("Apple report currency differs from the account.");
  result.localSpend = finiteNumber(money?.amount);
  for (const key of APPLE_ADDITIVE_METRICS)
    result[key] = finiteNumber(raw[key]);
  return result;
}
export function appleAlertValue(
  key: string,
  m: Record<string, number | null>,
): number | null {
  if (key === "spend") return m.localSpend ?? null;
  const ratio = APPLE_ALERT_RATIOS[key];
  if (!ratio) return m[key] ?? null;
  const [a, b, scale] = ratio;
  return m[a] !== null &&
    m[a] !== undefined &&
    m[b] !== null &&
    m[b] !== undefined &&
    m[b]! > 0
    ? (m[a]! / m[b]!) * scale
    : null;
}
export async function createAppleAlertReader(
  call: AlertSourceCall,
  c: AlertConfig,
) {
  const base = { adAccountId: c.account_id };
  const account = (await call("apple_ads_get_account", base)).result;
  if (
    id(account?.id) !== c.account_id ||
    !/^[A-Z]{3}$/.test(account.currency ?? "")
  )
    return fail("Apple account scope/currency mismatch.");
  try {
    new Intl.DateTimeFormat("en", { timeZone: account.timezone }).format();
  } catch {
    return fail("Apple account timezone is unavailable.");
  }
  if (typeof account.timezone !== "string")
    return fail("Apple account timezone is unavailable.");
  async function pages(
    name: string,
    args: Row,
    report = false,
  ): Promise<Row[]> {
    const rows: Row[] = [];
    let offset = 0,
      expected: number | undefined;
    while (true) {
      const body = await call(name, { ...base, ...args, offset, limit: 1000 });
      const p = body.pagination;
      const emptyReport =
        report &&
        body.result &&
        body.result.rows === undefined &&
        p?.offset === 0 &&
        p?.pageSize === 0 &&
        p?.totalCount === 0;
      const list = emptyReport ? [] : report ? body.result?.rows : body.result;
      if (
        !Array.isArray(list) ||
        !p ||
        p.offset !== offset ||
        !Number.isSafeInteger(p.totalCount) ||
        p.totalCount < 0 ||
        p.pageSize !== list.length
      )
        return fail("Apple pagination is incomplete.");
      if (expected !== undefined && expected !== p.totalCount)
        return fail("Apple report changed during pagination.");
      expected = p.totalCount;
      rows.push(...list);
      offset += list.length;
      if (rows.length > 1000 || expected! > 1000)
        return fail("Apple report exceeds 1,000 rows. Narrow the alert scope.");
      if (offset === expected) return rows;
      if (offset > expected! || !list.length)
        return fail("Apple pagination did not advance.");
    }
  }
  let campaigns: Row[];
  if (c.campaign_id)
    campaigns = [
      await call("apple_ads_get_campaign", {
        ...base,
        campaignId: c.campaign_id,
      }),
    ];
  else campaigns = await pages("apple_ads_get_campaigns", {});
  const seen = new Set<string>();
  for (const p of campaigns) {
    const key = id(p.id);
    if (
      seen.has(key) ||
      id(p.adAccountId) !== c.account_id ||
      (c.campaign_id && key !== c.campaign_id)
    )
      return fail("Apple campaign membership is inconsistent.");
    seen.add(key);
  }
  const active = (e: Row) => {
    if (!["ENABLED", "PAUSED", "DELETED"].includes(e.status))
      return fail("Apple entity status is unknown.");
    return e.status === "ENABLED" && !e.deleted;
  };
  if (c.scope === "all_active") campaigns = campaigns.filter(active);
  const level = alertLevel(c),
    groups: Row[] = [];
  if (level === "ad")
    for (const p of campaigns) {
      const list = await pages("apple_ads_get_adgroups", {
        campaignId: id(p.id),
      });
      for (const g of list) {
        if (id(g.campaignId) !== id(p.id))
          return fail("Apple group belongs to a different campaign.");
        id(g.id);
        groups.push(g);
      }
      if (groups.length > 1000)
        return fail("Apple inventory exceeds 1,000 groups.");
    }
  return {
    metadata: {
      currency: account.currency as string,
      timezone: account.timezone as string,
    },
    read: async (w: Window) => {
      const rows: Row[] = [];
      const reportLevel =
        level === "account" || level === "campaign"
          ? "campaigns"
          : level === "ad_group"
            ? "adgroups"
            : "ads";
      for (
        let i = 0;
        i < campaigns.length;
        i += reportLevel === "campaigns" ? 20 : 1
      ) {
        const batch = campaigns.slice(
          i,
          i + (reportLevel === "campaigns" ? 20 : 1),
        );
        const report = await pages(
          "apple_ads_get_report",
          {
            campaignIds: batch.map((p) => id(p.id)),
            level: reportLevel,
            startDate: w.since,
            endDate: w.until,
            timeZone: "ORTZ",
            ...(c.breakdowns?.length ? { groupBy: c.breakdowns } : {}),
          },
          true,
        );
        for (const raw of report) {
          const m = raw.metadata;
          if (!m || !raw.totalMetrics || raw.granularMetrics?.length)
            return fail("Apple omitted period totals or entity metadata.");
          if (id(m.adAccountId) !== c.account_id)
            return fail("Apple report includes a foreign account.");
          const campaignId =
            reportLevel === "campaigns" ? id(m.id) : id(m.campaignId);
          const campaign = batch.find((p) => id(p.id) === campaignId);
          if (!campaign)
            return fail("Apple report is outside the requested campaigns.");
          let groupId: string | undefined, adId: string | undefined;
          if (level === "ad_group") groupId = id(m.id);
          if (level === "ad") {
            groupId = id(m.adGroupId);
            adId = appleAdId(m.id, campaignId, groupId);
            const group = groups.find(
              (g) => id(g.id) === groupId && id(g.campaignId) === campaignId,
            );
            if (!group)
              return fail("Apple ad parent membership is incomplete.");
            if (c.scope === "all_active" && !active(group)) continue;
          }
          if (
            (c.ad_group_id && groupId !== c.ad_group_id) ||
            (c.ad_id && adId !== c.ad_id)
          )
            continue;
          if (c.scope === "all_active" && (!active(m) || !active(campaign)))
            continue;
          const breakdown: Row = {};
          for (const key of c.breakdowns ?? []) {
            if (
              m[key] === undefined ||
              (m[key] !== null && !["string", "number"].includes(typeof m[key]))
            )
              return fail("Apple omitted a requested breakdown.");
            breakdown[key] = m[key];
          }
          rows.push({
            account_id: c.account_id,
            account_name: account.name,
            campaign_id: campaignId,
            campaign_name: campaign.name,
            ad_group_id: groupId,
            ad_group_name: level === "ad_group" ? m.name : undefined,
            ad_id: adId,
            ad_name: level === "ad" ? m.name : undefined,
            ...breakdown,
            _metrics: appleMetrics(raw.totalMetrics, account.currency),
          });
          if (rows.length > 1000)
            return fail("Apple complete report exceeds 1,000 rows.");
        }
      }
      const identities = new Set<string>();
      for (const row of rows) {
        const k = JSON.stringify([
          row.campaign_id,
          row.ad_group_id,
          row.ad_id,
          ...(c.breakdowns ?? []).map((d) => row[d]),
        ]);
        if (identities.has(k))
          return fail("Apple returned duplicate entity/segment totals.");
        identities.add(k);
      }
      let output = rows;
      if (level === "account") {
        const aggregate = new Map<string, Row>();
        for (const row of rows) {
          const key = JSON.stringify((c.breakdowns ?? []).map((d) => row[d]));
          const prior = aggregate.get(key);
          if (!prior) {
            aggregate.set(key, {
              ...row,
              _metrics: { ...row._metrics },
              campaign_id: undefined,
              campaign_name: undefined,
            });
            continue;
          }
          for (const k of Object.keys(row._metrics))
            prior._metrics[k] =
              prior._metrics[k] === null || row._metrics[k] === null
                ? null
                : prior._metrics[k] + row._metrics[k];
        }
        output = [...aggregate.values()];
      }
      return {
        data: output.map(({ _metrics, ...row }) => ({
          ...row,
          spend: appleAlertValue("spend", _metrics),
          _alert_value: appleAlertValue(c.metric, _metrics),
        })),
        reporting_context: { pagination_exhausted: true },
      };
    },
  };
}
