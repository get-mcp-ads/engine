import { cloudTokenRequest, CLOUD_SCOPES, hasFileOnlyDriveScope, type CloudProvider } from '@get-mcp-ads/db/launcher';
import { FigmaError, parseFigmaLocation, listFigmaAssets, figmaAssetsMetadata, figmaAssetDownload, figmaAssetThumbnail, figmaExportUrl, type FigmaFetch } from '@get-mcp-ads/db/figma';
import { figmaGrantToken } from '@get-mcp-ads/db/figma-grants';
import { KeepeekError, keepeekDownloadUrl, keepeekFileHeaders, keepeekLocation, keepeekMetadata, keepeekThumbnailUrl, listKeepeek, type KeepeekCredentials, type KeepeekEntry, type KeepeekFetch } from '@get-mcp-ads/db/keepeek';
import { FrameioError, parseFrameioLocation, listFrameio, frameioMetadata, frameioDownloadUrl, frameioThumbnailUrl, frameioMediaUrl, type FrameioEntry, type FrameioFetch } from '@get-mcp-ads/db/frameio';
import { decryptToken, encryptToken } from '../crypto';
import type { Sql } from '../db';
import type { BoundAccount, Env } from '../types';
import { canonical } from './store';
import { sourceFetch } from './cost-control';
import { MediaError } from './errors';
import { handoffLink } from '../handoff';
import { ComposioError, composioDriveEnabled, composioDriveFetch, composioMicrosoftEnabled, composioMicrosoftFetch, graphShareId, isComposioDrive, isComposioMicrosoft, type ComposioDrive } from '@get-mcp-ads/db/composio';
import { imageDimensions } from './media-dimensions';
export { MediaError } from './errors';

