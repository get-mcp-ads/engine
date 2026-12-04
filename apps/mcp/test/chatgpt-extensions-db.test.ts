import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Webhook } from "standardwebhooks";
import { sqlClient } from "./sql-client";
import type { Sql } from "../src/db";
import type { BoundAccount } from "../src/types";
import { ensureChatgptSchema, resetChatgptSchemaCache } from "../src/chatgpt-schema";
import { readPluginSettings, updatePluginSettings, settingsReadResult, SettingsError } from "../src/plugin-settings";
import { EventError, subscribeEvent, unsubscribeEvent, sweepEvents, deliverDue, listEvents, listSubscriptions, type Poster } from "../src/events";
import { erasePluginData, purgePluginData } from "@get-mcp-ads/db/plugin-data";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { indexEntities, readMention, searchMentions, accountUri, campaignUri } from "../src/mentions";
import { cockpitSnapshot } from "../src/cockpit";
import { sourcesOverview, teamOverview } from "../src/plugin-account";
import { accountInventory } from "../src/gateway";
import { callChatgptTool } from "../src/chatgpt-tools";
import { decryptToken } from "../src/crypto";

const url = process.env.DATABASE_URL_TEST;
const local = !!url && /localhost|127\.0\.0\.1/.test(url);
const env = { TOKEN_ENCRYPTION_KEY: "a".repeat(64), MCP_DEV_TOKEN: "x", APP_BASE_URL: "https://app.example.com", MCP_ISSUER: "https://mcp.example.com" };
const secret = `whsec_${btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i + 1)))}`;
const secret2 = `whsec_${btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => 200 - i)))}`;

