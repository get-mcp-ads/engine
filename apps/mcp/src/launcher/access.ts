import { workspaceAccess, type WorkspaceSql } from '@get-mcp-ads/db/workspaces';
import type { Sql } from '../db';
import type { BoundAccount } from '../types';
import { MediaError } from './cloud';
import { SELF_HOSTED_PLAN } from '@get-mcp-ads/db/plans';

export async function launcherOwner(sql:Sql,scope:Pick<BoundAccount,'orgId'|'clerkUserId'|'workspaceId'>,write=false):Promise<BoundAccount>{
  const [user]=await sql`SELECT u.id,o.created_at,o.extra_accounts FROM users u JOIN memberships m ON m.user_id=u.id JOIN orgs o ON o.id=m.org_id WHERE u.clerk_user_id=${scope.clerkUserId} AND m.org_id=${scope.orgId}`;
  if(!user)throw new MediaError('WORKSPACE_FORBIDDEN','Workspace access was removed.');
  const access=await workspaceAccess(sql as unknown as WorkspaceSql,scope.orgId,user.id,scope.workspaceId??scope.orgId);
  if(write&&access.permission!=='write')throw new MediaError('WORKSPACE_FORBIDDEN','This operation requires current workspace write access.');
  return {...scope,workspaceId:access.id,userId:user.id,permission:access.permission,plan:SELF_HOSTED_PLAN,orgCreatedAt:String(user.created_at),extraAccounts:Number(user.extra_accounts??0),dev:false};
}