export type SourceFile = { provider: CloudProvider; connectionId: string; fileId: string; version: string; sharedLink?: string; sharedPath?: string; resourceKey?: string; namespace?: string; figmaExport?: string };
export type CloudFile = { id: string; name: string; mimeType: string; byteLength: number; folder: boolean; version: string; source: SourceFile; dimensions?: {width:number;height:number}; sizePending?:boolean; path?: string; browse?: {folder:string;subpath?:string;namespace?:string} };
const mimeByExt: Record<string,string> = { jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm' };
export const mimeFromName = (name: string) => mimeByExt[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
export async function checked(response: Response): Promise<Response> {
  if (response.ok) return response;
  await response.body?.cancel();
  if (response.status===429 || response.status>=500) throw new MediaError('SOURCE_RETRY', 'The media source is temporarily unavailable. The saved import can resume.', Math.min(3600,Math.max(5,Number(response.headers.get('retry-after')) || 30)));
  throw new MediaError(response.status===401?'SOURCE_RECONNECT':'SOURCE_ACCESS', 'This source file cannot be read. Check the connection, link expiry and download permissions.');
}
export async function cloudToken(sql: Sql, env: Env, owner: Pick<BoundAccount,'orgId'|'workspaceId'>, id: string, expected?: CloudProvider) {
  if (!env.TOKEN_ENCRYPTION_KEY) throw new MediaError('SOURCE_CONFIG','Media source encryption is not configured.');
  const [row] = await sql`SELECT c.* FROM launcher_connections a JOIN launcher_connections c ON c.id=COALESCE(a.canonical_connection_id,a.id) AND c.org_id=a.org_id AND c.workspace_id=a.workspace_id WHERE a.id=${id} AND a.org_id=${owner.orgId} AND a.workspace_id=${owner.workspaceId??owner.orgId} AND a.revoked_at IS NULL AND c.revoked_at IS NULL`;
  if (!row || expected && row.provider!==expected) throw new MediaError('SOURCE_RECONNECT','Connect the requested media source in this workspace.');
  const provider = row.provider as CloudProvider;
  if(provider==='figma')return {token:await figma(()=>figmaGrantToken(sql,owner,{
    connectionId:id,env:env as Record<string,string|undefined>,
    encrypt:value=>encryptToken(value,env.TOKEN_ENCRYPTION_KEY!),
    decrypt:value=>decryptToken(value,env.TOKEN_ENCRYPTION_KEY!),
  })),provider,namespace:undefined};
  id = row.id;
  if(provider==='google_drive'&&isComposioDrive(row.scopes)){
    if(!composioDriveEnabled(env as Record<string,string|undefined>))throw new MediaError('SOURCE_CONFIG','Google Drive is not configured.');
    const stored=JSON.parse(await decryptToken(row.encrypted_credentials,env.TOKEN_ENCRYPTION_KEY));
    if(typeof stored.composio_user_id!=='string'||typeof stored.connected_account_id!=='string')throw new MediaError('SOURCE_RECONNECT','Reconnect Google Drive in this workspace.');
    return {token:'',provider,namespace:undefined,composio:{userId:stored.composio_user_id,accountId:stored.connected_account_id} as ComposioDrive};
  }
  if(provider==='google_drive')throw new MediaError('SOURCE_RECONNECT','Reconnect Google Drive in this workspace.');
  if(provider==='sharepoint'){
    if(!composioMicrosoftEnabled(env as Record<string,string|undefined>))throw new MediaError('SOURCE_CONFIG','SharePoint and OneDrive are not configured.');
    const stored=isComposioMicrosoft(row.scopes)?JSON.parse(await decryptToken(row.encrypted_credentials,env.TOKEN_ENCRYPTION_KEY)):{};
    if(typeof stored.composio_user_id!=='string'||typeof stored.connected_account_id!=='string')throw new MediaError('SOURCE_RECONNECT','Reconnect SharePoint and OneDrive in this workspace.');
    return {token:'',provider,namespace:undefined,microsoft:{userId:stored.composio_user_id,accountId:stored.connected_account_id} as ComposioDrive};
  }
  const stored = JSON.parse(await decryptToken(row.encrypted_credentials,env.TOKEN_ENCRYPTION_KEY));
  if (provider==='keepeek') {
    if (typeof stored.instance!=='string'||typeof stored.login!=='string'||typeof stored.password!=='string') throw new MediaError('SOURCE_RECONNECT','Reconnect Keepeek with its API account.');
    return {token:'',provider,namespace:undefined,keepeek:{instance:stored.instance,login:stored.login,password:stored.password} as KeepeekCredentials};
  }
  if (stored.access_token && stored.expires_at>Date.now()+60_000) return {token: String(stored.access_token),provider,namespace:stored.namespace as string|undefined};
  const lease = crypto.randomUUID();
  const claimed = await sql`UPDATE launcher_connections SET refresh_lease=${lease},refresh_until=now()+interval '60 seconds' WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND revoked_at IS NULL AND (refresh_until IS NULL OR refresh_until<now()) RETURNING id`;
  if (!claimed.length) throw new MediaError('SOURCE_RETRY','Source connection is refreshing.',5);
  try {
    if (!stored.refresh_token) throw new MediaError('SOURCE_RECONNECT','Reconnect this media source for background imports.');
    const refreshRequest = cloudTokenRequest(provider,env as Record<string,string|undefined>,{grant_type:'refresh_token',refresh_token:stored.refresh_token});
    const refreshInit:RequestInit={...refreshRequest.init,redirect:'manual',signal:AbortSignal.timeout(20000)};
    const refresh = await sourceFetch(sql,owner,provider,refreshRequest.url,refreshInit);
    if(refresh.status===400){
      const error=await refresh.json().catch(()=>({})) as {error?:string};
      if(error.error==='invalid_grant')throw new MediaError('SOURCE_RECONNECT','Source authorization expired or was revoked. Reconnect this source to resume your saved import.');
      throw new MediaError('SOURCE_CONFIG','The source connection cannot refresh. Check its OAuth application configuration.');
    }
    const response = await checked(refresh);
    const token = await response.json() as {access_token?:string;refresh_token?:string;expires_in?:number;scope?:string};
    if (!token.access_token) throw new MediaError('SOURCE_RECONNECT','Source did not return an access token.');
    const encrypted = await encryptToken(JSON.stringify({...stored,...token,expires_at:Date.now()+(token.expires_in??3600)*1000}),env.TOKEN_ENCRYPTION_KEY);
    const saved = await sql`UPDATE launcher_connections SET encrypted_credentials=${encrypted},refresh_lease=NULL,refresh_until=NULL,updated_at=now() WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND revoked_at IS NULL AND refresh_lease=${lease} AND encrypted_credentials=${row.encrypted_credentials} RETURNING id`;
    if (!saved.length) throw new MediaError('SOURCE_RECONNECT','Source authorization changed. Reopen the connection.');
    return {token:token.access_token,provider,namespace:stored.namespace as string|undefined};
  } finally { await sql`UPDATE launcher_connections SET refresh_lease=NULL,refresh_until=NULL WHERE id=${id} AND refresh_lease=${lease}`; }
}
type DriveCredential={token:string;composio?:ComposioDrive};
const DRIVE_CONTENT_FIELDS=',headRevisionId,md5Checksum';
function contentVersion(file:CloudFile,r:any):CloudFile {
  const version=String(r.headRevisionId??r.md5Checksum??r.version??'');
  return {...file,version,source:{...file.source,version}};
}
async function driveFetch(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,credential:DriveCredential,url:string|URL,options:{source?:Partial<SourceFile>;timeoutMs:number;bytes?:number}):Promise<Response> {
  if(!credential.composio)throw new MediaError('SOURCE_RECONNECT','Reconnect Google Drive in this workspace.');
  const keyHeaders=options.source?.resourceKey&&options.source.fileId?{'X-Goog-Drive-Resource-Keys':`${safeId(options.source.fileId)}/${options.source.resourceKey}`}:undefined;
  try {
    return await composioDriveFetch(env as Record<string,string|undefined>,credential.composio,url,{headers:keyHeaders,timeoutMs:options.timeoutMs,bytes:options.bytes},(target,init,bytes)=>sourceFetch(sql,owner,'google_drive',target,init,bytes??0));
  } catch(error) {
    if(error instanceof ComposioError)throw new MediaError(error.code,error.message,error.retryAfter);
    throw error;
  }
}
const DRIVE_TREE={depth:8,folders:200,files:500,parallel:4};
async function driveTree(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,credential:DriveCredential,connectionId:string,root:{path:string;resourceKey?:string}) {
  const files:CloudFile[]=[];let truncated=false,folders=0;
  let level:{id:string;resourceKey?:string;path:string}[]=[{id:root.path,resourceKey:root.resourceKey,path:''}];
  for(let depth=0;level.length&&!truncated;depth++){
    const next:typeof level=[];
    for(let i=0;i<level.length&&!truncated;i+=DRIVE_TREE.parallel){
      await Promise.all(level.slice(i,i+DRIVE_TREE.parallel).map(async folder=>{
        let pageToken:string|undefined;
        do {
          const params=new URLSearchParams({q:`'${safeId(folder.id)}' in parents and trashed = false`,fields:'nextPageToken,files(id,name,mimeType,size,version,resourceKey'+DRIVE_CONTENT_FIELDS+')',pageSize:'1000',supportsAllDrives:'true',includeItemsFromAllDrives:'true',...(pageToken?{pageToken}:{})});
          const data=await (await checked(await driveFetch(sql,env,owner,credential,'https://www.googleapis.com/drive/v3/files?'+params,{source:{fileId:folder.id,resourceKey:folder.resourceKey},timeoutMs:20000}))).json() as any;
          for(const r of data.files??[]){
            const path=folder.path?folder.path+'/'+r.name:r.name;
            if(r.mimeType==='application/vnd.google-apps.folder'){
              if(depth+1<DRIVE_TREE.depth&&++folders<=DRIVE_TREE.folders)next.push({id:r.id,resourceKey:r.resourceKey,path});else truncated=true;
              continue;
            }
            if(files.length>=DRIVE_TREE.files){truncated=true;continue;}
            files.push({...contentVersion(entry('google_drive',connectionId,r),r),path:folder.path});
          }
          pageToken=data.nextPageToken;
        } while(pageToken&&!truncated);
      }));
    }
    level=next;
  }
  files.sort((a,b)=>(a.path??'').localeCompare(b.path??'')||a.name.localeCompare(b.name));
  return {files,truncated,folders};
}
type GraphCredential={token:string;microsoft?:ComposioDrive};
const GRAPH='https://graph.microsoft.com/v1.0';
const GRAPH_FIELDS='id,name,size,file,folder,package,cTag,eTag,deleted,parentReference,remoteItem';
const GRAPH_TREE={depth:8,folders:200,files:500,parallel:8};
const graphId=(id:unknown)=>{if(typeof id!=='string'||!/^[\w!.-]{1,200}$/.test(id))throw new MediaError('SOURCE_LINK','Invalid SharePoint or OneDrive item identifier.');return id;};
async function graphFetch(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,credential:GraphCredential,url:string|URL,options:{timeoutMs:number;bytes?:number;headers?:Record<string,string>}):Promise<Response> {
  if(!credential.microsoft)throw new MediaError('SOURCE_RECONNECT','Reconnect SharePoint and OneDrive in this workspace.');
  try {
    return await composioMicrosoftFetch(env as Record<string,string|undefined>,credential.microsoft,url,{headers:options.headers,timeoutMs:options.timeoutMs,bytes:options.bytes},(target,init,bytes)=>sourceFetch(sql,owner,'sharepoint',target,init,bytes??0));
  } catch(error) {
    if(error instanceof ComposioError)throw new MediaError(error.code,error.message,error.retryAfter);
    throw error;
  }
}
async function graphJson(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,credential:GraphCredential,url:string,headers?:Record<string,string>):Promise<any> {
  return (await checked(await graphFetch(sql,env,owner,credential,url,{timeoutMs:20000,headers}))).json();
}
function graphEntry(connectionId:string,r:any):CloudFile {
  const item=r.remoteItem??r;
  const driveId=graphId(item.parentReference?.driveId??r.parentReference?.driveId);
  const fileId=graphId(item.id);
  const name=String(r.name??item.name??fileId);
  const version=String(item.cTag??r.cTag??item.eTag??r.eTag??'');
  const folder=Boolean(item.folder??r.folder);
  return {id:fileId,name,mimeType:item.file?.mimeType??r.file?.mimeType??mimeFromName(name),byteLength:Number(item.size??r.size??0),folder,version,
    ...(folder?{browse:{folder:driveId+'/'+fileId}}:{}),
    source:{provider:'sharepoint',connectionId,fileId,namespace:driveId,version}};
}
async function graphItem(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,credential:GraphCredential,location:string):Promise<any> {
  const select='?$select='+GRAPH_FIELDS;
  if(location.startsWith('https://'))return graphJson(sql,env,owner,credential,GRAPH+'/shares/'+graphShareId(location)+'/driveItem'+select,{Prefer:'redeemSharingLinkIfNecessary'});
  const [driveId,itemId,...rest]=location.split('/');
  if(rest.length)throw new MediaError('SOURCE_LINK','Use a SharePoint or OneDrive link.');
  return graphJson(sql,env,owner,credential,GRAPH+'/drives/'+graphId(driveId)+'/items/'+graphId(itemId)+select);
}
async function graphTree(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,credential:GraphCredential,connectionId:string,driveId:string,rootId:string) {
  const files:CloudFile[]=[];let truncated=false,folders=0;
  let level:{id:string;path:string}[]=[{id:rootId,path:''}];
  for(let depth=0;level.length&&!truncated;depth++){
    const next:typeof level=[];
    for(let i=0;i<level.length&&!truncated;i+=GRAPH_TREE.parallel){
      await Promise.all(level.slice(i,i+GRAPH_TREE.parallel).map(async folder=>{
        let page:string|undefined=GRAPH+'/drives/'+graphId(driveId)+'/items/'+graphId(folder.id)+'/children?$top=200&$select='+GRAPH_FIELDS;
        do {
          const data=await graphJson(sql,env,owner,credential,page);
          for(const r of data.value??[]){
            if(r.deleted)continue;
            const path=folder.path?folder.path+'/'+r.name:r.name;
            if(r.folder){
              if(depth+1<GRAPH_TREE.depth&&++folders<=GRAPH_TREE.folders)next.push({id:graphId(r.id),path});else truncated=true;
              continue;
            }
            if(!r.file)continue;
            if(files.length>=GRAPH_TREE.files){truncated=true;continue;}
            files.push({...graphEntry(connectionId,r),path:folder.path});
          }
          const link=typeof data['@odata.nextLink']==='string'?data['@odata.nextLink']:undefined;
          page=link&&link.startsWith(GRAPH+'/')?link:undefined;
        } while(page&&!truncated);
      }));
    }
    level=next;
  }
  files.sort((a,b)=>(a.path??'').localeCompare(b.path??'')||a.name.localeCompare(b.name));
  return {files,truncated,folders};
}
const safeId = (id: string) => { if (!/^[\w-]+$/.test(id)) throw new MediaError('SOURCE_LINK','Invalid Google Drive file identifier.'); return id; };
async function figma<T>(operation:()=>Promise<T>):Promise<T> {
  try { return await operation(); } catch(error) {
    if(error instanceof FigmaError)throw new MediaError(error.code,error.message,error.retryAfter);
    throw error;
  }
}
async function frameio<T>(operation:()=>Promise<T>):Promise<T> {
  try { return await operation(); } catch(error) {
    if(error instanceof FrameioError)throw new MediaError(error.code,error.message,error.retryAfter);
    throw error;
  }
}
async function keepeek<T>(operation:()=>Promise<T>):Promise<T> {
  try { return await operation(); } catch(error) {
    if(error instanceof KeepeekError)throw new MediaError(error.code,error.message,error.retryAfter);
    throw error;
  }
}
const keepeekRequest=(sql:Sql,owner:Pick<BoundAccount,'orgId'|'workspaceId'>):KeepeekFetch=>(url,init,bytes)=>sourceFetch(sql,owner,'keepeek',url,init,bytes);
async function keepeekCredentials(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,connectionId:string) {
  const {keepeek:creds}=await cloudToken(sql,env,owner,connectionId,'keepeek') as {keepeek?:KeepeekCredentials};
  if(!creds)throw new MediaError('SOURCE_RECONNECT','Reconnect Keepeek with its API account.');
  return creds;
}
function keepeekFile(connectionId:string,entry:KeepeekEntry):CloudFile {
  return {id:entry.id,name:entry.name,mimeType:entry.mimeType,byteLength:entry.byteLength,folder:entry.folder,version:entry.version,
    ...(entry.browse?{browse:{folder:entry.browse}}:{}),
    source:{provider:'keepeek',connectionId,fileId:entry.id,version:entry.version}};
}
async function keepeekBytes(sql:Sql,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,creds:KeepeekCredentials,url:URL,timeout:number,byteLength=0):Promise<Response> {
  for(let hop=0;hop<3;hop++){
    const response=await sourceFetch(sql,owner,'keepeek',url,{headers:keepeekFileHeaders(creds,url),redirect:'manual',signal:AbortSignal.timeout(timeout)},byteLength);
    const location=response.status>=300&&response.status<400?response.headers.get('location'):null;
    if(!location)return checked(response);
    await response.body?.cancel();
    const next=new URL(location,url);
    if(next.protocol!=='https:'||next.username||next.password||next.port||/^[\d.]+$/.test(next.hostname)||next.hostname.includes(':'))throw new MediaError('SOURCE_ACCESS','Keepeek redirected the file to an address that cannot be read.');
    url=next;
  }
  throw new MediaError('SOURCE_ACCESS','Keepeek redirected the file too many times.');
}
const frameioRequest=(sql:Sql,owner:Pick<BoundAccount,'orgId'|'workspaceId'>):FrameioFetch=>(url,init,bytes)=>sourceFetch(sql,owner,'frameio',url,init,bytes);
function frameioFile(connectionId:string,entry:FrameioEntry):CloudFile {
  return {id:entry.id,name:entry.name,mimeType:entry.mimeType,byteLength:entry.byteLength,folder:entry.folder,version:entry.version,
    ...(entry.browse?{browse:{folder:entry.browse}}:{}),
    source:{provider:'frameio',connectionId,fileId:entry.id,version:entry.version}};
}
async function frameioBytes(sql:Sql,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,url:URL,timeout:number,byteLength=0):Promise<Response> {
  let response=await sourceFetch(sql,owner,'frameio',url,{redirect:'manual',signal:AbortSignal.timeout(timeout)},byteLength);
  if(response.status>=300&&response.status<400&&response.headers.get('location')){
    const next=await frameio(async()=>frameioMediaUrl(new URL(response.headers.get('location')!,url)));
    await response.body?.cancel();
    response=await sourceFetch(sql,owner,'frameio',next,{redirect:'manual',signal:AbortSignal.timeout(timeout)},byteLength);
  }
  return checked(response);
}
const figmaRequest:FigmaFetch=(url,init)=>fetch(url,init);
type FigmaSnapshot={context:string;expires:number;name:string;byteLength:number;url:string};
function figmaContext(owner:Pick<BoundAccount,'orgId'|'workspaceId'>,source:SourceFile) {
  return canonical({purpose:'figma-export',orgId:owner.orgId,workspaceId:owner.workspaceId??owner.orgId,connectionId:source.connectionId,fileId:source.fileId,version:source.version});
}
async function figmaSnapshot(env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,source:SourceFile):Promise<FigmaSnapshot|null> {
  if(!source.figmaExport)return null;
  try {
    const snapshot=JSON.parse(await decryptToken(source.figmaExport,env.TOKEN_ENCRYPTION_KEY!)) as FigmaSnapshot;
    if(snapshot.context!==figmaContext(owner,source)||!Number.isFinite(snapshot.expires))throw new Error();
    if(snapshot.expires<=Date.now())return null;
    if(!Number.isSafeInteger(snapshot.byteLength)||snapshot.byteLength<12||snapshot.byteLength>20_000_000||typeof snapshot.name!=='string')throw new Error();
    figmaExportUrl(snapshot.url);
    return snapshot;
  } catch {throw new MediaError('SOURCE_ACCESS','This Figma export belongs to another selection or workspace. Select the frame again.');}
}
export async function sourceMetadataBatch(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,sources:SourceFile[]):Promise<CloudFile[]> {
  const results=new Map<SourceFile,CloudFile>();
  const groups=new Map<string,SourceFile[]>();
  for(const source of sources){
    if(source.provider!=='figma'){results.set(source,await sourceMetadata(sql,env,owner,source));continue;}
    const group=groups.get(source.connectionId)??[];group.push(source);groups.set(source.connectionId,group);
  }
  for(const [connectionId,group] of groups){
    const {token}=await cloudToken(sql,env,owner,connectionId,'figma');
    const files=await figma(()=>figmaAssetsMetadata(token,group,figmaRequest));
    for(let i=0;i<files.length;i++){
      const {exportUrl,...metadata}=files[i],source=group[i];
      const sealed=await encryptToken(JSON.stringify({context:figmaContext(owner,source),expires:Date.now()+3600000,name:metadata.name,byteLength:metadata.byteLength,url:exportUrl}),env.TOKEN_ENCRYPTION_KEY!);
      results.set(source,{...metadata,source:{provider:'figma',connectionId,fileId:source.fileId,version:source.version,figmaExport:sealed}});
    }
  }
  return sources.map(source=>results.get(source)!);
}
export function resolveFolder(provider:CloudProvider,input:string) {
  if(provider==='keepeek')return {path:input};
  if(provider==='frameio') {
    try { parseFrameioLocation(input);return {path:input}; }
    catch(error){if(error instanceof FrameioError)throw new MediaError(error.code,error.message);throw error;}
  }
  if(provider==='figma') {
    try { const target=parseFigmaLocation(input);return {path:target.fileKey,...(target.nodeId?{nodeId:target.nodeId}:{})}; }
    catch(error){if(error instanceof FigmaError)throw new MediaError(error.code,error.message);throw error;}
  }
  if (provider==='google_drive') {
    if (!input.startsWith('https://')) return {path:safeId(input)};
    const url=new URL(input);
    if (url.hostname!=='drive.google.com') throw new MediaError('SOURCE_LINK','Use a Google Drive folder link.');
    const id=url.pathname.match(/\/folders\/([\w-]+)/)?.[1] ?? url.searchParams.get('id');
    if (!id) throw new MediaError('SOURCE_LINK','Use a Google Drive folder link.');
    return {path:safeId(id),resourceKey:url.searchParams.get('resourcekey')??undefined};
  }
  if (/^id:[A-Za-z0-9_-]+$/.test(input)) return {path:input};
  if (input==='' || input.startsWith('/') && !input.startsWith('//')) return {path:input};
  const url = new URL(input);
  if (url.protocol!=='https:' || !['www.dropbox.com','dropbox.com'].includes(url.hostname) || url.username || url.password || url.port) throw new MediaError('SOURCE_LINK','Use a Dropbox folder link or path.');
  if (url.pathname==='/home' || url.pathname.startsWith('/home/')) return {path:decodeURIComponent(url.pathname.slice(5))};
  if (!/^\/(scl\/fo|sh)\//.test(url.pathname)) throw new MediaError('SOURCE_LINK','Use a Dropbox shared folder link.');
  return {path:'',sharedLink:url.href};
}
function headers(token:string,source?:Partial<SourceFile>): Record<string,string> {
  return {authorization:`Bearer ${token}`, ...(source?.resourceKey ? {'X-Goog-Drive-Resource-Keys':`${safeId(source.fileId!)}/${source.resourceKey}`} : {}), ...(source?.namespace ? {'Dropbox-API-Path-Root':JSON.stringify({'.tag':'root',root:source.namespace})}: {})};
}
async function dropboxJson(sql:Sql,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,token:string,route:string,body:unknown,source?:Partial<SourceFile>):Promise<any> {
  return (await checked(await sourceFetch(sql,owner,'dropbox','https://api.dropboxapi.com/2/'+route,{method:'POST',headers:{...headers(token,source),'content-type':'application/json'},body:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(20000)}))).json();
}
function entry(provider:CloudProvider,connectionId:string,r:any,extra:Partial<SourceFile>={}):CloudFile {
  const folder=provider==='google_drive'?r.mimeType==='application/vnd.google-apps.folder':r['.tag']==='folder';
  const version=String(provider==='google_drive'?r.version??'':r.rev??'');
  const fileId=String(r.id??extra.fileId??extra.sharedPath);
  if(!fileId||fileId==='undefined')throw new MediaError('SOURCE_METADATA','Source returned no stable file identifier.');
  return {id:fileId,name:r.name,mimeType:provider==='google_drive'?r.mimeType:mimeFromName(r.name),byteLength:Number(r.size??0),folder,version,
    ...(provider==='google_drive'&&folder?{browse:{folder:'https://drive.google.com/drive/folders/'+safeId(fileId)+(r.resourceKey?'?'+new URLSearchParams({resourcekey:r.resourceKey}):'')}}:{}),
    source:{...extra,provider,connectionId,fileId,version,...(r.resourceKey?{resourceKey:r.resourceKey}:{})}};
}
export async function listCloud(sql:Sql,env:Env,owner:BoundAccount,input:{connectionId:string;folder:string;cursor?:string;namespace?:string;subpath?:string}) {
  const credential=await cloudToken(sql,env,owner,input.connectionId);
  const {token,provider,namespace:defaultNamespace}=credential;
  if (provider==='google_drive'&&(credential as DriveCredential).composio) {
    const fileLink=/^https:\/\/(drive|docs)\.google\.com\//.test(input.folder)&&!new URL(input.folder).pathname.includes('/folders/')?new URL(input.folder):null;
    const fileId=fileLink?(fileLink.pathname.match(/\/(?:file|document|spreadsheets|presentation)\/d\/([\w-]+)/)?.[1]??fileLink.searchParams.get('id')):null;
    if(fileId){
      const file=await sourceMetadata(sql,env,owner,{provider,connectionId:input.connectionId,fileId:safeId(fileId),version:'',resourceKey:fileLink!.searchParams.get('resourcekey')??undefined});
      return {files:[file],cursor:null,inventory:'file',notice:'This link names one file. Import it with import_launcher_media.'};
    }
    const tree=await driveTree(sql,env,owner,credential as DriveCredential,input.connectionId,resolveFolder(provider,input.folder));
    return {files:tree.files,cursor:null,inventory:'tree',folders:tree.folders,...(tree.truncated?{truncated:true}:{}),
      notice:'Every file in this folder and its subfolders. path is the folder each file sits in. Match the brief from paths and names, ask only when two files fit the same slot, then import the chosen source objects with import_launcher_media. No picker is needed for this connection.'+(tree.truncated?' The folder is larger than one inventory: ask for the subfolder to use.':'')};
  }
  if (provider==='sharepoint') {
    const root=await graphItem(sql,env,owner,credential as GraphCredential,input.folder);
    const item=root.remoteItem??root;
    if(!(item.folder??root.folder)){
      const file=graphEntry(input.connectionId,root);
      return {files:[file],cursor:null,inventory:'file',notice:'This link names one file. Import it with import_launcher_media.'};
    }
    const driveId=graphId(item.parentReference?.driveId??root.parentReference?.driveId);
    const tree=await graphTree(sql,env,owner,credential as GraphCredential,input.connectionId,driveId,graphId(item.id));
    return {files:tree.files,cursor:null,inventory:'tree',folders:tree.folders,...(tree.truncated?{truncated:true}:{}),
      notice:'Every file in this folder and its subfolders. path is the folder each file sits in. Match the brief from paths and names, ask only when two files fit the same slot, then import the chosen source objects with import_launcher_media. No picker is needed for this connection.'+(tree.truncated?' The folder is larger than one inventory: ask for the subfolder to use.':'')};
  }
  const location=resolveFolder(provider,input.folder);
  const namespace=input.namespace??defaultNamespace;
  const context=canonical({orgId:owner.orgId,workspaceId:owner.workspaceId??owner.orgId,provider,connectionId:input.connectionId,location,namespace,subpath:input.subpath??''});
  let cursor:string|undefined;
  if(input.cursor){
    try{
      const saved=JSON.parse(await decryptToken(input.cursor,env.TOKEN_ENCRYPTION_KEY!));
      if(saved.purpose!=='launcher-source-cursor'||saved.context!==context||saved.expires<=Date.now()||typeof saved.cursor!=='string')throw new Error();
      cursor=saved.cursor;
    }catch{throw new MediaError('SOURCE_CURSOR','This page cursor expired or belongs to another folder. Reopen the folder.');}
  }
  const nextCursor=async(value:string|undefined)=>value?encryptToken(JSON.stringify({purpose:'launcher-source-cursor',context,cursor:value,expires:Date.now()+3600000}),env.TOKEN_ENCRYPTION_KEY!):null;
  if(provider==='keepeek')return keepeek(async()=>{
    const creds=await keepeekCredentials(sql,env,owner,input.connectionId);
    const page=await listKeepeek(creds,keepeekLocation(input.folder,creds.instance),keepeekRequest(sql,owner),cursor);
    return {files:page.entries.map(entry=>keepeekFile(input.connectionId,entry)),cursor:await nextCursor(page.cursor),
      notice:'Keepeek originals are imported as stored. Folders open with their browse value. Media remain unchanged in Keepeek.'};
  });
  if(provider==='frameio')return frameio(async()=>{
    const page=await listFrameio(token,parseFrameioLocation(input.folder),frameioRequest(sql,owner),cursor);
    return {files:page.entries.map(entry=>frameioFile(input.connectionId,entry)),cursor:await nextCursor(page.cursor),
      notice:'Frame.io originals are imported exactly as uploaded. Folders open with their browse value. Files remain unchanged in Frame.io.'};
  });
  if(provider==='figma')return figma(async()=>{
    let page:{offset:number;version?:string}={offset:0};
    if(cursor){
      try{page=JSON.parse(cursor);if(!Number.isSafeInteger(page.offset)||page.offset<0||typeof page.version!=='string')throw new Error();}
      catch{throw new MediaError('SOURCE_CURSOR','Reopen the Figma file to select its frames.');}
    }
    const inventory=await listFigmaAssets(token,parseFigmaLocation(input.folder),figmaRequest,page.version);
    const assets=inventory.assets.slice(page.offset,page.offset+50);
    const files:CloudFile[]=assets.map(asset=>({
      id:asset.id,name:asset.name,mimeType:'image/png',byteLength:0,folder:false,version:inventory.version,
      dimensions:{width:asset.width,height:asset.height},sizePending:true,
      source:{provider:'figma',connectionId:input.connectionId,fileId:asset.id,version:inventory.version},
    }));
    return {files,cursor:await nextCursor(page.offset+50<inventory.assets.length?JSON.stringify({offset:page.offset+50,version:inventory.version}):undefined),
      notice:'Choose Figma frames to export as PNG at 1×. Export sizes are checked when importing. Figma files remain unchanged.'};
  });
  const subpath=input.subpath??'';
  if(subpath&&(!location.sharedLink||!subpath.startsWith('/')||subpath.split('/').some(p=>p==='..'||p==='.')||subpath.includes('\\')))throw new MediaError('SOURCE_LINK','Invalid relative path within the shared folder.');
  const data=await dropboxJson(sql,owner,token,cursor?'files/list_folder/continue':'files/list_folder',cursor?{cursor}:{path:location.sharedLink?subpath:location.path,limit:50,recursive:false,include_media_info:false,...(location.sharedLink?{shared_link:{url:location.sharedLink}}:{})},{namespace});
  return {files:data.entries.map((r:any)=>{
    const sharedPath=location.sharedLink?subpath+'/'+r.name:undefined;
    const file=entry(provider,input.connectionId,r,{sharedLink:location.sharedLink,sharedPath,namespace});
    if(file.folder)file.browse={folder:location.sharedLink??r.id,...(sharedPath?{subpath:sharedPath}:{}),namespace};
    return file;
  }),cursor:await nextCursor(data.has_more?data.cursor:undefined)};
}
export async function sourceMetadata(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,source:SourceFile):Promise<CloudFile> {
  const credential=await cloudToken(sql,env,owner,source.connectionId,source.provider);
  const {token}=credential;
  if(source.provider==='figma'){
    const snapshot=await figmaSnapshot(env,owner,source);
    if(snapshot)return {id:source.fileId,name:snapshot.name,mimeType:'image/png',byteLength:snapshot.byteLength,folder:false,version:source.version,source};
    return (await sourceMetadataBatch(sql,env,owner,[source]))[0];
  }
  if(source.provider==='frameio')return frameioFile(source.connectionId,await frameio(()=>frameioMetadata(token,source,frameioRequest(sql,owner))));
  if(source.provider==='keepeek'){const creds=await keepeekCredentials(sql,env,owner,source.connectionId);return keepeekFile(source.connectionId,await keepeek(()=>keepeekMetadata(creds,source.fileId,keepeekRequest(sql,owner))));}
  if(source.provider==='sharepoint') {
    const data=await graphItem(sql,env,owner,credential as GraphCredential,graphId(source.namespace)+'/'+graphId(source.fileId));
    if(data.deleted||data.folder)throw new MediaError('SOURCE_ACCESS','This SharePoint or OneDrive file cannot be downloaded.');
    return graphEntry(source.connectionId,data);
  }
  if(source.provider==='google_drive') {
    const composio=Boolean((credential as DriveCredential).composio);
    const url='https://www.googleapis.com/drive/v3/files/'+safeId(source.fileId)+'?supportsAllDrives=true&fields=id,name,mimeType,size,version,resourceKey,capabilities(canDownload),trashed'+(composio?DRIVE_CONTENT_FIELDS:'');
    const data=await (await checked(await driveFetch(sql,env,owner,credential as DriveCredential,url,{source,timeoutMs:20000}))).json() as any;
    if(data.trashed || data.capabilities?.canDownload===false) throw new MediaError('SOURCE_ACCESS','This Drive file cannot be downloaded.');
    const file=entry(source.provider,source.connectionId,data,source);
    return composio?contentVersion(file,data):file;
  }
  const data=await dropboxJson(sql,owner,token,source.sharedLink?'sharing/get_shared_link_metadata':'files/get_metadata',source.sharedLink?{url:source.sharedLink,path:source.sharedPath??source.fileId}:{path:source.fileId},source);
  if(data.is_downloadable===false)throw new MediaError('SOURCE_ACCESS','Dropbox disabled downloads for this file.');
  return entry(source.provider,source.connectionId,data,source);
}
export async function sourceDownload(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,source:SourceFile,byteLength=500_000_000):Promise<Response> {
  const credential=await cloudToken(sql,env,owner,source.connectionId,source.provider);
  const {token}=credential;
  if(source.provider==='figma'){
    const snapshot=await figmaSnapshot(env,owner,source);
    if(snapshot)return figma(async()=>checked(await figmaRequest(figmaExportUrl(snapshot.url),{redirect:'manual',signal:AbortSignal.timeout(120000)},snapshot.byteLength)));
    return figma(()=>figmaAssetDownload(token,source.fileId,source.version,figmaRequest,byteLength));
  }
  if(source.provider==='frameio'){
    const link=await frameio(()=>frameioDownloadUrl(token,source,frameioRequest(sql,owner)));
    return frameioBytes(sql,owner,link,600000,byteLength);
  }
  if(source.provider==='keepeek'){
    const creds=await keepeekCredentials(sql,env,owner,source.connectionId);
    const link=await keepeek(()=>keepeekDownloadUrl(creds,source.fileId,keepeekRequest(sql,owner)));
    return keepeekBytes(sql,owner,creds,link,600000,byteLength);
  }
  if(source.provider==='sharepoint')return checked(await graphFetch(sql,env,owner,credential as GraphCredential,GRAPH+'/drives/'+graphId(source.namespace)+'/items/'+graphId(source.fileId)+'/content',{timeoutMs:600000,bytes:byteLength}));
  if(source.provider==='google_drive')return checked(await driveFetch(sql,env,owner,credential as DriveCredential,'https://www.googleapis.com/drive/v3/files/'+safeId(source.fileId)+'?alt=media&supportsAllDrives=true',{source,timeoutMs:600000,bytes:byteLength}));
  const args=source.sharedLink?{url:source.sharedLink,path:source.sharedPath??source.fileId}:{path:'rev:'+source.version};
  return checked(await sourceFetch(sql,owner,source.provider,'https://content.dropboxapi.com/2/'+(source.sharedLink?'sharing/get_shared_link_file':'files/download'),{method:'POST',headers:{...headers(token,source),'Dropbox-API-Arg':JSON.stringify(args).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))},redirect:'manual',signal:AbortSignal.timeout(600000)},byteLength));
}

export async function sourceThumbnail(sql:Sql,env:Env,owner:BoundAccount,source:SourceFile) {
  let name:string;
  if(source.provider!=='figma'){
    const metadata=await sourceMetadata(sql,env,owner,source);
    if(metadata.version!==source.version)throw new MediaError('SOURCE_CHANGED','Source changed. Refresh its inventory before previewing.');
    name=metadata.name;
  }
  const credential=await cloudToken(sql,env,owner,source.connectionId,source.provider);
  const {token}=credential;
  let response:Response;
  if(source.provider==='figma'){
    const preview=await figma(()=>figmaAssetThumbnail(token,source.fileId,source.version,figmaRequest));
    name=preview.name;response=preview.response;
  }else if(source.provider==='frameio'){
    const preview=await frameio(()=>frameioThumbnailUrl(token,source,frameioRequest(sql,owner)));
    response=await frameioBytes(sql,owner,preview.url,20000);
  }else if(source.provider==='keepeek'){
    const creds=await keepeekCredentials(sql,env,owner,source.connectionId);
    response=await keepeekBytes(sql,owner,creds,await keepeek(()=>keepeekThumbnailUrl(creds,source.fileId,keepeekRequest(sql,owner))),20000);
  }else if(source.provider==='dropbox'){
    const resource=source.sharedLink?{'.tag':'link',url:source.sharedLink,path:source.sharedPath??source.fileId}:{'.tag':'path',path:source.fileId};
    response=await checked(await sourceFetch(sql,owner,source.provider,'https://content.dropboxapi.com/2/files/get_thumbnail_v2',{method:'POST',headers:{...headers(token,source),'Dropbox-API-Arg':JSON.stringify({resource,format:'jpeg',size:'w640h480',mode:'strict'}).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))},redirect:'manual',signal:AbortSignal.timeout(20000)}));
  }else if(source.provider==='sharepoint'){
    response=await graphFetch(sql,env,owner,credential as GraphCredential,GRAPH+'/drives/'+graphId(source.namespace)+'/items/'+graphId(source.fileId)+'/thumbnails/0/large/content',{timeoutMs:20000,bytes:1_000_000});
    if(!response.ok){await response.body?.cancel().catch(()=>{});throw new MediaError('NO_THUMBNAIL','No provider thumbnail is available. Select using its filename or import the file explicitly.');}
  }else{
    const details=await (await checked(await driveFetch(sql,env,owner,credential as DriveCredential,'https://www.googleapis.com/drive/v3/files/'+safeId(source.fileId)+'?supportsAllDrives=true&fields=thumbnailLink,version'+DRIVE_CONTENT_FIELDS,{source,timeoutMs:20000}))).json() as any;
    if(String((credential as DriveCredential).composio?(details.headRevisionId??details.md5Checksum??details.version):details.version)!==source.version)throw new MediaError('SOURCE_CHANGED','Source changed before preview.');
    if(!details.thumbnailLink)throw new MediaError('NO_THUMBNAIL','No provider thumbnail is available. Select using its filename or import the file explicitly.');
    const link=new URL(details.thumbnailLink);
    if(link.protocol!=='https:'||link.username||link.password||link.port||!(link.hostname.endsWith('.googleusercontent.com')||link.hostname==='lh3.google.com'))throw new MediaError('NO_THUMBNAIL','Provider thumbnail address is unsupported.');
    response=await checked(await sourceFetch(sql,owner,source.provider,link,{...((credential as DriveCredential).composio?{}:{headers:{authorization:'Bearer '+token}}),redirect:'manual',signal:AbortSignal.timeout(20000)}));
  }
  if(!response.body)throw new MediaError('NO_THUMBNAIL','No thumbnail was returned.');
  const reader=response.body.getReader(),buffer=new Uint8Array(1_000_000);let size=0;
  try{while(true){const next=await reader.read();if(next.done)break;if(size+next.value.length>buffer.length)throw new MediaError('NO_THUMBNAIL','Provider thumbnail exceeds the preview limit.');buffer.set(next.value,size);size+=next.value.length;}}finally{await reader.cancel().catch(()=>{});}
  let mime=response.headers.get('content-type')?.split(';')[0];
  if(source.provider==='dropbox'&&mime==='application/octet-stream'&&imageDimensions(buffer.subarray(0,size),'image/jpeg'))mime='image/jpeg';
  if(!['image/jpeg','image/png','image/webp','image/gif'].includes(mime??''))throw new MediaError('NO_THUMBNAIL','Provider did not return an image thumbnail.');
  let binary='';for(let i=0;i<size;i+=8192)binary+=String.fromCharCode(...buffer.subarray(i,Math.min(i+8192,size)));
  return {name:name!,source,mimeType:mime!,data:btoa(binary),evidence:'Provider thumbnail of this source version, not the original video or all video frames.'};
}

