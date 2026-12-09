import { dataSourceEnabled, requireDataSourceEnabled } from "@get-mcp-ads/data/source-availability";
import { sheetOperation } from "./sheet-exports";
import { alertOperation } from './alerts';
import { z } from "zod";
import {
  DataError,
  grantsFor,
  reportSchema,
  requireAccounts,
  requireScope,
  type DataRow,
  type ReportQuery,
  type ReportResult,
  type Principal,
  type Sql,
} from "@get-mcp-ads/data";
import {
  REPORT_CATALOG,
  catalogResponse,
  validateReportFields,
} from "@get-mcp-ads/data/catalog";
import {
  authenticateKey,
  audit,
  changeKey,
  createKey,
  dashboardPrincipal,
  listKeys,
  requireAdmin,
  requireUserWrite,
  reserveRequest,
  rotateKey,
  updateKeyAccess,
} from "@get-mcp-ads/data/keys";
import { readDashboardToken } from "@get-mcp-ads/data/crypto";
import {
  cancelJob,
  changeSync,
  createDestination,
  createJob,
  createSync,
  listDestinations,
  listJobs,
  listSyncs,
  publicJob,
  readDestination,
  readJob,
  saveReport,
  usage,
  type Job,
} from "@get-mcp-ads/data/store";
import { csvHeader, csvRows } from "@get-mcp-ads/data/format";
import { daysOf } from "@get-mcp-ads/data/policy";
import { googleAccessToken, googleRequest } from "@get-mcp-ads/data/google";
import { processJob, readChunk, readManifest } from "./pipeline";
import { testDestination } from "./destinations";
import { openapi } from "./openapi";
import type { Env, Extractor } from "./types";

