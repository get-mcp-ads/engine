import { z } from "zod";
import { AppleAdsClient } from "@get-mcp-ads/db/apple-ads";
import type { ToolShape } from "../../registry";
import { renamePreview } from "../../rename";

type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (args: Record<string, unknown>) => Promise<unknown>): void };
export const DEFERRED_APPLE_WRITES = new Set(["create_campaign", "create_adgroup", "create_keyword", "create_account", "update_campaign", "update_adgroup", "update_keyword"].map(name => `apple_ads_${name}`));
export type AppleConfig = { accessToken: string };
const id = z.string().regex(/^[1-9]\d{0,14}$/).describe("Apple numeric ID, as a string.");
const account = { adAccountId: id.describe("A selected Apple Ads ad account from list_accounts.") };
const name = z.string().trim().min(1).max(200).describe("Name displayed in Apple Ads.");
const amount = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/).refine(v => Number(v) > 0, "Amount must be positive.");
const money = z.object({ amount: amount.describe("Positive decimal amount in major currency units."), currency: z.string().regex(/^[A-Z]{3}$/).describe("Account currency, ISO 4217.") }).strict().describe("Positive decimal amount and the ad account currency.");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, "Use a real date.");
const paging = { offset: z.number().int().min(0).max(1_000_000).default(0), limit: z.number().int().min(1).max(1000).default(100) };
const confirmation = { confirm: z.boolean().default(false).describe("False previews. True applies the approved change once. Do not blindly retry a write after a timeout.") };
const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });
const filter = (field: string, value: unknown) => ({ field, operator: "EQUALS", value });
const page = (a: Record<string, any>) => ({ offset: a.offset, pageSize: a.limit, fetchTotalCount: true });

function register(c: Collector, suffix: string, description: string, shape: ToolShape, fn: (a: Record<string, any>) => Promise<unknown>) {
  const schema = z.object({ ...account, ...shape }).strict();
  c.tool(`apple_ads_${suffix}`, description, schema.shape, async args => fn(schema.parse(args)));
}

async function campaign(api: AppleAdsClient, accountId: string, campaignId: string) {
  const { result } = await api.request(`/campaigns/${campaignId}`, accountId);
  if (String(result.adAccountId) !== accountId) throw new Error("Campaign does not belong to the selected Apple ad account.");
  return result;
}
async function adgroup(api: AppleAdsClient, accountId: string, adGroupId: string) {
  const { result } = await api.request(`/adgroups/${adGroupId}`, accountId);
  if (!result.campaignId) throw new Error("Ad group has no accessible parent campaign.");
  await campaign(api, accountId, String(result.campaignId));
  return result;
}
async function keyword(api: AppleAdsClient, accountId: string, keywordId: string) {
  const { result } = await api.request(`/keywords/${keywordId}`, accountId);
  if (!result.adGroupId) throw new Error("Keyword has no accessible parent ad group.");
  await adgroup(api, accountId, String(result.adGroupId));
  return result;
}

