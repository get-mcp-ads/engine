import { planQuery } from "./sources/linkedin_ads/platforms/linkedin/query-planner";
import { DataError, type ReportQuery } from "@get-mcp-ads/data";
import { NATIVE_REPORT_FIELDS } from "@get-mcp-ads/data/catalog";
import { openaiAdsReportBreakdown } from "@get-mcp-ads/data/openai-ads";
import { openaiAdsAttributionSchema, openaiAdsAttributionDescription, OPENAI_ADS_REACH_NOTE } from "@get-mcp-ads/db/openai-ads";
import { BING_REPORT_COLUMNS } from "./sources/bing_ads/catalog";
import { reportConfiguration, reportType } from "./sources/amazon_ads/reports";
import { snapMidnight } from "./sources/snapchat_ads/report";
import { SNAP_DIMENSIONS } from "./sources/snapchat_ads/catalog";
import { REDDIT_ENTITY_FIELDS } from "./sources/reddit_ads/catalog";
import { X_ENTITY_FIELDS, X_ENTITY_LEVELS } from "./sources/x_ads/catalog";
import { LINKEDIN_ENTITY_ATTRIBUTES } from "./sources/linkedin_ads/platforms/linkedin/catalog/dimensions";
import { CAMPAIGN_STATUSES, CREATIVE_STATUSES, GROUP_STATUSES } from "./sources/linkedin_ads/platforms/linkedin/tools";
import { creativeUrn } from "./sources/linkedin_ads/platforms/linkedin/client";
import type { ReportCall } from "./data-reports";
import { sanitizeProviderMessage } from "./data-provider-errors";

type Row = Record<string, any>;
export type ReportState = {
  state: Record<string, unknown>;
  save(state: Record<string, unknown>): Promise<void>;
};
export const additionalSources = new Set([
  "openai_ads",
  "bing_ads",
  "amazon_ads",
  "apple_ads",
  "linkedin_ads",
  "pinterest_ads",
  "snapchat_ads",
  "reddit_ads",
  "x_ads",
]);
const unique = <T>(v: T[]) => [...new Set(v)];
const DEPTH: Record<string, number> = { account: 0, campaign: 1, ad_group: 2, ad: 3 };
const fail = (message: string): never => {
  throw new DataError("INVALID_FIELDS", message, 422);
};
const incomplete = (): never => {
  throw new DataError(
    "INCOMPLETE_EXTRACTION",
    "The source report is incomplete or exceeded 10,000 rows. Narrow the period or scope; no partial report was published.",
    422,
  );
};
const pending = (): never => {
  throw new DataError(
    "SOURCE_REPORT_PENDING",
    "The provider is preparing the report. The backend will resume it automatically.",
    503,
    30,
  );
};
const nextDay = (day: string) =>
  new Date(Date.parse(day + "T00:00:00Z") + 86400000)
    .toISOString()
    .slice(0, 10);
const pathValue = (row: Row, key: string) =>
  row[key] ?? key.split(".").reduce((v, k) => v?.[k], row);
const numeric = (v: unknown): number | null =>
  v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const providerDetails = (body: Row) => {
  const raw = [body.error, body.error?.message, body.message, body.errors?.[0]?.message]
    .find((v) => typeof v === "string");
  const provider_message = sanitizeProviderMessage(raw);
  return provider_message ? { provider_message } : undefined;
};
function requireRows(body: Row, key = "rows"): Row[] {
  if (
    body.error ||
    body.failed ||
    body.success === false ||
    !Array.isArray(body[key])
  )
    throw new DataError(
      "SOURCE_REPORT_FAILED",
      "The provider did not return a valid report. Check report type, fields and permissions.",
      422,
      undefined,
      providerDetails(body),
    );
  return body[key];
}

export function requirePresent(rows: Row[], keys: string[]) {
  const missing = keys.filter((k) => rows.length && rows.every((r) => r[k] === undefined));
  if (missing.length)
    throw new DataError(
      "SOURCE_REPORT_FAILED",
      `The provider returned rows without the requested fields: ${missing.join(", ")}. No report was published. Remove these fields or report the gap to support.`,
      422,
    );
}
async function listAll(call: ReportCall, tool: string, args: Row, items = "data", next = "next_cursor", token = "cursor") {
  const out: Row[] = [], seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const body = await call(tool, { ...args, ...(cursor ? { [token]: cursor } : {}) });
    out.push(...requireRows(body, items));
    if (!body[next]) return out;
    if (seen.has(body[next])) incomplete();
    seen.add((cursor = body[next]));
  }
  return incomplete();
}
const byId = (list: Row[] | undefined, key = "id") => new Map((list ?? []).map((e) => [String(e[key]), e]));
async function redditEntities(call: ReportCall, account: string, level: string, keys: string[]) {
  const kinds = new Set(keys.map((k) => REDDIT_ENTITY_FIELDS[k].entity));
  const list = (tool: string) => listAll(call, tool, { adAccountId: account, limit: 100 });
  const ads = level === "ad" ? byId(await list("reddit_get_ads")) : undefined;
  const groups = ["ad", "ad_group"].includes(level) && (kinds.has("ad_group") || kinds.has("campaign")) ? byId(await list("reddit_get_ad_groups")) : undefined;
  const campaigns = kinds.has("campaign") ? byId(await list("reddit_get_campaigns")) : undefined;
  return (r: Row, f: { entity: string; field: string }) => {
    const ad = ads?.get(String(r.AD_ID)),
      group = groups?.get(String(r.AD_GROUP_ID ?? ad?.ad_group_id)),
      campaign = campaigns?.get(String(r.CAMPAIGN_ID ?? group?.campaign_id ?? ad?.campaign_id));
    return ({ ad, ad_group: group, campaign } as Record<string, Row | undefined>)[f.entity]?.[f.field];
  };
}

