import { URL } from "node:url";
import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import { Pool } from "pg";
import type { Sql, Principal } from "@get-mcp-ads/data";
import { dashboardToken } from "@get-mcp-ads/data/crypto";
import { handleDataRequest } from "./http";
import { dashboardPrincipal } from "@get-mcp-ads/data/keys";
import { jobPrincipal } from "@get-mcp-ads/data/store";
import { sheetOperation, dispatchSheetExports } from "./sheet-exports";
import type { Env } from "./types";
const mocks = vi.hoisted(() => ({ google: vi.fn() }));
vi.mock("@get-mcp-ads/data/google", async (original) => ({
  ...(await original<object>()),
  googleAccessToken: async () => "test",
  googleRequest: mocks.google,
}));
const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
describe.skipIf(!local)("Sheets export lifecycle against PostgreSQL", () => {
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
  const org = crypto.randomUUID(),
    user = crypto.randomUUID(),
    google = crypto.randomUUID();
  let p: Principal;
  let fileCounter = 0;
  const books = new Map<string, any[]>();
  const fileOwners = new Map<string, string>();
  const cells = new Map<string, unknown[][]>();
  const queue = vi.fn(async () => {});
  const env = {
    DATA_QUEUE: { send: queue },
    APP_BASE_URL: "https://app.example.com",
  } as unknown as Env;
  const config = (extra: object = {}) => ({
    name: "Validation",
    query: {
      source: "meta_ads",
      account_ids: ["act_1"],
      dimensions: ["date"],
      metrics: ["spend"],
    },
    period: { type: "rolling", days: 2 },
    google_connection_id: google,
    ...extra,
  });
  const op = (name: string, args: unknown, principal = p) =>
    sheetOperation(sql, env, principal, name, args) as Promise<any>;
  const draft = (extra: object = {}) =>
    op("prepare_sheet_export", {
      request_id: crypto.randomUUID(),
      config: config(extra),
    });
  const start = (e: any) =>
    op("start_sheet_export", { id: e.id, revision: e.revision, confirm: true });
  const manage = (e: any, action: string, request_id = crypto.randomUUID()) =>
    op("manage_sheet_export", {
      id: e.id,
      revision: e.revision,
      action,
      request_id,
    });
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Sheets test','enterprise')`;
    await sql`INSERT INTO users(id,clerk_user_id,email) VALUES(${user},${"sheet-test-" + user},${user + "@example.test"})`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${user},'owner')`;
    await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids) VALUES(${org},'meta_ads','active','["act_1"]')`;
    await sql`INSERT INTO data_google_connections(id,org_id,label,scopes,encrypted_credentials,connected_by) VALUES(${google},${org},'Test','["https://www.googleapis.com/auth/drive.file"]','not-a-real-token',${user})`;
    p = await dashboardPrincipal(sql, org, user);
  });
  afterAll(async () => {
    await sql`DELETE FROM orgs WHERE id=${org}`;
    await sql`DELETE FROM users WHERE id=${user}`;
    await pool!.end();
  });
  beforeEach(() => {
    queue.mockClear();
    mocks.google.mockReset();
    mocks.google.mockImplementation(async (_token, service, path, init) => {
      if (service === "drive" && path.includes("?q=")) return { files: [] };
      if (service === "drive" && init?.method === "POST") {
        const id = "test_spreadsheet_" + ++fileCounter;
        books.set(id, [{ sheetId: 0, title: "Feuille 1", index: 0, sheetType: "GRID" }]);
        fileOwners.set(id, JSON.parse(init.body).appProperties.getmcpads_export);
        return { id };
      }
      if (service === "drive" && path.includes("fields=appProperties"))
        return { appProperties: { getmcpads_export: fileOwners.get(path.match(/files\/([^?]+)/)[1]) } };
      if (service === "drive") return { capabilities: { canEdit: true } };
      const id = path.match(/spreadsheets\/([^/?:]+)/)[1];
      const tabs = books.get(id) || [];
      if (path.includes("/values/")) return { values: cells.get(id) || [] };
      if (!init)
        return {
          properties: { title: "Validation" },
          sheets: tabs.map(({ developerMetadata, ...properties }) => ({ properties, developerMetadata })),
        };
      const replies = JSON.parse(init.body).requests.map((request: any) => {
        if (request.updateSheetProperties) {
          const props = request.updateSheetProperties.properties;
          Object.assign(tabs.find(t => t.sheetId === props.sheetId), props);
          return {};
        }
        if (request.createDeveloperMetadata) {
          const metadata = request.createDeveloperMetadata.developerMetadata;
          tabs.find(t => t.sheetId === metadata.location.sheetId).developerMetadata = [metadata];
          return { createDeveloperMetadata: { developerMetadata: metadata } };
        }
        const props = request.addSheet.properties;
        tabs.push(props);
        return { addSheet: { properties: props } };
      });
      books.set(id, tabs);
      return { replies };
    });
  });
  it("enforces write permission, workspace and account boundaries before side effects", async () => {
    await expect(
      op(
        "prepare_sheet_export",
        { request_id: crypto.randomUUID(), config: config() },
        { ...p, admin: false, permission:"read" },
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      draft({
        query: {
          source: "meta_ads",
          account_ids: ["foreign"],
          dimensions: ["date"],
          metrics: ["spend"],
        },
      }),
    ).rejects.toMatchObject({ status: 403 });
    const d = await draft();
    await expect(
      op(
        "open_sheet_export",
        { id: d.export.id },
        { ...p, orgId: crypto.randomUUID() },
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(mocks.google).not.toHaveBeenCalled();
  });
  it("deduplicates drafts and rejects request-id reuse with different settings", async () => {
    const id = crypto.randomUUID();
    const a = await op("prepare_sheet_export", {
      request_id: id,
      config: config(),
    });
    const b = await op("prepare_sheet_export", {
      request_id: id,
      config: config(),
    });
    expect(b.export.id).toBe(a.export.id);
    await expect(
      op("prepare_sheet_export", {
        request_id: id,
        config: config({ name: "Different" }),
      }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });
  it("creates and updates a period export and enqueues one native extraction per account", async () => {
    const scoped={source:"meta_ads",account_ids:["act_1"],level:"ad",dimensions:["campaign_name","adset_name","ad_id","ad_name","ad_effective_status"],metrics:["spend","impressions","clicks","ctr","cpm","purchases","purchase_value","roas","cpa"],purchase_event:"omni_purchase",filters:[{field:"spend",operator:"gte",value:200},{field:"ad_effective_status",operator:"eq",value:"ACTIVE"}]};
    const full=config({name:"Ads 7j",query:scoped,period:{type:"rolling",days:7},schedule:{type:"daily",time:"08:00",timezone:"Europe/Paris"},target:{type:"new",title:"Meta ROAS",sheet_name:"Ads 7j"}});
    const created=await draft(full);
    expect(created.export.state).toBe("draft");
    expect(mocks.google).not.toHaveBeenCalled();
    const updated=await op("update_sheet_export",{id:created.export.id,revision:created.export.revision,config:full});
    expect(updated.export.config.query.dimensions).not.toContain("date");
    await start(updated.export);
    const [job]=await sql<any>`SELECT * FROM data_jobs WHERE sheet_export_id=${created.export.id}`;
    expect(job.total_steps).toBe(1);
    expect(job.query.date_range.end>job.query.date_range.start).toBe(true);
    expect(job.query.filters).toEqual(scoped.filters);
    expect(job.query.purchase_event).toBe("omni_purchase");
  });
  it("starts once despite concurrent submissions and does not overwrite another tab", async () => {
    const d = await draft();
    const results = await Promise.allSettled([
      start(d.export),
      start(d.export),
    ]);
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    const a = await op("open_sheet_export", { id: d.export.id });
    expect(a.jobs).toHaveLength(1);
    expect(a.export.spreadsheet_url).toContain("test_spreadsheet_");
    const count = fileCounter;
    const b = await start(a.export);
    expect(b.jobs).toHaveLength(1);
    expect(fileCounter).toBe(count);
    await expect(
      op("update_sheet_export", {
        id: a.export.id,
        revision: a.export.revision,
        config: config({ name: "Edited" }),
      }),
    ).rejects.toMatchObject({ code: "EXPORT_BUSY" });
    const paused = await manage(a.export, "pause");
    expect(paused.jobs[0].state).toBe("cancelled");
    expect(paused.export.revision).toBe(a.export.revision + 1);
    await expect(start(a.export)).rejects.toMatchObject({
      code: "EXPORT_CHANGED",
    });
  });
  it("requires explicit replacement of an existing tab", async () => {
    const id = "existing_spreadsheet_123";
    books.set(id, [{ sheetId: 2, title: "Data" }]);
    const d = await draft({
      target: { type: "existing", spreadsheet_id: id, sheet_name: "Data" },
    });
    await expect(start(d.export)).rejects.toMatchObject({
      code: "TAB_CONFIRMATION_REQUIRED",
    });
    expect(books.get(id)).toHaveLength(1);
    const u = await op("update_sheet_export", {
      id: d.export.id,
      revision: 1,
      config: config({
        target: {
          type: "existing",
          spreadsheet_id: id,
          sheet_name: "Data",
          replace_existing_tab: true,
        },
      }),
    });
    const a = await start(u.export);
    expect(a.jobs).toHaveLength(1);
  });
  it.each(["Ads 7j", "Feuille 1"])("uses the initial tab for a new file named %s and links to it", async (sheet_name) => {
    const d = await draft({target:{type:"new",sheet_name}});
    const result = await start(d.export);
    const id = result.export.spreadsheet_url.match(/spreadsheets\/d\/([^/]+)/)[1];
    expect(books.get(id)).toHaveLength(1);
    expect(books.get(id)![0]).toMatchObject({sheetId:0,title:sheet_name,index:0});
    expect(result.export.spreadsheet_url).toBe(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`);
    const list = await op("list_sheet_exports", {});
    expect(list.exports.find((e:any)=>e.id===d.export.id).spreadsheet_url).toBe(result.export.spreadsheet_url);
  });
  it("adds a separate tab to existing files without renaming their empty first tab", async () => {
    const id="existing_empty_spreadsheet_456";
    books.set(id,[{sheetId:0,title:"Feuille 1",index:0,sheetType:"GRID"}]);
    const d=await draft({target:{type:"existing",spreadsheet_id:id,sheet_name:"Ads 7j"}});
    const result=await start(d.export);
    expect(books.get(id)).toHaveLength(2);
    expect(books.get(id)![0]).toMatchObject({sheetId:0,title:"Feuille 1"});
    const added=books.get(id)![1];
    expect(added.title).toBe("Ads 7j");
    expect(result.export.spreadsheet_url).toMatch(new RegExp(`#gid=${added.sheetId}$`));
  });
  it("recovers an uncertain initial-tab rename without making another tab or file", async () => {
    const impl=mocks.google.getMockImplementation()!;
    let fail=true;
    mocks.google.mockImplementation(async (...args) => {
      const result=await impl(...args);
      if(fail && args[3]?.body?.includes("createDeveloperMetadata")) {
        fail=false;
        throw new Error("response lost after rename");
      }
      return result;
    });
    const d=await draft({target:{type:"new",sheet_name:"Ads 7j"}});
    await expect(start(d.export)).rejects.toThrow("response lost");
    const count=fileCounter;
    const result=await start(d.export);
    const id=result.export.spreadsheet_url.match(/spreadsheets\/d\/([^/]+)/)[1];
    expect(fileCounter).toBe(count);
    expect(books.get(id)).toHaveLength(1);
    expect(result.export.spreadsheet_url).toContain("#gid=0");
  });
  it("preserves a default tab if data was added before provisioning recovered", async () => {
    const impl=mocks.google.getMockImplementation()!;
    let fail=true;
    mocks.google.mockImplementation(async (...args) => {
      if(fail && args[2]?.includes("?fields=sheets(properties,developerMetadata)")) {
        fail=false;
        const id=args[2].match(/spreadsheets\/([^?]+)/)[1];
        cells.set(id,[["User note"]]);
        throw new Error("read timeout");
      }
      return impl(...args);
    });
    const d=await draft({target:{type:"new",sheet_name:"Ads 7j"}});
    await expect(start(d.export)).rejects.toThrow("read timeout");
    const result=await start(d.export);
    const id=result.export.spreadsheet_url.match(/spreadsheets\/d\/([^/]+)/)[1];
    expect(books.get(id)).toHaveLength(2);
    expect(books.get(id)![0].title).toBe("Feuille 1");
    expect(cells.get(id)).toEqual([["User note"]]);
  });
  it("keeps paused schedules paused on a manual run and deduplicates the request", async () => {
    const a = await start(
      (await draft({ schedule: { type: "daily", timezone: "Europe/Paris" } }))
        .export,
    );
    const paused = await manage(a.export, "pause");
    const request = crypto.randomUUID();
    const run = await manage(paused.export, "run", request);
    expect(run.export.state).toBe("paused");
    expect(run.export.next_run_at).toBeNull();
    const replay = await manage(run.export, "run", request);
    expect(replay.jobs).toHaveLength(2);
    await sql`UPDATE data_jobs SET state='succeeded' WHERE org_id=${org} AND sheet_export_id=${a.export.id} AND state='queued'`;
    const resumed = await manage(run.export, "resume");
    expect(resumed.export.state).toBe("active");
    expect(resumed.export.next_run_at).not.toBeNull();
  });
  it("stops execution when the creating administrator loses membership", async () => {
    const a = await start((await draft()).export);
    const [job] =
      await sql<any>`SELECT * FROM data_jobs WHERE id=${a.jobs[0].id}`;
    await sql`UPDATE memberships SET role='member' WHERE org_id=${org} AND user_id=${user}`;
    try {
      await expect(jobPrincipal(sql, job)).rejects.toMatchObject({
        status: 401,
      });
    } finally {
      await sql`UPDATE memberships SET role='owner' WHERE org_id=${org} AND user_id=${user}`;
    }
  });
  it("does not recreate a file after an uncertain Google response", async () => {
    const implementation = mocks.google.getMockImplementation()!;
    let attempts = 0;
    mocks.google.mockImplementation(async (...args) => {
      if (args[1] === "drive" && args[3]?.method === "POST") {
        attempts++;
        throw new Error("network timeout");
      }
      return implementation(...args);
    });
    const d = await draft();
    await expect(start(d.export)).rejects.toThrow("network timeout");
    await expect(start(d.export)).rejects.toMatchObject({
      code: "GOOGLE_CREATE_UNCERTAIN",
    });
    expect(attempts).toBe(1);
  });
  it("recovers due schedules independently of the conversation and excludes paused exports", async () => {
    const a = await start(
      (await draft({ schedule: { type: "daily", timezone: "UTC" } })).export,
    );
    await sql`UPDATE data_jobs SET state='succeeded' WHERE org_id=${org} AND sheet_export_id=${a.export.id}`;
    await sql`UPDATE data_sheet_exports SET next_run_at=now()-interval '1 minute' WHERE org_id=${org} AND id=${a.export.id}`;
    await dispatchSheetExports(sql, env);
    const r = await op("open_sheet_export", { id: a.export.id });
    expect(r.jobs).toHaveLength(2);
    expect(new Date(r.export.next_run_at).getTime()).toBeGreaterThan(
      Date.now(),
    );
    const paused = await manage(r.export, "pause");
    await dispatchSheetExports(sql, env);
    expect(
      (await op("open_sheet_export", { id: paused.export.id })).jobs,
    ).toHaveLength(2);
  });
  it("runs hourly today reports natively whatever the stored plan", async () => {
    const config = { period: {type:"today"}, schedule:{type:"hourly",timezone:"Europe/Paris"}, query:{source:"meta_ads",account_ids:["act_1"],level:"account",dimensions:["date","hour"],metrics:["spend"]} };
    await expect(op("prepare_sheet_export", {request_id:crypto.randomUUID(),config:{...config,name:"Hourly on any plan",google_connection_id:google}}, {...p,plan:"free"})).resolves.toBeDefined();
    const d=await draft(config);
    const running=await start(d.export);
    const delta=Date.parse(running.export.next_run_at)-Date.now();
    expect(delta).toBeGreaterThan(3500000);
    expect(delta).toBeLessThanOrEqual(3600000);
    const [first]=await sql<{query:{dimensions:string[]}}>`SELECT query FROM data_jobs WHERE id=${running.jobs[0].id}`;
    expect(first.query.dimensions).toEqual(["date","hour"]);
    await sql`UPDATE data_jobs SET state='succeeded',finished_at=now() WHERE sheet_export_id=${d.export.id}`;
    await sql`UPDATE data_sheet_exports SET next_run_at=now()-interval '1 minute' WHERE id=${d.export.id}`;
    await dispatchSheetExports(sql,env);
    const again=await op("open_sheet_export",{id:d.export.id});
    expect(again.jobs).toHaveLength(2);
    expect(Date.parse(again.export.next_run_at)).toBeGreaterThan(Date.now()+3500000);
    await sql`UPDATE data_jobs SET state='succeeded',finished_at=now() WHERE sheet_export_id=${d.export.id}`;
    await sql`UPDATE data_sheet_exports SET next_run_at=now()-interval '1 minute' WHERE id=${d.export.id}`;
    await sql`UPDATE orgs SET plan='free' WHERE id=${org}`;
    try {
      await dispatchSheetExports(sql,env);
      const kept=await op("open_sheet_export",{id:d.export.id});
      expect(kept.export.state).not.toBe("paused");
      expect(kept.jobs).toHaveLength(3);
      expect(Date.parse(kept.export.next_run_at)).toBeGreaterThan(Date.now()+3500000);
    } finally {await sql`UPDATE orgs SET plan='enterprise' WHERE id=${org}`;}
  });
  it("disconnects Google atomically, stops its exports and rejects member mutations", async () => {
    const connection = crypto.randomUUID();
    await sql`INSERT INTO data_google_connections(id,org_id,label,scopes,encrypted_credentials,connected_by) VALUES(${connection},${org},'Disconnect test','["https://www.googleapis.com/auth/drive.file"]','test-credentials',${user})`;
    const d = await draft({
      google_connection_id: connection,
      schedule: { type: "daily" },
    });
    const active = await start(d.export);
    const secret = "test-dashboard-secret";
    const token = await dashboardToken(org, user, secret);
    const revoke = (id: string) =>
      handleDataRequest(
        new Request(`https://api.example.com/v1/admin/google/${id}/revoke`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }),
        { ...env, DATA_INTERNAL_SECRET: secret },
        sql,
      );
    await sql`UPDATE memberships SET role='member' WHERE org_id=${org} AND user_id=${user}`;
    try {
      expect((await revoke(connection)).status).toBe(403);
    } finally {
      await sql`UPDATE memberships SET role='owner' WHERE org_id=${org} AND user_id=${user}`;
    }
    expect((await revoke(crypto.randomUUID())).status).toBe(200);
    expect(
      (await op("open_sheet_export", { id: d.export.id })).export.state,
    ).toBe("active");
    expect((await revoke(connection)).status).toBe(200);
    const [saved] =
      await sql`SELECT revoked_at,encrypted_credentials FROM data_google_connections WHERE id=${connection}`;
    expect(saved.revoked_at).toBeTruthy();
    expect(saved.encrypted_credentials).toBe("");
    const result = await op("open_sheet_export", { id: d.export.id });
    expect(result.export.state).toBe("paused");
    expect(result.export.next_run_at).toBeNull();
    expect(result.export.revision).toBe(active.export.revision + 1);
    expect(result.jobs[0].state).toBe("cancelled");
    await expect(start(result.export)).rejects.toThrow();
  });
  it("reserves scheduled capacity atomically before creating Google files", async () => {
    const a = await draft({ schedule: { type: "daily" } }),
      b = await draft({ schedule: { type: "daily" } });
    const [n] = await sql<{
      n: number;
    }>`SELECT count(*)::int AS n FROM data_sheet_exports WHERE org_id=${org} AND state<>'archived' AND config->'schedule'->>'type'<>'once' AND destination_id IS NOT NULL`;
    const claim = (e: any) =>
      sql`SELECT * FROM data_claim_sheet_export(${org}::uuid,${e.id}::uuid,${e.revision},${crypto.randomUUID()}::uuid,${n.n + 1})`;
    const result = await Promise.allSettled([claim(a.export), claim(b.export)]);
    expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      String(
        (result.find((r) => r.status === "rejected") as PromiseRejectedResult)
          .reason,
      ),
    ).toContain("DATA_SYNC_LIMIT");
  });
});
