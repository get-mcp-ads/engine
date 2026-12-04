import { afterEach, describe, expect, it, vi } from "vitest";
import { collect } from "../src/registry";
import { auditSnapshot } from "@get-mcp-ads/db/audit";
const config = { accessToken: "private-token", allowedAccountIds: ["abc"], scope: "ads.read ads.write media.write" };
const tool = (name: string, c = config) => collect("x_ads",c).find(t => t.name === `x_ads_${name}`)!;
const png = btoa(String.fromCharCode(137)+"PNG"+"bytes");
const mp4 = btoa("0000ftyp"+"bytes");
const args = { account_id: "abc", media_type: "image/png", media_base64: png };
const data = (r: any) => JSON.parse(r.content[0].text);
afterEach(()=>vi.unstubAllGlobals());
describe("X media",()=>{
 it("previews fingerprint without bytes or HTTP",async()=>{
  const fetcher=vi.fn();vi.stubGlobal("fetch",fetcher);
  const r=data(await tool("upload_media").handler(args));
  expect(r).toMatchObject({applied:false,bytes:9,mayChargeApiCredits:true});expect(r.sha256).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(r)).not.toContain(png);expect(fetcher).not.toHaveBeenCalled();
  expect(auditSnapshot({requested:args})).toEqual({requested:{account_id:"abc",media_type:"image/png"}});
 });
 it("refuses foreign accounts, missing scopes, invalid bytes, MIME and URLs before upload",async()=>{
  const f=vi.fn();vi.stubGlobal("fetch",f);
  for(const patch of [{account_id:"other"},{media_base64:"bad"},{media_type:"video/mp4"},{url:"https://example.com/a.png"}])await expect(tool("upload_media").handler({...args,...patch,confirm:true})).rejects.toThrow();
  await expect(tool("upload_media",{...config,scope:"ads.read ads.write"}).handler(args)).rejects.toThrow("media.write");expect(f).not.toHaveBeenCalled();
 });
 it("uploads once to fixed host with redirects disabled",async()=>{
  const f=vi.fn().mockResolvedValue(Response.json({data:{id:"123",media_key:"3_123"}}));vi.stubGlobal("fetch",f);
  expect(data(await tool("upload_media").handler({...args,confirm:true})).data.media_key).toBe("3_123");
  expect(f).toHaveBeenCalledTimes(1);expect(f.mock.calls[0][0]).toBe("https://api.x.com/2/media/upload");expect(f.mock.calls[0][1].redirect).toBe("manual");
  expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({media:png,media_category:"tweet_image"});
 });
 it("runs video initialize, append, finalize and returns processing state",async()=>{
  const f=vi.fn().mockResolvedValueOnce(Response.json({data:{id:"123",media_key:"7_123"}})).mockResolvedValueOnce(Response.json({data:{expires_at:123}})).mockResolvedValueOnce(Response.json({data:{processing_info:{state:"pending"}}}));vi.stubGlobal("fetch",f);
  expect(data(await tool("upload_media").handler({...args,media_type:"video/mp4",media_base64:mp4,confirm:true}))).toMatchObject({data:{id:"123",media_key:"7_123",processing_info:{state:"pending"}}});
  expect(f.mock.calls.map(c=>c[0])).toEqual(["https://api.x.com/2/media/upload/initialize","https://api.x.com/2/media/upload/123/append","https://api.x.com/2/media/upload/123/finalize"]);
 });
 it.each([402,302,500])("reports partial uploads on HTTP %i and never retries",async status=>{
  const f=vi.fn().mockResolvedValueOnce(Response.json({data:{id:"123",media_key:"7_123"}})).mockResolvedValueOnce(new Response("private-token",{status}));vi.stubGlobal("fetch",f);
  const r:any=await tool("upload_media").handler({...args,media_type:"video/mp4",media_base64:mp4,confirm:true});
  expect(r.isError).toBe(true);expect(data(r)).toMatchObject({phase:"append",upload:{id:"123"},partialUploadMayExist:true});expect(JSON.stringify(r)).not.toContain("private-token");expect(f).toHaveBeenCalledTimes(2);
 });
 it("appends a large ads video in ordered 4 MiB segments under amplify_video",async()=>{
  const size=9*1024*1024,raw=new Uint8Array(size);raw.set([0,0,0,0,102,116,121,112]);raw[size-1]=7;
  let binary="";for(let i=0;i<size;i+=8192)binary+=String.fromCharCode(...raw.subarray(i,i+8192));
  const f=vi.fn().mockResolvedValueOnce(Response.json({data:{id:"123",media_key:"13_123"}})).mockImplementation(async()=>Response.json({data:{processing_info:{state:"pending"}}}));vi.stubGlobal("fetch",f);
  await tool("upload_media").handler({...args,media_type:"video/mp4",media_base64:btoa(binary),confirm:true});
  expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({total_bytes:size,media_type:"video/mp4",media_category:"amplify_video"});
  const appends=f.mock.calls.filter(c=>String(c[0]).endsWith("/append")).map(c=>JSON.parse(c[1].body));
  expect(appends.map(a=>a.segment_index)).toEqual([0,1,2]);
  const sent=appends.map(a=>atob(a.media));expect(sent.map(s=>s.length)).toEqual([4194304,4194304,1048576]);expect(sent.join("")===binary).toBe(true);
  expect(String(f.mock.calls.at(-1)![0])).toBe("https://api.x.com/2/media/upload/123/finalize");
 });
 it("applies X's per-type size limits before any request",async()=>{
  const f=vi.fn();vi.stubGlobal("fetch",f);
  const big=btoa(String.fromCharCode(137)+"PNG"+"x".repeat(5_000_000));
  await expect(tool("upload_media").handler({...args,media_base64:big,confirm:true})).rejects.toThrow("image/png");expect(f).not.toHaveBeenCalled();
 });
 it.each([[{processing_info:{state:"in_progress"}},false,false],[{processing_info:{state:"succeeded"}},true,false],[{processing_info:{state:"failed"}},false,true],[{},true,false]])("reports %j as ready=%s failed=%s for the Launcher",async(info,ready,failed)=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json({data:{id:"123",...info}})));
  expect(data(await tool("get_media_upload_status").handler({account_id:"abc",media_id:"123"}))).toMatchObject({ready,failed});
 });
 it("polls native processing status without a write",async()=>{
  const f=vi.fn().mockResolvedValue(Response.json({data:{id:"123",processing_info:{state:"succeeded"}}}));vi.stubGlobal("fetch",f);
  expect(data(await tool("get_media_upload_status").handler({account_id:"abc",media_id:"123"})).data.processing_info.state).toBe("succeeded");expect(f.mock.calls[0][1].method).toBe("GET");
 });
 it("sends explicit AUTO rather than relying on the incorrect provider default",async()=>{
  const p=data(await tool("create_line_item").handler({account_id:"abc",campaign_id:"c",objective:"REACH",placements:"ALL_ON_TWITTER",daily_budget_amount_local_micro:10,start_time:"2026-09-19T00:00:00Z"}));expect(p.parameters.bid_strategy).toBe("AUTO");
  const f=data(await tool("create_line_item").handler({...p.parameters,objective:"FOLLOWERS"}));expect(f.parameters.product_type).toBe("PROMOTED_ACCOUNT");
 });
});
