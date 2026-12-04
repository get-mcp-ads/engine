import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { URL as NodeURL } from "node:url";
import { readFile } from "node:fs/promises";
import { alertAccess, alertConfigSchema } from "@get-mcp-ads/data/alerts";
import type { Sql } from "@get-mcp-ads/data";
import type { Sql as McpSql } from "../../mcp/src/db";
import { canUseAlerts } from "../../mcp/src/alert-tools";
import { dispatchAlerts } from "./alerts";
import type { Env } from "./types";
const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
describe.skipIf(!local)("Alert availability on a self-hosted instance", () => {
  const pool = new Pool({ connectionString: url });
  const org = crypto.randomUUID(),
    owner = crypto.randomUUID(),
    admin = crypto.randomUUID(),
    workspace = crypto.randomUUID();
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
  const mcpSql = sql as unknown as McpSql;
  const config = alertConfigSchema.parse({
    name: "Quota fixture",
    account_id: "act_1",
    campaign_id: "10",
    metric: "spend",
    period: "today",
    comparison: "above",
    threshold: 100,
  });
  const insert = async (user = owner, space = org, state = "draft") =>
    (
      await pool.query(
        "INSERT INTO alert_rules(id,org_id,workspace_id,user_id,config,state) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5) RETURNING id,revision",
        [org, space, user, config, state],
      )
    ).rows[0];
  const start = (
    user: string,
    space: string,
    rule: { id: string; revision: number },
  ) =>
    pool.query("SELECT * FROM manage_alert_rule($1,$2,$3,$4,$5,'start')", [
      user,
      org,
      space,
      rule.id,
      rule.revision,
    ]);
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Quota tests','team')`;
    await sql`INSERT INTO users(id,clerk_user_id,email) VALUES(${owner},${owner},'quota-owner@example.test'),(${admin},${admin},'quota-admin@example.test')`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${owner},'owner'),(${org},${admin},'admin')`;
    await sql`INSERT INTO workspaces(id,org_id,name) VALUES(${workspace},${org},'Second quota workspace')`;
  });
  afterAll(async () => {
    await sql`DELETE FROM orgs WHERE id=${org}`;
    await sql`DELETE FROM users WHERE id IN (${owner},${admin})`;
    await pool.end();
  });
  it("enables owners and admins without a plan allowance", async () => {
    expect(await alertAccess(sql, owner, org)).toEqual({ max_active: null });
    expect(await alertAccess(sql, admin, org)).toEqual({ max_active: null });
    await sql`UPDATE memberships SET role='member' WHERE user_id=${admin} AND org_id=${org}`;
    expect(await alertAccess(sql, admin, org)).toBeNull();
    await sql`UPDATE memberships SET role='admin' WHERE user_id=${admin} AND org_id=${org}`;
    expect(await alertAccess(sql, owner, crypto.randomUUID())).toBeNull();
  });
  it("starts alerts past the old Team quota across two creators and workspaces", async () => {
    for (let i = 0; i < 24; i++) await insert(owner, org, "active");
    const a = await insert(),
      b = await insert(admin, workspace);
    const results = await Promise.allSettled([
      start(owner, org, a),
      start(admin, workspace, b),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(
      (
        await sql<{
          n: number;
        }>`SELECT count(*)::int n FROM alert_rules WHERE org_id=${org} AND state='active'`
      )[0].n,
    ).toBe(26);
    await sql`DELETE FROM alert_rules WHERE org_id=${org}`;
  });
  it("resolves MCP alert access for owners and admins whatever the stored plan", async () => {
    const account = { orgId: org, clerkUserId: owner, plan: "free" as const, orgCreatedAt: "2026-01-01", dev: false };
    for (const plan of ["enterprise", "team", "pro", "free", "starter"] as const) {
      await sql`UPDATE orgs SET plan=${plan} WHERE id=${org}`;
      expect(await canUseAlerts(mcpSql, account), plan).toBe(true);
    }
    await sql`UPDATE orgs SET plan='enterprise' WHERE id=${org}`;
    expect(await canUseAlerts(mcpSql, { ...account, clerkUserId: admin })).toBe(true);
    await sql`UPDATE memberships SET role='member' WHERE user_id=${admin} AND org_id=${org}`;
    expect(await canUseAlerts(mcpSql, { ...account, clerkUserId: admin })).toBe(false);
    await sql`UPDATE memberships SET role='admin' WHERE user_id=${admin} AND org_id=${org}`;
    expect(await canUseAlerts(mcpSql, { ...account, orgId: crypto.randomUUID() })).toBe(false);
    expect(await canUseAlerts(mcpSql, { ...account, dev: true })).toBe(false);
    expect(await canUseAlerts(mcpSql, account, "linkedin_ads")).toBe(false);
    expect(await canUseAlerts(mcpSql, account, "reddit_ads")).toBe(true);
  });
  it.each(["enterprise", "team", "free"] as const)("dispatches due %s alerts once and preserves deliberately paused rules", async (plan) => {
    await sql`UPDATE orgs SET plan=${plan} WHERE id=${org}`;
    const active = await insert(owner, org, "active"), paused = await insert(owner, org, "paused");
    await sql`UPDATE alert_rules SET next_run_at=now()-interval '2 hours' WHERE id=${active.id}`;
    const sent: unknown[] = [];
    const env = { DATA_QUEUE: { send: async (message: unknown) => { sent.push(message); } } } as unknown as Env;
    try {
      await dispatchAlerts(sql, env);
      const runs = await sql<{id:string}>`SELECT id FROM alert_runs WHERE rule_id=${active.id}`;
      expect(runs).toHaveLength(1);
      expect(sent).toContainEqual({alertRunId:runs[0].id});
      await dispatchAlerts(sql, env);
      expect(sent.filter((m) => (m as {alertRunId?:string}).alertRunId === runs[0].id)).toHaveLength(1);
      expect(await sql`SELECT id FROM alert_runs WHERE rule_id=${paused.id}`).toHaveLength(0);
      expect((await sql<{state:string}>`SELECT state FROM alert_rules WHERE id=${paused.id}`)[0].state).toBe("paused");
    } finally {
      await sql`DELETE FROM alert_rules WHERE org_id=${org}`;
    }
  });
  it("allows more than 100 alerts and keeps monitoring when the stored plan changes", async () => {
    await sql`UPDATE orgs SET plan='enterprise' WHERE id=${org}`;
    for (let i = 0; i < 99; i++) await insert(owner, org, "active");
    const a = await insert(),
      b = await insert(admin, workspace);
    await start(owner, org, a);
    await expect(start(admin, workspace, b)).resolves.toBeDefined();
    const run = crypto.randomUUID(),
      lease = crypto.randomUUID();
    await sql`INSERT INTO alert_runs(id,rule_id,revision,scheduled_at,state,lease_token,lease_until) VALUES(${run},${a.id},2,now(),'running',${lease},now()+interval '5 minutes')`;
    await sql`INSERT INTO alert_incidents(rule_id,run_id,kind,evidence,email_state) VALUES(${a.id},${run},'triggered','{}','pending')`;
    for (const plan of ["team", "pro", "free"]) {
      await sql`UPDATE orgs SET plan=${plan} WHERE id=${org}`;
      expect(await alertAccess(sql, owner, org)).toEqual({ max_active: null });
      expect(
        (
          await sql<{
            n: number;
          }>`SELECT count(*)::int n FROM alert_rules WHERE org_id=${org} AND state='active'`
        )[0].n,
      ).toBe(101);
    }
    expect(
      (
        await sql<{
          state: string;
        }>`SELECT state FROM alert_runs WHERE id=${run}`
      )[0].state,
    ).toBe("running");
    expect(
      (
        await sql<{
          email_state: string;
        }>`SELECT email_state FROM alert_incidents WHERE run_id=${run}`
      )[0].email_state,
    ).toBe("pending");
    await sql`UPDATE orgs SET plan='enterprise' WHERE id=${org}`;
    await sql`DELETE FROM alert_rules WHERE org_id=${org}`;
  });
});
