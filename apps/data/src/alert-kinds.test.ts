import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dashboardPrincipal } from "@get-mcp-ads/data/keys";
import { openWebhook } from "@get-mcp-ads/data/alert-channels";
import { alertConfigSchema, type AnyAlertResult, type AlertRule, type KindAlertResult } from "@get-mcp-ads/data/alerts";
import type { Sql } from "@get-mcp-ads/data";
import { alertOperation, dispatchAlerts, dispatchChats, processAlertChat, processAlertRun } from "./alerts";
import type { Env } from "./types";

describe("Alert channel migration", () => {
  it("only adds tables and indexes", () => {
    const file = readFileSync(join(__dirname, "..", "..", "..", "packages", "db", "drizzle", "0095_alert_kinds_channels.sql"), "utf8");
    for (const statement of file.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean))
      expect(statement).toMatch(/^CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS alert_/);
    expect(file).not.toMatch(/\b(DROP|ALTER|TRUNCATE)\b|DELETE FROM/i);
  });
});

const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
const SLACK = "https://hooks.slack.com/services/T0123ABCD/B0456EFGH/xYzSecretToken1234";
const KEY = "c".repeat(64);

describe.skipIf(!local)("Alert kinds and channels against PostgreSQL", () => {
  const pool = new Pool({ connectionString: url });
  const sql: Sql = async <T>(parts: TemplateStringsArray, ...values: unknown[]) =>
    (await pool.query(parts.reduce((s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""), ""), values)).rows as T[];
  const org = crypto.randomUUID(), user = crypto.randomUUID();
  const reads: { result: AnyAlertResult; source_calls: number }[] = [];
  const alertRead = vi.fn(async () => reads.shift() ?? { result: kindResult("naming", []), source_calls: 1 });
  const send = vi.fn(async () => {});
  const env = { APP_BASE_URL: "https://app.example.com", EMAIL_DELIVERY_ENABLED: "true", DATA_INTERNAL_SECRET: "test-only-secret", TOKEN_ENCRYPTION_KEY: KEY, DATA_QUEUE: { send }, SOURCE_GATEWAY: { alertRead } } as unknown as Env;
  const p = () => dashboardPrincipal(sql, org, user, org);
  const kindResult = (kind: KindAlertResult["kind"], keys: string[], state?: KindAlertResult["state"]): KindAlertResult => ({
    kind, state: state ?? (keys.length ? "breach" : "ok"), value: keys.length, reference: null, threshold: null, checked_at: new Date().toISOString(),
    scope: "findings", entity_count: 10, breach_count: keys.length, insufficient_count: 0,
    findings: keys.map((key) => ({ key, level: "campaign", id: key, name: key, problem: "Missing market", verdict: "fix" })),
    entities: keys.map((key) => ({ key, id: key, name: key, state: "breach" as const, value: null, reference: null, threshold: null, spend: null })),
  });
  async function activate(config: Record<string, unknown>) {
    reads.push({ result: kindResult("naming", []), source_calls: 1 });
    const prepared = (await alertOperation(sql, env, await p(), "prepare_alert", { request_id: crypto.randomUUID(), config })).alert as AlertRule;
    const started = (await alertOperation(sql, env, await p(), "start_alert", { id: prepared.id, revision: prepared.revision, confirm: true })).alert as AlertRule;
    await sql`UPDATE alert_rules SET next_run_at=now()+interval '1 day' WHERE id=${started.id}`;
    return started;
  }
  async function check(rule: AlertRule, read: { result: AnyAlertResult; source_calls: number }) {
    reads.push(read);
    const run = crypto.randomUUID();
    await sql`INSERT INTO alert_runs(id,rule_id,revision,scheduled_at) VALUES(${run},${rule.id},${rule.revision},clock_timestamp())`;
    await processAlertRun(sql, env, run);
    const [done] = await sql<{ state: string; error: string | null }>`SELECT state,error FROM alert_runs WHERE id=${run}`;
    expect(done, done.error ?? "").toMatchObject({ state: "completed" });
    return run;
  }
  const incidents = (rule: AlertRule) =>
    sql<{ id: string; kind: string; email_state: string; evidence: { result: KindAlertResult } }>`SELECT id,kind,email_state,evidence FROM alert_incidents WHERE rule_id=${rule.id} ORDER BY created_at`;

  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Alert kinds','enterprise')`;
    await sql`INSERT INTO users(id,clerk_user_id,email) VALUES(${user},${"kinds_" + user},'kinds@example.test')`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${user},'owner')`;
    await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids) VALUES(${org},'meta_ads','active','["act_1"]')`;
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await sql`DELETE FROM alert_channels WHERE org_id=${org}`;
    await sql`DELETE FROM orgs WHERE id=${org}`;
    await sql`DELETE FROM users WHERE id=${user}`;
    await pool.end();
  });

  it("stores a workspace channel encrypted, shows it masked only, tests and removes it", async () => {
    await expect(alertOperation(sql, env, await p(), "manage_alert_channel", { channel: "slack", action: "set", webhook_url: "https://attacker.test/services/T1/B2/c3", request_id: crypto.randomUUID(), confirm: true }))
      .rejects.toMatchObject({ code: "INVALID_WEBHOOK" });
    await expect(alertOperation(sql, env, await p(), "manage_alert_channel", { channel: "teams", action: "set", webhook_url: SLACK, request_id: crypto.randomUUID(), confirm: true }))
      .rejects.toMatchObject({ code: "INVALID_WEBHOOK" });
    const request = crypto.randomUUID();
    const set = await alertOperation(sql, env, await p(), "manage_alert_channel", { channel: "slack", action: "set", webhook_url: SLACK, request_id: request, confirm: true });
    expect(set).toMatchObject({ channel: "slack", configured: true, webhook: "https://hooks.slack.com/services/...1234" });
    expect(JSON.stringify(set)).not.toContain("SecretToken");
    const [row] = await sql<{ encrypted_url: string }>`SELECT encrypted_url FROM alert_channels WHERE org_id=${org} AND kind='slack'`;
    expect(row.encrypted_url).not.toContain("hooks.slack.com");
    expect(openWebhook(row.encrypted_url, KEY)).toBe(SLACK);
    expect(await alertOperation(sql, env, await p(), "manage_alert_channel", { channel: "slack", action: "set", webhook_url: SLACK, request_id: request, confirm: true })).toMatchObject({ replayed: true });
    const options = await alertOperation(sql, env, await p(), "get_alert_options", {});
    expect(options.channels).toMatchObject({ slack: { configured: true, webhook: "https://hooks.slack.com/services/...1234" }, teams: { configured: false } });
    expect(JSON.stringify(options)).not.toContain("SecretToken");
    expect(Object.keys(options.kinds as object)).toEqual(expect.arrayContaining(["metric", "naming", "destinations"]));
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const test = crypto.randomUUID();
    expect(await alertOperation(sql, env, await p(), "manage_alert_channel", { channel: "slack", action: "test", request_id: test, confirm: true })).toMatchObject({ sent: true, last_test: { ok: true } });
    expect(await alertOperation(sql, env, await p(), "manage_alert_channel", { channel: "slack", action: "test", request_id: test, confirm: true })).toMatchObject({ replayed: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(SLACK);
    const remove = crypto.randomUUID();
    expect(await alertOperation(sql, env, await p(), "manage_alert_channel", { channel: "teams", action: "remove", request_id: remove, confirm: true })).toMatchObject({ removed: false });
    await expect(alertOperation(sql, env, await p(), "manage_alert_channel", { channel: "teams", action: "test", request_id: crypto.randomUUID(), confirm: true })).rejects.toMatchObject({ code: "CHANNEL_NOT_SET" });
  });

  it("reopens an audit incident only for new findings and keeps findings open when unreadable", async () => {
    const rule = await activate({ kind: "naming", name: "Names", source: "meta_ads", account_id: "act_1", cadence: "daily" });
    expect(rule.config).toEqual(alertConfigSchema.parse({ kind: "naming", name: "Names", source: "meta_ads", account_id: "act_1", cadence: "daily" }));
    await check(rule, { result: kindResult("naming", ["a", "b"]), source_calls: 3 });
    await check(rule, { result: kindResult("naming", ["b", "a"]), source_calls: 3 });
    expect((await incidents(rule)).map((i) => i.kind)).toEqual(["triggered"]);
    await check(rule, { result: kindResult("naming", ["a", "b", "c"]), source_calls: 3 });
    let list = await incidents(rule);
    expect(list.map((i) => i.kind)).toEqual(["triggered", "triggered"]);
    expect(list[1].evidence.result.new_entity_keys).toEqual(["c"]);
    const unreadable: KindAlertResult = { kind: "naming", state: "insufficient_data", value: null, reference: null, threshold: null, checked_at: new Date().toISOString(), reason: "No naming convention is saved." };
    await check(rule, { result: unreadable, source_calls: 1 });
    const [open] = await sql<AlertRule>`SELECT * FROM alert_rules WHERE id=${rule.id}`;
    expect(open.incident_open).toBe(true);
    expect((open.last_result as KindAlertResult).open_entity_keys).toEqual(["a", "b", "c"]);
    await check(rule, { result: kindResult("naming", ["a", "b", "c"]), source_calls: 3 });
    expect(await incidents(rule)).toHaveLength(2);
    await check(rule, { result: kindResult("naming", []), source_calls: 3 });
    list = await incidents(rule);
    expect(list.map((i) => [i.kind, i.email_state])).toEqual([["triggered", "pending"], ["triggered", "pending"], ["resolved", "pending"]]);
  });

  it("queues one run per due rule however many schedulers overlap, and advances each kind on its cadence", async () => {
    const rules = {
      metric: await activate({ name: "Metric cadence", account_id: "act_1", campaign_id: "10", metric: "spend", period: "today", comparison: "above", threshold: 100 }),
      daily: await activate({ kind: "naming", name: "Daily cadence", source: "meta_ads", account_id: "act_1", cadence: "daily" }),
      weekly: await activate({ kind: "naming", name: "Weekly cadence", source: "meta_ads", account_id: "act_1" }),
      pages: await activate({ kind: "destinations", name: "Weekly pages", source: "meta_ads", account_id: "act_1" }),
    };
    const ids = Object.values(rules).map((r) => r.id);
    const run = (await alertOperation(sql, env, await p(), "manage_alert", { id: rules.daily.id, revision: rules.daily.revision, action: "run_once", request_id: crypto.randomUUID() })).run_id as string;
    await sql`UPDATE alert_rules SET next_run_at=now()-interval '1 minute' WHERE id = ANY(${ids}::uuid[])`;
    await Promise.all([dispatchAlerts(sql, env), dispatchAlerts(sql, env), dispatchAlerts(sql, env)]);
    const pending = await sql<{ rule_id: string; n: number }>`SELECT rule_id::text,count(*)::int AS n FROM alert_runs WHERE rule_id = ANY(${ids}::uuid[]) AND state IN ('queued','running') GROUP BY rule_id`;
    expect(Object.fromEntries(pending.map((r) => [r.rule_id, r.n]))).toEqual(Object.fromEntries(ids.map((id) => [id, 1])));
    expect((await sql<{ id: string }>`SELECT id FROM alert_runs WHERE rule_id=${rules.daily.id} AND state='queued'`).map((r) => r.id)).toEqual([run]);
    const hours = Object.fromEntries((await sql<{ id: string; h: number }>`SELECT id::text,round(extract(epoch FROM next_run_at-now())/3600)::int AS h FROM alert_rules WHERE id = ANY(${ids}::uuid[])`).map((r) => [r.id, r.h]));
    expect([hours[rules.metric.id], hours[rules.weekly.id], hours[rules.pages.id]]).toEqual([1, 168, 168]);
    expect(hours[rules.daily.id]).toBe(0);
    await sql`UPDATE alert_rules SET state='paused',next_run_at=NULL WHERE id = ANY(${ids}::uuid[])`;
  });

  it("posts to Slack apart from the email, records failures and leaves rules without channels alone", async () => {
    const withSlack = await activate({ kind: "naming", name: "Names to Slack", source: "meta_ads", account_id: "act_1", channels: ["email", "slack"] });
    const emailOnly = await activate({ kind: "naming", name: "Names by email", source: "meta_ads", account_id: "act_1" });
    await sql`UPDATE alert_channels SET encrypted_url=encrypted_url WHERE org_id=${org}`;
    await check(withSlack, { result: kindResult("naming", ["x"]), source_calls: 1 });
    await check(emailOnly, { result: kindResult("naming", ["y"]), source_calls: 1 });
    send.mockClear();
    await dispatchChats(sql, env);
    const deliveries = await sql<{ id: string; incident_id: string; kind: string; state: string }>`SELECT d.id,d.incident_id,d.kind,d.state FROM alert_chat_deliveries d
      JOIN alert_incidents i ON i.id=d.incident_id WHERE i.rule_id IN (${withSlack.id},${emailOnly.id})`;
    const [incident] = await incidents(withSlack);
    expect(deliveries).toEqual([expect.objectContaining({ incident_id: incident.id, kind: "slack", state: "pending" })]);
    expect(send).toHaveBeenCalledWith({ alertChatId: deliveries[0].id });
    const failing = vi.fn(async () => new Response("no_service", { status: 404 }));
    await processAlertChat(sql, env, deliveries[0].id, failing as unknown as typeof fetch);
    let [state] = await sql<{ state: string; attempts: number; error: string; status_code: number }>`SELECT state,attempts,error,status_code FROM alert_chat_deliveries WHERE id=${deliveries[0].id}`;
    expect(state).toMatchObject({ state: "pending", attempts: 1, status_code: 404, error: "Slack refused the message (HTTP 404: no_service)." });
    const [email] = await sql<{ email_state: string }>`SELECT email_state FROM alert_incidents WHERE id=${incident.id}`;
    expect(email.email_state).toBe("pending");
    await sql`UPDATE alert_chat_deliveries SET retry_at=now() WHERE id=${deliveries[0].id}`;
    const ok = vi.fn(async () => new Response("ok", { status: 200 }));
    await processAlertChat(sql, env, deliveries[0].id, ok as unknown as typeof fetch);
    [state] = await sql`SELECT state,attempts,error,status_code FROM alert_chat_deliveries WHERE id=${deliveries[0].id}`;
    expect(state).toMatchObject({ state: "sent", attempts: 2, error: null });
    const [target, init] = ok.mock.calls[0] as unknown as [string, RequestInit];
    expect(target).toBe(SLACK);
    const body = JSON.parse(String(init.body)) as { text: string; mrkdwn: boolean; blocks: { elements: { elements: { type: string; text?: string; url?: string }[] }[] }[] };
    expect(body.mrkdwn).toBe(false);
    expect(body.text.split("\n")[0]).toBe("1 new name breaks the naming convention");
    const runs = body.blocks[0].elements[0].elements;
    expect(runs[0]).toMatchObject({ type: "text", text: "1 new name breaks the naming convention" });
    expect(runs.at(-1)).toMatchObject({ type: "link", url: "https://app.example.com/dashboard" });
    await processAlertChat(sql, env, deliveries[0].id, ok as unknown as typeof fetch);
    expect(ok).toHaveBeenCalledTimes(1);
  });
});