export function registerAppleReads(c: Collector, config: AppleConfig) {
  const api = new AppleAdsClient(config.accessToken);
  register(c, "get_account", "Read the selected Apple ad account, including native currency, timezone and billing configuration.", {}, async a => ok(await api.request(`/ad-accounts/${a.adAccountId}`, a.adAccountId)));
  register(c, "get_campaigns", "Read a page of Apple app campaigns, including paused campaigns. Native pagination is returned; offset/limit do not imply a complete account export.", { ...paging, status: z.enum(["PAUSED", "ENABLED"]).optional() }, async a => ok(await api.request("/campaigns/query", a.adAccountId, { pagination: page(a), ...(a.status ? { filters: [filter("status", a.status)] } : {}) })));
  register(c, "get_campaign", "Read one Apple campaign and verify its account membership.", { campaignId: id }, async a => ok(await campaign(api, a.adAccountId, a.campaignId)));
  register(c, "get_adgroups", "Read a page of ad groups belonging to one Apple campaign.", { campaignId: id, ...paging }, async a => {
    await campaign(api, a.adAccountId, a.campaignId);
    return ok(await api.request("/adgroups/query", a.adAccountId, { filters: [filter("campaignId", a.campaignId)], pagination: page(a) }));
  });
  register(c, "get_keywords", "Read a page of positive keywords belonging to one Apple ad group.", { adGroupId: id, ...paging }, async a => {
    await adgroup(api, a.adAccountId, a.adGroupId);
    return ok(await api.request("/keywords/query", a.adAccountId, { filters: [filter("adGroupId", a.adGroupId)], pagination: page(a) }));
  });
  register(c, "get_app", "Read App Store app metadata available to the selected Apple ad account.", { adamId: id }, async a => ok(await api.request(`/apps/${a.adamId}`, a.adAccountId)));
  register(c, "get_app_eligibility", "Check an app's advertising eligibility and available storefronts before creating a campaign.", { adamId: id }, async a => ok(await api.request("/eligibilities/apps/query", a.adAccountId, { filters: [filter("adamId", a.adamId)], pagination: { offset: 0, pageSize: 100 } })));
  register(c, "get_report", "Read native Apple campaign, ad group, ad, keyword or search-term performance for explicit campaigns. Preserves spend currency, attribution metrics, timezone, native grand totals and pagination. Never sum ratios or assume a page is the entire account. Monthly/weekly/daily historical reports are supported subject to Apple retention. Omit granularity for period totals. Campaign reports accept up to 20 campaigns; other levels require exactly one campaign per call.", {
    campaignIds: z.array(id).min(1).max(20).describe("Campaign IDs: up to 20 for campaigns; exactly one for adgroups, ads, keywords or searchterms."), level: z.enum(["campaigns", "adgroups", "ads", "keywords", "searchterms"]).default("campaigns"),
    startDate: date, endDate: date, timeZone: z.enum(["ORTZ", "UTC"]).default("ORTZ").describe("Report timezone: account timezone (ORTZ) or UTC."),
    granularity: z.enum(["HOURLY", "DAILY", "WEEKLY", "MONTHLY"]).optional(),
    fields: z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/).max(100)).min(1).max(100).optional().describe("Native metric names. Omit to retrieve all native metrics; Apple validates availability."),
    groupBy: z.array(z.enum(["deviceClass", "ageRange", "gender", "countryCode", "adminArea", "locality", "storefront", "countryOrRegion"])).min(1).max(3).optional().describe("Native demographic or geographic grouping dimensions."), ...paging,
  }, async a => {
    validateAppleReport(a);
    for (const campaignId of new Set<string>(a.campaignIds)) await campaign(api, a.adAccountId, campaignId);
    const result = await api.request(`/reports/apps/${a.level}/query`, a.adAccountId, {
      filters: [a.level === "campaigns" ? { field: "id", operator: "IN", value: [...new Set(a.campaignIds)] } : filter("campaignId", a.campaignIds[0])], pagination: { offset: a.offset, pageSize: a.limit },
      timeRange: { start: a.startDate, end: a.endDate, timeZone: a.timeZone, ...(a.granularity ? { granularity: a.granularity } : {}) },
      ...(a.fields ? { fields: a.fields } : {}), ...(a.groupBy ? { groupBy: a.groupBy } : {}), options: { includeRows: ["GRAND_TOTAL"] },
    });
    return ok({ adAccountId: a.adAccountId, campaignIds: a.campaignIds, startDate: a.startDate, endDate: a.endDate, timeZone: a.timeZone, granularity: a.granularity ?? null,
      ...result, requestedPage: { offset: a.offset, limit: a.limit }, note: "Native totals and pagination are preserved. This page is scoped only to the requested campaigns." });
  });
}

