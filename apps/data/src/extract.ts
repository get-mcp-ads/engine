import { DataError } from "@get-mcp-ads/data";
import type { Extractor } from "./types";
export const extractFromGateway: Extractor = async (
  _sql,
  env,
  _principal,
  _query,
  accountId,
  date,
  job,
) => {
  if (!env.SOURCE_GATEWAY || !job?.lease_token)
    throw new DataError(
      "SOURCE_GATEWAY_UNAVAILABLE",
      "The shared source gateway is not configured.",
      503,
    );
  const reply = await env.SOURCE_GATEWAY.extract({
    job_id: job.id,
    lease_token: job.lease_token,
    account_id: accountId,
    date,
  });
  if ("error" in reply)
    throw new DataError(
      reply.error.code,
      reply.error.message,
      reply.error.status,
      reply.error.retry_after,
      reply.error.details,
    );
  return reply.report;
};
