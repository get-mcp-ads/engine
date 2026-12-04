import { describe, expect, it, vi } from "vitest";
import { metricDefinitions, apiMetrics, aggregateMetrics, normalizeMetricRow, upstreamMetrics } from "../src/creative-metrics";
import { ADAPTERS, type ToolCall, type PerformanceQuery } from "../src/creative-performance";
import { PMAX_METRIC_FIELDS } from "../src/sources/google_ads/platforms/google-ads/pmax-metrics";
import { PINTEREST_REPORTING_COLUMN_SET } from "../src/sources/pinterest_ads/platforms/pinterest/catalog/api-v5.generated";
import { planQueries } from "../src/sources/meta_ads/platforms/meta/query-planner";
const query: PerformanceQuery = {accountId: "123", since: "2026-07-01", until: "2026-07-31", metrics: ["spend", "conversions", "roas"], limit: 2};

describe("source-specific creative KPI catalogs", () => {
  it("exposes searchable native and calculated metrics for all four advertising sources", () => {
    for (const [platform, minimum] of Object.entries({tiktok_ads: 200, meta_ads: 100, pinterest_ads: 80, google_ads: 25})) {
      const definitions = metricDefinitions(platform);
      expect(definitions.length).toBeGreaterThan(minimum);
      expect(new Set(definitions.map(m => m.key)).size).toBe(definitions.length);
      expect(definitions.every(m => m.category)).toBe(true);
      for (const metric of definitions) expect(apiMetrics([metric.key], platform).length).toBeGreaterThan(0);
    }
    expect(metricDefinitions("tiktok_ads")).toEqual(expect.arrayContaining([
      expect.objectContaining({key:"cta_conversion", aggregation:"sum", attributionType:expect.any(String)}),
      expect.objectContaining({key:"vta_conversion", aggregation:"sum"}),
      expect.objectContaining({key:"engaged_view_through_conversions", aggregation:"sum"}),
      expect.objectContaining({key:"reach", aggregation:"single"}),
      expect.objectContaining({key:"average_video_play", format:"duration"}),
    ]));
  });
  it("sums CTA/VTA/EVTA events across ads and recomputes weighted attribution cost", () => {
    const rows = [
      {spend:20, cta_conversion:2, vta_conversion:4, engaged_view_through_conversions:1},
      {spend:80, cta_conversion:3, vta_conversion:6, engaged_view_through_conversions:3},
    ];
    expect(aggregateMetrics(rows, ["cta_conversion", "vta_conversion", "engaged_view_through_conversions", "cost_per_cta_conversion", "cost_per_engaged_view_through_conversion"], "tiktok_ads"))
      .toEqual({cta_conversion:5, vta_conversion:10, engaged_view_through_conversions:4, cost_per_cta_conversion:20, cost_per_engaged_view_through_conversion:25});
    expect(upstreamMetrics(["cost_per_vta_purchase"])).toEqual(["spend", "impressions", "vta_purchase"]);
    expect(aggregateMetrics([{spend:0, cta_conversion:0}], ["cta_conversion", "cost_per_cta_conversion"], "tiktok_ads"))
      .toEqual({cta_conversion:0, cost_per_cta_conversion:null});
  });
  it("recomputes retention from summed video counters; missing data never becomes zero", () => {
    const rows = [{video_views_p25:100, video_views_p50:40}, {video_views_p25:300, video_views_p50:260}];
    expect(aggregateMetrics(rows, ["holdRate", "dropOffP25ToP50"], "tiktok_ads")).toEqual({holdRate:75, dropOffP25ToP50:25});
    expect(aggregateMetrics([{video_views_p25:100}], ["holdRate"], "tiktok_ads")).toEqual({holdRate:null});
    expect(aggregateMetrics([{average_video_play:1}, {average_video_play:10}], ["average_video_play"], "tiktok_ads")).toEqual({average_video_play:null});
  });
  it("only requests Google asset-compatible metrics and normalizes raw micros and fractions", () => {
    for (const definition of metricDefinitions("google_ads")) {
      expect(apiMetrics([definition.key], "google_ads").every(key => (PMAX_METRIC_FIELDS as readonly string[]).includes(key))).toBe(true);
    }
    const metrics = ["spend", "revenue", "averageCpc", "conversionsFromInteractionsRate", "viewThroughConversions"];
    expect(normalizeMetricRow({costMicros:"12000000", conversionsValue:60, averageCpc:"1500000", conversionsFromInteractionsRate:0.025, viewThroughConversions:"3"}, metrics, "google_ads"))
      .toMatchObject({spend:12, revenue:60, averageCpc:1.5, conversionsFromInteractionsRate:2.5, viewThroughConversions:3});
    expect(metricDefinitions("google_ads").some(m => /shopping|keyword|shorts/i.test(m.label))).toBe(false);
  });
  it("extracts Meta action types without adding overlapping purchase counters", () => {
    const raw = {spend:"50", impressions:"1000", actions:[{action_type:"offsite_conversion.fb_pixel_purchase", value:"2"}, {action_type:"omni_purchase", value:"3"}], action_values:[{action_type:"offsite_conversion.fb_pixel_purchase", value:"120"}], video_avg_time_watched_actions:[{action_type:"video_view",value:"4.25"}]};
    const metrics = ["conversions", "roas", "leads", "video_avg_watch_time"];
    const normal = normalizeMetricRow(raw, metrics, "meta_ads");
    expect(aggregateMetrics([normal], metrics, "meta_ads")).toEqual({conversions:2, roas:2.4, leads:0, video_avg_watch_time:4.25});
    expect(normalizeMetricRow({}, ["leads"], "meta_ads").leads).toBeNull();
    const quiet = normalizeMetricRow({spend: "50", impressions: "900"}, ["spend", "conversions", "roas"], "meta_ads");
    expect(quiet.conversions).toBe(0);
    expect(aggregateMetrics([normal, quiet], ["spend", "roas"], "meta_ads").roas).not.toBeNull();
    for (const metric of metricDefinitions("meta_ads")) {
      const plan = planQueries({adAccountId:"act_123", level:"ad", metrics:apiMetrics([metric.key], "meta_ads"), breakdowns:[], timeRange:{since:query.since,until:query.until}});
      expect(plan.errors, metric.key).toEqual([]);
    }
  });
  it("uses validated Pinterest columns, converting monetary values once and retaining attribution boundaries", () => {
    for (const definition of metricDefinitions("pinterest_ads")) expect(apiMetrics([definition.key], "pinterest_ads").every(key => PINTEREST_REPORTING_COLUMN_SET.has(key)), definition.key).toBe(true);
    const metrics = ["checkoutValue", "checkout", "aov", "engagementRate", "holdRate"];
    const normal = normalizeMetricRow({TOTAL_CHECKOUT_VALUE_IN_MICRO_DOLLAR:"100000000", TOTAL_CHECKOUT:"4", ENGAGEMENT_RATE:0.03, TOTAL_VIDEO_P25_COMBINED:100, TOTAL_VIDEO_P50_COMBINED:40}, metrics, "pinterest_ads");
    expect(aggregateMetrics([normal], metrics, "pinterest_ads")).toEqual({checkoutValue:100, checkout:4, aov:25, engagementRate:3, holdRate:40});
  });
});

