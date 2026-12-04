import type { LaunchPlan,Target,Step } from './schema';
import { imageDimensions } from './media-dimensions';
import { decodeAsset } from './media';
export function assetsForStep(target:Target,step:Step,seen=new Set<string>(),path?:string):string[] {
  if(seen.has(step.id))return [];seen.add(step.id);
  const out:string[]=[];
  const resources=new Set<string>();
  function visit(value:unknown){
    if(typeof value==='string'&&target.platform==='google_ads'&&!resources.has(value)){
      const source=(step.arguments.operations as any[]|undefined)?.find(op=>op.kind==='assetOperation'&&op.create?.resourceName===value);
      if(source){resources.add(value);visit(source.create);}return;
    }
    if(!value||typeof value!=='object')return;
    if(Array.isArray(value)){value.forEach(visit);return;}
    const v=value as Record<string,unknown>;
    if(typeof v.$asset==='string'){out.push(v.$asset);return;}
    if(typeof v.$ref==='string'){const id=v.$ref.split('#')[0];const previous=target.steps.find(s=>s.id===id);if(previous)out.push(...assetsForStep(target,previous,new Set(seen)));return;}
    Object.values(v).forEach(visit);
  }
  let root:unknown=step.arguments;
  if(path)for(const part of path.slice(1).split('/')){
    const key=part.replace(/~1/g,'/').replace(/~0/g,'~');
    if(!root||typeof root!=='object'||!Object.hasOwn(root,key)||['__proto__','prototype','constructor'].includes(key))throw new Error('Creative group native path is unavailable.');
    root=(root as Record<string,unknown>)[key];
  }
  visit(root);return target.platform === "snapchat_ads" && /_(upload|part)$/.test(step.tool) ? [...new Set(out)] : out;
}
export function validateCreativeGroups(plan:LaunchPlan) {
  const ids=new Set(plan.assets.map(a=>a.id));
  if(new Set(plan.creativeGroups?.map(g=>g.id)).size!==(plan.creativeGroups?.length??0))throw new Error('Creative group IDs must be unique.');
  for(const group of plan.creativeGroups??[]){
    const members=group.media.map(m=>m.assetId);
    if((!['carousel','story'].includes(group.format)&&new Set(members).size!==members.length)||members.some(id=>!ids.has(id)))throw new Error('Each creative group must reference selected media; only ordered carousel/Story cards may reuse a file.');
    const videoCover=(m:{role:string;assetId:string})=>group.format==='video'&&m.role==='cover'&&plan.assets.find(a=>a.id===m.assetId)!.mimeType.startsWith('image/');
    if(['image','video'].includes(group.format)&&(group.media.some(m=>!videoCover(m)&&(m.role!=='variant'||!plan.assets.find(a=>a.id===m.assetId)!.mimeType.startsWith(group.format+'/')))||group.media.filter(videoCover).length>group.media.filter(m=>m.role==='variant').length||!group.media.some(m=>m.role==='variant')))throw new Error('Single-image/video groups require matching media variants.');
    if(['carousel','story'].includes(group.format)&&group.media.some(m=>m.role!=='card'))throw new Error('Carousel/Story media must be ordered cards.');
    if(group.format==='collection'&&(group.media.length!==1||group.media[0].role!=='cover'))throw new Error('A collection requires one explicit cover; catalog products are specified in the native plan.');
    for(const medium of group.media)if(medium.ratio){
      const asset=plan.assets.find(a=>a.id===medium.assetId)!;
      const dimensions=asset.frozen?.dimensions??asset.nativeVerified??(asset.bytesBase64?imageDimensions(decodeAsset(asset),asset.mimeType):undefined);
      const [w,h]=medium.ratio.split(/[:/]/).map(Number);
      if(!w||!h||!dimensions?.width||!dimensions?.height)throw new Error('The displayed media ratio cannot be verified from this original. Use an original with readable dimensions, or omit the unverified ratio label; no recropping is performed.');
      if(Math.abs(dimensions.width/dimensions.height-w/h)>0.01)throw new Error('The displayed media ratio differs from the original dimensions. Supply the correct variant; no recropping is performed.');
    }
    for(const binding of group.uses){
      const target=plan.targets.find(t=>t.id===binding.targetId),step=target?.steps.find(s=>s.id===binding.stepId);
      if(!target||!step||!target.formats.includes(group.format))throw new Error('Creative group destination/format is missing from the native plan.');
      if(/upload|initialize|finalize|prepare|register/.test(step.tool)||step.phase!=='build')throw new Error('Bind a creative group to its native creative or ad, not only its media upload.');
      if(target.platform==='tiktok_ads'&&step.tool==='tiktok_create_ads'&&['image','video'].includes(group.format)&&group.media.filter(m=>m.role==='variant').length>1)throw new Error('A classic TikTok ad plays one video or image, so these ratios would be separate ads shown as one. Put them in one Smart+ ad (one creative_info per ratio in creative_list), or show each classic ad as its own group with its creatives path.');
      const actual=assetsForStep(target,step,new Set(),binding.path).filter(id=>!plan.assets.find(a=>a.id===id)?.mimeType.startsWith('audio/'));
      if(members.some(id=>!actual.includes(id))||actual.some(id=>!members.includes(id)))throw new Error('Creative preview media differs from the native advertising arguments. Isolate the exact creative with its native arguments path when a step contains several ads.');
      if(['carousel','story'].includes(group.format)){
        const cards=actual.filter(id=>members.includes(id));
        if(JSON.stringify(cards)!==JSON.stringify(members))throw new Error('The displayed carousel/Story order differs from the native card order.');
      }
      for(const medium of group.media){
        if(medium.placement&&!nativePlacements(target,step,medium.assetId).has(medium.placement))throw new Error('The displayed placement is not bound to this medium in the native configuration. Configure its actual asset rule or ad-group placement before approval.');
        if(target.platform==='google_ads'&&medium.ratio){
          const [w,h]=medium.ratio.split(/[:/]/).map(Number);
          for(const ratio of googleRatioUses(target,step,medium.assetId,binding.path))if(Math.abs(w/h-ratio)>0.01)throw new Error('The Google native image field conflicts with the displayed ratio. Bind the variant to its matching native image field.');
        }
      }
    }
  }
}

