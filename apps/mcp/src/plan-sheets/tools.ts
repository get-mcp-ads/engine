import { z } from "zod";
import { builtOnce, zodToJsonSchema } from "../json-schema";
import { ensureClientMemorySchema, reasonInput, type MemoryTarget } from "@get-mcp-ads/db/client-memory";
import {
  PLAN_LINK_LIMITS,
  applyPlanTargets,
  countPlanLinks,
  currentTargetLines,
  findPlanLink,
  planApply,
  readPlanLink,
  removePlanLink,
  savePlanLink,
  type PlanLink,
} from "@get-mcp-ads/db/plan-sheet-links";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { sha256Hex, type Sql } from "../db";
import type { BoundAccount, Env } from "../types";
import { PLATFORM_SPECS } from "../registry";
import { openRequestState, sealRequestState } from "../mrtr";
import { gridPreview } from "../media-plan/grid";
import { MediaError } from "../launcher/errors";
import { memoryActor } from "../client-memory-tools";
import { openPlanSheet, readPlanSheet } from "./read";
import { parsePlan, planFingerprint, planMapping } from "./parse";
import { planLinkView } from "./view";

export const PLAN_SHEET_TOOL_NAMES = ["link_plan_sheet", "unlink_plan_sheet"] as const;
export type PlanSheetToolName = (typeof PLAN_SHEET_TOOL_NAMES)[number];

const reason = z.string().max(600).optional().describe("Why, for the client journal. Required with confirm_token.");
const confirmToken = z.string().max(16_384).optional().describe("Token from the preview, only after the person confirmed it.");

export const planSheetSchemas = {
  link_plan_sheet: z
    .object({
      url: z.string().url().max(4000).describe("Link to the Google Sheet, or to the Excel or CSV file in Google Drive, SharePoint or OneDrive."),
      tab: z.string().trim().min(1).max(200).optional().describe("Tab to read. Default: the first visible tab."),
      mapping: planMapping.optional().describe("How the sheet's columns become targets. Omit it on a first call to get the tabs and the first rows, then propose it."),
      connection_id: z.string().guid().optional().describe("Only when the person names one of several connected Drive or SharePoint accounts."),
      take_over_saved: z.boolean().default(false).describe("Turn targets saved by hand for the same scope and month into the sheet's own. Default false: those lines win and the sheet skips them."),
      reason,
      confirm_token: confirmToken,
    })
    .strict(),
  unlink_plan_sheet: z
    .object({
      id: z.string().guid().describe("Linked sheet ID, from get_client_memory (plan_sheets)."),
      keep_targets: z.boolean().default(false).describe("Keep the sheet's current targets as ordinary lines, editable by hand. Default false: they are removed with the link."),
      reason,
      confirm_token: confirmToken,
    })
    .strict(),
} as const;

const DESCRIPTIONS: Record<PlanSheetToolName, string> = {
  link_plan_sheet:
    "Link a client's media plan kept in a Google Sheet (or an Excel or CSV file in Google Drive, SharePoint or OneDrive) to the shared client memory: its monthly budgets per platform, account or naming group, with their weekly or period split and projected revenue, become the client's dated targets, which budget pacing follows. Get MCP Ads reads the file again every hour and updates those targets when it changed, without the assistant. Without mapping, returns the tabs and first rows so you can propose the column mapping; with mapping, a preview of the targets per scope and month with totals, warnings and errors, and a confirm token. Show the preview, then call again with the same arguments, confirm_token and reason after the person confirms. Targets saved by hand for the same scope and month win unless take_over_saved. Needs Google Drive or SharePoint connected in the workspace.",
  unlink_plan_sheet:
    "Stop refreshing a linked plan sheet. Its targets are removed, or kept as ordinary lines with keep_targets. Without confirm_token, returns a preview and a confirm token; call again with confirm_token and reason after the person confirms.",
};

export const PLAN_SHEET_TOOLS = PLAN_SHEET_TOOL_NAMES.map((name) => ({
  name,
  title: name === "link_plan_sheet" ? "Link a plan sheet" : "Unlink a plan sheet",
  description: DESCRIPTIONS[name],
  get inputSchema() { return builtOnce(this, () => zodToJsonSchema(planSheetSchemas[name], { $refStrategy: "none" }) as Record<string, unknown>); },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
}));

