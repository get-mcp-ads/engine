import { CLOUD_PROVIDERS, LAUNCHER_LIMITS } from '@get-mcp-ads/db/launcher';
import { periodStart, periodEnd } from '@get-mcp-ads/db/plans';
import { sha256Hex, type Sql } from '../db';
import type { BoundAccount, Env } from '../types';
import { canonical } from './store';
import { MediaError, sourceMetadata, sourceMetadataBatch, sourceDownload, type SourceFile } from './cloud';
import { checkMediaSize, storeStream } from './storage';
import { launcherOwner } from './access';

export type MediaRecord = {id:string;import_id:string;org_id:string;user_id:string;name:string;mime_type:string;byte_length:number;source:SourceFile;state:string;object_key:string|null;sha256:string|null;expires_at:string;multipart_id:string|null;attempts:number;error:string|null};
const parseRow=(row:any):MediaRecord=>({...row,byte_length:Number(row.byte_length),source:typeof row.source==='string'?JSON.parse(row.source):row.source,expires_at:new Date(row.expires_at).toISOString()});
export async function mediaRecord(sql:Sql,owner:Pick<BoundAccount,'orgId'|'clerkUserId'|'workspaceId'>,id:string) {
  const [row]=await sql`SELECT * FROM launcher_media WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId}`;
  if(!row)throw new MediaError('MEDIA_NOT_FOUND','This medium is not available to this user and workspace.');
  if(row.replacement_id){
    const [replacement]=await sql`SELECT * FROM launcher_media WHERE id=${row.replacement_id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId} AND sha256=${row.sha256} AND byte_length=${row.byte_length} AND mime_type=${row.mime_type} AND state='ready' AND expires_at>now()`;
    if(replacement)return {...parseRow(replacement),id:row.id};
  }
  return parseRow(row);
}
export async function mediaPeriod(sql:Sql,owner:BoundAccount) {
  const [org]=await sql`SELECT current_period_end,created_at FROM orgs WHERE id=${owner.orgId}`;
  const anchor=new Date(org?.current_period_end??org?.created_at??owner.orgCreatedAt);
  return {start:periodStart(anchor).toISOString(),end:periodEnd(anchor).toISOString()};
}
export async function importSelection(sql:Sql,env:Env,owner:BoundAccount,requestId:string,selection:SourceFile[]) {
  if(!env.LAUNCHER_MEDIA || !env.LAUNCHER_QUEUE)throw new MediaError('MEDIA_CONFIG','Media storage and background processing are not configured.');
  const limits=LAUNCHER_LIMITS[owner.plan];
  if(!limits.files)throw new MediaError('PLAN_REQUIRED','Media imports require Pro or higher. Your existing drafts remain saved.');
  if(selection.length>limits.files)throw new MediaError('BATCH_FILES',`Selected ${selection.length} files; your plan allows ${limits.files}. Reduce the selection or review a higher plan.`);
  const hash=await sha256Hex(canonical(selection.map(canonical).sort()));
  const [prior]=await sql`SELECT id,input_hash FROM launcher_imports WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId} AND request_id=${requestId}`;
  if(prior){if(prior.input_hash!==hash&&prior.input_hash!==await sha256Hex(canonical(selection)))throw new MediaError('REQUEST_CONFLICT','Use a new request ID for a different selection.');return importView(sql,owner,prior.id);}
  const files=[];let bytes=0;
  const metadataBatch=await sourceMetadataBatch(sql,env,owner,selection);
  for(let i=0;i<selection.length;i++){
    const source=selection[i],metadata=metadataBatch[i];
    if(metadata.folder||metadata.version!==source.version)throw new MediaError('SOURCE_CHANGED','A selected source changed. List it again before importing.');
    checkMediaSize(metadata.mimeType,metadata.byteLength);bytes+=metadata.byteLength;
    files.push({...metadata,id:crypto.randomUUID(),source:metadata.source});
  }
  if(new Set(files.map(f=>canonical([f.source.provider,f.source.connectionId,f.source.fileId,f.source.version]))).size!==selection.length)throw new MediaError('DUPLICATE_MEDIA','Select each physical file version only once. Reuse it across ads later.');
  if(bytes>limits.batchBytes)throw new MediaError('BATCH_BYTES',`Selection is ${bytes} bytes; this plan allows ${limits.batchBytes} bytes per lot.`);
  const period=await mediaPeriod(sql,owner),id=crypto.randomUUID();
  const [row]=await sql`SELECT launcher_reserve_import(${id},${owner.orgId},${owner.clerkUserId},${requestId},${hash},${period.start},${bytes},${limits.monthlyBytes},${Number(env.LAUNCHER_STORAGE_LIMIT_BYTES??100_000_000_000)},${JSON.stringify(files)}::jsonb,${owner.workspaceId??owner.orgId}::uuid) AS id`;
  for(const f of files)await env.LAUNCHER_QUEUE.send({kind:'media',id:f.id}).catch(()=>{});
  return importView(sql,owner,row.id);
}
function cloudSource(value:unknown){
  let parsed:unknown=value;
  if(typeof value==='string'){try{parsed=JSON.parse(value);}catch{return undefined;}}
  if(!parsed||typeof parsed!=='object'||!(CLOUD_PROVIDERS as readonly string[]).includes(String((parsed as {provider?:unknown}).provider)))return undefined;
  const {figmaExport:_sealed,...source}=parsed as Record<string,unknown>;
  return source;
}
export async function importView(sql:Sql,owner:BoundAccount,id:string) {
  const [batch]=await sql`SELECT id,state,reserved_bytes,consumed_bytes,expires_at FROM launcher_imports WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId}`;
  if(!batch)throw new MediaError('IMPORT_NOT_FOUND','This import is unavailable.');
  const files=await sql`SELECT id,name,mime_type,byte_length,state,error,sha256,expires_at,source FROM launcher_media WHERE import_id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId} ORDER BY created_at,id`;
  return {import:batch,files:files.map(({source,...r})=>{const exact=cloudSource(source);return {...r,byte_length:Number(r.byte_length),...(exact?{source:exact}:{})};}),nextAction:files.some(f=>f.state==='ready')?'Use ready file IDs as asset.mediaId in prepare_campaign_launch. Keep pending/failed files visible. Source files have not been changed.':files.some(f=>['queued','importing','uploading'].includes(f.state))?'Transfers are unfinished. Reopen this saved import; do not start a duplicate lot.':'No temporary file is currently ready. Reuse saved native media IDs where compatible, or import the originals again. Source files have not been changed.'};
}
export async function importOne(sql:Sql,env:Env,id:string) {
  if(!env.LAUNCHER_MEDIA)return;
  const lease=crypto.randomUUID();
  const [row]=await sql`UPDATE launcher_media SET state='importing',lease_id=${lease},lease_until=now()+interval '12 minutes',attempts=attempts+1
    WHERE id=${id} AND state IN ('queued','importing') AND expires_at>now() AND attempts<4 AND (lease_until IS NULL OR lease_until<now()) RETURNING *`;
  if(!row)return;
  const file=parseRow(row),owner={orgId:file.org_id,clerkUserId:file.user_id,workspaceId:row.workspace_id as string};
  const key=`${file.org_id}/${file.id}/${lease}`;
  try {
    await launcherOwner(sql,owner,true);
    if(file.multipart_id&&file.object_key)await env.LAUNCHER_MEDIA.resumeMultipartUpload(file.object_key,file.multipart_id).abort().catch(()=>{});
    if(file.object_key)await env.LAUNCHER_MEDIA.delete(file.object_key);
    const before=await sourceMetadata(sql,env,owner,file.source);
    if(before.version!==file.source.version||before.byteLength!==file.byte_length)throw new MediaError('SOURCE_CHANGED','Source version changed before import.');
    const transferSource=before.source;
    const response=await sourceDownload(sql,env,owner,transferSource,file.byte_length);
    if(!response.body)throw new MediaError('SOURCE_EMPTY','The provider returned no file.');
    const saved=await storeStream(env.LAUNCHER_MEDIA,key,response.body,file.mime_type,file.byte_length,file.expires_at,{
      started:async uploadId=>{const rows=await sql`UPDATE launcher_media SET object_key=${key},multipart_id=${uploadId} WHERE id=${id} AND lease_id=${lease} AND state='importing' AND expires_at>now() RETURNING id`;if(!rows.length)throw new MediaError('IMPORT_CANCELLED','Import stopped before transfer.');},
      part:async(part,total)=>{const rows=await sql`UPDATE launcher_media SET uploaded_bytes=GREATEST(uploaded_bytes,${Math.min(total,file.byte_length)}),parts=parts||${JSON.stringify([part])}::jsonb WHERE id=${id} AND lease_id=${lease} AND state='importing' AND expires_at>now() RETURNING id`;if(!rows.length)throw new MediaError('IMPORT_CANCELLED','Import stopped during transfer.');},
      verify:async()=>{const after=await sourceMetadata(sql,env,owner,transferSource);if(after.version!==file.source.version||after.byteLength!==file.byte_length)throw new MediaError('SOURCE_CHANGED','Source changed while copying. Select its current version.');},
      measured:async measure=>{await sql`SELECT launcher_note_received(${id}::uuid,${lease}::uuid,${measure.receivedBytes}::bigint)`;console.log(JSON.stringify({event:'launcher_media_transfer',mediaId:id,provider:file.source.provider,attempt:file.attempts,...measure}));},
    });
    const committed=await sql`UPDATE launcher_media SET state='ready',sha256=${saved.sha256},uploaded_bytes=byte_length,multipart_id=NULL,parts='[]'::jsonb,lease_id=NULL,lease_until=NULL,error=NULL WHERE id=${id} AND lease_id=${lease} AND state='importing' AND expires_at>now() RETURNING id`;
    if(!committed.length){await env.LAUNCHER_MEDIA.delete(key);throw new MediaError('MEDIA_EXPIRED','Import expired or was cancelled.');}
  } catch(error){
    const delay=error instanceof MediaError?error.retryAfter:error instanceof TypeError||error instanceof DOMException?30:undefined;
    const retry=delay&&file.attempts<4;
    await sql`UPDATE launcher_media SET state=CASE WHEN state='cancelled' THEN 'cancelled' ELSE ${retry?'queued':'failed'} END,error=${error instanceof MediaError?error.message:'Media transfer could not complete. Reopen this import before retrying.'},lease_id=NULL,lease_until=CASE WHEN state='cancelled' OR ${!retry} THEN NULL ELSE LEAST(now()+${retry?delay!:0}*interval '1 second',expires_at) END WHERE id=${id} AND lease_id=${lease}`;
    if(retry)await env.LAUNCHER_QUEUE?.send({kind:'media',id},{delaySeconds:Math.min(3600,delay!)}).catch(()=>{});
  }
  await settleImport(sql,file.import_id);
}
export async function settleImport(sql:Sql,id:string) {
  await sql`UPDATE launcher_imports SET
    consumed_bytes=(SELECT COALESCE(sum(CASE WHEN state IN ('ready','purged') AND sha256 IS NOT NULL THEN byte_length ELSE GREATEST(received_bytes,uploaded_bytes) END),0) FROM launcher_media WHERE import_id=${id}),
    reserved_bytes=(SELECT COALESCE(sum(CASE WHEN state IN ('queued','importing','uploading') THEN byte_length-GREATEST(received_bytes,uploaded_bytes) ELSE 0 END),0) FROM launcher_media WHERE import_id=${id}),
    state=CASE WHEN state='cancelled' THEN 'cancelled' WHEN EXISTS(SELECT 1 FROM launcher_media WHERE import_id=${id} AND state IN ('queued','importing','uploading')) THEN 'running' WHEN EXISTS(SELECT 1 FROM launcher_media WHERE import_id=${id} AND state='failed') THEN 'failed' WHEN expires_at<=now() THEN 'expired' ELSE 'ready' END
    WHERE id=${id}`;
}
export async function purgeMedia(sql:Sql,env:Env) {
  if(!env.LAUNCHER_MEDIA)return;
  const rows=await sql`SELECT * FROM launcher_media WHERE expires_at<=now() AND state<>'purged' AND (lease_until IS NULL OR lease_until<now()) ORDER BY expires_at LIMIT 100`;
  for(const row of rows){
    if(row.object_key){if(row.multipart_id)await env.LAUNCHER_MEDIA.resumeMultipartUpload(row.object_key,row.multipart_id).abort().catch(()=>{});await env.LAUNCHER_MEDIA.delete(row.object_key);}
    await sql`UPDATE launcher_media SET state='purged',multipart_id=NULL,parts='[]'::jsonb WHERE id=${row.id}`;
    await settleImport(sql,row.import_id);
  }
  await sql`DELETE FROM launcher_oauth_states WHERE expires_at<now()`;
  await sql`DELETE FROM launcher_cost_windows WHERE expires_at<now()-interval '7 days'`;
}

