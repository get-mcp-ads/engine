import { describe,it,expect } from 'vitest';
import { launchContract,validateContract } from '../../src/launcher/contract';
import { validateCreativeGroups } from '../../src/launcher/creative-groups';
import { planSchema } from '../../src/launcher/schema';
import { metaPlan,googlePlan,tiktokPlan,ref } from './fixtures';

describe('exact native review contract',()=>{
  it('files the creative Page under identity and its image hash outside targeting, keeping age under targeting',()=>{
    const facts=launchContract(metaPlan()).facts,category=(end:string)=>facts.find(f=>f.path.endsWith(end))?.category;
    expect(category('/object_story_spec/page_id')).toBe('identity');
    const plan=metaPlan();(plan.targets[0].steps[2].arguments.configuration as any).targeting.age_min=18;
    expect(launchContract(plan).facts.find(f=>f.path.endsWith('/targeting/age_min'))?.category).toBe('targeting');
    expect(facts.filter(f=>f.path.endsWith('/image_hash')).map(f=>f.category)).not.toContain('targeting');
  });
  it('names the step and the expected pointer form when a constraint or provenance points nowhere (Copilot wrote //name)',()=>{
    const plan=metaPlan(),t=plan.targets[0],s=t.steps[0];
    plan.requirements={fields:[{targetId:t.id,stepId:s.id,path:'//name',value:'x',reason:'Requested name'}]} as any;
    expect(()=>validateContract(plan)).toThrow(`requirements.fields for ${t.id}/${s.id} points to //name, which is not in the native arguments of that step. Use a JSON pointer into the step's arguments, one slash per level, for example /configuration/name.`);
    plan.requirements={fields:[{targetId:t.id,stepId:'nope',path:'/x',value:'x',reason:'r'}]} as any;
    expect(()=>validateContract(plan)).toThrow(`requirements.fields names ${t.id}/nope, which is not a step of this proposal.`);
    plan.requirements={fields:[{targetId:t.id,stepId:'campaign',path:'/name',value:'Other',reason:'Requested name'}]} as any;
    expect(()=>validateContract(plan)).toThrow('User constraint does not match meta/campaign/name: Requested name. The constraint holds "Other"; the step holds "Autumn". Make them identical, value and type.');
    plan.requirements=undefined as any;(plan as any).provenance={[`${t.id}/${s.id}//name`]:'brief'};
    expect(()=>validateContract(plan)).toThrow(`provenance key ${t.id}/${s.id}//name points to //name`);
  });
  it('sums cross-platform daily allocations, converts micros and rejects an aggregate overrun',()=>{
    const plan=metaPlan();plan.targets.push(googlePlan().targets[0]);
    plan.requirements={dailyBudget:{currency:'EUR',maximum:20},fields:[]};
    expect(()=>validateContract(plan)).toThrow('Combined proposed daily budgets');
    plan.targets[0].steps[2].arguments.dailyBudget=10;
    (plan.targets[1].steps[0].arguments.operations as any[])[0].create.amountMicros='10000000';
    expect(()=>validateContract(plan)).not.toThrow();
    expect(launchContract(plan).budgets.map(b=>b.amount)).toEqual([10,10]);
  });
  it('counts a Google campaign budget, never a price or promotion amount, as a budget',()=>{
    const plan=googlePlan(),ops=plan.targets[0].steps[0].arguments.operations as any[];
    ops.push({kind:'assetOperation',create:{resourceName:'customers/1234567890/assets/-30',priceAsset:{type:'SERVICES',languageCode:'en',priceOfferings:[{header:'Pro',description:'Monthly plan',price:{amountMicros:'35000000',currencyCode:'EUR'},unit:'PER_MONTH',finalUrl:'https://example.com'}]}}},
      {kind:'assetOperation',create:{resourceName:'customers/1234567890/assets/-31',finalUrls:['https://example.com'],promotionAsset:{promotionTarget:'Annual plans',moneyAmountOff:{amountMicros:'5000000',currencyCode:'EUR'},languageCode:'en'}}});
    expect(launchContract(plan).budgets).toEqual([{targetId:'google',stepId:'build',path:'/operations/0/create/amountMicros',currency:'EUR',amount:20,period:'day'}]);
    expect(launchContract(plan).facts.filter(f=>/(price|moneyAmountOff)\/amountMicros$/.test(f.path)).map(f=>[f.category,f.value])).toEqual([['content','35000000'],['content','5000000']]);
    plan.requirements={dailyBudget:{currency:'EUR',maximum:20},fields:[]};
    expect(()=>validateContract(plan)).not.toThrow();
  });
  it('shows a Google bid ceiling, impression share target and demographic exclusions to the reviewer',()=>{
    const plan=googlePlan(),ops=plan.targets[0].steps[0].arguments.operations as any[],group='customers/1234567890/adGroups/-3';
    ops.push({kind:'biddingStrategyOperation',create:{name:'Clicks portfolio',targetSpend:{cpcBidCeilingMicros:'50000'}}},
      {kind:'biddingStrategyOperation',create:{name:'Top of page',targetImpressionShare:{location:'TOP_OF_PAGE',locationFractionMicros:'500000',cpcBidCeilingMicros:'1000000'}}},
      {kind:'adGroupCriterionOperation',create:{adGroup:group,ageRange:{type:'AGE_RANGE_18_24'},negative:true}},
      {kind:'adGroupCriterionOperation',create:{adGroup:group,parentalStatus:{type:'UNDETERMINED'},negative:true}},
      {kind:'adGroupCriterionOperation',create:{adGroup:group,userInterest:{userInterestCategory:'customers/1234567890/userInterests/80517'}}});
    const facts=launchContract(plan).facts,at=(i:number)=>facts.filter(f=>f.path.startsWith(`/operations/${i}/`)).map(f=>[f.path.slice(`/operations/${i}/create`.length),f.category,f.value]);
    expect(at(ops.length-5)).toContainEqual(['/targetSpend/cpcBidCeilingMicros','objective','50000']);
    expect(at(ops.length-4)).toEqual(expect.arrayContaining([['/targetImpressionShare/location','objective','TOP_OF_PAGE'],['/targetImpressionShare/locationFractionMicros','objective','500000'],['/targetImpressionShare/cpcBidCeilingMicros','objective','1000000']]));
    expect(at(ops.length-3)).toEqual([['/ageRange/type','targeting','AGE_RANGE_18_24'],['/negative','targeting',true]]);
    expect(at(ops.length-2)).toEqual([['/parentalStatus/type','targeting','UNDETERMINED'],['/negative','targeting',true]]);
    expect(at(ops.length-1)).toEqual([['/userInterest/userInterestCategory','targeting','customers/1234567890/userInterests/80517']]);
  });
  it('shows a Google campaign channel, keyword match type, price header and promotion target to the reviewer',()=>{
    const plan=googlePlan(),ops=plan.targets[0].steps[0].arguments.operations as any[],group='customers/1234567890/adGroups/-3';
    ops.push({kind:'adGroupCriterionOperation',create:{adGroup:group,keyword:{text:'get mcp ads',matchType:'PHRASE'}}},
      {kind:'assetOperation',create:{resourceName:'customers/1234567890/assets/-30',priceAsset:{type:'SERVICES',languageCode:'fr',priceOfferings:[{header:'Pro',description:'Un siege',price:{amountMicros:'39000000',currencyCode:'EUR'},unit:'PER_MONTH',finalUrl:'https://example.com'}]}}},
      {kind:'assetOperation',create:{resourceName:'customers/1234567890/assets/-31',finalUrls:['https://example.com'],promotionAsset:{promotionTarget:'Plans annuels',moneyAmountOff:{amountMicros:'10000000',currencyCode:'EUR'},languageCode:'fr'}}});
    const facts=launchContract(plan).facts,find=(suffix:string)=>facts.find(f=>f.path.endsWith(suffix));
    expect(find('/create/advertisingChannelType')).toMatchObject({category:'objective',value:'DEMAND_GEN'});
    expect(find('/keyword/matchType')).toMatchObject({category:'targeting',value:'PHRASE'});
    expect(find('/priceOfferings/0/header')).toMatchObject({category:'content',value:'Pro'});
    expect(find('/promotionAsset/promotionTarget')).toMatchObject({category:'content',value:'Plans annuels'});
  });
  it('counts X Ads line item budgets and does not read a landing page or Page as targeting',()=>{
    const plan=planSchema.parse({title:'X',brief:'France, 1 EUR per day.',targets:[{id:'x',platform:'x_ads',accountId:'9xdemo1abcd',currency:'EUR',formats:['existing_post'],steps:[
      {id:'campaign',label:'Campaign',tool:'x_ads_create_campaign',arguments:{name:'X',funding_instrument_id:'1dkp6b'}},
      {id:'li',label:'Line item',tool:'x_ads_create_line_item',arguments:{campaign_id:ref('campaign','/data/id'),name:'LI',objective:'WEBSITE_CLICKS',product_type:'PROMOTED_TWEETS',placements:'ALL_ON_TWITTER',daily_budget_amount_local_micro:1_000_000,start_time:'2027-01-01T08:00:00Z'}}]}]});
    expect(launchContract(plan).budgets).toEqual([{targetId:'x',stepId:'li',path:'/daily_budget_amount_local_micro',currency:'EUR',amount:1,period:'day'}]);
    plan.requirements={dailyBudget:{currency:'EUR',maximum:1},fields:[]};
    expect(()=>validateContract(plan)).not.toThrow();
    plan.requirements={dailyBudget:{currency:'EUR',maximum:0.5},fields:[]};
    expect(()=>validateContract(plan)).toThrow('Combined proposed daily budgets');
    const tiktok=launchContract(tiktokPlan()).facts.find(f=>f.path.endsWith('/landing_page_url')),meta=launchContract(metaPlan()).facts;
    expect(tiktok).toMatchObject({category:'content',value:'https://example.com'});
    expect(meta.find(f=>f.path.endsWith('/page_id'))).toMatchObject({category:'identity',value:'99'});
    expect(meta.some(f=>f.path.endsWith('/image_hash'))).toBe(false);
  });
  it('shows a Google bid adjustment to the reviewer',()=>{
    const plan=googlePlan();(plan.targets[0].steps[0].arguments.operations as any[]).push({kind:'campaignCriterionOperation',update:{resourceName:'customers/1234567890/campaignCriteria/1~30001',bidModifier:1.2},updateMask:'bidModifier'});
    expect(launchContract(plan).facts.find(f=>f.path.endsWith('/bidModifier'))).toMatchObject({category:'objective',value:1.2});
  });
  it('shows what a conversion campaign optimises for: an empty Google bid strategy, the campaign type and an X goal',()=>{
    const facts=launchContract(googlePlan()).facts;
    expect(facts.find(f=>f.path==='/operations/1/create/maximizeConversions')).toMatchObject({category:'objective',value:{}});
    expect(facts.find(f=>f.path==='/operations/1/create/advertisingChannelType')).toMatchObject({category:'objective',value:'DEMAND_GEN'});
    const x:any={title:'X',brief:'X',intent:'create',activate:false,assets:[],targets:[{id:'x',platform:'x_ads',accountId:'9xdemo1abcd',currency:'EUR',formats:['image'],steps:[
      {id:'li',label:'LI',tool:'x_ads_create_line_item',phase:'build',arguments:{campaign_id:'1',name:'LI',objective:'WEBSITE_CLICKS',goal:'WEBSITE_CONVERSIONS',bid_strategy:'AUTO',primary_web_event_tag:'14x247',daily_budget_amount_local_micro:1000000,total_budget_amount_local_micro:7000000}}]}]};
    const contract=launchContract(x);
    expect(contract.facts.find(f=>f.path==='/goal')).toMatchObject({category:'objective',value:'WEBSITE_CONVERSIONS'});
    expect(contract.budgets.map(b=>[b.amount,b.period])).toEqual([[1,'day'],[7,'total']]);
    const pin:any={...x,targets:[{id:'p',platform:'pinterest_ads',accountId:'549000000001',currency:'EUR',formats:['image'],steps:[{id:'g1',label:'G',tool:'pinterest_create_adgroup',phase:'build',arguments:{campaignId:'1',configuration:{name:'G',optimization_goal_metadata:{conversion_tag_v3_goal_metadata:{conversion_tag_id:'2610000000001',conversion_event:'SIGNUP'}}}}}]}]};
    expect(launchContract(pin).facts.find(f=>f.path.endsWith('/conversion_tag_id'))).toMatchObject({category:'tracking',value:'2610000000001'});
  });
  it('shows Meta included and excluded audiences to the reviewer',()=>{
    const plan=metaPlan(),group=plan.targets[0].steps.find(s=>s.tool==='meta_create_adset')!;
    Object.assign((group.arguments.configuration as any).targeting,{custom_audiences:[{id:'700'}],excluded_custom_audiences:[{id:'701'}]});
    expect(launchContract(plan).facts.filter(f=>/custom_audiences/.test(f.path)).map(f=>[f.path.split('/targeting/')[1],f.category,f.value]))
      .toEqual([['custom_audiences/0/id','targeting','700'],['excluded_custom_audiences/0/id','targeting','701']]);
  });
  it('shows the custom conversion goal a Google campaign is attached to',()=>{
    const plan=googlePlan(),root='customers/1234567890/';
    (plan.targets[0].steps[0].arguments.operations as any[]).push(
      {kind:'customConversionGoalOperation',create:{resourceName:root+'customConversionGoals/-7',name:'Sign-up only',conversionActions:[root+'conversionActions/7883303012'],status:'ENABLED'}},
      {kind:'conversionGoalCampaignConfigOperation',update:{resourceName:root+'conversionGoalCampaignConfigs/-2',customConversionGoal:root+'customConversionGoals/-7'},updateMask:'customConversionGoal'});
    const facts=launchContract(plan).facts;
    expect(facts.find(f=>f.path.endsWith('/update/customConversionGoal'))).toMatchObject({category:'tracking',value:root+'customConversionGoals/-7'});
    expect(facts.find(f=>f.path.endsWith('/create/conversionActions'))).toMatchObject({category:'tracking',value:[root+'conversionActions/7883303012']});
  });
  it('refuses missing/contradictory country, name or per-card exception fields',()=>{
    const plan=metaPlan();plan.requirements={fields:[{targetId:'meta',stepId:'group',path:'/configuration/targeting/geo_locations/countries',value:['FR'],reason:'France only'}]};
    expect(()=>validateContract(plan)).not.toThrow();
    (plan.targets[0].steps[2].arguments.configuration as any).targeting.geo_locations.countries.push('US');
    expect(()=>validateContract(plan)).toThrow('France only');
    plan.requirements.fields[0].path='/missing';expect(()=>validateContract(plan)).toThrow('missing');
    plan.requirements.fields=[{targetId:'meta',stepId:'creative',path:'/spec/object_story_spec/link_data/link',value:'https://example.com/special',reason:'Explicit destination exception'}];
    expect(()=>validateContract(plan)).toThrow('destination exception');
  });
  it('does not treat lifetime or existing unknown allocations as proven daily limits',()=>{
    const plan=metaPlan();plan.requirements={dailyBudget:{currency:'EUR',maximum:20},fields:[]};
    delete plan.targets[0].steps[2].arguments.dailyBudget;
    expect(()=>validateContract(plan)).toThrow('explicit daily budgets');
    plan.targets[0].steps[2].arguments.lifetimeBudget=20;
    expect(()=>validateContract(plan)).toThrow('explicit daily budgets');
  });
  it('keeps exact field provenance and unused files visible',()=>{
    const plan=metaPlan();plan.provenance={'meta/group/configuration/targeting/geo_locations/countries':{source:'user'},'meta/creative/spec/object_story_spec/link_data/message':{source:'proposal'}};
    plan.assets.push({...plan.assets[0],id:'unused',name:'Different offer.png'});
    expect(()=>validateContract(plan)).not.toThrow();
    expect(launchContract(plan).unusedAssetIds).toEqual(['unused']);
    expect(launchContract(plan).facts.find(f=>f.path.endsWith('/countries'))).toMatchObject({value:['FR'],source:'user'});
    plan.provenance['meta/missing/name']={source:'provider'};expect(()=>validateContract(plan)).toThrow('existing target');
  });
  it('validates displayed carousel order against the native card graph and keeps cover separate',()=>{
    const plan=metaPlan(),target=plan.targets[0];plan.assets.push({...plan.assets[0],id:'second'});target.formats=['carousel'];
    target.steps[3].arguments.spec={object_story_spec:{page_id:'99',link_data:{child_attachments:[{image_hash:ref('image','/result/images/*/hash','hash')},{image_hash:{$asset:'second',field:'url'}}]}}};
    plan.creativeGroups=[{id:'looks',label:'Looks',format:'carousel',media:[{assetId:'hero',role:'card'},{assetId:'second',role:'card'}],uses:[{targetId:'meta',stepId:'creative'}]}];
    expect(()=>validateCreativeGroups(plan)).not.toThrow();
    plan.creativeGroups[0].media.reverse();expect(()=>validateCreativeGroups(plan)).toThrow('order');
    plan.creativeGroups[0].format='collection';expect(()=>validateCreativeGroups(plan)).toThrow('one explicit cover');
  });
  it('keeps repeated images as separate ordered carousel cards and refuses a hidden card',()=>{
    const plan=metaPlan(),target=plan.targets[0];plan.assets.push({...plan.assets[0],id:'second'});target.formats=['carousel'];
    target.steps[3].arguments.spec={object_story_spec:{link_data:{child_attachments:[{image_hash:ref('image','/result/images/*/hash','hash'),link:'https://example.com/a'},{image_hash:ref('image','/result/images/*/hash','hash'),link:'https://example.com/b'}]}}};
    plan.creativeGroups=[{id:'looks',label:'Two destinations, same image',format:'carousel',media:[{assetId:'hero',role:'card'},{assetId:'hero',role:'card'}],uses:[{targetId:'meta',stepId:'creative'}]}];
    expect(()=>validateCreativeGroups(plan)).not.toThrow();
    (target.steps[3].arguments.spec as any).object_story_spec.link_data.child_attachments.push({image_url:{$asset:'second',field:'url'}});
    expect(()=>validateCreativeGroups(plan)).toThrow('differs');
  });
  it('traces only the selected Google ad through its temporary asset resource names',()=>{
    const plan=googlePlan(),target=plan.targets[0],step=target.steps[0];plan.assets=metaPlan().assets;plan.assets.push({...plan.assets[0],id:'second'});target.formats=['image'];
    step.arguments.operations=[
      {kind:'assetOperation',create:{resourceName:'customers/1/assets/-1',imageAsset:{data:{$asset:'hero',field:'bytesBase64'}}}},
      {kind:'assetOperation',create:{resourceName:'customers/1/assets/-2',imageAsset:{data:{$asset:'second',field:'bytesBase64'}}}},
      {kind:'adGroupAdOperation',create:{ad:{demandGenMultiAssetAd:{marketingImages:[{asset:'customers/1/assets/-1'}]}}}},
      {kind:'adGroupAdOperation',create:{ad:{demandGenMultiAssetAd:{marketingImages:[{asset:'customers/1/assets/-2'}]}}}},
    ];
    plan.creativeGroups=[{id:'one',label:'One ad',format:'image',media:[{assetId:'hero',role:'variant'}],uses:[{targetId:target.id,stepId:step.id,path:'/operations/2/create/ad'}]}];
    expect(()=>validateCreativeGroups(plan)).not.toThrow();
    plan.creativeGroups[0].uses[0].path='/operations/3/create/ad';expect(()=>validateCreativeGroups(plan)).toThrow('differs');
    delete plan.creativeGroups[0].uses[0].path;expect(()=>validateCreativeGroups(plan)).toThrow('exact creative');
  });
});
