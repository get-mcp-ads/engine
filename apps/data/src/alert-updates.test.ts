import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { readFile } from "node:fs/promises";
import { URL as NodeURL } from "node:url";
import {
  alertConfigSchema,
  metricAlertSchema,
  evaluateAlert,
  type AlertConfig,
  type AlertRule,
} from "@get-mcp-ads/data/alerts";
import { dashboardPrincipal } from "@get-mcp-ads/data/keys";
import type { Sql } from "@get-mcp-ads/data";
import { alertOperation, processAlertEmail, processAlertRun } from "./alerts";
import type { Env } from "./types";
import { dashboardToken } from "@get-mcp-ads/data/crypto";
import { handleDataRequest } from "./http";

const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
describe.skipIf(!local)("Alert edits against PostgreSQL", () => {
  const pool = new Pool({ connectionString: url });
  const org = crypto.randomUUID(),
    user = crypto.randomUUID();
  const sql: Sql = async <T>(
    parts: TemplateStringsArray,
    ...values: unknown[]
  ) =>
    (
      await pool.query(
        parts.reduce(
          (s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""),
          "",
        ),
        values,
      )
    ).rows as T[];
  const config = metricAlertSchema.parse({
    name: "Spend",
    account_id: "act_1",
    campaign_id: "10",
    metric: "spend",
    period: "today",
    comparison: "above",
    threshold: 100,
  });
  const observation = {
    spend: 120,
    purchases: 4,
    purchase_value: 300,
    currency: "EUR",
    timezone: "Europe/Paris",
    campaign_id: "10",
    campaign_name: "Pilot",
    window: { since: "2026-09-20", until: "2026-09-20" },
    extracted_at: "2026-09-20T12:00:00Z",
  };
  const alertRead = vi.fn(async (input: { config: AlertConfig }) => ({
    result: evaluateAlert(input.config, observation),
    source_calls: 1,
  }));
  const env = {
    APP_BASE_URL: "https://app.example.com",
    DATA_INTERNAL_SECRET: "test-secret",
    EMAIL_DELIVERY_ENABLED: "true",
    SOURCE_GATEWAY: { alertRead },
    DATA_QUEUE: { send: vi.fn() },
  } as unknown as Env;
  const principal = () => dashboardPrincipal(sql, org, user, org);
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Edit integration','enterprise')`;
    await sql`INSERT INTO users(id,clerk_user_id,email) VALUES(${user},${"edit_" + user},'edit@example.test')`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${user},'owner')`;
    await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids) VALUES(${org},'meta_ads','active','["act_1"]')`;
  });
  afterAll(async () => {
    await sql`DELETE FROM orgs WHERE id=${org}`;
    await sql`DELETE FROM users WHERE id=${user}`;
    await pool.end();
  });
  async function fixture(state = "active") {
    const id = crypto.randomUUID();
    await sql`INSERT INTO alert_rules(id,org_id,workspace_id,user_id,config,state) VALUES(${id},${org},${org},${user},${JSON.stringify(config)}::jsonb,${state})`;
    return id;
  }
  const input = (id: string, threshold = 200) => ({
    id,
    revision: 1,
    request_id: crypto.randomUUID(),
    config: { ...config, threshold },
    preview_only: false,
  });
  const edit = async (args: ReturnType<typeof input>) =>
    alertOperation(sql, env, await principal(), "update_alert", args);
  const rule = async (id: string) =>
    (await sql<AlertRule>`SELECT * FROM alert_rules WHERE id=${id}`)[0];
  async function incident(id: string) {
    const run = crypto.randomUUID(),
      incident = crypto.randomUUID();
    await sql`INSERT INTO alert_runs(id,rule_id,revision,scheduled_at,state) VALUES(${run},${id},1,clock_timestamp(),'completed')`;
    await sql`INSERT INTO alert_incidents(id,rule_id,run_id,kind,evidence) VALUES(${incident},${id},${run},'triggered',${JSON.stringify({ config, revision: 1, result: evaluateAlert(config, observation) })}::jsonb)`;
    await sql`UPDATE alert_rules SET incident_open=true WHERE id=${id}`;
    return incident;
  }
  async function check(id: string, revision: number) {
    const run = crypto.randomUUID();
    await sql`INSERT INTO alert_runs(id,rule_id,revision,scheduled_at) VALUES(${run},${id},${revision},clock_timestamp())`;
    await processAlertRun(sql, env, run);
    return run;
  }
  it("previews by default without saving a second alert, request receipt or changed condition", async () => {
    const id = await fixture();
    const { preview_only: _, ...args } = input(id);
    const result = await alertOperation(
      sql,
      env,
      await principal(),
      "update_alert",
      args,
    );
    expect(result).toMatchObject({
      preview_only: true,
      changes: [{ field: "threshold", before: 100, after: 200 }],
      preview: { state: "ok" },
    });
    expect(await rule(id)).toMatchObject({
      revision: 1,
      config,
      state: "active",
    });
    expect(
      await sql`SELECT * FROM alert_rule_updates WHERE rule_id=${id}`,
    ).toHaveLength(0);
    await sql`DELETE FROM alert_rules WHERE id=${id}`;
  });
  it("routes the authenticated dashboard update endpoint to the same scoped operation", async () => {
    const id = await fixture("draft"),
      args = input(id);
    const token = await dashboardToken(org, user, "test-secret", org);
    const request = (authorization: string) =>
      new Request(`https://api.example.com/v1/alerts/${id}/update`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authorization}`,
        },
        body: JSON.stringify(args),
      });
    expect((await handleDataRequest(request("invalid"), env, sql)).status).toBe(
      401,
    );
    const response = await handleDataRequest(request(token), env, sql);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      alert: { id, revision: 2, state: "draft" },
      applied_revision: 2,
    });
    await sql`DELETE FROM alert_rules WHERE id=${id}`;
  });
  it("updates in place at quota, cancels old work, preserves evidence and never sends a false recovery", async () => {
    const id = await fixture(),
      oldIncident = await incident(id),
      oldRun = crypto.randomUUID(),
      lease = crypto.randomUUID();
    await sql`INSERT INTO alert_runs(id,rule_id,revision,scheduled_at,state,lease_token,lease_until) VALUES(${oldRun},${id},1,clock_timestamp(),'running',${lease},now()+interval '5 minutes')`;
    const changed = await edit(input(id));
    expect(changed).toMatchObject({
      applied_revision: 2,
      alert: { id, state: "active", incident_open: false },
    });
    expect((await rule(id)).next_run_at).not.toBeNull();
    expect(
      await sql`SELECT id FROM alert_rules WHERE user_id=${user}`,
    ).toHaveLength(1);
    expect(
      (
        await sql`SELECT state,lease_token FROM alert_runs WHERE id=${oldRun}`
      )[0],
    ).toMatchObject({ state: "cancelled", lease_token: null });
    expect(
      (
        await sql`SELECT email_state,evidence FROM alert_incidents WHERE id=${oldIncident}`
      )[0],
    ).toMatchObject({
      email_state: "cancelled",
      evidence: { config, revision: 1 },
    });
    expect(
      (
        await sql`SELECT finish_alert_run(${oldRun},${lease},${JSON.stringify(evaluateAlert(config, observation))}::jsonb,1,1) AS saved`
      )[0].saved,
    ).toBe(false);
    const readCount = alertRead.mock.calls.length;
    await processAlertRun(sql, env, oldRun);
    expect(alertRead.mock.calls.length).toBe(readCount);
    await check(id, 2);
    expect(
      await sql`SELECT id FROM alert_incidents WHERE rule_id=${id}`,
    ).toHaveLength(1);
    expect((await rule(id)).last_result?.state).toBe("ok");
    const args = { ...input(id, 110), revision: 2 };
    await edit(args);
    await check(id, 3);
    await check(id, 3);
    const incidents =
      await sql`SELECT kind,email_state FROM alert_incidents WHERE rule_id=${id}`;
    expect(incidents).toHaveLength(2);
    expect(incidents.every((i) => i.kind === "triggered")).toBe(true);
    const history = await alertOperation(
      sql,
      env,
      await principal(),
      "open_alert",
      { id },
    );
    expect(history.updates).toHaveLength(2);
    await sql`DELETE FROM alert_rules WHERE id=${id}`;
  });
  it("replays the same request after newer edits without extracting Meta again or reverting them", async () => {
    const id = await fixture(),
      args = input(id);
    await edit(args);
    await edit({ ...input(id, 300), revision: 2 });
    const calls = alertRead.mock.calls.length;
    expect(await edit(args)).toMatchObject({
      replayed: true,
      applied_revision: 2,
      alert: { revision: 3, config: { threshold: 300 } },
    });
    expect(alertRead.mock.calls.length).toBe(calls);
    await expect(
      edit({ ...args, config: { ...config, threshold: 400 } }),
    ).rejects.toMatchObject({ code: "REQUEST_CONFLICT" });
    expect(
      await sql`SELECT * FROM audit_events WHERE resource_id=${id} AND action='alert.update'`,
    ).toHaveLength(2);
    await sql`DELETE FROM alert_rules WHERE id=${id}`;
  });
  it("serializes competing edits and deduplicates simultaneous identical requests", async () => {
    const id = await fixture();
    const outcomes = await Promise.allSettled([
      edit(input(id, 200)),
      edit(input(id, 300)),
    ]);
    expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      (outcomes.find((r) => r.status === "rejected") as PromiseRejectedResult)
        .reason.code,
    ).toBe("ALERT_REVISION_CONFLICT");
    const args = { ...input(id, 400), revision: 2 };
    const repeats = await Promise.all([edit(args), edit(args)]);
    expect(repeats.map((r) => r.replayed).sort()).toEqual([false, true]);
    expect((await rule(id)).revision).toBe(3);
    await sql`DELETE FROM alert_rules WHERE id=${id}`;
  });
  it("renames without re-extraction, losing a pending email or reopening an incident", async () => {
    const id = await fixture(),
      pending = await incident(id);
    const calls = alertRead.mock.calls.length;
    await edit({ ...input(id), config: { ...config, name: "Renamed spend" } });
    expect(alertRead.mock.calls.length).toBe(calls);
    expect(await rule(id)).toMatchObject({ revision: 2, incident_open: true });
    const send = vi.fn(async () => Response.json({ id: crypto.randomUUID() }));
    await processAlertEmail(sql, env, pending, send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      (
        await sql`SELECT email_state,evidence FROM alert_incidents WHERE id=${pending}`
      )[0],
    ).toMatchObject({
      email_state: "accepted",
      evidence: { revision: 1, config },
    });
    await check(id, 2);
    expect(
      await sql`SELECT id FROM alert_incidents WHERE rule_id=${id}`,
    ).toHaveLength(1);
    await sql`DELETE FROM alert_rules WHERE id=${id}`;
  });
  it.each(["paused", "draft"])(
    "preserves %s state without scheduling or sending",
    async (state) => {
      const id = await fixture(state);
      await edit(input(id));
      expect(await rule(id)).toMatchObject({
        state,
        revision: 2,
        next_run_at: null,
      });
      expect(
        await sql`SELECT * FROM alert_runs WHERE rule_id=${id}`,
      ).toHaveLength(0);
      expect(
        await sql`SELECT * FROM alert_incidents WHERE rule_id=${id}`,
      ).toHaveLength(0);
      await sql`DELETE FROM alert_rules WHERE id=${id}`;
    },
  );
  it("rejects archives, stale revisions and inaccessible scopes before Meta extraction", async () => {
    const id = await fixture("archived"),
      args = input(id),
      p = await principal();
    const calls = alertRead.mock.calls.length;
    await expect(edit(args)).rejects.toMatchObject({ code: "ALERT_ARCHIVED" });
    await sql`UPDATE alert_rules SET state='paused' WHERE id=${id}`;
    await expect(edit({ ...args, revision: 9 })).rejects.toMatchObject({
      code: "ALERT_REVISION_CONFLICT",
    });
    await expect(
      edit({ ...args, config: { ...config, account_id: "act_2" } }),
    ).rejects.toThrow();
    await expect(
      alertOperation(
        sql,
        env,
        { ...p, workspaceId: crypto.randomUUID() },
        "update_alert",
        args,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      alertOperation(
        sql,
        env,
        { ...p, keyId: crypto.randomUUID() },
        "update_alert",
        args,
      ),
    ).rejects.toThrow();
    expect(alertRead.mock.calls.length).toBe(calls);
    await sql`DELETE FROM alert_rules WHERE id=${id}`;
  });
  it("does not save when Meta fails or the alert is paused during the preview", async () => {
    const id = await fixture();
    alertRead.mockRejectedValueOnce(new Error("Meta unavailable"));
    await expect(edit(input(id))).rejects.toThrow("Meta unavailable");
    expect((await rule(id)).revision).toBe(1);
    alertRead.mockImplementationOnce(async (input) => {
      await sql`SELECT * FROM manage_alert_rule(${user},${org},${org},${id},1,'pause')`;
      return {
        result: evaluateAlert(input.config, observation),
        source_calls: 1,
      };
    });
    await expect(edit(input(id))).rejects.toMatchObject({
      code: "ALERT_REVISION_CONFLICT",
    });
    expect(await rule(id)).toMatchObject({ state: "paused", config });
    await sql`DELETE FROM alert_rules WHERE id=${id}`;
  });
  it("rechecks membership after extraction and saves nothing if access was revoked", async () => {
    const id = await fixture();
    alertRead.mockImplementationOnce(async (input) => {
      await sql`UPDATE memberships SET role='member' WHERE org_id=${org} AND user_id=${user}`;
      return {
        result: evaluateAlert(input.config, observation),
        source_calls: 1,
      };
    });
    try {
      await expect(edit(input(id))).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      expect((await rule(id)).revision).toBe(1);
    } finally {
      await sql`UPDATE memberships SET role='owner' WHERE org_id=${org} AND user_id=${user}`;
      await sql`DELETE FROM alert_rules WHERE id=${id}`;
    }
  });
  it("records an idempotent no-op without changing revision, scheduling or incident state", async () => {
    const id = await fixture(),
      args = { ...input(id), config };
    expect(await edit(args)).toMatchObject({
      applied_revision: 1,
      changes: [],
    });
    expect(await rule(id)).toMatchObject({ revision: 1, next_run_at: null });
    expect(
      await sql`SELECT * FROM audit_events WHERE resource_id=${id} AND action='alert.update'`,
    ).toHaveLength(0);
    expect(await edit(args)).toMatchObject({
      replayed: true,
      applied_revision: 1,
    });
    await sql`DELETE FROM alert_rules WHERE id=${id}`;
  });
  it("deduplicates cohort breaches, emails newly breached ads, and preserves unknown incidents", async () => {
    const id = await fixture();
    const base = evaluateAlert(config, observation);
    const entities = (states: Record<string, string>) =>
      Object.entries(states).map(([key, state]) => ({
        key,
        id: key,
        name: key,
        state,
        value: 120,
        threshold: 100,
        reference: null,
        spend: 120,
      }));
    async function run(states: Record<string, string>) {
      const runId = crypto.randomUUID(),
        token = crypto.randomUUID();
      const es = entities(states),
        result = {
          ...base,
          entities: es,
          scope: "all_active",
          state: es.some((e) => e.state === "breach")
            ? "breach"
            : es.some((e) => e.state === "insufficient_data")
              ? "insufficient_data"
              : "ok",
        };
      await sql`INSERT INTO alert_runs(id,rule_id,revision,scheduled_at,state,lease_token,lease_until) VALUES(${runId},${id},1,clock_timestamp(),'running',${token},now()+interval '2 minutes')`;
      const [done] =
        await sql`SELECT finish_alert_run(${runId}::uuid,${token}::uuid,${JSON.stringify(result)}::jsonb,2,10) AS ok`;
      expect(done.ok).toBe(true);
      return sql`SELECT kind FROM alert_incidents WHERE rule_id=${id} ORDER BY created_at`;
    }
    expect(await run({ a: "breach", b: "ok" })).toEqual([
      { kind: "triggered" },
    ]);
    expect(await run({ a: "breach", b: "ok" })).toHaveLength(1);
    expect(await run({ a: "breach", b: "breach" })).toEqual([
      { kind: "triggered" },
      { kind: "triggered" },
    ]);
    expect(await run({ a: "ok", b: "insufficient_data" })).toHaveLength(2);
    expect((await rule(id)).incident_open).toBe(true);
    expect(await run({ a: "ok", b: "breach" })).toHaveLength(2);
    expect(await run({ a: "ok", b: "ok" })).toEqual([
      { kind: "triggered" },
      { kind: "triggered" },
      { kind: "resolved" },
    ]);
    expect(await run({ a: "ok", b: "ok" })).toHaveLength(3);
    expect(await run({ a: "breach" })).toHaveLength(4);
    expect(await run({})).toHaveLength(5); // Entity left the active scope.
    await sql`DELETE FROM alert_rules WHERE id=${id}`;
  });
  it("emails teammates of the workspace only, and changing them reads no source again", async () => {
    const mate = crypto.randomUUID();
    await sql`INSERT INTO users(id,clerk_user_id,email) VALUES(${mate},${"mate_" + mate},'Mate@Example.test')`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${mate},'admin')`;
    try {
      const options = (await alertOperation(sql, env, await principal(), "get_alert_options", { source: "meta_ads" })) as { members: string[] };
      expect(options.members).toContain("mate@example.test");
      expect(options.members).not.toContain("edit@example.test");
      await expect(alertOperation(sql, env, await principal(), "prepare_alert", { request_id: crypto.randomUUID(), config: metricAlertSchema.parse({ ...config, recipients: ["someone@outside.test"] }) }))
        .rejects.toMatchObject({ code: "RECIPIENT_NOT_MEMBER" });
      const id = await fixture("draft");
      const reads = alertRead.mock.calls.length;
      const changed = await edit({ ...input(id, 100), config: metricAlertSchema.parse({ ...config, recipients: ["MATE@example.test"] }) });
      expect(changed).toMatchObject({ applied_revision: 2 });
      expect((await rule(id)).config.recipients).toEqual(["mate@example.test"]);
      expect(alertRead.mock.calls.length).toBe(reads);
      await sql`DELETE FROM alert_rules WHERE id=${id}`;
    } finally {
      await sql`DELETE FROM memberships WHERE user_id=${mate}`;
      await sql`DELETE FROM users WHERE id=${mate}`;
    }
  });
});
