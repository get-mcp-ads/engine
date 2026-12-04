import { afterEach, it, expect, vi } from "vitest";
import { collect } from "../src/registry";
import { SnapClient } from "../src/sources/snapchat_ads/client";
import { snapCreativeAssets } from "../src/sources/snapchat_ads/gallery";
const account = "e2388280-0000-4000-8000-000000000001",
  media = "bb427192-1670-460b-94e1-6f06d31650ed",
  other = "7a544b38-3037-42ec-8514-464610058e8c";
const tools = collect("snapchat_ads", { accessToken: "TEST" });
const response = (x: unknown) => new Response(JSON.stringify(x));
async function call(name: string, args: any) {
  const r: any = await tools
    .find((t) => t.name === name)!
    .handler({ adAccountId: account, ...args });
  return { error: r.isError, data: JSON.parse(r.content[0].text) };
}
afterEach(() => vi.unstubAllGlobals());
it("customer-list previews hide hashes and reject raw identifiers without network calls", async () => {
  const f = vi.fn();
  vi.stubGlobal("fetch", f);
  const args = {
    segmentId: "12345",
    action: "add",
    schema: "EMAIL_SHA256",
    hashes: ["a".repeat(64)],
  };
  const r = await call("snapchat_update_audience_users", args);
  expect(r.data.count).toBe(1);
  expect(JSON.stringify(r)).not.toContain("a".repeat(64));
  expect(
    (
      await call("snapchat_update_audience_users", {
        ...args,
        hashes: ["a@example.com"],
        confirm: true,
      })
    ).error,
  ).toBe(true);
  expect(f).not.toHaveBeenCalled();
});
it.each(["add", "remove"])(
  "customer-list %s sends the native hashed row format after ownership validation",
  async (action) => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(
        response({
          segments: [
            {
              segment: {
                id: "12345",
                ad_account_id: account,
                source_type: "FIRST_PARTY",
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(response({ request_status: "SUCCESS" }));
    vi.stubGlobal("fetch", f);
    expect(
      (
        await call("snapchat_update_audience_users", {
          segmentId: "12345",
          action,
          schema: "EMAIL_SHA256",
          hashes: ["a".repeat(64)],
          confirm: true,
        })
      ).error,
    ).toBeUndefined();
    expect(f.mock.calls[1][1].method).toBe(
      action === "add" ? "POST" : "DELETE",
    );
    expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({
      users: [{ schema: ["EMAIL_SHA256"], data: [["a".repeat(64)]] }],
    });
  },
);
it("cross-account lookalike seeds never reach a mutation", async () => {
  const f = vi
    .fn()
    .mockResolvedValue(
      response({
        segments: [
          {
            segment: {
              id: "12345",
              ad_account_id: other,
              source_type: "FIRST_PARTY",
            },
          },
        ],
      }),
    );
  vi.stubGlobal("fetch", f);
  expect(
    (
      await call("snapchat_create_lookalike", {
        name: "QA",
        seedSegmentId: "12345",
        countries: ["FR"],
        confirm: true,
      })
    ).error,
  ).toBe(true);
  expect(f).toHaveBeenCalledTimes(1);
});
it("native segment_id arrays are checked before targeting changes", async () => {
  const f = vi
    .fn()
    .mockResolvedValueOnce(
      response({
        adsquads: [{ adsquad: { id: other, ad_account_id: account } }],
      }),
    )
    .mockResolvedValueOnce(
      response({
        segments: [{ segment: { id: "12345", ad_account_id: "foreign" } }],
      }),
    );
  vi.stubGlobal("fetch", f);
  expect(
    (
      await call("snapchat_update_adsquad", {
        entityId: other,
        spec: {
          targeting: {
            segments: [{ segment_id: ["12345"], operation: "EXCLUDE" }],
          },
        },
        confirm: true,
      })
    ).error,
  ).toBe(true);
  expect(f).toHaveBeenCalledTimes(2);
});
it("multipart upload uses the Europe origin path and sends the exact part", async () => {
  const f = vi
    .fn()
    .mockResolvedValueOnce(
      response({
        media: [
          { media: { id: media, ad_account_id: account, type: "VIDEO" } },
        ],
      }),
    )
    .mockResolvedValueOnce(response({ request_status: "SUCCESS" }));
  vi.stubGlobal("fetch", f);
  const path = `/europe/v1/media/${media}/multipart-upload-v2?action=ADD`;
  expect(
    (
      await call("snapchat_upload_media_part", {
        mediaId: media,
        uploadId: other,
        addPath: path,
        partNumber: 1,
        base64: btoa("test"),
        confirm: true,
      })
    ).error,
  ).toBeUndefined();
  expect(f.mock.calls[1][0]).toBe("https://adsapi.snapchat.com" + path);
  expect(await f.mock.calls[1][1].body.get("file").text()).toBe("test");
});
it.each([
  "https://evil.example/upload",
  `/europe/v1/media/${other}/multipart-upload-v2?action=ADD`,
  `/europe/v1/media/${media}/multipart-upload-v2?action=FINALIZE`,
  `/europe/v1/media/${media}/multipart-upload-v2?action=ADD&other=1`,
])("rejects unsafe or mismatched multipart path %s", async (addPath) => {
  const f = vi.fn();
  vi.stubGlobal("fetch", f);
  expect(
    (
      await call("snapchat_upload_media_part", {
        mediaId: media,
        uploadId: other,
        addPath,
        partNumber: 1,
        base64: btoa("test"),
        confirm: true,
      })
    ).error,
  ).toBe(true);
  expect(f).not.toHaveBeenCalled();
});
it("multipart initialization rejects insufficient capacity before calling Snap", async () => {
  const f = vi.fn();
  vi.stubGlobal("fetch", f);
  expect(
    (
      await call("snapchat_init_media_upload", {
        mediaId: media,
        fileName: "qa.mp4",
        fileSize: 25 * 1024 * 1024,
        numberOfParts: 3,
        confirm: true,
      })
    ).error,
  ).toBe(true);
  expect(f).not.toHaveBeenCalled();
});
it("lead form schema requires the native default end page", async () => {
  const spec = {
    name: "QA",
    title: "QA",
    description: "QA",
    form_fields: [{ type: "EMAIL" }],
    default_end_page: { headline: "Thank you", description: "Test complete" },
  };
  const r = await call("snapchat_create_lead_generation_form", { spec });
  expect(r.error).toBeUndefined();
  expect(r.data.payload.lead_generation_forms[0].default_end_page).toEqual(
    spec.default_end_page,
  );
  expect(
    (
      await call("snapchat_create_lead_generation_form", {
        spec: { ...spec, default_end_page: undefined },
      })
    ).error,
  ).toBe(true);
});
it("gallery resolves Story and Collection components with ownership checks", async () => {
  const entities: Record<string, any> = {
    "creative:story": {
      id: "story",
      type: "COMPOSITE",
      composite_properties: { creative_ids: ["child"] },
    },
    "creative:child": {
      id: "child",
      type: "WEB_VIEW",
      top_snap_media_id: "image",
      web_view_properties: { url: "https://example.com" },
    },
    "creative:collection": {
      id: "collection",
      type: "COLLECTION",
      top_snap_media_id: "image",
      collection_properties: { interaction_zone_id: "zone" },
    },
    "interaction_zone:zone": { creative_element_ids: ["element"] },
    "creative_element:element": {
      button_properties: { button_overlay_media_id: "tile" },
    },
    "media:image": {
      id: "image",
      type: "IMAGE",
      download_link: "https://example.com/image.png",
    },
    "media:tile": {
      id: "tile",
      type: "IMAGE",
      download_link: "https://example.com/tile.png",
    },
  };
  const entity = vi.fn(async (kind, id, scope) => {
    expect(scope).toBe(account);
    return entities[kind + ":" + id];
  });
  const result = await snapCreativeAssets(
    { entity } as unknown as SnapClient,
    account,
    [
      { id: "a", creative_id: "story" },
      { id: "b", creative_id: "collection" },
    ],
  );
  expect(result.assets.map((a) => a.id)).toEqual([
    "a/image",
    "b/image",
    "b/tile",
  ]);
  expect(result.warnings).toEqual([]);
  expect(
    entity.mock.calls.filter(
      ([kind, id]) => kind === "media" && id === "image",
    ),
  ).toHaveLength(1);
});
it("gallery reports inaccessible child assets instead of exposing them", async () => {
  const entity = vi
    .fn()
    .mockResolvedValueOnce({
      id: "story",
      composite_properties: { creative_ids: ["foreign"] },
    })
    .mockRejectedValueOnce(new Error("not owned by selected account"));
  const result = await snapCreativeAssets(
    { entity } as unknown as SnapClient,
    account,
    [{ id: "a", creative_id: "story" }],
  );
  expect(result.assets).toEqual([]);
  expect(result.warnings[0]).toContain("not owned");
});

it('hosted trends use five provider tools for ten ads and exclude unrelated rows', async()=>{
 const {getCreativeTrends}=await import('../src/creative-trends');
 const ids=Array.from({length:10},(_,i)=>String(i+1));
 const call=vi.fn(async(name:string,args:any)=>{
  if(name==='snapchat_health_check')return {timezone:'Europe/Paris',currency:'EUR'};
  expect(args.breakdown).toBe('ad');expect(args.entityId).toBeUndefined();
  const stats={spend:1_000_000,impressions:10};
  const ad=[...ids,'999'].map(id=>args.granularity==='DAY'?{id,timeseries:[{start_time:args.startTime,stats}]}:{id,stats});
  const day=args.granularity==='DAY';
  if(day)for(const entity of ad as any[])entity.timeseries[0].start_time=args.startTime.startsWith('2026-08-31')?'2026-09-01T00:00:00+02:00':'2026-08-31T00:00:00+02:00';
  return {data:{[day?'timeseries_stats':'total_stats']:[{[day?'timeseries_stat':'total_stat']:{breakdown_stats:{ad}}}]}};
 });
 const result=await getCreativeTrends(call,{platform:'snapchat_ads',account_id:account,since:'2026-09-01',until:'2026-09-01',metrics:['spend','impressions'],subject:{type:'ad',ids},compare_previous:true});
 expect(call).toHaveBeenCalledTimes(5);expect(result.totals.spend).toBe(10);expect(result.comparison?.totals.impressions).toBe(100);
});
it('Snap scoped reports preserve incomplete coverage when the account breakdown has another page',async()=>{
 const {scopedPeriodRows}=await import('../src/creative-trends');
 const call=vi.fn(async(name:string)=>name==='snapchat_health_check'?{timezone:'UTC'}:{data:{paging:{next_link:'https://adsapi.snapchat.com/next'},total_stats:[{total_stat:{breakdown_stats:{ad:[{id:'1',stats:{spend:1_000_000}}]}}}]}});
 const result=await scopedPeriodRows(call,{platform:'snapchat_ads',account_id:account,since:'2026-09-01',until:'2026-09-01',metrics:['spend'],subject:{type:'ad',ids:['1']},compare_previous:false},{since:'2026-09-01',until:'2026-09-01'});
 expect(result.partial).toBe(true);expect(result.rows[0].metrics.spend).toBe(1);
});
