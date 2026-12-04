import type { Sql } from '../db';
import type { BoundAccount, Env } from '../types';
import type { LaunchPlan, Step } from './schema';
import { mediaRecord, settleImport } from './media-store';
import { createHash } from 'node:crypto';
import { MediaError } from './cloud';
import { decodeAsset, importAssets, inspectAttachment } from './media';
import { storeStream } from './storage';
import { LAUNCHER_LIMITS } from '@get-mcp-ads/db/launcher';
import { mediaPeriod } from './media-store';
import { sha256Hex } from '../db';
import { canonical } from './store';
import { storedDimensions } from './media-dimensions';
import { snapSizedAssetIds } from './snapchat';

export async function freezeMedia(plan:LaunchPlan,sql:Sql,env:Env,owner:BoundAccount,requestId:string):Promise<LaunchPlan> {
  if(plan.assets.length>LAUNCHER_LIMITS[owner.plan].files)throw new MediaError('BATCH_FILES',`Your plan allows ${LAUNCHER_LIMITS[owner.plan].files} selected media per launch.`);
  if(!plan.assets.length)return plan;
  if(plan.assets.some(a=>!a.native)&&!env.LAUNCHER_MEDIA)throw new MediaError('MEDIA_CONFIG','Private media storage is not configured.');
  const direct=plan.assets.filter(asset=>!asset.mediaId&&!asset.native);
  const sourceHash=await sha256Hex(canonical(direct));
  const raw=(await sha256Hex('launcher-chat:'+requestId)).slice(0,32);
  const stableId=`${raw.slice(0,8)}-${raw.slice(8,12)}-4${raw.slice(13,16)}-a${raw.slice(17,20)}-${raw.slice(20)}`;
  const [prior]=direct.length?await sql`SELECT id,input_hash FROM launcher_imports WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId} AND request_id=${stableId}`:[];
  if(prior&&prior.input_hash!==sourceHash)throw new MediaError('REQUEST_CONFLICT','The attachment selection changed. Use a new preparation request ID.');
  const priorFiles=prior?await sql`SELECT * FROM launcher_media WHERE import_id=${prior.id}`:[];
  const sizes=new Map<string,number>();let total=0,directBytes=0;
  for(const asset of plan.assets){
    if(asset.native){sizes.set(asset.id,0);continue;}
    if(asset.mediaId){
      const record=await mediaRecord(sql,owner,asset.mediaId);
      assertReady(record,asset.mimeType);sizes.set(asset.id,record.byte_length);
    }else{
      const saved=priorFiles.find(r=>r.source.assetId===asset.id);
      const size=saved?Number(saved.byte_length):await inspectAttachment(asset,env);
      sizes.set(asset.id,size);directBytes+=size;
    }
    total+=sizes.get(asset.id)!;
  }
  if(total>LAUNCHER_LIMITS[owner.plan].batchBytes)throw new MediaError('BATCH_BYTES','Selected files exceed the plan volume per launch.');
  if(directBytes>24*1024*1024)throw new MediaError('DIRECT_UPLOAD_REQUIRED','These chat attachments exceed 24 MiB. Use prepare_launcher_upload or Drive, SharePoint or Dropbox to import the batch, then prepare using its media IDs.');
  function validateBinary(value:any){
    if(!value||typeof value!=='object')return;
    if(value.$asset&&value.field==='bytesBase64'){
      const asset=plan.assets.find(a=>a.id===value.$asset);
      if(asset&&(sizes.get(asset.id)??0)>(asset.mimeType.startsWith('image/')?5:16)*1024*1024)throw new MediaError('NATIVE_MEDIA_SIZE','This native binary upload cannot carry the selected file. Use the platform URL upload path or a compatible smaller file before approval.');
    }
    Object.values(value).forEach(validateBinary);
  }
  for(const target of plan.targets)for(const step of target.steps)validateBinary(step.arguments);
  let batchId=prior?.id as string|undefined;
  if(direct.length&&!batchId){
    const files=direct.map(asset=>({id:crypto.randomUUID(),name:asset.name,mimeType:asset.mimeType,byteLength:sizes.get(asset.id)!,source:{provider:'direct',assetId:asset.id}}));
    const period=await mediaPeriod(sql,owner);
    const [reserved]=await sql`SELECT launcher_reserve_import(${crypto.randomUUID()},${owner.orgId},${owner.clerkUserId},${stableId},${sourceHash},${period.start},${directBytes},${LAUNCHER_LIMITS[owner.plan].monthlyBytes},${Number(env.LAUNCHER_STORAGE_LIMIT_BYTES??100_000_000_000)},${JSON.stringify(files)}::jsonb,${owner.workspaceId??owner.orgId}::uuid) AS id`;
    batchId=reserved.id;
  }
  const rows=batchId?await sql`SELECT * FROM launcher_media WHERE import_id=${batchId}`:[];
  const assets=[],snapSized=snapSizedAssetIds(plan);
  for(const asset of plan.assets){
    if(asset.native){assets.push(asset);continue;}
    if(!env.LAUNCHER_MEDIA)throw new MediaError('MEDIA_CONFIG','Private media storage is not configured.');
    let mediaId=asset.mediaId;
    if(!mediaId){
      const row=rows.find(r=>r.source.assetId===asset.id)!;
      mediaId=row.id;
      if(row.state!=='ready'){
        const lease=crypto.randomUUID();
        const claimed=await sql`UPDATE launcher_media SET state='importing',lease_id=${lease},lease_until=now()+interval '2 minutes' WHERE id=${row.id} AND state IN ('queued','importing') AND expires_at>now() AND (lease_until IS NULL OR lease_until<now()) RETURNING id`;
        if(!claimed.length)throw new MediaError(row.state==='failed'?'MEDIA_FAILED':Date.parse(row.expires_at)<=Date.now()?'MEDIA_EXPIRED':'MEDIA_PENDING',`Attachment ${row.id} is ${row.state}. Inspect saved import ${batchId} with get_launcher_media_import. Reuse its ready media IDs; replace only failed or expired files.`);
        const expiresAt=new Date(row.expires_at).toISOString(),key=`${owner.orgId}/${row.id}/${lease}`;
        try{
          if(row.multipart_id&&row.object_key)await env.LAUNCHER_MEDIA.resumeMultipartUpload(row.object_key,row.multipart_id).abort().catch(()=>{});
          if(row.object_key)await env.LAUNCHER_MEDIA.delete(row.object_key);
          const imported=await importAssets({...plan,assets:[asset]},env,async(_asset,size)=>{await sql`SELECT launcher_note_received(${row.id}::uuid,${lease}::uuid,${size}::bigint)`;}),data=decodeAsset(imported.assets[0]);
          if(!asset.url)await sql`SELECT launcher_note_received(${row.id}::uuid,${lease}::uuid,${data.length}::bigint)`;
          if(data.length!==Number(row.byte_length))throw new MediaError('SOURCE_CHANGED','Attachment size changed after admission. Reopen its current version.');
          const saved=await storeStream(env.LAUNCHER_MEDIA,key,new ReadableStream({start(c){c.enqueue(data);c.close();}}),asset.mimeType,data.length,expiresAt,{
            started:async uploadId=>{const r=await sql`UPDATE launcher_media SET object_key=${key},multipart_id=${uploadId} WHERE id=${row.id} AND lease_id=${lease} AND state='importing' AND expires_at>now() RETURNING id`;if(!r.length)throw new MediaError('IMPORT_CANCELLED','Attachment import was cancelled.');},
            part:async(_part,n)=>{const r=await sql`UPDATE launcher_media SET uploaded_bytes=GREATEST(uploaded_bytes,${n}) WHERE id=${row.id} AND lease_id=${lease} AND state='importing' AND expires_at>now() RETURNING id`;if(!r.length)throw new MediaError('IMPORT_CANCELLED','Attachment import was cancelled.');},
            measured:async measure=>{console.log(JSON.stringify({event:'launcher_media_transfer',mediaId:row.id,provider:'direct',...measure}));},
          });
          const committed=await sql`UPDATE launcher_media SET state='ready',sha256=${saved.sha256},uploaded_bytes=byte_length,multipart_id=NULL,lease_id=NULL,lease_until=NULL WHERE id=${row.id} AND lease_id=${lease} AND state='importing' AND expires_at>now() RETURNING id`;
          if(!committed.length){await env.LAUNCHER_MEDIA.delete(key);throw new MediaError('IMPORT_CANCELLED','Attachment import expired or was cancelled.');}
        }catch(e){
          await sql`UPDATE launcher_media SET state=CASE WHEN state='cancelled' THEN 'cancelled' ELSE 'failed' END,lease_id=NULL,lease_until=NULL WHERE id=${row.id} AND lease_id=${lease}`;
          throw e;
        }finally{await settleImport(sql,batchId!);}
      }
    }
    const record=await mediaRecord(sql,owner,mediaId!);assertReady(record,asset.mimeType);
    const needsDimensions=plan.creativeGroups?.some(g=>g.media.some(m=>m.assetId===asset.id&&m.ratio))||snapSized.has(asset.id);
    const dimensions=needsDimensions?await storedDimensions(env.LAUNCHER_MEDIA,record.object_key!,asset.mimeType,record.byte_length):undefined;
    assets.push({id:asset.id,name:asset.name,mimeType:asset.mimeType,mediaId:record.id,frozen:{sha256:record.sha256!,byteLength:record.byte_length,expiresAt:record.expires_at,...(dimensions?{dimensions}:{})}});
  }
  return {...plan,assets};
}
function assertReady(record:Awaited<ReturnType<typeof mediaRecord>>,mimeType:string){
  if(record.state!=='ready'||Date.parse(record.expires_at)<=Date.now())throw new MediaError('MEDIA_EXPIRED','A selected medium is not ready or has expired. Reimport it or use a saved native media ID.');
  if(record.mime_type!==mimeType)throw new MediaError('MEDIA_TYPE','The selected media MIME type differs from its stored original.');
}
export async function hydrateStep(plan:LaunchPlan,step:Step,sql:Sql,env:Env,owner:BoundAccount):Promise<LaunchPlan> {
  const ids=new Set<string>(),binaryIds=new Set<string>();
  function visit(v:any){if(!v||typeof v!=='object')return;if(v.$asset){ids.add(v.$asset);if(v.field==='bytesBase64')binaryIds.add(v.$asset);}Object.values(v).forEach(visit);}visit(step.arguments);
  const assets=[];
  for(const asset of plan.assets){
    if(!ids.has(asset.id)||!asset.mediaId){assets.push(asset);continue;}
    const record=await mediaRecord(sql,owner,asset.mediaId);
    if(record.state!=='ready'||Date.parse(record.expires_at)<=Date.now()||record.sha256!==asset.frozen?.sha256)throw new MediaError('MEDIA_EXPIRED','The approved original is unavailable. Reimport matching bytes or reconcile the native media ID.');
    if(!binaryIds.has(asset.id)){assets.push(asset);continue;}
    const limit=asset.mimeType.startsWith('image/')?5*1024*1024:16*1024*1024;
    if(record.byte_length>limit)throw new MediaError('NATIVE_MEDIA_SIZE','This native binary upload requires a smaller file. Use its supported URL upload path or replace the media before approval.');
    const object=await env.LAUNCHER_MEDIA?.get(record.object_key!);
    if(!object)throw new MediaError('MEDIA_EXPIRED','Temporary media is no longer available.');
    const bytes=new Uint8Array(await object.arrayBuffer());
    if(bytes.length!==record.byte_length || createHash('sha256').update(bytes).digest('hex')!==asset.frozen?.sha256)throw new MediaError('MEDIA_INTEGRITY','Stored media size mismatch.');
    let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    assets.push({...asset,bytesBase64:btoa(binary)});
  }
  return {...plan,assets};
}
