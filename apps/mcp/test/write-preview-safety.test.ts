import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { collect, writeToolNames, type PlatformKey } from "../src/registry";

const PLATFORMS: [PlatformKey, unknown][] = [
  ["meta_ads", { accessToken: "x" }],
  ["google_ads", { developerToken: "x", clientId: "x", clientSecret: "x", refreshToken: "x", accessToken: "x" }],
  ["tiktok_ads", { accessToken: "x" }],
  ["pinterest_ads", { accessToken: "x" }],
  ["snapchat_ads", { accessToken: "x" }],
  ["reddit_ads", { accessToken: "x" }],
  ["x_ads", { accessToken: "x", allowedAccountIds: ["123"], scope: "ads.read ads.write offline.access" }],
  ["bing_ads", { accessToken: "x", environment: "sandbox", identityProvider: "Google", allowedAccounts: { "123": "456" } }],
  ["amazon_ads", { accessToken: "x", clientId: "x", allowedAccountIds: ["EU:123"] }],
  ["openai_ads", { accessToken: "x", verifiedAccountId: "adacct_123", allowedAccountIds: ["adacct_123"] }],
  ["linkedin_ads", { accessToken: "x", allowedAccountIds: ["123"], jobSigningKey: "x".repeat(64) }],
  ["apple_ads", { accessToken: "x" }],
  ["rtb_house", { accessToken: "x" }],
];

const POOL = ["123", "1234567890", "act_123", "EU:123", "adacct_123", "a2_123", "9xdemo1abcd", "f9cd9107-0000-4000-8000-000000000001", "https://example.com", "2027-01-01", "2027-01-01T10:00:00Z", "EUR", "FR", "x", "Name"];
type Any = z.ZodTypeAny;

function sample(schema: Any, depth = 0): unknown {
  if (depth > 8) return undefined;
  const def = (schema as { _def: Record<string, any> })._def;
  const ok = (v: unknown) => schema.safeParse(v).success;
  switch (def.typeName) {
    case "ZodOptional": case "ZodNullable": return sample(def.innerType, depth + 1);
    case "ZodDefault": return def.defaultValue();
    case "ZodEffects": { const v = sample(def.schema, depth + 1); return v; }
    case "ZodBranded": case "ZodReadonly": case "ZodCatch": case "ZodPipeline": return sample(def.innerType ?? def.in ?? def.type, depth + 1);
    case "ZodLazy": return sample(def.getter(), depth + 1);
    case "ZodLiteral": return def.value;
    case "ZodEnum": return def.values[0];
    case "ZodNativeEnum": return Object.values(def.values)[0];
    case "ZodBoolean": return false;
    case "ZodNumber": case "ZodBigInt": return [1, 10, 100, 0.5, 1000].find(ok) ?? 1;
    case "ZodString": return POOL.find(ok) ?? "x";
    case "ZodArray": { const n = Math.max(1, def.minLength?.value ?? 0); return Array.from({ length: n }, () => sample(def.type, depth + 1)); }
    case "ZodTuple": return def.items.map((i: Any) => sample(i, depth + 1));
    case "ZodRecord": return {};
    case "ZodUnion": case "ZodDiscriminatedUnion": { const opts = def.options instanceof Map ? [...def.options.values()] : def.options; for (const o of opts) { const v = sample(o, depth + 1); if (ok(v)) return v; } return sample(opts[0], depth + 1); }
    case "ZodIntersection": return { ...(sample(def.left, depth + 1) as object), ...(sample(def.right, depth + 1) as object) };
    case "ZodObject": return objectOf(def.shape(), depth + 1);
    default: return undefined;
  }
}
function objectOf(shape: Record<string, Any>, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, s] of Object.entries(shape)) if (!s.isOptional()) out[k] = sample(s, depth);
  return out;
}

const READ_POST = (url: string, body: string) => /\/list$/.test(new URL(url).pathname) || /"method"\s*:\s*"(initialize|tools\/list|notifications\/initialized)"/.test(body) || /"name"\s*:\s*"[a-z_]*(get|list|search|read|fetch|describe)[a-z_]*"/.test(body);
const VALIDATE_ONLY = (url: string, body: string) => /validate_?only=true|"validate_?[Oo]nly"\s*:\s*true|validateOnly/.test(url + body);

describe("no write tool writes without confirm", () => {
  afterEach(() => vi.unstubAllGlobals());
  for (const [platform, config] of PLATFORMS) {
    it(`${platform}: every write tool, called without confirm, sends no POST, PUT, PATCH or DELETE`, async () => {
      const writes: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (input: any, init: any = {}) => {
        const method = String(init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
        const url = String(input instanceof Request ? input.url : input);
        const body = String(init.body ?? "");
        if (method !== "GET" && method !== "HEAD" && !VALIDATE_ONLY(url, body) && !READ_POST(url, body)) writes.push(`${method} ${url} ${body.slice(0, 160)}`);
        return new Response(JSON.stringify({ data: [], code: 0 }), { status: 200, headers: { "content-type": "application/json" } });
      }));
      const names = new Set(writeToolNames(platform));
      const tools = collect(platform, config).filter(t => names.has(t.name));
      expect(tools.length).toBeGreaterThan(0);
      const leaks: Record<string, string[]> = {};
      let previewed = 0;
      for (const tool of tools) {
        writes.length = 0;
        const args = objectOf(tool.shape as Record<string, Any>);
        delete args.confirm;
        try { const r: any = await tool.handler(args); if (!r?.isError) previewed++; } catch { /* a refusal writes nothing */ }
        if (writes.length) leaks[tool.name] = [...writes];
      }
      console.log(`${platform}: ${previewed}/${tools.length} write tools reached their preview with generated arguments`);
      expect(leaks).toEqual({});
    }, 120_000);
  }
});
