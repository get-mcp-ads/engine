import { z } from "zod";
import {
  accountKey,
  DataError,
  destinationSchema,
  type DataErrorDetails,
  grantsFor,
  reportSchema,
  requireAccounts,
  requireScope,
  type DestinationConfig,
  type Principal,
  type ReportQuery,
  type Sql,
} from "./contracts";
import { sha256 } from "./crypto";
import {
  audit,
  identityPrincipal,
  keyPrincipal,
  monthPeriod,
  requireUserWrite,
  requireWorkspaceWrite,
} from "./keys";
import { segmentDates, limitsFor, validateBudget } from "./policy";

export type Job = {
  id: string;
  org_id: string;
  workspace_id?: string;
  identity_id: string;
  key_id: string | null;
  sync_id: string | null;
  destination_id: string | null;
  query: ReportQuery;
  query_hash: string;
  state: string;
  checkpoint: number;
  total_steps: number;
  row_count: number;
  attempts: number;
  result_key: string | null;
  lease_token: string | null;
  delivery_state: string;
  error_code: string | null;
  error_message: string | null;
  error_details?: (DataErrorDetails & { code?: string }) | null;
  next_attempt_at?: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  expires_at: string;
  warnings: string[];
  sheet_export_id?: string | null;
  sheet_revision?: number | null;
  sync_manual?: boolean;
  source_checkpoint?: { step: number; state: Record<string, unknown> };
  delivery_checkpoint?: {
    part?: number;
    row?: number;
    offset?: number;
    published?: boolean;
  };
};
export type Destination = {
  id: string;
  org_id: string;
  name: string;
  config: DestinationConfig;
  google_connection_id: string;
  verified_at: string | null;
};
export const syncInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    query: reportSchema,
    destination_id: z.string().guid(),
    interval_minutes: z.number().int().min(60).max(44640),
    lookback_days: z.number().int().min(1).max(366).default(7),
    timezone: z
      .string()
      .max(100)
      .default("UTC")
      .refine((v) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: v });
          return true;
        } catch {
          return false;
        }
      }, "Choose a valid IANA timezone."),
  })
  .strict();

