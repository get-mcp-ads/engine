import { afterEach, describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { collect } from "../src/registry";
import { MetaClient } from "../src/sources/meta_ads/platforms/meta/client";
import { getBusinessAssets } from "../src/sources/meta_ads/platforms/meta/business-assets";
import {
  measurementParams,
  reportingEvidence,
} from "../src/sources/meta_ads/platforms/meta/reporting-context";
const res = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status });
afterEach(() => vi.unstubAllGlobals());
const client = () => new MetaClient("PRIVATE_TOKEN");
async function tool(name: string, args: Record<string, unknown>) {
  const t = collect("meta_ads", { accessToken: "PRIVATE_TOKEN" }).find(
    (t) => t.name === name,
  )!;
  const r: any = await t.handler(z.object(t.shape).parse(args));
  return { r, b: JSON.parse(r.content[0].text) };
}
function businessMock(
  overrides: (u: URL) => Response | undefined = () => undefined,
) {
  const urls: URL[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: any) => {
      const u = new URL(String(input));
      urls.push(u);
      const special = overrides(u);
      if (special) return special;
      if (u.pathname.endsWith("/act_1"))
        return res({
          id: "act_1",
          name: "Acquisition",
          business: { id: "2", name: "Owner" },
        });
      if (u.pathname === "/v26.0/2") return res({ id: "2", name: "Owner" });
      return res({ data: [] });
    }),
  );
  return urls;
}
describe("Business scope and truthful coverage", () => {
  it("uses only the selected account owner and current supported edges", async () => {
    const urls = businessMock();
    const b = await getBusinessAssets(client(), { adAccountId: "1" });
    expect(b.account_business?.id).toBe("2");
    expect(b.ad_account?.id).toBe("act_1");
    expect(urls.some((u) => u.pathname.includes("/me/businesses"))).toBe(false);
    expect(urls.map((u) => u.pathname)).toContain("/v26.0/2/ads_dataset");
    expect(urls.map((u) => u.pathname)).toContain(
      "/v26.0/2/client_instagram_assets",
    );
    expect(
      urls.some((u) =>
        /owned_data_sets|client_data_sets|offline_conversion_data_sets|client_instagram_accounts/.test(
          u.pathname,
        ),
      ),
    ).toBe(false);
    expect(b.coverage["2/ads_dataset"].status).toBe("empty");
    expect(b.counts.datasets).toBe(0);
  });
  it("refuses an unrelated supplied Business before asset reads", async () => {
    const urls = businessMock();
    await expect(
      getBusinessAssets(client(), { adAccountId: "1", businessId: "999" }),
    ).rejects.toThrow("does not own");
    expect(urls).toHaveLength(1);
  });
  it("does not broaden failed account ownership to the user Business inventory", async () => {
    const urls = businessMock((u) =>
      u.pathname.endsWith("/act_1")
        ? res({ error: { code: 10, message: "Denied" } }, 403)
        : undefined,
    );
    const b = await getBusinessAssets(client(), { adAccountId: "1" });
    expect(urls).toHaveLength(1);
    expect(b.account_business).toBeNull();
    expect(b.counts.datasets).toBeNull();
    expect(b.warnings.length).toBeGreaterThan(0);
  });
  it("keeps failed datasets unavailable rather than empty or zero", async () => {
    businessMock((u) =>
      u.pathname.endsWith("/ads_dataset")
        ? res({ error: { code: 10, message: "No dataset access" } }, 403)
        : undefined,
    );
    const b = await getBusinessAssets(client(), { adAccountId: "1" });
    expect(b.counts.datasets).toBeNull();
    expect(b.coverage["2/ads_dataset"]).toMatchObject({
      status: "unavailable",
      returnedCount: null,
    });
    expect(b.warnings).toHaveLength(1);
    expect(b.limitations).toContainEqual({
      edge: "2/ads_dataset",
      status: "unavailable",
    });
  });
  it("follows each edge cursor without forwarding token-bearing next URLs", async () => {
    const urls = businessMock((u) =>
      u.pathname.endsWith("/owned_pages")
        ? res(
            u.searchParams.get("after")
              ? { data: [{ id: "p2" }] }
              : {
                  data: [{ id: "p1" }],
                  paging: {
                    next: "https://graph.facebook.com/v26.0/2/owned_pages?after=P2&access_token=PRIVATE_TOKEN",
                    cursors: { after: "P2" },
                  },
                },
          )
        : undefined,
    );
    const b = await getBusinessAssets(client(), { adAccountId: "1", limit: 1 });
    expect(b.pages).toHaveLength(2);
    expect(
      urls.filter((u) => u.searchParams.get("after") === "P2"),
    ).toHaveLength(1);
    expect(urls.some((u) => u.searchParams.has("access_token"))).toBe(false);
    expect(JSON.stringify(b)).not.toContain("PRIVATE_TOKEN");
    expect(b.coverage["2/owned_pages"].pagesFetched).toBe(2);
  });
  it("reports capped pages with usable per-edge continuation", async () => {
    businessMock((u) =>
      u.pathname.endsWith("/owned_pages")
        ? res({
            data: [{ id: "p" }],
            paging: {
              next: "https://graph.facebook.com/v26.0/2/owned_pages?after=P2",
              cursors: { after: "P2" },
            },
          })
        : undefined,
    );
    const b = await getBusinessAssets(client(), {
      adAccountId: "1",
      limit: 1,
      maxPages: 1,
    });
    expect(b.coverage["2/owned_pages"].status).toBe("partial");
    expect(b.nextActions[0].arguments.cursors["2/owned_pages"]).toBe("P2");
    expect(b.limitations).toContainEqual({
      edge: "2/owned_pages",
      status: "partial",
    });
  });
  it("preserves rows and a partial status when a later page fails", async () => {
    businessMock((u) =>
      u.pathname.endsWith("/owned_pages")
        ? u.searchParams.has("after")
          ? res({ error: { code: 10, message: "Denied page 2" } }, 403)
          : res({
              data: [{ id: "p" }],
              paging: {
                next: "https://graph.facebook.com/v26.0/2/owned_pages?after=P2",
                cursors: { after: "P2" },
              },
            })
        : undefined,
    );
    const b = await getBusinessAssets(client(), { adAccountId: "1" });
    expect(b.pages).toHaveLength(1);
    expect(b.coverage["2/owned_pages"]).toMatchObject({
      status: "partial",
      returnedCount: 1,
    });
  });
  it("never treats a Business Instagram asset ID as the professional account ID", async () => {
    businessMock((u) =>
      u.pathname.endsWith("/client_instagram_assets")
        ? res({
            data: [{ id: "asset", ig_user_id: "ig", ig_username: "brand" }],
          })
        : undefined,
    );
    const b = await getBusinessAssets(client(), { adAccountId: "1" });
    expect(b.instagram_accounts).toContainEqual(
      expect.objectContaining({
        id: "ig",
        business_asset_id: "asset",
        username: "brand",
      }),
    );
  });
  it("preserves each Page relationship when one Instagram account is linked twice", async () => {
    businessMock((u) =>
      u.pathname.endsWith("/owned_pages")
        ? res({
            data: [
              { id: "p1", instagram_business_account: { id: "ig" } },
              { id: "p2", instagram_business_account: { id: "ig" } },
            ],
          })
        : undefined,
    );
    const b = await getBusinessAssets(client(), { adAccountId: "1" });
    expect(b.instagram_accounts).toHaveLength(1);
    expect(
      b.instagram_accounts[0].relationships.map((r: any) => r.page_id),
    ).toEqual(["p1", "p2"]);
  });
  it("rejects reuse of a legacy root cursor for asset edges", async () => {
    const urls = businessMock();
    await expect(
      getBusinessAssets(client(), { adAccountId: "1", cursor: "wrong" }),
    ).rejects.toThrow("per-edge");
    expect(urls).toHaveLength(0);
  });
});
describe("Business Page expansion fallback", () => {
  it("keeps Page identity when Instagram fields are refused and states the missing relationship", async () => {
    businessMock((u) =>
      u.pathname.endsWith("/owned_pages")
        ? u.searchParams.get("fields")!.includes("instagram_business_account")
          ? res(
              { error: { code: 10, message: "Instagram permission missing" } },
              403,
            )
          : res({ data: [{ id: "page", name: "Readable Page" }] })
        : undefined,
    );
    const b = await getBusinessAssets(client(), { adAccountId: "1" });
    expect(b.pages).toContainEqual(expect.objectContaining({ id: "page" }));
    expect(b.coverage["2/owned_pages"].status).toBe("complete");
    expect(b.coverage["2/owned_pages:instagram_links"].status).toBe(
      "unavailable",
    );
    expect(b.warnings).toHaveLength(1);
  });
});
describe("Explicit reporting measurement", () => {
  const q = { type: "delivery", level: "ad", fields: ["spend"] };
  it("no longer adds five windows to an unspecified native request", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: any) => {
        urls.push(new URL(String(input)));
        return res({ data: [] });
      }),
    );
    await client().fetchInsights("1", q);
    expect(urls[0].searchParams.has("action_attribution_windows")).toBe(false);
  });
  it.each(["account", "adset"] as const)(
    "sends only the %s attribution flag",
    (mode) => {
      const p = measurementParams({
        ...q,
        attributionMode: mode,
        actionReportTime: "conversion",
      });
      expect(p).toEqual({
        [mode === "account"
          ? "use_account_attribution_setting"
          : "use_unified_attribution_setting"]: "true",
        action_report_time: "conversion",
      });
    },
  );
  it("rejects missing explicit windows and conflicting native settings", () => {
    expect(() =>
      measurementParams({ ...q, attributionMode: "explicit" }),
    ).toThrow("at least one");
    expect(() =>
      measurementParams({
        ...q,
        attributionMode: "account",
        attributionWindows: ["7d_click"],
      }),
    ).toThrow("not both");
  });
  it("uses the same exact measurement for both split requests and native account totals", async () => {
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: any) => {
        const u = new URL(String(input));
        urls.push(u);
        const base = {
          account_id: "1",
          date_start: "2026-09-01",
          date_stop: "2026-09-07",
          ...(u.searchParams.get("level") === "ad"
            ? { ad_id: "a", ad_name: "Real ad name" }
            : {}),
        };
        return res({
          data: [
            {
              ...base,
              ...(u.searchParams.get("fields")?.includes("spend")
                ? { spend: "10" }
                : { actions: [{ action_type: "omni_purchase", value: "1" }] }),
            },
          ],
        });
      }),
    );
    const { b } = await tool("meta_get_insights", {
      adAccountId: "1",
      level: "ad",
      metrics: ["spend", "actions"],
      timeRange: { since: "2026-09-01", until: "2026-09-07" },
      attributionMode: "explicit",
      attributionWindows: ["7d_click", "1d_view"],
      actionReportTime: "impression",
      includeAccountTotals: true,
    });
    expect(urls).toHaveLength(4);
    for (const u of urls) {
      expect(
        JSON.parse(u.searchParams.get("action_attribution_windows")!),
      ).toEqual(["7d_click", "1d_view"]);
      expect(u.searchParams.get("action_report_time")).toBe("impression");
      expect(u.searchParams.get("time_range")).toBe(
        JSON.stringify({ since: "2026-09-01", until: "2026-09-07" }),
      );
    }
    expect(b.data[0]).toMatchObject({
      ad_id: "a",
      ad_name: "Real ad name",
      spend: "10",
    });
    expect(b.account_totals).toHaveLength(1);
    expect(b.evidence.row_provenance[0].exact_source_queries).toEqual([0, 1]);
    expect(b.reporting_context.attribution.mode).toBe("explicit");
  });
  it("defaults public reporting to account settings and states parameters without guessing resolved windows", async () => {
    let u: URL;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: any) => {
        u = new URL(String(input));
        return res({ data: [] });
      }),
    );
    const { b } = await tool("meta_get_insights", {
      adAccountId: "1",
      level: "ad",
      metrics: ["spend"],
    });
    expect(u!.searchParams.get("use_account_attribution_setting")).toBe("true");
    expect(u!.searchParams.has("action_attribution_windows")).toBe(false);
    expect(b.reporting_context.attribution.resolved_native_windows).toBeNull();
  });
  it("does not claim an account total for a filtered population", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const { r } = await tool("meta_get_insights", {
      adAccountId: "1",
      level: "ad",
      metrics: ["spend"],
      adIds: ["123"],
      includeAccountTotals: true,
    });
    expect(r.isError).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });
  it("preserves native zero and missing-query evidence without explaining the cause", () => {
    const rows = [
      { ad_id: "1", spend: 0 },
      { ad_id: "2", actions: [] },
    ];
    const e = reportingEvidence(
      [[rows[0]], [rows[1]]],
      [q, { ...q, type: "actions", fields: ["actions"] }],
      ["ad_id"],
      rows,
    );
    expect(e.rows_without_spend).toBe(1);
    expect(e.row_provenance[0].missing_requested_fields).not.toContain("spend");
    expect(e.row_provenance[1]).toMatchObject({
      exact_source_queries: [1],
      missing_requested_fields: ["spend"],
    });
  });
});
describe("Content insight semantics", () => {
  it.each([false, true])(
    "marks requested state correctly (%s) without changing native values or defining organic delivery",
    async (include) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: any) => {
          const u = new URL(String(input));
          if (u.searchParams.get("fields") === "access_token")
            return res({ access_token: "PAGE_TOKEN" });
          if (u.pathname.endsWith("/insights"))
            return res({
              data: [
                {
                  name: "post_media_view",
                  period: "lifetime",
                  title: "Native",
                  values: [{ value: 0 }],
                },
              ],
            });
          return res({ data: [{ id: "1_2" }] });
        }),
      );
      const { b } = await tool("meta_get_organic_content_enrichment", {
        pageId: "1",
        includePagePosts: true,
        includeInstagramMedia: false,
        includeInsights: include,
        limit: 1,
      });
      const c = b.page_posts[0].insight_coverage;
      expect(c.delivery_breakdown).toBe("not_established");
      expect(c.metrics.post_media_view.status).toBe(
        include ? "returned" : "not_requested",
      );
      expect(c.metrics.post_clicks.status).toBe(
        include ? "not_returned" : "not_requested",
      );
      if (include)
        expect(b.page_posts[0].insights.data[0].values[0].value).toBe(0);
      expect(b.notes.join(" ")).toContain("organic-only");
      expect(JSON.stringify(b)).not.toContain("PAGE_TOKEN");
    },
  );
});


