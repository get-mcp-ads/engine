import {
  DataError,
  type Column,
  type Principal,
  type ReportQuery,
  type ReportResult,
  type Sql,
} from "@get-mcp-ads/data";
import { requireDataSourceEnabled } from "@get-mcp-ads/data/source-availability";
import { demoReport, requireComplete } from "@get-mcp-ads/data/format";
import { validateReportFields } from "@get-mcp-ads/data/catalog";
import { audit, monthPeriod } from "@get-mcp-ads/data/keys";
import {
  createJob,
  jobPrincipal,
  MAX_SEGMENT_ATTEMPTS,
  readDestination,
  type Job,
} from "@get-mcp-ads/data/store";
import {
  segmentDates,
  limitsFor,
  validateBudget,
} from "@get-mcp-ads/data/policy";
import { extractFromGateway } from "./extract";
import { dispatchSheetExports } from "./sheet-exports";
import { deliverDestination } from "./destinations";
import type { Env, Extractor, Manifest } from "./types";

export async function processJob(
  sql: Sql,
  env: Env,
  id: string,
  extract: Extractor = extractFromGateway,
): Promise<void> {
  const [initial] = await sql<Job>`SELECT * FROM data_jobs WHERE id=${id}`;
  if (!initial || !["queued", "running"].includes(initial.state)) return;
  let job: Job | undefined;
  let principal: Principal | undefined;
  try {
    principal = await jobPrincipal(sql, initial);
    const limits = limitsFor(principal.plan);
    validateBudget(principal, initial.query);
    requireDataSourceEnabled(initial.query.source, env);
    validateReportFields(initial.query);
    if (new Date(initial.expires_at).getTime() <= Date.now())
      throw new DataError(
        "RESULT_EXPIRED",
        "This extraction expired before it finished.",
        410,
      );
    [job] =
      await sql<Job>`SELECT * FROM data_claim_job(${id}::uuid,${limits.concurrent},${principal.maxConcurrent})`;
    if (!job) return;
    const days = segmentDates(job.query);
    if (job.checkpoint < job.total_steps) {
      const date = days[job.checkpoint % days.length],
        accountId =
          job.query.account_ids[Math.floor(job.checkpoint / days.length)];
      const result =
        principal.environment === "test"
          ? demoReport(job.query, accountId, date)
          : await extract(sql, env, principal, job.query, accountId, date, job);
      requireComplete(result);
      await jobPrincipal(sql, job); // Re-read grants after the provider request.
      const encoded = JSON.stringify(result);
      if (new TextEncoder().encode(encoded).byteLength > 8 * 1024 * 1024)
        throw new DataError(
          "SEGMENT_TOO_LARGE",
          "One report segment exceeds the result size limit. Select fewer dimensions or fields.",
          422,
        );
      const objectKey = `${job.org_id}/${job.id}/chunks/${job.checkpoint}-${job.lease_token}.json`;
      await env.DATA_RESULTS.put(objectKey, encoded, {
        httpMetadata: { contentType: "application/json" },
        customMetadata: { expires_at: new Date(job.expires_at).toISOString() },
      });
      const [saved] = await sql<{
        committed: boolean;
      }>`SELECT data_commit_chunk(${job.org_id}::uuid,${job.id}::uuid,${job.lease_token}::uuid,${job.checkpoint},${objectKey},${result.rows.length},${JSON.stringify(result.columns)}::jsonb,${JSON.stringify(result.metadata.warnings)}::jsonb,${monthPeriod(principal)},${limits.rowsPerMonth},${principal.rowsPerMonth}) committed`;
      if (!saved.committed) return;
      await sql`UPDATE data_jobs SET state='queued',lease_token=NULL,lease_until=NULL,next_attempt_at=now(),dispatched_at=NULL,attempts=0,error_code=NULL,error_message=NULL,error_details=NULL
        WHERE id=${job.id} AND state='running' AND lease_token=${job.lease_token}`;
      try {
        await env.DATA_QUEUE.send({ jobId: job.id });
      } catch {
      }
      return;
    }
    const chunks = await sql<{
      object_key: string;
      row_count: number;
      columns: Column[];
      warnings: string[];
    }>`SELECT object_key,row_count,columns,warnings FROM data_chunks WHERE org_id=${job.org_id} AND job_id=${job.id} ORDER BY step`;
    if (chunks.length !== job.total_steps)
      throw new DataError(
        "INCOMPLETE_EXTRACTION",
        "Not all extraction segments have completed.",
        409,
      );
    const columns = chunks[0]?.columns ?? [];
    if (
      chunks.some((c) => JSON.stringify(c.columns) !== JSON.stringify(columns))
    )
      throw new DataError(
        "SCHEMA_CHANGED",
        "The source schema changed during extraction. Create a new report.",
        422,
      );
    const manifest: Manifest = {
      schema_version: "1",
      columns,
      chunks: chunks.map((c) => ({
        key: c.object_key,
        rows: Number(c.row_count),
      })),
      query: job.query,
      row_count: chunks.reduce((sum, c) => sum + Number(c.row_count), 0),
      warnings: [...new Set(chunks.flatMap((c) => c.warnings))],
      extracted_at: new Date().toISOString(),
      expires_at: new Date(job.expires_at).toISOString(),
    };
    const manifestKey = `${job.org_id}/${job.id}/manifest-${job.lease_token}.json`;
    await env.DATA_RESULTS.put(manifestKey, JSON.stringify(manifest), {
      httpMetadata: { contentType: "application/json" },
    });
    await jobPrincipal(sql, job);
    if (job.destination_id && job.delivery_state !== "succeeded") {
      const destination = await readDestination(
        sql,
        principal,
        job.destination_id,
      );
      await sql`UPDATE data_jobs SET delivery_state='running',lease_until=now()+interval '10 minutes' WHERE id=${job.id} AND state='running' AND lease_token=${job.lease_token}`;
      await deliverDestination(sql, env, principal, job, destination, manifest);
      await jobPrincipal(sql, job);
    }
    const completed =
      await sql`UPDATE data_jobs SET state='succeeded',result_key=${manifestKey},warnings=${JSON.stringify(manifest.warnings)}::jsonb,
      delivery_state=CASE WHEN destination_id IS NULL THEN 'none' ELSE 'succeeded' END,finished_at=now(),lease_token=NULL,lease_until=NULL,error_code=NULL,error_message=NULL,error_details=NULL
      WHERE id=${job.id} AND state='running' AND lease_token=${job.lease_token} RETURNING id`;
    if (completed.length)
      await audit(sql, principal, "export.succeeded", job.id, {
        source: job.query.source,
        account_id:
          job.query.account_ids.length === 1
            ? job.query.account_ids[0]
            : undefined,
        after: {
          query: job.query,
          destination_id: job.destination_id,
          destination_platform: job.sheet_export_id
            ? "google_sheets"
            : undefined,
          delivered: Boolean(job.destination_id),
        },
      });
  } catch (error) {
    const e =
      error instanceof DataError
        ? error
        : String(error).includes("DATA_ROW_LIMIT")
          ? new DataError(
              "ROW_LIMIT",
              "The Data row allowance was reached. Check your usage limits.",
              429,
            )
          : new DataError(
              "EXTRACTION_FAILED",
              "Extraction was interrupted. The last complete destination is preserved.",
              503,
            );
    const attempts = job?.attempts ?? initial.attempts;
    const awaitingProvider = [
      "BIGQUERY_PENDING",
      "DELIVERY_CONTINUE",
      "SOURCE_REPORT_PENDING",
    ].includes(e.code);
    const retry =
      awaitingProvider ||
      ((e.status >= 500 || e.code === "SOURCE_RATE_LIMITED") &&
        attempts < MAX_SEGMENT_ATTEMPTS);
    const state = retry
      ? "queued"
      : [401, 403, 429].includes(e.status)
        ? "blocked"
        : "failed";
    const delay =
      e.retryAfter ?? Math.min(3600, 30 * 2 ** Math.min(attempts, 7));
    const settled =
      await sql`UPDATE data_jobs SET state=${state},error_code=${e.code},error_message=${e.message},
      error_details=${e.details ? JSON.stringify({ ...e.details, code: e.code }) : null}::jsonb,lease_token=NULL,lease_until=NULL,dispatched_at=NULL,
      attempts=CASE WHEN ${awaitingProvider} THEN GREATEST(attempts-1,0) ELSE attempts END,
      next_attempt_at=now()+${delay}*interval '1 second',finished_at=CASE WHEN ${retry} THEN NULL ELSE now() END
      WHERE id=${id} AND state IN ('queued','running') AND (${job?.lease_token ?? null}::uuid IS NULL OR lease_token=${job?.lease_token ?? null}::uuid) RETURNING id`;
    if (!retry && settled.length)
      await audit(
        sql,
        principal ?? {
          orgId: initial.org_id,
          workspaceId: initial.workspace_id,
          identityId: initial.identity_id,
          keyId: initial.key_id ?? undefined,
        },
        `export.${state}`,
        id,
        {
          source: initial.query.source,
          account_id:
            initial.query.account_ids.length === 1
              ? initial.query.account_ids[0]
              : undefined,
          outcome: state,
          after: {
            query: initial.query,
            destination_id: initial.destination_id,
            error_code: e.code,
          },
        },
      );
    if (!retry && job?.sheet_export_id)
      await sql`UPDATE data_sheet_exports SET state='paused',next_run_at=NULL,error_message=${e.message},updated_at=now() WHERE org_id=${job.org_id} AND id=${job.sheet_export_id} AND revision=${job.sheet_revision} AND state='active' AND last_job_id=${job.id}`;
  }
}

