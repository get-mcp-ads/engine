import { ensureClientMemorySchema, normalizeAccount } from "@get-mcp-ads/db/client-memory";
import { applyPlanTargets, claimDuePlanLink, recordPlanCheck, recordPlanFailure, type PlanLink } from "@get-mcp-ads/db/plan-sheet-links";
import { workspaceAccounts, type WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { sha256Hex, type Sql } from "../db";
import type { Env } from "../types";
import { MediaError } from "../launcher/errors";
import type { Grid } from "../media-plan/grid";
import { readPlanSheet } from "./read";
import { parsePlan, planFingerprint, planMapping } from "./parse";
import { PLAN_PLATFORMS } from "./tools";

export type SheetReader = (link: PlanLink, knownVersion: string | null) => Promise<{ version: string; name: string; grid: Grid | null }>;
export type SweepResult = { checked: number; changed: number; unchanged: number; failed: number };

const PASS_MS = 60_000;
const MAX_LINKS = 20;
const db = (sql: Sql) => sql as unknown as WorkspaceSql;

function defaultReader(sql: Sql, env: Env): SheetReader {
  return async (link, knownVersion) => {
    const read = await readPlanSheet(sql, env, { orgId: link.org_id, workspaceId: link.workspace_id },
      { provider: link.provider, connectionId: link.connection_id, fileId: link.file_id, ...(link.namespace ? { namespace: link.namespace } : {}), ...(link.resource_key ? { resourceKey: link.resource_key } : {}) },
      { knownVersion });
    return { version: read.meta.version, name: read.meta.name, grid: read.grid };
  };
}

export async function refreshPlanLink(sql: Sql, link: PlanLink & { lease_until?: string | null }, reader: SheetReader): Promise<"changed" | "unchanged" | "failed"> {
  const lease = link.lease_until ?? null;
  const fail = async (code: string, message: string, retryMinutes?: number) => {
    await recordPlanFailure(db(sql), link.id, { code, message, lease, ...(retryMinutes ? { retryMinutes } : {}) });
    return "failed" as const;
  };
  const mapping = planMapping.safeParse(link.mapping);
  if (!mapping.success) return fail("MAPPING_INVALID", "The saved mapping is no longer valid. Link the sheet again with a new mapping.", 1440);
  let read;
  try {
    read = await reader(link, link.status === "ok" ? link.version : null);
  } catch (error) {
    if (error instanceof MediaError) return fail(error.code, error.message, error.code === "SOURCE_RETRY" ? 15 : undefined);
    console.warn("[plan-sheets] read failed", error instanceof Error ? error.name : "error");
    return fail("READ_FAILED", "The sheet could not be read this time. The previous targets are kept.", 15);
  }
  if (!read.grid) {
    await recordPlanCheck(db(sql), link.id, { version: read.version, lease });
    return "unchanged";
  }
  const selected = new Set((await workspaceAccounts(db(sql), link.org_id, link.workspace_id)).map((a) => `${a.platform}|${normalizeAccount(a.platform, a.account_id)}`));
  const parsed = parsePlan(read.grid, mapping.data, { tab: link.tab, platforms: PLAN_PLATFORMS, allowed: (platform, accountId) => selected.has(`${platform}|${normalizeAccount(platform, accountId)}`) });
  if (parsed.errors.length) return fail("SHEET_INVALID", `The sheet no longer matches its mapping, so the previous targets are kept: ${parsed.errors.slice(0, 3).join(" ")}`);
  const digest = await sha256Hex(planFingerprint(parsed.targets));
  if (digest === link.digest) {
    await recordPlanCheck(db(sql), link.id, { version: read.version, lease });
    return "unchanged";
  }
  const months = [...new Set(parsed.targets.map((t) => t.target.month))].sort().join(", ");
  const applied = await applyPlanTargets(db(sql), link, parsed.targets, {
    version: read.version, digest, warnings: parsed.warnings, lease,
    journal: { action: "refresh_plan_sheet", summary: `Plan sheet "${read.name}" changed: ${parsed.targets.length} target${parsed.targets.length === 1 ? "" : "s"} for ${months}`, reason: "The linked plan sheet was edited.", actor: "Plan sheet refresh" },
  });
  return applied.applied ? "changed" : "unchanged";
}

export async function sweepPlanSheets(sql: Sql, env: Env, options: { now?: () => Date; reader?: SheetReader; passMs?: number; max?: number } = {}): Promise<SweepResult> {
  const out: SweepResult = { checked: 0, changed: 0, unchanged: 0, failed: 0 };
  if (!(await ensureClientMemorySchema(db(sql)))) return out;
  const now = options.now ?? (() => new Date());
  const reader = options.reader ?? defaultReader(sql, env);
  const deadline = now().getTime() + (options.passMs ?? PASS_MS);
  for (let i = 0; i < (options.max ?? MAX_LINKS) && now().getTime() < deadline; i++) {
    const link = await claimDuePlanLink(db(sql), now());
    if (!link) break;
    out.checked++;
    try {
      out[await refreshPlanLink(sql, link, reader)]++;
    } catch (error) {
      out.failed++;
      console.error("[plan-sheets] refresh failed", error instanceof Error ? error.message : "error");
      await recordPlanFailure(db(sql), link.id, { code: "REFRESH_FAILED", message: "The refresh failed. The previous targets are kept.", retryMinutes: 15, lease: link.lease_until }).catch(() => undefined);
    }
  }
  return out;
}
