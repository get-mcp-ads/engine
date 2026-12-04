import { z } from "zod";
import {
  DataError,
  type DataErrorDetails,
  type Sql,
  type ReportResult,
} from "@get-mcp-ads/data";
import { jobPrincipal, type Job } from "@get-mcp-ads/data/store";
import { segmentDates } from "@get-mcp-ads/data/policy";
import { runDataReport } from "./data-reports";
import type { Env } from "./types";
export type SourceSegment = {
  job_id: string;
  lease_token: string;
  account_id: string;
  date: string;
};
export type SourceReply =
  | { report: ReportResult }
  | {
      error: {
        code: string;
        message: string;
        status: number;
        retry_after?: number;
        details?: DataErrorDetails;
      };
    };
const inputSchema = z
  .object({
    job_id: z.string().guid(),
    lease_token: z.string().guid(),
    account_id: z.string().min(1).max(300),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();
export async function extractInternalSegment(
  sql: Sql,
  env: Env,
  raw: unknown,
  extract = runDataReport,
): Promise<SourceReply> {
  try {
    const input = inputSchema.parse(raw);
    const [job] =
      await sql<Job>`SELECT * FROM data_jobs WHERE id=${input.job_id} AND state='running' AND lease_token=${input.lease_token} AND lease_until>now() AND expires_at>now()`;
    if (!job)
      throw new DataError(
        "JOB_NOT_ACTIVE",
        "The extraction lease is no longer active.",
        409,
      );
    const dates = segmentDates(job.query),
      date = dates[job.checkpoint % dates.length],
      account =
        job.query.account_ids[Math.floor(job.checkpoint / dates.length)];
    if (
      job.checkpoint >= job.total_steps ||
      date !== input.date ||
      account !== input.account_id
    )
      throw new DataError(
        "INVALID_SEGMENT",
        "This segment is outside the current extraction checkpoint.",
        409,
      );
    const principal = await jobPrincipal(sql, job);
    return {
      report: await extract(sql, env, principal, job.query, account, date, job),
    };
  } catch (error) {
    const e =
      error instanceof DataError
        ? error
        : error instanceof z.ZodError
          ? new DataError("INVALID_SEGMENT", "Invalid extraction segment.", 422)
          : new DataError(
              "SOURCE_UNAVAILABLE",
              "The shared source gateway is temporarily unavailable.",
              503,
            );
    return {
      error: {
        code: e.code,
        message: e.message,
        status: e.status,
        retry_after: e.retryAfter,
        ...(e.details ? { details: e.details } : {}),
      },
    };
  }
}
