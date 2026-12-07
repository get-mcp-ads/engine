import { listPlanLinks, type PlanLink } from "@get-mcp-ads/db/plan-sheet-links";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";

export function planLinkView(link: PlanLink) {
  return {
    id: link.id, file: link.file_name, url: link.url, tab: link.tab, provider: link.provider,
    status: link.status, ...(link.error_code ? { error: { code: link.error_code, message: link.error_message } } : {}),
    targets: link.targets, ...(link.warnings.length ? { warnings: link.warnings.slice(0, 5), ...(link.warnings.length > 5 ? { more_warnings: link.warnings.length - 5 } : {}) } : {}),
    last_checked_at: link.last_checked_at, last_changed_at: link.last_changed_at, next_check_at: link.next_check_at, linked_by: link.created_by,
  };
}

export async function planLinksOf(sql: WorkspaceSql, orgId: string, workspaceIds: string[]): Promise<PlanLink[]> {
  if (!workspaceIds.length) return [];
  try {
    return await listPlanLinks(sql, { orgId, workspaceIds });
  } catch {
    return [];
  }
}
