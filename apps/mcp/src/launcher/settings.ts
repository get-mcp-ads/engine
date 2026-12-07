import { z } from 'zod';
import type { Sql } from '../db';
import type { BoundAccount } from '../types';
import { namingSchema } from '../media-plan/document';
import type { Convention } from './naming-check';
import type { Target } from './schema';
export const clientSettings=z.object({
  naming:z.object({campaign:z.string().max(300).optional(),group:z.string().max(300).optional(),ad:z.string().max(300).optional()}).strict().optional(),
  utm:z.record(z.string(), z.string().max(500)).optional(),
  languages:z.array(z.string().min(2).max(20)).max(20).optional(),
  countries:z.array(z.string().regex(/^[A-Z]{2}$/)).max(100).optional(),
  note:z.string().max(2000).optional(),
  convention:namingSchema.optional(),
  accounts:z.array(z.object({platform:z.string().min(1).max(40),accountId:z.string().min(1).max(100)}).strict()).max(200).optional(),
}).strict();
const accountKey=(id:string)=>id.replace(/^act_/,'').replace(/-/g,'');
export async function conventionsOf(sql:Sql,owner:BoundAccount):Promise<(target:Pick<Target,'platform'|'accountId'>)=>Convention|null>{
  const rows=await sql`SELECT client_key,settings FROM launcher_client_settings WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND settings ? 'convention'`;
  const profiles=rows.flatMap(r=>{const parsed=clientSettings.safeParse(r.settings);return parsed.success&&parsed.data.convention?[{clientKey:String(r.client_key),naming:parsed.data.convention,accounts:parsed.data.accounts}]:[];});
  return target=>{
    const matching=profiles.filter(p=>!p.accounts||p.accounts.some(a=>a.platform===target.platform&&accountKey(a.accountId)===accountKey(target.accountId)));
    const named=matching.filter(p=>p.accounts);
    const chosen=named.length?named:matching;
    if(chosen.length>1)throw new Error(`Several client naming conventions apply to ${target.platform} account ${target.accountId} (${chosen.map(p=>p.clientKey).join(', ')}): list the account in only one of them with save_launcher_client_settings. Nothing was prepared.`);
    return chosen[0]?{clientKey:chosen[0].clientKey,naming:chosen[0].naming}:null;
  };
}
export async function utmOf(sql:Sql,owner:BoundAccount):Promise<(platform:string,accountId:string)=>{clientKey:string;utm:Record<string,string>}|null>{
  const rows=await sql`SELECT client_key,settings FROM launcher_client_settings WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND settings ? 'utm'`;
  const profiles=rows.flatMap(r=>{const parsed=clientSettings.safeParse(r.settings);return parsed.success&&parsed.data.utm&&Object.keys(parsed.data.utm).length?[{clientKey:String(r.client_key),utm:parsed.data.utm,accounts:parsed.data.accounts}]:[];});
  return (platform,accountId)=>{
    const matching=profiles.filter(p=>!p.accounts||p.accounts.some(a=>a.platform===platform&&accountKey(a.accountId)===accountKey(accountId)));
    const named=matching.filter(p=>p.accounts);
    const chosen=named.length?named:matching;
    if(chosen.length>1)throw new Error(`Several client UTM templates apply to ${platform} account ${accountId} (${chosen.map(p=>p.clientKey).join(', ')}): list the account in only one of them with save_launcher_client_settings, or pass utm in the call.`);
    return chosen[0]?{clientKey:chosen[0].clientKey,utm:chosen[0].utm}:null;
  };
}
export async function readSettings(sql:Sql,owner:BoundAccount,clientKey:string){
  const [row]=await sql`SELECT client_key,revision,settings,updated_at FROM launcher_client_settings WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND client_key=${clientKey}`;
  return {profile:row??null,note:'Apply only when requested for this client. Recheck account access and show inherited values in the current proposal. This profile never approves ads or activation.'};
}
export async function saveSettings(sql:Sql,owner:BoundAccount,clientKey:string,revision:number,settings:z.infer<typeof clientSettings>){
  const [role]=await sql`SELECT m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=${owner.orgId} AND u.clerk_user_id=${owner.clerkUserId}`;
  if(!role||!['owner','admin'].includes(role.role))throw new Error('A workspace owner or administrator must save shared client settings.');
  const rows=revision===0?await sql`INSERT INTO launcher_client_settings(org_id,workspace_id,client_key,settings,updated_by) VALUES(${owner.orgId},${owner.workspaceId??owner.orgId},${clientKey},${JSON.stringify(settings)}::jsonb,${owner.clerkUserId}) ON CONFLICT DO NOTHING RETURNING revision`:
    await sql`UPDATE launcher_client_settings SET settings=${JSON.stringify(settings)}::jsonb,revision=revision+1,updated_by=${owner.clerkUserId},updated_at=now() WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND client_key=${clientKey} AND revision=${revision} RETURNING revision`;
  if(!rows.length)throw new Error('Client settings changed. Read the current revision before saving.');
  return readSettings(sql,owner,clientKey);
}
