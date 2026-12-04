import { alertReportJobs } from "../../mcp/src/alert-report-jobs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { readFile } from "node:fs/promises";
import { URL as NodeURL } from "node:url";
import {
  alertConfigSchema,
  evaluateAlert,
  type AlertObservation,
  type AlertRule,
} from "@get-mcp-ads/data/alerts";
import { dashboardPrincipal } from "@get-mcp-ads/data/keys";
import type { Sql } from "@get-mcp-ads/data";
import {
  alertOperation,
  dispatchAlerts,
  processAlertRun,
  processAlertEmail,
} from "./alerts";
import type { Env } from "./types";

const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
describe.skipIf(!local)("Private Meta alerts against PostgreSQL", () => {
  const pool = new Pool({ connectionString: url });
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
  const org = crypto.randomUUID(),
    user = crypto.randomUUID(),
    outsider = crypto.randomUUID();
  const config = alertConfigSchema.parse({
    name: "Pilot spend",
    account_id: "act_1",
    campaign_id: "10",
    metric: "spend",
    period: "today",
    comparison: "above",
    threshold: 100,
  });
  const obs: AlertObservation = {
    spend: 120,
    purchases: 4,
    purchase_value: 240,
    currency: "EUR",
    timezone: "Europe/Paris",
    campaign_id: "10",
    campaign_name: "Pilot",
    window: { since: "2026-09-20", until: "2026-09-20" },
    extracted_at: new Date().toISOString(),
  };
  let current = obs;
  const alertRead = vi.fn(async () => ({
    result: evaluateAlert(config, current),
    source_calls: 2,
  }));
  const send = vi.fn(async () => {});
  const env = {
    APP_BASE_URL: "https://app.example.com",
    DATA_INTERNAL_SECRET: "test-only-secret",
    EMAIL_DELIVERY_ENABLED: "true",
    DATA_QUEUE: { send },
    SOURCE_GATEWAY: { alertRead },
  } as unknown as Env;
  const principal = () => dashboardPrincipal(sql, org, user, org);
  const prepare = async () =>
    (
      await alertOperation(sql, env, await principal(), "prepare_alert", {
        request_id: crypto.randomUUID(),
        config,
      })
    ).alert as AlertRule;
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Alert integration','team')`;
    await sql`INSERT INTO users(id,clerk_user_id,email) VALUES(${user},${"alert_" + user},'pilot@example.test'),(${outsider},${"alert_" + outsider},'outsider@example.test')`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${user},'owner'),(${org},${outsider},'admin')`;
    await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids) VALUES(${org},'meta_ads','active','["act_1"]')`;
  });
  afterAll(async () => {
    await sql`DELETE FROM orgs WHERE id=${org}`;
    await sql`DELETE FROM users WHERE id IN (${user},${outsider})`;
    await pool.end();
  });
  it("persists provider receipts across retries and rejects stale report leases", async () => {
    const rule = await prepare(),
      runId = crypto.randomUUID(),
      lease = crypto.randomUUID();
    await sql`INSERT INTO alert_runs(id,rule_id,revision,scheduled_at,state,lease_token,lease_until) VALUES(${runId},${rule.id},${rule.revision},now(),'running',${lease},now()+interval '5 minutes')`;
    const jobs = alertReportJobs(sql, runId, lease);
    expect(await jobs.get("current")).toBeUndefined();
    await jobs.put("current", "signed-current-receipt");
    await jobs.put("previous", "signed-previous-receipt");
    expect(await jobs.get("current")).toBe("signed-current-receipt");
    const nextLease = crypto.randomUUID();
    await sql`UPDATE alert_runs SET lease_token=${nextLease} WHERE id=${runId}`;
    await expect(jobs.get("current")).rejects.toThrow(/lease/);
    await expect(jobs.put("current", "stale")).rejects.toThrow(/lease/);
    const resumed = alertReportJobs(sql, runId, nextLease);
    expect(await resumed.get("current")).toBe("signed-current-receipt");
    expect(await resumed.get("previous")).toBe("signed-previous-receipt");
    const opened = await alertOperation(
      sql,
      env,
      await principal(),
      "open_alert",
      { id: rule.id },
    );
    expect(JSON.stringify(opened)).not.toContain("signed-current-receipt");
    await sql`DELETE FROM alert_rules WHERE id=${rule.id}`;
  });
  it.each([
    "google_ads",
    "tiktok_ads",
    "pinterest_ads",
    "bing_ads",
    "x_ads",
    "apple_ads",
    "rtb_house",
    "reddit_ads",
    "snapchat_ads",
  ] as const)(
    "runs the %s alert lifecycle with source-specific authorization and audit",
    async (source) => {
      await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids) VALUES(${org},${source},'active',${JSON.stringify([source === "snapchat_ads" ? "11111111-1111-4111-8111-111111111111" : "123"])}::jsonb)`;
      const p = await principal();
      const c = alertConfigSchema.parse({
        name: "Source test",
        source,
        account_id:
          source === "snapchat_ads"
            ? "11111111-1111-4111-8111-111111111111"
            : "123",
        level: "account",
        metric: "spend",
        period: source === "x_ads" ? "last_7_complete_days" : "today",
        comparison: "above",
        threshold: 100,
        ...(source === "google_ads"
          ? {
              resource: "shopping_performance_view",
              breakdowns: ["productItemId"],
              catalog_filters: [{ field: "productItemId", values: ["001-A"] }],
            }
          : {}),
      });
      const read = vi.fn(async () => ({
        result: evaluateAlert(c, { ...obs, metric_value: 120 }),
        source_calls: 2,
      }));
      const testEnv = {
        ...env,
        SOURCE_GATEWAY: { alertRead: read },
      } as unknown as Env;
      const options = await alertOperation(
        sql,
        testEnv,
        p,
        "get_alert_options",
        { source },
      );
      expect(options.source).toBe(source);
      expect(options.metrics).toContain("spend");
      if (source === "google_ads")
        expect((options.catalogue as any).breakdowns).toContain(
          "productCustomAttribute4",
        );
      await expect(
        alertOperation(sql, testEnv, p, "prepare_alert", {
          request_id: crypto.randomUUID(),
          config: { ...c, account_id: "999" },
        }),
      ).rejects.toThrow();
      expect(read).not.toHaveBeenCalled();
      const prepared = await alertOperation(sql, testEnv, p, "prepare_alert", {
        request_id: crypto.randomUUID(),
        config: c,
      });
      const rule = prepared.alert as AlertRule;
      await expect(
        alertOperation(
          sql,
          testEnv,
          p,
          "open_alert",
          { id: rule.id },
          "meta_ads",
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await alertOperation(sql, testEnv, p, "start_alert", {
        id: rule.id,
        revision: rule.revision,
        confirm: true,
      });
      const [started] =
        await sql<AlertRule>`SELECT * FROM alert_rules WHERE id=${rule.id}`;
      expect(JSON.parse(JSON.stringify(started.config))).toEqual(
        JSON.parse(JSON.stringify(c)),
      );
      expect(read.mock.calls.length).toBeGreaterThan(0);
      const runId = crypto.randomUUID();
      await sql`INSERT INTO alert_runs(id,rule_id,revision,scheduled_at) VALUES(${runId},${rule.id},${started.revision},now())`;
      await processAlertRun(sql, testEnv, runId);
      const [run] = await sql<{
        state: string;
        result: any;
      }>`SELECT state,result FROM alert_runs WHERE id=${runId}`;
      expect(run.state).toBe("completed");
      expect(run.result.value).toBe(120);
      const events = await sql<{
        platform: string;
      }>`SELECT platform FROM audit_events WHERE resource_id=${rule.id}`;
      expect(events.length).toBeGreaterThan(0);
      expect(events.every((e) => e.platform === source)).toBe(true);
      const listed = await alertOperation(
        sql,
        testEnv,
        p,
        "list_alerts",
        {},
        "meta_ads",
      );
      expect((listed.alerts as AlertRule[]).some((a) => a.id === rule.id)).toBe(
        false,
      );
      await alertOperation(sql, testEnv, p, "manage_alert", {
        id: rule.id,
        revision: started.revision,
        action: "archive",
        request_id: crypto.randomUUID(),
      });
      await sql`DELETE FROM alert_rules WHERE id=${rule.id}`;
    },
  );
  it("denies a regular member, service keys and unselected accounts before collection", async () => {
    alertRead.mockClear();
    const outsiderPrincipal = await dashboardPrincipal(sql, org, outsider, org);
    await sql`UPDATE memberships SET role='member' WHERE user_id=${outsider} AND org_id=${org}`;
    await expect(
      alertOperation(
        sql,
        env,
        outsiderPrincipal,
        "list_alerts",
        {},
      ),
    ).rejects.toThrow();
    await expect(
      alertOperation(
        sql,
        env,
        { ...(await principal()), keyId: crypto.randomUUID() },
        "list_alerts",
        {},
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      alertOperation(sql, env, await principal(), "prepare_alert", {
        request_id: crypto.randomUUID(),
        config: { ...config, account_id: "act_2" },
      }),
    ).rejects.toThrow();
    expect(alertRead).not.toHaveBeenCalled();
  });
  it("routes Check now through the outbox, emails a new breach, suppresses repeats and emails recovery", async () => {
    current = obs;
    const draft = await prepare();
    const p = await principal();
    const { alert } = await alertOperation(sql, env, p, "start_alert", {
      id: draft.id,
      revision: draft.revision,
      confirm: true,
    });
    const rule = alert as AlertRule;
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) =>
      Response.json({ id: `manual-${JSON.parse(String(init?.body)).id}` }),
    );
    try {
      await sql`UPDATE alert_rules SET next_run_at=now()+interval '1 hour' WHERE id=${rule.id}`;
      const check = async () => {
        await sql`UPDATE alert_runs SET created_at=now()-interval '2 minutes' WHERE rule_id=${rule.id}`;
        const requestId = crypto.randomUUID();
        const args = {
          id: rule.id,
          revision: rule.revision,
          action: "run_once",
          request_id: requestId,
        };
        const result = await alertOperation(sql, env, p, "manage_alert", args);
        expect(result).toMatchObject({ status: "queued", run_id: requestId });
        expect(
          (await alertOperation(sql, env, p, "manage_alert", args)).run_id,
        ).toBe(requestId);
        await expect(
          alertOperation(sql, env, p, "manage_alert", {
            ...args,
            request_id: crypto.randomUUID(),
          }),
        ).rejects.toMatchObject({ code: "ALERT_BUSY" });
        send.mockClear();
        await dispatchAlerts(sql, env);
        expect(send).toHaveBeenCalledWith({ alertRunId: requestId });
        await processAlertRun(sql, env, requestId);
        const incidents = await sql<{
          id: string;
          kind: string;
          email_state: string;
        }>`SELECT id,kind,email_state FROM alert_incidents WHERE rule_id=${rule.id} ORDER BY created_at`;
        const pending = incidents.filter((i) => i.email_state === "pending");
        send.mockClear();
        await dispatchAlerts(sql, env);
        for (const incident of pending) {
          expect(send).toHaveBeenCalledWith({ alertEmailId: incident.id });
          await processAlertEmail(sql, env, incident.id, fetchMock);
        }
        return incidents.map((i) => i.kind);
      };
      expect(await check()).toEqual(["triggered"]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await check()).toEqual(["triggered"]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      current = { ...obs, spend: null };
      expect(await check()).toEqual(["triggered"]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      current = { ...obs, spend: 80 };
      expect(await check()).toEqual(["triggered", "resolved"]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      current = obs;
      expect(await check()).toEqual(["triggered", "resolved", "triggered"]);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      await alertOperation(sql, env, p, "manage_alert", {
        id: rule.id,
        revision: rule.revision,
        action: "archive",
        request_id: crypto.randomUUID(),
      });
      await sql`DELETE FROM alert_rules WHERE id=${rule.id}`;
      current = obs;
    }
  });
  it("clears a previous execution error when the same run succeeds on retry", async () => {
    const draft = await prepare();
    const p = await principal();
    const { alert } = await alertOperation(sql, env, p, "start_alert", {
      id: draft.id,
      revision: draft.revision,
      confirm: true,
    });
    const rule = alert as AlertRule;
    try {
      await dispatchAlerts(sql, env);
      const [run] = await sql<{
        id: string;
      }>`SELECT id FROM alert_runs WHERE rule_id=${rule.id} AND state='queued'`;
      alertRead.mockRejectedValueOnce(new Error("Temporary source failure"));
      await processAlertRun(sql, env, run.id);
      expect(
        (
          await sql`SELECT state,error,attempts FROM alert_runs WHERE id=${run.id}`
        )[0],
      ).toMatchObject({
        state: "queued",
        attempts: 1,
        error: expect.any(String),
      });
      await processAlertRun(sql, env, run.id);
      expect(
        (
          await sql`SELECT state,error,attempts FROM alert_runs WHERE id=${run.id}`
        )[0],
      ).toMatchObject({
        state: "completed",
        attempts: 2,
        error: null,
      });
    } finally {
      await sql`DELETE FROM alert_rules WHERE id=${rule.id}`;
    }
  });
  it("retries an unconfirmed email on the same incident and stops after five attempts", async () => {
    current = obs;
    const draft = await prepare();
    const p = await principal();
    const { alert } = await alertOperation(sql, env, p, "start_alert", {
      id: draft.id,
      revision: draft.revision,
      confirm: true,
    });
    const rule = alert as AlertRule;
    try {
      await dispatchAlerts(sql, env);
      const [run] = await sql<{
        id: string;
      }>`SELECT id FROM alert_runs WHERE rule_id=${rule.id} AND state='queued'`;
      await processAlertRun(sql, env, run.id);
      const [incident] = await sql<{
        id: string;
      }>`SELECT id FROM alert_incidents WHERE rule_id=${rule.id}`;
      const fetchMock = vi.fn<typeof fetch>(async () =>
        Response.json({ error: "unavailable" }, { status: 503 }),
      );
      const state = async () =>
        (
          await sql<{
            email_state: string;
            email_attempts: number;
            delayed: boolean;
          }>`SELECT email_state,email_attempts,email_retry_at>now() AS delayed FROM alert_incidents WHERE id=${incident.id}`
        )[0];
      await processAlertEmail(sql, env, incident.id, fetchMock);
      expect(await state()).toMatchObject({
        email_state: "pending",
        email_attempts: 1,
        delayed: true,
      });
      await processAlertEmail(sql, env, incident.id, fetchMock);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await sql`UPDATE alert_incidents SET email_retry_at=now()-interval '1 second' WHERE id=${incident.id}`;
      fetchMock.mockImplementationOnce(async () =>
        Response.json({ id: "retry-provider" }),
      );
      await processAlertEmail(sql, env, incident.id, fetchMock);
      expect(await state()).toMatchObject({
        email_state: "accepted",
        email_attempts: 2,
      });
      expect(
        fetchMock.mock.calls.map(
          (call) => JSON.parse(String(call[1]?.body)).id,
        ),
      ).toEqual([incident.id, incident.id]);
      await processAlertEmail(sql, env, incident.id, fetchMock);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await sql`UPDATE alert_incidents SET email_state='pending',email_attempts=4,email_retry_at=now()-interval '1 second',provider_id=NULL WHERE id=${incident.id}`;
      await processAlertEmail(sql, env, incident.id, fetchMock);
      expect(await state()).toMatchObject({
        email_state: "failed",
        email_attempts: 5,
      });
      await processAlertEmail(sql, env, incident.id, fetchMock);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      await alertOperation(sql, env, p, "manage_alert", {
        id: rule.id,
        revision: rule.revision,
        action: "archive",
        request_id: crypto.randomUUID(),
      });
      await sql`DELETE FROM alert_rules WHERE id=${rule.id}`;
      current = obs;
    }
  });
  it("prepares once and starts concurrent activations past the old Team quota", async () => {
    const a = await prepare(),
      b = await prepare();
    const retry = await alertOperation(
      sql,
      env,
      await principal(),
      "prepare_alert",
      { request_id: a.id, config },
    );
    expect((retry.alert as AlertRule).id).toBe(a.id);
    const p = await principal();
    const fillers = await sql<{
      id: string;
    }>`INSERT INTO alert_rules(id,org_id,workspace_id,user_id,config,state) SELECT gen_random_uuid(),${org}::uuid,${org}::uuid,${user}::uuid,${JSON.stringify(config)}::jsonb,'active' FROM generate_series(1,24) RETURNING id`;
    const starts = await Promise.allSettled(
      [a, b].map((r) =>
        alertOperation(sql, env, p, "start_alert", {
          id: r.id,
          revision: r.revision,
          confirm: true,
        }),
      ),
    );
    expect(starts.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    for (const filler of fillers)
      await sql`DELETE FROM alert_rules WHERE id=${filler.id}`;
    await sql`DELETE FROM alert_rules WHERE id=${b.id}`;
    expect(
      await sql`SELECT id FROM alert_rules WHERE user_id=${user} AND state='active'`,
    ).toHaveLength(1);
  });
  it("atomically records one incident and outbox email despite repeated checks and deliveries", async () => {
    await dispatchAlerts(sql, env);
    let [run] = await sql<{
      id: string;
    }>`SELECT r.id FROM alert_runs r JOIN alert_rules a ON a.id=r.rule_id WHERE a.user_id=${user} AND r.state='queued'`;
    await Promise.all([
      processAlertRun(sql, env, run.id),
      processAlertRun(sql, env, run.id),
    ]);
    let incidents = await sql<{
      id: string;
    }>`SELECT i.id FROM alert_incidents i JOIN alert_rules a ON a.id=i.rule_id WHERE a.user_id=${user}`;
    expect(incidents).toHaveLength(1);
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({ id: "provider-1" }),
    );
    await Promise.all([
      processAlertEmail(sql, env, incidents[0].id, fetchMock),
      processAlertEmail(sql, env, incidents[0].id, fetchMock),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.redirect).toBe("manual");
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://app.example.com/api/internal/alert-email",
    );
    await sql`UPDATE alert_rules SET next_run_at=now()-interval '1 hour' WHERE user_id=${user} AND state='active'`;
    await dispatchAlerts(sql, env);
    [run] = await sql<{
      id: string;
    }>`SELECT r.id FROM alert_runs r JOIN alert_rules a ON a.id=r.rule_id WHERE a.user_id=${user} AND r.state='queued'`;
    await processAlertRun(sql, env, run.id);
    incidents =
      await sql`SELECT i.id FROM alert_incidents i JOIN alert_rules a ON a.id=i.rule_id WHERE a.user_id=${user}`;
    expect(incidents).toHaveLength(1);
  });
  it("keeps an incident open on missing data and resolves it only with valid evidence", async () => {
    const check = async () => {
      await sql`UPDATE alert_rules SET next_run_at=now()-interval '1 hour' WHERE user_id=${user} AND state='active'`;
      await dispatchAlerts(sql, env);
      const [r] = await sql<{
        id: string;
      }>`SELECT r.id FROM alert_runs r JOIN alert_rules a ON a.id=r.rule_id WHERE a.user_id=${user} AND r.state='queued'`;
      await processAlertRun(sql, env, r.id);
    };
    current = { ...obs, spend: null };
    await check();
    expect(
      (
        await sql<{
          incident_open: boolean;
        }>`SELECT incident_open FROM alert_rules WHERE user_id=${user} AND state='active'`
      )[0].incident_open,
    ).toBe(true);
    current = { ...obs, spend: 80 };
    await check();
    expect(
      (
        await sql<{
          kind: string;
        }>`SELECT i.kind FROM alert_incidents i JOIN alert_rules a ON a.id=i.rule_id WHERE a.user_id=${user} ORDER BY i.created_at`
      ).map((i) => i.kind),
    ).toEqual(["triggered", "resolved"]);
  });
  it("cancels pending delivery and prevents an in-flight result after pause", async () => {
    current = obs;
    await sql`UPDATE alert_rules SET next_run_at=now()-interval '1 hour' WHERE user_id=${user} AND state='active'`;
    await dispatchAlerts(sql, env);
    const [rule] =
      await sql<AlertRule>`SELECT * FROM alert_rules WHERE user_id=${user} AND state='active'`;
    const [run] = await sql<{
      id: string;
    }>`SELECT id FROM alert_runs WHERE rule_id=${rule.id} AND state='queued'`;
    const p = await principal();
    alertRead.mockImplementationOnce(async () => {
      await alertOperation(sql, env, p, "manage_alert", {
        id: rule.id,
        revision: rule.revision,
        action: "pause",
        request_id: crypto.randomUUID(),
      });
      return { result: evaluateAlert(config, obs), source_calls: 2 };
    });
    await processAlertRun(sql, env, run.id);
    expect(
      (
        await sql<{
          state: string;
        }>`SELECT state FROM alert_runs WHERE id=${run.id}`
      )[0].state,
    ).toBe("cancelled");
    expect(
      (
        await sql<{
          email_state: string;
        }>`SELECT i.email_state FROM alert_incidents i JOIN alert_rules a ON a.id=i.rule_id WHERE a.user_id=${user} AND i.kind='resolved'`
      )[0].email_state,
    ).toBe("cancelled");
  });
  it("rechecks membership on direct calls and queued jobs after revocation", async () => {
    const [rule] =
      await sql<AlertRule>`SELECT * FROM alert_rules WHERE user_id=${user} AND state='paused'`;
    await alertOperation(sql, env, await principal(), "manage_alert", {
      id: rule.id,
      revision: rule.revision,
      action: "resume",
      request_id: crypto.randomUUID(),
    });
    await dispatchAlerts(sql, env);
    const [run] = await sql<{
      id: string;
    }>`SELECT id FROM alert_runs WHERE rule_id=${rule.id} AND state='queued'`;
    await sql`UPDATE memberships SET role='member' WHERE org_id=${org} AND user_id=${user}`;
    alertRead.mockClear();
    await processAlertRun(sql, env, run.id);
    expect(alertRead).not.toHaveBeenCalled();
    await expect(principal()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
