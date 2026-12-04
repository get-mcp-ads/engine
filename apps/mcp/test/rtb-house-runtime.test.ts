import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve("wrangler/package.json"));
const { Miniflare, convertV4MiniflareOptions, Response: RuntimeResponse } = wranglerRequire("miniflare");
const { buildSync } = wranglerRequire("esbuild");
const transport = fileURLToPath(new URL("../../../packages/db/src/rtbhouse.ts", import.meta.url));
const script = buildSync({
  stdin: { contents: `
    import { RtbHouseClient, encodeRtbBasicCredentials } from ${JSON.stringify(transport)};
    export default { async fetch(request) {
      const mode = new URL(request.url).pathname;
      const credential = mode.includes("basic") ? encodeRtbBasicCredentials("client@example.com", " secret:\u00e9 ") : "test-bearer-secret";
      const api = new RtbHouseClient(credential);
      try {
        const result = mode.includes("write")
          ? await api.request("/advertisers/test/status", {}, "PUT", {isActive:false})
          : await api.advertisers();
        return Response.json({result});
      } catch(error) { return Response.json({error:error.message}, {status:502}); }
    }};
  `, resolveDir: process.cwd(), loader: "ts" },
  bundle: true, format: "esm", platform: "browser", write: false,
}).outputFiles[0].text;

describe("RTB House transport in the Cloudflare runtime", () => {
  it.each(["bearer", "basic", "basic-write"])("sends %s requests through workerd with authentication", async mode => {
    const calls: { url: string; method: string; auth: string | null; body: string }[] = [];
    const mf = new Miniflare(convertV4MiniflareOptions({
      name: "rtb-runtime-test", modules: true, script, compatibilityDate: "2026-08-01",
      outboundService: async (request: Request) => {
        calls.push({ url: request.url, method: request.method, auth: request.headers.get("authorization"), body: await request.text() });
        return new RuntimeResponse(JSON.stringify({status:"ok",data:[{hash:"test"}]}), {headers:{"content-type":"application/json"}});
      },
    }));
    try {
      const response = await mf.dispatchFetch(`https://runtime.test/${mode}`);
      expect(await response.json()).toEqual({result:[{hash:"test"}]});
      expect(calls).toHaveLength(1);
      expect(calls[0].auth).toBe(mode.includes("basic") ? `Basic ${Buffer.from("client@example.com: secret:\u00e9 ").toString("base64")}` : "Bearer test-bearer-secret");
      expect(calls[0].url).toBe(`https://api.panel.rtbhouse.com/v5/advertisers${mode.includes("write") ? "/test/status" : ""}`);
      expect(calls[0].method).toBe(mode.includes("write") ? "PUT" : "GET");
      if (mode.includes("write")) expect(JSON.parse(calls[0].body)).toEqual({isActive:false});
    } finally { await mf.dispose(); }
  }, 15_000);

  it("refuses redirects after one request without forwarding auth or disclosing Location", async () => {
    let requests = 0;
    const mf = new Miniflare(convertV4MiniflareOptions({
      name: "rtb-redirect-test", modules: true, script, compatibilityDate: "2026-08-01",
      outboundService: async () => {
        requests++;
        return new RuntimeResponse(null, {status:302,headers:{location:"https://untrusted.example/secret-location"}});
      },
    }));
    try {
      const response = await mf.dispatchFetch("https://runtime.test/basic");
      const result = await response.json();
      expect(result.error).toContain("unexpected redirect");
      expect(JSON.stringify(result)).not.toMatch(/secret-location|client@example.com/);
      expect(requests).toBe(1);
    } finally { await mf.dispose(); }
  }, 15_000);
});
