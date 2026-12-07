import { DataError } from "@get-mcp-ads/data";
import {
  alertLevel,
  type MetricAlertConfig as AlertConfig,
  type Window,
} from "@get-mcp-ads/data/alerts";
import { NATIVE_ALERT_FIELDS } from "@get-mcp-ads/data/catalog";
import { finiteNumber } from "@get-mcp-ads/data/meta-values";
import type { AlertSourceCall } from "./alert-sources";
import { redditDays } from "./sources/reddit_ads/window";
type Row = Record<string, any>;
const fields = NATIVE_ALERT_FIELDS.reddit_ads.metrics;
const fail = (message: string): never => {
  throw new DataError("INVALID_ALERT_REPORT", message, 502);
};
const id = (v: unknown) =>
  typeof v === "string" && /^[\w.-]{1,128}$/.test(v) && !v.includes("..")
    ? v
    : fail("Reddit omitted a safe string ID.");
export function redditAlertValue(key: string, row: Row) {
  const f = fields[key];
  const value = (k: string) => finiteNumber(row[k.toLowerCase()] ?? row[k]);
  if (f.type !== "calculated") return value(f.apiField);
  const [a, b] = (f.requiredFields ?? []).map(value);
  if (a === null || a === undefined) return null;
  if (key === "spend") return a / 1e6;
  if (["impressions", "clicks"].includes(key)) return a;
  if (b === null || b === undefined || b <= 0) return null;
  return (a / b) * (key === "ctr" ? 100 : key === "cpm" ? 1e-3 : 1e-6);
}
export async function createRedditAlertReader(
  call: AlertSourceCall,
  c: AlertConfig,
) {
  const base = { adAccountId: c.account_id },
    account = (await call("reddit_health_check", base)).account,
    level = alertLevel(c);
  if (
    id(account?.id) !== c.account_id ||
    !/^[A-Z]{3}$/.test(account.currency ?? "")
  )
    return fail("Reddit account scope/currency mismatch.");
  async function pages(tool: string, args: Row, report = false) {
    const out: Row[] = [],
      seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const b = await call(tool, {
        ...base,
        ...args,
        limit: 100,
        ...(cursor ? { cursor } : {}),
      });
      const list = report ? b.rows : b.data;
      if (
        !Array.isArray(list) ||
        typeof b.truncated !== "boolean" ||
        b.truncated !== Boolean(b.next_cursor) ||
        !(b.next_cursor === null || typeof b.next_cursor === "string")
      )
        return fail("Reddit pagination is incomplete.");
      out.push(...list);
      if (out.length > 1000)
        return fail(
          "Reddit report/inventory exceeds 1,000 rows. Narrow the scope.",
        );
      cursor = b.next_cursor ?? undefined;
      if (cursor && (seen.has(cursor) || !list.length))
        return fail("Reddit returned a repeated/empty cursor.");
      if (cursor) seen.add(cursor);
    } while (cursor);
    return out;
  }
  const campaigns =
      level === "account" ? [] : await pages("reddit_get_campaigns", {}),
    groups = ["ad_group", "ad"].includes(level)
      ? await pages("reddit_get_ad_groups", {})
      : [],
    ads = level === "ad" ? await pages("reddit_get_ads", {}) : [];
  for (const list of [campaigns, groups, ads]) {
    if (new Set(list.map((r) => id(r.id))).size !== list.length)
      return fail("Reddit returned duplicate entities.");
    if (list.some((r) => r.ad_account_id !== c.account_id))
      return fail("Reddit inventory belongs to another account.");
  }
  const source =
    level === "account"
      ? [account]
      : level === "campaign"
        ? campaigns
        : level === "ad_group"
          ? groups
          : ads;
  const entities = new Map<string, Row>();
  const active = (e: Row) => {
    if (
      !["ACTIVE", "PAUSED", "ARCHIVED", "DELETED"].includes(e.configured_status)
    )
      return fail("Reddit configured status is unknown.");
    return e.configured_status === "ACTIVE";
  };
  for (const e of source) {
    const group =
        level === "ad"
          ? groups.find((g) => g.id === e.ad_group_id)
          : level === "ad_group"
            ? e
            : undefined,
      campaign =
        level === "campaign"
          ? e
          : level === "account"
            ? undefined
            : campaigns.find((p) => p.id === group?.campaign_id);
    if (level !== "account" && (!campaign || (level === "ad" && !group)))
      return fail("Reddit parent membership is incomplete.");
    if (
      (c.campaign_id && campaign?.id !== c.campaign_id) ||
      (c.ad_group_id && group?.id !== c.ad_group_id) ||
      (c.ad_id && e.id !== c.ad_id)
    )
      continue;
    if (
      c.scope === "all_active" &&
      [e, campaign, group].filter(Boolean).some((p) => !active(p))
    )
      continue;
    entities.set(e.id, { ...e, _campaign: campaign, _group: group });
  }
  if (c.scope !== "all_active" && level !== "account" && !entities.size)
    return fail("Reddit entity is unavailable in the requested scope.");
  return {
    metadata: { currency: account.currency as string, timezone: "UTC" },
    read: async (w: Window) => {
      if (!entities.size)
        return { data: [], reporting_context: { pagination_exhausted: true } };
      const f = fields[c.metric],
        entityField =
          level === "account" ? undefined : level.toUpperCase() + "_ID";
      const columns = [
        ...new Set([
          "SPEND",
          ...(entityField ? [entityField] : []),
          ...(f.type === "calculated" ? f.requiredFields! : [f.apiField]),
        ]),
      ];
      const filter = c.ad_id
        ? `ad:id==${c.ad_id}`
        : c.ad_group_id
          ? `ad_group:id==${c.ad_group_id}`
          : c.campaign_id
            ? `campaign:id==${c.campaign_id}`
            : undefined;
      const days = redditDays(w.since, w.until, [
        ...(entityField ? [entityField] : []),
        ...(c.breakdowns ?? []),
      ]);
      const raw = days.keep(await pages(
        "reddit_get_insights",
        {
          startsAt: days.startsAt,
          endsAt: days.endsAt,
          fields: columns,
          breakdowns: days.breakdowns,
          ...(filter ? { filter } : {}),
        },
        true,
      ));
      const data: Row[] = [],
        seen = new Set<string>();
      for (const r of raw) {
        if (r.account_id !== undefined && r.account_id !== c.account_id)
          return fail("Reddit report belongs to another account.");
        const entityId = entityField
          ? id(r[entityField.toLowerCase()] ?? r[entityField])
          : c.account_id;
        const e = entities.get(entityId);
        if (!e) {
          if (!source.some((p) => p.id === entityId))
            return fail("Reddit returned an unknown entity.");
          if (c.scope === "all_active") continue;
          return fail(
            "Reddit report includes an entity outside the selected scope.",
          );
        }
        const dims: Row = {};
        for (const key of c.breakdowns ?? []) {
          const v = Object.hasOwn(r, key.toLowerCase())
            ? r[key.toLowerCase()]
            : r[key];
          if (
            v === undefined ||
            (v !== null && !["string", "number"].includes(typeof v))
          )
            return fail("Reddit omitted a requested breakdown.");
          dims[key] = v;
        }
        const key = JSON.stringify([
          entityId,
          ...(c.breakdowns ?? []).map((k) => dims[k]),
        ]);
        if (seen.has(key))
          return fail("Reddit returned duplicate period totals.");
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
          ...dims,
          spend: redditAlertValue("spend", r),
          _alert_value: redditAlertValue(c.metric, r),
        });
      }
      return { data, reporting_context: { pagination_exhausted: true } };
    },
  };
}
