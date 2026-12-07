import {
  WorkerEntrypoint,
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { neon } from "@neondatabase/serverless";
import type { Sql } from "@get-mcp-ads/data";
import { dashboardPrincipal } from "@get-mcp-ads/data/keys";
import { DataError } from "@get-mcp-ads/data";
import { z } from "zod";
import { sheetOperation } from "./sheet-exports";
import { namingSheetCall, type NamingSheetInput } from "./naming-sheet";
import { compactAlertResponse } from '@get-mcp-ads/data/alerts';
import { alertOperation, dispatchAlerts, processAlertRun, processAlertEmail, processAlertChat, type AlertQueueMessage } from './alerts';
import { handleDataRequest } from "./http";
import { dispatch, processJob } from "./pipeline";
import type { Env } from "./types";
import { pgSql, usesPostgresDriver } from "../../mcp/src/pg-sql";
function database(env: Env): Sql {
  if (env.GMA_RELEASE_MAINTENANCE === "1") throw new Error("RELEASE_MAINTENANCE");
  if (!env.DATABASE_URL) throw new Error("DATA_DATABASE_UNAVAILABLE");
  return (usesPostgresDriver(env.DATABASE_URL, env.DB_DRIVER) ? pgSql(env.DATABASE_URL) : neon(env.DATABASE_URL)) as unknown as Sql;
}
export class DataControlGateway extends WorkerEntrypoint<Env> {
  async alerts(input:{workspaceId?:string;orgId:string;clerkUserId:string;only?:string;name:string;args:unknown}) {
    try {
      const identity=z.object({workspaceId:z.string().guid().optional(),orgId:z.string().guid(),clerkUserId:z.string().min(1).max(200),only:z.string().optional(),name:z.string(),args:z.unknown()}).strict().parse(input);
      if(identity.only && !['meta_ads','google_ads','tiktok_ads','pinterest_ads','bing_ads','x_ads','apple_ads','rtb_house','reddit_ads','snapchat_ads'].includes(identity.only))throw new DataError('ALERTS_UNAVAILABLE','Alerts are unavailable on this source.',404);
      const sql=database(this.env);
      const [user]=await sql<{id:string}>`SELECT id FROM users WHERE clerk_user_id=${identity.clerkUserId}`;
      if(!user)throw new DataError('UNAUTHORIZED','Sign in to manage alerts.',401);
      const p=await dashboardPrincipal(sql,identity.orgId,user.id,identity.workspaceId);
      return {data:compactAlertResponse(await alertOperation(sql,this.env,p,identity.name,identity.args,identity.only))};
    }catch(error){return {error:{code:error instanceof DataError?error.code:'ALERT_REQUEST_FAILED',message:error instanceof DataError?error.message:error instanceof z.ZodError?error.issues.map(i=>i.message).join(' '):'The alert request could not complete. Retry the same request.'}};}
  }
  async sheets(input: {
    workspaceId?: string;
    orgId: string;
    clerkUserId: string;
    only?: string;
    name: string;
    args: unknown;
  }) {
    try {
      const identity = z
        .object({
          workspaceId: z.string().guid().optional(),
          orgId: z.string().guid(),
          clerkUserId: z.string().min(1).max(200),
          only: z.string().optional(),
          name: z.string(),
          args: z.unknown(),
        })
        .strict()
        .parse(input);
      const sql = database(this.env);
      const [user] = await sql<{
        id: string;
      }>`SELECT id FROM users WHERE clerk_user_id=${identity.clerkUserId}`;
      if (!user)
        throw new DataError(
          "UNAUTHORIZED",
          "Sign in before managing exports.",
          401,
        );
      const p = await dashboardPrincipal(sql, identity.orgId, user.id,identity.workspaceId);
      if (identity.only)
        p.accounts = p.accounts.filter((a) => a.source === identity.only);
      if (
        identity.only &&
        identity.args &&
        typeof identity.args === "object" &&
        "id" in identity.args
      ) {
        const exportId = z
          .string()
          .guid()
          .parse((identity.args as { id: unknown }).id);
        const [e] = await sql<{
          source: string | null;
        }>`SELECT config->'query'->>'source' AS source FROM data_sheet_exports WHERE org_id=${identity.orgId} AND id=${exportId}`;
        if (e?.source && e.source !== identity.only)
          throw new DataError(
            "FORBIDDEN",
            "This export belongs to another source. Use the matching MCP connection.",
            403,
          );
      }
      const data = await sheetOperation(
        sql,
        this.env,
        p,
        identity.name,
        identity.args,
      );
      if (identity.only && Array.isArray(data.exports))
        data.exports = data.exports.filter(
          (e: any) => !e.source || e.source === identity.only,
        );
      return { data };
    } catch (error) {
      return {
        error: {
          code:
            error instanceof DataError ? error.code : "SHEET_REQUEST_FAILED",
          message:
            error instanceof DataError
              ? error.message
              : error instanceof z.ZodError
                ? error.issues.map((i) => i.message).join(" ")
                : "The export request could not complete. Reopen the export and retry.",
        },
      };
    }
  }
  async namingSheet(input: NamingSheetInput) {
    let sql: Sql;
    try {
      sql = database(this.env);
    } catch {
      return { error: { code: "SHEET_REQUEST_FAILED", message: "The naming sheet could not be reached. Retry the same call." } };
    }
    return namingSheetCall(sql, this.env, input);
  }
}
export class DataSegmentWorkflow extends WorkflowEntrypoint<
  Env,
  { jobId: string }
> {
  async run(event: WorkflowEvent<{ jobId: string }>, step: WorkflowStep) {
    await step.do(
      "Extract or publish the next durable segment",
      {
        retries: { limit: 2, delay: "30 seconds", backoff: "exponential" },
        timeout: "10 minutes",
      },
      async () => {
        await processJob(database(this.env), this.env, event.payload.jobId);
      },
    );
  }
}
export default {
  async fetch(request: Request, env: Env) {
    if (env.GMA_RELEASE_MAINTENANCE === "1") return new Response("Get MCP Ads is being updated. Retry shortly.",{status:503,headers:{"Retry-After":"120","Cache-Control":"no-store"}});
    try {
      return await handleDataRequest(request, env, database(env));
    } catch {
      return Response.json(
        {
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: "The Data API is temporarily unavailable.",
          },
        },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
  },
  async scheduled(_event: ScheduledController, env: Env) {
    if (env.GMA_RELEASE_MAINTENANCE === "1") return;
    const sql=database(env);
    const results=await Promise.allSettled([dispatch(sql,env),dispatchAlerts(sql,env)]);
    for(const result of results)if(result.status==='rejected')console.error('Scheduler task failed',result.reason instanceof Error?result.reason.name:'unknown');
  },
  async queue(batch: MessageBatch<{ jobId: string } | AlertQueueMessage>, env: Env) {
    if (env.GMA_RELEASE_MAINTENANCE === "1") { batch.retryAll({delaySeconds:120}); return; }
    const sql = database(env);
    for (const message of batch.messages) {
      try {
        if('alertRunId' in message.body || 'alertEmailId' in message.body || 'alertChatId' in message.body){
          const id='alertRunId' in message.body?message.body.alertRunId:'alertEmailId' in message.body?message.body.alertEmailId:message.body.alertChatId;
          if(z.string().guid().safeParse(id).success){
            if('alertRunId' in message.body)await processAlertRun(sql,env,id);else if('alertEmailId' in message.body)await processAlertEmail(sql,env,id);else await processAlertChat(sql,env,id);
          }
          message.ack();continue;
        }
        if (!/^[0-9a-f-]{36}$/i.test(message.body?.jobId ?? "")) {
          message.ack();
          continue;
        }
        const [job] = await sql<{
          checkpoint: number;
          attempts: number;
          state: string;
        }>`SELECT checkpoint,attempts,state FROM data_jobs WHERE id=${message.body.jobId}`;
        if (!job || !["queued", "running"].includes(job.state)) {
          message.ack();
          continue;
        }
        const id = `${message.body.jobId}-${message.id}`;
        try {
          await env.DATA_WORKFLOW.create({ id, params: message.body });
        } catch (error) {
          const existing = await env.DATA_WORKFLOW.get(id);
          await existing.status();
        }
        message.ack();
      } catch {
        message.retry({ delaySeconds: 60 });
      }
    }
  },
} satisfies ExportedHandler<Env, { jobId: string } | AlertQueueMessage>;
