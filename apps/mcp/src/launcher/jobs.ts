import { LAUNCHER_LIMITS } from '@get-mcp-ads/db/launcher';
import type { Sql } from '../db';
import type { Env, BoundAccount } from '../types';
import { stepKey, type Launch } from './schema';
import { launchStore } from './store';
import { mediaPeriod, importOne, purgeMedia, settleImport } from './media-store';
import { callTool } from '../gateway';
import { launcherOwner } from './access';
import { purgeReleasedMedia } from './media-lifecycle';
import { IMPORT_MEMORY, MemoryBusy, withMemory } from './memory';

export { launchAdCount } from './ad-count';
import { launchAdCount } from './ad-count';
export async function settleRun(sql:Sql,owner:BoundAccount,id:string){
  const launch=await launchStore(sql,owner).read(id);
  const confirmed=launchAdCount(launch,key=>launch.steps[key]?.status==='succeeded');
  const reserved=launchAdCount(launch,key=>launch.steps[key]?.status!=='succeeded'&&(!launch.cancelledAt||['running','unknown'].includes(launch.steps[key]?.status)));
  await sql`UPDATE launcher_runs SET confirmed_ads=${confirmed},reserved_ads=${reserved} WHERE launch_id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId}`;
}
export async function cancelLaunch(sql:Sql,owner:BoundAccount,launch:Launch){
  const rows=await sql`UPDATE campaign_launches SET cancelled_at=COALESCE(cancelled_at,now()),updated_at=now() WHERE id=${launch.id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND revision=${launch.revision} AND plan_hash=${launch.hash} RETURNING id`;
  if(!rows.length)throw new Error('This proposal changed. Review its current revision before cancelling.');
  await sql`UPDATE launcher_runs SET state='cancelled',error='Cancelled by the user.' WHERE launch_id=${launch.id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId}`;
  await settleRun(sql,owner,launch.id);
  return launchStore(sql,owner).read(launch.id);
}
export async function reserveLaunch(sql:Sql,env:Env,owner:BoundAccount,launch:Launch) {
  if(!env.LAUNCHER_QUEUE)throw new Error('Background execution is not configured.');
  const limits=LAUNCHER_LIMITS[owner.plan],period=await mediaPeriod(sql,owner);
  await sql`SELECT launcher_approve_run(${launch.id},${owner.orgId},${owner.clerkUserId},${launch.revision},${launch.hash},${period.start},${launchAdCount(launch)},${limits.monthlyAds},${owner.workspaceId??owner.orgId}::uuid)`;
}
export async function scheduleLaunch(sql:Sql,env:Env,owner:BoundAccount,launch:Launch) {
  if(!launch.approvedAt)throw new Error('Review and approve this proposal before executing it.');
  await reserveLaunch(sql,env,owner,launch);
  await sql`UPDATE launcher_runs SET state='queued',error=NULL,next_at=now(),attempts=0 WHERE launch_id=${launch.id} AND org_id=${owner.orgId} AND user_id=${owner.clerkUserId} AND revision=${launch.revision} AND plan_hash=${launch.hash} AND state='blocked' AND (lease_until IS NULL OR lease_until<now())`;
  await env.LAUNCHER_QUEUE!.send({kind:'launch',id:launch.id}).catch(()=>{});
}
async function ownerFor(sql:Sql,orgId:string,userId:string,workspaceId:string):Promise<BoundAccount|null> {
  try{return await launcherOwner(sql,{orgId,clerkUserId:userId,workspaceId},true);}catch{return null;}
}
export function nextPass(before:Launch,view:{nextRetryAt?:unknown;targets?:{steps?:{status?:string}[]}[]}|undefined){
  const done=before.plan.targets.reduce((n,t)=>n+t.steps.filter(s=>before.steps[stepKey(t,s)]?.status==='succeeded').length,0);
  const after=Array.isArray(view?.targets)?view!.targets!.reduce((n,t)=>n+(t.steps??[]).filter(s=>s.status==='succeeded').length,0):0;
  const progressed=after>done,retryAt=typeof view?.nextRetryAt==='string'?Date.parse(view.nextRetryAt):NaN;
  return {progressed,delay:Number.isFinite(retryAt)?Math.max(15,Math.min(900,Math.ceil((retryAt-Date.now())/1000))):progressed?2:15};
}
const BACKGROUND_BUDGET_MS=4*60_000;
export async function runLaunchJob(sql:Sql,env:Env,id:string) {
  const [run]=await sql`SELECT r.* FROM launcher_runs r JOIN campaign_launches c ON c.id=r.launch_id AND c.revision=r.revision AND c.plan_hash=r.plan_hash WHERE r.launch_id=${id} AND c.approved_at IS NOT NULL AND c.cancelled_at IS NULL`;if(!run)return;
  const owner=await ownerFor(sql,run.org_id,run.user_id,run.workspace_id);
  if(!owner||!LAUNCHER_LIMITS[owner.plan].files){await sql`UPDATE launcher_runs SET state='blocked',error='Workspace membership or paid Launcher access is missing.' WHERE launch_id=${id}`;return;}
  const lease=crypto.randomUUID();
  const [claimed]=await sql`SELECT launcher_claim_run(${id},${lease},${LAUNCHER_LIMITS[owner.plan].concurrentRuns}) AS claimed`;
  if(!claimed?.claimed)return;
  try {
    const started=Date.now();
    let launch:Launch,result:Awaited<ReturnType<typeof callTool>>,data:any,state:string,progressed:boolean,delay:number;
    for(;;){
      launch=await launchStore(sql,owner).read(id);
      if(launch.revision!==run.revision||launch.hash!==run.plan_hash||!launch.approvedAt)throw new Error('Approved revision is unavailable.');
      result=await callTool('continue_campaign_launch',{id,revision:launch.revision,approvalHash:launch.hash},owner,sql,env,undefined,{ui:false},{launcherBackground:true});
      data=(result as any).structuredContent;
      state=result.isError?'blocked':data?.needsContinuation?'waiting':data?.status==='needs_attention'?'blocked':['created_paused','completed','activation_submitted'].includes(data?.status)?'complete':'waiting';
      ({progressed,delay}=nextPass(launch,data));
      if(state!=='waiting'||!progressed||delay>2||Date.now()-started>=BACKGROUND_BUDGET_MS)break;
      const [held]=await sql`UPDATE launcher_runs SET lease_until=now()+interval '2 minutes' WHERE launch_id=${id} AND lease_id=${lease} AND state<>'cancelled' RETURNING launch_id`;
      if(!held)return;
    }
    await sql`UPDATE launcher_runs SET state=CASE WHEN state='cancelled' THEN 'cancelled' ELSE ${state} END,lease_id=NULL,lease_until=NULL,next_at=now()+${delay}*interval '1 second',attempts=CASE WHEN ${progressed} THEN 0 ELSE attempts END,error=${result.isError?'Execution needs attention. Open the saved launch for details.':null} WHERE launch_id=${id} AND lease_id=${lease}`;
    if(state==='waiting')await env.LAUNCHER_QUEUE?.send({kind:'launch',id},{delaySeconds:delay});
  } catch {
    await sql`UPDATE launcher_runs SET state=CASE WHEN state='cancelled' THEN 'cancelled' ELSE 'waiting' END,lease_id=NULL,lease_until=NULL,next_at=now()+interval '30 seconds',error='Background execution interrupted; saved checkpoints will be inspected.' WHERE launch_id=${id} AND lease_id=${lease}`;
  }finally{await settleRun(sql,owner,id);}
}
export async function sweepLauncher(sql:Sql,env:Env) {
  if(!env.LAUNCHER_QUEUE||!env.LAUNCHER_MEDIA)return;
  await purgeMedia(sql,env);
  await purgeReleasedMedia(sql,env);
  await sql`DELETE FROM launcher_media_pickers WHERE expires_at<now()-interval '7 days'`;
  await sql`DELETE FROM launcher_drive_selections WHERE expires_at<now()`;
  await sql`UPDATE launcher_runs SET state='blocked',error='Background retry limit reached. Inspect saved results before resuming.' WHERE attempts>=720 AND state IN ('queued','running','waiting') AND (lease_until IS NULL OR lease_until<now())`;
  const exhausted=await sql`UPDATE launcher_media SET state='failed',error='Transfer retry limit reached. Reopen this import.' WHERE attempts>=4 AND state IN ('queued','importing') AND (lease_until IS NULL OR lease_until<now()) RETURNING import_id`;
  for(const row of exhausted)await settleImport(sql,row.import_id);
  const media=await sql`SELECT id FROM launcher_media WHERE state IN ('queued','importing') AND source->>'provider' IN ('google_drive','dropbox','figma','frameio','keepeek','sharepoint') AND expires_at>now() AND attempts<4 AND (lease_until IS NULL OR lease_until<now()) ORDER BY created_at LIMIT 100`;
  const launches=await sql`SELECT launch_id AS id FROM launcher_runs WHERE state IN ('queued','running','waiting') AND attempts<720 AND next_at<=now() AND (lease_until IS NULL OR lease_until<now()) ORDER BY created_at LIMIT 100`;
  for(const row of media)await env.LAUNCHER_QUEUE.send({kind:'media',id:row.id});
  for(const row of launches)await env.LAUNCHER_QUEUE.send({kind:'launch',id:row.id});
}
export async function processLauncherMessage(sql:Sql,env:Env,body:{kind:'media'|'launch';id:string}) {
  if(!body||!['media','launch'].includes(body.kind)||!/^[a-f\d-]{36}$/i.test(body.id))throw new Error('Invalid Launcher job.');
  if(body.kind==='media'){
    try{await withMemory(IMPORT_MEMORY,()=>importOne(sql,env,body.id),60_000);}
    catch(e){if(!(e instanceof MemoryBusy))throw e;await env.LAUNCHER_QUEUE?.send(body,{delaySeconds:30});}
  }else await runLaunchJob(sql,env,body.id);
}
