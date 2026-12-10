import { OpenAIAdsClient, OPENAI_ADS_OPERATIONS } from '@get-mcp-ads/db/openai-ads';
import type { Step, Target } from './schema';

export function validateOpenAILaunchStep(target:Target,step:Step,args:Record<string,any>) {
  const op=OPENAI_ADS_OPERATIONS.find(o=>o.name===step.tool);
  if(op?.write)new OpenAIAdsClient('validation-only',{verifiedAccountId:target.accountId,allowedAccountIds:[target.accountId],writesEnabled:true,activationEnabled:step.phase==='activate'}).validateMutation(target.accountId,op,args);
  if(step.tool==='openai_ads_create_ad_group'){
    const ref=(step.arguments.body as any)?.campaign_id?.$ref as string|undefined;
    const parent=ref?target.steps.find(s=>s.id===ref.split('#')[0]):undefined;
    if(parent?.tool!=='openai_ads_create_campaign')return;
    const body=parent.arguments.body as any,kind=body.bidding_type??'impressions',bidding=args.body.bidding_config;
    const strategy=bidding.strategy??(bidding.max_bid_micros?'fixed_bid':kind==='clicks'?'maximize_clicks':kind==='conversions'?'maximize_conversions':null);
    if(bidding.billing_event_type!==(kind==='impressions'?'impression':'click')||!strategy||strategy==='maximize_clicks'&&kind!=='clicks'||strategy==='maximize_conversions'&&kind!=='conversions')throw new Error('ChatGPT Ads bidding and billing must match the campaign objective.');
    if(strategy.startsWith('maximize_')&&!body.budget?.daily_spend_limit_micros)throw new Error('ChatGPT Ads intelligent bidding requires a daily campaign budget.');
    if(args.body.product_set&&JSON.stringify((step.arguments.body as any).product_set.product_feed_id)!==JSON.stringify(body.product_feed_id))throw new Error('ChatGPT Ads group and campaign must use the same product feed.');
  }
  if(step.tool==='openai_ads_create_ad'){
    const creative=args.body.creative;
    if(creative.type==='product_ad_template'&&!target.formats.includes('product_feed'))throw new Error('Declare the ChatGPT Ads product_feed format when creating a product template.');
    if(creative.type==='chat_card'&&!target.formats.includes('image'))throw new Error('Declare the ChatGPT Ads image format for a chat card.');
    const groupRef=(step.arguments.body as any)?.ad_group_id?.$ref as string|undefined;
    const group=groupRef?target.steps.find(s=>s.id===groupRef.split('#')[0]):undefined;
    const campaignRef=(group?.arguments.body as any)?.campaign_id?.$ref as string|undefined;
    const campaign=campaignRef?target.steps.find(s=>s.id===campaignRef.split('#')[0]):undefined;
    if(campaign?.tool==='openai_ads_create_campaign'&&((campaign.arguments.body as any).mode==='product_feed')!==(creative.type==='product_ad_template'))throw new Error('ChatGPT Ads product-feed campaigns use product_ad_template; standard campaigns use chat_card.');
    if(creative.type==='product_ad_template'&&target.steps.filter(s=>s.tool==='openai_ads_create_ad'&&(s.arguments.body as any)?.creative?.type==='product_ad_template'&&JSON.stringify((s.arguments.body as any)?.ad_group_id)===JSON.stringify((step.arguments.body as any)?.ad_group_id)).length>1)throw new Error('A ChatGPT Ads group can have only one non-archived product template.');
  }
}