describe.skipIf(!local)("ChatGPT extensions on PostgreSQL", () => {
  let sql: Sql;
  let close: () => Promise<void>;
  const org = crypto.randomUUID(), other = crypto.randomUUID(), user = crypto.randomUUID(), clerk = `clerk_${user}`;
  let workspace = "", second = "";
  let account: BoundAccount;
  const rule = crypto.randomUUID();

  beforeAll(async () => {
    const client = sqlClient(url!);
    sql = client.sql as unknown as Sql;
    close = client.close;
    for (const table of ["mcp_event_deliveries", "mcp_event_subscriptions", "mcp_event_verifications", "mcp_user_settings", "mcp_entity_index"]) {
      await sql(Object.assign([`DROP TABLE IF EXISTS ${table}`], { raw: [`DROP TABLE IF EXISTS ${table}`] }) as unknown as TemplateStringsArray);
    }
    resetChatgptSchemaCache();
    expect(await ensureChatgptSchema(sql)).toBe(true);
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Acme Agency','enterprise'),(${other},'Other org','team')`;
    await sql`INSERT INTO users(id,clerk_user_id,email,name) VALUES(${user},${clerk},'owner@acme.test','Alex Owner')`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${user},'owner')`;
    [{ id: workspace }] = await sql`SELECT id FROM workspaces WHERE org_id=${org} AND is_default` as { id: string }[];
    [{ id: second }] = await sql`INSERT INTO workspaces(org_id,name) VALUES(${org},'Client B') RETURNING id` as { id: string }[];
    await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids,metadata) VALUES(${org},'meta_ads','active','["act_1","act_2"]',${JSON.stringify({ available: [{ id: "act_1", label: "Acme FR", currency: "EUR" }, { id: "act_2", label: "Acme UK", currency: "GBP" }] })}::jsonb)`;
    await sql`DELETE FROM workspace_accounts WHERE org_id=${org} AND platform='meta_ads' AND account_id IN ('act_1','act_2')`;
    await sql`INSERT INTO workspace_accounts(org_id,workspace_id,platform,account_id) VALUES(${org},${workspace},'meta_ads','act_1'),(${org},${second},'meta_ads','act_2')`;
    await sql`INSERT INTO mcp_tokens(workspace_id,workspace_ids,org_id,user_id,token_hash,client_id,refresh_token_hash,expires_at)
      VALUES(${workspace},${[workspace, second]}::uuid[],${org},${user},${`hash-${user}`},'chatgpt-client','refresh-hash',now()+interval '30 days')`;
    account = {
      orgId: org, userId: user, clerkUserId: clerk, clientId: "chatgpt-client", plan: "enterprise", orgCreatedAt: new Date().toISOString(), dev: false,
      workspaces: [{ id: workspace, name: "Acme Agency", permission: "write" }, { id: second, name: "Client B", permission: "write" }],
    };
    await sql`INSERT INTO alert_rules(id,org_id,workspace_id,user_id,config,state) VALUES(${rule},${org},${workspace},${user},
      ${JSON.stringify({ name: "CPA guard Acme FR", source: "meta_ads", account_id: "act_1", level: "account", metric: "cpa", period: "last_7_days", comparison: "above", threshold: 40 })}::jsonb,'active')`;
  });

  afterAll(async () => {
    if (!sql) return;
    await sql`DELETE FROM mcp_event_subscriptions WHERE org_id IN (${org},${other})`;
    await sql`DELETE FROM mcp_user_settings WHERE org_id IN (${org},${other})`;
    await sql`DELETE FROM mcp_entity_index WHERE org_id IN (${org},${other})`;
    await sql`DELETE FROM orgs WHERE id IN (${org},${other})`;
    await sql`DELETE FROM users WHERE id=${user}`;
    await close();
  });

  it("stores plugin settings per person and validates values", async () => {
    expect(await readPluginSettings(sql, account)).toMatchObject({ defaultWorkspaceId: null, period: "last_7_days", kpiFocus: "performance", comparePrevious: true });
    const saved = await updatePluginSettings(sql, account, { default_workspace: "Client B", default_period: "Last 30 days", compare_previous: false });
    expect(saved).toMatchObject({ defaultWorkspaceId: second, period: "last_30_days", comparePrevious: false });
    expect(await readPluginSettings(sql, account)).toEqual(saved);
    const read = settingsReadResult(saved, account.workspaces!);
    expect(read.values).toEqual({ default_workspace: "Client B", default_period: "Last 30 days", kpi_focus: "Performance: spend, results, CPA", compare_previous: false });
    expect(read.schema.properties.default_workspace.enum).toEqual(["Ask each time", "Acme Agency", "Client B"]);
    expect(await updatePluginSettings(sql, account, { default_workspace: second })).toMatchObject({ defaultWorkspaceId: second });
    await expect(updatePluginSettings(sql, account, { default_workspace: "Unknown client" })).rejects.toBeInstanceOf(SettingsError);
    await expect(updatePluginSettings(sql, account, { surprise: true })).rejects.toBeInstanceOf(SettingsError);
    await updatePluginSettings(sql, account, { default_workspace: "Ask each time", default_period: "Last 7 days", compare_previous: true });
  });

  it("lists alert events for an owner only and launch events on every plan", async () => {
    const { events } = await listEvents(sql, account);
    expect(events.map((e) => e.name).slice(0, 2)).toEqual(["alert.triggered", "launch.status_changed"]);
    expect((await listEvents(sql, { ...account, plan: "free", orgId: other })).events.map((e) => e.name)).toEqual(["launch.status_changed"]);
  });

  it("verifies the callback, stores an idempotent subscription and rotates its secret", async () => {
    const challenges: string[] = [];
    const post: Poster = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      challenges.push(body.challenge);
      new Webhook(secret).verify(String(init.body), Object.fromEntries(Object.entries(init.headers as Record<string, string>)));
      return new Response(JSON.stringify({ challenge: body.challenge }), { status: 200 });
    };
    const params = { name: "alert.triggered", arguments: { alert_id: rule }, delivery: { mode: "webhook", url: "https://receiver.example.com/mcp-events/cb_1", secret }, ttlMs: 3_600_000 };
    const first = await subscribeEvent(sql, account, env, params, { post, resolve: async () => ["93.184.216.34"] });
    expect(first.id).toMatch(/^sub_[0-9a-f]{32}$/);
    expect(first.cursor).toBeNull();
    expect(Date.parse(first.refreshBefore)).toBeGreaterThan(Date.now() + 3_500_000);
    expect(challenges).toHaveLength(1);
    const again = await subscribeEvent(sql, account, env, { ...params, arguments: { alert_id: rule } }, { post: async () => { throw new Error("verification must be cached"); }, resolve: async () => ["93.184.216.34"] });
    expect(again.id).toBe(first.id);
    expect(again.deliveryStatus).toMatchObject({ active: true });
    await subscribeEvent(sql, account, env, { ...params, delivery: { ...params.delivery, secret: secret2 } }, { resolve: async () => ["93.184.216.34"] });
    const [row] = await sql`SELECT previous_secret_ciphertext, previous_secret_until FROM mcp_event_subscriptions WHERE id=${first.id}` as Record<string, unknown>[];
    expect(row.previous_secret_ciphertext).toBeTruthy();
    expect(Date.parse(String(row.previous_secret_until))).toBeGreaterThan(Date.now());
    await subscribeEvent(sql, account, env, params, { resolve: async () => ["93.184.216.34"] });
  });

  it("refuses unsafe callbacks, bad secrets, foreign workspaces and failed challenges", async () => {
    const base = { name: "alert.triggered", arguments: {}, delivery: { mode: "webhook", url: "https://hooks.example.org/a", secret } };
    const code = async (params: Record<string, unknown>, resolve = async () => ["93.184.216.34"], post?: Poster) => {
      try { await subscribeEvent(sql, account, env, params, { resolve, post }); return 0; }
      catch (error) { return error instanceof EventError ? error.code : -1; }
    };
    expect(await code({ ...base, delivery: { ...base.delivery, url: "http://hooks.example.org/a" } })).toBe(-32602);
    expect(await code({ ...base, delivery: { ...base.delivery, url: "https://127.0.0.1/a" } })).toBe(-32602);
    expect(await code({ ...base, delivery: { ...base.delivery, url: "https://localhost/a" } })).toBe(-32602);
    expect(await code(base, async () => ["10.0.0.4"])).toBe(-32602);
    expect(await code({ ...base, delivery: { ...base.delivery, secret: "whsec_c2hvcnQ=" } })).toBe(-32602);
    expect(await code({ ...base, arguments: { workspace_id: other } })).toBe(-32012);
    expect(await code({ ...base, arguments: { unknown: 1 } })).toBe(-32602);
    expect(await code({ ...base, name: "nope" })).toBe(-32011);
    expect(await code({ ...base, delivery: { mode: "push", url: base.delivery.url, secret } })).toBe(-32014);
    expect(await code({ ...base, delivery: { ...base.delivery, url: "https://hooks.example.org/wrong-echo" } }, undefined,
      async () => new Response(JSON.stringify({ challenge: "not-it" }), { status: 200 }))).toBe(-32015);
  });

  it("delivers a triggered alert once, signed per Standard Webhooks, and skips filtered ones", async () => {
    const received: { headers: Record<string, string>; body: string }[] = [];
    const post: Poster = async (_url, init) => {
      received.push({ headers: init.headers as Record<string, string>, body: String(init.body) });
      return new Response("ok", { status: 200 });
    };
    const [run] = await sql`INSERT INTO alert_runs(rule_id,revision,scheduled_at,state) VALUES(${rule},1,now(),'completed') RETURNING id` as { id: string }[];
    await sql`INSERT INTO alert_incidents(rule_id,run_id,kind,evidence) VALUES(${rule},${run.id},'triggered',${JSON.stringify({
      config: { name: "CPA guard Acme FR", source: "meta_ads", account_id: "act_1", level: "account", metric: "cpa", period: "last_7_days", comparison: "above", threshold: 40 },
      result: { state: "breach", value: 52.3, reference: null, threshold: 40, metric: "cpa", comparison: "above", purchase_event: "purchase",
        current: { spend: 523, purchases: 10, purchase_value: null, currency: "EUR", timezone: "Europe/Paris", campaign_id: "", campaign_name: "", window: { since: "2026-09-22", until: "2026-09-28" }, extracted_at: new Date().toISOString() } },
    })}::jsonb)`;
    const first = await sweepEvents(sql, env, { post, resolve: async () => ["93.184.216.34"] });
    expect(first).toMatchObject({ produced: 1, delivered: 1, failed: 0 });
    expect(received).toHaveLength(1);
    const { headers, body } = received[0];
    expect(headers["x-mcp-subscription-id"]).toMatch(/^sub_/);
    expect(headers["webhook-id"]).toMatch(/^evt_alert_/);
    const verified = new Webhook(secret).verify(body, headers) as Record<string, any>;
    expect(verified).toMatchObject({ name: "alert.triggered", cursor: null, data: {
      alert_id: rule, alert_name: "CPA guard Acme FR", kind: "triggered", platform: "meta_ads", account_id: "act_1",
      observed_value: 52.3, threshold: 40, currency: "EUR", period: { since: "2026-09-22", until: "2026-09-28" },
    } });
    expect(verified.data.condition).toContain("above 40");
    expect(verified.eventId).toBe(headers["webhook-id"]);
    const second = await sweepEvents(sql, env, { post, resolve: async () => ["93.184.216.34"] });
    expect(second).toMatchObject({ produced: 0, delivered: 0 });
    expect(received).toHaveLength(1);
    const [run2] = await sql`INSERT INTO alert_runs(rule_id,revision,scheduled_at,state) VALUES(${rule},1,now()+interval '1 hour','completed') RETURNING id` as { id: string }[];
    await sql`INSERT INTO alert_incidents(rule_id,run_id,kind,evidence) VALUES(${rule},${run2.id},'resolved','{}'::jsonb)`;
    expect(await sweepEvents(sql, env, { post, resolve: async () => ["93.184.216.34"] })).toMatchObject({ produced: 0 });
  });

  it("retries failed deliveries with backoff and stops at 410", async () => {
    const [sub] = await sql`SELECT id FROM mcp_event_subscriptions WHERE org_id=${org} AND deleted_at IS NULL LIMIT 1` as { id: string }[];
    await sql`INSERT INTO mcp_event_deliveries(subscription_id,event_id,body,occurred_at) VALUES(${sub.id},'evt_retry_1','{"eventId":"evt_retry_1","name":"alert.triggered","timestamp":"2026-09-29T00:00:00Z","data":{},"cursor":null}',now())`;
    const failing: Poster = async () => new Response("busy", { status: 503 });
    expect(await sweepEvents(sql, env, { post: failing, resolve: async () => ["93.184.216.34"] })).toMatchObject({ failed: 1 });
    const [pending] = await sql`SELECT state, attempts, last_error, next_attempt_at > now() AS later FROM mcp_event_deliveries WHERE event_id='evt_retry_1'` as Record<string, unknown>[];
    expect(pending).toMatchObject({ state: "pending", attempts: 1, last_error: "http_5xx", later: true });
    await sql`UPDATE mcp_event_deliveries SET next_attempt_at=now() WHERE event_id='evt_retry_1'`;
    await sweepEvents(sql, env, { post: async () => new Response("gone", { status: 410 }), resolve: async () => ["93.184.216.34"] });
    const [gone] = await sql`SELECT state FROM mcp_event_deliveries WHERE event_id='evt_retry_1'` as Record<string, unknown>[];
    expect(gone.state).toBe("abandoned");
  });

  it("shows automations, alerts and accounts in the cockpit snapshot", async () => {
    const inventory = await accountInventory(sql, account);
    expect(inventory.map((w) => w.name)).toEqual(["Acme Agency", "Client B"]);
    const snapshot = await cockpitSnapshot(sql, account, inventory as never, {});
    expect(snapshot.workspaces[0].accounts[0]).toMatchObject({ platform: "meta_ads", accountId: "act_1", name: "Acme FR", currency: "EUR", snapshot: true });
    expect(snapshot.alerts).toMatchObject({ entitled: true, active: 1 });
    expect(snapshot.alerts.recent[0]).toMatchObject({ alertId: rule, kind: expect.any(String), platform: "meta_ads" });
    expect(snapshot.automations[0]).toMatchObject({ event: "alert.triggered", active: true });
    expect((await listSubscriptions(sql, account)).length).toBeGreaterThan(0);
  });

  it("finds accounts, clients and indexed campaigns for @mentions and reads them back", async () => {
    const inventory = await accountInventory(sql, account);
    await indexEntities(sql, account, workspace, "meta_ads", "act_1", [{ id: "c_42", name: "Autumn Retargeting", status: "ACTIVE" }], "campaign");
    const { items } = await searchMentions(sql, account, inventory, "autum");
    expect(items[0]).toMatchObject({ type: "resource", title: "Autumn Retargeting", resourceUri: campaignUri("meta_ads", "act_1", "c_42", workspace) });
    const accounts = await searchMentions(sql, account, inventory, "acme uk");
    expect(accounts.items[0]).toMatchObject({ title: "Acme UK", subtitle: expect.stringContaining("Client B") });
    const empty = await searchMentions(sql, account, inventory, "");
    expect(empty.items.length).toBeGreaterThanOrEqual(2);
    const read = await readMention(sql, account, inventory as never, campaignUri("meta_ads", "act_1", "c_42", workspace));
    expect(read?.contents[0].text).toContain("Autumn Retargeting");
    expect(read?.contents[0].text).toContain("act_1");
    const accountDoc = await readMention(sql, account, inventory as never, accountUri("meta_ads", "act_2", second));
    expect(accountDoc?.contents[0].text).toContain("Client B");
    expect(await readMention(sql, account, inventory as never, accountUri("meta_ads", "act_2", workspace))).toBeNull();
    const alert = await readMention(sql, account, inventory as never, `getmcpads://alert/${rule}`);
    expect(alert?.contents[0].text).toContain("CPA guard Acme FR");
  });

  it("delivers only failed Sheets export runs when asked", async () => {
    const [identity] = await sql`INSERT INTO data_identities(org_id,workspace_id,name,kind) VALUES(${org},${workspace},'QA identity','service') RETURNING id` as { id: string }[];
    const [exported] = await sql`INSERT INTO data_sheet_exports(org_id,workspace_id,created_by,request_id,request_hash,config,state,spreadsheet_id)
      VALUES(${org},${workspace},${user},${crypto.randomUUID()},'hash',${JSON.stringify({ title: "Daily Meta report", schedule: { type: "hourly" } })}::jsonb,'active','sheet123') RETURNING id` as { id: string }[];
    const post: Poster = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      return new Response(body.type === "verification" ? JSON.stringify({ challenge: body.challenge }) : "ok", { status: 200 });
    };
    const { events } = await listEvents(sql, account);
    expect(events.map((e) => e.name)).toContain("sheet_export.run_finished");
    await subscribeEvent(sql, account, env, { name: "sheet_export.run_finished", arguments: { only_failures: true },
      delivery: { mode: "webhook", url: "https://receiver.example.com/mcp-events/exports", secret } }, { post, resolve: async () => ["93.184.216.34"] });
    for (const [state, error] of [["succeeded", null], ["failed", "Google Sheets refused the write: quota exceeded"]]) {
      await sql`INSERT INTO data_jobs(org_id,workspace_id,identity_id,query,query_hash,total_steps,expires_at,state,finished_at,row_count,error_message,sheet_export_id)
        VALUES(${org},${workspace},${identity.id},'{}'::jsonb,${crypto.randomUUID()},1,now()+interval '1 day',${state},now(),${state === "succeeded" ? 120 : 0},${error},${exported.id})`;
    }
    const delivered: string[] = [];
    await sweepEvents(sql, env, { post: async (_url, init) => { delivered.push(String(init.body)); return new Response("ok"); }, resolve: async () => ["93.184.216.34"] });
    const exportEvents = delivered.map((b) => JSON.parse(b)).filter((b) => b.name === "sheet_export.run_finished");
    expect(exportEvents).toHaveLength(1);
    expect(exportEvents[0].data).toMatchObject({ export_id: exported.id, title: "Daily Meta report", state: "failed", rows: 0,
      error: "Google Sheets refused the write: quota exceeded", spreadsheet_url: "https://docs.google.com/spreadsheets/d/sheet123" });
    const snapshot = await cockpitSnapshot(sql, account, await accountInventory(sql, account) as never, { workspace_id: workspace });
    expect(snapshot.exports.find((e) => e.id === exported.id)?.schedule).toBe("hourly");
  });

  it("deletes the subscription, its secrets and its outbox on unsubscribe (audit B3)", async () => {
    const post: Poster = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      return new Response(body.type === "verification" ? JSON.stringify({ challenge: body.challenge }) : "ok", { status: 200 });
    };
    const params = { name: "sheet_export.run_finished", arguments: { only_failures: true }, delivery: { mode: "webhook", url: "https://receiver.example.com/mcp-events/leaving", secret } };
    await subscribeEvent(sql, account, env, params, { post, resolve: async () => ["93.184.216.34"] });
    const [sub] = await sql`SELECT id FROM mcp_event_subscriptions WHERE callback_url='https://receiver.example.com/mcp-events/leaving'` as { id: string }[];
    await sql`INSERT INTO mcp_event_deliveries(subscription_id,event_id,body,occurred_at) VALUES(${sub.id},'evt_leaving','{}',now())`;
    expect(await unsubscribeEvent(sql, account, params)).toEqual({});
    expect(await sql`SELECT 1 FROM mcp_event_subscriptions WHERE id=${sub.id}`).toEqual([]);
    expect(await sql`SELECT 1 FROM mcp_event_deliveries WHERE subscription_id=${sub.id}`).toEqual([]);
  });

  it("stops delivering and deletes subscriptions once the connection is revoked", async () => {
    await sql`UPDATE mcp_tokens SET revoked_at=now() WHERE org_id=${org}`;
    await sweepEvents(sql, env, { post: async () => new Response("ok"), resolve: async () => ["93.184.216.34"] });
    const live = await sql`SELECT id FROM mcp_event_subscriptions WHERE org_id=${org} AND deleted_at IS NULL` as unknown[];
    expect(live).toEqual([]);
  });

  it("sends nothing queued for a revoked connection and forgets what it kept (audit B3)", async () => {
    const id = `sub_late_${crypto.randomUUID().slice(0, 8)}`, principal = `${org}:${user}:chatgpt-client`;
    await sql`INSERT INTO mcp_event_subscriptions(id,org_id,user_id,client_id,event_name,arguments,arguments_key,callback_url,secret_ciphertext)
      VALUES(${id},${org},${user},'chatgpt-client','alert.triggered','{}'::jsonb,'{}','https://receiver.example.com/mcp-events/late','cipher')`;
    await sql`INSERT INTO mcp_event_deliveries(subscription_id,event_id,body,occurred_at) VALUES(${id},'evt_late','{}',now())`;
    await sql`INSERT INTO mcp_event_verifications(principal,callback_url) VALUES(${principal},'https://receiver.example.com/mcp-events/late')`;
    const posted: string[] = [];
    await deliverDue(sql, env, { post: async (target) => { posted.push(target); return new Response("ok"); }, resolve: async () => ["93.184.216.34"] });
    expect(posted).toEqual([]);
    expect(await sql`SELECT 1 FROM mcp_event_subscriptions WHERE id=${id}`).toEqual([]);
    expect(await sql`SELECT 1 FROM mcp_event_deliveries WHERE subscription_id=${id}`).toEqual([]);
    expect(await sql`SELECT 1 FROM mcp_event_verifications WHERE principal=${principal}`).toEqual([]);
  });

  it("erases what the plugin keeps for a connection, a person and an organization (audit B3)", async () => {
    const ws = sql as unknown as WorkspaceSql;
    const o = `org-erase-${crypto.randomUUID()}`;
    const seed = async () => {
      for (const [u, c] of [["user-a", "c1"], ["user-a", "c2"], ["user-b", "c1"]]) {
        const id = `sub_${o}_${u}_${c}`;
        await sql`INSERT INTO mcp_event_subscriptions(id,org_id,user_id,client_id,event_name,arguments,arguments_key,callback_url,secret_ciphertext)
          VALUES(${id},${o},${u},${c},'alert.triggered','{}'::jsonb,'{}','https://receiver.example.com/cb','cipher') ON CONFLICT (id) DO NOTHING`;
        await sql`INSERT INTO mcp_event_deliveries(subscription_id,event_id,body,occurred_at) VALUES(${id},'evt','{}',now()) ON CONFLICT DO NOTHING`;
        await sql`INSERT INTO mcp_event_verifications(principal,callback_url) VALUES(${`${o}:${u}:${c}`},'https://receiver.example.com/cb') ON CONFLICT DO NOTHING`;
      }
      await sql`INSERT INTO mcp_user_settings(org_id,user_id) VALUES(${o},'user-a'),(${o},'user-b') ON CONFLICT DO NOTHING`;
      await sql`INSERT INTO mcp_entity_index(org_id,workspace_id,platform,account_id,entity_type,entity_id,name) VALUES(${o},'w','meta_ads','act_9','campaign','c_9','Autumn') ON CONFLICT DO NOTHING`;
    };
    const counts = async () => (await sql`SELECT
      (SELECT count(*)::int FROM mcp_event_subscriptions WHERE org_id=${o}) AS subscriptions,
      (SELECT count(*)::int FROM mcp_event_deliveries WHERE subscription_id LIKE ${`sub_${o}_%`}) AS deliveries,
      (SELECT count(*)::int FROM mcp_event_verifications WHERE principal LIKE ${`${o}:%`}) AS verifications,
      (SELECT count(*)::int FROM mcp_user_settings WHERE org_id=${o}) AS settings,
      (SELECT count(*)::int FROM mcp_entity_index WHERE org_id=${o}) AS entities` as Record<string, number>[])[0];
    await seed();
    await erasePluginData(ws, { orgId: o, userId: "user-a", clientId: "c1" });
    expect(await counts()).toEqual({ subscriptions: 2, deliveries: 2, verifications: 2, settings: 2, entities: 1 });
    await erasePluginData(ws, { orgId: o, userId: "user-a" });
    expect(await counts()).toEqual({ subscriptions: 1, deliveries: 1, verifications: 1, settings: 1, entities: 1 });
    await erasePluginData(ws, { orgId: o });
    expect(await counts()).toEqual({ subscriptions: 0, deliveries: 0, verifications: 0, settings: 0, entities: 0 });
    await seed();
    await erasePluginData(ws, { userId: "user-b" });
    expect(await counts()).toEqual({ subscriptions: 2, deliveries: 2, verifications: 2, settings: 1, entities: 1 });
    await erasePluginData(ws, { orgId: o });
  });

  it("purges orphans, legacy soft deletes and what is past its retention (audit B3)", async () => {
    const ws = sql as unknown as WorkspaceSql;
    const gone = `org-gone-${crypto.randomUUID()}`, kept = `sub_kept_${crypto.randomUUID().slice(0, 8)}`, legacy = `sub_legacy_${crypto.randomUUID().slice(0, 8)}`;
    await sql`INSERT INTO mcp_event_subscriptions(id,org_id,user_id,client_id,event_name,arguments,arguments_key,callback_url,secret_ciphertext)
      VALUES(${`sub_${gone}`},${gone},'ghost','c','alert.triggered','{}'::jsonb,'{}','https://receiver.example.com/cb','cipher')`;
    await sql`INSERT INTO mcp_event_deliveries(subscription_id,event_id,body,occurred_at) VALUES(${`sub_${gone}`},'evt','{}',now())`;
    await sql`INSERT INTO mcp_event_verifications(principal,callback_url) VALUES(${`${gone}:ghost:c`},'https://receiver.example.com/cb')`;
    await sql`INSERT INTO mcp_user_settings(org_id,user_id) VALUES(${gone},'ghost')`;
    await sql`INSERT INTO mcp_entity_index(org_id,workspace_id,platform,account_id,entity_type,entity_id,name) VALUES(${gone},'w','meta_ads','act_9','campaign','c_9','Gone')`;
    await sql`INSERT INTO mcp_event_subscriptions(id,org_id,user_id,client_id,event_name,arguments,arguments_key,callback_url,secret_ciphertext,previous_secret_ciphertext,previous_secret_until)
      VALUES(${kept},${org},${user},'kept-client','alert.triggered','{}'::jsonb,'{}','https://receiver.example.com/kept','cipher','old-cipher',now()-interval '1 minute')`;
    await sql`INSERT INTO mcp_event_deliveries(subscription_id,event_id,body,occurred_at,state,created_at) VALUES
      (${kept},'evt_old_done','{}',now(),'delivered',now()-interval '8 days'),
      (${kept},'evt_old_abandoned','{}',now(),'abandoned',now()-interval '8 days'),
      (${kept},'evt_recent_done','{}',now(),'delivered',now()-interval '1 day'),
      (${kept},'evt_old_pending','{}',now(),'pending',now()-interval '8 days')`;
    await sql`INSERT INTO mcp_event_subscriptions(id,org_id,user_id,client_id,event_name,arguments,arguments_key,callback_url,secret_ciphertext,deleted_at,active)
      VALUES(${legacy},${org},${user},'kept-client','alert.triggered','{}'::jsonb,'{}','https://receiver.example.com/legacy','cipher',now(),false)`;
    await sql`INSERT INTO mcp_event_deliveries(subscription_id,event_id,body,occurred_at,state) VALUES(${legacy},'evt_legacy','{}',now(),'abandoned')`;
    await sql`INSERT INTO mcp_event_deliveries(subscription_id,event_id,body,occurred_at) VALUES('sub_missing','evt_orphan','{}',now())`;
    await sql`INSERT INTO mcp_event_verifications(principal,callback_url,verified_at) VALUES
      (${`${org}:${user}:kept-client`},'https://receiver.example.com/old',now()-interval '8 days'),
      (${`${org}:${user}:kept-client`},'https://receiver.example.com/kept',now())`;
    await sql`INSERT INTO mcp_entity_index(org_id,workspace_id,platform,account_id,entity_type,entity_id,name,seen_at) VALUES
      (${org},${workspace},'meta_ads','act_1','campaign','c_stale','Stale',now()-interval '91 days'),
      (${org},${workspace},'meta_ads','act_1','campaign','c_fresh','Fresh',now())`;

    await purgePluginData(ws);

    expect(await sql`SELECT 1 FROM mcp_event_subscriptions WHERE org_id=${gone}`).toEqual([]);
    expect(await sql`SELECT 1 FROM mcp_event_verifications WHERE principal LIKE ${`${gone}:%`}`).toEqual([]);
    expect(await sql`SELECT 1 FROM mcp_user_settings WHERE org_id=${gone}`).toEqual([]);
    expect(await sql`SELECT 1 FROM mcp_entity_index WHERE org_id=${gone}`).toEqual([]);
    expect(await sql`SELECT 1 FROM mcp_event_subscriptions WHERE id=${legacy}`).toEqual([]);
    expect(await sql`SELECT 1 FROM mcp_event_deliveries WHERE subscription_id IN (${legacy},'sub_missing',${`sub_${gone}`})`).toEqual([]);
    expect((await sql`SELECT event_id FROM mcp_event_deliveries WHERE subscription_id=${kept} ORDER BY event_id` as { event_id: string }[]).map((r) => r.event_id))
      .toEqual(["evt_old_pending", "evt_recent_done"]);
    expect(await sql`SELECT previous_secret_ciphertext, previous_secret_until FROM mcp_event_subscriptions WHERE id=${kept}`)
      .toEqual([{ previous_secret_ciphertext: null, previous_secret_until: null }]);
    expect((await sql`SELECT callback_url FROM mcp_event_verifications WHERE principal=${`${org}:${user}:kept-client`}` as { callback_url: string }[]).map((r) => r.callback_url))
      .toEqual(["https://receiver.example.com/kept"]);
    expect((await sql`SELECT entity_id FROM mcp_entity_index WHERE org_id=${org} AND entity_id IN ('c_stale','c_fresh')` as { entity_id: string }[]).map((r) => r.entity_id))
      .toEqual(["c_fresh"]);
    expect(await sql`SELECT 1 FROM mcp_user_settings WHERE org_id=${org} AND user_id=${user}`).toHaveLength(1);
  });

  it("unsubscribes idempotently", async () => {
    const params = { name: "alert.triggered", arguments: { alert_id: rule }, delivery: { mode: "webhook", url: "https://receiver.example.com/mcp-events/cb_1" } };
    expect(await unsubscribeEvent(sql, account, params)).toEqual({});
    expect(await unsubscribeEvent(sql, account, params)).toEqual({});
  });

  it("keeps every client's recent alerts in the cockpit when one client is busy", async () => {
    const quiet = crypto.randomUUID();
    await sql`INSERT INTO alert_rules(id,org_id,workspace_id,user_id,config,state) VALUES(${quiet},${org},${second},${user},
      ${JSON.stringify({ name: "ROAS floor Acme UK", source: "meta_ads", account_id: "act_2", level: "account", metric: "roas", period: "last_7_days", comparison: "below", threshold: 2 })}::jsonb,'active')`;
    const [old] = await sql`INSERT INTO alert_runs(rule_id,revision,scheduled_at,state) VALUES(${quiet},1,now()-interval '2 days','completed') RETURNING id` as { id: string }[];
    await sql`INSERT INTO alert_incidents(rule_id,run_id,kind,evidence,created_at) VALUES(${quiet},${old.id},'triggered','{}'::jsonb,now()-interval '2 days')`;
    for (let i = 0; i < 20; i++) {
      const [run] = await sql`INSERT INTO alert_runs(rule_id,revision,scheduled_at,state) VALUES(${rule},1,now()+make_interval(hours => ${10 + i}),'completed') RETURNING id` as { id: string }[];
      await sql`INSERT INTO alert_incidents(rule_id,run_id,kind,evidence) VALUES(${rule},${run.id},${i % 2 ? "resolved" : "triggered"},'{}'::jsonb)`;
    }
    const inventory = await accountInventory(sql, account);
    const busy = await cockpitSnapshot(sql, account, inventory as never, { workspace_id: workspace });
    const count = (snapshot: typeof busy, id: string) => snapshot.alerts.recent.filter((a) => a.workspaceId === id).length;
    expect(count(busy, workspace)).toBe(12);
    expect(count(busy, second)).toBe(1);
    const other = await cockpitSnapshot(sql, account, inventory as never, { workspace_id: second });
    expect(count(other, second)).toBe(1);
    expect(count(other, workspace)).toBe(4);
    expect(busy.alerts.activeByWorkspace[second]).toBe(1);
    expect(Object.values(busy.alerts.activeByWorkspace).reduce((a, b) => a + b, 0)).toBe(busy.alerts.active);
    const quietRule = busy.alerts.rules.find((r) => r.id === quiet);
    expect(quietRule).toMatchObject({ name: "ROAS floor Acme UK", state: "active", workspaceId: second, platform: "meta_ads", accountId: "act_2" });
    expect(quietRule!.condition).not.toBe("");
    expect(busy.alerts.rules.every((r) => ["active", "paused"].includes(r.state))).toBe(true);
  });

  it("lists sources with their accounts and ticks, and tells the cockpit who may manage them", async () => {
    const overview = await sourcesOverview(sql, account, env);
    expect(overview).toMatchObject({ canManage: true, role: "owner", plan: { id: "enterprise" }, accounts: { used: 2, limit: null } });
    const meta = overview.platforms.find((p) => p.platform === "meta_ads")!;
    expect(meta).toMatchObject({ status: "connected", selectedCount: 2, connectable: true, label: "Meta" });
    expect(meta.accounts).toEqual([
      { id: "act_1", name: "Acme FR", currency: "EUR", selected: true, manager: false },
      { id: "act_2", name: "Acme UK", currency: "GBP", selected: true, manager: false },
    ]);
    expect(overview.platforms.find((p) => p.platform === "tiktok_ads")).toMatchObject({ status: "not_connected", accounts: [], selectedCount: 0 });
    expect(overview.platforms.some((p) => p.platform === "reddit_ads")).toBe(false);
    const inventory = await accountInventory(sql, account);
    const snapshot = await cockpitSnapshot(sql, account, inventory as never, {});
    expect(snapshot.access).toEqual({ role: "owner", canManageSources: true, writes: true, canCreateClients: true, canMoveBetweenClients: true });
    expect(snapshot.person).toEqual({ firstName: "Alex" });
    expect(snapshot.workspaces.find((w) => w.id === org)?.isOrgDefault).toBe(true);
    expect(snapshot.usage).toMatchObject({ limit: null, resetsOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(JSON.stringify(snapshot)).not.toMatch(/example\.com\/(?:pricing|dashboard\/plan|launcher\/billing)|pricingUrl/);
    expect(JSON.stringify(overview)).not.toMatch(/example\.com\/(?:pricing|dashboard\/plan|launcher\/billing)|pricingUrl/);
    expect(snapshot.alerts.recent[0]).toMatchObject({ ruleRevision: 1, ruleState: "active" });
  });

  it("lists each login of a platform and adds another or repairs one from ChatGPT", async () => {
    const [{ id: second }] = await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids,metadata,created_at)
      VALUES(${org},'meta_ads','expired','[]',${JSON.stringify({ available: [{ id: "act_9", label: "Acme DE", currency: "EUR" }] })}::jsonb,now()+interval '1 minute') RETURNING id` as { id: string }[];
    try {
      const meta = (await sourcesOverview(sql, account, env)).platforms.find((p) => p.platform === "meta_ads") as any;
      expect(meta.status).toBe("connected");
      expect(meta.connections).toEqual([
        { id: expect.any(String), label: "Acme FR, Acme UK", status: "active", accounts: 2 },
        { id: second, label: "Acme DE", status: "needs_reconnect", accounts: 0 },
      ]);
      const deps = { sql, account, env, client: { ui: false }, inventory: async () => [], call: () => async () => ({}) } as any;
      const target = async (args: Record<string, unknown>) => {
        const result = await callChatgptTool("connect_source", { platform: "meta_ads", ...args }, deps) as any;
        expect(result.isError).toBeFalsy();
        const token = decodeURIComponent(new URL(result.structuredContent.url).searchParams.get("t")!);
        return JSON.parse(await decryptToken(token, env.TOKEN_ENCRYPTION_KEY)).connectionId;
      };
      expect(await target({})).toBeUndefined();
      expect(await target({ reconnect: true })).toBe(second);
      expect(await target({ connection_id: meta.connections[0].id })).toBe(meta.connections[0].id);
      const foreign = await callChatgptTool("connect_source", { platform: "meta_ads", connection_id: crypto.randomUUID() }, deps) as any;
      expect(foreign.isError).toBe(true);
    } finally {
      await sql`DELETE FROM ad_connections WHERE id=${second}`;
    }
  });

  it("disconnects one login, or every login of a platform, through the dashboard's Disconnect", async () => {
    const login = async (platform: string, ticked: string[], names: string[]) => {
      const [{ id }] = await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids,metadata)
        VALUES(${org},${platform},'active',${JSON.stringify(ticked)}::jsonb,${JSON.stringify({ available: ticked.map((id, i) => ({ id, label: names[i] })) })}::jsonb) RETURNING id::text AS id` as { id: string }[];
      return id;
    };
    const first = await login("google_ads", ["111", "222"], ["Acme Search", "Acme Shopping"]);
    const second = await login("google_ads", ["333"], ["Acme Brand"]);
    const tiktok = await login("tiktok_ads", ["tt_1"], ["Acme TikTok"]);
    const claims: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://app.example.com/api/internal/plugin/sources");
      const claim = JSON.parse(await decryptToken(JSON.parse(String(init.body)).token, env.TOKEN_ENCRYPTION_KEY)) as { orgId: string; platform: string; connectionId?: string };
      claims.push(claim);
      const rows = await sql`DELETE FROM ad_connections WHERE org_id=${claim.orgId} AND platform::text=${claim.platform}
        AND (${claim.connectionId ?? null}::uuid IS NULL OR id=${claim.connectionId ?? null}::uuid) RETURNING id::text AS id, account_ids` as { id: string; account_ids: string[] }[];
      return Response.json({ ok: true, removed: rows.map((r) => ({ connectionId: r.id, accounts: r.account_ids.length })) });
    }));
    const deps = { sql, account, env, client: { ui: false }, inventory: async () => [], call: () => async () => ({}) } as any;
    const disconnect = (args: Record<string, unknown>, d = deps) => callChatgptTool("disconnect_source", args, d) as Promise<any>;
    try {
      const member = crypto.randomUUID();
      await sql`INSERT INTO users(id,clerk_user_id,email,name) VALUES(${member},${`clerk_${member}`},'member2@acme.test','Mia Member')`;
      await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${member},'member')`;
      const refused = await disconnect({ platform: "google_ads", connection_id: first }, { ...deps, account: { ...account, userId: member, clerkUserId: `clerk_${member}` } });
      expect(refused).toMatchObject({ isError: true, content: [{ text: "Google Ads is not connected. Nothing was removed." }] });
      await sql`DELETE FROM memberships WHERE user_id=${member}`;
      await sql`DELETE FROM users WHERE id=${member}`;

      const one = await disconnect({ platform: "google_ads", connection_id: first });
      expect(one.isError).toBeFalsy();
      expect(one.structuredContent).toEqual({
        ok: true, platform: "google_ads", label: "Google Ads",
        removed: [{ connection_id: first, label: "Acme Search, Acme Shopping", accounts: 2 }], remaining: 1, unexposed_accounts: 2,
      });
      expect(one.content[0].text).toBe("Disconnected the Google Ads login Acme Search, Acme Shopping. 2 ad accounts can no longer be reached by Get MCP Ads. 1 other Google Ads login stays connected. Nothing was revoked at Google Ads: the person can remove the access in the platform's own settings.");
      expect(claims[0]).toMatchObject({ v: 1, purpose: "disconnect-source", orgId: org, userId: user, platform: "google_ads", connectionId: first });
      expect(claims[0].exp as number - Date.now()).toBeLessThanOrEqual(60_000);

      for (const id of [first, tiktok, crypto.randomUUID()]) {
        const unknown = await disconnect({ platform: "google_ads", connection_id: id });
        expect(unknown).toMatchObject({ isError: true, content: [{ text: "This connection is not one of this organisation's connections for that platform. Call get_sources for the current list." }] });
      }
      expect(claims).toHaveLength(1);

      const all = await disconnect({ platform: "tiktok_ads" });
      expect(all.structuredContent).toEqual({ ok: true, platform: "tiktok_ads", label: "TikTok", removed: [{ connection_id: tiktok, label: "Acme TikTok", accounts: 1 }], remaining: 0, unexposed_accounts: 1 });
      expect(claims[1]).not.toHaveProperty("connectionId");
      expect(all.content[0].text).not.toContain("stays connected");

      const none = await disconnect({ platform: "tiktok_ads" });
      expect(none).toMatchObject({ isError: true, content: [{ text: "TikTok is not connected. Nothing was removed." }] });
      expect((await disconnect({ platform: "snapchat_ads" })).content[0].text).toBe("Snapchat is not connected. Nothing was removed.");
      expect((await disconnect({ platform: "nope" })).content[0].text).toBe("Unknown platform.");
      expect(claims).toHaveLength(2);

      const fetcher = globalThis.fetch;
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: false, error: "Complete or cancel the pending purchase first." }, { status: 409 })));
      expect(await disconnect({ platform: "google_ads" })).toMatchObject({ isError: true, content: [{ text: "Complete or cancel the pending purchase first." }] });
      expect((await sourcesOverview(sql, account, env)).platforms.find((p) => p.platform === "google_ads")).toMatchObject({ status: "connected", selectedCount: 1 });

      vi.stubGlobal("fetch", fetcher);
    } finally {
      vi.unstubAllGlobals();
      await sql`DELETE FROM ad_connections WHERE id IN (${first},${second},${tiktok})`;
    }
  });

  it("offers a saved review only when the model can open it (Codex's tool budget)", async () => {
    await sql`INSERT INTO creative_reviews(org_id,workspace_id,clerk_user_id,platform,account_id,request_id,request_config,report)
      VALUES(${org},${workspace},${clerk},'meta_ads','act_1',${crypto.randomUUID()},'{}'::jsonb,${JSON.stringify({ title: "Acme FR creatives", period: { since: "2026-09-01", until: "2026-09-30" } })}::jsonb)`;
    const inventory = await accountInventory(sql, account);
    const everywhere = await cockpitSnapshot(sql, account, inventory as never, { workspace_id: workspace });
    expect(everywhere.reviews.map((r) => r.openTool)).toContain("open_creative_review");
    const codex = await cockpitSnapshot(sql, account, inventory as never, { workspace_id: workspace }, "cockpit", new Set(["list_accounts"]));
    expect(codex.reviews).toEqual([]);
    expect(codex.launches).toEqual([]);
    const visible = await cockpitSnapshot(sql, account, inventory as never, { workspace_id: workspace }, "cockpit", new Set(["open_creative_review"]));
    expect(visible.reviews.map((r) => r.openTool)).toEqual(["open_creative_review"]);
  });

  it("lists the change history in plain words, newest first, with pages", async () => {
    const { changeHistory } = await import("../src/change-history");
    await sql`INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,resource_id,platform,account_id,before_state,outcome,reason,created_at) VALUES
      (${org},${workspace},${user},${clerk},'meta_update_campaign_status','120001','meta_ads','act_1',${JSON.stringify({ requested: { campaignId: "120001", status: "PAUSED" } })}::jsonb,'succeeded','CPA above target',now()-interval '2 hours'),
      (${org},${workspace},${user},${clerk},'meta_update_adset_budget','230002','meta_ads','act_1',${JSON.stringify({ requested: { adSetId: "230002", dailyBudget: 80, currency: "EUR" } })}::jsonb,'failed',NULL,now()-interval '1 hour')`;
    const page = await changeHistory(sql, account, { workspace_id: workspace, limit: 50 });
    expect(page.restricted).toBe(false);
    const budget = page.entries.findIndex((e) => e.tool === "meta_update_adset_budget");
    const pause = page.entries.findIndex((e) => e.tool === "meta_update_campaign_status");
    expect(budget).toBeLessThan(pause);
    expect(page.entries[budget]).toMatchObject({ label: "Changed ad set budget", status: "failed", detail: "Daily budget 80 EUR", entity: { level: "ad set", id: "230002" }, who: { name: "Alex Owner" } });
    expect(page.entries[pause]).toMatchObject({ label: "Paused campaign", status: "applied", reason: "CPA above target" });
    const one = await changeHistory(sql, account, { workspace_id: workspace, limit: 1 });
    const next = await changeHistory(sql, account, { workspace_id: workspace, limit: 1, cursor: one.nextCursor! });
    expect(next.entries[0].id).not.toBe(one.entries[0].id);
    expect(next.entries[0].id).toBe(page.entries[1].id);
  });

  it("never shows another client's accounts, nor unchosen ones, outside source management (audit B1)", async () => {
    const member = crypto.randomUUID();
    await sql`INSERT INTO users(id,clerk_user_id,email,name) VALUES(${member},${`clerk_${member}`},'member@acme.test','Mo Member')`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${member},'member')`;
    const [{ id: third }] = await sql`INSERT INTO workspaces(org_id,name) VALUES(${org},'Private Client C') RETURNING id` as { id: string }[];
    await sql`UPDATE ad_connections SET metadata=${JSON.stringify({ available: [{ id: "act_1", label: "Acme FR" }, { id: "act_2", label: "Acme UK" }, { id: "act_3", label: "Private C" }, { id: "act_9", label: "Never chosen" }] })}::jsonb, account_ids='["act_1","act_2","act_3"]' WHERE org_id=${org} AND platform='meta_ads'`;
    await sql`DELETE FROM workspace_accounts WHERE org_id=${org} AND platform='meta_ads' AND account_id='act_3'`;
    await sql`INSERT INTO workspace_accounts(org_id,workspace_id,platform,account_id) VALUES(${org},${third},'meta_ads','act_3')`;
    const seen = (overview: Awaited<ReturnType<typeof sourcesOverview>>) => JSON.stringify(overview);

    const memberView = await sourcesOverview(sql, { ...account, userId: member, clerkUserId: `clerk_${member}`, workspaces: [{ id: workspace, name: "Acme Agency", permission: "read" }] }, env);
    expect(memberView.canManage).toBe(true);
    expect(memberView.platforms.find((p) => p.platform === "meta_ads")?.accounts.map((a) => a.id)).toEqual(["act_1"]);
    for (const hidden of ["act_2", "Acme UK", "act_3", "Private C", "act_9", "Never chosen"]) expect(seen(memberView)).not.toContain(hidden);

    const narrowOwner = await sourcesOverview(sql, { ...account, workspaces: [{ id: workspace, name: "Acme Agency", permission: "write" }] }, env);
    expect(narrowOwner.canManage).toBe(false);
    for (const hidden of ["act_2", "act_3", "act_9"]) expect(seen(narrowOwner)).not.toContain(hidden);

    const fullOwner = await sourcesOverview(sql, { ...account, workspaces: [workspace, second, third].map((id) => ({ id, name: "", permission: "write" as const })) }, env);
    expect(fullOwner.canManage).toBe(true);
    expect(fullOwner.platforms.find((p) => p.platform === "meta_ads")?.accounts.map((a) => a.id).sort()).toEqual(["act_1", "act_2", "act_3", "act_9"]);

    await sql`UPDATE workspaces SET archived_at=now() WHERE id=${third}`;
    await sql`DELETE FROM workspace_accounts WHERE org_id=${org} AND account_id='act_3'`;
    expect((await sourcesOverview(sql, account, env)).canManage).toBe(true);
    await sql`UPDATE ad_connections SET metadata=${JSON.stringify({ available: [{ id: "act_1", label: "Acme FR", currency: "EUR" }, { id: "act_2", label: "Acme UK", currency: "GBP" }] })}::jsonb, account_ids='["act_1","act_2"]' WHERE org_id=${org} AND platform='meta_ads'`;
    await sql`DELETE FROM memberships WHERE user_id=${member}`;
    await sql`DELETE FROM users WHERE id=${member}`;
  });

  it("lists the team with roles and pending invitations", async () => {
    const team = await teamOverview(sql, account);
    expect(team).toMatchObject({ canInvite: true, role: "owner", members: [{ name: "Alex Owner", email: "owner@acme.test", role: "owner" }], invitations: [] });
  });
});
