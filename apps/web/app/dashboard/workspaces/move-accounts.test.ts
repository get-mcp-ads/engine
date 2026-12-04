import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { moveAccounts } from "./move-accounts";
import { readWorkspaceAccounts } from "./queries";
const url = process.env.DATABASE_URL_TEST;
const local = url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
describe.skipIf(!local)(
  "Workspace account management against PostgreSQL",
  () => {
    const pool = new Pool({ connectionString: url });
    const sql: WorkspaceSql = async <T>(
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
    const org = randomUUID(),
      other = randomUUID(),
      user = randomUUID(),
      target = randomUUID(),
      second = randomUUID();
    const account = (id: string, workspace_id = org) => ({
      platform: "meta_ads",
      account_id: id,
      workspace_id,
    });
    beforeAll(async () => {
      await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'UI test','enterprise'),(${other},'Other','enterprise')`;
      await sql`INSERT INTO users(id,clerk_user_id) VALUES(${user},${"workspace_ui_" + user})`;
      await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${user},'owner')`;
      await sql`INSERT INTO workspaces(id,org_id,name) VALUES(${target},${org},'Target'),(${second},${org},'Second')`;
      await sql`INSERT INTO ad_connections(org_id,platform,status,account_ids,metadata) VALUES
      (${org},'meta_ads','active','["a","b","c","d","e","f","g","h","no_name"]',
      '{"available":[{"id":"a","label":"Atelier France","currency":"EUR"},{"id":"b","label":"Atelier UK","currency":"GBP"}]}'),
      (${other},'meta_ads','active','["a"]','{"available":[{"id":"a","label":"Foreign secret"}]}')`;
    });
    afterAll(async () => {
      await sql`DELETE FROM orgs WHERE id IN (${org},${other})`;
      await sql`DELETE FROM users WHERE id=${user}`;
      await pool.end();
    });
    it("reads real provider names/currencies only from the requested organization and scopes", async () => {
      const rows = await readWorkspaceAccounts(sql, org, [org]);
      expect(rows.find((a) => a.account_id === "a")).toMatchObject({
        name: "Atelier France",
        currency: "EUR",
      });
      expect(rows.find((a) => a.account_id === "no_name")?.name).toBeNull();
      expect(JSON.stringify(rows)).not.toContain("Foreign secret");
      expect(await readWorkspaceAccounts(sql, org, [other])).toEqual([]);
      expect(await readWorkspaceAccounts(sql, org, [])).toEqual([]);
    });
    it("moves a selection and records one before/after event per account", async () => {
      expect(
        await moveAccounts(sql, {
          orgId: org,
          userId: user,
          targetId: target,
          accounts: [account("a"), account("b")],
        }),
      ).toBe(2);
      const events =
        await sql`SELECT account_id,before_state,after_state FROM audit_events WHERE org_id=${org} AND action='account.assigned' ORDER BY account_id`;
      expect(events).toEqual(
        ["a", "b"].map((account_id) => ({
          account_id,
          before_state: { workspace_id: org },
          after_state: { workspace_id: target },
        })),
      );
      expect(
        (await readWorkspaceAccounts(sql, org, [org])).some(
          (a) => a.account_id === "a",
        ),
      ).toBe(false);
      expect(
        (await readWorkspaceAccounts(sql, org, [target])).map((a) => a.name),
      ).toEqual(["Atelier France", "Atelier UK"]);
    });
    it("does not partially move a selection containing a stale, missing or foreign account", async () => {
      for (const bad of [
        account("a"),
        account("missing"),
        account("a", other),
      ]) {
        expect(
          await moveAccounts(sql, {
            orgId: org,
            userId: user,
            targetId: target,
            accounts: [account("c"), bad],
          }),
        ).toBe(0);
        const [row] =
          await sql`SELECT workspace_id FROM workspace_accounts WHERE org_id=${org} AND account_id='c'`;
        expect(row.workspace_id).toBe(org);
      }
    });
    it("refuses an archived or foreign target", async () => {
      await sql`UPDATE workspaces SET archived_at=now() WHERE id=${second}`;
      for (const targetId of [second, other])
        expect(
          await moveAccounts(sql, {
            orgId: org,
            userId: user,
            targetId,
            accounts: [account("d")],
          }),
        ).toBe(0);
      await sql`UPDATE workspaces SET archived_at=NULL WHERE id=${second}`;
    });
    it("allows only one competing move and keeps each batch together", async () => {
      const results = await Promise.all(
        [target, second].map((targetId) =>
          moveAccounts(sql, {
            orgId: org,
            userId: user,
            targetId,
            accounts: [account("e"), account("f")],
          }),
        ),
      );
      expect(results.sort()).toEqual([0, 2]);
      const rows =
        await sql`SELECT workspace_id FROM workspace_accounts WHERE org_id=${org} AND account_id IN ('e','f')`;
      expect(new Set(rows.map((r) => r.workspace_id)).size).toBe(1);
    });
    it("rolls back the move if the audit cannot be written", async () => {
      await expect(
        moveAccounts(sql, {
          orgId: org,
          userId: randomUUID(),
          targetId: target,
          accounts: [account("g"), account("h")],
        }),
      ).rejects.toThrow();
      const rows =
        await sql`SELECT workspace_id FROM workspace_accounts WHERE org_id=${org} AND account_id IN ('g','h')`;
      expect(rows.every((r) => r.workspace_id === org)).toBe(true);
    });
    it("moves an account the target already reaches without a duplicate, and the trigger never re-files a shared account", async () => {
      await sql`INSERT INTO workspace_accounts(org_id,workspace_id,platform,account_id) VALUES(${org},${second},'meta_ads','no_name')`;
      expect(
        await moveAccounts(sql, { orgId: org, userId: user, targetId: second, accounts: [account("no_name")] }),
      ).toBe(1);
      expect(
        (await sql`SELECT workspace_id FROM workspace_accounts WHERE org_id=${org} AND account_id='no_name'`).map((r) => r.workspace_id),
      ).toEqual([second]);
      await sql`INSERT INTO workspace_accounts(org_id,workspace_id,platform,account_id) VALUES(${org},${org},'meta_ads','no_name')`;
      await sql`UPDATE ad_connections SET account_ids=account_ids||'["fresh"]'::jsonb WHERE org_id=${org}`;
      const placed = await sql`SELECT workspace_id,account_id FROM workspace_accounts WHERE org_id=${org} AND account_id IN ('no_name','fresh') ORDER BY account_id,workspace_id`;
      expect(placed.filter((r) => r.account_id === "no_name").map((r) => r.workspace_id).sort()).toEqual([org, second].sort());
      expect(placed.filter((r) => r.account_id === "fresh").map((r) => r.workspace_id)).toEqual([org]);
      await sql`UPDATE ad_connections SET account_ids=account_ids-'no_name' WHERE org_id=${org}`;
      expect(await sql`SELECT 1 FROM workspace_accounts WHERE org_id=${org} AND account_id='no_name'`).toEqual([]);
    });
  },
);