async function xEntities(call: ReportCall, account: string, level: string, entities: Row[], wanted: string[], named: boolean, explicit: boolean) {
  const kinds = new Set(wanted.map((d) => X_ENTITY_FIELDS[d][0]));
  const get = async (tool: string, param: string, ids: unknown[], extra: Row = { with_deleted: true }) => {
    const unique = [...new Set(ids.filter((id) => id != null).map(String))], out: Row[] = [];
    for (let i = 0; i < unique.length; i += 200)
      out.push(...(await listAll(call, tool, { account_id: account, count: tool === "x_ads_list_account_posts" ? 200 : 1000, ...extra, [param]: unique.slice(i, i + 200).join(",") })));
    return byId(out);
  };
  const need = named || wanted.length > 0;
  const own =
    level === "account"
      ? named ? byId(requireRows(await call("x_ads_list_ads_accounts", { account_ids: account }), "data")) : new Map()
      : explicit && need
        ? await get({ campaign: "x_ads_list_campaigns", ad_group: "x_ads_list_line_items", ad: "x_ads_list_promoted_posts" }[level]!, { campaign: "campaign_ids", ad_group: "line_item_ids", ad: "promoted_tweet_ids" }[level]!, entities.map((e) => e.id))
        : byId(entities);
  const items =
    level === "ad" && [...kinds].some((k) => k === "line_item" || k === "campaign")
      ? await get("x_ads_list_line_items", "line_item_ids", [...own.values()].map((p) => p.line_item_id))
      : level === "ad_group" ? own : new Map<string, Row>();
  const campaigns =
    level === "campaign" ? own
      : wanted.some((d) => X_ENTITY_FIELDS[d][0] === "campaign" && d !== "campaign_id")
        ? await get("x_ads_list_campaigns", "campaign_ids", [...items.values()].map((l) => l.campaign_id))
        : new Map<string, Row>();
  const posts =
    level === "ad" && (named || kinds.has("post"))
      ? await get("x_ads_list_account_posts", "tweet_ids", [...own.values()].map((p) => p.tweet_id), { tweet_type: "PUBLISHED", timeline_type: "ALL" })
      : new Map<string, Row>();
  for (const [id, p] of [...posts]) if (p.id_str) posts.set(String(p.id_str), p);
  return (id: string): Row => {
    const e = own.get(id),
      item = level === "ad_group" ? e : items.get(String(e?.line_item_id)),
      campaign = level === "campaign" ? e : campaigns.get(String(item?.campaign_id)),
      post = posts.get(String(e?.tweet_id));
    const from: Record<string, Row | undefined> = { campaign, line_item: item, promoted_post: level === "ad" ? e : undefined, post };
    const value = (d: string) => {
      const [kind, field] = X_ENTITY_FIELDS[d];
      return d === "campaign_id" ? (campaign?.id ?? item?.campaign_id) : d === "post_text" ? (post?.full_text ?? post?.text) : from[kind]?.[field];
    };
    return {
      entity_name: (level === "ad" ? post?.name || post?.full_text || post?.text : e?.name) ?? null,
      ...Object.fromEntries(wanted.map((d) => [d, value(d) ?? null])),
    };
  };
}

const LINKEDIN_ATTRIBUTE = Object.fromEntries(LINKEDIN_ENTITY_ATTRIBUTES.map((a) => [a.key, a]));
async function linkedinEntities(call: ReportCall, account: string, attributes: string[], pivots: string[]) {
  const kinds = new Set(attributes.map((d) => LINKEDIN_ATTRIBUTE[d].entity));
  const list = (tool: string, items: string, extra: Row) =>
    listAll(call, tool, { adAccountId: account, pageSize: 100, ...extra }, items, "nextPageToken", "pageToken");
  const has = (p: string) => pivots.includes(p);
  const creatives =
    has("CREATIVE") && (kinds.has("creative") || (kinds.has("campaign") && !has("CAMPAIGN")) || (kinds.has("campaignGroup") && !has("CAMPAIGN") && !has("CAMPAIGN_GROUP")))
      ? byId(await list("linkedin_get_creatives", "creatives", { intendedStatuses: [...CREATIVE_STATUSES] }).then((l) => l.map((c) => ({ ...c, urn: creativeUrn(String(c.id)) }))), "urn")
      : new Map<string, Row>();
  const campaigns =
    kinds.has("campaign") || (kinds.has("campaignGroup") && !has("CAMPAIGN_GROUP"))
      ? byId(await list("linkedin_get_campaigns", "campaigns", { status: [...CAMPAIGN_STATUSES] }), "urn")
      : new Map<string, Row>();
  const groups = kinds.has("campaignGroup")
    ? byId(await list("linkedin_get_campaign_groups", "campaignGroups", { status: [...GROUP_STATUSES] }), "urn")
    : new Map<string, Row>();
  return (campaignUrn?: string, groupUrn?: string, creativeId?: string): Record<string, Row | undefined> => {
    const creative = creatives.get(String(creativeId)),
      campaign = campaigns.get(String(campaignUrn ?? creative?.campaign)),
      campaignGroup = groups.get(String(groupUrn ?? campaign?.campaignGroup));
    return { creative, campaign, campaignGroup };
  };
}

