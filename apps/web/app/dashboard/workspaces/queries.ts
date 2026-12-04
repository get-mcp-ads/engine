import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import type { WorkspaceAccount } from "./model";

export async function readWorkspaceAccounts(
  sql: WorkspaceSql,
  orgId: string,
  workspaceIds: string[],
): Promise<WorkspaceAccount[]> {
  if (!workspaceIds.length) return [];
  return sql<WorkspaceAccount>`
      SELECT a.platform,a.account_id,a.workspace_id,
        nullif(trim(label.value->>'label'),'') AS name,label.value->>'currency' AS currency
      FROM workspace_accounts a
      LEFT JOIN ad_connections c ON c.org_id=a.org_id AND c.platform::text=a.platform AND c.account_ids ? a.account_id
      LEFT JOIN LATERAL (
        SELECT value FROM jsonb_array_elements(coalesce(c.metadata->'available','[]'::jsonb))
        WHERE value->>'id'=a.account_id LIMIT 1
      ) label ON true
      WHERE a.org_id=${orgId}
        AND a.workspace_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(workspaceIds)}::jsonb)::uuid)
      ORDER BY lower(coalesce(label.value->>'label',a.account_id)),a.platform,a.account_id
    `;
}
