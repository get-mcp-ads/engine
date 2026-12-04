import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";

export type AccountMove = {
  platform: string;
  account_id: string;
  workspace_id: string;
};

export async function moveAccounts(
  sql: WorkspaceSql,
  input: {
    orgId: string;
    userId: string;
    targetId: string;
    accounts: AccountMove[];
  },
): Promise<number> {
  const [result] = await sql<{ moved: number }>`
    WITH target AS MATERIALIZED (
      SELECT id FROM workspaces WHERE org_id=${input.orgId} AND id=${input.targetId}
        AND archived_at IS NULL FOR SHARE
    ), requested AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(input.accounts)}::jsonb)
        AS r(platform text,account_id text,workspace_id uuid)
    ), current_accounts AS MATERIALIZED (
      SELECT a.* FROM workspace_accounts a JOIN requested r
        ON r.platform=a.platform AND r.account_id=a.account_id AND r.workspace_id=a.workspace_id
      WHERE a.org_id=${input.orgId} AND a.workspace_id<>${input.targetId}::uuid
      ORDER BY a.platform,a.account_id FOR UPDATE OF a
    ), moved AS (
      DELETE FROM workspace_accounts a
      USING current_accounts old,target
      WHERE a.org_id=old.org_id AND a.workspace_id=old.workspace_id AND a.platform=old.platform AND a.account_id=old.account_id
        AND (SELECT count(*) FROM current_accounts)=${input.accounts.length}
      RETURNING a.platform,a.account_id,old.workspace_id AS previous_workspace_id
    ), placed AS (
      INSERT INTO workspace_accounts(org_id,workspace_id,platform,account_id)
      SELECT ${input.orgId}::uuid,target.id,m.platform,m.account_id FROM moved m,target
      ON CONFLICT DO NOTHING
    ), logged AS (
      INSERT INTO audit_events(org_id,workspace_id,user_id,actor,action,platform,account_id,before_state,after_state)
      SELECT ${input.orgId}::uuid,${input.targetId}::uuid,${input.userId}::uuid,${input.userId},
        'account.assigned',platform,account_id,
        jsonb_build_object('workspace_id',previous_workspace_id),
        jsonb_build_object('workspace_id',${input.targetId}::uuid)
      FROM moved RETURNING id
    ) SELECT count(*)::int AS moved FROM logged
  `;
  return result.moved;
}
