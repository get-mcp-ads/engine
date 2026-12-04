import { adsHash, OpenAIAdsError } from '@get-mcp-ads/db/openai-ads';
import { OpenAIAdsMutations, openaiAdsMutationStore, OPENAI_ADS_MUTATIONS_DDL, type AdsMutationStore } from '@get-mcp-ads/db/openai-ads-mutations';
import { workspaceAccounts, type WorkspaceSql } from '@get-mcp-ads/db/workspaces';
import type { ConnectionRecord } from './credentials';
import type { OpenAIAdsConfig } from './sources/openai_ads/tools';
import type { Env } from './types';
import type { Sql } from './db';
const initialized=new WeakMap<Sql,Promise<void>>();
function schema(sql:Sql){let task=initialized.get(sql);if(!task){task=sql.query(OPENAI_ADS_MUTATIONS_DDL).then(()=>{});initialized.set(sql,task);void task.catch(()=>initialized.delete(sql));}return task;}
export function openaiAdsWritesAvailable(env:Env,id?:string){
  if(env.ADS_OPENAI_ENABLED!=='true'||env.ADS_OPENAI_WRITES_ENABLED!=='true')return false;
  if(!env.ADS_OPENAI_WRITE_ACCOUNT_IDS)return true;
  try{const ids:unknown=JSON.parse(env.ADS_OPENAI_WRITE_ACCOUNT_IDS);return Array.isArray(ids)&&ids.every(v=>typeof v==='string')&&(id?ids.includes(id):ids.length>0);}catch{return false;}
}
export async function openaiAdsRuntime(config:OpenAIAdsConfig,env:Env,connection:ConnectionRecord,orgId?:string,sql?:Sql,workspaceId?:string,actor?:string):Promise<OpenAIAdsConfig>{
  const flags={writesEnabled:openaiAdsWritesAvailable(env,config.verifiedAccountId),activationEnabled:env.ADS_OPENAI_ACTIVATION_ENABLED==='true'};
  if(!sql||!orgId||!actor||!connection.id)return {...config,...flags};
  const fingerprint=(c:ConnectionRecord)=>adsHash([c.id,c.encrypted_access_token,c.metadata?.connectedAt??null,workspaceId??null]);
  const grantHash=await fingerprint(connection),store=openaiAdsMutationStore(sql);
  const durable=Object.fromEntries(Object.entries(store).map(([name,fn])=>[name,async(...args:unknown[])=>{await schema(sql);return (fn as (...a:any[])=>Promise<unknown>)(...args);}])) as unknown as AdsMutationStore;
  return {...config,...flags,mutations:new OpenAIAdsMutations({scope:{orgId,workspaceId,actor,connectionId:connection.id,grantHash},store:durable,authorize:async(id,apply)=>{
    if(env.ADS_OPENAI_ENABLED!=='true'||id!==config.verifiedAccountId||!config.allowedAccountIds.includes(id)||apply&&!openaiAdsWritesAvailable(env,id))throw new OpenAIAdsError(403,'AUTHORIZATION_CHANGED','ChatGPT Ads access or write authorization changed.');
    const [live]=await sql`SELECT id,platform,account_ids,encrypted_access_token,metadata FROM ad_connections WHERE id=${connection.id}::uuid AND org_id=${orgId}::uuid AND platform='openai_ads' AND status='active'`;
    if(!live||live.metadata?.openaiAdAccountId!==id||!live.account_ids?.includes(id)||await fingerprint(live as ConnectionRecord)!==grantHash)throw new OpenAIAdsError(403,'AUTHORIZATION_CHANGED','The key, account selection or connection grant changed. Review a new request.');
    if(workspaceId&&!(await workspaceAccounts(sql as unknown as WorkspaceSql,orgId,workspaceId)).some(a=>a.platform==='openai_ads'&&a.account_id===id))throw new OpenAIAdsError(403,'AUTHORIZATION_CHANGED','ChatGPT Ads is no longer assigned to this workspace.');
  }})};
}
