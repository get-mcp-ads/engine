import { extractSourceReport } from "../src/data-reports";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import {
  DataError,
  reportSchema,
  type Principal,
  type Sql,
} from "@get-mcp-ads/data";
import {
  createKey,
  dashboardPrincipal,
  authenticateKey,
  changeKey,
  monthPeriod,
} from "@get-mcp-ads/data/keys";
import {
  createJob,
  readJob,
  cancelJob,
  type Job,
} from "@get-mcp-ads/data/store";
import { demoReport } from "@get-mcp-ads/data/format";
import { processJob } from "../../data/src/pipeline";
import { handleDataRequest } from "../../data/src/http";
import type { Env, Extractor } from "../../data/src/types";

const url = process.env.DATABASE_URL_TEST;
const local = Boolean(
  url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname),
);
describe.skipIf(!local)(
  "Data pipeline with PostgreSQL and private result storage",
  () => {
    const pool = local ? new Pool({ connectionString: url }) : null;
    const sql = (async (parts: TemplateStringsArray, ...values: unknown[]) =>
      (
        await pool!.query(
          parts.reduce(
            (s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""),
            "",
          ),
          values,
        )
      ).rows) as Sql;
    const orgId = crypto.randomUUID(),
      userId = crypto.randomUUID(),
      objects = new Map<string, string>();
    const env = {
      DATA_PUBLIC_URL: "https://api.example.com",
      DATA_INTERNAL_SECRET: "pipeline-test",
      DATA_QUEUE: { async send() {} },
      DATA_RESULTS: {
        async put(key: string, value: string) {
          objects.set(key, value);
        },
        async get(key: string) {
          const value = objects.get(key);
          return value === undefined
            ? null
            : { json: async () => JSON.parse(value) };
        },
      },
    } as unknown as Env;
    let admin: Principal,
      principal: Principal,
      key: { id: string; key: string };
    const query = reportSchema.parse({
      source: "meta_ads",
      account_ids: ["act_123"],
      date_range: { start: "2026-09-01", end: "2026-09-02" },
      dimensions: ["date", "campaign_id"],
      metrics: ["spend", "clicks"],
    });
    const extract: Extractor = async (_sql, _env, _p, q, a, d) =>
      demoReport(q, a, d);
    beforeAll(async () => {
      await sql`INSERT INTO orgs(id,name,plan) VALUES(${orgId},'Data pipeline tests','enterprise')`;
      await sql`INSERT INTO users(id,clerk_user_id,email) VALUES(${userId},${"data_pipeline_" + userId},${userId + "@example.test"})`;
      await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${orgId},${userId},'owner')`;
      await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids) VALUES(${orgId},'meta_ads','active','["act_123"]')`;
      admin = await dashboardPrincipal(sql, orgId, userId);
    });
    beforeEach(async () => {
      await sql`UPDATE data_jobs SET state='cancelled',lease_until=NULL,lease_token=NULL WHERE org_id=${orgId}`;
      key = await createKey(sql, admin, {
        name: "Pipeline test",
        accounts: [{ source: "meta_ads", account_id: "act_123" }],
        scopes: [
          "accounts:read",
          "reports:read",
          "exports:create",
          "exports:read",
          "usage:read",
        ],
      });
      principal = await authenticateKey(sql, key.key, null);
    });
    afterAll(async () => {
      await sql`DELETE FROM orgs WHERE id=${orgId}`;
      await sql`DELETE FROM users WHERE id=${userId}`;
      await pool!.end();
    });
    const request = (path: string) =>
      handleDataRequest(
        new Request("https://api.example.com/v1/" + path, {
          headers: { Authorization: `Bearer ${key.key}` },
        }),
        env,
        sql,
        extract,
      );
    it("exports Adjust through a scoped key with native measurement context and blocks a foreign application", async () => {
      await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids,metadata) VALUES(${orgId},'adjust','active','["selected-adjust-app"]','{"environment":"production"}')`;
      const adjustAdmin = await dashboardPrincipal(sql, orgId, userId);
      const grant = await createKey(sql, adjustAdmin, { name: "Adjust extraction", accounts: [{ source: "adjust", account_id: "selected-adjust-app" }], scopes: ["catalog:read", "reports:read", "exports:create", "exports:read"] });
      const q = reportSchema.parse({ source: "adjust", account_ids: ["selected-adjust-app"], date_range: { start: "2026-10-01", end: "2026-10-07" }, level: "account", dimensions: ["os_name"], metrics: ["revenue", "roas"], adjust_options: { currency: "EUR", attribution_source: "first", utc_offset: "+02:00" } });
      const nativeExtract: Extractor = async (_sql, _env, _p, query, account, date) => extractSourceReport(async () => ({
        appToken: account, dateRange: q.date_range, environment: "production", currency: "EUR", utcOffset: "+02:00",
        attribution: { source: "first", types: [], reattributed: "all", adSpendMode: "network", cohortMaturity: "immature", iapRevenueMode: "GROSS_100" }, osNames: [],
        rows: [{ app_token: account, os_name: "ios", revenue: 20, roas: .4 }, { app_token: account, os_name: "android", revenue: 30, roas: .6 }],
        totals: { revenue: 50, roas: .55 }, warnings: [], partial: false, truncated: false,
      }), query, account, date);
      const req = (path: string, body?: unknown) => handleDataRequest(new Request("https://api.example.com/v1/" + path, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${grant.key}`, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), env, sql, nativeExtract);
      const response = await req("reports/query", q);
      expect(response.status).toBe(200);
      const result: any = await response.json();
      expect(result.rows.map((r: any) => r.os_name)).toEqual(["android", "ios"]);
      expect(result.metadata.query.adjust_options).toEqual(q.adjust_options);
      expect(result.metadata.native_reports).toHaveLength(1);
      expect(result.metadata.native_reports[0]).toMatchObject({ totals: { revenue: 50, roas: .55 }, measurement: { currency: "EUR", utc_offset: "+02:00", attribution: { source: "first" } } });
      const json: any = await (await req(`exports/${result.export_id}/download?format=json`)).json();
      expect(json.metadata.native_reports).toEqual(result.metadata.native_reports);
      const csv = await (await req(`exports/${result.export_id}/download?format=csv`)).text();
      expect(csv).toContain("adjust,selected-adjust-app,EUR,UTC+02:00,android,30,0.6");
      expect((await req("reports/query", { ...q, account_ids: ["foreign-adjust-app"] })).status).toBe(403);
    });
    it("publishes one period chunk using native totals before the spend filter", async () => {
      const q=reportSchema.parse({...query,level:"ad",dimensions:["ad_id","ad_effective_status"],metrics:["spend","purchases","purchase_value","roas","cpa","reach"],purchase_event:"omni_purchase",date_range:{start:"2026-09-14",end:"2026-09-20"},filters:[{field:"spend",operator:"gte",value:200},{field:"ad_effective_status",operator:"eq",value:"ACTIVE"}]});
      const job=await createJob(sql,principal,q);
      expect(job.total_steps).toBe(1);
      let calls=0;
      const read:Extractor=async(_sql,_env,_p,query,account,date)=>extractSourceReport(async(_name,args)=>{
        calls++;
        expect(args.timeRange).toEqual({since:"2026-09-14",until:"2026-09-20"});
        expect(args.timeIncrement).toBe("all_days");
        return {data:[{ad_id:"1",ad_effective_status:"ACTIVE",spend:"210",reach:"120",actions:[{action_type:"omni_purchase",value:"3"}],action_values:[{action_type:"omni_purchase",value:"1050"}]},{ad_id:"2",ad_effective_status:"ACTIVE",spend:"140"}],reporting_context:{pagination_exhausted:true}};
      },query,account,date);
      await processJob(sql,env,job.id,read);
      await processJob(sql,env,job.id,read);
      const finished=await readJob(sql,principal,job.id);
      expect(finished.state).toBe("succeeded");
      expect(calls).toBe(1);
      const manifest=JSON.parse(objects.get(finished.result_key!)!);
      expect(manifest.chunks).toHaveLength(1);
      const report=JSON.parse(objects.get(manifest.chunks[0].key)!);
      expect(report.rows).toHaveLength(1);
      expect(report.rows[0]).toMatchObject({spend:210,roas:5,cpa:70,reach:120});
      expect(report.metadata.date_range).toEqual(q.date_range);
    });
    it("survives duplicate workers without duplicate rows or usage and serves immutable pages", async () => {
      const job = await createJob(sql, principal, query);
      let calls = 0;
      const counted: Extractor = async (...args) => {
        calls++;
        return extract(...args);
      };
      for (let step = 0; step < 3; step++)
        await Promise.all(
          Array.from({ length: 4 }, () =>
            processJob(sql, env, job.id, counted),
          ),
        );
      const completed = await readJob(sql, principal, job.id);
      expect(completed.state).toBe("succeeded");
      expect(Number(completed.row_count)).toBe(2);
      expect(calls).toBe(2);
      const [meter] =
        await sql`SELECT rows FROM data_usage WHERE org_id=${orgId} AND scope=${"key:" + principal.identityId} AND period=${monthPeriod(principal)}`;
      expect(Number(meter.rows)).toBe(2);
      const first = (await (
        await request(`exports/${job.id}/rows?limit=1`)
      ).json()) as any;
      const second = (await (
        await request(
          `exports/${job.id}/rows?limit=1&cursor=${encodeURIComponent(first.next_cursor)}`,
        )
      ).json()) as any;
      expect(first.rows[0].date).toBe("2026-09-01");
      expect(second.rows[0].date).toBe("2026-09-02");
      expect(second.next_cursor).toBeNull();
      const downloaded = (await (
        await request(`exports/${job.id}/download?format=json`)
      ).json()) as any;
      expect(downloaded.rows).toHaveLength(2);
      expect(downloaded.metadata.complete).toBe(true);
      expect(
        await (await request(`exports/${job.id}/download?format=csv`)).text(),
      ).toContain("2026-09-02");
    });
    it("serves a scheduled snapshot only with its destination and current account grants", async () => {
      const job = await createJob(sql, admin, query);
      for (let i = 0; i < 3; i++) await processJob(sql, env, job.id, extract);
      const connectionId = crypto.randomUUID(),
        destinationId = crypto.randomUUID(),
        syncId = crypto.randomUUID();
      await sql`INSERT INTO data_google_connections(id,org_id,label,scopes,encrypted_credentials) VALUES(${connectionId},${orgId},'Fixture','[]','fixture')`;
      await sql`INSERT INTO data_destinations(id,org_id,name,google_connection_id,config,verified_at) VALUES(${destinationId},${orgId},'Fixture',${connectionId},${JSON.stringify({ type: "google_sheets", spreadsheet_id: destinationId, sheet_name: "Data" })}::jsonb,now())`;
      await sql`INSERT INTO data_syncs(id,org_id,identity_id,name,query,destination_id,interval_minutes,lookback_days,timezone) VALUES(${syncId},${orgId},${job.identity_id},'Fixture',${JSON.stringify(query)}::jsonb,${destinationId},1440,7,'UTC')`;
      await sql`UPDATE data_jobs SET destination_id=${destinationId},sync_id=${syncId} WHERE id=${job.id}`;
      const lookerKey = await createKey(sql, admin, {
        name: "Read-only Looker",
        accounts: principal.accounts,
        scopes: ["syncs:read", "exports:read"],
        destination_ids: [destinationId],
      });
      const get = (path: string, token = lookerKey.key) =>
        handleDataRequest(
          new Request("https://api.example.com/v1/" + path, {
            headers: { Authorization: `Bearer ${token}` },
          }),
          env,
          sql,
          extract,
        );
      expect((await get(`exports/${job.id}/rows`, key.key)).status).toBe(200);
      const latest = await get(`syncs/${syncId}/latest`);
      expect(latest.status).toBe(200);
      expect(await latest.json()).toMatchObject({
        export_id: job.id,
        row_count: 2,
      });
      expect((await get(`exports/${job.id}/rows`)).status).toBe(200);
      const lookerPrincipal = await authenticateKey(sql, lookerKey.key, null);
      await expect(
        cancelJob(
          sql,
          {
            ...lookerPrincipal,
            scopes: [...lookerPrincipal.scopes, "exports:create"],
          },
          job.id,
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        cancelJob(sql, { ...admin, admin: false, userId:crypto.randomUUID() }, job.id),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await sql`UPDATE data_keys SET destination_ids='[]' WHERE id=${lookerKey.id}`;
      expect((await get(`syncs/${syncId}/latest`)).status).toBe(404);
      await sql`UPDATE data_keys SET destination_ids=${JSON.stringify([destinationId])}::jsonb,accounts='[]' WHERE id=${lookerKey.id}`;
      expect((await get(`syncs/${syncId}/latest`)).status).toBe(404);
      expect((await get(`exports/${job.id}/rows`)).status).toBe(403);
      await changeKey(sql, admin, lookerKey.id, "revoke");
      expect((await get(`syncs/${syncId}/latest`)).status).toBe(401);
    });
    it("keeps published rows immutable when an expired worker returns late", async () => {
      const oneDay = {
        ...query,
        date_range: { start: "2026-09-01", end: "2026-09-01" },
      };
      const job = await createJob(sql, principal, oneDay);
      let release!: () => void, entered!: () => void;
      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const oldWorker = processJob(sql, env, job.id, async (...args) => {
        entered();
        await waiting;
        const result = await extract(...args);
        return {
          ...result,
          rows: result.rows.map((row) => ({ ...row, spend: 111 })),
        };
      });
      await started;
      await sql`UPDATE data_jobs SET lease_until=now()-interval '1 second' WHERE id=${job.id}`;
      await processJob(sql, env, job.id, async (...args) => {
        const result = await extract(...args);
        return {
          ...result,
          rows: result.rows.map((row) => ({ ...row, spend: 222 })),
        };
      });
      await processJob(sql, env, job.id, extract);
      release();
      await oldWorker;
      const data = (await (await request(`exports/${job.id}/rows`)).json()) as {
        rows: { spend: number }[];
      };
      expect(data.rows).toEqual([expect.objectContaining({ spend: 222 })]);
      const [saved] =
        await sql<Job>`SELECT * FROM data_jobs WHERE id=${job.id}`;
      expect(saved.state).toBe("succeeded");
      expect(Number(saved.row_count)).toBe(1);
    });
    it("rechecks revocation after a provider request before committing or publishing", async () => {
      const job = await createJob(sql, principal, query);
      await processJob(sql, env, job.id, async (...args) => {
        await changeKey(sql, admin, key.id, "revoke");
        return extract(...args);
      });
      const [saved] =
        await sql<Job>`SELECT * FROM data_jobs WHERE id=${job.id}`;
      expect(saved.state).toBe("blocked");
      expect(saved.checkpoint).toBe(0);
      expect(saved.result_key).toBeNull();
      expect((await request(`exports/${job.id}`)).status).toBe(401);
    });
    it("retries a temporary source error from the last committed segment", async () => {
      const job = await createJob(sql, principal, query);
      await processJob(sql, env, job.id, extract);
      await processJob(sql, env, job.id, async () => {
        throw new DataError(
          "SOURCE_UNAVAILABLE",
          "Temporary source failure",
          503,
        );
      });
      let saved = await readJob(sql, principal, job.id);
      expect(saved.state).toBe("queued");
      expect(saved.checkpoint).toBe(1);
      await sql`UPDATE data_jobs SET next_attempt_at=now() WHERE id=${job.id}`;
      await processJob(sql, env, job.id, extract);
      await processJob(sql, env, job.id, extract);
      saved = await readJob(sql, principal, job.id);
      expect(saved.state).toBe("succeeded");
      expect(Number(saved.row_count)).toBe(2);
    });
    it("blocks a row budget overflow without publishing a partial result", async () => {
      await sql`UPDATE data_keys SET rows_per_month=1 WHERE id=${key.id}`;
      const job = await createJob(sql, principal, query);
      await processJob(sql, env, job.id, extract);
      await processJob(sql, env, job.id, extract);
      const saved = await readJob(sql, principal, job.id);
      expect(saved.state).toBe("blocked");
      expect(saved.result_key).toBeNull();
      expect(saved.checkpoint).toBe(1);
      expect((await request(`exports/${job.id}/rows`)).status).toBe(409);
    });
    it("refuses stale and foreign cursors and denies expired downloads", async () => {
      const job = await createJob(sql, principal, query);
      for (let i = 0; i < 3; i++) await processJob(sql, env, job.id, extract);
      const invalid = btoa(JSON.stringify([crypto.randomUUID(), 1]));
      expect(
        (
          await request(
            `exports/${job.id}/rows?cursor=${encodeURIComponent(invalid)}`,
          )
        ).status,
      ).toBe(400);
      await sql`UPDATE data_jobs SET expires_at=now()-interval '1 second' WHERE id=${job.id}`;
      expect((await request(`exports/${job.id}/download`)).status).toBe(410);
    });
  },
);
