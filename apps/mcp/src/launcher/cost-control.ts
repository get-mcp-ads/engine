import type { Sql } from '../db';
import type { BoundAccount } from '../types';
import { MediaError } from './errors';

type Owner = Pick<BoundAccount,'orgId'|'workspaceId'>;
export type CostBudget = {key:string;seconds:number;units:number;limit:number};
export async function costAdmission(sql:Sql,budgets:CostBudget[]) {
  const [row]=await sql`SELECT launcher_admit_cost(${JSON.stringify(budgets)}::jsonb) AS admitted`;
  if(row?.admitted!==true)throw new MediaError('MEDIA_CAPACITY_PENDING','Media service capacity is temporarily busy. Your selection and saved progress are preserved; retry shortly.',60);
}
export async function sourceFetch(sql:Sql,owner:Owner,provider:string,input:RequestInfo|URL,init:RequestInit,bytes=0) {
  const budgets:CostBudget[]=[
    {key:`source:${provider}:minute`,seconds:60,units:1,limit:2000},
    {key:`source:${provider}:day`,seconds:86400,units:1,limit:100000},
    {key:`source:${provider}:${owner.orgId}:${owner.workspaceId??owner.orgId}`,seconds:60,units:1,limit:600},
  ];
  if(bytes)budgets.push({key:`source:${provider}:bytes`,seconds:86400,units:bytes,limit:200_000_000_000});
  await costAdmission(sql,budgets);
  const start=Date.now();
  try{
    const response=await fetch(input,init);
    console.log(JSON.stringify({event:'launcher_source_request',provider,status:response.status,elapsedMs:Date.now()-start,reservedDownloadBytes:bytes}));
    return response;
  }catch(error){console.log(JSON.stringify({event:'launcher_source_request',provider,status:'network_error',elapsedMs:Date.now()-start,reservedDownloadBytes:bytes}));throw error;}
}
export async function admitPreview(sql:Sql,owner:Owner,bytes:number) {
  await costAdmission(sql,[
    {key:'preview:global',seconds:60,units:1,limit:2000},
    {key:`preview:${owner.orgId}:${owner.workspaceId??owner.orgId}`,seconds:60,units:1,limit:240},
    {key:`preview:bytes:${owner.orgId}`,seconds:3600,units:bytes,limit:20_000_000_000},
  ]);
}
