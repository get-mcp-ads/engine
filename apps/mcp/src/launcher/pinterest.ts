import { pinterestSchemaPayload, validatePinterestGroupBudget, validatePinterestSettings, validatePinterestPerformanceSettings } from '../pinterest-settings';
import * as validators from '../generated/pinterest/validators.js';
import { toMicroCurrency } from '../money';
import type { Target, Step } from './schema';

export function validatePinterestLaunchStep(target: Target, step: Step, args: Record<string, any>) {
  if (step.tool === 'pinterest_create_collection_ad' && args.configuration?.name !== undefined) throw new Error('Pinterest collection promotions use the catalog product-group name; a custom name field is not supported.');
  const creating = step.tool.startsWith('pinterest_create_');
  const kind = step.tool.includes('campaign') ? 'campaign' : step.tool.includes('adgroup') ? 'adgroup' : step.tool === 'pinterest_create_ad' || step.tool === 'pinterest_update_ad' ? 'ad' : undefined;
  const settings = { ...args.configuration };
  if (args.performancePlusUnderPausedCampaign === true && settings.status !== undefined) throw new Error('Omit configuration.status when approving the Performance+ group exception.');
  if (kind === 'ad' || step.tool === 'pinterest_create_collection_ad') {
    const groupRef = step.arguments.adGroupId as { $ref?: string } | undefined;
    const group = groupRef?.$ref ? target.steps.find(s => s.id === groupRef.$ref?.split('#')[0]) : undefined;
    const campaignRef = group?.arguments.campaignId as { $ref?: string } | undefined;
    const campaign = group?.tool === 'pinterest_create_adgroup' && campaignRef?.$ref ? target.steps.find(s => s.id === campaignRef.$ref?.split('#')[0]) : undefined;
    if (campaign?.tool === 'pinterest_create_campaign') validatePinterestPerformanceSettings(kind === 'ad' ? 'ad' : 'collection', settings, campaign.arguments.configuration as Record<string, any> ?? {});
  }
  if (kind) {
    if (args.dailyBudget !== undefined && args.lifetimeBudget !== undefined) throw new Error('Choose one daily or lifetime Pinterest budget.');
    if (kind === 'campaign' && creating) settings.is_campaign_budget_optimization ??= true;
    for (const key of ['dailyBudget', 'lifetimeBudget']) if (args[key] !== undefined) {
      if (kind === 'campaign') settings[key === 'dailyBudget' ? 'daily_spend_cap' : 'lifetime_spend_cap'] = toMicroCurrency(args[key]);
      else Object.assign(settings, { budget_in_micro_currency: toMicroCurrency(args[key]), budget_type: key === 'dailyBudget' ? 'DAILY' : 'LIFETIME' });
    }
    validatePinterestSettings(kind, settings, creating);
    if (kind === 'adgroup' && creating) {
      const source = step.arguments.campaignId as { $ref?: string } | undefined;
      const parent = source?.$ref ? target.steps.find(s => s.id === source.$ref?.split('#')[0]) : undefined;
      if (parent?.tool === 'pinterest_create_campaign') {
        const configuration: Record<string, any> = { is_campaign_budget_optimization: true, ...(parent.arguments.configuration as Record<string, any>) };
        validatePinterestGroupBudget(settings, configuration, true);
        if (configuration.is_performance_plus === true && args.performancePlusUnderPausedCampaign !== true) throw new Error('Pinterest Performance+ groups cannot be PAUSED (4073). Obtain explicit approval for performancePlusUnderPausedCampaign; the campaign and ads stay PAUSED.');
        if (args.performancePlusUnderPausedCampaign === true && configuration.is_performance_plus !== true) throw new Error('performancePlusUnderPausedCampaign requires a Performance+ campaign.');
      }
    }
  }
  const request = step.tool === 'pinterest_create_pin' ? ['PinCreate', settings]
    : step.tool === 'pinterest_create_collection_ad' ? ['ProductGroupPromotionsCreate', { ad_group_id: args.adGroupId, product_group_promotion: [{ ...settings, ad_group_id: args.adGroupId, catalog_product_group_id: args.productGroupId, collections_hero_pin_id: args.heroPinId, creative_type: 'COLLECTION', status: 'PAUSED' }] }]
    : step.tool === 'pinterest_create_ad' ? ['AdCreateRequest', { ...settings, ad_group_id: args.adGroupId, pin_id: args.pinId, status: 'PAUSED' }]
      : step.tool === 'pinterest_create_adgroup' ? ['AdGroupCreateRequest', { ...settings, campaign_id: args.campaignId, status: args.performancePlusUnderPausedCampaign === true ? 'ACTIVE' : 'PAUSED' }]
        : step.tool === 'pinterest_create_campaign' ? ['CampaignCreateRequest', { ...settings, name: args.name, objective_type: args.objective, ad_account_id: target.accountId, status: 'PAUSED' }] : undefined;
  if (request) {
    const validator = validators[request[0] as keyof typeof validators];
    if (!validator(pinterestSchemaPayload(request[1]))) throw new Error('Invalid Pinterest native configuration: ' + JSON.stringify(validator.errors?.map(e => ({ path: e.instancePath, message: e.message }))));
  }
  if (step.tool === 'pinterest_upload_video') {
    const next = target.steps[target.steps.indexOf(step) + 1];
    if (next?.tool !== 'pinterest_get_video_upload' || next.phase !== 'check' || next.ready?.path !== '/ready' || next.ready.equals !== true || JSON.stringify(next.arguments.uploadReceipt) !== JSON.stringify(step.arguments.uploadReceipt)) throw new Error('Follow Pinterest video upload with a ready:true check using the exact same uploadReceipt.');
  }
}