export const isPlanSheetTool = (name: string): name is PlanSheetToolName => (PLAN_SHEET_TOOL_NAMES as readonly string[]).includes(name);

type Result = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
const result = (data: Record<string, unknown>, isError = false): Result => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, ...(isError ? { isError: true } : {}) });
const failure = (code: string, message: string, extra: Record<string, unknown> = {}) => result({ error: { code, message }, ...extra }, true);
const db = (sql: Sql) => sql as unknown as WorkspaceSql;

export type PlanSheetContext = {
  sql: Sql;
  env: Env;
  account: BoundAccount;
  accessible: (scope: { platform: string; account_id: string }) => boolean;
  only?: string;
};

export const PLAN_PLATFORMS: ReadonlySet<string> = new Set(Object.keys(PLATFORM_SPECS));

function targetView(t: { platform: string | null; account_id: string | null; target: MemoryTarget; rows?: number[] }) {
  const { target } = t;
  return {
    scope: t.platform ? "account" : target.platform ? "platform" : "client",
    platform: t.platform ?? target.platform ?? null, account_id: t.account_id,
    metric: target.metric, month: target.month, value: target.value, currency: target.currency ?? null,
    ...(target.group ? { group: target.group } : {}),
    ...(target.phasing ? { periods: target.phasing.map((p) => ({ from: p.from, to: p.to, amount: p.amount })) } : {}),
    ...(t.rows ? { rows: t.rows } : {}),
  };
}

const bound = (a: Record<string, unknown>) => ({ ...a, confirm_token: undefined, reason: undefined });

function readError(error: unknown) {
  if (error instanceof MediaError) {
    const retry = ["SOURCE_RETRY"].includes(error.code);
    return failure(error.code, error.message, retry && error.retryAfter ? { retryAfterSeconds: error.retryAfter } : {});
  }
  throw error;
}

