import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
const require = createRequire(import.meta.url);
const runtimeRequire = createRequire(require.resolve("wrangler/package.json"));
const { Miniflare, convertV4MiniflareOptions, Response: RuntimeResponse } = runtimeRequire("miniflare");
const { buildSync } = runtimeRequire("esbuild");
const transport = fileURLToPath(new URL("../../../packages/db/src/x-ads.ts", import.meta.url));
const script = buildSync({ stdin: { contents: `
  import { XAdsClient, refreshXAdsToken } from ${JSON.stringify(transport)};
  export default { async fetch(request) {
    try { return Response.json(new URL(request.url).pathname === '/refresh'
      ? await refreshXAdsToken('client','private-secret','old-refresh')
      : await new XAdsClient('private-access').call('list_campaigns',{account_id:'test'})); }
    catch(error) { return Response.json({error:error.message},{status:502}); }
  }};
`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "browser", write: false }).outputFiles[0].text;

describe("X Ads transport in the deployed Cloudflare runtime", () => {
  it.each(["read", "refresh", "redirect"])("handles %s without unsupported fetch options or leaked credentials", async mode => {
    const calls: {url:string; auth:string|null; body:string}[] = [];
    const mf = new Miniflare(convertV4MiniflareOptions({name:"x-runtime",modules:true,script,compatibilityDate:"2026-08-01",outboundService:async (request:Request) => {
      calls.push({url:request.url,auth:request.headers.get("authorization"),body:await request.text()});
      if(mode === "redirect") return new RuntimeResponse(null,{status:302,headers:{location:"https://untrusted.example/private-location"}});
      if(mode === "refresh") return new RuntimeResponse(JSON.stringify({access_token:"new-access",refresh_token:"new-refresh",expires_in:7200}),{headers:{"content-type":"application/json"}});
      return new RuntimeResponse(`event: message\ndata: ${JSON.stringify({jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:'{"data":[]}' }]}})}\n\n`,{headers:{"content-type":"text/event-stream"}});
    }}));
    try {
      const response = await mf.dispatchFetch(`https://runtime.test/${mode}`);
      const result = await response.json();
      expect(calls).toHaveLength(1);
      if(mode === "redirect") {expect(response.status).toBe(502);expect(JSON.stringify(result)).not.toMatch(/private-access|private-location/);}
      else if(mode === "refresh") {expect(result.accessToken).toBe("new-access");expect(calls[0].auth).toBe(`Basic ${btoa("client:private-secret")}`);expect(calls[0].body).not.toContain("private-secret");}
      else {expect(result.content[0].text).toBe('{"data":[]}');expect(calls[0].auth).toBe("Bearer private-access");expect(calls[0].url).toBe("https://ads-api.x.com/mcp");}
    } finally {await mf.dispose();}
  },15000);
});
