import { sha256Hex, type Sql } from "../db";
import type { BoundAccount } from "../types";
import { launchStatus } from "./engine";
import { stepKey, type Launch, type LaunchPlan, type LaunchStatus, type StepState } from "./schema";

export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
}
export function assetsInUse(plan: LaunchPlan, steps: Record<string, StepState>): LaunchPlan['assets'] {
  const ids = new Set<string>();
  const visit = (v: unknown): void => { if (!v || typeof v !== 'object') return; const o = v as Record<string, unknown>; if (typeof o.$asset === 'string') ids.add(o.$asset); else Object.values(o).forEach(visit); };
  for (const target of plan.targets) for (const step of target.steps) if (steps[stepKey(target, step)]?.status !== 'succeeded') visit(step.arguments);
  return plan.assets.filter(a => ids.has(a.id));
}
export const hashPlan = (plan: LaunchPlan) => sha256Hex(canonical(plan));
const json = <T>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;
export function fromRow(r: Record<string, unknown>): Launch {
  return { id: String(r.id), requestId: String(r.request_id), revision: Number(r.revision), hash: String(r.plan_hash), plan: json(r.plan), steps: json(r.steps), approvedAt: r.approved_at ? new Date(String(r.approved_at)).toISOString() : null, cancelledAt:r.cancelled_at?new Date(String(r.cancelled_at)).toISOString():null, createdAt: new Date(String(r.created_at)).toISOString(), ...(r.updated_at ? { updatedAt: new Date(String(r.updated_at)).toISOString() } : {}) };
}
export const initialSteps = (plan: LaunchPlan): Record<string, StepState> => Object.fromEntries(plan.targets.flatMap(t => t.steps.map(s => [stepKey(t, s), { status: "pending" }])));

