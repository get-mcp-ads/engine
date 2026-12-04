import { builtinModules, createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { Pool } from "pg";
import { dashboardPrincipal, createKey } from "@get-mcp-ads/data/keys";
import type { Sql } from "@get-mcp-ads/data";
const url = process.env.DATABASE_URL_TEST;
const local = Boolean(
  url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname),
);
describe.skipIf(!local)("Data API in the Cloudflare runtime", () => {
  it("authenticates, checkpoints to real local R2, streams downloads and uses Node-compatible encryption", async () => {
    const require = createRequire(import.meta.url),
      runtimeRequire = createRequire(require.resolve("wrangler/package.json"));
    const {
        Miniflare,
        convertV4MiniflareOptions,
        Response: RuntimeResponse,
      } = runtimeRequire("miniflare"),
      { buildSync } = runtimeRequire("esbuild");
    const pool = new Pool({ connectionString: url }),
      orgId = crypto.randomUUID(),
      userId = crypto.randomUUID();
    const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
      (
        await pool.query(
          parts.reduce(
            (s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""),
            "",
          ),
          values,
        )
      ).rows) as Sql;
    let mf: any;
    try {
      await sql`INSERT INTO orgs(id,name,plan) VALUES(${orgId},'Data runtime test','enterprise')`;
      await sql`INSERT INTO users(id,clerk_user_id,email) VALUES(${userId},${"data_runtime_" + userId},${userId + "@example.test"})`;
      await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${orgId},${userId},'owner')`;
      await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids) VALUES(${orgId},'meta_ads','active','["act_runtime"]')`;
      const admin = await dashboardPrincipal(sql, orgId, userId);
      const key = await createKey(sql, admin, {
        name: "Runtime test",
        environment: "live",
        accounts: [{ source: "meta_ads", account_id: "act_runtime" }],
        scopes: [
          "accounts:read",
          "reports:read",
          "exports:create",
          "exports:read",
        ],
      });
      const http = fileURLToPath(
          new URL("../../data/src/http.ts", import.meta.url),
        ),
        pipeline = fileURLToPath(
          new URL("../../data/src/pipeline.ts", import.meta.url),
        ),
        crypt = fileURLToPath(
          new URL("../../../packages/db/src/crypto.ts", import.meta.url),
        );
      const script = buildSync({
        stdin: {
          contents: `
        import {handleDataRequest} from ${JSON.stringify(http)};
        import {processJob} from ${JSON.stringify(pipeline)};
        import {encryptToken,decryptToken} from ${JSON.stringify(crypt)};
        const sql=async(parts,...values)=>{const r=await fetch('https://database.fixture/query',{method:'POST',body:JSON.stringify({text:parts.reduce((s,p,i)=>s+p+(i<values.length?'$'+(i+1):''),''),values})});if(!r.ok)throw new Error(await r.text());return r.json();};
        export default {async fetch(request,env){env.DATA_QUEUE={async send(){}};
          const path=new URL(request.url).pathname;
          if(path==='/fixture/crypto')return Response.json({roundtrip:decryptToken(encryptToken('test-token','a'.repeat(64)),'a'.repeat(64))==='test-token'});
          if(path.startsWith('/fixture/tick/')){await processJob(sql,env,path.split('/').at(-1));return Response.json({ok:true});}
          return handleDataRequest(request,env,sql);
        }};`,
          resolveDir: process.cwd(),
          loader: "ts",
        },
        bundle: true,
        format: "esm",
        platform: "browser",
        external: ["node:*", ...builtinModules],
        banner: { js: 'import { createRequire as createNodeRequire } from "node:module"; const require = createNodeRequire("/");' },
        write: false,
      }).outputFiles[0].text;
      const outboundService = async (request: Request) => {
        expect(new URL(request.url).origin).toBe("https://database.fixture");
        const query = (await request.json()) as {
          text: string;
          values: unknown[];
        };
        try {
          return new RuntimeResponse(
            JSON.stringify((await pool.query(query.text, query.values)).rows),
            { headers: { "Content-Type": "application/json" } },
          );
        } catch (e) {
          return new RuntimeResponse(String(e), { status: 500 });
        }
      };
      const sourceScript = buildSync({
        stdin: {
          contents: `
        import {WorkerEntrypoint} from 'cloudflare:workers';
        import {extractInternalSegment} from ${JSON.stringify(fileURLToPath(new URL("../src/data-internal.ts", import.meta.url)))};
        import {demoReport} from ${JSON.stringify(fileURLToPath(new URL("../../../packages/data/src/format.ts", import.meta.url)))};
        const sql=async(parts,...values)=>{const r=await fetch('https://database.fixture/query',{method:'POST',body:JSON.stringify({text:parts.reduce((s,p,i)=>s+p+(i<values.length?'$'+(i+1):''),''),values})});if(!r.ok)throw new Error(await r.text());return r.json();};
        export class DataSourceGateway extends WorkerEntrypoint {
          async extract(input){return extractInternalSegment(sql,this.env,input,async(_sql,_env,_p,q,a,d)=>demoReport(q,a,d));}
        }
        export default {fetch(){return new Response('No public extraction route',{status:404});}};
      `,
          resolveDir: process.cwd(),
          loader: "ts",
        },
        bundle: true,
        format: "esm",
        platform: "browser",
        external: ["node:*", "cloudflare:workers", ...builtinModules],
        banner: { js: 'import { createRequire as createNodeRequire } from "node:module"; const require = createNodeRequire("/");' },
        write: false,
      }).outputFiles[0].text;
      mf = new Miniflare(
        convertV4MiniflareOptions({
          workers: [
            {
              name: "data-runtime",
              modules: true,
              script,
              compatibilityDate: "2026-09-01",
              compatibilityFlags: ["nodejs_compat"],
              r2Buckets: ["DATA_RESULTS"],
              bindings: { DATA_PUBLIC_URL: "https://data.fixture" },
              outboundService,
              serviceBindings: {
                SOURCE_GATEWAY: {
                  name: "source-runtime",
                  entrypoint: "DataSourceGateway",
                },
              },
            },
            {
              name: "source-runtime",
              modules: true,
              script: sourceScript,
              compatibilityDate: "2026-09-01",
              compatibilityFlags: ["nodejs_compat"],
              outboundService,
            },
          ],
        }),
      );
      const headers = {
        Authorization: `Bearer ${key.key}`,
        "Content-Type": "application/json",
      };
      expect(
        await (
          await mf.dispatchFetch("https://data.fixture/fixture/crypto")
        ).json(),
      ).toEqual({ roundtrip: true });
      const created = await mf.dispatchFetch(
        "https://data.fixture/v1/exports",
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            query: {
              source: "meta_ads",
              account_ids: ["act_runtime"],
              date_range: { start: "2026-09-01", end: "2026-09-02" },
            },
          }),
        },
      );
      expect(created.status).toBe(202);
      const job = await created.json();
      for (let step = 0; step < 3; step++)
        expect(
          (
            await mf.dispatchFetch(
              `https://data.fixture/fixture/tick/${job.id}`,
            )
          ).status,
        ).toBe(200);
      const status = await (
        await mf.dispatchFetch(`https://data.fixture/v1/exports/${job.id}`, {
          headers,
        })
      ).json();
      expect(status.state).toBe("succeeded");
      const result = await (
        await mf.dispatchFetch(
          `https://data.fixture/v1/exports/${job.id}/download?format=json`,
          { headers },
        )
      ).json();
      expect(result.rows).toHaveLength(2);
      expect(result.metadata.warnings.join()).toContain("Synthetic");
      const denied = await mf.dispatchFetch(
        `https://data.fixture/v1/exports/${job.id}/download`,
      );
      expect(denied.status).toBe(401);
    } finally {
      if (mf) await mf.dispose();
      await sql`DELETE FROM orgs WHERE id=${orgId}`;
      await sql`DELETE FROM users WHERE id=${userId}`;
      await pool.end();
    }
  }, 20000);
});
