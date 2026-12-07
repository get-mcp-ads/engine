import { DataError } from "@get-mcp-ads/data";
import {
  alertLevel,
  alertEntityId,
  PINTEREST_ALERT_TARGETS,
  type MetricAlertConfig as AlertConfig,
  type Window,
} from "@get-mcp-ads/data/alerts";
import { NATIVE_ALERT_FIELDS } from "@get-mcp-ads/data/catalog";
import { finiteNumber } from "@get-mcp-ads/data/meta-values";
import type { AlertSourceCall } from "./alert-sources";
type Row = Record<string, any>;
const fields = NATIVE_ALERT_FIELDS.pinterest_ads.metrics;
const fail = (message: string): never => {
  throw new DataError("INVALID_ALERT_REPORT", message, 502);
};
const safeId = (v: unknown) => {
  if (typeof v === "number" && !Number.isSafeInteger(v))
    return fail("Pinterest returned an unsafe numeric entity ID.");
  const id = String(v ?? "");
  if (!/^\d+$/.test(id)) return fail("Pinterest omitted a valid entity ID.");
  return id;
};
export function pinterestAlertValue(key: string, row: Row): number | null {
  const f = fields[key];
  if (!f) return null;
  if (f.type !== "calculated") {
    const value = finiteNumber(row[f.apiField]);
    return value !== null &&
      f.format === "currency" &&
      f.apiField.includes("MICRO_DOLLAR")
      ? value / 1e6
      : value;
  }
  const inputs = (f.requiredFields ?? []).map((d) => finiteNumber(row[d]));
  if (inputs.length !== 2 || inputs.some((n) => n === null) || inputs[1]! <= 0)
    return null;
  return (
    (inputs[0]! / inputs[1]!) *
    (f.format === "percentage" ? 100 : f.format === "currency" ? 1e-6 : 1)
  );
}
export async function createPinterestAlertReader(
  call: AlertSourceCall,
  c: AlertConfig,
) {
  const base = { adAccountId: c.account_id };
  const account = (
    await call("pinterest_get_account_entities", {
      ...base,
      entity: "AD_ACCOUNT",
    })
  ).data;
  if (safeId(account?.id) !== c.account_id)
    return fail("Pinterest account scope mismatch.");
  const level = alertLevel(c),
    kind = level === "account" ? "AD_ACCOUNT" : level.toUpperCase();
  const cache = new Map<string, Row[]>();
  async function inventory(entity: string, entityId?: string): Promise<Row[]> {
    const key = `${entity}:${entityId ?? "all"}`;
    if (cache.has(key)) return cache.get(key)!;
    const rows: Row[] = [];
    const seen = new Set<string>();
    let bookmark: string | undefined;
    do {
      const body = await call("pinterest_get_account_entities", {
        ...base,
        entity,
        ...(entityId
          ? { entityId }
          : {
              entityStatuses: ["ACTIVE", "PAUSED", "ARCHIVED"],
              pageSize: 250,
              bookmark,
              ...(entity === "CAMPAIGN" && c.campaign_id
                ? { campaignIds: [c.campaign_id] }
                : {}),
              ...(["AD_GROUP", "AD"].includes(entity) && c.campaign_id
                ? { campaignIds: [c.campaign_id] }
                : {}),
              ...(entity === "AD" && c.ad_group_id
                ? { adGroupIds: [c.ad_group_id] }
                : {}),
            }),
      });
      if (entityId) {
        if (!body.data || safeId(body.data.id) !== entityId)
          return fail("Pinterest entity membership is unavailable.");
        rows.push(body.data);
        break;
      }
      if (
        !Array.isArray(body.items) ||
        typeof body.hasMore !== "boolean" ||
        (body.hasMore && !body.bookmark)
      )
        return fail("Pinterest entity pagination is incomplete.");
      rows.push(...body.items);
      if (rows.length > 1000)
        return fail(
          "Pinterest inventory exceeds 1,000 entities. Narrow the alert scope.",
        );
      bookmark = body.hasMore ? body.bookmark : undefined;
      if (bookmark && seen.has(bookmark))
        return fail("Pinterest returned a repeated pagination bookmark.");
      if (bookmark) seen.add(bookmark);
    } while (bookmark);
    if (new Set(rows.map((r) => safeId(r.id))).size !== rows.length)
      return fail("Pinterest returned duplicate entities.");
    cache.set(key, rows);
    return rows;
  }
  const entities =
    level === "account"
      ? [account]
      : await inventory(
          kind,
          c.scope === "all_active" ? undefined : alertEntityId(c),
        );
  const selected = c.scope !== "all_active" ? entities[0] : undefined;
  const groups =
    level === "ad_group"
      ? entities
      : level === "ad"
        ? await inventory("AD_GROUP", c.ad_group_id ?? selected?.ad_group_id)
        : [];
  const campaigns =
    level === "campaign"
      ? entities
      : level === "account"
        ? []
        : await inventory(
            "CAMPAIGN",
            c.campaign_id ??
              selected?.campaign_id ??
              (selected ? groups[0]?.campaign_id : undefined),
          );
  const eligible = entities.filter((e) => {
    const group =
      level === "ad"
        ? groups.find((g) => safeId(g.id) === safeId(e.ad_group_id))
        : level === "ad_group"
          ? e
          : undefined;
    if (
      e.campaign_id &&
      group?.campaign_id &&
      String(e.campaign_id) !== String(group.campaign_id)
    )
      return fail("Pinterest returned conflicting parent membership.");
    const campaignId =
      level === "campaign" ? e.id : (e.campaign_id ?? group?.campaign_id);
    const campaign =
      level === "campaign"
        ? e
        : campaigns.find((x) => String(x.id) === String(campaignId));
    if (level !== "account" && (!campaign || (level === "ad" && !group)))
      return fail("Pinterest parent membership is incomplete.");
    if (
      (c.campaign_id && String(campaignId) !== c.campaign_id) ||
      (c.ad_group_id && String(group?.id) !== c.ad_group_id)
    ) {
      if (c.scope !== "all_active")
        return fail("Pinterest entity is outside the requested parents.");
      return false;
    }
    if (c.scope === "all_active") {
      const chain = [e, campaign, ...(level === "ad" ? [group] : [])];
      if (
        chain.some((x) => !["ACTIVE", "PAUSED", "ARCHIVED"].includes(x?.status))
      )
        return fail("Pinterest active membership is unknown.");
      if (chain.some((x) => x?.status !== "ACTIVE")) return false;
    }
    e._campaign = campaign;
    e._group = group;
    return true;
  });
  return {
    metadata: { currency: account.currency, timezone: "UTC" },
    read: async (w: Window) => {
      if (!eligible.length)
        return { data: [], reporting_context: { pagination_exhausted: true } };
      const f = fields[c.metric];
      const columns = [
        ...new Set([
          "SPEND_IN_DOLLAR",
          ...(level !== "account" ? [`${kind}_ID`] : []),
          ...(f.type === "calculated" ? f.requiredFields! : [f.apiField]),
        ]),
      ];
      const rows: Row[] = [];
      for (let i = 0; i < eligible.length; i += 100) {
        const batch = eligible.slice(i, i + 100);
        const body = await call("pinterest_run_report", {
          ...base,
          level: kind,
          startDate: w.since,
          endDate: w.until,
          granularity: "TOTAL",
          columns,
          executionMode: "sync",
          reportingTimezone: "PINTEREST_TIME_ZONE",
          limit: 1001,
          ...(level !== "account"
            ? { entityIds: batch.map((e) => safeId(e.id)) }
            : {}),
          ...(c.breakdowns?.length
            ? { targetingTypes: [PINTEREST_ALERT_TARGETS[c.breakdowns[0]]] }
            : {}),
          clickWindowDays: 30,
          engagementWindowDays: 30,
          viewWindowDays: 1,
          conversionReportTime: "TIME_OF_AD_ACTION",
        });
        if (
          body.success !== true ||
          body.truncated !== false ||
          !Array.isArray(body.rows) ||
          body.rowCount !== body.rows.length
        )
          return fail("Pinterest returned an incomplete report.");
        for (const raw of body.rows) {
          const r = { ...raw, ...raw.metrics };
          const id =
            level === "account"
              ? c.account_id
              : safeId(
                  r[`${kind}_ID`] ??
                    (level === "ad" ? r.PIN_PROMOTION_ID : undefined),
                );
          const e = batch.find((x) => safeId(x.id) === id);
          if (!e)
            return fail(
              "Pinterest report includes an entity outside the requested scope.",
            );
          const row: Row = {
            account_id: c.account_id,
            account_name: account.name,
            campaign_id: String(e._campaign?.id ?? ""),
            campaign_name: e._campaign?.name,
            ad_group_id: String(e._group?.id ?? ""),
            ad_group_name: e._group?.name,
            [`${level}_id`]: id,
            [`${level}_name`]: e.name,
            spend: pinterestAlertValue("spend", r),
            _alert_value: pinterestAlertValue(c.metric, r),
          };
          for (const key of c.breakdowns ?? []) {
            if (
              raw.targeting_type !== PINTEREST_ALERT_TARGETS[key] ||
              typeof raw.targeting_value !== "string"
            )
              return fail(
                "Pinterest omitted the requested targeting breakdown.",
              );
            row[key] = raw.targeting_value;
          }
          rows.push(row);
        }
        if (rows.length > 1000)
          return fail("Pinterest alert exceeds 1,000 rows. Narrow the scope.");
      }
      return { data: rows, reporting_context: { pagination_exhausted: true } };
    },
  };
}