describe("Meta and Pinterest gallery reports", () => {
  it("joins Meta reports to targeted ads, keeping differently named ads separate when they share an upload", async () => {
    const call = vi.fn<ToolCall>(async (name, args) => {
      if (name === "meta_get_insights") {
        expect(args).toMatchObject({level:"ad", timeRange:{since:query.since, until:query.until}, timeIncrement:"all_days"});
        expect(args.metrics).toEqual(expect.arrayContaining(["purchases", "purchase_value"]));
        return {data:[{ad_id:"a",ad_name:"Prospecting",spend:20,impressions:200,actions:[{action_type:"offsite_conversion.fb_pixel_purchase",value:2}],action_values:[{action_type:"offsite_conversion.fb_pixel_purchase",value:60}]},{ad_id:"b",spend:80,impressions:800,actions:[],action_values:[]},{ad_id:"idle",spend:0,impressions:0}]};
      }
      if (name === "meta_get_creative_assets") { expect(args.adIds).toEqual(["b","a"]); return {assets:[{source_type:"ad",ad_id:"a",ad_name:"Prospecting",creative_id:"shared",creative_name:"upload.png",image_url:"https://scontent.xx.fbcdn.net/a.jpg"},{source_type:"ad",ad_id:"b",ad_name:"Retargeting",creative_id:"shared",image_url:"https://scontent.xx.fbcdn.net/a.jpg"}]}; }
      return {currency:"EUR"};
    });
    const result = await ADAPTERS.meta_ads!(call, query);
    expect(result.creatives.map(c => c.name)).toEqual(["Retargeting", "Prospecting"]);
    expect(result.creatives.map(c => c.metrics.conversions)).toEqual([0,2]);
    expect(result.creatives.map(c => c.metrics.roas)).toEqual([0,3]);
    expect(result.totals?.spend).toBe(100); expect(result.currency).toBe("EUR");
  });
  it("joins Pinterest by ad ID, routes async-only conversion columns and preserves missing previews", async () => {
    const call = vi.fn<ToolCall>(async (name,args) => {
      if (name === "pinterest_run_report") { expect(args).toMatchObject({level:"AD", granularity:"TOTAL", executionMode:"async"}); return {rows:[{AD_ID:"a",AD_NAME:"Summer sales",SPEND_IN_DOLLAR:10,IMPRESSION_1:100,TOTAL_VIDEO_P25_COMBINED:80,TOTAL_VIDEO_P50_COMBINED:20}]}; }
      if (name === "pinterest_list_ad_creatives") {expect(args).toMatchObject({adIds:["a"],includeArchived:true,excludeCatalogFormats:false});return {creatives:[]};}
      return {accounts:[{id:"123",currency:"GBP"}]};
    });
    const result = await ADAPTERS.pinterest_ads!(call, {...query,metrics:["holdRate", "addToCart"]});
    expect(result.creatives[0]).toMatchObject({name:"Summer sales",nameSource:"ad",metrics:{holdRate:25},thumbnail:null,ads:1});
    expect(result.currency).toBe("GBP"); expect(result.coverage.partial).toBe(true);
  });
});