export type PlanSheetSource={provider:'google_drive'|'sharepoint';connectionId:string;fileId:string;namespace?:string;resourceKey?:string};
export type PlanSheetMeta=PlanSheetSource&{name:string;mimeType:string;version:string;kind:'google_sheet'|'xlsx'|'csv';byteLength:number};
export const PLAN_SHEET_BYTES=10_000_000;
const GOOGLE_SHEET='application/vnd.google-apps.spreadsheet';
const XLSX='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function sheetKind(mimeType:string,name:string):PlanSheetMeta['kind']|null {
  if(mimeType===GOOGLE_SHEET)return 'google_sheet';
  if(mimeType===XLSX||/\.xlsx$/i.test(name))return 'xlsx';
  if(mimeType==='text/csv'||/\.csv$/i.test(name))return 'csv';
  return null;
}
export async function resolvePlanSheet(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,connectionId:string,provider:'google_drive'|'sharepoint',link:string):Promise<PlanSheetMeta> {
  if(provider==='sharepoint'){
    const credential=await cloudToken(sql,env,owner,connectionId,'sharepoint');
    const data=await graphItem(sql,env,owner,credential as GraphCredential,link);
    if(data.deleted||data.folder||(data.remoteItem??data).folder)throw new MediaError('SOURCE_LINK','Use the link of the plan file itself, not of a folder.');
    const file=graphEntry(connectionId,data);
    return planSheetMeta(sql,env,owner,{provider,connectionId,fileId:file.source.fileId,namespace:file.source.namespace});
  }
  const url=new URL(link);
  if(url.pathname.includes('/folders/'))throw new MediaError('SOURCE_LINK','Use the link of the plan file itself, not of a folder.');
  const fileId=url.pathname.match(/\/(?:file|spreadsheets)\/d\/([\w-]+)/)?.[1]??url.searchParams.get('id');
  if(!fileId||!/^[\w-]{10,}$/.test(fileId))throw new MediaError('SOURCE_LINK','Use the link of a Google Sheet, or of an Excel or CSV file in Google Drive.');
  return planSheetMeta(sql,env,owner,{provider,connectionId,fileId,resourceKey:url.searchParams.get('resourcekey')??undefined});
}
export async function planSheetMeta(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,source:PlanSheetSource):Promise<PlanSheetMeta> {
  const credential=await cloudToken(sql,env,owner,source.connectionId,source.provider);
  if(source.provider==='sharepoint'){
    const data=await graphItem(sql,env,owner,credential as GraphCredential,graphId(source.namespace)+'/'+graphId(source.fileId));
    if(data.deleted||data.folder)throw new MediaError('SOURCE_ACCESS','This SharePoint or OneDrive file cannot be read.');
    const file=graphEntry(source.connectionId,data);
    const kind=sheetKind(file.mimeType,file.name);
    if(!kind||kind==='google_sheet')throw new MediaError('NOT_A_SHEET','This file is not an Excel (.xlsx) or CSV file.');
    return {...source,name:file.name,mimeType:file.mimeType,version:file.version,kind,byteLength:file.byteLength};
  }
  const url='https://www.googleapis.com/drive/v3/files/'+safeId(source.fileId)+'?supportsAllDrives=true&fields=id,name,mimeType,size,version,modifiedTime,trashed,capabilities(canDownload)'+DRIVE_CONTENT_FIELDS;
  const data=await (await checked(await driveFetch(sql,env,owner,credential as DriveCredential,url,{source:{fileId:source.fileId,resourceKey:source.resourceKey},timeoutMs:20000}))).json() as any;
  if(data.trashed)throw new MediaError('SOURCE_ACCESS','This file is in the Drive trash.');
  const name=String(data.name??source.fileId),mimeType=String(data.mimeType??'');
  const kind=sheetKind(mimeType,name);
  if(!kind)throw new MediaError('NOT_A_SHEET','This file is not a Google Sheet, an Excel (.xlsx) or a CSV file.');
  if(kind!=='google_sheet'&&data.capabilities?.canDownload===false)throw new MediaError('SOURCE_ACCESS','Downloads are disabled on this Drive file.');
  const version=kind==='google_sheet'?`v${data.version??''}:${data.modifiedTime??''}`:String(data.headRevisionId??data.md5Checksum??data.version??'');
  return {...source,name,mimeType,version,kind,byteLength:Number(data.size??0)};
}
export async function planSheetBytes(sql:Sql,env:Env,owner:Pick<BoundAccount,'orgId'|'workspaceId'>,meta:PlanSheetMeta):Promise<{bytes:Uint8Array;kind:'xlsx'|'csv'}> {
  const credential=await cloudToken(sql,env,owner,meta.connectionId,meta.provider);
  if(meta.byteLength>PLAN_SHEET_BYTES)throw new MediaError('TOO_LARGE','The plan file is larger than 10 MB.');
  let response:Response;
  if(meta.provider==='sharepoint')response=await checked(await graphFetch(sql,env,owner,credential as GraphCredential,GRAPH+'/drives/'+graphId(meta.namespace)+'/items/'+graphId(meta.fileId)+'/content',{timeoutMs:60000,bytes:PLAN_SHEET_BYTES}));
  else if(meta.kind==='google_sheet')response=await checked(await driveFetch(sql,env,owner,credential as DriveCredential,'https://www.googleapis.com/drive/v3/files/'+safeId(meta.fileId)+'/export?mimeType='+encodeURIComponent(XLSX),{source:{fileId:meta.fileId,resourceKey:meta.resourceKey},timeoutMs:60000,bytes:PLAN_SHEET_BYTES}));
  else response=await checked(await driveFetch(sql,env,owner,credential as DriveCredential,'https://www.googleapis.com/drive/v3/files/'+safeId(meta.fileId)+'?alt=media&supportsAllDrives=true',{source:{fileId:meta.fileId,resourceKey:meta.resourceKey},timeoutMs:60000,bytes:PLAN_SHEET_BYTES}));
  const buffer=new Uint8Array(await response.arrayBuffer());
  if(buffer.byteLength>PLAN_SHEET_BYTES)throw new MediaError('TOO_LARGE','The plan file is larger than 10 MB.');
  return {bytes:buffer,kind:meta.kind==='csv'?'csv':'xlsx'};
}