describe('Conversion field versus business outcome evidence',()=>{
 it('includes action evidence when conversions is requested and preserves missing native fields',async()=>{
  const urls:URL[]=[];
  vi.stubGlobal('fetch',vi.fn(async(input:any)=>{
   const u=new URL(String(input));urls.push(u);
   return res({data:[{account_id:'1',campaign_id:'2',date_start:'2026-09-15',date_stop:'2026-09-21',actions:[
    {action_type:'offsite_conversion.fb_pixel_purchase',value:'80'},
    {action_type:'omni_purchase',value:'83'},
    {action_type:'lead','7d_click':'4'}
   ],action_values:[{action_type:'offsite_conversion.fb_pixel_purchase',value:'17967.84'}]}]});
  }));
  const {b}=await tool('meta_get_insights',{adAccountId:'1',level:'campaign',metrics:['conversions','conversion_values'],timeRange:{since:'2026-09-15',until:'2026-09-21'},includeAccountTotals:true});
  expect(b.metric_selection).toEqual({requested:['conversions','conversion_values'],supporting_metrics_added:['actions','action_values']});
  for(const u of urls){expect(u.searchParams.get('fields')).toContain('actions');expect(u.searchParams.get('fields')).toContain('action_values');expect(u.searchParams.get('use_account_attribution_setting')).toBe('true');}
  expect(b.data[0].conversions).toBeUndefined();expect(b.data[0].actions).toHaveLength(3);
  expect(b.data[0].actions[2].value).toBeUndefined();
  expect(b.evidence.row_provenance[0].missing_requested_fields).toContain('conversions');
  expect(b.notes.join(' ')).toContain('missing conversions does not establish');
  expect(b.account_totals[0].actions[0].value).toBe('80');
 });
 it('does not fabricate conversions when Meta returns no action arrays',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>res({data:[{account_id:'1',campaign_id:'2',date_start:'2026-09-15',date_stop:'2026-09-21'}]})));
  const {b}=await tool('meta_get_insights',{adAccountId:'1',level:'campaign',metrics:['conversions','actions']});
  expect(b.metric_selection.supporting_metrics_added).toEqual([]);
  expect(b.data[0].actions).toBeUndefined();expect(b.data[0].conversions).toBeUndefined();
  expect(b.evidence.row_provenance[0].missing_requested_fields).toEqual(expect.arrayContaining(['actions','conversions']));
 });
});
