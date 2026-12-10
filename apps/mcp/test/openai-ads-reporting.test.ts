import { describe, expect, it, vi } from "vitest";
import {
  OpenAIAdsClient, OPENAI_ADS_BREAKDOWNS, openaiAdsAttributionSchema,
  type OpenAIAdsAttributionInput, type OpenAIAdsReportQuery,
} from "@get-mcp-ads/db/openai-ads";
import { reportSchema } from "@get-mcp-ads/data";
import { REPORT_CATALOG, validateReportFields } from "@get-mcp-ads/data/catalog";
import { sheetConfigSchema, resolveSheetQuery } from "@get-mcp-ads/data/sheets";
import { collect } from "../src/registry";
import { extractSourceReport } from "../src/data-reports";

const id = "adacct_reporting";
const config = { accessToken: "synthetic-key", verifiedAccountId: id, allowedAccountIds: [id] };
const query: OpenAIAdsReportQuery = { adAccountId: id, since: "2026-10-14", until: "2026-10-15", level: "campaign", metrics: ["spend", "ctr"], timeGranularity: "daily" };
const response = (data: Record<string, unknown>[], has_more = false, last_id = "next") => new Response(JSON.stringify({data, has_more, last_id}));
const attribution = {attribution_window_days: 7, view_through_attribution_window_days: 0, attribution_time_basis: "conversion_time"} as const;

