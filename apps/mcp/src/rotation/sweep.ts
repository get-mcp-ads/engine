import { SELF_HOSTED_PLAN } from "@get-mcp-ads/db/plans";
import { callTool } from "../gateway";
import type { Sql } from "../db";
import type { BoundAccount, Env } from "../types";
import { sweepRotations, type RotationDeps } from "./tools";

export async function sweepWeeklyRotations(sql: Sql, env: Env, now = Date.now()) {
  return sweepRotations(sql, async (s): Promise<RotationDeps | null> => {
    const [org] = await sql`SELECT o.plan::text AS plan, o.created_at::text AS created_at, o.extra_accounts, w.name AS workspace_name
      FROM orgs o JOIN workspaces w ON w.org_id = o.id AND w.id::text = ${String(s.workspace_id)}
      WHERE o.id::text = ${String(s.org_id)} AND w.archived_at IS NULL` as { plan: BoundAccount["plan"]; created_at: string; extra_accounts: number | null; workspace_name: string }[];
    if (!org) return null;
    const workspaceId = String(s.workspace_id);
    const account: BoundAccount = {
      orgId: String(s.org_id), workspaceId, workspaces: [{ id: workspaceId, name: org.workspace_name, permission: "read" }], permission: "read",
      clerkUserId: String(s.created_by), plan: SELF_HOSTED_PLAN, orgCreatedAt: new Date(org.created_at).toISOString(), extraAccounts: Number(org.extra_accounts ?? 0), dev: false,
    };
    return { sql, account, call: (tool, args) => callTool(tool, { ...args, workspace_id: workspaceId }, account, sql, env, undefined, { ui: false }, { systemRead: true }) as never };
  }, now);
}