function roots(target:Target,step:Step,seen=new Set<string>()):Record<string,any>[] {
  if(seen.has(step.id))return [];seen.add(step.id);const result=[step.arguments];
  function walk(v:any){if(!v||typeof v!=='object')return;if(typeof v.$ref==='string'){const s=target.steps.find(s=>s.id===v.$ref.split('#')[0]);if(s)result.push(...roots(target,s,seen));return;}Object.values(v).forEach(walk);}walk(step.arguments);return result;
}
function mediaIn(target:Target,step:Step,value:unknown,assetId:string){return assetsForStep(target,{...step,arguments:{...step.arguments,value}},new Set(),'/value').includes(assetId);}
function nativePlacements(target:Target,step:Step,assetId:string){
  const result=new Set<string>();
  for(const root of roots(target,step)){
    if(target.platform==='meta_ads'){
      const feed=root.spec?.asset_feed_spec;if(!feed)continue;
      for(const asset of [...feed.images??[],...feed.videos??[]]){
        if(!mediaIn(target,step,asset,assetId))continue;
        const labels=new Set((asset.adlabels??[]).map((a:any)=>a.name));
        for(const rule of feed.asset_customization_rules??[]){
          if(!labels.has(rule.image_label?.name)&&!labels.has(rule.video_label?.name))continue;
          const c=rule.customization_spec??{};
          for(const publisher of c.publisher_platforms??[])for(const position of c[publisher+'_positions']??[])result.add(publisher+'.'+position);
        }
      }
    }else if(target.platform==='pinterest_ads'){
      if(root.configuration?.placement_group)result.add(String(root.configuration.placement_group));
    }else if(target.platform==='tiktok_ads'){
      if(root.configuration?.adgroup_name&&root.configuration?.placement_type==='PLACEMENT_TYPE_NORMAL')for(const placement of root.configuration.placements??[])result.add(String(placement));
    }
  }return result;
}
function googleRatioUses(target:Target,step:Step,assetId:string,path?:string){
  const result:number[]=[],ratios:Record<string,number>={marketingImages:1.91,squareMarketingImages:1,portraitMarketingImages:0.8,tallPortraitMarketingImages:9/16,marketingImageAsset:1.91,squareMarketingImageAsset:1,portraitMarketingImageAsset:0.8};
  const seen=new Set<string>();
  function walk(value:any){
    if(typeof value==='string'&&!seen.has(value)){
      const source=(step.arguments.operations as any[]|undefined)?.find(op=>op.kind==='assetOperation'&&op.create?.resourceName===value);if(source){seen.add(value);walk(source.create);}return;
    }
    if(!value||typeof value!=='object')return;
    for(const [key,v] of Object.entries(value)){if(ratios[key]&&mediaIn(target,step,v,assetId))result.push(ratios[key]);walk(v);}
  }
  let root:any=step.arguments;if(path)for(const part of path.slice(1).split('/'))root=root[part.replace(/~1/g,'/').replace(/~0/g,'~')];walk(root);return result;
}
