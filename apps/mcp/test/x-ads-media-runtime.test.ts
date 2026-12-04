import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
const require=createRequire(import.meta.url), runtimeRequire=createRequire(require.resolve("wrangler/package.json"));
const {Miniflare,convertV4MiniflareOptions,Response:RuntimeResponse}=runtimeRequire("miniflare");
const {buildSync}=runtimeRequire("esbuild");
const media=fileURLToPath(new URL("../src/sources/x_ads/media.ts",import.meta.url));
const script=buildSync({stdin:{contents:`import {registerXMedia} from ${JSON.stringify(media)};
export default {async fetch(){let handler;registerXMedia({tool(n,d,s,h){handler=h;}},{accessToken:'secret',allowedAccountIds:['abc'],scope:'ads.read ads.write media.write'},true);return Response.json(await handler({account_id:'abc',media_type:'image/png',media_base64:btoa(String.fromCharCode(137)+'PNGbytes'),confirm:true}));}}`,resolveDir:process.cwd(),loader:"ts"},bundle:true,format:"esm",platform:"browser",write:false}).outputFiles[0].text;
describe("X media in Cloudflare",()=>{
 it.each([200,302,402])("handles HTTP %i without redirects or leaked credentials",async status=>{
  const calls:any[]=[];const mf=new Miniflare(convertV4MiniflareOptions({name:"x-media-runtime",modules:true,script,compatibilityDate:"2026-08-01",outboundService:async(request:Request)=>{calls.push({url:request.url,body:await request.json()});return new RuntimeResponse(JSON.stringify(status===200?{data:{id:"123",media_key:"3_123"}}:{secret:"secret"}),{status,headers:{"content-type":"application/json",...(status===302?{location:"https://foreign.example"}:{})}});}}));
  try{const result=await(await mf.dispatchFetch("https://test.example")).json();expect(calls).toHaveLength(1);expect(calls[0].url).toBe("https://api.x.com/2/media/upload");expect(calls[0].body.media_category).toBe("tweet_image");expect(Boolean(result.isError)).toBe(status!==200);expect(JSON.stringify(result)).not.toContain('"secret"');}finally{await mf.dispose();}
 },15000);
});
