import { mcpOrigin } from '../urls';
import { launcherOwner } from './access';
import { createHash } from 'node:crypto';
import { LAUNCHER_LIMITS, MEDIA_PART_BYTES } from '@get-mcp-ads/db/launcher';
import { encryptToken,decryptToken } from '../crypto';
import { sha256Hex,type Sql } from '../db';
import type { BoundAccount,Env } from '../types';
import { canonical } from './store';
import { mediaPeriod,mediaRecord,settleImport } from './media-store';
import { checkMediaSize,checkMediaHead } from './storage';
import { MediaError } from './cloud';
import { costAdmission } from './cost-control';
const SCRIPT_PROTOCOL={
  list:'GET uploadUrl with Accept: application/json: importId, partBytes and files (id, byteLength, state, partCount, uploadedParts).',
  start:'POST uploadUrl?id=<file id>&action=start',
  part:'PUT uploadUrl?id=<file id>&action=part&part=<N>, N from 1 to partCount, one part at a time per file. Body: the exact bytes of that part; Content-Length: partBytes, or the remainder for the last part.',
  finish:'POST uploadUrl?id=<file id>&action=finish returns ready and mediaId, to use as asset.mediaId.',
  auth:'The link is the credential, valid one hour: no Authorization header. Origin is optional; when sent it must be the link origin.',
  resume:'Stored parts are kept: list again, send only the missing parts, then finish. After expiry, call prepare_launcher_upload with the same requestId and files for a new link to the same import.',
};
export async function prepareUpload(sql:Sql,env:Env,owner:BoundAccount,requestId:string,files:{name:string;mimeType:string;byteLength:number}[]) {
  if(!env.LAUNCHER_MEDIA||!env.TOKEN_ENCRYPTION_KEY)throw new MediaError('MEDIA_CONFIG','Direct upload is not configured.');
  const limits=LAUNCHER_LIMITS[owner.plan],bytes=files.reduce((n,f)=>n+f.byteLength,0);
  if(!files.length||files.length>limits.files||bytes>limits.batchBytes)throw new MediaError('BATCH_LIMIT','Selected files exceed this plan’s file or volume limit. Reduce the lot or review a higher plan.');
  files.forEach(f=>checkMediaSize(f.mimeType,f.byteLength));
  if(new Set(files.map(f=>JSON.stringify([f.name,f.byteLength]))).size!==files.length)throw new MediaError('DUPLICATE_MEDIA','Selected filenames and sizes must be distinct. Rename identical filenames before selecting them.');
  const input=files.map(f=>({...f,id:crypto.randomUUID(),source:{provider:'upload'}}));
  const period=await mediaPeriod(sql,owner);
  const [batch]=await sql`SELECT launcher_reserve_import(${crypto.randomUUID()},${owner.orgId},${owner.clerkUserId},${requestId},${await sha256Hex(canonical(files))},${period.start},${bytes},${limits.monthlyBytes},${Number(env.LAUNCHER_STORAGE_LIMIT_BYTES??100_000_000_000)},${JSON.stringify(input)}::jsonb,${owner.workspaceId??owner.orgId}::uuid) AS id`;
  const token=await encryptToken(JSON.stringify({purpose:'launcher-upload',batchId:batch.id,orgId:owner.orgId,workspaceId:owner.workspaceId??owner.orgId,userId:owner.clerkUserId,expires:Date.now()+3600000}),env.TOKEN_ENCRYPTION_KEY);
  return {importId:batch.id,uploadUrl:mcpOrigin(env)+'/launcher-upload/'+token,expiresInSeconds:3600,partBytes:MEDIA_PART_BYTES,scriptProtocol:SCRIPT_PROTOCOL,nextAction:'Open this upload link only to transfer the selected files. Return to the conversation afterwards. This does not approve any advertising creation.'};
}
const safeJson=(v:unknown)=>JSON.stringify(v).replaceAll('<','\\u003c');
function uploadPage(files:unknown) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Upload media · Get MCP Ads</title><style>body{font:16px system-ui;max-width:640px;margin:64px auto;padding:24px;line-height:1.5}button,input{font:inherit;margin:12px 0}button{padding:10px 20px}li{margin:8px 0}p{color:#465266}</style><h1>Upload your media</h1><p>Select the files agreed in your conversation. Originals remain yours; temporary copies are accessible for at most 48 hours. No ads are created here.</p><ul id="files"></ul><input id="pick" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,audio/mpeg" multiple><br><button id="go">Upload selected files</button><p id="status" role="status"></p><script>
const files=${safeJson(files)},list=document.getElementById('files'),status=document.getElementById('status');
files.forEach(f=>{const li=document.createElement('li');li.textContent=f.name+' · '+(f.byteLength/1000000).toFixed(1)+' MB · '+f.state;list.append(li)});
async function call(id,action,body,part){const u=new URL(location.href);u.searchParams.set('id',id);u.searchParams.set('action',action);if(part)u.searchParams.set('part',part);const r=await fetch(u,{method:action==='part'?'PUT':'POST',body});if(!r.ok)throw new Error(await r.text());return r.json()}
document.getElementById('go').onclick=async()=>{const button=document.getElementById('go');button.disabled=true;try{for(const file of Array.from(document.getElementById('pick').files)){const matches=files.filter(f=>f.name===file.name&&f.byteLength===file.size);if(matches.length!==1)throw new Error('Choose an exact selected filename and size: '+file.name);const f=matches[0];const opened=await call(f.id,'start');if(opened.ready)continue;let part=1;for(let offset=0;offset<file.size;offset+=${MEDIA_PART_BYTES}){status.textContent=file.name+' · '+Math.round(offset/file.size*100)+'%';await call(f.id,'part',file.slice(offset,offset+${MEDIA_PART_BYTES}),part++);}await call(f.id,'finish');}status.textContent='Selected uploads finished. Return to your conversation; your assistant will check whether any files remain.';}catch(e){status.textContent=e.message;}finally{button.disabled=false}};
</script></html>`;
}
export async function handleUpload(request:Request,url:URL,sql:Sql|null,env:Env):Promise<Response|null> {
  const prefix='/launcher-upload/';if(!url.pathname.startsWith(prefix))return null;
  const headers={'cache-control':'private, no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','x-robots-tag':'noindex, nofollow','content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"};
  if(!sql||!env.LAUNCHER_MEDIA||!env.TOKEN_ENCRYPTION_KEY)return new Response('Upload unavailable.',{status:503,headers});
  try{
    const encoded=url.pathname.slice(prefix.length);if(encoded.length>4000)throw new Error();
    const cap=JSON.parse(await decryptToken(encoded,env.TOKEN_ENCRYPTION_KEY));
    if(cap.purpose!=='launcher-upload'||!Number.isFinite(cap.expires)||cap.expires<=Date.now())return new Response('This upload link expired. Request a new link for the same import.',{status:410,headers});
    const owner=await launcherOwner(sql,{orgId:cap.orgId,workspaceId:cap.workspaceId??cap.orgId,clerkUserId:cap.userId},true);
    await costAdmission(sql,[{key:'upload:global',seconds:60,units:1,limit:2000},{key:`upload:${owner.orgId}:${owner.workspaceId??owner.orgId}`,seconds:60,units:1,limit:240}]);
    if(request.method==='GET'){
      const files=await sql`SELECT id,name,mime_type AS "mimeType",byte_length AS "byteLength",state,parts FROM launcher_media WHERE import_id=${cap.batchId} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId} AND source->>'provider'='upload'`;
      if((request.headers.get('accept')??'').includes('application/json'))return Response.json({importId:cap.batchId,expiresAt:new Date(cap.expires).toISOString(),partBytes:MEDIA_PART_BYTES,
        files:files.map(f=>({id:f.id,name:f.name,mimeType:f.mimeType,byteLength:Number(f.byteLength),state:f.state,partCount:Math.ceil(Number(f.byteLength)/MEDIA_PART_BYTES),
          uploadedParts:(Array.isArray(f.parts)?f.parts as {partNumber:number}[]:[]).map(p=>p.partNumber).sort((a,b)=>a-b)}))},{headers});
      return new Response(uploadPage(files.map(({parts:_,...f})=>({...f,byteLength:Number(f.byteLength)}))),{headers:{...headers,'content-type':'text/html; charset=utf-8'}});
    }
    if(request.headers.get('origin')&&request.headers.get('origin')!==url.origin)return new Response('Origin refused.',{status:403,headers});
    const id=url.searchParams.get('id');if(!id||!/^[a-f\d-]{36}$/i.test(id))throw new Error('Invalid file.');
    const file=await mediaRecord(sql,owner,id);
    if(file.import_id!==cap.batchId||Date.parse(file.expires_at)<=Date.now())return new Response('File unavailable or expired.',{status:410,headers});
    const action=url.searchParams.get('action');
    if(file.state==='ready')return Response.json({ready:true},{headers});
    if(!['queued','uploading'].includes(file.state))return new Response('File cannot accept data now. Reopen its import.',{status:409,headers});
    const lease=crypto.randomUUID();
    const [claimed]=await sql`UPDATE launcher_media SET lease_id=${lease},lease_until=now()+interval '2 minutes' WHERE id=${id} AND state IN ('queued','uploading') AND (lease_until IS NULL OR lease_until<now()) RETURNING *`;
    if(!claimed)return new Response('Another upload request is running. Retry shortly.',{status:409,headers});
    try{
      if(request.method==='POST'&&action==='start'){
        if(!claimed.multipart_id){
          const key=`${owner.orgId}/${id}/upload`;
          const upload=await env.LAUNCHER_MEDIA.createMultipartUpload(key,{httpMetadata:{contentType:file.mime_type},customMetadata:{expiresAt:file.expires_at}});
          const saved=await sql`UPDATE launcher_media SET state='uploading',object_key=${key},multipart_id=${upload.uploadId},parts='[]'::jsonb WHERE id=${id} AND lease_id=${lease} AND state IN ('queued','uploading') AND expires_at>now() RETURNING id`;
          if(!saved.length){await upload.abort();throw new MediaError('IMPORT_CANCELLED','Upload cancelled or expired.');}
        }
        return Response.json({ready:false,partBytes:MEDIA_PART_BYTES},{headers});
      }
      if(!claimed.multipart_id||!claimed.object_key)return new Response('Start the upload first.',{status:409,headers});
      const upload=env.LAUNCHER_MEDIA.resumeMultipartUpload(claimed.object_key,claimed.multipart_id);
      const parts=claimed.parts as (R2UploadedPart&{sha256:string;size:number})[];
      if(request.method==='PUT'&&action==='part'){
        const n=Number(url.searchParams.get('part')),expected=Math.min(MEDIA_PART_BYTES,file.byte_length-(n-1)*MEDIA_PART_BYTES);
        if(!Number.isInteger(n)||n<1||expected<=0||Number(request.headers.get('content-length'))!==expected||!request.body)return new Response('Invalid upload part length.',{status:400,headers});
        const reader=request.body.getReader(),bytes=new Uint8Array(expected);let size=0;
        let received=0;
        try{while(true){const part=await reader.read();if(part.done)break;received+=part.value.length;if(size+part.value.length>expected)throw new Error('Part exceeds its reserved size.');bytes.set(part.value,size);size+=part.value.length;}if(size!==expected)throw new Error('Incomplete part.');}finally{await reader.cancel().catch(()=>{});await sql`SELECT launcher_note_received(${id}::uuid,${lease}::uuid,${Math.min(received,expected)}::bigint,${n}::integer)`;await settleImport(sql,file.import_id);}
        if(n===1)checkMediaHead(bytes,file.mime_type);
        const hash=createHash('sha256').update(bytes).digest('hex'),old=parts.find(p=>p.partNumber===n);
        if(old){if(old.sha256!==hash)return new Response('File content changed. Prepare a new import.',{status:409,headers});return Response.json({part:n,alreadyUploaded:true},{headers});}
        const part=await upload.uploadPart(n,bytes);parts.push({...part,sha256:hash,size});
        const saved=await sql`UPDATE launcher_media SET parts=${JSON.stringify(parts)}::jsonb,uploaded_bytes=${parts.reduce((v,p)=>v+p.size,0)} WHERE id=${id} AND lease_id=${lease} AND state='uploading' AND expires_at>now() RETURNING id`;
        if(!saved.length)throw new MediaError('IMPORT_CANCELLED','Upload cancelled or expired.');
        return Response.json({part:n},{headers});
      }
      if(request.method==='POST'&&action==='finish'){
        parts.sort((a,b)=>a.partNumber-b.partNumber);
        if(parts.length!==Math.ceil(file.byte_length/MEDIA_PART_BYTES)||parts.some((p,i)=>p.partNumber!==i+1)||parts.reduce((v,p)=>v+p.size,0)!==file.byte_length)return new Response('Some file parts are missing.',{status:409,headers});
        if(!await env.LAUNCHER_MEDIA.head(claimed.object_key))await upload.complete(parts.map(({partNumber,etag})=>({partNumber,etag})));
        const object=await env.LAUNCHER_MEDIA.get(claimed.object_key);if(!object||object.size!==file.byte_length)throw new Error('Uploaded size mismatch.');
        const hash=createHash('sha256'),reader=object.body.getReader();while(true){const part=await reader.read();if(part.done)break;hash.update(part.value);}
        const committed=await sql`UPDATE launcher_media SET state='ready',sha256=${hash.digest('hex')},multipart_id=NULL,parts='[]'::jsonb WHERE id=${id} AND lease_id=${lease} AND state='uploading' AND expires_at>now() RETURNING id`;
        if(!committed.length)throw new MediaError('MEDIA_EXPIRED','Upload expired or was cancelled.');
        await settleImport(sql,file.import_id);return Response.json({ready:true,mediaId:id},{headers});
      }
      return new Response('Unsupported upload action.',{status:405,headers});
    }finally{await sql`UPDATE launcher_media SET lease_id=NULL,lease_until=NULL WHERE id=${id} AND lease_id=${lease}`;}
  }catch(error){return new Response(error instanceof MediaError?error.message:'Upload could not complete. Retry the same file; completed parts remain saved.',{status:error instanceof MediaError&&error.code==='MEDIA_CAPACITY_PENDING'?429:400,headers:{...headers,...(error instanceof MediaError&&error.retryAfter?{'retry-after':String(error.retryAfter)}:{})}});}
}