const SNAP_ENTITY = Object.fromEntries(SNAP_DIMENSIONS.filter((d) => d.entity).map((d) => [String(d.key), d as { entity: string }]));
async function snapEntities(call: ReportCall, account: string, level: string, kinds: string[]) {
  const read = async (kind: string) => {
    const plural = kind + "s", out: Row[] = [], seen = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const body = await call("snapchat_get_" + plural, { adAccountId: account, limit: 1000, ...(cursor ? { cursor } : {}) });
      out.push(...requireRows(body, plural).map((w) => w[kind] ?? {}));
      const next = body.paging?.next_link ? new URL(body.paging.next_link).searchParams.get("cursor") : null;
      if (!next) return byId(out);
      if (seen.has(next)) incomplete();
      seen.add((cursor = next));
    }
    return incomplete();
  };
  const order = ["ad", "adsquad", "campaign"], from = order.indexOf(level), to = Math.max(...kinds.map((k) => order.indexOf(k)));
  const lists: Record<string, Map<string, Row>> = {};
  for (const kind of order.slice(from, to + 1)) lists[kind] = await read(kind);
  return (id: string): Record<string, Row | undefined> => {
    const ad = level === "ad" ? lists.ad?.get(id) : undefined,
      adsquad = lists.adsquad?.get(level === "adsquad" ? id : String(ad?.ad_squad_id)),
      campaign = lists.campaign?.get(level === "campaign" ? id : String(adsquad?.campaign_id));
    return { ad, adsquad, campaign };
  };
}

async function receipt(
  state: ReportState | undefined,
  key: string,
  create: () => Promise<Row>,
  tokenField: string,
): Promise<string> {
  if (!state)
    throw new DataError(
      "SOURCE_STATE_REQUIRED",
      "This provider requires a background export.",
      422,
    );
  const saved = state.state[key] as
    | { token?: string; creating?: boolean }
    | undefined;
  if (saved?.token) return saved.token;
  if (saved?.creating)
    throw new DataError(
      "SOURCE_REPORT_UNCERTAIN",
      "The provider report submission was not confirmed. Start a new export execution to retry safely.",
      409,
    );
  await state.save({ ...state.state, [key]: { creating: true } });
  const result = await create();
  if (typeof result[tokenField] !== "string")
    throw new DataError(
      "SOURCE_REPORT_FAILED",
      "The provider did not return a report receipt.",
      422,
    );
  await state.save({ ...state.state, [key]: { token: result[tokenField] } });
  return pending();
}

export function catalogFormula(formula: string, row: Row): number | null {
  const tokens =
    formula.match(/[A-Za-z_][A-Za-z0-9_.]*|\d+(?:\.\d+)?|[()+*/-]/g) ?? [];
  if (tokens.join("") !== formula.replace(/\s/g, "")) return null;
  let i = 0;
  const atom = (): number | null => {
    const t = tokens[i++];
    if (t === "(") {
      const v = add();
      return tokens[i++] === ")" ? v : null;
    }
    return /^\d/.test(t ?? "") ? Number(t) : numeric(pathValue(row, t ?? ""));
  };
  const mul = (): number | null => {
    let a = atom();
    while (["*", "/"].includes(tokens[i])) {
      const op = tokens[i++],
        b = atom();
      a =
        a === null || b === null || (op === "/" && b === 0)
          ? null
          : op === "*"
            ? a * b
            : a / b;
    }
    return a;
  };
  const add = (): number | null => {
    let a = mul();
    while (["+", "-"].includes(tokens[i])) {
      const op = tokens[i++],
        b = mul();
      a = a === null || b === null ? null : op === "+" ? a + b : a - b;
    }
    return a;
  };
  const value = add();
  return i === tokens.length && value !== null && Number.isFinite(value)
    ? value
    : null;
}

