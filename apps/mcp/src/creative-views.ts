import type { Sql } from "./db";
import type { BoundAccount } from "./types";
import { viewConfig, type SaveViewInput, type ViewConfig } from "./creative-workspace-schema";

export type SavedView = {id:string;revision:number;name:string;clientLabel:string|null;config:ViewConfig;updatedAt:string};
export class ViewError extends Error {
  constructor(readonly code:string,message:string) { super(message); }
}
export function shiftDay(day:string,by:number):string {return new Date(Date.parse(`${day}T00:00:00Z`)+by*86400000).toISOString().slice(0,10);}
export function resolveViewPeriod(spec:ViewConfig["periodSpec"],now=new Date()):{since:string;until:string}|null {
  if(spec.type==="none") return null;
  if(spec.type==="fixed") return {since:spec.since,until:spec.until};
  const parts=new Intl.DateTimeFormat("en",{timeZone:spec.timezone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
  const value=(type:string)=>parts.find(p=>p.type===type)!.value;
  const today=`${value("year")}-${value("month")}-${value("day")}`;
  if(spec.preset==="previous_month") {const until=shiftDay(today.slice(0,8)+"01",-1);return {since:until.slice(0,8)+"01",until};}
  return {since:shiftDay(today,spec.preset==="last_7_complete_days"?-7:-30),until:shiftDay(today,-1)};
}
type Row=Record<string,unknown>;
function fromRow(row:Row):SavedView {
  const config=viewConfig.parse(typeof row.config==="string"?JSON.parse(row.config):row.config);
  return {id:String(row.id),revision:Number(row.revision),name:String(row.name),clientLabel:row.client_label==null?null:String(row.client_label),config,updatedAt:new Date(String(row.updated_at)).toISOString()};
}
const missing=()=>new ViewError("VIEW_NOT_FOUND","This view is unavailable in your current user, organisation or platform. Refresh the views list.");
export async function listViews(sql:Sql,account:BoundAccount):Promise<SavedView[]> {
  const rows=await sql`SELECT id,revision,name,client_label,config,updated_at FROM creative_views WHERE org_id=${account.orgId} AND workspace_id=${account.workspaceId??account.orgId} AND clerk_user_id=${account.clerkUserId} AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100`;
  return rows.map(fromRow);
}
export async function readView(sql:Sql,account:BoundAccount,id:string):Promise<SavedView> {
  const rows=await sql`SELECT id,revision,name,client_label,config,updated_at FROM creative_views WHERE id=${id} AND org_id=${account.orgId} AND workspace_id=${account.workspaceId??account.orgId} AND clerk_user_id=${account.clerkUserId} AND deleted_at IS NULL`;
  if(!rows.length)throw missing();return fromRow(rows[0]);
}
export async function saveView(sql:Sql,account:BoundAccount,input:SaveViewInput):Promise<SavedView> {
  const config=JSON.stringify(input.config), label=input.clientLabel?.trim()||null;
  if(input.id) {
    const rows=await sql`UPDATE creative_views SET name=${input.name},client_label=${label},config=${config}::jsonb,revision=revision+1,updated_at=now()
      WHERE id=${input.id} AND org_id=${account.orgId} AND workspace_id=${account.workspaceId??account.orgId} AND clerk_user_id=${account.clerkUserId} AND revision=${input.revision!} AND deleted_at IS NULL
      RETURNING id,revision,name,client_label,config,updated_at`;
    if(!rows.length)throw new ViewError("VIEW_CONFLICT","The view changed or was removed. Refresh the views list before updating it.");return fromRow(rows[0]);
  }
  const id=crypto.randomUUID();
  const rows=await sql`INSERT INTO creative_views (id,workspace_id,org_id,clerk_user_id,name,client_label,config)
    VALUES (${id},${account.workspaceId??account.orgId},${account.orgId},${account.clerkUserId},${input.name},${label},${config}::jsonb)
    ON CONFLICT DO NOTHING RETURNING id,revision,name,client_label,config,updated_at`;
  if(rows.length)return fromRow(rows[0]);
  const existing=(await listViews(sql,account)).find(v=>v.name.toLowerCase()===input.name.toLowerCase() && (v.clientLabel??"").toLowerCase()===(label??"").toLowerCase() && v.config.platform===input.config.platform && v.config.account_id===input.config.account_id);
  if(existing && JSON.stringify(existing.config)===JSON.stringify(input.config)) return existing;
  throw new ViewError("VIEW_EXISTS","A view with this name already exists for this client and account. Open it, update it using its revision, or choose a new name.");
}
export async function deleteView(sql:Sql,account:BoundAccount,id:string,revision:number):Promise<void> {
  const rows=await sql`UPDATE creative_views SET deleted_at=now(),updated_at=now(),revision=revision+1 WHERE id=${id} AND org_id=${account.orgId} AND workspace_id=${account.workspaceId??account.orgId} AND clerk_user_id=${account.clerkUserId} AND revision=${revision} AND deleted_at IS NULL RETURNING id`;
  if(!rows.length)throw new ViewError("VIEW_CONFLICT","The view changed or was removed. Refresh the views list before removing it.");
}
