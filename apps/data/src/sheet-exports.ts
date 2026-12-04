import { dataSourceEnabled, requireDataSourceEnabled } from "@get-mcp-ads/data/source-availability";
import { z } from "zod";
import {
  DataError,
  grantsFor,
  requireAccounts,
  type Principal,
  type Sql,
} from "@get-mcp-ads/data";
import {
  sheetConfigSchema,
  sheetToolSchemas,
  resolveSheetQuery,
  nextSheetRun,
  type SheetExport,
  type SheetConfig,
} from "@get-mcp-ads/data/sheets";
import {
  validateReportFields,
  REPORT_CATALOG,
  NATIVE_REPORT_FIELDS,
} from "@get-mcp-ads/data/catalog";
import {
  audit,
  requireWorkspaceWrite,
  identityPrincipal,
  dashboardPrincipal,
} from "@get-mcp-ads/data/keys";
import { sha256 } from "@get-mcp-ads/data/crypto";
import { limitsFor, validateBudget } from "@get-mcp-ads/data/policy";
import {
  createJob,
  createDestination,
  publicJob,
  type Job,
} from "@get-mcp-ads/data/store";
import {
  googleAccessToken,
  googleRequest,
  GOOGLE_SCOPES,
} from "@get-mcp-ads/data/google";
import { testDestination } from "./destinations";
import type { Env } from "./types";
const idSchema = z.string().guid();
const active = (e: SheetExport) => e.state !== "archived";
const TAB_OWNER_KEY = "getmcpads_export";
export function spreadsheetUrl(id: string | null, sheetId?: number | null) {
  return id
    ? `https://docs.google.com/spreadsheets/d/${id}/edit${sheetId == null ? "" : `#gid=${sheetId}`}`
    : null;
}
export function owner(p: Principal) {
  requireWorkspaceWrite(p);
  if (!p.userId || p.keyId)
    throw new DataError(
      "USER_REQUIRED",
      "Use your signed-in workspace account to manage a Google Sheets export.",
      403,
    );
}
function validate(p: Principal, config: SheetConfig, complete = false, env: Pick<Env, "ADS_OPENAI_ENABLED"> = {}) {
  if (
    config.schedule.type === "hourly" &&
    limitsFor(p.plan).intervalMinutes > 60
  )
    throw new DataError(
      "SCHEDULE_LIMIT",
      "Hourly refresh requires Team or Enterprise. This workspace can use daily or weekly refresh. Do not change the requested frequency without approval.",
      422,
    );
  if (config.query) {
    requireDataSourceEnabled(config.query.source, env);
    requireAccounts(p, grantsFor(config.query));
    validateReportFields(config.query);
  }
  if (config.query && config.period)
    validateBudget(p, resolveSheetQuery(config));
  if (complete) {
    if (!config.google_connection_id)
      throw new DataError("GOOGLE_REQUIRED", "Connect Google Sheets first.");
    resolveSheetQuery(config);
    if (config.target.type === "existing" && !config.target.spreadsheet_id)
      throw new DataError("FILE_REQUIRED", "Select your spreadsheet.");
  }
}
export async function readSheetExport(sql: Sql, p: Principal, id: string) {
  const [e] =
    await sql<SheetExport>`SELECT * FROM data_sheet_exports WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${idSchema.parse(id)}`;
  if (!e) throw new DataError("NOT_FOUND", "This export is unavailable.", 404);
  return e;
}
export async function sheetOptions(
  sql: Sql,
  p: Principal,
  options: {
    source?: keyof typeof REPORT_CATALOG;
    include_field_details?: boolean;
  } = {},
  env: Pick<Env, "ADS_OPENAI_ENABLED"> = {},
) {
  if (options.source) requireDataSourceEnabled(options.source, env);
  const catalog = Object.fromEntries(Object.entries(REPORT_CATALOG).filter(([source]) => dataSourceEnabled(source, env)));
  const fields = Object.fromEntries(Object.entries(NATIVE_REPORT_FIELDS).filter(([source]) => dataSourceEnabled(source, env)));
  const connections =
    await sql`SELECT id,label,created_at FROM data_google_connections WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND revoked_at IS NULL AND scopes @> ${JSON.stringify(GOOGLE_SCOPES.sheets)}::jsonb ORDER BY created_at DESC`;
  return {
    read_only: p.permission === "read",
    accounts: p.accounts.filter((a) => Boolean(catalog[a.source])),
    catalog: options.source
      ? { [options.source]: catalog[options.source] ?? null }
      : catalog,
    ...(options.include_field_details
      ? {
          field_details: options.source
            ? { [options.source]: fields[options.source] ?? null }
            : fields,
        }
      : {}),
    connections,
    limits: limitsFor(p.plan),
    next_action:
      "Call prepare_sheet_export directly NOW with the choices already supplied by the user. It displays a compact Get MCP Ads card for destination/refresh choices. Report source, accounts, columns and filters are defined in the conversation and shown read-only in the card; resolve any missing or ambiguous report choices there first. Do not ask the user again for metrics, dates or frequency already specified, and do not use the host's generic questionnaire for destination/refresh settings. Unknown destination, period or Google connection choices may be omitted in the draft. Never omit or approximate an unsupported filter silently; explain the limitation. The card's Start export button confirms the final configuration.",
    workflow: {
      configure:
        "prepare_sheet_export then open_sheet_export: show the compact MCP App to confirm destination and refresh settings. Define report data and filters in conversation; the card does not edit them. Use direct tool calls for App rendering.",
      execute:
        "Get MCP Ads Data backend runs saved exports and refreshes after the conversation closes. No Cowork task, Apps Script or API key is required.",
      periods: ["today", "fixed", "rolling", "since"],
      refresh:
        limitsFor(p.plan).intervalMinutes <= 60
          ? ["once", "hourly", "daily", "weekly"]
          : ["once", "daily", "weekly"],
      aggregation:
        "Include date for daily rows. Omit date to request native totals over the entire selected period, grouped by the remaining dimensions. Filters apply after native aggregation (for example spend >= 200 over all seven days per ad). Do not sum daily reach or average daily ratios.",
      hourly_breakdown:
        "Meta Ads and TikTok Ads support dimensions date + hour and spend, impressions, clicks, ctr, cpc, cpm. Refresh frequency is separate from report granularity. Today follows schedule.timezone; hour is native account time.",
      multiple_sources:
        "Prepare one export per source with distinct tabs. Start the first reviewed export, then use its spreadsheet_url ID and Google connection for the next export’s existing target. Never let two exports overwrite the same tab.",
    },
  };
}
async function view(sql: Sql, env: Env, p: Principal, e: SheetExport) {
  const [destination] = e.destination_id
    ? await sql<{
        config: { sheet_id?: number };
      }>`SELECT config FROM data_destinations WHERE id=${e.destination_id} AND org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId}`
    : [];
  const jobs =
    await sql<Job>`SELECT * FROM data_jobs WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND sheet_export_id=${e.id} ORDER BY created_at DESC LIMIT 25`;
  const options = await sheetOptions(sql, p, {}, env);
  return {
    export: {
      id: e.id,
      revision: e.revision,
      state: e.state,
      config: e.config,
      next_run_at: e.next_run_at,
      error_message: e.error_message,
      spreadsheet_url: spreadsheetUrl(
        e.spreadsheet_id,
        destination?.config.sheet_id,
      ),
      created_at: e.created_at,
      updated_at: e.updated_at,
    },
    jobs: jobs.map(publicJob),
    ...options,
    next_action:
      p.permission === "read"
        ? "This workspace is read only. You may inspect the export and its history. Ask an administrator for Read + Write access to change or run it."
        : e.state === "draft"
          ? "This tool result displays the MCP App for reviewing missing settings. Use open_sheet_export directly to reopen it if needed. Do not replace it with generic host questions about scheduling services. If the direct tool is missing, refresh the Get MCP Ads tool list; text clients can configure the same native backend tools."
          : e.state === "active"
            ? "This export is active. Reply with its clickable spreadsheet_url, selected source, refresh schedule and latest job state; queued is not completed. Do not describe it as a draft or start/create it again. If the original request included other sources, check existing exports and prepare only the remaining requested sources in distinct tabs of this same spreadsheet, keeping the requested period/schedule and Google connection. Each additional export still requires confirmation."
            : "Use this export’s MCP App to review or change settings; the Data backend handles refreshes.",
    connect_url: env.APP_BASE_URL ? `${env.APP_BASE_URL.replace(/\/+$/, "")}/exports/${e.id}/google` : `/exports/${e.id}/google`,
    missing: [
      !e.config.query ? "report" : null,
      !e.config.period ? "period" : null,
      !e.config.google_connection_id ? "google_connection" : null,
      e.config.target.type === "existing" && !e.config.target.spreadsheet_id
        ? "spreadsheet"
        : null,
    ].filter(Boolean),
  };
}
async function enqueue(
  sql: Sql,
  env: Env,
  e: SheetExport,
  requestId: string,
  resume = false,
  at = new Date(),
) {
  if (!e.identity_id || !e.destination_id)
    throw new DataError(
      "EXPORT_NOT_READY",
      "Complete and start this export first.",
      409,
    );
  const p = await identityPrincipal(sql, e.org_id, e.identity_id);
  const [previous] =
    await sql<Job>`SELECT * FROM data_jobs WHERE org_id=${e.org_id} AND idempotency_key=${`${e.identity_id}:sheet:${e.id}:${e.revision}:${requestId}`}`;
  if (previous) {
    requireAccounts(p, grantsFor(previous.query));
    return previous;
  }
  if (resume || e.state === "active") validate(p, e.config, true, env);
  const query = resolveSheetQuery(e.config, at);
  requireDataSourceEnabled(query.source, env);
  validateReportFields(query);
  const next =
    e.state === "paused" && !resume
      ? e.next_run_at
      : nextSheetRun(
          e.config.schedule,
          new Date(Math.max(at.getTime(), Date.now())),
        );
  const job = await createJob(sql, p, query, {
    destinationId: e.destination_id,
    idempotencyKey: `sheet:${e.id}:${e.revision}:${requestId}`,
    sheetExport: { id: e.id, revision: e.revision, nextRun: next, resume },
  });
  try {
    await env.DATA_QUEUE.send({ jobId: job.id });
  } catch {
  }
  return job;
}
async function provision(sql: Sql, env: Env, p: Principal, e: SheetExport) {
  const config = e.config;
  validate(p, config, true, env);
  const token = await googleAccessToken(
    sql,
    env,
    p,
    config.google_connection_id!,
  );
  let spreadsheet = e.spreadsheet_id || config.target.spreadsheet_id;
  if (!spreadsheet) {
    const q = `trashed = false and mimeType = 'application/vnd.google-apps.spreadsheet' and appProperties has { key='getmcpads_export' and value='${e.id}' }`;
    const found = await googleRequest(
      token,
      "drive",
      "/drive/v3/files?q=" +
        encodeURIComponent(q) +
        "&fields=files(id)&pageSize=10",
    );
    spreadsheet = found.files?.[0]?.id;
    if (!spreadsheet) {
      if (e.file_create_attempted_at)
        throw new DataError(
          "GOOGLE_CREATE_UNCERTAIN",
          "Google has not confirmed the file creation yet. Retry shortly to recover it, or select the created file in Google Drive. Another file will not be created automatically.",
          409,
        );
      await sql`UPDATE data_sheet_exports SET file_create_attempted_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${e.id} AND commit_token=${e.commit_token}`;
      try {
        const file = await googleRequest(
          token,
          "drive",
          "/drive/v3/files?fields=id",
          {
            method: "POST",
            body: JSON.stringify({
              name: config.target.title,
              mimeType: "application/vnd.google-apps.spreadsheet",
              appProperties: { getmcpads_export: e.id },
            }),
          },
        );
        spreadsheet = file.id;
      } catch (error) {
        if (
          error instanceof DataError &&
          error.code === "GOOGLE_DESTINATION_ERROR"
        )
          await sql`UPDATE data_sheet_exports SET file_create_attempted_at=NULL WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${e.id} AND commit_token=${e.commit_token}`;
        throw error;
      }
    }
    if (typeof spreadsheet !== "string" || !/^[\w-]{15,200}$/.test(spreadsheet))
      throw new DataError(
        "GOOGLE_CREATE_UNCERTAIN",
        "Google did not confirm the file. Reopen the export to recover it.",
        503,
      );
    await sql`UPDATE data_sheet_exports SET spreadsheet_id=${spreadsheet} WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${e.id} AND commit_token=${e.commit_token}`;
  }
  const base = "/v4/spreadsheets/" + encodeURIComponent(spreadsheet!);
  const target = {
    type: "google_sheets" as const,
    spreadsheet_id: spreadsheet!,
    sheet_name: config.target.sheet_name,
    mode: "replace" as const,
    sheet_id: 0,
  };
  await testDestination(sql, env, p, {
    config: target,
    google_connection_id: config.google_connection_id!,
  } as any);
  const book = await googleRequest(
    token,
    "sheets",
    base + "?fields=sheets(properties,developerMetadata)",
  );
  const stableTabId =
    parseInt(e.id.replaceAll("-", "").slice(0, 8), 16) & 0x7fffffff;
  let sheet = book.sheets?.find(
    (s: any) => s.properties.title === config.target.sheet_name,
  );
  const first = book.sheets?.length === 1 ? book.sheets[0] : undefined;
  if (
    !e.destination_id &&
    config.target.type === "new" &&
    !config.target.spreadsheet_id &&
    first &&
    (!sheet || sheet === first) &&
    !first.developerMetadata?.length &&
    first.properties.sheetType === "GRID"
  ) {
    const file = await googleRequest(
      token,
      "drive",
      `/drive/v3/files/${encodeURIComponent(spreadsheet!)}?fields=appProperties`,
    );
    if (file.appProperties?.getmcpads_export === e.id) {
      const range = "'" + first.properties.title.replaceAll("'", "''") + "'";
      const contents = await googleRequest(
        token,
        "sheets",
        base +
          "/values/" +
          encodeURIComponent(range) +
          "?valueRenderOption=FORMULA",
      );
      if (
        !contents.values?.some((row: unknown[]) =>
          row.some((value) => value !== "" && value != null),
        )
      ) {
        await googleRequest(token, "sheets", base + ":batchUpdate", {
          method: "POST",
          body: JSON.stringify({
            requests: [
              {
                updateSheetProperties: {
                  properties: {
                    sheetId: first.properties.sheetId,
                    title: config.target.sheet_name,
                    index: 0,
                  },
                  fields: "title,index",
                },
              },
              {
                createDeveloperMetadata: {
                  developerMetadata: {
                    metadataKey: TAB_OWNER_KEY,
                    metadataValue: e.id,
                    location: { sheetId: first.properties.sheetId },
                    visibility: "PROJECT",
                  },
                },
              },
            ],
          }),
        });
        sheet = {
          properties: {
            ...first.properties,
            title: config.target.sheet_name,
            index: 0,
          },
          developerMetadata: [
            { metadataKey: TAB_OWNER_KEY, metadataValue: e.id },
          ],
        };
      }
    }
  }
  let tab = sheet?.properties;
  const ownedTab = sheet?.developerMetadata?.some(
    (m: any) => m.metadataKey === TAB_OWNER_KEY && m.metadataValue === e.id,
  );
  if (
    tab &&
    !e.destination_id &&
    tab.sheetId !== stableTabId &&
    !ownedTab &&
    !config.target.replace_existing_tab
  )
    throw new DataError(
      "TAB_CONFIRMATION_REQUIRED",
      "This tab already exists. Choose a new tab or explicitly allow replacing its values.",
      409,
    );
  if (!tab) {
    const result = await googleRequest(token, "sheets", base + ":batchUpdate", {
      method: "POST",
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                sheetId: stableTabId,
                title: config.target.sheet_name,
              },
            },
          },
        ],
      }),
    });
    tab = result.replies[0].addSheet.properties;
  }
  target.sheet_id = tab.sheetId;
  let destinationId = e.destination_id;
  if (destinationId) {
    const [owned] = await sql<{
      config: typeof target;
    }>`SELECT config FROM data_destinations WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${destinationId} AND archived_at IS NULL`;
    if (!owned || owned.config.sheet_id !== tab.sheetId)
      throw new DataError(
        "SHEET_CHANGED",
        "The original data tab was removed or replaced. Select the destination again.",
        409,
      );
  } else {
    const [existing] = await sql<{
      id: string;
    }>`SELECT id FROM data_destinations WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND archived_at IS NULL AND name=${"Sheets export " + e.id} AND config->>'spreadsheet_id'=${spreadsheet} AND config->>'sheet_name'=${target.sheet_name}`;
    if (existing) {
      destinationId = existing.id;
      await sql`UPDATE data_destinations SET config=${JSON.stringify(target)}::jsonb,google_connection_id=${config.google_connection_id} WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${destinationId}`;
    } else {
      try {
        destinationId = (
          await createDestination(sql, p, {
            name: "Sheets export " + e.id,
            google_connection_id: config.google_connection_id,
            config: target,
          })
        ).id;
      } catch (error) {
        if (String(error).includes("duplicate key"))
          throw new DataError(
            "TAB_IN_USE",
            "Another export already owns this data tab. Choose a different tab.",
            409,
          );
        throw error;
      }
    }
    await sql`UPDATE data_sheet_exports SET destination_id=${destinationId},spreadsheet_id=${spreadsheet} WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${e.id} AND commit_token=${e.commit_token}`;
  }
  await sql`UPDATE data_destinations SET verified_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${destinationId}`;
  const current = await dashboardPrincipal(
    sql,
    p.orgId,
    p.userId!,
    p.workspaceId,
  );
  owner(current);
  validate(current, config, true, env);
  const [identity] = await sql<{
    id: string;
  }>`INSERT INTO data_identities(workspace_id,org_id,name,kind,user_id,allowed_accounts,require_admin) VALUES(${p.workspaceId ?? p.orgId},${p.orgId},${"Sheets: " + config.name},'personal',${p.userId},${JSON.stringify(grantsFor(config.query!))}::jsonb,false) RETURNING id`;
  const [updated] =
    await sql<SheetExport>`UPDATE data_sheet_exports SET state='active',identity_id=${identity.id},destination_id=${destinationId},spreadsheet_id=${spreadsheet},committing_until=NULL,commit_token=NULL,error_message=NULL,updated_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${e.id} AND revision=${e.revision} AND commit_token=${e.commit_token} RETURNING *`;
  if (!updated)
    throw new DataError(
      "EXPORT_CHANGED",
      "The export changed while it was being prepared.",
      409,
    );
  return updated;
}
export async function sheetOperation(
  sql: Sql,
  env: Env,
  p: Principal,
  name: string,
  raw: unknown,
): Promise<Record<string, unknown>> {
  if (
    ![
      "get_sheet_export_options",
      "list_sheet_exports",
      "open_sheet_export",
    ].includes(name)
  )
    owner(p);
  const schema = sheetToolSchemas[name as keyof typeof sheetToolSchemas];
  if (!schema)
    throw new DataError("NOT_FOUND", "Unknown Sheets operation.", 404);
  const args: any = schema.parse(raw);
  if (name === "get_sheet_export_options") return sheetOptions(sql, p, args, env);
  if (name === "list_sheet_exports") {
    const exports = await sql<
      SheetExport & {
        job_state: string;
        row_count: number;
        finished_at: string;
        job_error: string;
        sheet_id: number | null;
      }
    >`SELECT e.*,j.state AS job_state,j.row_count,j.finished_at,j.error_message AS job_error,(d.config->>'sheet_id')::int AS sheet_id FROM data_sheet_exports e LEFT JOIN data_jobs j ON j.org_id=e.org_id AND j.id=e.last_job_id LEFT JOIN data_destinations d ON d.id=e.destination_id AND d.org_id=e.org_id AND d.workspace_id=e.workspace_id WHERE e.org_id=${p.orgId} AND e.workspace_id=${p.workspaceId ?? p.orgId} AND e.state<>'archived' ORDER BY e.created_at DESC LIMIT 100`;
    return {
      exports: exports.map((e) => ({
        id: e.id,
        revision: e.revision,
        name: e.config.name,
        state: e.state,
        source: e.config.query?.source,
        schedule: e.config.schedule,
        next_run_at: e.next_run_at,
        last_job_id: e.last_job_id,
        job_state: e.job_state,
        row_count: e.row_count,
        finished_at: e.finished_at,
        error_message: e.error_message || e.job_error,
        spreadsheet_url: spreadsheetUrl(e.spreadsheet_id, e.sheet_id),
      })),
    };
  }
  if (name === "prepare_sheet_export") {
    const config = sheetConfigSchema.parse(args.config);
    validate(p, config, false, env);
    const hash = await sha256(JSON.stringify(config));
    const [e] = await sql<
      SheetExport & { request_hash: string }
    >`INSERT INTO data_sheet_exports(workspace_id,org_id,created_by,request_id,request_hash,config) SELECT ${p.workspaceId ?? p.orgId},${p.orgId},${p.userId},${args.request_id},${hash},${JSON.stringify(config)}::jsonb WHERE (SELECT count(*) FROM data_sheet_exports WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND state='draft')<100 ON CONFLICT(org_id,created_by,request_id) DO UPDATE SET request_id=excluded.request_id RETURNING *`;
    if (!e)
      throw new DataError(
        "DRAFT_LIMIT",
        "Complete or archive an existing draft first.",
        429,
      );
    if (e.workspace_id && e.workspace_id !== (p.workspaceId ?? p.orgId))
      throw new DataError(
        "IDEMPOTENCY_CONFLICT",
        "This request belongs to another workspace.",
        409,
      );
    if (e.request_hash !== hash)
      throw new DataError(
        "IDEMPOTENCY_CONFLICT",
        "Use a new request id for a different export.",
        409,
      );
    await audit(sql, p, "sheet.created", e.id, {
      source: config.query?.source,
      account_id:
        config.query?.account_ids.length === 1
          ? config.query.account_ids[0]
          : undefined,
      after: config,
    });
    return view(sql, env, p, e);
  }
  let e = await readSheetExport(sql, p, args.id);
  if (name === "open_sheet_export") return view(sql, env, p, e);
  if (!active(e) || e.revision !== args.revision)
    throw new DataError(
      "EXPORT_CHANGED",
      "Reopen the export to use its current revision.",
      409,
    );
  if (name === "update_sheet_export") {
    const config = sheetConfigSchema.parse(args.config);
    validate(p, config, false, env);
    const changedFile =
      config.target.type !== e.config.target.type ||
      config.target.spreadsheet_id !== e.config.target.spreadsheet_id;
    const changedTarget =
      changedFile ||
      config.target.sheet_name !== e.config.target.sheet_name ||
      config.google_connection_id !== e.config.google_connection_id;
    const [updated] =
      await sql<SheetExport>`UPDATE data_sheet_exports SET config=${JSON.stringify(config)}::jsonb,revision=revision+1,state=CASE WHEN state='draft' THEN 'draft' ELSE 'paused' END,next_run_at=NULL,last_job_id=NULL,destination_id=CASE WHEN ${changedTarget} THEN NULL ELSE destination_id END,spreadsheet_id=CASE WHEN ${changedFile} THEN NULL ELSE spreadsheet_id END,file_create_attempted_at=CASE WHEN ${changedFile} THEN NULL ELSE file_create_attempted_at END,identity_id=NULL,error_message=NULL,updated_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${e.id} AND revision=${e.revision} AND state<>'archived' AND (committing_until IS NULL OR committing_until<now()) AND NOT EXISTS(SELECT 1 FROM data_jobs WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND sheet_export_id=${e.id} AND state IN ('queued','running')) RETURNING *`;
    if (!updated)
      throw new DataError(
        "EXPORT_BUSY",
        "Wait for the current execution to finish, then reopen the export.",
        409,
      );
    await audit(sql, p, "sheet.updated", e.id, {
      source: e.config.query?.source,
      account_id:
        e.config.query?.account_ids.length === 1
          ? e.config.query.account_ids[0]
          : undefined,
      before: e.config,
      after: config,
    });
    return view(sql, env, p, updated);
  }
  if (name === "start_sheet_export") {
    if (e.state === "active" && e.last_job_id) return view(sql, env, p, e);
    if (!e.identity_id) {
      const lease = crypto.randomUUID();
      let claimed: SheetExport | undefined;
      try {
        [claimed] =
          await sql<SheetExport>`SELECT * FROM data_claim_sheet_export(${p.orgId}::uuid,${e.id}::uuid,${e.revision},${lease}::uuid,${limitsFor(p.plan).syncs})`;
      } catch (error) {
        if (String(error).includes("DATA_SYNC_LIMIT"))
          throw new DataError(
            "SYNC_LIMIT",
            "Your plan has reached its scheduled export limit. Archive an unused export first.",
            422,
          );
        if (String(error).includes("SHEET_EXPORT_BUSY"))
          throw new DataError(
            "EXPORT_BUSY",
            "The export changed or is being prepared. Reopen it shortly.",
            409,
          );
        throw error;
      }
      if (!claimed)
        throw new DataError(
          "EXPORT_BUSY",
          "This export is being prepared. Reopen it shortly.",
          409,
        );
      try {
        e = await provision(sql, env, p, claimed);
      } catch (error) {
        await sql`UPDATE data_sheet_exports SET committing_until=NULL,commit_token=NULL WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${e.id} AND commit_token=${lease}`;
        throw error;
      }
    }
    await enqueue(sql, env, e, "initial", true);
    await audit(sql, p, "sheet.started", e.id, {
      source: e.config.query?.source,
      account_id:
        e.config.query?.account_ids.length === 1
          ? e.config.query.account_ids[0]
          : undefined,
      before: { state: e.state },
      after: { state: "active", config: e.config },
    });
  } else if (name === "manage_sheet_export") {
    if (["pause", "archive"].includes(args.action)) {
      const state = args.action === "archive" ? "archived" : "paused";
      const updated =
        await sql`UPDATE data_sheet_exports SET state=${state},next_run_at=NULL,revision=revision+1,updated_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${e.id} AND revision=${e.revision} AND (committing_until IS NULL OR committing_until<now()) RETURNING id`;
      if (!updated.length)
        throw new DataError(
          "EXPORT_BUSY",
          "The export is being prepared. Reopen it shortly.",
          409,
        );
      await sql`UPDATE data_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL,finished_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND sheet_export_id=${e.id} AND state IN ('queued','running','blocked')`;
      if (state === "archived") {
        if (e.identity_id)
          await sql`UPDATE data_identities SET revoked_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${e.identity_id}`;
        if (e.destination_id)
          await sql`UPDATE data_destinations SET archived_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${e.destination_id} AND name=${"Sheets export " + e.id}`;
      }
    } else
      await enqueue(
        sql,
        env,
        e,
        args.action + ":" + args.request_id,
        args.action === "resume",
      );
    await audit(sql, p, "sheet." + args.action, e.id, {
      source: e.config.query?.source,
      account_id:
        e.config.query?.account_ids.length === 1
          ? e.config.query.account_ids[0]
          : undefined,
      before: { state: e.state },
      after: { action: args.action },
    });
  }
  return view(sql, env, p, await readSheetExport(sql, p, e.id));
}
export async function dispatchSheetExports(sql: Sql, env: Env) {
  const rows =
    await sql<SheetExport>`SELECT * FROM data_sheet_exports e WHERE state='active' AND next_run_at<=now() AND NOT EXISTS(SELECT 1 FROM data_jobs j WHERE j.org_id=e.org_id AND j.sheet_export_id=e.id AND j.state IN ('queued','running')) ORDER BY next_run_at LIMIT 30`;
  for (const e of rows) {
    try {
      await enqueue(
        sql,
        env,
        e,
        "schedule-" + new Date(e.next_run_at!).getTime(),
        false,
        new Date(),
      );
    } catch (error) {
      if (
        error instanceof DataError &&
        error.status < 500 &&
        !["QUEUE_FULL", "SYNC_RUNNING"].includes(error.code)
      )
        await sql`UPDATE data_sheet_exports SET state='paused',next_run_at=NULL,error_message=${error.message} WHERE org_id=${e.org_id} AND id=${e.id} AND revision=${e.revision}`;
    }
  }
}