function json(
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}
export async function readJson(request: Request): Promise<unknown> {
  const max = 128 * 1024;
  if (Number(request.headers.get("content-length")) > max)
    throw new DataError(
      "PAYLOAD_TOO_LARGE",
      "Request bodies must not exceed 128 KiB.",
      413,
    );
  if (
    !request.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json")
  )
    throw new DataError(
      "JSON_REQUIRED",
      "Use Content-Type: application/json.",
      415,
    );
  const reader = request.body?.getReader();
  if (!reader)
    throw new DataError("JSON_REQUIRED", "Provide a JSON request body.");
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new DataError(
        "PAYLOAD_TOO_LARGE",
        "Request bodies must not exceed 128 KiB.",
        413,
      );
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(all));
  } catch {
    throw new DataError(
      "INVALID_JSON",
      "The request body must contain valid JSON.",
    );
  }
}
async function principalFor(
  request: Request,
  sql: Sql,
  env: Env,
): Promise<Principal> {
  const token = request.headers
    .get("authorization")
    ?.match(/^Bearer (.+)$/i)?.[1];
  if (!token)
    throw new DataError(
      "UNAUTHORIZED",
      "Provide an API key in the Authorization header.",
      401,
    );
  if (token.startsWith("gma_"))
    return authenticateKey(sql, token, request.headers.get("CF-Connecting-IP"));
  const session = env.DATA_INTERNAL_SECRET
    ? await readDashboardToken(token, env.DATA_INTERNAL_SECRET)
    : null;
  if (!session)
    throw new DataError(
      "UNAUTHORIZED",
      "This credential is invalid or expired.",
      401,
    );
  return dashboardPrincipal(sql, session.orgId, session.userId,session.workspaceId);
}
async function page(
  env: Env,
  job: Job,
  cursor: string | null,
  rawLimit: string | null,
) {
  const manifest = await readManifest(env, job),
    limit =
      rawLimit === null
        ? 1000
        : z.coerce.number().int().min(1).max(1000).parse(rawLimit);
  let offset = 0;
  if (cursor) {
    try {
      const parsed = JSON.parse(atob(cursor));
      if (
        parsed[0] !== job.id ||
        !Number.isSafeInteger(parsed[1]) ||
        parsed[1] < 0
      )
        throw new Error();
      offset = parsed[1];
    } catch {
      throw new DataError(
        "INVALID_CURSOR",
        "This cursor does not belong to this extraction.",
      );
    }
  }
  if (offset > manifest.row_count)
    throw new DataError(
      "INVALID_CURSOR",
      "This cursor exceeds the result size.",
    );
  const rows: DataRow[] = [];
  const nativeReports: { date_range: ReportQuery["date_range"]; account_ids: string[]; measurement: ReportResult["metadata"]["measurement"]; totals: Record<string, number | null> | undefined }[] = [];
  let position = 0;
  for (const part of manifest.chunks) {
    if (position + part.rows <= offset) {
      position += part.rows;
      continue;
    }
    const segment = await readChunk(env, part.key);
    if (segment.metadata.measurement) nativeReports.push({ date_range: segment.metadata.date_range, account_ids: segment.metadata.account_ids, measurement: segment.metadata.measurement, totals: segment.metadata.native_totals });
    rows.push(
      ...segment.rows.slice(
        Math.max(0, offset - position),
        Math.max(0, offset - position) + limit - rows.length,
      ),
    );
    position += part.rows;
    if (rows.length >= limit) break;
  }
  const next =
    offset + rows.length < manifest.row_count
      ? btoa(JSON.stringify([job.id, offset + rows.length]))
      : null;
  return {
    schema_version: manifest.schema_version,
    columns: manifest.columns,
    rows,
    metadata: {
      complete: true,
      row_count: manifest.row_count,
      returned_rows: rows.length,
      source: manifest.query.source,
      date_range: manifest.query.date_range,
      extracted_at: manifest.extracted_at,
      warnings: manifest.warnings,
      query: manifest.query,
      ...(["adjust", "appsflyer"].includes(manifest.query.source) ? { native_reports: nativeReports, native_reports_scope: "Segments read for this page; totals retain each native unfiltered segment scope. Never sum ratios or cohort totals across segments." } : {}),
    },
    next_cursor: next,
    export_id: job.id,
  };
}
async function download(env: Env, job: Job, format: string) {
  if (!["csv", "jsonl", "json"].includes(format))
    throw new DataError("INVALID_FORMAT", "Choose csv, jsonl or json.");
  const manifest = await readManifest(env, job),
    encoder = new TextEncoder();
  async function* output() {
    const nativeReports: unknown[] = [];
    if (format === "csv") yield csvHeader(manifest.columns);
    if (format === "json")
      yield '{"schema_version":"1","columns":' +
        JSON.stringify(manifest.columns) +
        ',"rows":[';
    let first = true;
    for (const part of manifest.chunks) {
      const segment = await readChunk(env, part.key);
      if (format === "json" && segment.metadata.measurement) nativeReports.push({ date_range: segment.metadata.date_range, account_ids: segment.metadata.account_ids, measurement: segment.metadata.measurement, totals: segment.metadata.native_totals });
      for (let i = 0; i < segment.rows.length; i += 500) {
        const rows = segment.rows.slice(i, i + 500);
        yield format === "csv"
          ? csvRows(manifest.columns, rows)
          : format === "jsonl"
            ? rows.map((r) => JSON.stringify(r) + "\n").join("")
            : rows
                .map((r) => {
                  const v = (first ? "" : ",") + JSON.stringify(r);
                  first = false;
                  return v;
                })
                .join("");
      }
    }
    if (format === "json")
      yield '],"metadata":' +
        JSON.stringify({
          complete: true,
          row_count: manifest.row_count,
          source: manifest.query.source,
          date_range: manifest.query.date_range,
          extracted_at: manifest.extracted_at,
          warnings: manifest.warnings,
          query: manifest.query,
          ...(["adjust", "appsflyer"].includes(manifest.query.source) ? { native_reports: nativeReports, native_reports_scope: "All native extraction segments, before row filters. Never sum ratios or cohort totals across segments." } : {}),
        }) +
        "}";
  }
  const iterator = output();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type":
        format === "csv"
          ? "text/csv; charset=utf-8"
          : format === "jsonl"
            ? "application/x-ndjson"
            : "application/json",
      "Content-Disposition": `attachment; filename="getmcpads-${job.id}.${format}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
const uuid = (id: string) => z.string().guid().parse(id);
export async function handleDataRequest(
  request: Request,
  env: Env,
  sql: Sql,
  extract?: Extractor,
): Promise<Response> {
  const requestId = crypto.randomUUID();
  try {
    const url = new URL(request.url),
      path = url.pathname.replace(/\/$/, ""),
      method = request.method;
    if (path === "/health" && method === "GET")
      return json({ service: "getmcpads-data", version: "1", status: "ok" });
    if (path === "/v1/openapi.json" && method === "GET")
      return json(openapi(env.DATA_PUBLIC_URL ?? url.origin));
    if (method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: { Allow: "GET, POST, PATCH, DELETE, OPTIONS" },
      });
    const p = await principalFor(request, sql, env);
    if (
      env.DATA_EDGE_LIMIT &&
      !(
        await env.DATA_EDGE_LIMIT.limit({
          key: `${p.orgId}:${p.identityId ?? p.userId}`,
        })
      ).success
    )
      throw new DataError(
        "TOO_MANY_REQUESTS",
        "Slow down status polling and downloads, then retry.",
        429,
        60,
      );
    const polling =
      method === "GET" &&
      /^\/v1\/exports\/[0-9a-f-]+(?:\/(rows|download))?$/.test(path);
    if (!polling && p.keyId) await reserveRequest(sql, p);
    if(path==='/v1/alerts/options'&&method==='GET')return json(await alertOperation(sql,env,p,'get_alert_options',{}));
    if(path==='/v1/alerts'&&method==='GET')return json(await alertOperation(sql,env,p,'list_alerts',{}));
    if(path==='/v1/alerts/prepare'&&method==='POST')return json(await alertOperation(sql,env,p,'prepare_alert',await readJson(request)));
    const alertRoute=path.match(/^\/v1\/alerts\/([0-9a-f-]+)(?:\/(update|start|manage))?$/);
    if(alertRoute && ((!alertRoute[2]&&method==='GET')||(alertRoute[2]&&method==='POST'))){
      const operation=!alertRoute[2]?'open_alert':alertRoute[2]==='start'?'start_alert':alertRoute[2]==='update'?'update_alert':'manage_alert';
      return json(await alertOperation(sql,env,p,operation,{...(!alertRoute[2]?{}:await readJson(request) as Record<string,unknown>),id:alertRoute[1]}));
    }
    if(path==='/v1/sheet-exports/options'&&method==='GET')return json(await sheetOperation(sql,env,p,'get_sheet_export_options',{}));
    if(path==='/v1/sheet-exports'&&method==='GET')return json(await sheetOperation(sql,env,p,'list_sheet_exports',{}));
    if(path==='/v1/sheet-exports/prepare'&&method==='POST')return json(await sheetOperation(sql,env,p,'prepare_sheet_export',await readJson(request)));
    const sheetRoute=path.match(/^\/v1\/sheet-exports\/([0-9a-f-]+)(?:\/(update|start|manage))?$/);
    if(sheetRoute){
      const operation=!sheetRoute[2]?'open_sheet_export':sheetRoute[2]==='update'?'update_sheet_export':sheetRoute[2]==='start'?'start_sheet_export':'manage_sheet_export';
      if((!sheetRoute[2]&&method==='GET')||(sheetRoute[2]&&method==='POST'))return json(await sheetOperation(sql,env,p,operation,{...(!sheetRoute[2]?{}:await readJson(request) as Record<string,unknown>),id:sheetRoute[1]}));
    }
    if (path === "/v1/accounts" && method === "GET") {
      requireScope(p, "accounts:read");
      return json({ accounts: p.accounts.filter(a => dataSourceEnabled(a.source, env)), environment: p.environment });
    }
    if (path === "/v1/sources" && method === "GET") {
      requireScope(p, "catalog:read");
      return json({
        sources: Object.entries(REPORT_CATALOG).filter(([id]) => dataSourceEnabled(id, env)).map(([id, c]) => ({
          id,
          ...c,
          connected: p.accounts.some((a) => a.source === id),
        })),
      });
    }
    if (path.startsWith("/v1/catalog/") && method === "GET") {
      requireScope(p, "catalog:read");
      const catalog = Object.hasOwn(REPORT_CATALOG, path.split("/")[3])
        ? catalogResponse(path.split("/")[3] as keyof typeof REPORT_CATALOG)
        : undefined;
      if (!catalog || !dataSourceEnabled(path.split("/")[3], env))
        throw new DataError(
          "NOT_FOUND",
          "The report source was not found.",
          404,
        );
      return json(catalog);
    }
    if (path === "/v1/usage" && method === "GET")
      return json(await usage(sql, p));
    if (path === "/v1/reports" && method === "GET") {
      requireScope(p, "reports:read");
      const reports = await sql<{
        query: any;
      }>`SELECT id,name,query,version,updated_at FROM data_reports WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 100`;
      return json({
        reports: reports.filter((r) => {
          try {
            requireDataSourceEnabled(r.query.source, env);
            requireAccounts(p, grantsFor(r.query));
            return true;
          } catch {
            return false;
          }
        }),
      });
    }
    if (path === "/v1/reports" && method === "POST") {
      const raw = await readJson(request);
      const query = reportSchema.parse((raw as {query?:unknown})?.query);
      requireDataSourceEnabled(query.source, env);
      validateReportFields(query);
      return json(await saveReport(sql, p, raw), 201);
    }
    if (
      (path === "/v1/exports" || path === "/v1/reports/query") &&
      method === "POST"
    ) {
      const input = z
        .object({
          query: reportSchema,
          destination_id: z.string().guid().optional(),
        })
        .strict();
      const raw = await readJson(request);
      const parsed = path.endsWith("/query")
        ? { query: reportSchema.parse(raw), destination_id: undefined }
        : input.parse(raw);
      requireScope(p, "reports:read");
      requireDataSourceEnabled(parsed.query.source, env);
      validateReportFields(parsed.query);
      let job = await createJob(sql, p, parsed.query, {
        idempotencyKey: request.headers.get("idempotency-key") ?? undefined,
        destinationId: parsed.destination_id,
      });
      if (
        path.endsWith("/query") &&
        daysOf(parsed.query).length * parsed.query.account_ids.length <= 7 &&
        request.headers.get("prefer") !== "respond-async"
      ) {
        const start = Date.now();
        for (
          let i = 0;
          i < job.total_steps + 1 && Date.now() - start < 15000;
          i++
        ) {
          await processJob(sql, env, job.id, extract);
          job = await readJob(sql, p, job.id);
          if (job.state === "succeeded")
            return json(await page(env, job, null, null));
          if (["failed", "blocked", "cancelled"].includes(job.state)) break;
          if (job.state !== "queued") break;
        }
      }
      try {
        await env.DATA_QUEUE.send({ jobId: job.id });
      } catch {
      }
      return json(publicJob(job), 202, {
        Location: `/v1/exports/${job.id}`,
        "Retry-After": "5",
      });
    }
    if (path === "/v1/exports" && method === "GET")
      return json({ exports: await listJobs(sql, p) });
    const exported = path.match(
      /^\/v1\/exports\/([^/]+)(?:\/(rows|download))?$/,
    );
    if (exported) {
      const id = uuid(exported[1]);
      if (method === "DELETE" && !exported[2]) {
        await cancelJob(sql, p, id);
        return json({ id, state: "cancelled" });
      }
      if (method === "GET") {
        const job = await readJob(sql, p, id);
        requireDataSourceEnabled(job.query.source, env);
        if (exported[2] === "rows")
          return json(
            await page(
              env,
              job,
              url.searchParams.get("cursor"),
              url.searchParams.get("limit"),
            ),
          );
        if (exported[2] === "download")
          return await download(
            env,
            job,
            url.searchParams.get("format") ?? "csv",
          );
        return json(publicJob(job));
      }
    }
    if (path === "/v1/destinations" && method === "GET")
      return json({ destinations: await listDestinations(sql, p) });
    if (path === "/v1/destinations" && method === "POST")
      return json(
        await createDestination(sql, p, await readJson(request)),
        201,
      );
    const destinationAction = path.match(
      /^\/v1\/destinations\/([^/]+)\/(test|archive)$/,
    );
    if (destinationAction && method === "POST") {
      requireUserWrite(p);
      const id = uuid(destinationAction[1]),
        destination = await readDestination(sql, p, id);
      if (destinationAction[2] === "test") {
        const result = await testDestination(sql, env, p, destination);
        await sql`UPDATE data_destinations SET verified_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND id=${id}`;
        await audit(sql, p, "destination.verified", id);
        return json({ id, verified: true, ...result });
      }
      await sql`UPDATE data_destinations SET archived_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND id=${id}`;
      await sql`UPDATE data_syncs SET paused_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND destination_id=${id}`;
      await audit(sql, p, "destination.archived", id);
      return json({ id, archived: true });
    }
    if (path === "/v1/syncs" && method === "GET")
      return json({ syncs: await listSyncs(sql, p) });
    if (path === "/v1/syncs" && method === "POST") {
      const raw = await readJson(request);
      const query = reportSchema.parse((raw as any)?.query);
      requireDataSourceEnabled(query.source, env);
      validateReportFields(query);
      return json(await createSync(sql, p, raw), 201);
    }
    const latestSync = path.match(/^\/v1\/syncs\/([^/]+)\/latest$/);
    if (latestSync && method === "GET") {
      requireScope(p, "syncs:read");
      requireScope(p, "exports:read");
      const id = uuid(latestSync[1]);
      const visible = await listSyncs(sql, p);
      if (!visible.some((s) => s.id === id))
        throw new DataError(
          "NOT_FOUND",
          "This synchronization was not found.",
          404,
        );
      const [latest] = await sql<{
        id: string;
      }>`SELECT id FROM data_jobs WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND sync_id=${id} AND state='succeeded' AND expires_at>now() ORDER BY created_at DESC LIMIT 1`;
      if (!latest)
        throw new DataError(
          "SYNC_RESULT_NOT_READY",
          "Run this synchronization successfully before connecting Looker Studio.",
          409,
        );
      const job = await readJob(sql, p, latest.id);
      requireDataSourceEnabled(job.query.source, env);
      const manifest = await readManifest(env, job);
      return json({
        export_id: job.id,
        columns: manifest.columns,
        row_count: manifest.row_count,
        date_range: manifest.query.date_range,
        extracted_at: manifest.extracted_at,
        warnings: manifest.warnings,
      });
    }
    const syncAction = path.match(
      /^\/v1\/syncs\/([^/]+)\/(pause|resume|run|archive)$/,
    );
    if (syncAction && method === "POST")
      return json(
        await changeSync(
          sql,
          p,
          uuid(syncAction[1]),
          syncAction[2] as "pause" | "resume" | "run" | "archive",
        ),
      );
    if (path === "/v1/admin/keys") {
      if (method === "GET") return json({ keys: await listKeys(sql, p) });
      if (method === "POST")
        return json(await createKey(sql, p, await readJson(request)), 201);
    }
    const keyRoute = path.match(/^\/v1\/admin\/keys\/([^/]+)$/);
    if (keyRoute && method === "PATCH")
      return json(
        await updateKeyAccess(sql, p, uuid(keyRoute[1]), await readJson(request)),
      );
    const keyAction = path.match(
      /^\/v1\/admin\/keys\/([^/]+)\/(suspend|resume|revoke|rotate)$/,
    );
    if (keyAction && method === "POST") {
      const id = uuid(keyAction[1]);
      if (keyAction[2] === "rotate") {
        const input = z
          .object({
            overlap_hours: z.number().int().min(0).max(168).default(24),
          })
          .strict()
          .parse(await readJson(request));
        return json(await rotateKey(sql, p, id, input.overlap_hours), 201);
      }
      await changeKey(
        sql,
        p,
        id,
        keyAction[2] as "suspend" | "resume" | "revoke",
      );
      return json({ id, action: keyAction[2] });
    }
    if (path === "/v1/admin/google" && method === "GET") {
      if (!p.userId || p.keyId) requireAdmin(p);
      return json({
        connections:
          await sql`SELECT id,label,scopes,auth_type,created_at,revoked_at FROM data_google_connections WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} ORDER BY created_at DESC`,
      });
    }
    if (path === "/v1/admin/google/sheets" && method === "POST") {
      requireUserWrite(p);
      const input = z
        .object({
          connection_id: z.string().guid(),
          title: z.string().trim().min(1).max(100),
        })
        .strict()
        .parse(await readJson(request));
      const token = await googleAccessToken(sql, env, p, input.connection_id);
      const file = await googleRequest(token, "sheets", "/v4/spreadsheets", {
        method: "POST",
        body: JSON.stringify({
          properties: { title: input.title },
          sheets: [{ properties: { title: "Data" } }],
        }),
      });
      await audit(sql, p, "spreadsheet.created", file.spreadsheetId);
      return json(
        {
          spreadsheet_id: file.spreadsheetId,
          url: file.spreadsheetUrl,
          sheet_name: "Data",
        },
        201,
      );
    }
    const googleRevoke = path.match(/^\/v1\/admin\/google\/([^/]+)\/revoke$/);
    if (googleRevoke && method === "POST") {
      requireUserWrite(p);
      const id = uuid(googleRevoke[1]);
      await sql`WITH revoked AS (
        UPDATE data_google_connections SET revoked_at=now(),encrypted_credentials=''
        WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND id=${id} RETURNING id
      ), stopped AS (
        UPDATE data_sheet_exports SET state=CASE WHEN state='draft' THEN 'draft' ELSE 'paused' END,
          next_run_at=NULL,revision=revision+1,committing_until=NULL,commit_token=NULL,
          error_message='Google connection disconnected. Reconnect Google from the export card, or ask in your conversation.',updated_at=now()
        WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND state<>'archived'
          AND config->>'google_connection_id' IN (SELECT id::text FROM revoked)
        RETURNING id
      ) UPDATE data_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL,finished_at=now()
        WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND sheet_export_id IN (SELECT id FROM stopped)
          AND state IN ('queued','running','blocked')`;
      await sql`UPDATE data_syncs SET paused_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND destination_id IN (SELECT id FROM data_destinations WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND google_connection_id=${id})`;
      await audit(sql, p, "google.revoked", id);
      return json({ id, revoked: true });
    }
    if (path === "/v1/admin/audit" && method === "GET") {
      requireAdmin(p);
      return json({
        events:
          await sql`SELECT action,resource_id,actor,after_state AS details,created_at FROM audit_events WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId??p.orgId} AND created_at>=now()-interval '365 days' ORDER BY created_at DESC LIMIT 100`,
      });
    }
    throw new DataError("NOT_FOUND", "This API route was not found.", 404);
  } catch (error) {
    if (!(error instanceof DataError) && !(error instanceof z.ZodError)) {
      console.error("data.request.failed", {
        request_id: requestId,
        error_type: error instanceof Error ? error.name : "UnknownError",
        frames:
          error instanceof Error
            ? error.stack?.split("\n").slice(1, 6).join("\n")
            : undefined,
      });
    }
    const e =
      error instanceof DataError
        ? error
        : error instanceof z.ZodError
          ? new DataError(
              "INVALID_REQUEST",
              error.issues
                .map((i) => `${i.path.join(".")}: ${i.message}`)
                .join("; ")
                .slice(0, 1500),
              422,
            )
          : new DataError(
              "INTERNAL_ERROR",
              "The request could not be completed. Retry using the same idempotency key.",
              500,
            );
    return json(
      {
        error: {
          code: e.code,
          message: e.message,
          ...(e.details ?? {}),
          request_id: requestId,
        },
      },
      e.status,
      {
        "X-Request-Id": requestId,
        ...(e.retryAfter ? { "Retry-After": String(e.retryAfter) } : {}),
        ...(e.status === 401
          ? { "WWW-Authenticate": 'Bearer realm="getmcpads-data"' }
          : {}),
      },
    );
  }
}
