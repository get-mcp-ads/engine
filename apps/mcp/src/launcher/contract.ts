import type { LaunchPlan } from './schema';
import { canonical } from './store';
import { toMinorUnits } from '../money';

function valueAt(root: unknown, path: string, where?: string): unknown {
  let value = root;
  for (const encoded of path.slice(1).split('/')) {
    const key = encoded.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key) || ['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error(where
      ? `${where} points to ${path}, which is not in the native arguments of that step. Use a JSON pointer into the step's arguments, one slash per level, for example /configuration/name.`
      : `Required setting is missing at ${path}.`);
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

type Fact = { targetId: string; stepId: string; path: string; category: string; value: unknown; source: string; reference?: string; origin?: string };
const categories: [string, RegExp][] = [
  ['music', /^(music_id|promotional_music_disabled)$/],
  ['delivery', /^performancePlusUnderPausedCampaign$/],
  ['budget', /budget|spend_?cap|spend_?target|amountMicros|totalAmountMicros|^goal_(value|type)$/i],
  ['schedule', /^(start|end|schedule|timezone|time_zone)/i],
  ['targeting', /targeting|geo_|countries|locations|location_ids|(?:^|_)age_|gender|languages|locales|audience|exclu|criterion|languageConstant|geoTargetConstant/i],
  ['placements', /placement|publisher_platforms|positions/i],
  ['tracking', /utm|pixel|event|tracking|catalog|product_set|app_id|conversion_?tag|conversion_?action|conversion_?goal/i],
  ['identity', /page_id|instagram|identity|display_name|businessName/i],
  ['objective', /objective|optimization|billing_event|bidding|bid_?modifier|bidmicros$|targetcpa|targetroas|^goal$|channel_?(sub_?)?type$/i],
  ['content', /name$|headline|description|message|ad_text|link$|url|text$|call_to_action|cta|multi_share_end_card|multi_share_optimized/i],
];

function musicFact(plan: LaunchPlan, target: LaunchPlan['targets'][number], stepId: string, path: string, ref: string): Fact {
  const from = target.steps.find(s => s.id === ref.split('#')[0]);
  const provenance = plan.provenance?.[target.id + '/' + stepId + path];
  const fact = { targetId: target.id, stepId, path, category: 'music', value: { $ref: ref } };
  if (from?.tool === 'tiktok_upload_music') {
    const bytes = from.arguments.bytesBase64 as { $asset?: unknown } | undefined;
    const file = plan.assets.find(a => a.id === bytes?.$asset)?.name ?? String(from.arguments.fileName ?? 'music file');
    return { ...fact, origin: 'advertiser', source: provenance?.source ?? 'user', reference: provenance?.reference ?? `${file}, chosen by the advertiser` };
  }
  const recommended = from?.tool === 'tiktok_get_carousel_music';
  return { ...fact, origin: recommended ? 'recommended' : 'earlier_step', source: provenance?.source ?? (recommended ? 'provider' : 'proposal'), ...(provenance?.reference || recommended ? { reference: provenance?.reference ?? 'recommended by TikTok for these images' } : {}) };
}

function googleBudget(args: Record<string, unknown>, path: string) {
  const match = /^\/operations\/(\d+)\/create\/(?:amountMicros|totalAmountMicros)$/.exec(path);
  return !!match && (args.operations as { kind?: unknown }[] | undefined)?.[Number(match[1])]?.kind === 'campaignBudgetOperation';
}

export function launchContract(plan: LaunchPlan) {
  const facts: Fact[] = [];
  const budgets: {targetId:string;stepId:string;path:string;currency:string;amount:number;period:'day'|'total'|'unknown'}[] = [];
  for (const target of plan.targets) for (const step of target.steps) {
    if (step.phase !== 'build') continue;
    function walk(value: unknown, path: string, parent?: Record<string, unknown>, field = '') {
      if (target.platform === 'tiktok_ads' && field === 'music_id' && value && typeof value === 'object' && typeof (value as { $ref?: unknown }).$ref === 'string') {
        facts.push(musicFact(plan, target, step.id, path, (value as { $ref: string }).$ref)); return;
      }
      if (value && typeof value === 'object' && ('$asset' in value || '$ref' in value)) return;
      const numeric = typeof value === 'number' ? value : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
      const googleMoney = target.platform === 'google_ads' && /^(amountMicros|totalAmountMicros)$/.test(field) && !googleBudget(step.arguments, path);
      const redditBudget = target.platform === 'reddit_ads' && field === 'goal_value' && /^(DAILY|LIFETIME)_SPEND$/.test(String(parent?.goal_type));
      if (Number.isFinite(numeric) && numeric > 0 && !googleMoney && (redditBudget || /^(dailyBudget|daily_budget|DailyBudget|lifetimeBudget|lifetime_budget|budget|spend_cap|amountMicros|totalAmountMicros|daily_budget_micro|lifetime_budget_micro|lifetime_spend_cap_micro|daily_spend_cap|lifetime_spend_cap|budget_in_micro_currency|daily_spend_limit_micros|lifetime_spend_limit_micros|daily_budget_amount_local_micro|total_budget_amount_local_micro)$/.test(field))) {
        const micro = redditBudget || /Micros$|_micros?$|_spend_cap$|_in_micro_currency$/.test(field);
        const scale = micro ? 1e6 : target.platform === 'meta_ads' && /^(daily_budget|lifetime_budget)$/.test(field) ? toMinorUnits(1,target.currency) : 1;
        const mode = redditBudget ? (parent!.goal_type === 'DAILY_SPEND' ? 'DAILY' : 'LIFETIME') : String(parent?.budget_type ?? parent?.budget_mode ?? parent?.budgetMode ?? parent?.budgetType ?? parent?.period ?? '').toUpperCase();
        const lifetime = target.platform === 'bing_ads' && parent?.BudgetType === 'LifetimeBudgetStandard';
        const period = lifetime ? 'total' : /daily/i.test(field) || field === 'amountMicros' || ['DAILY','BUDGET_MODE_DAY'].includes(mode) ? 'day' : /lifetime|total/i.test(field) || ['LIFETIME','BUDGET_MODE_TOTAL'].includes(mode) ? 'total' : 'unknown';
        budgets.push({ targetId:target.id, stepId:step.id, path, currency:target.currency, amount:numeric/scale, period });
      }
      if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length) {
        for (const [key, child] of Object.entries(value)) walk(child, path+'/'+key.replace(/~/g,'~0').replace(/\//g,'~1'),value as Record<string,unknown>,key);
      } else if (Array.isArray(value) && value.some(v=>v && typeof v==='object')) value.forEach((v,i)=>walk(v,path+'/'+i,undefined,field));
      else {
        const bing=target.platform==='bing_ads'?/\/CriterionBid\//.test(path)?'targeting':/\/(BiddingScheme|CpcBid|CpmBid|CpvBid|Bid)\//.test(path)?'objective':undefined:undefined;
        const google=target.platform==='google_ads'?googleMoney||/\/priceOfferings\/\d+\/header$|\/promotionTarget$/.test(path)?'content':/\/(manualCpc|manualCpm|maximizeConversions|maximizeConversionValue|targetCpa|targetCpm|targetRoas|targetSpend|targetImpressionShare|percentCpc)(\/|$)|\/advertisingChannel(Sub)?Type$/.test(path)?'objective'
          :/\/(age|ageRange|gender|parentalStatus|incomeRange|userInterest|userList|customAudience|combinedAudience|topic|placement)\/|^\/operations\/\d+\/create\/negative$|\/keyword\/matchType$/.test(path)?'targeting':undefined:undefined;
        const meta=target.platform==='meta_ads'&&/\/targeting\/(custom_audiences|excluded_custom_audiences|flexible_spec|exclusions)\//.test(path)?'targeting':undefined;
        const tiktok=target.platform==='tiktok_ads'&&/^\/configuration\/title_list\/\d+\/title$/.test(path)?'content':undefined;
        const category=field==='applink_treatment'||path.includes('/omnichannel_link_spec/')?'destination':bing??google??meta??tiktok??categories.find(([,pattern])=>pattern.test(field))?.[0];
        if(category){const provenance=plan.provenance?.[target.id+'/'+step.id+path];facts.push({targetId:target.id,stepId:step.id,path,category,value,source:provenance?.source??'proposal',...(provenance?.reference?{reference:provenance.reference}:{})});}
      }
    }
    walk(step.arguments,'');
  }
  const used=new Set<string>();
  for(const target of plan.targets)for(const step of target.steps){
    function visit(v:unknown){if(!v||typeof v!=='object')return;if('$asset' in v&&typeof v.$asset==='string')used.add(v.$asset);else Object.values(v).forEach(visit);}visit(step.arguments);
  }
  const performanceException = plan.targets.some(t => t.steps.some(s => s.tool === 'pinterest_create_adgroup' && s.arguments.performancePlusUnderPausedCampaign === true));
  const destinations=plan.targets.filter(t=>t.destination).map(t=>({targetId:t.id,platform:t.platform,destination:t.destination!}));
  return { version:1, ...(destinations.length?{destinations}:{}), delivery: performanceException ? 'Campaign and ads PAUSED; Performance+ groups ACTIVE under the paused campaign' : plan.activate?'Create paused, then explicitly approved activation':'Create paused', budgets, facts, requirements:plan.requirements??null, unusedAssetIds:plan.assets.filter(a=>!used.has(a.id)).map(a=>a.id), note:'Budget figures are configured allocations; a native daily budget may allow variable daily spend. Existing parent allocations are not inferred.' };
}

export function validateContract(plan:LaunchPlan) {
  for(const required of plan.requirements?.fields??[]){
    const target=plan.targets.find(t=>t.id===required.targetId),step=target?.steps.find(s=>s.id===required.stepId);
    if(!step)throw new Error(`requirements.fields names ${required.targetId}/${required.stepId}, which is not a step of this proposal.`);
    const actual=valueAt(step.arguments,required.path,`requirements.fields for ${required.targetId}/${required.stepId}`);
    if(canonical(actual)!==canonical(required.value))throw new Error(`User constraint does not match ${required.targetId}/${required.stepId}${required.path}: ${required.reason}. The constraint holds ${JSON.stringify(required.value).slice(0,200)}; the step holds ${JSON.stringify(actual ?? null).slice(0,200)}. Make them identical, value and type.`);
  }
  const cap=plan.requirements?.dailyBudget;
  if(cap){
    const {budgets}=launchContract(plan);
    if(!budgets.length||budgets.some(b=>b.period!=='day'||b.currency!==cap.currency))throw new Error('A strict daily allocation cap requires explicit daily budgets in the requested currency. Lifetime or unknown existing budgets cannot prove that cap.');
    if(budgets.reduce((sum,b)=>sum+b.amount,0)>cap.maximum+1e-8)throw new Error(`Combined proposed daily budgets exceed ${cap.maximum} ${cap.currency}. Reduce the allocations before approval.`);
  }
  for(const path of Object.keys(plan.provenance??{})){
    const match=/^([^/]+)\/([^/]+)(\/.*)$/.exec(path);
    const step=match&&plan.targets.find(t=>t.id===match[1])?.steps.find(s=>s.id===match[2]);
    if(!match||!step)throw new Error('Provenance must refer to an existing target/step/JSON pointer.');
    valueAt(step.arguments,match[3],`provenance key ${path}`);
  }
}