function rollingQuery(
  query: ReportQuery,
  lookback: number,
  timezone: string,
): ReportQuery {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  const midnight = Date.parse(
    `${parts.year}-${parts.month}-${parts.day}T00:00:00Z`,
  );
  return {
    ...query,
    date_range: {
      start: new Date(midnight - lookback * 86400000)
        .toISOString()
        .slice(0, 10),
      end: new Date(midnight - 86400000).toISOString().slice(0, 10),
    },
  };
}
export async function dispatch(sql: Sql, env: Env): Promise<void> {
  await cleanup(sql, env);
  await dispatchSheetExports(sql, env);
  const syncs = await sql<{
    id: string;
    org_id: string;
    identity_id: string;
    key_id: string | null;
    destination_id: string;
    query: ReportQuery;
    lookback_days: number;
    timezone: string;
    interval_minutes: number;
    next_run_at: string;
  }>`SELECT * FROM data_syncs s
    WHERE paused_at IS NULL AND archived_at IS NULL AND next_run_at<=now() AND NOT EXISTS(SELECT 1 FROM data_jobs j WHERE j.sync_id=s.id AND j.state IN ('queued','running')) ORDER BY next_run_at LIMIT 30`;
  for (const sync of syncs) {
    try {
      const p = await jobPrincipal(sql, {
        ...sync,
        sync_id: sync.id,
        query: sync.query,
      } as unknown as Job);
      if (sync.interval_minutes < limitsFor(p.plan).intervalMinutes)
        throw new DataError(
          "SYNC_LIMIT",
          "Update the synchronization frequency for the current plan.",
          403,
        );
      const query = rollingQuery(sync.query, sync.lookback_days, sync.timezone);
      const job = await createJob(sql, p, query, {
        destinationId: sync.destination_id,
        syncId: sync.id,
        idempotencyKey: `schedule:${sync.id}:${new Date(sync.next_run_at).getTime()}`,
      });
      const updated =
        await sql`UPDATE data_syncs SET last_job_id=${job.id},next_run_at=now()+interval_minutes*interval '1 minute' WHERE id=${sync.id} AND paused_at IS NULL AND archived_at IS NULL AND next_run_at=${sync.next_run_at} RETURNING id`;
      if (!updated.length) {
        const active =
          await sql`SELECT id FROM data_syncs WHERE id=${sync.id} AND paused_at IS NULL AND archived_at IS NULL`;
        if (!active.length)
          await sql`UPDATE data_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL,finished_at=now() WHERE id=${job.id} AND state IN ('queued','running')`;
      }
    } catch (error) {
      if (
        error instanceof DataError &&
        error.status < 500 &&
        !["QUEUE_FULL", "SYNC_RUNNING"].includes(error.code)
      )
        await sql`UPDATE data_syncs SET paused_at=now(),updated_at=now() WHERE id=${sync.id}`;
    }
  }
  const pending = await sql<{
    id: string;
  }>`SELECT id FROM data_jobs WHERE state IN ('queued','running') AND next_attempt_at<=now()
    AND (lease_until IS NULL OR lease_until<now()) AND (dispatched_at IS NULL OR dispatched_at<now()-interval '3 minutes') ORDER BY created_at LIMIT 100`;
  for (const job of pending) {
    await env.DATA_QUEUE.send({ jobId: job.id });
    await sql`UPDATE data_jobs SET dispatched_at=now() WHERE id=${job.id}`;
  }
}

