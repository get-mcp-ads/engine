import { composioDriveRevoke, composioMicrosoftRevoke, isComposioDrive, isComposioMicrosoft } from '@get-mcp-ads/db/composio';
import type { Sql } from '../db';
import type { BoundAccount,Env } from '../types';
import { decryptToken } from '../crypto';
import { MediaError } from './cloud';
import { cloudTokenRequest } from '@get-mcp-ads/db/launcher';
import { settleImport } from './media-store';
export async function disconnectSource(sql:Sql,env:Env,owner:BoundAccount,id:string){
  const [role]=await sql`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=${owner.orgId} AND u.clerk_user_id=${owner.clerkUserId}`;
  if(!role||!['owner','admin'].includes(role.role))throw new MediaError('ADMIN_REQUIRED','A workspace owner or administrator must disconnect a shared source.');
  const [canonical]=await sql`SELECT COALESCE(canonical_connection_id,id) AS id FROM launcher_connections WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId}`;
  if(!canonical)throw new MediaError('SOURCE_ACCESS','Source connection unavailable.');
  id=canonical.id;
  const [connection]=await sql`UPDATE launcher_connections SET revoked_at=COALESCE(revoked_at,now()),updated_at=now(),refresh_lease=NULL,refresh_until=NULL WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} RETURNING *`;
  if(!connection)throw new MediaError('SOURCE_ACCESS','Source connection unavailable.');
  await sql`UPDATE launcher_connections SET revoked_at=now(),encrypted_credentials='',refresh_lease=NULL,refresh_until=NULL WHERE canonical_connection_id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId}`;
  let providerRevoked=false;
  try{
    if(connection.encrypted_credentials&&env.TOKEN_ENCRYPTION_KEY&&connection.provider==='google_drive'&&isComposioDrive(connection.scopes)){
      const stored=JSON.parse(await decryptToken(connection.encrypted_credentials,env.TOKEN_ENCRYPTION_KEY));
      providerRevoked=await composioDriveRevoke(env as Record<string,string|undefined>,String(stored.connected_account_id??''));
    }else if(connection.encrypted_credentials&&env.TOKEN_ENCRYPTION_KEY&&connection.provider==='sharepoint'&&isComposioMicrosoft(connection.scopes)){
      const stored=JSON.parse(await decryptToken(connection.encrypted_credentials,env.TOKEN_ENCRYPTION_KEY));
      providerRevoked=await composioMicrosoftRevoke(env as Record<string,string|undefined>,String(stored.connected_account_id??''));
    }else if(connection.encrypted_credentials&&env.TOKEN_ENCRYPTION_KEY&&['google_drive','dropbox'].includes(connection.provider)){
      const token=JSON.parse(await decryptToken(connection.encrypted_credentials,env.TOKEN_ENCRYPTION_KEY));
      const response=await fetch(connection.provider==='dropbox'?'https://api.dropboxapi.com/2/auth/token/revoke':'https://oauth2.googleapis.com/revoke',{
        method:'POST',...(connection.provider==='dropbox'?{headers:{authorization:'Bearer '+token.access_token}}:{body:new URLSearchParams({token:token.refresh_token??token.access_token})}),redirect:'manual',signal:AbortSignal.timeout(10000),
      });providerRevoked=response.ok;await response.body?.cancel();
    }else if(connection.encrypted_credentials&&env.TOKEN_ENCRYPTION_KEY&&connection.provider==='frameio'){
      const token=JSON.parse(await decryptToken(connection.encrypted_credentials,env.TOKEN_ENCRYPTION_KEY));
      const revoke=cloudTokenRequest('frameio',env as Record<string,string|undefined>,{token:token.refresh_token??token.access_token,token_type_hint:token.refresh_token?'refresh_token':'access_token'});
      const response=await fetch('https://ims-na1.adobelogin.com/ims/revoke',{...revoke.init,redirect:'manual',signal:AbortSignal.timeout(10000)});
      providerRevoked=response.ok;await response.body?.cancel();
    }
  }catch{/* Local disconnection takes effect even when the provider is unavailable. */}
  await sql`UPDATE launcher_connections SET encrypted_credentials='' WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND revoked_at IS NOT NULL`;
  return {disconnected:true,providerRevoked,originalFilesUnchanged:true,note:connection.provider==='keepeek'?'Keepeek is disconnected from this workspace: its API account login and password are erased here. Its administrator can also deactivate that API account in Keepeek. Existing temporary copies retain their expiry.':connection.provider==='figma'?'Figma is disconnected from this workspace. Other authorized workspaces keep their access. Existing temporary copies retain their expiry.':providerRevoked?'Source access revoked. Existing temporary copies retain their expiry.':'Get MCP Ads credentials were removed. You can also revoke the application in the provider’s account permissions.'};
}
export async function cancelImport(sql:Sql,owner:BoundAccount,id:string){
  const [batch]=await sql`UPDATE launcher_imports SET state='cancelled' WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId} RETURNING id`;
  if(!batch)throw new MediaError('IMPORT_NOT_FOUND','This import is unavailable.');
  await sql`UPDATE launcher_media SET state='cancelled',expires_at=LEAST(expires_at,now()) WHERE import_id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND user_id=${owner.clerkUserId} AND state IN ('queued','importing','uploading','failed')`;
  await settleImport(sql,id);
  return {id,cancelled:true,nextAction:'Unfinished transfers stopped. Ready files, existing drafts and all native advertising objects are unchanged.'};
}