export async function restoreMedia(sql:Sql,owner:BoundAccount,expiredId:string,replacementId:string){
  const [original]=await sql`SELECT * FROM launcher_media WHERE id=${expiredId} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId}`;
  const replacement=await mediaRecord(sql,owner,replacementId);
  if(!original||expiredId===replacementId||!original.sha256||replacement.state!=='ready'||Date.parse(replacement.expires_at)<=Date.now()||original.sha256!==replacement.sha256||Number(original.byte_length)!==replacement.byte_length||original.mime_type!==replacement.mime_type)throw new MediaError('REPLACEMENT_CHANGED','Replacement must contain the exact approved bytes, size and type. Different media requires a new proposal and approval.');
  const [actual]=await sql`SELECT id FROM launcher_media WHERE object_key=${replacement.object_key} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId} AND state='ready' AND expires_at>now()`;
  if(!actual)throw new MediaError('MEDIA_EXPIRED','Replacement expired.');
  await sql`UPDATE launcher_media SET replacement_id=${actual.id} WHERE id=${expiredId} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId}`;
  await sql`UPDATE campaign_launches c SET steps=(SELECT jsonb_object_agg(e.key,CASE WHEN e.value->>'status'='blocked' AND e.value->>'retryableMedia'='true' THEN '{"status":"pending"}'::jsonb ELSE e.value END) FROM jsonb_each(c.steps) e),updated_at=now()
    WHERE c.org_id=${owner.orgId} AND c.workspace_id=${owner.workspaceId??owner.orgId} AND c.clerk_user_id=${owner.clerkUserId} AND c.approved_at IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(c.plan->'assets') a WHERE a->>'mediaId'=${expiredId})`;
  return {restoredMediaId:expiredId,replacementMediaId:actual.id,sha256:original.sha256,expiresAt:replacement.expires_at,nextAction:'Reopen and continue the saved launch. Its approval and completed native steps were preserved. No advertising operation was performed by restoration.'};
}