export async function cleanup(sql: Sql, env: Env): Promise<void> {
  await sql`UPDATE data_jobs SET state='failed',error_code='RESULT_EXPIRED',error_message='The extraction expired before completion.',lease_until=NULL,lease_token=NULL,finished_at=now() WHERE expires_at<now() AND state IN ('queued','running')`;
  const expired = await sql<{
    id: string;
    org_id: string;
  }>`SELECT id,org_id FROM data_jobs WHERE expires_at<now() AND purged_at IS NULL ORDER BY expires_at LIMIT 5`;
  for (const job of expired) {
    const objects = await env.DATA_RESULTS.list({
      prefix: `${job.org_id}/${job.id}/`,
      limit: 500,
    });
    if (objects.objects.length)
      await env.DATA_RESULTS.delete(objects.objects.map((o) => o.key));
    if (!objects.truncated)
      await sql`UPDATE data_jobs SET purged_at=now(),result_key=NULL WHERE id=${job.id}`;
  }
  await sql`DELETE FROM audit_events e USING orgs o WHERE e.org_id=o.id AND e.created_at<now()-interval '365 days'`;
  await sql`DELETE FROM data_audit e USING orgs o WHERE e.org_id=o.id AND e.created_at<now()-interval '365 days'`;
  await sql`DELETE FROM data_usage WHERE length(period)=10 AND period<to_char(now()-interval '13 months','YYYY-MM-DD')`;
  await sql`DELETE FROM data_oauth_states WHERE expires_at<now()`;
  await sql`DELETE FROM data_usage WHERE length(period)=16 AND period<to_char(now() AT TIME ZONE 'UTC'-interval '2 days','YYYY-MM-DD"T"HH24:MI')`;
}

export async function readManifest(env: Env, job: Job): Promise<Manifest> {
  if (job.state !== "succeeded" || !job.result_key)
    throw new DataError(
      "RESULT_NOT_READY",
      "The extraction has not completed.",
      409,
    );
  const object = await env.DATA_RESULTS.get(job.result_key);
  if (!object)
    throw new DataError(
      "RESULT_EXPIRED",
      "The result is no longer available. Run a new extraction.",
      410,
    );
  return object.json<Manifest>();
}
export async function readChunk(env: Env, key: string): Promise<ReportResult> {
  const object = await env.DATA_RESULTS.get(key);
  if (!object)
    throw new DataError(
      "RESULT_EXPIRED",
      "One result segment has expired. Create a new extraction.",
      410,
    );
  return object.json<ReportResult>();
}