export const LAUNCH_PAGE = 50;
const LIST_BATCH = 200, LIST_SCAN = 1_000;
export type ListedLaunch = { id: string; revision: number; title: string; intent: string; status: LaunchStatus; platforms: string[]; approved_at: string | null; created_at: string; updated_at: string };
export type LaunchListQuery = { cursor?: string; status?: LaunchStatus; platform?: string };
export type LaunchPage = { launches: ListedLaunch[]; nextCursor: string | null };
const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const encodeCursor = (at: string, id: string) => btoa(`${at}|${id}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function decodeCursor(cursor: string): { at: string; id: string } {
  let raw = "";
  try { raw = atob(cursor.replace(/-/g, "+").replace(/_/g, "/")); } catch { /* refused below */ }
  const m = raw.match(CURSOR);
  if (!m) throw new Error("Invalid cursor: pass nextCursor exactly as list_campaign_launches returned it, or omit it for the first page.");
  return { at: m[1], id: m[2] };
}
const iso = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();
function listed(r: Record<string, unknown>): ListedLaunch {
  const targets = json<{ id: string; platform: string; steps: { id: string; phase?: string | null }[] }[]>(r.targets);
  return {
    id: String(r.id), revision: Number(r.revision), title: String(r.title ?? ""), intent: String(r.intent ?? "create"),
    status: launchStatus({ approvedAt: r.approved_at ? iso(r.approved_at) : null, cancelledAt: r.cancelled_at ? iso(r.cancelled_at) : null, steps: json(r.states),
      plan: { activate: r.activate === true, intent: String(r.intent ?? "create"), targets } }),
    platforms: [...new Set(targets.map(t => t.platform))],
    approved_at: r.approved_at ? iso(r.approved_at) : null, created_at: iso(r.created_at), updated_at: iso(r.updated_at),
  };
}
export interface LaunchStore {
  read(id: string): Promise<Launch>;
  progress(launch: Launch): Promise<Launch>;
  find(requestId: string, inputHash: string): Promise<Launch | null>;
  create(requestId: string, inputHash: string, plan: LaunchPlan): Promise<Launch>;
  revise(launch: Launch, plan: LaunchPlan): Promise<Launch>;
  amend?(launch: Launch, plan: LaunchPlan, steps: Record<string, StepState>): Promise<Launch>;
  approve(launch: Launch): Promise<Launch>;
  claim(launch: Launch, key: string, attempt: string): Promise<boolean>;
  finish(launch: Launch, key: string, attempt: string, state: StepState): Promise<void>;
  reconcile?(launch:Launch,key:string,expected:StepState,state:StepState):Promise<void>;
  retryRejected?(launch:Launch,key:string,expected:StepState,validatedAt:string):Promise<void>;
  releaseRetry?(launch:Launch,key:string,expected:StepState):Promise<void>;
  list(query?: LaunchListQuery): Promise<LaunchPage>;
}
export function launchStore(sql: Sql, owner: BoundAccount): LaunchStore {
  const read = async (id: string) => {
    const rows = await sql`SELECT * FROM campaign_launches WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId}`;
    if (!rows.length) throw new Error("Campaign proposal unavailable for this user/workspace.");
    return fromRow(rows[0]);
  };
  const find = async (requestId: string, inputHash: string) => {
    const rows = await sql`SELECT * FROM campaign_launches WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND request_id=${requestId}`;
    if (!rows.length) return null;
    if (rows[0].input_hash !== inputHash) throw new Error("This requestId was already used for another proposal. Reopen the saved proposal or use a new requestId.");
    return fromRow(rows[0]);
  };
  return {
    read, find,
    async progress(launch) {
      const rows = await sql`SELECT steps,approved_at,cancelled_at FROM campaign_launches
        WHERE id=${launch.id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId}
        AND revision=${launch.revision} AND plan_hash=${launch.hash}`;
      if (!rows.length) throw new Error("The approved proposal is no longer available at this revision.");
      return { ...launch, steps: json(rows[0].steps), cancelledAt:rows[0].cancelled_at?new Date(String(rows[0].cancelled_at)).toISOString():null, approvedAt: rows[0].approved_at ? new Date(String(rows[0].approved_at)).toISOString() : null };
    },
    async create(requestId, inputHash, plan) {
      const existing=await find(requestId,inputHash);
      if(existing)return existing;
      const id = crypto.randomUUID(), hash = await hashPlan(plan);
      const rows = await sql`INSERT INTO campaign_launches (id,org_id,workspace_id,clerk_user_id,request_id,input_hash,plan_hash,plan,steps)
        SELECT ${id},${owner.orgId},${owner.workspaceId??owner.orgId},${owner.clerkUserId},${requestId},${inputHash},${hash},${JSON.stringify(plan)}::jsonb,${JSON.stringify(initialSteps(plan))}::jsonb
        WHERE launcher_lock_plan_media(${owner.orgId}::uuid,${owner.workspaceId??owner.orgId}::uuid,${owner.clerkUserId},${JSON.stringify(plan)}::jsonb)
        ON CONFLICT (org_id,clerk_user_id,request_id) DO NOTHING RETURNING *`;
      if (rows.length) return fromRow(rows[0]);
      const previous = await find(requestId, inputHash);
      if (!previous) throw new Error("Unable to save this proposal.");
      return previous;
    },
    async revise(launch, plan) {
      const hash = await hashPlan(plan);
      const rows = await sql`UPDATE campaign_launches SET plan=${JSON.stringify(plan)}::jsonb,steps=${JSON.stringify(initialSteps(plan))}::jsonb,
        plan_hash=${hash},revision=revision+1,updated_at=now()
        WHERE id=${launch.id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND revision=${launch.revision}
        AND plan_hash=${launch.hash} AND cancelled_at IS NULL AND approved_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM jsonb_each(steps) step WHERE step.value->>'status'='succeeded')
        AND launcher_lock_plan_media(${owner.orgId}::uuid,${owner.workspaceId??owner.orgId}::uuid,${owner.clerkUserId},${JSON.stringify(plan)}::jsonb) RETURNING *`;
      if (!rows.length) throw new Error("The proposal changed or has already been approved. Reopen it before editing.");
      return fromRow(rows[0]);
    },
    async amend(launch, plan, steps) {
      const hash = await hashPlan(plan);
      const rows = await sql`WITH amended AS (
          UPDATE campaign_launches SET plan=${JSON.stringify(plan)}::jsonb,steps=${JSON.stringify(steps)}::jsonb,plan_hash=${hash},revision=revision+1,approved_at=NULL,updated_at=now()
          WHERE id=${launch.id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND revision=${launch.revision}
          AND plan_hash=${launch.hash} AND (approved_at IS NOT NULL)=${launch.approvedAt !== null} AND cancelled_at IS NULL AND steps=${JSON.stringify(launch.steps)}::jsonb
          AND NOT EXISTS (SELECT 1 FROM launcher_runs WHERE launch_id=${launch.id} AND lease_until>now())
          AND launcher_lock_plan_media(${owner.orgId}::uuid,${owner.workspaceId??owner.orgId}::uuid,${owner.clerkUserId},${JSON.stringify({ assets: assetsInUse(plan, steps) })}::jsonb) RETURNING *),
        runs AS (UPDATE launcher_runs r SET revision=a.revision,plan_hash=a.plan_hash,state=CASE WHEN r.state='cancelled' THEN r.state ELSE 'blocked' END,error='Amended revision awaits approval.'
          FROM amended a WHERE r.launch_id=a.id RETURNING r.launch_id)
        SELECT * FROM amended`;
      if (!rows.length) throw new Error("The launch changed, is running or was cancelled. Reopen it before amending.");
      return fromRow(rows[0]);
    },
    async approve(launch) {
      const rows = await sql`UPDATE campaign_launches SET approved_at=COALESCE(approved_at,now()),updated_at=now()
        WHERE id=${launch.id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND revision=${launch.revision} AND cancelled_at IS NULL AND plan_hash=${launch.hash} RETURNING *`;
      if (!rows.length) throw new Error("Approval is stale. Reopen and review the current proposal.");
      return fromRow(rows[0]);
    },
    async claim(launch, key, attempt) {
      const state = JSON.stringify({ status: "running", startedAt: new Date().toISOString(), attempt });
      const rows = await sql`UPDATE campaign_launches SET steps=jsonb_set(steps,ARRAY[${key}],jsonb_strip_nulls(jsonb_build_object('recovery',steps->${key}->'recovery','superseded',steps->${key}->'superseded')) || ${state}::jsonb),updated_at=now()
        WHERE id=${launch.id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND revision=${launch.revision}
        AND plan_hash=${launch.hash} AND cancelled_at IS NULL AND approved_at IS NOT NULL AND steps->${key}->>'status' IN ('pending','waiting')
        AND (steps->${key}->>'retryAt' IS NULL OR (steps->${key}->>'retryAt')::timestamptz<=now()) RETURNING id`;
      return rows.length > 0;
    },
    async finish(launch, key, attempt, state) {
      await sql`UPDATE campaign_launches SET steps=jsonb_set(steps,ARRAY[${key}],jsonb_strip_nulls(jsonb_build_object('recovery',steps->${key}->'recovery','superseded',steps->${key}->'superseded')) || ${JSON.stringify({ ...state, attempt })}::jsonb),updated_at=now()
        WHERE id=${launch.id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND revision=${launch.revision}
        AND plan_hash=${launch.hash} AND steps->${key}->>'status'='running' AND steps->${key}->>'attempt'=${attempt}`;
    },
    async reconcile(launch,key,expected,state){
      const rows=await sql`UPDATE campaign_launches SET steps=jsonb_set(steps,ARRAY[${key}],${JSON.stringify(state)}::jsonb),updated_at=now()
        WHERE id=${launch.id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId}
        AND revision=${launch.revision} AND plan_hash=${launch.hash} AND approved_at IS NOT NULL
        AND (steps->${key}->>'status'='unknown' OR (steps->${key}->>'status'='running' AND (steps->${key}->>'startedAt')::timestamptz<now()-interval '180 seconds'))
        AND steps->${key}=${JSON.stringify(expected)}::jsonb RETURNING id`;
      if(!rows.length)throw new Error('The saved receipt changed while reconciling. Reopen this launch.');
    },
    async retryRejected(launch,key,expected,validatedAt){
      if(expected.status!=='blocked'||!expected.attempt)throw new Error('A blocked attempt is required.');
      const state:StepState={...expected,recovery:{attempt:expected.attempt,validatedAt,rejection:expected.result,awaitingContinuation:true}};
      const rows=await sql`UPDATE campaign_launches SET steps=jsonb_set(steps,ARRAY[${key}],${JSON.stringify(state)}::jsonb),updated_at=now()
        WHERE id=${launch.id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId}
        AND revision=${launch.revision} AND plan_hash=${launch.hash} AND approved_at IS NOT NULL AND cancelled_at IS NULL
        AND steps->${key}->>'status'='blocked' AND steps->${key}=${JSON.stringify(expected)}::jsonb
        AND NOT EXISTS (SELECT 1 FROM launcher_runs WHERE launch_id=${launch.id} AND lease_until>now()) RETURNING id`;
      if(!rows.length)throw new Error('This attempt changed, the launch was closed, or execution is still in progress. Reopen this launch before retrying.');
    },
    async releaseRetry(launch,key,expected){
      if(expected.status!=='blocked'||expected.recovery?.awaitingContinuation!==true)throw new Error('This step has no validated recovery awaiting explicit continuation.');
      const {awaitingContinuation:_,...recovery}=expected.recovery;
      const state:StepState={status:'pending',recovery};
      const rows=await sql`UPDATE campaign_launches SET steps=jsonb_set(steps,ARRAY[${key}],${JSON.stringify(state)}::jsonb),updated_at=now()
        WHERE id=${launch.id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId}
        AND revision=${launch.revision} AND plan_hash=${launch.hash} AND approved_at IS NOT NULL AND cancelled_at IS NULL
        AND steps->${key}->>'status'='blocked' AND steps->${key}=${JSON.stringify(expected)}::jsonb RETURNING id`;
      if(!rows.length)throw new Error('The validated recovery changed. Reopen the launch before continuing.');
    },
    async list(query = {}) {
      const batch = query.status ? LIST_BATCH : LAUNCH_PAGE, platform = query.platform ?? null, launches: ListedLaunch[] = [];
      let after = query.cursor ? decodeCursor(query.cursor) : null, scanned = 0;
      for (;;) {
        const rows = await sql`SELECT id,revision,plan->>'title' AS title,plan->>'intent' AS intent,(plan->>'activate')::boolean AS activate,approved_at,cancelled_at,created_at,updated_at,
            to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS position,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t->'id','platform',t->'platform','steps',
              COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s->'id','phase',s->'phase')) FROM jsonb_array_elements(t->'steps') s),'[]'::jsonb)))
              FROM jsonb_array_elements(plan->'targets') t),'[]'::jsonb) AS targets,
            COALESCE((SELECT jsonb_object_agg(k,jsonb_build_object('status',v->'status','startedAt',v->'startedAt')) FROM jsonb_each(steps) AS e(k,v)),'{}'::jsonb) AS states
          FROM campaign_launches WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId}
            AND (${after?.at ?? null}::timestamptz IS NULL OR (created_at,id) < (${after?.at ?? null}::timestamptz,${after?.id ?? null}::uuid))
            AND (${platform}::text IS NULL OR plan->'targets' @> jsonb_build_array(jsonb_build_object('platform',${platform}::text)))
          ORDER BY created_at DESC, id DESC LIMIT ${batch + 1}`;
        for (const [i, row] of rows.slice(0, batch).entries()) {
          const launch = listed(row);
          after = { at: String(row.position), id: launch.id }; scanned++;
          if (!query.status || launch.status === query.status) launches.push(launch);
          if (launches.length === LAUNCH_PAGE) return { launches, nextCursor: i < rows.length - 1 ? encodeCursor(after.at, after.id) : null };
        }
        if (rows.length <= batch) return { launches, nextCursor: null };
        if (scanned >= LIST_SCAN) return { launches, nextCursor: encodeCursor(after!.at, after!.id) };
      }
    },
  };
}