describe("ChatGPT Ads segmented delivery", () => {
  it.each([
    {breakdown: "country" as const, dimension: "country_name", value: "France", field: "country.name"},
    {breakdown: "device" as const, dimension: "device_type", value: "mobile", field: "device.type"},
    {breakdown: "platform" as const, dimension: "platform", value: "web", field: "platform"},
  ])("uses $breakdown values rather than repeated campaign totals", async ({breakdown, dimension, value, field}) => {
    const fetcher = vi.fn(async () => response([{[dimension]: value, campaign_id: "cmpn_1", spend: 999, campaign_spend: 999, ctr: 0.9, [`${breakdown}_spend`]: 12.5, [`${breakdown}_ctr`]: 0.04}]));
    const r = await new OpenAIAdsClient(config.accessToken, {...config, fetch: fetcher}).insights({...query, breakdown});
    expect(r.rows[0]).toMatchObject({[breakdown]: value, spend: 12.5, ctr: 0.04});
    const params = new URL(fetcher.mock.calls[0][0]).searchParams;
    expect(params.getAll("segments[]")).toEqual([breakdown]);
    expect(params.getAll("fields[]")).toEqual(["campaign.id", "campaign.name", "metadata.readable_time", field, `${breakdown}.spend`, `${breakdown}.ctr`]);
    expect(r.breakdown).toBe(breakdown);
  });

  it("retains null metrics and the native unknown-country bucket", async () => {
    const fetcher = vi.fn(async () => response([{country_name: null, spend: 900, country_spend: null}]));
    const r = await new OpenAIAdsClient(config.accessToken, {...config, fetch: fetcher}).insights({...query, breakdown: "country"});
    expect(r.rows[0]).toMatchObject({country: null, spend: null, ctr: null});
  });

  it("fails if the provider returns entity totals without the requested dimension", async () => {
    const fetcher = vi.fn(async () => response([{spend: 900, campaign_id: "cmpn_1"}]));
    await expect(new OpenAIAdsClient(config.accessToken, {...config, fetch: fetcher}).insights({...query, breakdown: "country"})).rejects.toMatchObject({code: "INVALID_RESPONSE"});
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each(OPENAI_ADS_BREAKDOWNS)("rejects conversions in the %s delivery report before any network call", async breakdown => {
    const fetcher = vi.fn();
    await expect(new OpenAIAdsClient(config.accessToken, {...config, fetch: fetcher}).insights({...query, breakdown, metrics: ["spend", "conversions"]})).rejects.toMatchObject({code: "UNSUPPORTED_BREAKDOWN_METRICS"});
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps segmentation and attribution unchanged on later pages", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response([{country_name: "France", country_spend: 10}], true, "second")).mockResolvedValueOnce(response([{country_name: "Canada", country_spend: 20}]));
    const r = await new OpenAIAdsClient(config.accessToken, {...config, fetch: fetcher}).insights({...query, metrics: ["spend"], breakdown: "country", attribution});
    expect(r.rows.map(row => row.spend)).toEqual([10, 20]);
    const first = new URL(fetcher.mock.calls[0][0]), second = new URL(fetcher.mock.calls[1][0]);
    expect(second.searchParams.get("after")).toBe("second");
    second.searchParams.delete("after");
    expect(second.searchParams.toString()).toBe(first.searchParams.toString());
  });
});

describe("ChatGPT Ads configurable reporting attribution", () => {
  const combinations = [7,14,30].flatMap(click => [0,1].flatMap(view => ["ad_event_time","conversion_time"].map(basis => [click,view,basis] as const)));
  it.each(combinations)("passes %i click days, %i view days and %s without modifying campaigns", async (click, view, basis) => {
    const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response([]));
    const selected = {attribution_window_days: click, view_through_attribution_window_days: view, attribution_time_basis: basis} as OpenAIAdsAttributionInput;
    const r = await new OpenAIAdsClient(config.accessToken, {...config, fetch: fetcher}).insights({...query, metrics: ["conversions", "order_created_roas"], attribution: selected});
    const params = new URL(fetcher.mock.calls[0][0]).searchParams;
    for (const [key,value] of Object.entries(selected)) expect(params.get(key)).toBe(String(value));
    expect(fetcher.mock.calls[0][1]?.method).toBe("GET");
    expect(r.attributionSettings).toEqual(selected);
    expect(r.attribution).toContain(basis === "conversion_time" ? "conversion date" : "ad interaction date");
    expect(r.rows).toEqual([]);
  });

  it("defaults omitted attribution fields independently and keeps old callers valid", async () => {
    expect(openaiAdsAttributionSchema.parse({view_through_attribution_window_days: 0})).toEqual({...attribution, attribution_window_days: 30, attribution_time_basis: "ad_event_time"});
    const r = await new OpenAIAdsClient(config.accessToken, {...config, fetch: async () => response([])}).insights(query);
    expect(r.attributionSettings).toEqual({attribution_window_days: 30, view_through_attribution_window_days: 1, attribution_time_basis: "ad_event_time"});
  });

  it.each([{attribution_window_days: 1}, {view_through_attribution_window_days: 7}, {attribution_time_basis: "utc"}, {unknown: true}])("rejects unsupported attribution %j before networking", async invalid => {
    const fetcher = vi.fn();
    await expect(new OpenAIAdsClient(config.accessToken, {...config, fetch: fetcher}).insights({...query, attribution: invalid as OpenAIAdsAttributionInput})).rejects.toMatchObject({code: "INVALID_ATTRIBUTION"});
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("ChatGPT Ads reporting through MCP, Data and Sheets", () => {
  it("returns corrective reporting guidance rather than an access incident for an unsupported metric", async () => {
    const fetcher = vi.fn();
    const tool = collect("openai_ads", {...config, fetch: fetcher}).find(t => t.name === "openai_ads_get_insights")!;
    const result: any = await tool.handler({...query, breakdown: "platform", metrics: ["conversions"]});
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text).error).toMatchObject({code: "UNSUPPORTED_BREAKDOWN_METRICS", status: 400, recoverable: true, human_action_required: false, next_action: expect.stringContaining("Correct the requested report parameters")});
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("carries a country report from the native response through MCP into a correctly scaled export", async () => {
    const fetcher = vi.fn(async () => response([{campaign_id: "cmpn_1", campaign_name: "Campaign", readable_time: "2026-10-14", country_name: "France", spend: 999, country_spend: 12.5, country_ctr: 0.04, country_cpc: null}]));
    const tool = collect("openai_ads", {...config, fetch: fetcher}).find(t => t.name === "openai_ads_get_insights")!;
    const call = vi.fn(async (_name: string, args: Record<string, unknown>) => {
      const r = await tool.handler(args) as any;
      expect(r.isError).not.toBe(true);
      return JSON.parse(r.content[0].text);
    });
    const r = await extractSourceReport(call, {source: "openai_ads", account_ids: [id], date_range: {start: query.since, end: query.until}, dimensions: ["date", "campaign_id", "country"], metrics: ["spend", "ctr", "cpc"], openai_ads_options: attribution}, id, query.since, {currency: "EUR", timezone: "Europe/Paris"});
    expect(r.rows).toEqual([{source: "openai_ads", account_id: id, currency: "EUR", timezone: "Europe/Paris", date: query.since, campaign_id: "cmpn_1", country: "France", spend: 12.5, ctr: 4, cpc: null}]);
    expect(call.mock.calls[0][1]).toMatchObject({breakdown: "country", attribution});
    expect(r.metadata.openai_ads).toEqual({breakdown: "country", attribution});
    expect(r.metadata.warnings.join(" ")).toContain("view-through excluded");
    expect(r.metadata.warnings.join(" ")).not.toContain("30-day click / 1-day view");
  });

  it("keeps missing conversion values unavailable with the selected report clock", async () => {
    const call = vi.fn(async () => ({rows: [{campaign_id: "cmpn_1", conversions: null, order_created_roas: null}], truncated: false}));
    const r = await extractSourceReport(call, {source: "openai_ads", account_ids: [id], date_range: {start: query.since, end: query.until}, dimensions: ["campaign_id"], metrics: ["conversions", "order_created_roas"], openai_ads_options: attribution}, id, query.since);
    expect(r.rows[0]).toMatchObject({conversions: null, order_created_roas: null});
    expect(call.mock.calls[0][1]).toMatchObject({since: query.since, until: query.until, timeGranularity: "none", attribution});
  });

  it("rejects mixed breakdowns and cross-provider attribution before extraction", async () => {
    const base = reportSchema.parse({source: "openai_ads", account_ids: [id], date_range: {start: query.since, end: query.until}});
    expect(() => validateReportFields({...base, dimensions: ["country", "device"]})).toThrow("one country, device or platform");
    expect(() => validateReportFields({...base, source: "google_ads", openai_ads_options: attribution})).toThrow("only used by ChatGPT Ads");
    const call = vi.fn();
    await expect(extractSourceReport(call, {...base, dimensions: ["platform"], metrics: ["conversions"]}, id, query.since)).rejects.toMatchObject({code: "INVALID_FIELDS"});
    expect(call).not.toHaveBeenCalled();
  });

  it("retains the exact breakdown and attribution on successive saved Sheets refreshes", () => {
    const saved = sheetConfigSchema.parse({name: "ChatGPT Ads by device", query: {source: "openai_ads", account_ids: [id], dimensions: ["date", "device"], metrics: ["spend", "clicks"], openai_ads_options: attribution}, period: {type: "rolling", days: 7}, schedule: {type: "daily", timezone: "Europe/Paris"}});
    const restored = sheetConfigSchema.parse(JSON.parse(JSON.stringify(saved)));
    const first = resolveSheetQuery(restored, new Date("2026-10-19T10:00:00Z")), next = resolveSheetQuery(restored, new Date("2026-10-20T10:00:00Z"));
    expect(first.date_range).toEqual({start: "2026-10-12", end: "2026-10-18"});
    expect(next.date_range).toEqual({start: "2026-10-13", end: "2026-10-19"});
    for (const q of [first,next]) {
      expect(q.openai_ads_options).toEqual(attribution);
      expect(q.dimensions).toEqual(["date","device"]);
      expect(() => validateReportFields(q)).not.toThrow();
    }
  });

  it("advertises supported options and their restrictions in the source catalog", () => {
    const catalog = REPORT_CATALOG.openai_ads;
    expect(catalog.dimensions).toEqual(expect.arrayContaining(["country","device","platform"]));
    expect(catalog.query_options?.openai_ads_options).toEqual({attribution_window_days: [7,14,30], view_through_attribution_window_days: [0,1], attribution_time_basis: ["ad_event_time","conversion_time"]});
    expect(catalog.notes.join(" ")).toContain("Separate breakdowns are never joined");
  });
});

describe("ChatGPT Ads reach and frequency", () => {
  it("requests reach at the report level, reads flat or level-prefixed keys and says reach is not additive", async () => {
    const fetcher = vi.fn(async () => response([{campaign_id: "cmpn_1", reach: 1200, frequency: 2.5}, {campaign_id: "cmpn_2", campaign_reach: 300, campaign_unique_ctr: 0.02}]));
    const r = await new OpenAIAdsClient(config.accessToken, {...config, fetch: fetcher}).insights({...query, timeGranularity: "none", metrics: ["reach", "frequency", "unique_ctr"]});
    expect(r.rows).toMatchObject([{reach: 1200, frequency: 2.5}, {reach: 300, unique_ctr: 0.02}]);
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.getAll("fields[]")).toEqual(expect.arrayContaining(["campaign.reach", "campaign.frequency", "campaign.unique_ctr"]));
    expect(r.notes.join(" ")).toContain("not additive");
  });

  it("segments reach by country and exports unique CTR as percent", async () => {
    const fetcher = vi.fn(async () => response([{campaign_id: "cmpn_1", campaign_name: "Campaign", country_name: "France", reach: 9999, country_reach: 800, country_unique_ctr: 0.05, country_cost_per_1000_reached: 12}]));
    const tool = collect("openai_ads", {...config, fetch: fetcher}).find(t => t.name === "openai_ads_get_insights")!;
    const call = vi.fn(async (_name: string, args: Record<string, unknown>) => JSON.parse(((await tool.handler(args)) as any).content[0].text));
    const r = await extractSourceReport(call, {source: "openai_ads", account_ids: [id], date_range: {start: query.since, end: query.until}, dimensions: ["campaign_id", "country"], metrics: ["reach", "unique_ctr", "cost_per_1000_reached"]}, id, query.since);
    expect(r.rows[0]).toMatchObject({country: "France", reach: 800, unique_ctr: 5, cost_per_1000_reached: 12});
    expect(r.metadata.warnings.join(" ")).toContain("not additive");
    expect(REPORT_CATALOG.openai_ads.metrics).toEqual(expect.arrayContaining(["reach", "frequency", "click_reach", "total_frequency", "unique_cpc"]));
  });
});
