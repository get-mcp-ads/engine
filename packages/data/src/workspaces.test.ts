import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { readFile } from "node:fs/promises";
import {
  workspaceAccess,
  workspaceAccounts,
  workspaceLimit,
  auditRetentionDays,
  hasTeam,
} from "@get-mcp-ads/db/workspaces";
import { auditSnapshot, recordAudit } from "@get-mcp-ads/db/audit";
import {
  dashboardPrincipal,
  createKey,
  keyPrincipal,
  identityPrincipal,
} from "./keys";
import {
  createJob,
  createDestination,
  readDestination,
  listDestinations,
  jobPrincipal,
  createSync,
  changeSync,
} from "./store";
import type { Sql } from "./contracts";
const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
describe("Workspace policy", () => {
  it("does not cap workspaces on a self-hosted instance", () => {
    for (const plan of ["free", "pro", "team", "enterprise"] as const) {
      expect(workspaceLimit(plan)).toBeNull();
      expect(workspaceLimit(plan, 3)).toBeNull();
    }
  });
  it("gives every organisation a team and the longest audit retention", () => {
    expect(hasTeam("free")).toBe(true);
    expect(hasTeam("pro", 2)).toBe(true);
    expect(["free", "pro", "team", "enterprise"].map(auditRetentionDays)).toEqual([
      365, 365, 365, 365,
    ]);
  });
  it("redacts credentials recursively and bounds snapshots", () => {
    expect(
      auditSnapshot({
        access_token: "secret",
        name: "Campaign",
        before: { privateKey: "bad", budget: 12 },
        rows: [{ email: "a" }],
      }),
    ).toEqual({ name: "Campaign", before: { budget: 12 } });
  });
});
describe.skipIf(!local)("Workspace isolation against PostgreSQL", () => {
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
    owner = crypto.randomUUID(),
    member = crypto.randomUUID(),
    other = crypto.randomUUID();
  let a: string, b: string;
  const query = {
    source: "meta_ads",
    account_ids: ["act_a"],
    date_range: { start: "2026-09-01", end: "2026-09-01" },
    dimensions: ["date"],
    metrics: ["spend"],
  };
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Workspace isolation','enterprise'),(${other},'Foreign','enterprise')`;
    await sql`INSERT INTO users(id,clerk_user_id) VALUES(${owner},${"workspace_owner_" + owner}),(${member},${"workspace_member_" + member})`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${owner},'owner'),(${org},${member},'member')`;
    [a, b] = await Promise.all(
      ["Client A", "Client B"].map(
        async (name) =>
          (
            await sql<{
              id: string;
            }>`SELECT create_client_workspace(${org}::uuid,${owner}::uuid,${name}) AS id`
          )[0].id,
      ),
    );
    await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids) VALUES(${org},'meta_ads','active','["act_a","act_b"]')`;
    await sql`UPDATE workspace_accounts SET workspace_id=CASE account_id WHEN 'act_a' THEN ${a}::uuid ELSE ${b}::uuid END WHERE org_id=${org}`;
    await sql`INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) VALUES(${org},${a},${member},'read')`;
  });
  afterAll(async () => {
    await sql`DELETE FROM orgs WHERE id IN (${org},${other})`;
    await sql`DELETE FROM users WHERE id IN (${owner},${member})`;
    await pool.end();
  });
  it("creates Default and preserves one account assignment per organization", async () => {
    expect(
      await sql`SELECT id FROM workspaces WHERE org_id=${org} AND is_default`,
    ).toHaveLength(1);
    expect(await workspaceAccounts(sql, org, a)).toEqual([
      { platform: "meta_ads", account_id: "act_a" },
    ]);
  });
  it("audits saved context atomically without logging read leases or private notes", async () => {
    const id = crypto.randomUUID();
    const clerk = "workspace_owner_" + owner;
    await sql`INSERT INTO creative_views(id,org_id,workspace_id,clerk_user_id,name,config) VALUES(${id},${org},${a},${clerk},'Audit test','{"platform":"meta_ads","account_id":"act_a","private_notes":"not in audit"}')`;
    await sql`UPDATE creative_views SET name='Renamed',revision=revision+1 WHERE id=${id}`;
    await sql`UPDATE creative_views SET updated_at=now() WHERE id=${id}`;
    const events = await sql<{
      action: string;
      before_state: Record<string, unknown> | null;
      after_state: Record<string, unknown>;
      user_id: string;
    }>`SELECT action,before_state,after_state,user_id FROM audit_events WHERE resource_id=${id} ORDER BY created_at,id`;
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      action: "creative_views.created",
      user_id: owner,
      before_state: null,
      after_state: { name: "Audit test", account_id: "act_a" },
    });
    expect(events[1]).toMatchObject({
      action: "creative_views.updated",
      before_state: { name: "Audit test" },
      after_state: { name: "Renamed", revision: 2 },
    });
    expect(JSON.stringify(events)).not.toContain("not in audit");
  });
  it("keeps separate briefs for an account moved between workspaces", async () => {
    const clerk = "workspace_owner_" + owner;
    await sql`INSERT INTO creative_briefs(org_id,workspace_id,clerk_user_id,platform,account_id,profile) VALUES(${org},${a},${clerk},'meta_ads','act_a','{}'),(${org},${b},${clerk},'meta_ads','act_a','{}')`;
    const briefs =
      await sql`SELECT workspace_id FROM creative_briefs WHERE org_id=${org} AND account_id='act_a'`;
    expect(briefs).toHaveLength(2);
  });
  it("permits admins everywhere and Members only on their grants", async () => {
    expect((await workspaceAccess(sql, org, owner, b)).permission).toBe(
      "write",
    );
    expect((await workspaceAccess(sql, org, member, a)).permission).toBe(
      "read",
    );
    await expect(workspaceAccess(sql, org, member, b)).rejects.toMatchObject({
      code: "WORKSPACE_FORBIDDEN",
    });
    await expect(workspaceAccess(sql, other, owner, a)).rejects.toMatchObject({
      code: "WORKSPACE_FORBIDDEN",
    });
  });
  it("returns only current workspace accounts", async () => {
    const p = await dashboardPrincipal(sql, org, member, a);
    expect(p.accounts).toEqual([{ source: "meta_ads", account_id: "act_a" }]);
    expect(p.permission).toBe("read");
  });
  it("blocks Read only job creation before admission", async () => {
    await expect(
      createJob(sql, await dashboardPrincipal(sql, org, member, a), query),
    ).rejects.toMatchObject({ code: "READ_ONLY" });
    expect(
      await sql`SELECT id FROM data_jobs WHERE org_id=${org}`,
    ).toHaveLength(0);
  });
  it("lets RW Members create jobs and revokes their scheduled access immediately", async () => {
    await sql`UPDATE workspace_memberships SET permission='write' WHERE workspace_id=${a} AND user_id=${member}`;
    const p = await dashboardPrincipal(sql, org, member, a),
      job = await createJob(sql, p, query);
    expect(job.workspace_id).toBe(a);
    expect((await jobPrincipal(sql, job)).accounts).toEqual(p.accounts);
    await sql`UPDATE workspace_memberships SET permission='read' WHERE workspace_id=${a} AND user_id=${member}`;
    await expect(jobPrincipal(sql, job)).rejects.toMatchObject({
      code: "READ_ONLY",
    });
  });
  it("blocks foreign accounts and destinations, even for the same organization owner", async () => {
    const pa = await dashboardPrincipal(sql, org, owner, a),
      pb = await dashboardPrincipal(sql, org, owner, b);
    await expect(createJob(sql, pb, query)).rejects.toMatchObject({
      code: "ACCOUNT_NOT_ALLOWED",
    });
    const [g] = await sql<{
      id: string;
    }>`INSERT INTO data_google_connections(org_id,workspace_id,label,scopes,encrypted_credentials) VALUES(${org},${a},'Google','[]','encrypted') RETURNING id`;
    const d = await createDestination(sql, pa, {
      name: "A",
      google_connection_id: g.id,
      config: {
        type: "google_sheets",
        spreadsheet_id: "workspace_sheet_12345678",
        sheet_name: "Data",
      },
    });
    await expect(readDestination(sql, pb, d.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await listDestinations(sql, pb)).toEqual([]);
    await expect(
      createDestination(sql, pb, {
        name: "B",
        google_connection_id: g.id,
        config: {
          type: "google_sheets",
          spreadsheet_id: "workspace_sheet_12345678",
          sheet_name: "Other",
        },
      }),
    ).rejects.toMatchObject({ code: "GOOGLE_CONNECTION_REQUIRED" });
  });
  it("binds keys to the selected workspace and removes moved accounts", async () => {
    const pa = await dashboardPrincipal(sql, org, owner, a);
    const key = await createKey(sql, pa, {
      name: "Client A",
      accounts: pa.accounts,
      scopes: ["accounts:read", "reports:read"],
    });
    expect((await keyPrincipal(sql, key.id)).workspaceId).toBe(a);
    await expect(
      createDestination(sql, await keyPrincipal(sql, key.id), {}),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await sql`UPDATE workspace_accounts SET workspace_id=${b} WHERE org_id=${org} AND account_id='act_a'`;
    expect((await keyPrincipal(sql, key.id)).accounts).toEqual([]);
    await sql`UPDATE workspace_accounts SET workspace_id=${a} WHERE org_id=${org} AND account_id='act_a'`;
  });
  it("allows Member sync writes and denies them after switching to Read only", async () => {
    await sql`UPDATE workspace_memberships SET permission='write' WHERE workspace_id=${a} AND user_id=${member}`;
    const p = await dashboardPrincipal(sql, org, member, a);
    const [destination] = await sql<{
      id: string;
    }>`UPDATE data_destinations SET verified_at=now() WHERE org_id=${org} AND workspace_id=${a} RETURNING id`;
    const sync = await createSync(sql, p, {
      name: "Member sync",
      destination_id: destination.id,
      query,
      interval_minutes: 1440,
      lookback_days: 7,
      timezone: "UTC",
    });
    await expect(changeSync(sql, p, sync.id, "pause")).resolves.toBeDefined();
    await sql`UPDATE workspace_memberships SET permission='read' WHERE workspace_id=${a} AND user_id=${member}`;
    const read = await dashboardPrincipal(sql, org, member, a);
    await expect(createSync(sql, read, {})).rejects.toMatchObject({
      code: "READ_ONLY",
    });
    await expect(
      changeSync(sql, read, sync.id, "resume"),
    ).rejects.toMatchObject({ code: "READ_ONLY" });
  });
  it("does not restore removed workspace grants when replaying the migration", async () => {
    await sql`DELETE FROM workspace_memberships WHERE workspace_id=${a} AND user_id=${member}`;
    await pool.query(
      await readFile(
        new URL("../../db/drizzle/0046_enterprise_pricing.sql", import.meta.url),
        "utf8",
      ),
    );
    await pool.query(
      await readFile(
        new URL("../../db/drizzle/0091_self_hosted_unlimited.sql", import.meta.url),
        "utf8",
      ),
    );
    expect(
      await sql`SELECT * FROM workspace_memberships WHERE org_id=${org} AND user_id=${member}`,
    ).toEqual([]);
    await sql`INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) VALUES(${org},${a},${member},'read')`;
  });
  it("keeps every workspace available whatever the stored plan", async () => {
    await sql`UPDATE orgs SET plan='team' WHERE id=${org}`;
    expect((await workspaceAccess(sql, org, owner, a)).id).toBe(a);
    expect((await workspaceAccess(sql, org, owner, org)).id).toBe(org);
    await expect(
      sql`SELECT create_client_workspace(${org}::uuid,${owner}::uuid,'Any plan')`,
    ).resolves.toHaveLength(1);
    await sql`UPDATE orgs SET plan='enterprise' WHERE id=${org}`;
    expect((await workspaceAccess(sql, org, owner, a)).id).toBe(a);
  });
  it("allows workspaces beyond the old commercial cap", async () => {
    await sql`INSERT INTO workspaces(org_id,name) SELECT ${org},'Capacity '||n FROM generate_series(1,26) n`;
    const results = await Promise.allSettled(
      Array.from(
        { length: 4 },
        (_, i) =>
          sql`SELECT create_client_workspace(${org}::uuid,${owner}::uuid,${"Race " + i})`,
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(4);
    await sql`UPDATE orgs SET extra_accounts=1 WHERE id=${org}`;
    await expect(
      sql`SELECT create_client_workspace(${org}::uuid,${owner}::uuid,'Extra')`,
    ).resolves.toHaveLength(1);
    const key = await createKey(sql, await dashboardPrincipal(sql, org, owner, a), {
      name: "Unlimited workspace access",
      accounts: [{source:"meta_ads",account_id:"act_a"}],
      scopes: ["accounts:read", "reports:read"],
    });
    expect((await keyPrincipal(sql, key.id)).workspaceId).toBe(a);
    const service = await keyPrincipal(sql, key.id);
    expect((await identityPrincipal(sql, org, service.identityId!)).workspaceId).toBe(a);
    await sql`UPDATE orgs SET plan='team' WHERE id=${org}`;
    expect((await keyPrincipal(sql, key.id)).workspaceId).toBe(a);
    await sql`UPDATE orgs SET plan='enterprise' WHERE id=${org}`;
    await sql`UPDATE workspaces SET archived_at=now() WHERE id=${a}`;
    await expect(keyPrincipal(sql, key.id)).rejects.toMatchObject({code:"WORKSPACE_FORBIDDEN"});
    await sql`UPDATE workspaces SET archived_at=NULL WHERE id=${a}`;
  });
  it("records business changes with actor, scope and before/after", async () => {
    const id = await recordAudit(sql, {
      orgId: org,
      workspaceId: a,
      userId: owner,
      action: "campaign.paused",
      platform: "meta_ads",
      accountId: "act_a",
      resourceId: "campaign_1",
      before: { status: "ACTIVE", access_token: "secret" },
      after: { status: "PAUSED" },
    });
    const [event] = await sql`SELECT * FROM audit_events WHERE id=${id}`;
    expect(event).toMatchObject({
      user_id: owner,
      workspace_id: a,
      account_id: "act_a",
      before_state: { status: "ACTIVE" },
      after_state: { status: "PAUSED" },
    });
  });
});
