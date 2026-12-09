import { WorkerEntrypoint } from "cloudflare:workers";
import { DB_BACKGROUND_DEADLINE_MS, sqlFor } from "./db";
import { readAlertMeta, type AlertReadInput } from './alert-internal';
import {
  extractInternalSegment,
  type SourceSegment,
  type SourceReply,
} from "./data-internal";
import type { Sql } from "@get-mcp-ads/data";
import type { Env } from "./types";
export { default } from "./index";
export class DataSourceGateway extends WorkerEntrypoint<Env> {
  async alertRead(input:AlertReadInput) {
    const sql=sqlFor(this.env, DB_BACKGROUND_DEADLINE_MS);
    if(!sql)throw new Error('SOURCE_UNAVAILABLE');
    return readAlertMeta(sql as unknown as Sql,this.env,input);
  }
  async extract(input: SourceSegment): Promise<SourceReply> {
    const sql = sqlFor(this.env, DB_BACKGROUND_DEADLINE_MS);
    if (!sql)
      return {
        error: {
          code: "SOURCE_UNAVAILABLE",
          message: "The shared source gateway is unavailable.",
          status: 503,
        },
      };
    return extractInternalSegment(sql as unknown as Sql, this.env, input);
  }
}