export async function ensureIdentity(sql: Sql, p: Principal): Promise<string> {
  if (p.identityId) return p.identityId;
  if (!p.userId)
    throw new DataError(
      "UNAUTHORIZED",
      "A user or service identity is required.",
      401,
    );
  const [created] = await sql<{
    id: string;
  }>`INSERT INTO data_identities(org_id,workspace_id,name,kind,user_id) VALUES(${p.orgId},${p.workspaceId ?? p.orgId},'Workspace exports','personal',${p.userId}) RETURNING id`;
  return created.id;
}
export async function jobPrincipal(sql: Sql, job: Job): Promise<Principal> {
  const [current] =
    await sql<Job>`SELECT * FROM data_jobs WHERE org_id=${job.org_id} AND id=${job.id}`;
  if (current) job = current;
  if (job.sync_id) {
    const [schedule] =
      await sql`SELECT id FROM data_syncs WHERE org_id=${job.org_id} AND id=${job.sync_id} AND archived_at IS NULL AND (paused_at IS NULL OR ${Boolean(job.sync_manual)})`;
    if (!schedule)
      throw new DataError(
        "SYNC_PAUSED",
        "This synchronization is paused or archived.",
        403,
      );
  }
  if (job.sheet_export_id) {
    const [currentExport] =
      await sql`SELECT id FROM data_sheet_exports WHERE org_id=${job.org_id} AND id=${job.sheet_export_id} AND state IN ('active','paused') AND revision=${job.sheet_revision ?? 0}`;
    if (!currentExport)
      throw new DataError(
        "EXPORT_CHANGED",
        "This export was changed or stopped before publication.",
        409,
      );
  }
  const p = job.key_id
    ? await keyPrincipal(sql, job.key_id, job.org_id)
    : await identityPrincipal(sql, job.org_id, job.identity_id);
  requireWorkspaceWrite(p);
  requireAccounts(p, grantsFor(job.query));
  if (job.destination_id) await readDestination(sql, p, job.destination_id);
  return p;
}
export async function createJob(
  sql: Sql,
  p: Principal,
  queryRaw: unknown,
  options: {
    idempotencyKey?: string;
    destinationId?: string;
    syncId?: string;
    resumeSync?: boolean;
    manualSync?: boolean;
    sheetExport?: {
      id: string;
      revision: number;
      nextRun: string | null;
      resume?: boolean;
    };
  } = {},
): Promise<Job> {
  requireWorkspaceWrite(p);
  requireScope(p, "exports:create");
  const query = reportSchema.parse(queryRaw);
  requireAccounts(p, grantsFor(query));
  validateBudget(p, query);
  if (options.destinationId) {
    if (!p.keyId && !p.identityId) requireWorkspaceWrite(p);
    if (p.environment === "test")
      throw new DataError(
        "TEST_DESTINATION_DISABLED",
        "Test keys produce downloadable demonstration data. Use a live connection for destinations.",
        403,
      );
    const destination = await readDestination(sql, p, options.destinationId);
    if (!destination.verified_at)
      throw new DataError(
        "DESTINATION_NOT_VERIFIED",
        "Test the destination before starting an export.",
        409,
      );
  }
  const idempotencyKey = options.idempotencyKey
    ? `${p.identityId ?? p.userId}:${z
        .string()
        .min(8)
        .max(150)
        .regex(/^[\w:.-]+$/)
        .parse(options.idempotencyKey)}`
    : null;
  const hash = await sha256(
    JSON.stringify({ query, destination: options.destinationId ?? null }),
  );
  if (idempotencyKey) {
    const [old] =
      await sql<Job>`SELECT * FROM data_jobs WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND idempotency_key=${idempotencyKey}`;
    if (old) {
      if (old.query_hash !== hash)
        throw new DataError(
          "IDEMPOTENCY_CONFLICT",
          "This idempotency key belongs to a different request.",
          409,
        );
      return old;
    }
  }
  const identity = await ensureIdentity(sql, p),
    expires = new Date(
      Date.now() + limitsFor(p.plan).retentionDays * 86400000,
    ).toISOString();
  const specification = {
    identity_id: identity,
    key_id: p.keyId ?? null,
    sync_id: options.syncId ?? null,
    resume: Boolean(options.resumeSync),
    manual: Boolean(options.manualSync),
    destination_id: options.destinationId ?? null,
    query,
    query_hash: hash,
    idempotency_key: idempotencyKey,
    total_steps: segmentDates(query).length * query.account_ids.length,
    expires_at: expires,
  };
  try {
    const [job] = options.sheetExport
      ? await sql<Job>`SELECT * FROM data_enqueue_sheet_job(${p.orgId}::uuid,${options.sheetExport.id}::uuid,${options.sheetExport.revision},${JSON.stringify(specification)}::jsonb,${limitsFor(p.plan).concurrent * 20},${options.sheetExport.nextRun}::timestamptz,${options.sheetExport.resume ?? false})`
      : await sql<Job>`SELECT * FROM data_enqueue_job(${p.orgId}::uuid,${JSON.stringify(specification)}::jsonb,${limitsFor(p.plan).concurrent * 20})`;
    await audit(sql, p, "export.created", job.id, {
      source: query.source,
      account_id:
        query.account_ids.length === 1 ? query.account_ids[0] : undefined,
      after: { query, destination_id: options.destinationId ?? null },
    });
    return job;
  } catch (error) {
    const message = String(error);
    if (message.includes("SHEET_EXPORT_CHANGED"))
      throw new DataError(
        "EXPORT_CHANGED",
        "Reopen this export before running it.",
        409,
      );
    if (message.includes("DATA_QUEUE_FULL"))
      throw new DataError(
        "QUEUE_FULL",
        "This organization's extraction queue is full. Wait for existing jobs.",
        429,
        60,
      );
    if (message.includes("DATA_SYNC_RUNNING"))
      throw new DataError(
        "SYNC_RUNNING",
        "This synchronization already has a pending extraction.",
        409,
      );
    if (message.includes("DATA_SYNC_PAUSED"))
      throw new DataError(
        "SYNC_PAUSED",
        "This synchronization is paused or archived.",
        409,
      );
    if (message.includes("DATA_IDEMPOTENCY_CONFLICT"))
      throw new DataError(
        "IDEMPOTENCY_CONFLICT",
        "This idempotency key belongs to a different request.",
        409,
      );
    throw error;
  }
}
export const MAX_SEGMENT_ATTEMPTS = 8;
function jobError(job: Job) {
  if (!job.error_code) return null;
  const details =
    job.error_details && job.error_details.code === job.error_code
      ? job.error_details
      : null;
  return {
    code: job.error_code,
    message: job.error_message,
    ...(details?.provider_message
      ? { provider_message: details.provider_message }
      : {}),
    ...(details?.fields?.length ? { fields: details.fields } : {}),
    ...(details?.invalid_fields?.length
      ? { invalid_fields: details.invalid_fields }
      : {}),
  };
}
export function publicJob(job: Job) {
  const pending = job.state === "queued" || job.state === "running";
  const error = jobError(job);
  return {
    id: job.id,
    state: job.state,
    progress: { completed: job.checkpoint, total: job.total_steps },
    attempts: pending ? Number(job.attempts ?? 0) : null,
    max_attempts: pending ? MAX_SEGMENT_ATTEMPTS : null,
    next_attempt_at:
      pending && job.state === "queued" && job.next_attempt_at
        ? new Date(job.next_attempt_at).toISOString()
        : null,
    row_count: Number(job.row_count),
    delivery_state: job.delivery_state,
    created_at: job.created_at,
    finished_at: job.finished_at,
    expires_at: job.expires_at,
    source: job.query.source,
    account_ids: job.query.account_ids,
    error: pending ? null : error,
    last_error: pending ? error : null,
    links: {
      self: `/v1/exports/${job.id}`,
      rows: `/v1/exports/${job.id}/rows`,
      download: `/v1/exports/${job.id}/download`,
    },
  };
}
export async function readJob(
  sql: Sql,
  p: Principal,
  id: string,
): Promise<Job> {
  requireScope(p, "exports:read");
  const [job] =
    await sql<Job>`SELECT * FROM data_jobs WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${id}`;
  if (!job)
    throw new DataError("NOT_FOUND", "The extraction was not found.", 404);
  requireAccounts(p, grantsFor(job.query));
  if (new Date(job.expires_at).getTime() <= Date.now())
    throw new DataError(
      "RESULT_EXPIRED",
      "This extraction has expired. Create a new extraction.",
      410,
    );
  return job;
}
export async function listJobs(sql: Sql, p: Principal) {
  requireScope(p, "exports:read");
  const rows =
    await sql<Job>`SELECT * FROM data_jobs WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} ORDER BY created_at DESC LIMIT 100`;
  const available = new Set(p.accounts.map(accountKey));
  return rows
    .filter((j) =>
      grantsFor(j.query).every((a) => available.has(accountKey(a))),
    )
    .map(publicJob);
}
export async function cancelJob(sql: Sql, p: Principal, id: string) {
  requireWorkspaceWrite(p);
  requireScope(p, "exports:create");
  const job = await readJob(sql, p, id);
  if (!p.admin) {
    const [identity] = await sql<{
      user_id: string | null;
    }>`SELECT user_id FROM data_identities WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${job.identity_id}`;
    const ownsJob = p.keyId
      ? job.identity_id === p.identityId
      : identity?.user_id === p.userId;
    if (!ownsJob)
      throw new DataError(
        "FORBIDDEN",
        "Only the extraction owner or a workspace administrator can cancel it.",
        403,
      );
  }
  const rows =
    await sql`UPDATE data_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL,finished_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${id} AND state IN ('queued','running','blocked') RETURNING id`;
  if (!rows.length)
    throw new DataError(
      "JOB_FINISHED",
      "This extraction is already finished.",
      409,
    );
  await audit(sql, p, "export.cancelled", id, {
    source: job.query.source,
    account_id:
      job.query.account_ids.length === 1 ? job.query.account_ids[0] : undefined,
    before: { state: job.state },
    after: {
      state: "cancelled",
      query: job.query,
      destination_id: job.destination_id,
    },
  });
}
export async function readDestination(
  sql: Sql,
  p: Principal,
  id: string,
): Promise<Destination> {
  if (p.keyId && !p.destinationIds.includes(id))
    throw new DataError(
      "DESTINATION_NOT_ALLOWED",
      "This destination is outside the key's access.",
      403,
    );
  const [destination] =
    await sql<Destination>`SELECT d.id,d.org_id,d.name,d.config,d.google_connection_id,d.verified_at FROM data_destinations d
    JOIN data_google_connections g ON g.org_id=d.org_id AND g.id=d.google_connection_id
    WHERE d.org_id=${p.orgId} AND d.workspace_id=${p.workspaceId ?? p.orgId} AND d.id=${id} AND d.archived_at IS NULL AND g.revoked_at IS NULL`;
  if (!destination)
    throw new DataError(
      "NOT_FOUND",
      "The active destination was not found.",
      404,
    );
  return destination;
}
export async function listDestinations(sql: Sql, p: Principal) {
  requireScope(p, "destinations:read");
  return sql<Destination>`SELECT id,org_id,name,config,google_connection_id,verified_at FROM data_destinations WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND archived_at IS NULL
    AND (${!p.keyId} OR id=ANY(${p.destinationIds}::uuid[])) ORDER BY created_at DESC`;
}
export async function createDestination(sql: Sql, p: Principal, raw: unknown) {
  requireUserWrite(p);
  const input = z
    .object({
      name: z.string().trim().min(1).max(100),
      google_connection_id: z.string().guid(),
      config: destinationSchema,
    })
    .strict()
    .parse(raw);
  const [google] =
    await sql`SELECT id FROM data_google_connections WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${input.google_connection_id} AND revoked_at IS NULL`;
  if (!google)
    throw new DataError(
      "GOOGLE_CONNECTION_REQUIRED",
      "Connect Google before adding a destination.",
      409,
    );
  const [destination] =
    await sql<Destination>`INSERT INTO data_destinations(workspace_id,org_id,name,google_connection_id,config) VALUES(${p.workspaceId ?? p.orgId},${p.orgId},${input.name},${input.google_connection_id},${JSON.stringify(input.config)}::jsonb) RETURNING id,org_id,name,google_connection_id,config,verified_at`;
  await audit(sql, p, "destination.created", destination.id, {
    after: destination,
  });
  return destination;
}
export async function saveReport(sql: Sql, p: Principal, raw: unknown) {
  requireUserWrite(p);
  const input = z
    .object({
      id: z.string().guid().optional(),
      name: z.string().trim().min(1).max(100),
      query: reportSchema,
    })
    .strict()
    .parse(raw);
  requireAccounts(p, grantsFor(input.query));
  validateBudget(p, input.query);
  const [before] = input.id
    ? await sql`SELECT name,query,version FROM data_reports WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${input.id} AND archived_at IS NULL`
    : [];
  const [row] = input.id
    ? await sql`UPDATE data_reports SET name=${input.name},query=${JSON.stringify(input.query)}::jsonb,version=version+1,updated_at=now()
    WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${input.id} AND archived_at IS NULL RETURNING id,name,query,version`
    : await sql`INSERT INTO data_reports(workspace_id,org_id,name,query,created_by) VALUES(${p.workspaceId ?? p.orgId},${p.orgId},${input.name},${JSON.stringify(input.query)}::jsonb,${p.userId}) RETURNING id,name,query,version`;
  if (!row)
    throw new DataError("NOT_FOUND", "The saved report was not found.", 404);
  await audit(sql, p, "report.saved", String(row.id), {
    source: input.query.source,
    account_id:
      input.query.account_ids.length === 1
        ? input.query.account_ids[0]
        : undefined,
    before: before ?? null,
    after: row,
  });
  return row;
}
export async function createSync(sql: Sql, p: Principal, raw: unknown) {
  requireWorkspaceWrite(p);
  requireScope(p, "syncs:write");
  const input = syncInputSchema.parse(raw),
    limits = limitsFor(p.plan);
  requireAccounts(p, grantsFor(input.query));
  validateBudget(p, input.query);
  if (p.environment === "test")
    throw new DataError(
      "TEST_SYNC_DISABLED",
      "Test keys cannot schedule deliveries.",
      403,
    );
  const destination = await readDestination(sql, p, input.destination_id);
  if (!destination.verified_at)
    throw new DataError(
      "DESTINATION_NOT_VERIFIED",
      "Test the destination first.",
      409,
    );
  if (
    input.interval_minutes < limits.intervalMinutes ||
    input.lookback_days > limits.historyDays
  )
    throw new DataError(
      "SYNC_LIMIT",
      `This plan supports an interval of at least ${limits.intervalMinutes} minutes and a ${limits.historyDays}-day lookback.`,
      422,
    );
  const identityId = await ensureIdentity(sql, p);
  try {
    const [sync] = await sql<{
      id: string;
    }>`SELECT data_create_sync(${p.orgId}::uuid,${JSON.stringify({ ...input, identity_id: identityId, key_id: p.keyId ?? null })}::jsonb,${limits.syncs}) id`;
    await audit(sql, p, "sync.created", sync.id, {
      source: input.query.source,
      account_id:
        input.query.account_ids.length === 1
          ? input.query.account_ids[0]
          : undefined,
      after: input,
    });
    return sync;
  } catch (error) {
    if (String(error).includes("DATA_SYNC_LIMIT"))
      throw new DataError(
        "SYNC_LIMIT",
        `This plan supports ${limits.syncs} synchronizations.`,
        409,
      );
    throw error;
  }
}
export async function listSyncs(sql: Sql, p: Principal) {
  requireScope(p, "syncs:read");
  const rows = await sql<{
    id: string;
    query: ReportQuery;
  }>`SELECT id,name,query,destination_id,interval_minutes,lookback_days,timezone,paused_at,next_run_at,last_job_id,created_at FROM data_syncs
    WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND archived_at IS NULL AND (${p.keyId ?? null}::uuid IS NULL OR identity_id=${p.identityId ?? null}::uuid OR destination_id=ANY(${p.destinationIds}::uuid[])) ORDER BY created_at DESC`;
  const available = new Set(p.accounts.map(accountKey));
  return rows.filter((r) =>
    grantsFor(r.query).every((a) => available.has(accountKey(a))),
  );
}
export async function changeSync(
  sql: Sql,
  p: Principal,
  id: string,
  action: "pause" | "resume" | "run" | "archive",
) {
  requireWorkspaceWrite(p);
  requireScope(p, "syncs:write");
  const [sync] = await sql<{
    id: string;
    query: ReportQuery;
    destination_id: string;
    last_job_id: string | null;
    interval_minutes: number;
    paused_at: string | null;
    archived_at: string | null;
    key_id: string | null;
    identity_id: string;
  }>`SELECT * FROM data_syncs
    WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${id} AND archived_at IS NULL AND (${p.keyId ?? null}::uuid IS NULL OR key_id=${p.keyId ?? null}::uuid)`;
  if (!sync)
    throw new DataError("NOT_FOUND", "The synchronization was not found.", 404);
  requireAccounts(p, grantsFor(sync.query));
  const change = {
    source: sync.query.source,
    account_id:
      sync.query.account_ids.length === 1
        ? sync.query.account_ids[0]
        : undefined,
    before: {
      paused: Boolean(sync.paused_at),
      archived: Boolean(sync.archived_at),
    },
  };
  if (action === "pause" || action === "archive") {
    await sql`UPDATE data_syncs SET paused_at=now(),archived_at=CASE WHEN ${action}='archive' THEN now() ELSE archived_at END,updated_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND id=${id}`;
    await sql`UPDATE data_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL,finished_at=now() WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND sync_id=${id} AND state IN ('queued','running','blocked')`;
  } else {
    if (sync.interval_minutes < limitsFor(p.plan).intervalMinutes)
      throw new DataError(
        "SYNC_LIMIT",
        "This schedule is more frequent than the current plan allows.",
        422,
      );
    await readDestination(sql, p, sync.destination_id);
    const executor = sync.key_id
      ? await keyPrincipal(sql, sync.key_id, p.orgId)
      : await identityPrincipal(sql, p.orgId, sync.identity_id);
    const job = await createJob(sql, executor, sync.query, {
      destinationId: sync.destination_id,
      syncId: id,
      resumeSync: action === "resume",
      manualSync: action === "run",
    });
    await audit(sql, p, `sync.${action}`, id, {
      ...change,
      after: {
        paused: action === "resume" ? false : Boolean(sync.paused_at),
        job_id: job.id,
      },
    });
    return publicJob(job);
  }
  await audit(sql, p, `sync.${action}`, id, {
    ...change,
    after: { paused: true, archived: action === "archive" },
  });
  return { id, action };
}
export async function usage(sql: Sql, p: Principal) {
  requireScope(p, "usage:read");
  const rows =
    await sql`SELECT scope,requests,rows FROM data_usage WHERE org_id=${p.orgId} AND period=${monthPeriod(p)} AND (scope='org' OR scope=${"key:" + p.identityId})`;
  return {
    period_start: monthPeriod(p),
    limits: limitsFor(p.plan),
    usage: rows,
    overage: "blocked",
    additional_charges: false,
  };
}
