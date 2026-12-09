import { DataError } from "@get-mcp-ads/data";
import {
  alertLevel,
  alertEntityId,
  type MetricAlertConfig as AlertConfig,
  type Window,
} from "@get-mcp-ads/data/alerts";
import { NATIVE_ALERT_FIELDS } from "@get-mcp-ads/data/catalog";
import { finiteNumber } from "@get-mcp-ads/data/meta-values";
import type { AlertSourceCall } from "./alert-sources";
type Row = Record<string, any>;
const fields = NATIVE_ALERT_FIELDS.x_ads.metrics;
const fail = (message: string): never => {
  throw new DataError("INVALID_ALERT_REPORT", message, 502);
};
const id = (v: unknown) =>
  typeof v === "string" && /^[a-zA-Z0-9]{1,64}$/.test(v)
    ? v
    : fail("X omitted a valid string entity ID.");
function scalar(metrics: Row, key: string): number | null {
  const value = key.split(".").reduce((r, k) => r?.[k], metrics);
  if (Array.isArray(value))
    return value.length === 1
      ? finiteNumber(value[0])
      : fail("X returned multiple buckets for TOTAL.");
  return finiteNumber(value);
}
export function xAlertValue(
  key: string,
  values: Record<string, number | null>,
): number | null {
  const f = fields[key];
  if (f?.type !== "calculated") return values[key] ?? null;
  const [a, b] = (f.requiredFields ?? []).map((k) => values[k] ?? null);
  if (a === null || a === undefined) return null;
  if (key === "spend") return a / 1e6;
  if (b === null || b === undefined || b <= 0) return null;
  return (
    (a / b) * (f.format === "percentage" ? 100 : key === "cpm" ? 1e-3 : 1e-6)
  );
}
export async function createXAlertReader(
  call: AlertSourceCall,
  c: AlertConfig,
) {
  const base = { account_id: c.account_id };
  const selected = await call("x_ads_list_ads_accounts", {
    account_ids: c.account_id,
  });
  if (
    !Array.isArray(selected.data) ||
    selected.data.length !== 1 ||
    id(selected.data[0].id) !== c.account_id
  )
    return fail("X account scope mismatch.");
  const account = selected.data[0];
  async function inventory(tool: string, filters: Row = {}): Promise<Row[]> {
    const rows: Row[] = [],
      cursors = new Set<string>(),
      ids = new Set<string>();
    let cursor: string | undefined;
    do {
      const body = await call(tool, {
        ...base,
        count: 1000,
        ...filters,
        ...(cursor ? { cursor } : {}),
      });
      if (
        !Array.isArray(body.data) ||
        !(body.next_cursor === null || typeof body.next_cursor === "string")
      )
        return fail("X inventory pagination is incomplete.");
      for (const row of body.data) {
        if (ids.has(id(row.id))) return fail("X returned duplicate entities.");
        if (row.account_id !== undefined && row.account_id !== c.account_id)
          return fail("X returned a foreign account.");
        ids.add(row.id);
        rows.push(row);
      }
      if (rows.length > 1000)
        return fail("X inventory exceeds 1,000 entities; narrow the scope.");
      cursor = body.next_cursor || undefined;
      if (cursor && (cursors.has(cursor) || !body.data.length))
        return fail("X inventory cursor did not advance.");
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return rows;
  }
  const funding = await inventory("x_ads_list_funding_instruments");
  const currencies = [...new Set(funding.map((r) => r.currency))];
  if (currencies.length !== 1 || !/^[A-Z]{3}$/.test(currencies[0] ?? ""))
    return fail("X account currency is unavailable or ambiguous.");
  const currency = currencies[0] as string,
    level = alertLevel(c);
  const campaigns =
    level === "account"
      ? []
      : await inventory(
          "x_ads_list_campaigns",
          c.campaign_id ? { campaign_ids: c.campaign_id } : {},
        );
  const groups = ["ad_group", "ad"].includes(level)
    ? await inventory("x_ads_list_line_items", {
        ...(c.campaign_id ? { campaign_ids: c.campaign_id } : {}),
        ...(c.ad_group_id ? { line_item_ids: c.ad_group_id } : {}),
      })
    : [];
  const posts: Row[] = [];
  if (level === "ad")
    for (let i = 0; i < groups.length; i += 200) {
      posts.push(
        ...(await inventory("x_ads_list_promoted_posts", {
          line_item_ids: groups
            .slice(i, i + 200)
            .map((g) => id(g.id))
            .join(","),
          ...(c.ad_id ? { promoted_tweet_ids: c.ad_id } : {}),
        })),
      );
      if (posts.length > 1000)
        return fail("X ad inventory exceeds 1,000 entities.");
    }
  const raw =
    level === "account"
      ? [account]
      : level === "campaign"
        ? campaigns
        : level === "ad_group"
          ? groups
          : posts;
  const entities: Row[] = [];
  for (const e of raw) {
    const group =
      level === "ad"
        ? groups.find((g) => g.id === e.line_item_id)
        : level === "ad_group"
          ? e
          : undefined;
    const campaign =
      level === "campaign"
        ? e
        : level === "account"
          ? undefined
          : campaigns.find((p) => p.id === group?.campaign_id);
    if (level !== "account" && (!campaign || (level === "ad" && !group)))
      return fail(
        "X parent membership is incomplete. Narrow with campaign_id/ad_group_id.",
      );
    if (
      (c.campaign_id && campaign?.id !== c.campaign_id) ||
      (c.ad_group_id && group?.id !== c.ad_group_id)
    )
      continue;
    if (c.scope !== "all_active" && e.id !== alertEntityId(c)) continue;
    const chain = [e, campaign, group].filter(Boolean) as Row[];
    if (chain.some((r) => r.currency && r.currency !== currency))
      return fail("X entity currency differs from the account.");
    if (c.scope === "all_active") {
      if (
        chain.some(
          (r) =>
            !["ACTIVE", "PAUSED", "DELETED", "DRAFT"].includes(r.entity_status),
        )
      )
        return fail("X active status is unknown.");
      if (chain.some((r) => r.entity_status !== "ACTIVE" || r.deleted))
        continue;
    }
    entities.push({ ...e, _campaign: campaign, _group: group });
  }
  if (c.scope !== "all_active" && entities.length !== 1)
    return fail("X entity is unavailable or outside the selected parents.");
  return {
    metadata: { currency, timezone: "UTC" },
    read: async (w: Window) => {
      const f = fields[c.metric],
        keys = [
          ...new Set([
            "billed_charge_local_micro",
            ...(f.type === "calculated" ? f.requiredFields! : [f.apiField]),
          ]),
        ];
      const metric_groups = [
        ...new Set(keys.map((k) => fields[k].category)),
      ].join(",");
      const placements = c.breakdowns?.includes("placement")
        ? ["ALL_ON_TWITTER", "PUBLISHER_NETWORK"]
        : [c.x_placement ?? "ALL_ON_TWITTER"];
      const iso = (t: number) => new Date(t).toISOString().replace(".000Z", "Z");
      const finish = Date.parse(w.until) + 86400000;
      const chunks: [number, number][] = [];
      for (let start = Date.parse(w.since); start < finish; start += 7 * 86400000)
        chunks.push([start, Math.min(start + 7 * 86400000, finish)]);
      async function totals(
        entity: string,
        ids: string[],
        placement: string,
        [start, end]: [number, number],
      ) {
        const body = await call("x_ads_get_account_stats", {
          ...base,
          entity,
          entity_ids: ids.join(","),
          granularity: "TOTAL",
          metric_groups,
          placement,
          start_time: iso(start),
          end_time: iso(end),
        });
        if (
          !Array.isArray(body.data) ||
          body.data.length !== ids.length ||
          body.time_series_length !== 1 ||
          body.next_cursor
        )
          return fail("X returned an incomplete TOTAL report.");
        const out = new Map<string, Record<string, number | null>>();
        for (const r of body.data) {
          const entityId = id(r.id);
          if (
            !ids.includes(entityId) ||
            out.has(entityId) ||
            !Array.isArray(r.id_data) ||
            r.id_data.length !== 1 ||
            r.id_data[0].segment != null ||
            !r.id_data[0].metrics
          )
            return fail("X returned foreign, duplicate or segmented totals.");
          out.set(
            entityId,
            Object.fromEntries(
              keys.map((k) => [k, scalar(r.id_data[0].metrics, k)]),
            ),
          );
        }
        return out;
      }
      const rows: Row[] = [];
      const push = (
        e: Row,
        values: Record<string, number | null>,
        placement: string,
      ) =>
        rows.push({
          account_id: c.account_id,
          account_name: account.name,
          campaign_id: e._campaign?.id,
          campaign_name: e._campaign?.name,
          ad_group_id: e._group?.id,
          ad_group_name: e._group?.name,
          ad_id: level === "ad" ? e.id : undefined,
          ad_name:
            level === "ad" ? `Promoted post ${e.tweet_id ?? e.id}` : undefined,
          spend: xAlertValue("spend", values),
          _alert_value: xAlertValue(c.metric, values),
          ...(c.breakdowns?.length ? { placement } : {}),
        });
      if (level === "account") {
        const active: string[][] = [];
        for (const [start, end] of chunks) {
          const body = await call("x_ads_get_active_entities", {
            ...base,
            entity: "CAMPAIGN",
            start_time: iso(start),
            end_time: iso(end),
          });
          if (!Array.isArray(body.data))
            return fail("X active campaigns are unavailable.");
          const ids = [...new Set(body.data.map((r: Row) => id(r.entity_id)))];
          if (ids.length > 1000)
            return fail("X account has more than 1,000 active campaigns.");
          active.push(ids as string[]);
        }
        for (const placement of placements) {
          const sums: Record<string, number | null> = Object.fromEntries(
            keys.map((k) => [k, 0]),
          );
          for (let j = 0; j < chunks.length; j++)
            for (let i = 0; i < active[j].length; i += 20) {
              const got = await totals(
                "CAMPAIGN",
                active[j].slice(i, i + 20),
                placement,
                chunks[j],
              );
              for (const values of got.values())
                for (const k of keys) sums[k] = sums[k]! + (values[k] ?? 0);
            }
          push(entities[0], sums, placement);
        }
        return { data: rows, reporting_context: { pagination_exhausted: true } };
      }
      const entity = (
        { campaign: "CAMPAIGN", ad_group: "LINE_ITEM", ad: "PROMOTED_TWEET" } as Row
      )[level];
      for (let i = 0; i < entities.length; i += 20) {
        const batch = entities.slice(i, i + 20),
          ids = batch.map((e) => id(e.id));
        for (const placement of placements) {
          const sums = new Map(
            ids.map((e) => [
              e,
              Object.fromEntries(keys.map((k) => [k, 0 as number | null])),
            ]),
          );
          for (const chunk of chunks) {
            const got = await totals(entity, ids, placement, chunk);
            for (const [entityId, values] of got) {
              const target = sums.get(entityId)!;
              for (const key of keys)
                target[key] =
                  target[key] === null || values[key] === null
                    ? null
                    : target[key]! + values[key]!;
            }
          }
          for (const e of batch) push(e, sums.get(e.id)!, placement);
        }
      }
      if (rows.length > 1000)
        return fail("X report exceeds 1,000 entity/placement rows.");
      return { data: rows, reporting_context: { pagination_exhausted: true } };
    },
  };
}
