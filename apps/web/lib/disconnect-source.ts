import { recordAudit } from "@get-mcp-ads/db/audit";
import { disconnectPlatform } from "@/lib/connections";
import type { PlatformId } from "@/lib/platforms";
import { workspaceSql } from "@/lib/workspace-db";

export async function disconnectSource(
  workspace: { orgId: string; userId: string },
  platform: PlatformId,
  connectionId?: string,
  owner?: string,
): Promise<{ connectionId: string; accounts: number }[]> {
  const removed = await disconnectPlatform(workspace.orgId, platform, connectionId, owner);
  await recordAudit(workspaceSql, { orgId: workspace.orgId, userId: workspace.userId, action: "platform.disconnected", platform, resourceId: connectionId });
  return removed.map((r) => ({ connectionId: r.id, accounts: r.accountIds.length }));
}