export async function callPlanSheetTool(name: PlanSheetToolName, raw: Record<string, unknown>, ctx: PlanSheetContext): Promise<Result> {
  const { sql, env, account } = ctx;
  if (ctx.only) return failure("SHARED_ENDPOINT_REQUIRED", "A plan sheet covers several platforms: link it from the shared endpoint (/mcp), not a single-source one.");
  if (!(await ensureClientMemorySchema(db(sql)))) return failure("MEMORY_UNAVAILABLE", "Client memory is temporarily unavailable. Nothing was saved; retry shortly.");
  const parsed = planSheetSchemas[name].safeParse(raw);
  if (!parsed.success) return failure("INVALID_REQUEST", parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join(" "));
  const scope = { orgId: account.orgId, workspaceId: account.workspaceId ?? account.orgId };
  const actor = await memoryActor(sql, account);
  if (name === "unlink_plan_sheet") return unlink(parsed.data as z.infer<(typeof planSheetSchemas)["unlink_plan_sheet"]>, ctx, scope, actor);

  const args = parsed.data as z.infer<(typeof planSheetSchemas)["link_plan_sheet"]>;
  const opened = await openPlanSheet(sql, env, account, args.url, args.connection_id).catch((error) => ({ error }));
  if ("error" in opened) return readError(opened.error);
  if ("status" in opened) return result({ linked: false, ...opened, nextAction: opened.status === "connect_required" ? "Give the person connectUrl to connect the source in this workspace, then call link_plan_sheet again." : "Tell the person why the file cannot be read." }, opened.status !== "connect_required");
  const meta = opened.meta;
  let read;
  try {
    read = await readPlanSheet(sql, env, account, meta);
  } catch (error) {
    return readError(error);
  }
  const grid = read.grid!;
  const file = { name: meta.name, kind: meta.kind, provider: meta.provider, version: meta.version, tabs: grid.sheets.map((s) => ({ name: s.name, ...(s.hidden ? { hidden: true } : {}), rows: s.rows, columns: s.cols })) };

  if (!args.mapping) {
    const tab = args.tab ? grid.sheets.find((s) => s.name === args.tab) : grid.sheets.find((s) => !s.hidden) ?? grid.sheets[0];
    if (!tab) return failure("TAB_NOT_FOUND", `No tab named "${args.tab}". Tabs: ${grid.sheets.map((s) => `"${s.name}"`).join(", ")}.`, { file });
    const [preview] = gridPreview({ ...grid, sheets: [tab] }, 80);
    return result({
      status: "mapping_required", file, sheet: preview,
      nextAction: "Propose the mapping from these rows (header_row; platform column and the value of each platform row: a source key, client, or null to skip totals and shares; account_id; periods with their first and last day, or month; amount; revenue; currency). Confirm anything unclear with the person, then call link_plan_sheet again with mapping to preview the targets.",
    });
  }

  const plan = parsePlan(grid, args.mapping, { tab: args.tab, platforms: PLAN_PLATFORMS, allowed: (platform, accountId) => ctx.accessible({ platform, account_id: accountId }) });
  const tab = meta.kind === "csv" ? null : plan.sheet || null;
  const existing = await findPlanLink(db(sql), scope, meta.fileId, tab);
  const current = await currentTargetLines(db(sql), scope);
  const takeOver = new Set(args.take_over_saved ? current.filter((l) => !l.plan_link_id).map((l) => l.id) : []);
  const changes = planApply(current, existing?.id ?? "new", plan.targets, meta.name, takeOver);
  const digest = await sha256Hex(planFingerprint(plan.targets));
  const preview = {
    file: { ...file, sheet: plan.sheet }, layout: plan.layout,
    targets: plan.targets.map(targetView), months: plan.months,
    ...(plan.skipped.length ? { skipped: plan.skipped.slice(0, 50) } : {}),
    warnings: plan.warnings.slice(0, 50), errors: plan.errors.slice(0, 50),
    conflicts: changes.conflicts.map((c) => ({ id: c.id, text: c.text, saved_by: c.owner === "person" ? "a person" : "another linked sheet" })),
    changes: { add: changes.inserts.length, update: changes.updates.length, remove: changes.removes.length, unchanged: changes.unchanged },
    ...(existing ? { replaces_link: existing.id } : {}),
    refresh: `Read again every ${PLAN_LINK_LIMITS.refreshMinutes} minutes; targets are rewritten only when the file changed.`,
  };
  if (plan.errors.length) {
    const [sheet] = gridPreview({ ...grid, sheets: grid.sheets.filter((s) => s.name === plan.sheet) }, 60);
    return result({ preview: true, ...preview, ...(sheet ? { sheet } : {}), nextAction: "Fix the mapping (or ask the person to fix the sheet) and preview again. Nothing was saved." }, true);
  }

  const sealedArgs = bound(args as Record<string, unknown>);
  if (!args.confirm_token) {
    if (!existing && (await countPlanLinks(db(sql), scope)) >= PLAN_LINK_LIMITS.perWorkspace)
      return failure("PLAN_LINK_LIMIT", `This workspace already has ${PLAN_LINK_LIMITS.perWorkspace} linked plan sheets. Unlink one first.`);
    const token = await sealRequestState(env, account, "link_plan_sheet", sealedArgs, { fileId: meta.fileId, digest });
    return result({
      preview: true, ...preview, confirmToken: token, expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      nextAction: "Show the targets per month with their totals, the warnings and any conflicts, then, only after the person confirms, call link_plan_sheet again with the same arguments, confirm_token and reason.",
    });
  }

  const state = await openRequestState(env, account, "link_plan_sheet", sealedArgs, args.confirm_token);
  if (!state) return failure("PREVIEW_EXPIRED", "This preview expired or the arguments changed. Preview again before confirming. Nothing was saved.");
  const sealed = state.data as { fileId?: string; digest?: string } | null;
  if (sealed?.fileId !== meta.fileId || sealed?.digest !== digest) return failure("SHEET_CHANGED", "The sheet changed since the preview. Preview again and show the new targets before confirming. Nothing was saved.");
  const why = reasonInput.safeParse(args.reason ?? "");
  if (!why.success) return failure("REASON_REQUIRED", "Pass reason: why this plan is linked. It goes to the client journal. Nothing was saved.");
  if (!existing && (await countPlanLinks(db(sql), scope)) >= PLAN_LINK_LIMITS.perWorkspace)
    return failure("PLAN_LINK_LIMIT", `This workspace already has ${PLAN_LINK_LIMITS.perWorkspace} linked plan sheets. Unlink one first.`);

  const link = await savePlanLink(db(sql), actor, {
    provider: meta.provider, connectionId: meta.connectionId, url: args.url, fileId: meta.fileId, namespace: meta.namespace ?? null, resourceKey: meta.resourceKey ?? null,
    fileName: meta.name, tab, mapping: args.mapping as unknown as Record<string, unknown>,
  });
  const months = [...new Set(plan.targets.map((t) => t.target.month))].sort().join(", ");
  const applied = await applyPlanTargets(db(sql), link, plan.targets, {
    version: meta.version, digest, warnings: plan.warnings, takeOver,
    journal: { action: "link_plan_sheet", summary: `Linked plan sheet "${meta.name}"${plan.sheet ? ` (${plan.sheet})` : ""}: ${plan.targets.length} target${plan.targets.length === 1 ? "" : "s"} for ${months}`, reason: why.data, actor: actor.author, actorUserId: actor.userId, clientLabel: actor.clientLabel },
  });
  const saved = (await readPlanLink(db(sql), scope, link.id)) ?? link;
  return result({
    linked: true, link: planLinkView(saved),
    written: { added: applied.inserted, updated: applied.updated, removed: applied.removed, unchanged: applied.unchanged },
    ...(applied.conflicts.length ? { not_written: applied.conflicts.map((c) => ({ id: c.id, text: c.text })) } : {}),
    next: "Tell the person the plan is linked: budget pacing now follows it, and edits to the sheet are picked up within the hour. To change a target, edit the sheet.",
  });
}

