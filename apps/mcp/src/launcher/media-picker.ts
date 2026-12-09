import { mcpOrigin } from '../urls';
import { z } from 'zod';
import { Buffer } from 'node:buffer';
import type { Sql } from '../db';
import { sha256Hex } from '../db';
import type { Env,BoundAccount } from '../types';
import { encryptToken,decryptToken } from '../crypto';
import { canonical } from './store';
import { launcherOwner } from './access';
import { listCloud,sourceThumbnail,type SourceFile,type CloudFile } from './cloud';
import { importSelection,importView } from './media-store';
import { costAdmission } from './cost-control';
import { MediaError } from './errors';
import { SOURCE_HTML } from './source-app';
import { LAUNCHER_LIMITS } from '@get-mcp-ads/db/launcher';

const folder=z.object({connectionId:z.string().guid(),folder:z.string().max(4000),subpath:z.string().max(2000).optional(),namespace:z.string().regex(/^\d+$/).optional()}).strict();
export const pickerSchemas={
  prepare_launcher_media_picker:z.object({requestId:z.string().guid().describe('Stable request UUID for these requested folders. Reuse it to reopen the same selection and refresh its one-hour link.'),folders:z.array(folder).min(1).max(10).describe('Only the Drive/Dropbox folders or Figma design/frame links explicitly requested in this conversation. The optional page can browse their descendants.')}).strict(),
  get_launcher_media_picker:z.object({id:z.string().guid()}).strict(),
};
const prefix='/launcher-picker/';
const headers={'cache-control':'private, no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','x-robots-tag':'noindex, nofollow','content-security-policy':"default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"};
type Picker={id:string;org_id:string;workspace_id:string;user_id:string;folders:z.infer<typeof folder>[];import_request_id:string;expires_at:string;input_hash:string};
async function read(sql:Sql,owner:BoundAccount,id:string){
  const [row]=await sql`SELECT * FROM launcher_media_pickers WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId}`;
  if(!row)throw new MediaError('PICKER_UNAVAILABLE','This media selection is unavailable in your workspace.');return row as Picker;
}
export async function pickerView(sql:Sql,owner:BoundAccount,id:string){
  const picker=await read(sql,owner,id);
  const [batch]=await sql`SELECT id FROM launcher_imports WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId} AND request_id=${picker.import_request_id}`;
  return {id,expiresAt:picker.expires_at,...(batch?await importView(sql,owner,batch.id):{status:'awaiting_selection',nextAction:'Select the requested media on the optional page, or continue selecting files in the conversation. No advertising objects are created here.'})};
}
export async function preparePicker(sql:Sql,env:Env,owner:BoundAccount,input:z.infer<typeof pickerSchemas.prepare_launcher_media_picker>){
  if(!env.TOKEN_ENCRYPTION_KEY)throw new MediaError('MEDIA_CONFIG','Media selection is not configured.');
  if(!LAUNCHER_LIMITS[owner.plan].files)throw new MediaError('PLAN_REQUIRED','Media preparation requires a paid Launcher plan.');
  for(const item of input.folders){
    const rows=await sql`SELECT id FROM launcher_connections WHERE id=${item.connectionId} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND revoked_at IS NULL`;
    if(!rows.length)throw new MediaError('SOURCE_RECONNECT','Connect each requested media source in this workspace.');
  }
  const hash=await sha256Hex(canonical(input.folders));
  await sql`INSERT INTO launcher_media_pickers(id,org_id,workspace_id,user_id,request_id,input_hash,folders,import_request_id) VALUES(${crypto.randomUUID()},${owner.orgId},${owner.workspaceId??owner.orgId},${owner.clerkUserId},${input.requestId},${hash},${JSON.stringify(input.folders)}::jsonb,${crypto.randomUUID()}) ON CONFLICT(org_id,workspace_id,user_id,request_id) DO NOTHING`;
  const [row]=await sql`SELECT * FROM launcher_media_pickers WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId} AND request_id=${input.requestId}`;
  if(row.input_hash!==hash)throw new MediaError('REQUEST_CONFLICT','The requested folders changed. Use a new picker request ID.');
  const expires=Math.min(Date.now()+3600000,new Date(row.expires_at).getTime());if(expires<=Date.now())throw new MediaError('PICKER_EXPIRED','This selection expired. Prepare a new media selection.');
  const token=await encryptToken(JSON.stringify({purpose:'launcher-picker',id:row.id,orgId:owner.orgId,workspaceId:owner.workspaceId??owner.orgId,clerkUserId:owner.clerkUserId,expires}),env.TOKEN_ENCRYPTION_KEY);
  return {...await pickerView(sql,owner,row.id),pickerUrl:mcpOrigin(env)+prefix+token,nextAction:'Offer this optional media-only link. Do not open it automatically. After the user returns, call get_launcher_media_picker with the saved ID. Creation approval remains in the conversation.'};
}
export function pickerPage(id:string,folders:z.infer<typeof folder>[],initial?:Record<string,unknown>) {
  const json=(v:unknown)=>JSON.stringify(v).replaceAll('<','\\u003c');
  const bridge=String.raw`<script>
(function(){var hostSeq=0;function notify(v){window.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:v}},location.origin)}async function call(name,args){var r=await fetch(location.href,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:name,args:args})});var v=await r.json();if(!r.ok)throw new Error(v.error||'Selection unavailable.');return v;}window.addEventListener('message',async function(e){if(e.source!==window||e.origin!==location.origin||!e.data||!e.data.method||!e.data.id)return;var m=e.data;try{var result;if(m.method==='ui/initialize')result={hostCapabilities:{serverTools:{}},hostInfo:{name:'getmcpads-picker-page'}};else if(m.method==='tools/call')result=await call(m.params.name,m.params.arguments);else return;window.postMessage({jsonrpc:'2.0',id:m.id,result:result},location.origin)}catch(error){window.postMessage({jsonrpc:'2.0',id:m.id,error:{message:error.message}},location.origin)}});window.addEventListener('DOMContentLoaded',function(){var choices=document.createElement('div');choices.className='actions';var folders=FOLDERS;folders.forEach(function(f,index){var b=document.createElement('button');b.textContent='Folder '+(index+1);b.title=f.folder;b.onclick=async function(){try{notify((await call('list_launcher_source_files',{root:index})).structuredContent)}catch(error){document.getElementById('notice').textContent=error.message}};choices.append(b)});document.getElementById('grid').before(choices);var back=document.createElement('p');back.textContent='When finished, return to your conversation and say “selection done”. Your saved selection reference: '+PICKER_ID;document.body.append(back);choices.querySelector('button').click();});})();</${"script"}>`;
  const host=bridge.replace('FOLDERS',json(folders)).replace('PICKER_ID',json(id)).replace("choices.querySelector('button').click();",initial&&'import' in initial?`notify(${json(initial)});`:"choices.querySelector('button').click();");
  return SOURCE_HTML.replace('<script>',host+'<script>');
}
async function jsonBody(request:Request){
  if(!request.headers.get('content-type')?.startsWith('application/json')||!request.body)throw new MediaError('PICKER_REQUEST','Use a JSON selection request.');
  const reader=request.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{while(true){const p=await reader.read();if(p.done)break;size+=p.value.length;if(size>2_000_000)throw new MediaError('PICKER_REQUEST','Selection request is too large.');chunks.push(p.value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as {name:string;args:Record<string,any>};
}
export async function handlePicker(request:Request,url:URL,sql:Sql|null,env:Env):Promise<Response|null>{
  if(!url.pathname.startsWith(prefix))return null;
  try{
    if(!sql||!env.TOKEN_ENCRYPTION_KEY)throw new MediaError('MEDIA_CONFIG','Media selection unavailable.');
    const token=url.pathname.slice(prefix.length);if(token.length>4000)throw new Error();
    const cap=JSON.parse(await decryptToken(token,env.TOKEN_ENCRYPTION_KEY));
    if(cap.purpose!=='launcher-picker'||!Number.isFinite(cap.expires)||cap.expires<=Date.now())throw new MediaError('PICKER_EXPIRED','This link expired. Reopen the same saved picker from your conversation.');
    const owner=await launcherOwner(sql,{orgId:cap.orgId,workspaceId:cap.workspaceId,clerkUserId:cap.clerkUserId},true),picker=await read(sql,owner,cap.id);
    if(new Date(picker.expires_at).getTime()<=Date.now())throw new MediaError('PICKER_EXPIRED','This selection expired.');
    await costAdmission(sql,[{key:'picker:global',seconds:60,units:1,limit:2000},{key:`picker:${owner.orgId}:${owner.workspaceId}`,seconds:60,units:1,limit:240}]);
    if(request.method==='GET')return new Response(pickerPage(picker.id,picker.folders,await pickerView(sql,owner,picker.id)),{headers:{...headers,'content-type':'text/html; charset=utf-8'}});
    if(request.method!=='POST')return new Response(null,{status:405,headers});
    if(request.headers.get('origin')!==url.origin)return new Response('Origin refused.',{status:403,headers});
    const {name,args}=await jsonBody(request);
    const seal=async(purpose:string,value:unknown)=>encryptToken(JSON.stringify({purpose,picker:picker.id,expires:cap.expires,value}),env.TOKEN_ENCRYPTION_KEY!);
    const unseal=async(purpose:string,proof:unknown)=>{
      if(typeof proof!=='string'||proof.length>18000)throw new Error();const result=JSON.parse(await decryptToken(proof,env.TOKEN_ENCRYPTION_KEY!));
      if(result.purpose!==purpose||result.picker!==picker.id||!Number.isFinite(result.expires)||result.expires<=Date.now())throw new Error();return result.value;
    };
    const source=async(raw:any):Promise<SourceFile>=>{
      const {pickerProof,...claimed}=raw??{},verified=await unseal('picker-file',pickerProof);
      if(canonical(claimed)!==canonical(verified))throw new MediaError('PICKER_SCOPE','Select the exact file version shown on this page.');return verified;
    };
    let value:Record<string,unknown>,content:Record<string,unknown>[]|undefined;
    if(name==='list_launcher_source_files'){
      const query=args.folderTicket?await unseal('picker-folder',args.folderTicket):Number.isInteger(args.root)&&args.root>=0?picker.folders[args.root]:undefined;
      if(!query)throw new MediaError('PICKER_SCOPE','Only the folders selected in the conversation can be browsed here.');
      const listed=await listCloud(sql,env,owner,{...query,...(args.cursor?{cursor:z.string().max(12000).parse(args.cursor)}:{})});
      const files=await Promise.all(listed.files.map(async(f:CloudFile)=>f.folder?{...f,browse:{folderTicket:await seal('picker-folder',{connectionId:query.connectionId,...f.browse??{folder:f.id}})}}:{...f,source:{...f.source,pickerProof:await seal('picker-file',f.source)}}));
      value={...listed,files,sourceContext:args.folderTicket?{folderTicket:args.folderTicket}:{root:args.root},limits:LAUNCHER_LIMITS[owner.plan]};
    }else if(name==='preview_launcher_source_file'){
      const result=await sourceThumbnail(sql,env,owner,await source(args.source));const {data,mimeType,...info}=result;
      value=info;content=[{type:'image',mimeType,data}];
    }else if(name==='import_launcher_media'){
      if(!Array.isArray(args.files)||!args.files.length||args.files.length>LAUNCHER_LIMITS[owner.plan].files)throw new MediaError('BATCH_FILES','Reduce the selection to this plan’s file limit.');
      value=await importSelection(sql,env,owner,picker.import_request_id,await Promise.all(args.files.map(source)));
    }else if(name==='get_launcher_media_import'){
      const current=await pickerView(sql,owner,picker.id);
      if(!('import' in current))throw new MediaError('IMPORT_NOT_FOUND','No files were imported for this selection yet.');value=current;
    }else throw new MediaError('PICKER_SCOPE','This page only selects and imports media. Continue campaign preparation in your conversation.');
    return Response.json({structuredContent:value,...(content?{content}:{})},{headers});
  }catch(error){
    const known=error instanceof MediaError;return Response.json({error:known?error.message:'This media selection request is unavailable. Reopen its saved link in your conversation.'},{status:known&&error.retryAfter?429:400,headers:{...headers,...(known&&error.retryAfter?{'retry-after':String(error.retryAfter)}:{})}});
  }
}
