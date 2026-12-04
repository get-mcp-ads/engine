import { generateKeyPairSync, verify } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const runtimeRequire = createRequire(require.resolve("wrangler/package.json"));
const { Miniflare, convertV4MiniflareOptions, Response: RuntimeResponse } = runtimeRequire("miniflare");
const { buildSync } = runtimeRequire("esbuild");
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const signing = { clientId: "SEARCHADS.fixture", teamId: "SEARCHADS.fixture", keyId: "fixture", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
const transport = fileURLToPath(new URL("../../../packages/db/src/apple-ads.ts", import.meta.url));
const script = buildSync({ stdin: { contents: `
  import { AppleAdsClient, appleTokens } from ${JSON.stringify(transport)};
  export default { async fetch(request) {
    try { return Response.json(new URL(request.url).pathname.startsWith('/refresh')
      ? await appleTokens(${JSON.stringify(signing)}, { refreshToken: 'private-refresh' })
      : await new AppleAdsClient('private-access').request('/campaigns', '100')); }
    catch(error) { return Response.json({error:error.message},{status:502}); }
  }};
`, resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "browser", write: false }).outputFiles[0].text;

describe("Apple transport in the deployed Cloudflare runtime", () => {
  it.each(["read", "refresh", "read-redirect", "refresh-redirect"])("handles %s with valid signing and no credential forwarding", async mode => {
    const calls: { url: string; auth: string | null; context: string | null; body: string }[] = [];
    const mf = new Miniflare(convertV4MiniflareOptions({ name: "apple-runtime", modules: true, script, compatibilityDate: "2026-08-01", outboundService: async (request: Request) => {
      calls.push({ url: request.url, auth: request.headers.get("authorization"), context: request.headers.get("X-AP-Context"), body: await request.text() });
      if (mode.endsWith("redirect")) return new RuntimeResponse(null, { status: 302, headers: { location: "https://untrusted.example/private-location" } });
      return new RuntimeResponse(JSON.stringify(mode === "refresh" ? { access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600 } : { result: [] }), { headers: { "content-type": "application/json" } });
    }}));
    try {
      const response = await mf.dispatchFetch(`https://runtime.test/${mode}`);
      const result = await response.json();
      expect(calls).toHaveLength(1);
      if (mode.endsWith("redirect")) {
        expect(response.status).toBe(502);
        expect(JSON.stringify(result)).not.toMatch(/private-access|private-refresh|private-location/);
      } else if (mode === "refresh") {
        expect(result.access_token).toBe("new-access");
        expect(calls[0].url).toBe("https://appleid.apple.com/auth/token");
        const fields = new URLSearchParams(calls[0].body);
        expect(fields.get("refresh_token")).toBe("private-refresh");
        const [header, payload, signature] = fields.get("client_secret")!.split(".");
        expect(verify("SHA256", Buffer.from(`${header}.${payload}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
      } else {
        expect(result).toEqual({ result: [] });
        expect(calls[0]).toMatchObject({ url: "https://api.ads.apple.com/v1/campaigns", auth: "Bearer private-access", context: "adAccountId=100" });
      }
    } finally { await mf.dispose(); }
  }, 15000);
});
