import { linkImportInput, importFromLinks } from "./link-import";
import { disconnectSource,cancelImport } from "./media-control";
import { clientSettings, readSettings, saveSettings } from "./settings";
import { prepareUpload } from "./upload";
import { z } from 'zod';
import { builtOnce, zodToJsonSchema } from '../json-schema';
import { CLOUD_PROVIDERS, LAUNCHER_LIMITS } from '@get-mcp-ads/db/launcher';
import type { Sql } from '../db';
import type { BoundAccount, Env } from '../types';
import { listCloud, MediaError, sourceThumbnail } from './cloud';
import { importSelection, importView, mediaPeriod, restoreMedia } from './media-store';
import { accountMediaQuery, listAccountMedia } from './native-media';
import type { ExecuteTool } from './engine';
import { handoffLink } from '../handoff';
import { pickerSchemas,preparePicker,pickerView } from './media-picker';
import { isComposioDrive, isComposioMicrosoft } from '@get-mcp-ads/db/composio';
const source=z.object({provider:z.enum(CLOUD_PROVIDERS),connectionId:z.string().guid(),fileId:z.string().min(1).max(2000),version:z.string().min(1).max(200),sharedLink:z.string().url().max(4000).optional(),sharedPath:z.string().max(2000).optional(),resourceKey:z.string().max(200).optional(),namespace:z.string().regex(/^[\w!.-]{1,200}$/).optional()}).strict().refine(s=>s.namespace===undefined||(s.provider==='sharepoint'?true:/^\d+$/.test(s.namespace)),{message:'Invalid namespace.',path:['namespace']});
export const mediaSchemas={
  ...pickerSchemas,
  import_launcher_media_from_link: linkImportInput,
  list_launcher_account_media:accountMediaQuery,
  disconnect_launcher_media_source:z.object({connectionId:z.string().guid().describe("Shared connection to revoke in this workspace."),confirm:z.literal(true).describe("User explicitly requested disconnecting this source.")}).strict(),
  cancel_launcher_media_import:z.object({id:z.string().guid().describe("Import whose unfinished transfers should be cancelled."),confirm:z.literal(true).describe("User explicitly requested cancelling unfinished transfers.")}).strict(),
  preview_launcher_source_file:z.object({source:source.describe("Exact file version from source inventory. Fetches a provider thumbnail only.")}).strict(),
  restore_launcher_media:z.object({expiredMediaId:z.string().guid().describe("Original media ID in the approved launch."),replacementMediaId:z.string().guid().describe("New ready import with byte-identical original content.")}).strict(),
  get_launcher_client_settings:z.object({clientKey:z.string().trim().min(1).max(100).describe("Stable client name/key within this workspace.")}).strict(),
  save_launcher_client_settings:z.object({clientKey:z.string().trim().min(1).max(100).describe("Stable client name/key within this workspace."),revision:z.number().int().nonnegative().describe("Current settings revision; 0 for new settings."),settings:clientSettings.describe("Explicitly requested stable conventions; budgets and dates are excluded."),confirm:z.literal(true).describe("True only after the user requested saving these conventions.")}).strict(),
  list_launcher_media_sources:z.object({}).strict(),
  get_launcher_media_selection:z.object({id:z.string().guid().describe("Selection ID copied from Exports after choosing Drive, Dropbox or Figma media.")}).strict(),
  list_launcher_source_files:z.object({connectionId:z.string().guid().describe("Connected source ID from list_launcher_media_sources."),folder:z.string().max(4000).describe("User-provided folder or file link (Drive, SharePoint, OneDrive, Dropbox), Figma design/frame URL, or provider path/ID."),subpath:z.string().max(2000).optional().describe("Relative subfolder path from a shared Dropbox folder browse result. Never recurse unless requested."),cursor:z.string().max(12000).optional().describe("Next-page cursor returned for this same folder."),namespace:z.string().regex(/^\d+$/).optional().describe("Dropbox team-space namespace, if required by the source.")}).strict(),
  import_launcher_media:z.object({requestId:z.string().guid().describe("Unique lot ID. Reuse only for retries of the exact same selection."),files:z.array(source).min(1).max(200).describe("Explicit selected file versions from source inventory, from any connected sources.")}).strict(),
  get_launcher_media_import:z.object({id:z.string().guid().describe("Saved import ID returned when reserving the lot.")}).strict(),
  get_launcher_usage:z.object({}).strict(),
  prepare_launcher_upload:z.object({requestId:z.string().guid().describe("Unique lot ID. Reuse only for retries of the exact same selection."),files:z.array(z.object({name:z.string().min(1).max(200),mimeType:z.enum(["image/jpeg","image/png","image/webp","image/gif","video/mp4","video/webm","video/quicktime","audio/mpeg"]),byteLength:z.number().int().positive()}).strict()).min(1).max(200).describe("Selected files with exact names, MIME types and byte sizes; no file bytes here.")}).strict(),
};
const descriptions={
  import_launcher_media_from_link: "Use when the person pastes links to creatives (Frame.io incl. f.io, Dropbox folder, Figma file/frame, Drive, SharePoint, OneDrive). One call reads the folder, keeps images/videos and starts the import. Unconnected source: connectUrl. Drive, SharePoint, OneDrive: any file or folder the connected account can open; a folder with subfolders returns choose_files to pick from. Then get_launcher_media_import. No ad writes.",
  get_launcher_media_selection:'Read the selectionId copied from the Exports page of the Get MCP Ads dashboard after choosing Drive, Dropbox or Figma media. This user and workspace must match the saved selection. Import the exact returned files with import_launcher_media, reusing importRequestId on retries, then read get_launcher_media_import until ready. No ads are authorized.',
  prepare_launcher_media_picker:'Offer an optional minimal web selection page for explicitly requested Drive/Dropbox/Figma folders when the client cannot show the MCP App or useful images. The same selection/import services run behind both views. No targeting/campaign forms or ad writes. Do not open the link automatically. Preserve its ID and read get_launcher_media_picker after the user returns.',
  get_launcher_media_picker:'Read the import saved by this user/workspace’s optional web media picker. Returns ready media IDs and pending/failed files for continuing the same conversation. Does not create ads or import another copy.',
  list_launcher_account_media:'Browse a page of existing Meta, TikTok, Google Ads or Snapchat image/video media in the selected account with visual previews. This opens a selection picker: wait for the user to choose; listing results is not a selection. If the user already selected exact media in the conversation, reuse those references rather than opening a new library picker. Reuse the returned native object in a proposal asset with field nativeId; selected native files count toward the lot limit and consume no incoming volume. No R2 copy or ad creation. Use cursor for the same account and kind. Native IDs cannot move between accounts or platforms; request an accessible original for another destination.',
  disconnect_launcher_media_source:'Disconnect a workspace Drive/SharePoint/Dropbox/Figma source and erase credentials. Owner/admin only; explicit confirm=true required. Existing cloud originals and native ads are untouched. Temporary copies keep their normal expiry.',
  cancel_launcher_media_import:'Cancel unfinished transfers in this user/workspace import and release remaining reservations. Requires explicit confirm=true. Completed files retain their expiry and existing advertising objects are untouched.',
  preview_launcher_source_file:'One provider thumbnail of a selected file version from any source. Call it before visual judgments. It neither imports the original nor shows every video frame; if unavailable, say so rather than infer the visual from the file name.',
  restore_launcher_media:'Restore an expired original using a ready reimport with the identical SHA-256, MIME type and size. Preserves the approved plan and completed native objects. Different bytes are refused and need a new approval. Reopen then continue the saved launch; this tool itself performs no advertising write.',
  get_launcher_client_settings:'Read explicitly saved naming, UTM and stable targeting conventions for a named client in this workspace. A saved convention is enforced by the server on every name a launch, copy or media plan writes on its accounts: write names as it says. These settings never supply budgets/dates or authorize ads. Mark inherited values as client_settings in the launch provenance.',
  save_launcher_client_settings:'Save shared client naming, UTM and stable targeting conventions only when explicitly requested. convention takes the media plan naming schema (templates, byPlatform, fields, codes, enforcement) and accounts the ad accounts it governs. Requires workspace owner/admin, exact revision (0 to create) and confirm=true. Never infer persistent preferences from observed ads. Budgets and dates cannot be saved.',
  prepare_launcher_upload:'Reserve an explicit selection of local files and return one minimal browser upload link when the AI client cannot transfer file bytes. Name, MIME, exact size required. Private, resumable uploads expire in 48 hours, create no ads; scripts read scriptProtocol. Reuse requestId for the same lot. Do not open the link automatically.',
  list_launcher_media_sources:'List connected Google Drive, SharePoint/OneDrive, Dropbox and Figma sources in this workspace, plus connection links. For Drive, SharePoint and OneDrive, pass any folder or file link to list_launcher_source_files or import_launcher_media_from_link. Does not import files or grant access. Cloud sources are shared by this workspace.',
  list_launcher_source_files:'Read one page of a user-specified Dropbox folder, Figma design/frame URL, or Google Drive, SharePoint or OneDrive folder or file link (a folder is listed with every subfolder). Figma frames export as PNG at 1×, pinned to the returned file version; byteLength 0 with sizePending means the export size is checked on import. Use the returned cursor for the same folder; open subfolders only when requested. Returns names, types, known sizes and immutable source versions. Metadata is not visual inspection. No original files are copied.',
  import_launcher_media:'Import only selected source versions (Drive, SharePoint, Dropbox, Figma, Frame.io) into private, temporary storage. Use the source objects returned by list_launcher_source_files or get_launcher_media_selection. Files remain unchanged at source; shared plan quotas apply; no ad creation is approved. Returns a durable import ID; the transfer continues when the chat closes. Reuse requestId on retries.',
  get_launcher_media_import:'Read saved import progress and ready media IDs. Reference ready IDs as asset.mediaId in a campaign proposal. Failed files and expiry remain visible; never silently omit them.',
  get_launcher_usage:'Read Launcher limits and current reserved/used volume and ad allowance. Sources and workspaces in the same subscribing organization share these quotas. Return limits, renewal date and billing link; never charge or upgrade automatically.',
};
export const MEDIA_TOOLS=Object.entries(mediaSchemas).map(([name,schema])=>({name,description:descriptions[name as keyof typeof descriptions],get inputSchema() { return builtOnce(this, () => zodToJsonSchema(schema,{$refStrategy:'none'})); },annotations:{readOnlyHint:!['prepare_launcher_media_picker','import_launcher_media','import_launcher_media_from_link','prepare_launcher_upload','save_launcher_client_settings','restore_launcher_media','disconnect_launcher_media_source','cancel_launcher_media_import'].includes(name),destructiveHint:["disconnect_launcher_media_source","cancel_launcher_media_import","save_launcher_client_settings"].includes(name),idempotentHint:true,openWorldHint:false}}));
export async function mediaWorkspace(name:keyof typeof mediaSchemas,raw:unknown,sql:Sql,env:Env,owner:BoundAccount,call?:ExecuteTool):Promise<Record<string,unknown>> {
  mediaSchemas[name].parse(raw);
  if(name==='import_launcher_media_from_link')return importFromLinks(sql,env,owner,linkImportInput.parse(raw));
  if(name==='prepare_launcher_media_picker')return preparePicker(sql,env,owner,pickerSchemas.prepare_launcher_media_picker.parse(raw));
  if(name==='get_launcher_media_picker')return pickerView(sql,owner,pickerSchemas.get_launcher_media_picker.parse(raw).id);
  if(name==='list_launcher_account_media'){
    if(!call)throw new MediaError('NATIVE_MEDIA_CONFIG','Account library access is unavailable.');
    return {...await listAccountMedia(accountMediaQuery.parse(raw),call),limits:LAUNCHER_LIMITS[owner.plan]};
  }
  if(name==='disconnect_launcher_media_source')return disconnectSource(sql,env,owner,mediaSchemas.disconnect_launcher_media_source.parse(raw).connectionId);
  if(name==='cancel_launcher_media_import')return cancelImport(sql,owner,mediaSchemas.cancel_launcher_media_import.parse(raw).id);
  if(name==='preview_launcher_source_file')return sourceThumbnail(sql,env,owner,mediaSchemas.preview_launcher_source_file.parse(raw).source);
  if(name==='restore_launcher_media'){const r=mediaSchemas.restore_launcher_media.parse(raw);return restoreMedia(sql,owner,r.expiredMediaId,r.replacementMediaId);}
  if(name==='get_launcher_client_settings')return readSettings(sql,owner,mediaSchemas.get_launcher_client_settings.parse(raw).clientKey);
  if(name==='save_launcher_client_settings'){const value=mediaSchemas.save_launcher_client_settings.parse(raw);return saveSettings(sql,owner,value.clientKey,value.revision,value.settings);}
  if(name==='prepare_launcher_upload'){const upload=mediaSchemas.prepare_launcher_upload.parse(raw);return prepareUpload(sql,env,owner,upload.requestId,upload.files);}
  if(name==='get_launcher_media_selection') {
    const {id}=mediaSchemas.get_launcher_media_selection.parse(raw);
    const [selection]=await sql`SELECT s.* FROM launcher_drive_selections s JOIN launcher_connections c ON c.id=s.connection_id AND c.org_id=s.org_id AND c.workspace_id=s.workspace_id WHERE s.id=${id} AND s.org_id=${owner.orgId} AND s.workspace_id=${owner.workspaceId??owner.orgId} AND s.user_id=${owner.clerkUserId} AND s.expires_at>now() AND c.revoked_at IS NULL`;
    if(!selection)throw new MediaError('SELECTION_UNAVAILABLE','This media selection expired or is unavailable to this user in this workspace. Select the media again.');
    return {id:selection.id,selectionId:selection.id,preselected:true,files:selection.files,expiresAt:selection.expires_at,importRequestId:selection.id,limits:LAUNCHER_LIMITS[owner.plan],nextAction:'Preview selected files when useful, then import their exact source objects with import_launcher_media. Reuse importRequestId on retries. No ads are authorized by this selection.'};
  }
  if(name==='list_launcher_media_sources') {
    const sources=(await sql`SELECT id,provider,label,scopes FROM launcher_connections WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND revoked_at IS NULL AND canonical_connection_id IS NULL ORDER BY created_at DESC`).filter(s=>(s.provider!=='google_drive'||isComposioDrive(s.scopes))&&(s.provider!=='sharepoint'||isComposioMicrosoft(s.scopes)));
    const selections=await sql`SELECT s.id,c.provider,s.created_at,s.expires_at,jsonb_array_length(s.files) AS file_count FROM launcher_drive_selections s JOIN launcher_connections c ON c.id=s.connection_id AND c.org_id=s.org_id AND c.workspace_id=s.workspace_id WHERE s.org_id=${owner.orgId} AND s.workspace_id=${owner.workspaceId??owner.orgId} AND s.user_id=${owner.clerkUserId} AND s.expires_at>now() AND c.revoked_at IS NULL ORDER BY s.created_at DESC LIMIT 10`;
    const workspaceId=owner.workspaceId??owner.orgId;
    const links=await Promise.all(sources.map(s=>handoffLink(env,owner,'/dashboard/exports?source='+s.provider+'&connection='+encodeURIComponent(s.id),workspaceId)));
    return {sources:sources.map((s,i)=>({...s,selectionUrl:links[i],...(s.provider==='google_drive'?{requiresReconnect:false,access:'Every file this Google account can open. Pass any folder or file link to list_launcher_source_files or import_launcher_media_from_link; subfolders are listed with their path.'}:s.provider==='sharepoint'?{requiresReconnect:false,access:'Every SharePoint and OneDrive file this Microsoft account can open. Pass any folder or file link to list_launcher_source_files or import_launcher_media_from_link; subfolders are listed with their path.'}:{})})),mediaSelectionTool:'get_launcher_media_selection',mediaSelections:selections,connectUrl:await handoffLink(env,owner,'/launcher/connect',workspaceId),limits:LAUNCHER_LIMITS[owner.plan]};
  }
  if(name==='get_launcher_usage'){
    const period=await mediaPeriod(sql,owner);
    const [media]=await sql`SELECT COALESCE(sum(consumed_bytes),0) AS used_bytes,COALESCE(sum(reserved_bytes),0) AS reserved_bytes FROM launcher_imports WHERE org_id=${owner.orgId} AND period_start=${period.start}`;
    const [ads]=await sql`SELECT COALESCE(sum(reserved_ads),0) AS reserved_ads,COALESCE(sum(confirmed_ads),0) AS created_ads,COALESCE(sum(reserved_ads+confirmed_ads),0) AS reserved_or_created_ads FROM launcher_runs WHERE org_id=${owner.orgId} AND period_start=${period.start}`;
    return {limits:LAUNCHER_LIMITS[owner.plan],period,quotaScope:'subscription_organization',used_bytes:Number(media.used_bytes),reserved_bytes:Number(media.reserved_bytes),created_ads:Number(ads.created_ads),reserved_ads:Number(ads.reserved_ads),reserved_or_created_ads:Number(ads.reserved_or_created_ads),noAutomaticOverage:true};
  }
  if(name==='list_launcher_source_files')return {...await listCloud(sql,env,owner,mediaSchemas.list_launcher_source_files.parse(raw)),limits:LAUNCHER_LIMITS[owner.plan]};
  if(name==='get_launcher_media_import')return importView(sql,owner,mediaSchemas.get_launcher_media_import.parse(raw).id);
  if(name==='import_launcher_media'){const selected=mediaSchemas.import_launcher_media.parse(raw);return importSelection(sql,env,owner,selected.requestId,selected.files);}
  throw new MediaError('INVALID_MEDIA_ACTION','Unknown media operation.');
}
