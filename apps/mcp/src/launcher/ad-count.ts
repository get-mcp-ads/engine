import { stepKey, type Launch } from './schema';

export function launchAdCount(launch:Launch,include:(key:string)=>boolean=()=>true) {
  let count=0;
  const singles=new Set(['meta_create_ad','meta_copy_ad','openai_ads_create_ad','tiktok_create_smart_plus_ad','pinterest_create_ad','pinterest_create_collection_ad','snapchat_create_ad','linkedin_create_media_ad','linkedin_create_text_ad','linkedin_duplicate_ad','reddit_create_ad','bing_create_ad','amazon_ads_create_sd_product_ad']);
  for(const target of launch.plan.targets)for(const step of target.steps){
    if(step.phase!=='build'||!include(stepKey(target,step)))continue;
    const a=step.arguments as Record<string,any>;
    if(step.tool==='google_ads_apply_plan')count+=(a.operations??[]).filter((x:any)=>x.kind==='adGroupAdOperation'&&x.create).length;
    else if(step.tool==='tiktok_create_ads')count+=a.configuration?.creatives?.length??0;
    else if(step.tool==='tiktok_create_smart_creative_ads')count+=(a.configuration?.media_info_list?.length??0)*Math.max(1,a.configuration?.title_list?.length??0);
    else if(singles.has(step.tool)||/^amazon_ads_create_sb_ad(?:_(?:auto_collection|brand_video|manual_collection|product_collection|product_collection_extended|store_spotlight|video))?$/.test(step.tool))count++;
    else if(step.tool==='x_ads_promote_post'){
      const posts=a.tweet_ids;
      const value=typeof posts==='string'?posts:posts?.sample;
      if(typeof value!=='string'||!value.trim())throw new Error('An explicit promoted-post count is required before reserving ad quota.');
      count+=value.split(',').filter((s:string)=>s.trim()).length;
    }
  }
  return count;
}
