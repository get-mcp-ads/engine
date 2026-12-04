import type { Sql } from '../db';
import type { Env } from '../types';
import { stepKey, type LaunchPlan, type StepState } from './schema';

export function consumersReleased(plan:LaunchPlan,steps:Record<string,StepState>,approved:boolean) {
  if(!approved||plan.targets.some(t=>!['meta_ads','tiktok_ads','google_ads'].includes(t.platform)))return false;
  for(const target of plan.targets)for(const step of target.steps){
    if(step.phase==='activate')continue;
    if(steps[stepKey(target,step)]?.status!=='succeeded')return false;
    let urlBinding=false;
    function visit(value:unknown){if(!value||typeof value!=='object')return;if('$asset' in value&&'field' in value&&value.field==='url')urlBinding=true;Object.values(value).forEach(visit);}
    visit(step.arguments);
    if(urlBinding&&!['meta_upload_ad_video','tiktok_upload_ad_video','tiktok_upload_ad_image','google_ads_upload_video'].includes(step.tool))return false;
  }
  return true;
}
export async function purgeReleasedMedia(sql:Sql,env:Env){
  if(!env.LAUNCHER_MEDIA)return;
  const candidates=await sql`SELECT m.id,m.org_id,m.workspace_id FROM launcher_media m WHERE m.state='ready' AND m.expires_at>now() AND m.created_at<now()-interval '10 minutes'
    AND EXISTS(SELECT 1 FROM launcher_runs r JOIN campaign_launches c ON c.id=r.launch_id WHERE r.state='complete' AND r.org_id=m.org_id AND c.workspace_id=m.workspace_id AND c.updated_at<now()-interval '10 minutes' AND EXISTS(SELECT 1 FROM jsonb_array_elements(c.plan->'assets') a WHERE a->>'mediaId'=m.id::text))
    ORDER BY m.expires_at LIMIT 25`;
  for(const media of candidates){
    const references=await sql`SELECT c.id,c.plan,c.steps,c.approved_at,(extract(epoch FROM c.updated_at)*1000)::bigint::text AS stamp
      FROM campaign_launches c WHERE c.org_id=${media.org_id} AND c.workspace_id=${media.workspace_id}
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(c.plan->'assets') a JOIN launcher_media original ON original.id::text=a->>'mediaId' WHERE original.id=${media.id} OR original.replacement_id=${media.id}) ORDER BY c.id`;
    if(!references.length||references.some(c=>!consumersReleased(c.plan,c.steps,!!c.approved_at)))continue;
    const snapshot=references.map(c=>({id:c.id,stamp:c.stamp}));
    await sql`SELECT launcher_claim_media_purge(${media.id}::uuid,${JSON.stringify(snapshot)}::jsonb)`;
  }
  const claimed=await sql`SELECT id,object_key FROM launcher_media WHERE state='purging' ORDER BY expires_at LIMIT 100`;
  for(const media of claimed){
    if(media.object_key)await env.LAUNCHER_MEDIA.delete(media.object_key);
    await sql`UPDATE launcher_media SET state='purged',multipart_id=NULL,parts='[]'::jsonb WHERE id=${media.id} AND state='purging'`;
    console.log(JSON.stringify({event:'launcher_media_cleanup',mediaId:media.id,reason:'native_ingestion_confirmed',deleted:true}));
  }
}
