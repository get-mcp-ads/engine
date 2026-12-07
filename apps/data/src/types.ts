import type { SourceSegment, SourceReply } from "../../mcp/src/data-internal";
import type { Env as SourceEnv } from "../../mcp/src/types";
import type { AlertReadInput } from '../../mcp/src/alert-internal';
import type { AnyAlertResult } from '@get-mcp-ads/data/alerts';
import type { AlertQueueMessage } from './alerts';
import type {
  Column,
  ReportQuery,
  ReportResult,
  Principal,
  Sql,
} from "@get-mcp-ads/data";
export type Env = SourceEnv & {
  SOURCE_GATEWAY?: { extract(input: SourceSegment): Promise<SourceReply>; alertRead?(input:AlertReadInput):Promise<{result:AnyAlertResult;source_calls:number}> };
  DATA_PUBLIC_URL?: string;
  DATA_INTERNAL_SECRET?: string;
  EMAIL_DELIVERY_ENABLED?: string;
  DATA_GOOGLE_CLIENT_ID?: string;
  DATA_GOOGLE_CLIENT_SECRET?: string;
  DATA_RESULTS: R2Bucket;
  DATA_QUEUE: Queue<{ jobId: string } | AlertQueueMessage>;
  DATA_WORKFLOW: Workflow<{ jobId: string }>;
  DATA_EDGE_LIMIT?: RateLimit;
};
export type Manifest = {
  schema_version: "1";
  columns: Column[];
  chunks: { key: string; rows: number }[];
  query: ReportQuery;
  row_count: number;
  warnings: string[];
  extracted_at: string;
  expires_at: string;
};
export type Extractor = (
  sql: Sql,
  env: Env,
  principal: Principal,
  query: ReportQuery,
  accountId: string,
  date: string,
  job?: { id: string; lease_token: string | null },
) => Promise<ReportResult>;
