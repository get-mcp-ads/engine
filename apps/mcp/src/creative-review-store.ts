import { sha256Hex, type Sql } from "./db";
import type { BoundAccount } from "./types";
import { clientProfile, type ClientProfile, type CreateReviewInput, type ReviewScope, type SavedBrief } from "./creative-review-schema";
import { publicReview, normalizeReviewBusinessNames, type CreativeReview, type PublicReview } from "./creative-review";
import { ViewError } from "./creative-views";

type Row=Record<string,unknown>;
const json=<T>(value:unknown):T=>(typeof value==="string"?JSON.parse(value):value) as T;
const canonical=(value:unknown):string=>JSON.stringify(value,(_key,v)=>v && typeof v==="object" && !Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
function briefFrom(row:Row):SavedBrief {
  return {...clientProfile.parse(json(row.profile)),platform:row.platform as SavedBrief["platform"],account_id:String(row.account_id),revision:Number(row.revision),updatedAt:new Date(String(row.updated_at)).toISOString()};
}
export async function readBrief(sql:Sql,owner:BoundAccount,scope:ReviewScope):Promise<SavedBrief|null> {
  const rows=await sql`SELECT platform,account_id,profile,revision,updated_at FROM creative_briefs
    WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND platform=${scope.platform} AND account_id=${scope.account_id} AND deleted_at IS NULL`;
  return rows.length?briefFrom(rows[0]):null;
}
export async function saveBrief(sql:Sql,owner:BoundAccount,input:ReviewScope & {revision:number;profile:ClientProfile}):Promise<SavedBrief> {
  const profile=JSON.stringify(input.profile);
  const rows=input.revision===0?await sql`INSERT INTO creative_briefs(workspace_id,org_id,clerk_user_id,platform,account_id,profile)
    VALUES (${owner.workspaceId??owner.orgId},${owner.orgId},${owner.clerkUserId},${input.platform},${input.account_id},${profile}::jsonb)
    ON CONFLICT(org_id,workspace_id,clerk_user_id,platform,account_id) DO UPDATE SET profile=EXCLUDED.profile,revision=creative_briefs.revision+1,updated_at=now(),deleted_at=NULL WHERE creative_briefs.deleted_at IS NOT NULL AND creative_briefs.workspace_id=EXCLUDED.workspace_id
    RETURNING platform,account_id,profile,revision,updated_at`:
    await sql`UPDATE creative_briefs SET profile=${profile}::jsonb,revision=revision+1,updated_at=now()
      WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND platform=${input.platform} AND account_id=${input.account_id} AND revision=${input.revision} AND deleted_at IS NULL
      RETURNING platform,account_id,profile,revision,updated_at`;
  if(rows.length)return briefFrom(rows[0]);
  if(input.revision===0){
    const existing=await readBrief(sql,owner,input);
    if(existing && canonical(clientProfile.strip().parse(existing))===canonical(input.profile))return existing;
  }
  throw new ViewError("BRIEF_CONFLICT","Client context changed. Reload it before saving; your draft has not overwritten another edit.");
}
export async function deleteBrief(sql:Sql,owner:BoundAccount,input:ReviewScope & {revision:number}) {
  const rows=await sql`UPDATE creative_briefs SET deleted_at=now(),updated_at=now(),revision=revision+1
    WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND platform=${input.platform} AND account_id=${input.account_id} AND revision=${input.revision} AND deleted_at IS NULL RETURNING id`;
  if(!rows.length)throw new ViewError("BRIEF_CONFLICT","Client context changed or was already removed. Reload it first.");
}
const missing=()=>new ViewError("REVIEW_NOT_FOUND","This review is unavailable for your user, organisation or advertising account.");
export async function readReview(sql:Sql,owner:BoundAccount,id:string):Promise<CreativeReview> {
  const rows=await sql`SELECT report FROM creative_reviews WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND deleted_at IS NULL`;
  if(!rows.length)throw missing();return normalizeReviewBusinessNames(json<CreativeReview>(rows[0].report));
}
function requestConfig(input:CreateReviewInput) {const {request_id:_id,reportJobs:_jobs,...config}=input;return config;}
export async function findReviewRequest(sql:Sql,owner:BoundAccount,input:CreateReviewInput):Promise<CreativeReview|null> {
  if(!input.request_id)return null;
  const rows=await sql`SELECT report,request_config,deleted_at FROM creative_reviews WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND request_id=${input.request_id}`;
  if(!rows.length)return null;
  if(rows[0].deleted_at || canonical(json(rows[0].request_config))!==canonical(requestConfig(input)))
    throw new ViewError("REVIEW_REQUEST_CONFLICT","This request ID was already used for a different or deleted review. Start a new review with a new request ID.");
  return normalizeReviewBusinessNames(json<CreativeReview>(rows[0].report));
}
export async function storeReview(sql:Sql,owner:BoundAccount,input:CreateReviewInput,review:CreativeReview):Promise<CreativeReview> {
  review=normalizeReviewBusinessNames(review);
  const requestId=input.request_id??crypto.randomUUID(),config=JSON.stringify(requestConfig(input));
  const rows=await sql`INSERT INTO creative_reviews(id,workspace_id,org_id,clerk_user_id,platform,account_id,request_id,request_config,report)
    VALUES (${review.id},${owner.workspaceId??owner.orgId},${owner.orgId},${owner.clerkUserId},${review.platform},${review.account_id},${requestId},${config}::jsonb,${JSON.stringify(review)}::jsonb)
    ON CONFLICT(org_id,clerk_user_id,request_id) DO NOTHING RETURNING report`;
  if(rows.length)return normalizeReviewBusinessNames(json<CreativeReview>(rows[0].report));
  const existing=await findReviewRequest(sql,owner,{...input,request_id:requestId});
  if(!existing)throw missing();return existing;
}
export async function listReviews(sql:Sql,owner:BoundAccount,scope:ReviewScope) {
  const rows=await sql`SELECT id,report->>'title' AS title,report->'period' AS period,report->>'primaryMetric' AS primary_metric,jsonb_array_length(report->'items') AS item_count,created_at,share_expires_at
    FROM creative_reviews WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND platform=${scope.platform} AND account_id=${scope.account_id} AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 50`;
  return rows.map(r=>({id:String(r.id),title:String(r.title),period:json(r.period),primaryMetric:String(r.primary_metric),itemCount:Number(r.item_count),createdAt:new Date(String(r.created_at)).toISOString(),shareExpiresAt:r.share_expires_at?new Date(String(r.share_expires_at)).toISOString():null}));
}
export async function deleteReview(sql:Sql,owner:BoundAccount,id:string) {
  const rows=await sql`UPDATE creative_reviews SET deleted_at=now(),share_token_hash=NULL,share_expires_at=NULL WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND deleted_at IS NULL RETURNING id`;
  if(!rows.length)throw missing();
}
export async function readShareState(sql:Sql,owner:BoundAccount,id:string):Promise<{active:boolean;expiresAt:string|null}> {
  const rows=await sql`SELECT share_expires_at FROM creative_reviews WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND deleted_at IS NULL AND share_token_hash IS NOT NULL AND share_expires_at>now()`;
  return rows.length?{active:true,expiresAt:new Date(rows[0].share_expires_at as string|Date).toISOString()}:{active:false,expiresAt:null};
}
export async function shareReview(sql:Sql,owner:BoundAccount,id:string,days:number,origin:string) {
  const eligible=await sql`SELECT 1 FROM workspaces w JOIN orgs o ON o.id=w.org_id WHERE w.id=${owner.workspaceId??owner.orgId}`;
  if(owner.workspaceId && !eligible.length)throw new ViewError("REVIEW_SHARE_UNAVAILABLE","This workspace is unavailable.");
  const bytes=crypto.getRandomValues(new Uint8Array(32)),token=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
  const hash=await sha256Hex(token),expiresAt=new Date(Date.now()+days*86400000).toISOString();
  const rows=await sql`UPDATE creative_reviews SET share_token_hash=${hash},share_expires_at=${expiresAt}::timestamptz WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND deleted_at IS NULL RETURNING id`;
  if(!rows.length)throw missing();return {url:`${origin}/reviews/${token}`,expiresAt};
}
export async function revokeReviewShare(sql:Sql,owner:BoundAccount,id:string):Promise<{revoked:boolean}> {
  const rows=await sql`WITH prev AS (SELECT id,(share_token_hash IS NOT NULL AND share_expires_at>now()) AS had FROM creative_reviews
      WHERE id=${id} AND org_id=${owner.orgId} AND workspace_id=${owner.workspaceId??owner.orgId} AND clerk_user_id=${owner.clerkUserId} AND deleted_at IS NULL FOR UPDATE)
    UPDATE creative_reviews r SET share_token_hash=NULL,share_expires_at=NULL FROM prev WHERE r.id=prev.id RETURNING prev.had`;
  if(!rows.length)throw missing();
  return {revoked:Boolean(rows[0].had)};
}
export async function readSharedReview(sql:Sql,token:string):Promise<PublicReview|null> {
  if(!/^[a-f0-9]{64}$/.test(token))return null;
  const hash=await sha256Hex(token);
  const rows=await sql`SELECT r.report FROM creative_reviews r WHERE r.share_token_hash=${hash} AND r.share_expires_at>now() AND r.deleted_at IS NULL
    AND EXISTS(SELECT 1 FROM workspaces w JOIN orgs o ON o.id=w.org_id WHERE w.id=r.workspace_id AND w.archived_at IS NULL)
    AND EXISTS(SELECT 1 FROM workspace_accounts wa WHERE wa.workspace_id=r.workspace_id AND wa.platform=r.platform AND replace(regexp_replace(trim(wa.account_id),'^(customers/|act_)',''),'-','')=r.account_id)
    AND EXISTS(SELECT 1 FROM ad_connections c WHERE c.org_id=r.org_id AND c.platform::text=r.platform AND c.status='active'
      AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(c.account_ids) a(value)
        WHERE replace(regexp_replace(trim(a.value),'^(customers/|act_)',''),'-','')=r.account_id))`;
  return rows.length?publicReview(json<CreativeReview>(rows[0].report)):null;
}