async function unlink(args: z.infer<(typeof planSheetSchemas)["unlink_plan_sheet"]>, ctx: PlanSheetContext, scope: { orgId: string; workspaceId: string }, actor: Awaited<ReturnType<typeof memoryActor>>): Promise<Result> {
  const { sql, env, account } = ctx;
  const link = await readPlanLink(db(sql), scope, args.id);
  if (!link) return failure("NOT_FOUND", "No linked plan sheet with this ID in this workspace. Read get_client_memory for current IDs.");
  const sealedArgs = bound(args as Record<string, unknown>);
  if (!args.confirm_token) {
    const token = await sealRequestState(env, account, "unlink_plan_sheet", sealedArgs, { id: link.id });
    return result({
      preview: true, link: planLinkView(link),
      effect: args.keep_targets ? `Its ${link.targets} target${link.targets === 1 ? "" : "s"} stay as ordinary lines, editable by hand; the sheet is no longer read.` : `Its ${link.targets} target${link.targets === 1 ? "" : "s"} are removed from the client memory; pacing falls back to the other targets.`,
      confirmToken: token, expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      nextAction: "Show this to the person and, only after they confirm, call unlink_plan_sheet again with the same arguments, confirm_token and reason.",
    });
  }
  const state = await openRequestState(env, account, "unlink_plan_sheet", sealedArgs, args.confirm_token);
  if (!state) return failure("PREVIEW_EXPIRED", "This preview expired or the arguments changed. Preview again before confirming. Nothing was changed.");
  const why = reasonInput.safeParse(args.reason ?? "");
  if (!why.success) return failure("REASON_REQUIRED", "Pass reason: why this plan sheet is unlinked. It goes to the client journal. Nothing was changed.");
  const done = await removePlanLink(db(sql), scope, link.id, {
    keepTargets: args.keep_targets,
    journal: { summary: `Unlinked plan sheet "${link.file_name ?? link.url}": ${link.targets} target${link.targets === 1 ? "" : "s"} ${args.keep_targets ? "kept as ordinary lines" : "removed"}`, reason: why.data, actor: actor.author, actorUserId: actor.userId, clientLabel: actor.clientLabel },
  });
  if (!done.removed) return failure("NOT_FOUND", "This plan sheet was unlinked meanwhile.");
  return result({ unlinked: true, id: link.id, targets: done.targets, kept: args.keep_targets, next: "Tell the person the sheet is no longer read." });
}

