import { DataError, type Sql } from "@get-mcp-ads/data";
export type AlertReportJobs = {
  get(key: string): Promise<string | undefined>;
  put(key: string, receipt: string): Promise<void>;
};
export function alertReportJobs(
  sql: Sql,
  runId: string,
  leaseToken: string,
): AlertReportJobs {
  return {
    async get(key) {
      const [row] = await sql<{
        receipt: string | null;
      }>`SELECT report_jobs->>${key} AS receipt FROM alert_runs WHERE id=${runId}::uuid AND state='running' AND lease_token=${leaseToken}::uuid AND lease_until>now()`;
      if (!row)
        throw new DataError(
          "ALERT_CANCELLED",
          "The alert reporting lease is no longer valid.",
          409,
        );
      return row.receipt ?? undefined;
    },
    async put(key, receipt) {
      const rows =
        await sql`UPDATE alert_runs SET report_jobs=report_jobs || ${JSON.stringify({ [key]: receipt })}::jsonb WHERE id=${runId}::uuid AND state='running' AND lease_token=${leaseToken}::uuid AND lease_until>now() RETURNING id`;
      if (!rows.length)
        throw new DataError(
          "ALERT_CANCELLED",
          "The alert reporting lease is no longer valid.",
          409,
        );
    },
  };
}