export async function extractAdditionalSource(
  call: ReportCall,
  q: ReportQuery,
  account: string,
  range: { start: string; end: string },
  metadata: { currency?: string; timezone?: string },
  state?: ReportState,
): Promise<Row> {
  const daily = q.dimensions.includes("date"),
    fields = NATIVE_REPORT_FIELDS[q.source];
  const dimensionKeys = q.dimensions.filter((d) => d !== "date");
  const metricField = (m: string) => fields.metrics[m]?.apiField || m;
  const result = (rows: Row[], extra: Row = {}) => ({ rows, ...extra });

  if (q.source === "openai_ads") {
    const breakdown = openaiAdsReportBreakdown(q.dimensions);
    const attribution = openaiAdsAttributionSchema.parse(q.openai_ads_options ?? {});
    const body = await call("openai_ads_get_insights", { adAccountId: account, since: range.start, until: range.end, level: q.level === "account" ? "ad_account" : q.level, metrics: q.metrics, timeGranularity: daily ? "daily" : "none", maxRows: 10000, ...(breakdown ? {breakdown} : {}), ...(q.openai_ads_options ? {attribution} : {}) });
    if (body.truncated || body.partial) incomplete();
    return result(requireRows(body).map(original => ({ ...original, date: original.readable_time ?? null, account_name: original.ad_account_name ?? null, ctr: numeric(original.ctr) === null ? null : numeric(original.ctr)! * 100, ...(Object.hasOwn(original, "unique_ctr") ? { unique_ctr: numeric(original.unique_ctr) === null ? null : numeric(original.unique_ctr)! * 100 } : {}) })), { currency: metadata.currency, timezone: metadata.timezone, openai_ads: {attribution, breakdown: breakdown ?? null}, warnings: [`ChatGPT Ads: ${openaiAdsAttributionDescription(attribution)} CTR and unique CTR exported as percent; native post-click CVR as a fraction. Recent metrics may still be processing.`, ...(q.metrics.some(m => m.includes("reach") || m.includes("frequency")) ? [`ChatGPT Ads: ${OPENAI_ADS_REACH_NOTE}`] : []), ...(breakdown ? ['Segmented delivery values are used for this report; parent totals are not added across segment rows.'] : [])] });
  }

  if (q.source === "bing_ads") {
    const types = BING_REPORT_COLUMNS.reports as Record<
      string,
      { columns: string[] }
    >;
    const entity = {
      account: "AccountId",
      campaign: "CampaignId",
      ad_group: "AdGroupId",
      ad: "AdId",
    }[q.level];
    const columns = unique([
      entity,
      ...q.metrics,
      ...q.dimensions.map((d) => (d === "date" ? "TimePeriod" : d)),
    ]);
    const defaultType =
      {
        account: "Account",
        campaign: "Campaign",
        ad_group: "AdGroup",
        ad: "Ad",
      }[q.level] + "PerformanceReportRequest";
    const compatible = (t: string) =>
      types[t] && columns.every((c) => types[t].columns.includes(c));
    const type =
      q.report_type ??
      (compatible(defaultType)
        ? defaultType
        : Object.keys(types).find(compatible));
    if (!type || !compatible(type))
      fail(
        "These Microsoft columns need a compatible report_type. Read the catalog's requiredLevel for each field.",
      );
    const token = await receipt(
      state,
      "bing",
      () =>
        call("bing_get_insights", {
          accountId: account,
          reportType: type,
          since: range.start,
          until: range.end,
          aggregation: daily ? "Daily" : "Summary",
          columns,
        }),
      "receipt",
    );
    const body = await call("bing_get_report", {
      accountId: account,
      receipt: token,
    });
    if (body.status === "Pending") pending();
    if (body.status !== "Success")
      fail("Microsoft could not generate this report.");
    if (body.truncated) incomplete();
    return result(
      requireRows(body).map((original) => {
        const values = Object.fromEntries(
          Object.entries(original).map(([k, v]) => [
            k.replace(/[^A-Za-z0-9]/g, "").toLowerCase(),
            v,
          ]),
        );
        const row: Row = Object.fromEntries(
          columns.map((k) => [k, values[k.toLowerCase()]]),
        );
        for (const m of q.metrics) {
          const v = row[m];
          row[m] =
            typeof v === "string"
              ? numeric(v.replaceAll(",", "").replace(/%$/, ""))
              : v;
        }
        return row;
      }),
      {
        warnings: body.noData
          ? ["Microsoft returned no report data for this period."]
          : [],
      },
    );
  }

  if (q.source === "amazon_ads") {
    const defaultType = {
      campaign: "spCampaigns",
      ad_group: "spAdGroups",
      ad: "spAdvertisedProduct",
      account: "spCampaigns",
    }[q.level];
    const type = reportType.safeParse(q.report_type ?? defaultType);
    if (!type.success)
      fail("Choose an Amazon report_type from get_sheet_export_options.");
    const days = q.attribution_days ?? "14",
      timeUnit = daily ? "DAILY" : "SUMMARY";
    const config = reportConfiguration(type.data!, days, timeUnit);
    const invalid = [...q.metrics, ...q.dimensions].filter(
      (k) => !config.columns.includes(k),
    );
    if (invalid.length)
      fail(
        `Fields unavailable for ${type.data}/${days}-day attribution: ${invalid.join(", ")}. Select a compatible report_type or attribution_days.`,
      );
    const args = {
      accountId: account,
      reportType: type.data,
      startDate: range.start,
      endDate: range.end,
      attributionDays: days,
      timeUnit,
    };
    const token = await receipt(
      state,
      "amazon",
      () => call("amazon_ads_create_report", args),
      "jobToken",
    );
    const rows: Row[] = [];
    let offset = 0;
    let body: Row = {};
    for (let page = 0; page < 10; page++) {
      body = await call("amazon_ads_get_report", {
        accountId: account,
        jobToken: token,
        offset,
        limit: 1000,
      });
      if (body.status === "FAILED" || body.failed)
        fail("Amazon could not generate this report.");
      if (body.status !== "COMPLETED") pending();
      if (
        [
          "reportType",
          "startDate",
          "endDate",
          "attributionDays",
          "timeUnit",
        ].some((k) => body[k] !== args[k as keyof typeof args])
      )
        fail("Amazon returned a report for a different scope.");
      rows.push(...requireRows(body));
      if (body.nextOffset == null) {
        if (Number(body.totalRows) !== rows.length) incomplete();
        return result(rows, {
          currency: body.currency,
          timezone: body.timezone,
        });
      }
      if (!Number.isInteger(body.nextOffset) || body.nextOffset <= offset)
        incomplete();
      offset = body.nextOffset;
    }
    return incomplete();
  }

  if (q.source === "reddit_ads") {
    const name = (k: string) => k.toUpperCase();
    const entity = {
      account: "AD_ACCOUNT_ID",
      campaign: "CAMPAIGN_ID",
      ad_group: "AD_GROUP_ID",
      ad: "AD_ID",
    }[q.level];
    const kind = (d: string) => fields.dimensions[name(d)]?.requiredLevel;
    const attributes = dimensionKeys.filter((d) => kind(d) === "entity");
    for (const d of attributes)
      if (DEPTH[REDDIT_ENTITY_FIELDS[name(d)].entity] > DEPTH[q.level])
        fail(`${d} requires a more detailed report level.`);
    const requested = unique([
      entity,
      ...dimensionKeys.filter((d) => kind(d) === "breakdowns").map(name),
    ]);
    const selected = unique([
      ...q.metrics.map((m) => (m === "spend" ? "SPEND" : name(m))),
      ...dimensionKeys
        .filter((d) => !["breakdowns", "entity"].includes(kind(d) ?? ""))
        .map(name),
    ]);
    const hourly = requested.includes("HOUR");
    const byDay = daily || hourly || range.start === range.end;
    const breakdowns = byDay && !hourly ? unique([...requested, "DATE"]) : requested;
    if (breakdowns.length > 3)
      fail(
        byDay
          ? "Reddit supports at most three breakdowns, including the report's entity level and the day."
          : "Reddit supports at most three breakdowns, including the report's entity level.",
      );
    const rows: Row[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    for (let page = 0; page < 100; page++) {
      const body = await call("reddit_get_insights", {
        adAccountId: account,
        startsAt: range.start + "T00:00:00Z",
        endsAt: (byDay ? nextDay(range.end) : range.end) + "T00:00:00Z",
        fields: selected,
        breakdowns,
        limit: 100,
        ...(cursor ? { cursor } : {}),
      });
      rows.push(
        ...requireRows(body).map((r) =>
          Object.fromEntries(Object.entries(r).map(([k, v]) => [name(k), v])),
        ),
      );
      if (rows.length > 10000) incomplete();
      if (!body.next_cursor) {
        requirePresent(rows, [
          ...selected,
          ...dimensionKeys.filter((d) => kind(d) === "breakdowns").map(name),
          ...(attributes.length ? [entity] : []),
          ...(byDay ? ["DATE"] : []),
        ]);
        const entities = attributes.length
          ? await redditEntities(call, account, q.level, attributes.map(name))
          : undefined;
        const inRange = byDay ? rows.filter((r) => { const d = String(r.DATE ?? "").slice(0, 10); return d >= range.start && d <= range.end; }) : rows;
        return result(
          inRange.map((r) => {
            const row: Row = { ...r };
            for (const k of [...q.metrics, ...dimensionKeys])
              row[k] =
                k === "spend"
                  ? numeric(r.SPEND) == null
                    ? null
                    : Number(r.SPEND) / 1e6
                  : kind(k) === "entity"
                    ? (entities!(r, REDDIT_ENTITY_FIELDS[name(k)]) ?? null)
                    : r[name(k)];
            return row;
          }),
          { timezone: "UTC", warnings: body.units ? [body.units] : [] },
        );
      }
      if (seen.has(body.next_cursor)) incomplete();
      seen.add(body.next_cursor);
      cursor = body.next_cursor;
    }
    return incomplete();
  }

  if (q.source === "linkedin_ads") {
    const temporal = dimensionKeys.filter(
      (d) => fields.dimensions[d]?.category === "time",
    );
    if (
      temporal.length > 1 ||
      (daily && temporal.some((d) => fields.dimensions[d].apiField !== "DAILY"))
    )
      fail("Select one LinkedIn time granularity; date requires DAILY.");
    const attributes = dimensionKeys.filter(
      (d) => fields.dimensions[d]?.category === "attribute",
    );
    const dims = dimensionKeys.filter(
      (d) => !["time", "attribute"].includes(fields.dimensions[d]?.category ?? ""),
    );
    const pivotKeys = dims.length
      ? dims
      : [
          {
            account: "account",
            campaign: "campaign",
            ad: "creative",
            ad_group: "campaign",
          }[q.level],
        ];
    const pivots = unique(pivotKeys.map((d) => fields.dimensions[d].apiField));
    if (pivots.length > 3)
      fail("LinkedIn supports up to three pivots per report.");
    const joinable = (d: string) =>
      ({ creative: ["CREATIVE"], campaign: ["CAMPAIGN", "CREATIVE"], campaignGroup: ["CAMPAIGN_GROUP", "CAMPAIGN", "CREATIVE"] })[LINKEDIN_ATTRIBUTE[d].entity].some((p) => pivots.includes(p));
    if (!attributes.every(joinable))
      fail(
        "LinkedIn entity attributes need their entity pivot in the report: creative_* need creative; campaign_* need campaign or creative; campaign_group_* also accept campaignGroup.",
      );
    const timeGranularity = daily
      ? "DAILY"
      : temporal.length
        ? fields.dimensions[temporal[0]].apiField
        : "ALL";
    const revenue = q.metrics.filter((m) =>
      metricField(m).startsWith("revenueAttributionMetrics."),
    );
    const warnings: string[] = [];
    let rows: Row[] = [];
    if (revenue.length) {
      if (
        revenue.length !== q.metrics.length ||
        daily ||
        timeGranularity !== "ALL" ||
        pivots.some(
          (p) => !["ACCOUNT", "CAMPAIGN_GROUP", "CAMPAIGN"].includes(p),
        )
      )
        fail(
          "LinkedIn CRM revenue requires a separate whole-period report with ACCOUNT, CAMPAIGN_GROUP or CAMPAIGN pivots.",
        );
      const days =
        (Date.parse(range.end) - Date.parse(range.start)) / 86400000 + 1;
      if (days < 30 || days > 366)
        fail(
          "LinkedIn CRM revenue requires a 30–366 day window and a connected CRM.",
        );
      const body = await call("linkedin_get_revenue_attribution", {
        adAccountId: account,
        pivots,
        startDate: range.start,
        endDate: range.end,
      });
      rows = requireRows(body);
      warnings.push(
        ...(body.requirements ?? []),
        ...(body.note ? [body.note] : []),
      );
    } else {
      const batches: string[][] = [];
      let batch: string[] = [],
        native = new Set<string>();
      for (const requested of q.metrics) {
        const m = requested === "spend" ? "costInLocalCurrency" : requested;
        const deps =
          fields.metrics[m]?.type === "calculated"
            ? (fields.metrics[m].requiredFields ?? [])
            : [metricField(m)];
        if (new Set([...native, ...deps]).size > 18) {
          batches.push(batch);
          batch = [];
          native = new Set();
        }
        deps.forEach((d) => native.add(d));
        batch.push(m);
      }
      if (batch.length) batches.push(batch);
      const args = {
        adAccountId: account,
        pivots,
        startDate: range.start,
        endDate: range.end,
        timeGranularity,
      };
      for (const metrics of batches) {
        try {
          planQuery({ ...args, metrics });
        } catch (error) {
          fail(String(error instanceof Error ? error.message : error));
        }
      }
      const merged = new Map<string, Row>();
      for (const metrics of batches) {
        const body = await call("linkedin_run_statistics_report", {
          ...args,
          metrics,
        });
        const page = requireRows(body);
        if (page.length >= 15000) incomplete();
        warnings.push(...(body.warnings ?? []), ...(body.notes ?? []));
        const seen = new Set<string>();
        for (const r of page) {
          if (
            !Array.isArray(r.pivotValues) ||
            r.pivotValues.length !== pivots.length
          )
            fail("LinkedIn returned a row without the requested pivots.");
          const key = JSON.stringify([
            r.pivotValues,
            r.dateRange?.start,
            r.dateRange?.end,
          ]);
          if (seen.has(key))
            fail("LinkedIn returned duplicate pivot/date rows.");
          seen.add(key);
          merged.set(key, { ...merged.get(key), ...r });
        }
      }
      rows = [...merged.values()];
    }
    if (rows.length >= 15000) incomplete();
    const entityOf = attributes.length
      ? await linkedinEntities(call, account, attributes, pivots)
      : undefined;
    return result(
      rows.map((r) => {
        const row: Row = { ...r };
        pivotKeys.forEach((d) => {
          row[d] =
            r.pivotValues?.[pivots.indexOf(fields.dimensions[d].apiField)] ??
            null;
        });
        if (entityOf) {
          const pivot = (p: string) => r.pivotValues?.[pivots.indexOf(p)];
          const entities = entityOf(pivot("CAMPAIGN"), pivot("CAMPAIGN_GROUP"), pivot("CREATIVE"));
          for (const d of attributes) {
            const v = pathValue(entities[LINKEDIN_ATTRIBUTE[d].entity] ?? {}, fields.dimensions[d].apiField);
            row[d] = v && typeof v === "object" && "amount" in v ? v.amount : (v ?? null);
          }
        }
        temporal.forEach((d) => {
          row[d] = r.dateRange;
        });
        for (const m of q.metrics)
          row[m] =
            m === "spend"
              ? r.costInLocalCurrency
              : fields.metrics[m]?.type === "calculated"
                ? r[m]
                : pathValue(r, metricField(m));
        return row;
      }),
      { warnings },
    );
  }

  if (q.source === "pinterest_ads") {
    const targeting = dimensionKeys.filter(
      (d) => fields.dimensions[d]?.requiresTargetingEndpoint,
    );
    const temporal = dimensionKeys.filter(
      (d) => fields.dimensions[d]?.category === "time",
    );
    if (temporal.length > 1 || (daily && temporal.length))
      fail("Choose date, week or month, not multiple time granularities.");
    if (unique(targeting.map((d) => fields.dimensions[d].apiField)).length > 1)
      fail(
        "Pinterest targeting dimensions are separate distributions. Select one targeting dimension, or ageAndGender for the native combined breakdown.",
      );
    const columns = unique([
      ...q.metrics.flatMap((m) =>
        fields.metrics[m]?.type === "calculated"
          ? (fields.metrics[m].requiredFields ?? [])
          : [metricField(m)],
      ),
      ...q.dimensions
        .filter((d) => !targeting.includes(d) && !temporal.includes(d))
        .map((d) =>
          d === "date" ? "DATE" : (fields.dimensions[d]?.apiField ?? d),
        ),
    ]);
    const args = {
      adAccountId: account,
      level:
        q.report_type ??
        {
          account: "AD_ACCOUNT",
          campaign: "CAMPAIGN",
          ad_group: "AD_GROUP",
          ad: "AD",
        }[q.level],
      startDate: range.start,
      endDate: range.end,
      granularity: daily
        ? "DAY"
        : temporal.length
          ? fields.dimensions[temporal[0]].apiField
          : "TOTAL",
      columns,
      waitForReport: false,
      reportingTimezone: "AD_ACCOUNT_TIME_ZONE",
      limit: 5000,
      ...(targeting.length
        ? {
            targetingTypes: targeting.map((d) => fields.dimensions[d].apiField),
          }
        : {}),
    };
    const token = await receipt(
      state,
      "pinterest",
      () => call("pinterest_run_report", args),
      "reportToken",
    );
    const body = await call("pinterest_run_report", {
      ...args,
      reportToken: token,
    });
    if (body.status === "pending") pending();
    if (body.truncated) incomplete();
    return result(
      requireRows(body).map((r) => {
        r = { ...r, ...r.metrics };
        const row: Row = {};
        for (const d of dimensionKeys) {
          const f = fields.dimensions[d];
          row[d] =
            r[f.apiField] ??
            (temporal.includes(d) ? r.DATE : undefined) ??
            (targeting.includes(d) &&
            (r.TARGETING_TYPE ?? r.targeting_type) === f.apiField
              ? (r.TARGETING_VALUE ?? r.targeting_value)
              : undefined) ??
            null;
          if (targeting.includes(d) && row[d] == null)
            fail("Pinterest did not return the requested targeting dimension.");
        }
        for (const m of q.metrics)
          row[m] =
            fields.metrics[m]?.type === "calculated"
              ? catalogFormula(fields.metrics[m].formula ?? "", r)
              : r[metricField(m)];
        return row;
      }),
      { warnings: body.warnings ?? [] },
    );
  }

  if (q.source === "apple_ads") {
    const type =
      q.report_type ??
      {
        campaign: "campaigns",
        ad_group: "adgroups",
        ad: "ads",
        account: "campaigns",
      }[q.level];
    if (
      !["campaigns", "adgroups", "ads", "keywords", "searchterms"].includes(
        type,
      )
    )
      fail("Unknown Apple report_type.");
    let campaigns = q.entity_ids;
    if (!campaigns) {
      campaigns = [];
      for (let offset = 0; offset < 10000; offset += 1000) {
        const page = await call("apple_ads_get_campaigns", {
          adAccountId: account,
          offset,
          limit: 1000,
        });
        const rows = requireRows(page, "result");
        campaigns.push(...rows.map((r) => String(r.id)));
        if (
          rows.length < 1000 &&
          (!page.pagination?.totalResults ||
            campaigns.length >= page.pagination.totalResults)
        )
          break;
        if (offset === 9000) incomplete();
      }
    }
    const groupBy = dimensionKeys.filter((d) => fields.dimensions[d]);
    const rows: Row[] = [];
    for (const campaignId of campaigns) {
      for (let offset = 0; offset < 10000; offset += 1000) {
        const body = await call("apple_ads_get_report", {
          adAccountId: account,
          campaignIds: [campaignId],
          level: type,
          startDate: range.start,
          endDate: range.end,
          timeZone: "ORTZ",
          fields: q.metrics,
          ...(groupBy.length ? { groupBy } : {}),
          offset,
          limit: 1000,
        });
        const page = requireRows(body.result ?? {});
        rows.push(
          ...page
            .filter((r) => r.rowType !== "GRAND_TOTAL")
            .map((r) => ({
              ...r.metadata,
              ...r.totalMetrics,
              campaignId: r.metadata?.campaignId ?? campaignId,
            })),
        );
        if (rows.length > 10000) incomplete();
        if (
          page.length < 1000 &&
          (!body.pagination?.totalResults ||
            offset + page.length >= body.pagination.totalResults)
        )
          break;
        if (offset === 9000) incomplete();
      }
    }
    const currencies = unique(
      rows.map((r) => r.localSpend?.currency).filter(Boolean),
    );
    return result(rows, {
      currency: currencies.length === 1 ? currencies[0] : metadata.currency,
    });
  }

  if (q.source === "snapchat_ads") {
    const entity = {
      account: undefined,
      campaign: "campaign",
      ad_group: "adsquad",
      ad: "ad",
    }[q.level];
    const attributes = dimensionKeys.filter(
      (d) => fields.dimensions[d]?.category === "entity_attributes",
    );
    for (const d of attributes)
      if (DEPTH[fields.dimensions[d].levels![0]] > DEPTH[q.level])
        fail(`${d} requires a more detailed report level.`);
    const audiences = dimensionKeys.filter(
      (d) => !["ad", "adsquad", "campaign", ...attributes].includes(d),
    );
    if (audiences.length > 1)
      fail("Snapchat supports one audience report dimension at a time.");
    if (
      dimensionKeys.some(
        (d) => ["ad", "adsquad", "campaign"].includes(d) && d !== entity,
      )
    )
      fail("Select the Snapchat entity dimension matching the report level.");
    let timezone = metadata.timezone;
    if (!timezone) {
      const health = await call("snapchat_health_check", {
        adAccountId: account,
      });
      timezone = health.timezone ?? health.account?.timezone;
    }
    if (!timezone)
      fail(
        "Snapchat account timezone is required to query complete local days.",
      );
    const audience = audiences[0];
    const body = await call("snapchat_get_insights", {
      adAccountId: account,
      level: "adaccounts",
      startTime: snapMidnight(range.start, timezone!),
      endTime: snapMidnight(nextDay(range.end), timezone!),
      granularity: "TOTAL",
      fields: q.metrics,
      ...(entity ? { breakdown: entity } : {}),
      ...(audience
        ? {
            reportDimension:
              audience === "os"
                ? "device_os"
                : audience === "lifestyle_category"
                  ? "interest"
                  : audience,
          }
        : {}),
    });
    const native = body.data;
    if (
      !native ||
      native.paging?.next_link ||
      native.request_status === "ERROR"
    )
      incomplete();
    const wrappers = native.total_stats;
    if (!Array.isArray(wrappers)) incomplete();
    const rows: Row[] = [];
    const walk = (node: Row, context: Row = {}) => {
      if (
        !node ||
        (node.sub_request_status && node.sub_request_status !== "SUCCESS")
      )
        incomplete();
      const ctx = { ...context };
      if (entity && node.id) ctx[entity] = node.id;
      if (
        audience &&
        node[audience === "age" ? "age_bucket" : audience] != null
      )
        ctx[audience] = node[audience === "age" ? "age_bucket" : audience];
      if (node.dimension != null && audience)
        ctx[audience] =
          typeof node.dimension === "object"
            ? (node.dimension.value ?? node.dimension[audience])
            : node.dimension;
      if (node.dimension_value != null && audience)
        ctx[audience] = node.dimension_value;
      if (node.breakdown_stats) {
        for (const children of Object.values(node.breakdown_stats))
          if (Array.isArray(children)) children.forEach((n) => walk(n, ctx));
        return;
      }
      if (node.dimension_stats) {
        for (const n of Array.isArray(node.dimension_stats)
          ? node.dimension_stats
          : Object.values(node.dimension_stats).flat())
          walk(n as Row, ctx);
        return;
      }
      if (node.stats || (audience && ctx[audience] != null)) {
        if (audience && ctx[audience] == null)
          throw new DataError(
            "SOURCE_REPORT_FAILED",
            "Snapchat did not return the requested audience dimension; totals were not duplicated.",
            422,
          );
        rows.push({ ...ctx, ...(node.stats ?? node) });
      }
    };
    for (const wrapper of wrappers) {
      if (
        wrapper.sub_request_status &&
        wrapper.sub_request_status !== "SUCCESS"
      )
        incomplete();
      walk(wrapper.total_stat);
    }
    if (attributes.length && entity) {
      const of = await snapEntities(call, account, entity, attributes.map((d) => SNAP_ENTITY[d].entity));
      for (const row of rows) {
        const found = of(String(row[entity]));
        for (const d of attributes) row[d] = found[SNAP_ENTITY[d].entity]?.[fields.dimensions[d].apiField] ?? null;
      }
    }
    return result(rows, { timezone });
  }

  if (q.source === "x_ads") {
    const entity = {
      account: "ACCOUNT",
      campaign: "CAMPAIGN",
      ad_group: "LINE_ITEM",
      ad: "PROMOTED_TWEET",
    }[q.level];
    let entities: Row[] = q.entity_ids?.map((id) => ({ id })) ?? [];
    if (!entities.length && q.level === "account") entities = [{ id: account }];
    const wanted = dimensionKeys.filter((d) => X_ENTITY_FIELDS[d]);
    const named = dimensionKeys.includes("entity_name");
    for (const d of wanted)
      if (DEPTH[X_ENTITY_LEVELS[X_ENTITY_FIELDS[d][0]][0]] > DEPTH[q.level])
        fail(`${d} requires a more detailed report level.`);

    if (!entities.length) {
      let cursor: string | undefined;
      const seen = new Set<string>();
      for (let page = 0; page < 10; page++) {
        const body = await call(
          q.level === "campaign"
            ? "x_ads_list_campaigns"
            : q.level === "ad"
              ? "x_ads_list_promoted_posts"
              : "x_ads_list_line_items",
          {
            account_id: account,
            count: 1000,
            with_deleted: true,
            ...(cursor ? { cursor } : {}),
          },
        );
        entities.push(...requireRows(body, "data"));
        if (!body.next_cursor) break;
        if (page === 9 || seen.has(body.next_cursor)) incomplete();
        seen.add(body.next_cursor);
        cursor = body.next_cursor;
      }
    }
    const groups = unique(q.metrics.map((m) => fields.metrics[m].category!));
    if (
      q.level === "account" &&
      q.metrics.some(
        (m) =>
          ![
            "engagements",
            "impressions",
            "retweets",
            "replies",
            "likes",
            "follows",
          ].includes(m),
      )
    )
      fail(
        "X only exposes engagement totals at account level. Select campaign, ad_group or ad for billing, video and conversion metrics.",
      );
    const attributes = await xEntities(call, account, q.level, entities, wanted, named, !!q.entity_ids?.length);
    const rows: Row[] = [];
    for (let i = 0; i < entities.length; i += 20) {
      const batch = entities.slice(i, i + 20),
        merged = new Map<string, Row>();
      for (const group of groups) {
        const body = await call("x_ads_get_account_stats", {
          account_id: account,
          entity,
          entity_ids: batch.map((e) => e.id).join(","),
          start_time: range.start + "T00:00:00Z",
          end_time: nextDay(range.end) + "T00:00:00Z",
          granularity: "TOTAL",
          metric_groups: group,
          placement: q.placement ?? "ALL_ON_TWITTER",
        });
        for (const item of requireRows(body, "data")) {
          if (
            !batch.some((e) => e.id === item.id) ||
            !Array.isArray(item.id_data) ||
            item.id_data.length > 1
          )
            incomplete();
          for (const segment of item.id_data) {
            if (segment.segment != null)
              fail("Unexpected segmented X response.");
            const row: Row = merged.get(item.id) ?? {
              entity_id: item.id,
              ...attributes(item.id),
              placement: q.placement ?? "ALL_ON_TWITTER",
            };
            for (const m of q.metrics.filter(
              (m) => fields.metrics[m].category === group,
            )) {
              const v = segment.metrics?.[m];
              if (Array.isArray(v)) {
                if (v.length !== 1) incomplete();
                row[m] = v[0];
              } else row[m] = v;
            }
            merged.set(item.id, row);
          }
        }
      }
      rows.push(...merged.values());
    }
    return result(rows, { timezone: "UTC" });
  }
  throw new DataError(
    "SOURCE_REPORT_UNAVAILABLE",
    "No reporting adapter for this source.",
    422,
  );
}