export function validateAppleReport(a: Record<string, any>, now = Date.now()) {
  const start = Date.parse(a.startDate), end = Date.parse(a.endDate), day = 86_400_000;
  const today = Math.floor(now / day) * day;
  if (start > end || end > today) throw new Error("Choose an ordered date range ending no later than today.");
  if (a.level === "searchterms" && a.timeZone !== "ORTZ") throw new Error("Apple search-term reports require ORTZ.");
  if (a.level && a.level !== "campaigns" && a.campaignIds?.length !== 1) throw new Error("Apple adgroup, ad, keyword and search-term reports require exactly one campaignId per call. Call once per campaign; each response has its own totals and pagination.");
  const permitted = a.level === "ads" ? ["storefront", "countryOrRegion"] : ["keywords", "searchterms"].includes(a.level) ? ["deviceClass", "storefront", "countryOrRegion"] : null;
  if (permitted && a.groupBy?.some((v: string) => !permitted.includes(v))) throw new Error("This grouping is not supported for the selected Apple report level.");
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
async function snapshot(value: unknown) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(value)));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export function registerAppleWrites(c: Collector, config: AppleConfig) {
  const api = new AppleAdsClient(config.accessToken);
  const create = async (a: Record<string, any>, path: string, body: Record<string, unknown>, context: string | null = a.adAccountId) => {
    if (!a.confirm) return ok({ applied: false, preview: body, accountContext: a.adAccountId, note: "Repeat with confirm:true only after approval. Creations are not automatically retried; newly created ad accounts must be selected in Sources before use." });
    return ok({ applied: true, ...await api.request(path, context ?? undefined, body, "POST", true) });
  };
  register(c, "create_campaign", "Create an App Store search-results campaign in PAUSED state. Requires an eligible app, explicit currency, budget and countries. Preview before confirming; no delivery is enabled by creation.", {
    name, adamId: id, dailyBudget: money, countries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).max(100).describe("Eligible target storefront country codes, such as FR."), ...confirmation,
  }, async a => {
    const acc = await api.request(`/ad-accounts/${a.adAccountId}`, a.adAccountId);
    if (acc.result.currency !== a.dailyBudget.currency) throw new Error("Budget currency must match the Apple ad account currency.");
    return create(a, "/campaigns", { name: a.name, adAccountId: Number(a.adAccountId), promotedObjectType: "APPSTORE_APP", promotedObjectId: a.adamId,
      billingEvent: "TAPS", dailyBudget: { value: a.dailyBudget }, targeting: { countryOrRegion: { include: a.countries }, supplyPlacement: { include: ["APPSTORE_SEARCH_RESULTS"] } },
      bidStrategy: { bidStrategyType: "MANUAL_CPT", bidStrategyGoal: "TAP" }, status: "PAUSED" });
  });
  register(c, "create_adgroup", "Create a PAUSED manual-CPT Apple ad group under a verified campaign. Automated keyword targeting is disabled.", { campaignId: id, name, bid: money, ...confirmation }, async a => {
    const parent = await campaign(api, a.adAccountId, a.campaignId);
    const currency = (parent.dailyBudget as { value?: { currency?: string } } | undefined)?.value?.currency;
    if (currency && currency !== a.bid.currency) throw new Error("Bid currency must match campaign currency.");
    return create(a, "/adgroups", { campaignId: Number(a.campaignId), name: a.name, pricingModel: "CPT", bidStrategy: { bidStrategyType: "MANUAL_CPT", bidStrategyGoal: "TAP", bid: a.bid }, automatedKeywordsOptIn: false, status: "PAUSED" });
  });
  register(c, "create_keyword", "Create a PAUSED positive keyword in a verified Apple ad group. Preview before confirming.", { adGroupId: id, text: z.string().trim().min(1).max(80).describe("Keyword text."), matchType: z.enum(["EXACT", "BROAD"]).describe("Apple keyword match type."), bid: money, ...confirmation }, async a => {
    await adgroup(api, a.adAccountId, a.adGroupId);
    return create(a, "/keywords", { adGroupId: Number(a.adGroupId), text: a.text, matchType: a.matchType, bid: a.bid, status: "PAUSED" });
  });
  register(c, "create_account", "Create an additional Apple ad account in the authorizing user's organization. Requires a selected anchor account in that same organization and Apple account-creation permissions. Currency, timezone and billing are inherited; no app delegations or delivery are configured. Select the new account separately in Sources.", { name, ...confirmation }, async a => {
    const [me, acls] = await Promise.all([api.request<{ orgId: number }>("/me"), api.acls()]);
    const anchor = acls.find(row => String(row.adAccount.id) === a.adAccountId);
    if (!anchor || String(anchor.adAccount.orgId) !== String(me.result.orgId)) throw new Error("Account creation requires an anchor account in the authorizing user's organization.");
    return create(a, "/ad-accounts", { name: a.name, productFeatures: ["APPSTORE_APP_MANUAL"] }, null);
  });
  for (const entity of ["campaign", "adgroup", "keyword"] as const) {
    register(c, `update_${entity}`, `Update an Apple ${entity}. Preview returns expectedSnapshot; confirm with that snapshot to reject changed resources or changed payloads. ENABLED may cause advertising spend.`, {
      entityId: id, ...(entity !== "keyword" ? { name: name.optional().describe("Replacement name.") } : {}), status: z.enum(["PAUSED", "ENABLED"]).optional().describe("Desired status. ENABLED may cause spend if parents permit delivery."),
      ...(entity === "campaign" ? { dailyBudget: money.optional().describe("Replacement daily budget, in the account currency.") } : entity === "keyword" ? { bid: money.optional().describe("Replacement keyword bid, in the account currency.") } : {}),
      expectedSnapshot: z.string().regex(/^[a-f0-9]{64}$/).optional().describe("Snapshot returned by the preview for this exact resource and requested change; required when confirming."), ...confirmation,
    }, async a => {
      const current = await ({ campaign, adgroup, keyword }[entity])(api, a.adAccountId, a.entityId);
      const body = { ...(a.name ? { name: a.name } : {}), ...(a.status ? { status: a.status } : {}), ...(a.dailyBudget ? { dailyBudget: { value: a.dailyBudget } } : {}), ...(a.bid ? { bid: a.bid } : {}) };
      if (!Object.keys(body).length) throw new Error("Choose at least one field to update.");
      const expectedSnapshot = await snapshot({ account: a.adAccountId, entity, id: a.entityId, current, body });
      if (!a.confirm) return ok({ applied: false, current, change: body, expectedSnapshot, activationMaySpend: a.status === "ENABLED" });
      if (a.expectedSnapshot !== expectedSnapshot) throw new Error("Missing or stale snapshot. Preview the exact change again before confirming.");
      const response = await api.request(`/${entity === "adgroup" ? "adgroups" : `${entity}s`}/${a.entityId}`, a.adAccountId, body, "PUT", true);
      return ok({ applied: true, ...response, note: "Apple acknowledged the update. Read back the entity before making dependent changes." });
    });
  }
  const renames = [
    ["campaign", "campaignId", "campaigns", campaign],
    ["adgroup", "adGroupId", "adgroups", adgroup],
    ["ad", "adId", "ads", ad],
    ["ad_account", null, "ad-accounts", null],
  ] as const;
  for (const [entity, param, path, read] of renames) {
    const tool = `apple_ads_rename_${entity}`;
    const label = entity === "adgroup" ? "ad group" : entity.replace("_", " ");
    register(c, `rename_${entity}`, `Rename an Apple ${label}. The name is the only thing that changes. Previews by default.`, {
      ...(param ? { [param]: id } : {}), name: name.describe(`New ${label} name.`), ...confirmation,
    }, async a => {
      const target = param ? String(a[param]) : String(a.adAccountId);
      const current = read ? await read(api, a.adAccountId, target) : (await api.request(`/ad-accounts/${a.adAccountId}`, a.adAccountId)).result;
      if (!a.confirm) return ok(renamePreview(tool, target, a.name, { currentName: current?.name ?? null }));
      const response = await api.request(`/${path}/${target}`, a.adAccountId, { name: a.name }, "PUT", true);
      return ok({ applied: true, action: tool, ...response });
    });
  }
}

async function ad(api: AppleAdsClient, accountId: string, adId: string) {
  const { result } = await api.request(`/ads/${adId}`, accountId);
  if (!result.adGroupId) throw new Error("Ad has no accessible parent ad group.");
  await adgroup(api, accountId, String(result.adGroupId));
  return result;
}
