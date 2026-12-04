import { pinterestEffectiveGroup } from '../pinterest-settings';
import { INTERRUPTED_AFTER_MS,interrupted,nativePayload,type ExecuteTool } from './engine';
import { normalAccount,resolveArguments } from './policy';
import { stepKey,type Launch } from './schema';
import type { LaunchStore } from './store';
import { TIKTOK_UPLOADS, TIKTOK_UPLOAD_LOOKUP_MS, findTikTokUpload, uploadIdentity, uploadReceipt } from './tiktok-upload-lookup';

import { receiptDifferences } from '../native-receipt';
import { alignAssetFeed, metaSuffixedName } from '../meta-writes';
import { adsHash, openaiAdsComparable } from '@get-mcp-ads/db/openai-ads';
export { receiptDifferences } from '../native-receipt';
type Target=Launch['plan']['targets'][number];
type Step=Target['steps'][number];
async function reconcileOpenAIByRequest(launch:Launch,target:Target,step:Step,key:string,state:Launch['steps'][string],store:LaunchStore,call:ExecuteTool){
  const unresolved=(why:string)=>new Error(`${why} Keep this unknown outcome and inspect the provider; no POST or replacement was made.`);
  const match=/^openai_ads_create_(campaign|ad_group|ad)$/.exec(step.tool);
  if(step.phase!=='build'||!match)throw unresolved('There is no acknowledged creation receipt to reconcile safely.');
  const results=Object.fromEntries(target.steps.filter(s=>launch.steps[stepKey(target,s)]?.status==='succeeded').map(s=>[s.id,launch.steps[stepKey(target,s)].result]));
  const {adAccountId:_account,requestId,...native}=resolveArguments(step,target,launch.plan,results) as Record<string,any>;
  const level=match[1],body={...(native.body??{})};
  if(typeof requestId!=='string')throw unresolved('This step has no request ID to look up.');
  const list=level==='campaign'?{tool:'openai_ads_get_campaigns',args:{}}:level==='ad_group'?{tool:'openai_ads_get_ad_groups',args:{campaignId:body.campaign_id}}:{tool:'openai_ads_get_ads',args:{adGroupId:body.ad_group_id}};
  const found:Record<string,any>[]=[];let after:string|undefined;
  for(let page=0;page<20;page++){
    const result=nativePayload(await call(list.tool,{adAccountId:target.accountId,...list.args,limit:500,...(after?{after}:{})}));
    if(!Array.isArray(result.data))throw unresolved('The parent inventory could not be read.');
    found.push(...(result.data as Record<string,any>[]).filter(o=>o?.user_external_id===requestId));
    if(result.has_more!==true)break;
    if(typeof result.last_id!=='string'||result.last_id===after)throw unresolved('The parent inventory returned an incomplete page.');
    after=result.last_id;
  }
  if(found.length!==1)throw unresolved(found.length?'Several ChatGPT Ads objects carry this request ID.':'No ChatGPT Ads object carries this request ID yet; the write may not have happened.');
  const id=found[0].id,param={campaign:'campaignId',ad_group:'adGroupId',ad:'adId'}[level]!;
  if(typeof id!=='string'||!new RegExp('^'+{campaign:'cmpn',ad_group:'adgrp',ad:'ad'}[level]+'_[A-Za-z0-9_-]{1,128}$').test(id))throw unresolved('The provider returned no exact native ID.');
  const actual=nativePayload(await call('openai_ads_get_'+level,{adAccountId:target.accountId,[param]:id,include:['serving_issues']}));
  delete body.campaign_id;delete body.ad_group_id;
  const comparable=openaiAdsComparable({id,...body},actual),fields=receiptDifferences(comparable.expected,comparable.actual),complete=fields.length===0;
  const result={applied:true,action:step.tool,requestId,result:actual,verification:{confirmed:complete,mode:'native_request_identity',parentMembershipConfirmed:true,current:actual},reconciliation:{verifiedIds:complete?[id]:[],total:1,differences:fields.length?[{id,fields}]:[],checkedAt:new Date().toISOString()},reconciliationRequired:!complete};
  await store.reconcile!(launch,key,state,{...state,status:complete?'succeeded':'unknown',result,error:complete?undefined:'The object carrying this request ID differs from the approved ChatGPT Ads graph. Keep its ID; no POST or replacement was made.'});
  return store.read(launch.id);
}
const SNAP_CREATE=/^snapchat_create_(campaign|adsquad|ad|creative|media|creative_element|interaction_zone|lead_generation_form)$/;
const SNAP_LABEL:Record<string,string>={campaign:'campaign',adsquad:'ad squad',ad:'ad',creative:'creative',media:'media',creative_element:'creative element',interaction_zone:'interaction zone',lead_generation_form:'lead form'};
async function reconcileTikTokUploadByName(launch:Launch,target:Target,step:Step,key:string,state:Launch['steps'][string],store:LaunchStore,call:ExecuteTool){
  const identity=uploadIdentity(step,launch.plan);
  if(!identity)throw new Error('This TikTok upload has no unique file name to look for. Keep this unknown outcome and inspect the library; nothing was uploaded again.');
  const settled=Date.parse(state.settledAt??''),started=Date.parse(state.startedAt??state.uploadLookupSince??'');
  const from=Number.isFinite(started)?started:settled-300_000,until=Math.max(from,Number.isFinite(settled)?settled:from)+TIKTOK_UPLOAD_LOOKUP_MS;
  if(!Number.isFinite(from))throw new Error('This TikTok upload has no recorded attempt time. Keep this unknown outcome and inspect the library; nothing was uploaded again.');
  const lookup=await findTikTokUpload(async(name,args)=>nativePayload(await call(name,args)),target.accountId,identity,from,until);
  if(lookup.status==='unreadable')throw new Error(`${lookup.why} Reconcile again later; nothing was uploaded again.`);
  if(lookup.status!=='found'){
    const error=lookup.status==='several'
      ?`TikTok lists ${lookup.ids.length} files named ${identity.fileName} from this attempt (${lookup.ids.join(', ')}). None is attached automatically: inspect them, then close or revise this launch. Nothing was uploaded again.`
      :`TikTok lists no file named ${identity.fileName}${identity.byteLength!==undefined?` of ${identity.byteLength} bytes`:''} from this attempt. The upload may not have happened, or TikTok does not list it yet: reconcile again later. Nothing was uploaded again.`;
    await store.reconcile!(launch,key,state,{...state,status:'unknown',error});
    return store.read(launch.id);
  }
  await store.reconcile!(launch,key,state,{...state,status:'succeeded',result:uploadReceipt(step,lookup,identity,state.result),error:undefined});
  return store.read(launch.id);
}
const SNAP_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function reconcileSnapByIdentity(launch:Launch,target:Target,step:Step,key:string,state:Launch['steps'][string],store:LaunchStore,call:ExecuteTool){
  const unresolved=(why:string)=>new Error(`${why} Keep this unknown outcome and inspect the account; no POST or replacement was made.`);
  const level=step.tool.slice('snapchat_create_'.length),collection=level==='media'?'media':level+'s',label=SNAP_LABEL[level],labels=level==='media'?label:label+'s';
  const from=Date.parse(state.startedAt??'');
  if(!Number.isFinite(from))throw unresolved('This Snapchat step has no recorded start, so no object can be attributed to it.');
  const until=Math.max(from+INTERRUPTED_AFTER_MS,Date.parse(state.settledAt??'')||0);
  const results=Object.fromEntries(target.steps.filter(s=>launch.steps[stepKey(target,s)]?.status==='succeeded').map(s=>[s.id,launch.steps[stepKey(target,s)].result]));
  const args=resolveArguments(step,target,launch.plan,results);
  const preview=nativePayload(await call(step.tool,{...args,confirm:false}));
  const wanted=((preview.payload as Record<string,any>|undefined)?.[collection] as Record<string,any>[]|undefined)?.[0];
  const parent=level==='adsquad'?'campaign_id':level==='ad'?'ad_squad_id':'ad_account_id';
  if(!wanted||typeof wanted.name!=='string'||!wanted.name||typeof wanted[parent]!=='string')throw unresolved('The approved Snapchat payload could not be reconstructed.');
  const anchor={level,name:wanted.name,[parent]:wanted[parent],...(typeof wanted.type==='string'?{type:wanted.type}:{}),createdFrom:new Date(from).toISOString(),createdUntil:new Date(until).toISOString()};
  const found=new Map<string,Record<string,any>>();let cursor:string|undefined;
  for(let page=0;;page++){
    if(page===20)throw unresolved(`The account lists more ${labels} than one reconciliation reads.`);
    const data=nativePayload(await call('snapchat_get_'+collection,{adAccountId:target.accountId,limit:1000,...(cursor?{cursor}:{})}));
    if(!Array.isArray(data[collection]))throw unresolved(`The account's ${labels} could not be read.`);
    for(const row of data[collection] as Record<string,any>[]){
      const o=row?.[level],created=Date.parse(o?.created_at??'');
      if(o&&o.name===wanted.name&&o[parent]===wanted[parent]&&(wanted.type===undefined||o.type===wanted.type)&&created>=from&&created<=until)found.set(String(o.id),o);
    }
    const next=(data.paging as Record<string,unknown>|undefined)?.next_link;
    if(!next)break;
    let nextCursor:string|null=null;
    try{nextCursor=new URL(String(next)).searchParams.get('cursor');}catch{ }
    if(!nextCursor||nextCursor===cursor)throw unresolved(`Snap returned an incomplete page of ${labels}.`);
    cursor=nextCursor;
  }
  const ids=[...found.keys()],checkedAt=new Date().toISOString();
  const prior=state.result&&typeof state.result==='object'?state.result as Record<string,any>:undefined;
  if(ids.length!==1){
    const where=parent==='ad_account_id'?'in this ad account':`under ${parent==='campaign_id'?'campaign':'ad squad'} ${wanted[parent]}`;
    const error=ids.length
      ?`${ids.length} Snapchat ${labels} named "${wanted.name}" ${where} were created during this attempt (${ids.join(', ')}). None is attached automatically: inspect them, keep one, then close or revise this launch. No POST or replacement was made.`
      :`No Snapchat ${label} named "${wanted.name}"${anchor.type?` of type ${anchor.type}`:''} ${where} was created between ${anchor.createdFrom} and ${anchor.createdUntil}. The write may not have happened, or Snap does not list it yet: reconcile again later, or inspect the account. No POST or replacement was made.`;
    await store.reconcile!(launch,key,state,{...state,status:'unknown',result:{...prior,reconciliation:{mode:'snapchat_identity',anchor,found:ids,checkedAt}},error});
    return store.read(launch.id);
  }
  const id=ids[0];
  if(!SNAP_UUID.test(id))throw unresolved('Snap listed no exact native ID.');
  const actual=nativePayload(await call('snapchat_get_entity',{adAccountId:target.accountId,kind:level,entityId:id}));
  if(actual.id!==id)throw unresolved('Snapchat readback returned another entity.');
  const fields=receiptDifferences(wanted,actual),complete=fields.length===0;
  const native={[collection]:[{sub_request_status:'SUCCESS',[level]:actual}]};
  const result={...native,applied:true,action:step.tool,result:native,...(prior?{attemptReceipt:prior}:{}),
    verification:{confirmed:complete,method:'exact_account_scoped_readback',mode:'snapchat_identity',entityId:id,differences:fields},
    reconciliation:{mode:'snapchat_identity',anchor,found:ids,verifiedIds:complete?[id]:[],total:1,differences:complete?[]:[{id,fields}],checkedAt}};
  await store.reconcile!(launch,key,state,{...state,status:complete?'succeeded':'unknown',result,error:complete?undefined:`The Snapchat ${label} ${id} created during this attempt differs from the approved payload (${fields.join(', ')}). Keep its ID; no POST or replacement was made.`});
  return store.read(launch.id);
}
export async function reconcileStep(launch:Launch,targetId:string,stepId:string,store:LaunchStore,call:ExecuteTool){
  if(!launch.approvedAt)throw new Error('Only an approved launch has a native receipt to reconcile.');
  const target=launch.plan.targets.find(t=>t.id===targetId),step=target?.steps.find(s=>s.id===stepId);
  if(!target||!step)throw new Error('Unknown launch step.');
  const key=stepKey(target,step),state=launch.steps[key],receipt=state?.result as Record<string,any>|undefined;
  if(state?.status==='succeeded')return launch;
  if(target.platform==='google_ads'&&step.tool==='google_ads_apply_plan')return reconcileGoogle(launch,target,step,key,state,store,call);
  if(target.platform==='bing_ads'&&/^bing_create_(campaign|ad_group)$/.test(step.tool))return reconcileBing(launch,target,step,key,state,store,call);
  if(target.platform==='reddit_ads'&&/^reddit_create_(campaign|ad_group)$/.test(step.tool))return reconcileReddit(launch,target,step,key,state,store,call);
  if(target.platform==='tiktok_ads'&&TIKTOK_NAMED_CREATE.test(step.tool)&&!(state?.result as Record<string,any>|undefined)?.applied)return reconcileTikTokByName(launch,target,step,key,state,store,call);
  const uncertain=state?.status==='unknown'||interrupted(state),receiptless=uncertain&&!(receipt?.applied===true&&receipt.result)&&Boolean(store.reconcile);
  if(target.platform==='openai_ads'&&receiptless)return reconcileOpenAIByRequest(launch,target,step,key,state!,store,call);
  if(target.platform==='snapchat_ads'&&receiptless&&step.phase==='build'&&SNAP_CREATE.test(step.tool))return reconcileSnapByIdentity(launch,target,step,key,state!,store,call);
  if(target.platform==='tiktok_ads'&&receiptless&&step.phase==='build'&&TIKTOK_UPLOADS[step.tool])return reconcileTikTokUploadByName(launch,target,step,key,state!,store,call);
  if(state?.status!=='unknown'||receipt?.applied!==true||!receipt.result)throw new Error('There is no acknowledged creation receipt to reconcile safely. Inspect the provider and retain this unknown outcome; no POST or replacement was made.');
  if(!store.reconcile)throw new Error('Receipt reconciliation is not configured.');
  if(target.platform==='meta_ads'&&step.phase==='build'&&/^meta_create_(instant_experience|lead_form)$/.test(step.tool))return reconcileMetaPageObject(launch,target,step,key,state,receipt,store,call);
  if(target.platform==='openai_ads'){
    const match=/^openai_ads_(create|update)_(campaign|ad_group|ad)$/.exec(step.tool);
    if(step.phase!=='build'||!match)throw new Error('This ChatGPT Ads receipt has no supported readback adapter. No mutation was made.');
    const results=Object.fromEntries(target.steps.filter(s=>launch.steps[stepKey(target,s)]?.status==='succeeded').map(s=>[s.id,launch.steps[stepKey(target,s)].result]));
    const args=resolveArguments(step,target,launch.plan,results),{adAccountId,requestId,...native}=args;
    if(receipt.action!==step.tool||receipt.requestId!==requestId||typeof receipt.mutationId!=='string')throw new Error('The ChatGPT Ads receipt is not bound to this exact approved step.');
    const durable=nativePayload(await call('openai_ads_get_mutation',{adAccountId:target.accountId,mutationId:receipt.mutationId}));
    const stored=durable.result as {result?:{id?:unknown}}|undefined;
    if(durable.state!=='APPLIED'||durable.accountId!==target.accountId||durable.tool!==step.tool||durable.requestId!==requestId||durable.fingerprint!==await adsHash({accountId:target.accountId,tool:step.tool,requestId,args:native})||stored?.result?.id!==receipt.result.id)throw new Error('The durable ChatGPT Ads receipt does not match the approved graph. No advertising write was made.');
    const level=match[2],id=receipt.result.id,param={campaign:'campaignId',ad_group:'adGroupId',ad:'adId'}[level]!;
    if(typeof id!=='string'||!new RegExp('^'+{campaign:'cmpn',ad_group:'adgrp',ad:'ad'}[level]+'_[A-Za-z0-9_-]{1,128}$').test(id))throw new Error('The receipt contains no exact native ChatGPT Ads ID.');
    const actual=nativePayload(await call('openai_ads_get_'+level,{adAccountId:target.accountId,[param]:id,include:['serving_issues']}));
    const body={...((args.body??{}) as Record<string,any>)};delete body.campaign_id;delete body.ad_group_id;
    const comparable=openaiAdsComparable({id,...body},actual);
    const fields=receiptDifferences(comparable.expected,comparable.actual);
    let membership=true;
    if(match[1]==='create'&&level!=='campaign'){
      const parentId=(args.body as Record<string,any>)[level==='ad'?'ad_group_id':'campaign_id'];
      const page=nativePayload(await call(level==='ad'?'openai_ads_get_ads':'openai_ads_get_ad_groups',{adAccountId:target.accountId,[level==='ad'?'adGroupId':'campaignId']:parentId,limit:500}));
      membership=Array.isArray(page.data)&&page.data.some((v:any)=>v.id===id);
      if(!membership)fields.push('/parent_inventory');
    }
    const complete=fields.length===0,reconciled={...receipt,verification:{confirmed:complete,mode:'native_readback',parentMembershipConfirmed:membership,current:actual},reconciliation:{verifiedIds:complete?[id]:[],total:1,differences:fields.length?[{id,fields}]:[],checkedAt:new Date().toISOString()},reconciliationRequired:!complete};
    await store.reconcile(launch,key,state,{...state,status:complete?'succeeded':'unknown',result:reconciled,error:complete?undefined:'Native fields or parent inventory still differ from the approved ChatGPT Ads graph. Keep the ID; no POST or replacement was made.'});
    return store.read(launch.id);
  }
  if(target.platform==='tiktok_ads'&&step.tool==='tiktok_create_custom_identity'&&step.phase==='build')return reconcileTikTokIdentity(launch,target,step,key,state!,receipt,store,call);
  if(target.platform==='tiktok_ads'&&step.tool==='tiktok_upload_music'&&step.phase==='build')return reconcileTikTokMusic(launch,target,step,key,state!,receipt,store,call);
  if(target.platform==='tiktok_ads'&&step.tool==='tiktok_create_smart_creative_ads'&&step.phase==='build')return reconcileTikTokSmartCreative(launch,target,step,key,state!,receipt,store,call);
  const isMeta=target.platform==='meta_ads',isTikTok=target.platform==='tiktok_ads',isPinterest=target.platform==='pinterest_ads',isSnap=target.platform==='snapchat_ads';
  const snapUpdate=isSnap&&/^snapchat_update_(campaign|adsquad|ad|creative|status)$/.test(step.tool);
  if(step.phase!=='build'||!(snapUpdate||isSnap&&/^snapchat_create_(campaign|adsquad|ad|creative|media|creative_element|interaction_zone|lead_generation_form)$/.test(step.tool)||isMeta&&/^meta_create_(campaign|adset|ad|adcreative)$/.test(step.tool)||isPinterest&&/^pinterest_create_(campaign|adgroup|ad|collection_ad)$/.test(step.tool)||isTikTok&&/^tiktok_create_(campaign_advanced|adgroup|ads|smart_plus_(campaign|adgroup|ad))$/.test(step.tool)))throw new Error('This receipt does not have a supported readback adapter. Keep it unresolved and inspect its native IDs.');
  const results=Object.fromEntries(target.steps.filter(s=>launch.steps[stepKey(target,s)]?.status==='succeeded').map(s=>[s.id,launch.steps[stepKey(target,s)].result]));
  const args=resolveArguments(step,target,launch.plan,results);
  const preview=nativePayload(await call(step.tool,{...args,confirm:false}));
  const payload=(snapUpdate?preview.changes:preview.payload) as Record<string,any>;
  if(!payload)throw new Error('The reviewed native payload could not be reconstructed.');
  let ids:string[],expected:Record<string,any>[],level:string,smart=false;
  if(snapUpdate){
    level=step.tool==='snapchat_update_status'?String(args.kind):step.tool.slice('snapchat_update_'.length);
    ids=[receipt.verification?.entityId];expected=[payload];
    if(ids[0]!==args.entityId)throw new Error('Snapchat update receipt does not match the approved entity ID.');
  }else if(isSnap){
    level=step.tool.slice('snapchat_create_'.length);const collection=level==='media'?'media':level+'s';
    ids=[receipt.result[collection]?.[0]?.[level]?.id];expected=payload[collection];
  }else if(isMeta){
    ids=[receipt.result.id];expected=[payload];level=step.tool.slice('meta_create_'.length);
  }else if(isPinterest){
    ids=[receipt.result.items?.[0]?.data?.id];level=step.tool.slice('pinterest_create_'.length);
    expected=[level==='collection_ad'?payload.product_group_promotion?.[0]:payload];
    if(!expected[0])throw new Error('The collection promotion payload could not be reconstructed.');
  }else{
    smart=step.tool.includes('smart_plus_');level=step.tool.includes('adgroup')?'adgroup':step.tool.endsWith('_ads')||step.tool.endsWith('_ad')?'ad':'campaign';
    ids=level==='ad'&&!smart?receipt.result.ad_ids:[receipt.result[smart&&level==='ad'?'smart_plus_ad_id':level+'_id']];
    expected=level==='ad'&&!smart?(payload.creatives??[]).map((c:Record<string,any>)=>({...c,adgroup_id:payload.adgroup_id})): [payload];
  }
  if(!Array.isArray(ids)||!ids.length||ids.length!==expected.length||ids.some(id=>typeof id!=='string'||!(isSnap?/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i:/^\d+$/).test(id)))throw new Error('The acknowledged receipt does not contain the expected object IDs. No IDs were inferred from names.');
  const prior=receipt.reconciliation as {verifiedIds?:string[]}|undefined;
  const verified=new Set(prior?.verifiedIds?.filter(id=>ids.includes(id))??[]),differences:{id:string;fields:string[]}[]=[];
  for(const id of ids.filter(id=>!verified.has(id)).slice(0,4)){
    const index=ids.indexOf(id),wanted={...expected[index]};delete wanted.advertiser_id;
    let actual:Record<string,any>;
    if(isSnap){
      actual=nativePayload(await call('snapchat_get_entity',{adAccountId:target.accountId,kind:level,entityId:id}));
      if(actual.id!==id)throw new Error('Snapchat readback returned another entity.');
    }else if(isMeta){
      if(level!=='adcreative')wanted.status='PAUSED';
      if(level==='campaign')delete wanted.budget_schedule_specs;
      const fields=Object.keys(wanted).filter(k=>!['id','account_id'].includes(k));
      const read=nativePayload(await call('meta_inspect_launcher_entity',{adAccountId:target.accountId,entityId:id,fields}));actual=read.entity as Record<string,any>;
      if(!actual||String(actual.id)!==id||normalAccount(String(actual.account_id))!==normalAccount(target.accountId))throw new Error('Readback did not prove this entity belongs to the selected account.');
      if(level==='adcreative'){
        if(wanted.asset_feed_spec)wanted.asset_feed_spec=alignAssetFeed(wanted.asset_feed_spec,actual.asset_feed_spec).feed;
        if(metaSuffixedName(wanted.name,actual.name))wanted.name=actual.name;
      }
      if(typeof wanted.creative==='string')wanted.creative={id:wanted.creative};
      else if(wanted.creative?.creative_id)wanted.creative={id:wanted.creative.creative_id};
    }else if(isPinterest){
      wanted.status=level==='adgroup'&&args.performancePlusUnderPausedCampaign===true?'ACTIVE':'PAUSED';delete wanted.ad_account_id;
      const read=nativePayload(await call('pinterest_get_account_entities',{adAccountId:target.accountId,entity:level==='adgroup'?'AD_GROUP':level==='collection_ad'?'PRODUCT_GROUP_PROMOTION':level.toUpperCase(),entityId:id}));actual=read.data as Record<string,any>;
      if(!actual||String(actual.id)!==id)throw new Error('Pinterest readback returned another entity.');
      if(level==='adgroup'&&(actual.budget_type==='CBO_ADGROUP'||args.performancePlusUnderPausedCampaign===true)&&actual.campaign_id){
        const parent=nativePayload(await call('pinterest_get_account_entities',{adAccountId:target.accountId,entity:'CAMPAIGN',entityId:actual.campaign_id}));
        if(args.performancePlusUnderPausedCampaign===true&&((parent.data as any)?.is_performance_plus!==true||(parent.data as any)?.status!=='PAUSED'))throw new Error('Performance+ parent campaign is no longer paused.');
        actual=pinterestEffectiveGroup(actual,parent.data as Record<string,any>);
      }
    }else{
      wanted.operation_status='DISABLE';
      const read=nativePayload(await call('tiktok_get_write_context',{advertiserId:target.accountId,level,entityId:id,smartPlus:smart}));actual=read.entity as Record<string,any>;
      if(!actual||String(actual[smart&&level==='ad'?'smart_plus_ad_id':level+'_id'])!==id)throw new Error('The advertiser readback returned a different entity.');
    }
    const mismatches=receiptDifferences(wanted,actual);
    if(mismatches.length)differences.push({id,fields:mismatches});else verified.add(id);
  }
  const complete=verified.size===ids.length;
  const reconciled={...receipt,reconciliation:{verifiedIds:[...verified],total:ids.length,differences,checkedAt:new Date().toISOString()},...(complete?{verification:{confirmed:true,method:'exact_account_scoped_readback',checked:ids.length}}:{})};
  await store.reconcile(launch,key,state,{...state,status:complete?'succeeded':'unknown',result:reconciled,...(complete?{error:undefined}:{error:differences.length?'Native fields differ from the approved payload. Inspect the saved differences; no replacement was created.':'Some acknowledged IDs still need readback. Call reconcile_campaign_launch_step again.'})});
  return store.read(launch.id);
}

async function reconcileMetaPageObject(launch:Launch,target:Target,step:Step,key:string,state:Launch['steps'][string],receipt:Record<string,any>,store:LaunchStore,call:ExecuteTool){
  const id=receipt.result?.id;
  if(typeof id!=='string'||!/^\d+$/.test(id))throw new Error('The acknowledged receipt does not contain the expected object IDs. No IDs were inferred from names.');
  const results=Object.fromEntries(target.steps.filter(s=>launch.steps[stepKey(target,s)]?.status==='succeeded').map(s=>[s.id,launch.steps[stepKey(target,s)].result]));
  const args=resolveArguments(step,target,launch.plan,results) as Record<string,any>,form=step.tool==='meta_create_lead_form';
  const read=nativePayload(await call(form?'meta_get_lead_forms':'meta_get_instant_experiences',{adAccountId:target.accountId,pageId:args.pageId,[form?'formId':'canvasId']:id}));
  const actual=(form?read.form:read.experience) as Record<string,any>|undefined;
  if(!actual||String(actual.id)!==id)throw new Error('The Page readback did not return the acknowledged object.');
  const fields=receiptDifferences({name:args.name,...(!form&&args.publish===true?{is_published:true}:{})},actual),complete=fields.length===0;
  const result={...receipt,...(complete?{verification:{...actual,confirmed:true,method:'page_readback'}}:{}),reconciliation:{verifiedIds:complete?[id]:[],total:1,differences:complete?[]:[{id,fields}],checkedAt:new Date().toISOString()}};
  await store.reconcile!(launch,key,state,{...state,status:complete?'succeeded':'unknown',result,error:complete?undefined:'The Page object differs from the approved step. Keep its ID; no POST or replacement was made.'});
  return store.read(launch.id);
}

async function reconcileTikTokIdentity(launch:Launch,target:Launch['plan']['targets'][number],step:Launch['plan']['targets'][number]['steps'][number],key:string,state:Launch['steps'][string],receipt:Record<string,any>,store:LaunchStore,call:ExecuteTool){
  const id=receipt.result?.identity_id;
  if(typeof id!=='string'||!/^\d+$/.test(id))throw new Error('The acknowledged receipt does not contain the expected object IDs. No IDs were inferred from names.');
  const results=Object.fromEntries(target.steps.filter(s=>launch.steps[stepKey(target,s)]?.status==='succeeded').map(s=>[s.id,launch.steps[stepKey(target,s)].result]));
  const args=resolveArguments(step,target,launch.plan,results);
  let identity:Record<string,any>|undefined;
  for(let page=1;page<=10&&!identity;page++){
    const read=nativePayload(await call('tiktok_get_read_endpoint',{endpoint:'identity/get',parameters:{advertiser_id:target.accountId,identity_type:'CUSTOMIZED_USER',page,page_size:100}}));
    const outer=(read.data??{}) as Record<string,any>,data=(Array.isArray(outer.identity_list)?outer:outer.data??{}) as Record<string,any>;
    const list=Array.isArray(data.identity_list)?data.identity_list as Record<string,any>[]:[];
    identity=list.find(v=>String(v.identity_id)===id);
    if(!list.length||Number(data.page_info?.total_page??1)<=page)break;
  }
  const fields=identity?receiptDifferences({identity_id:id,identity_type:'CUSTOMIZED_USER',display_name:args.displayName},identity):['/identity_id'];
  const complete=fields.length===0;
  const reconciled={...receipt,reconciliation:{verifiedIds:complete?[id]:[],total:1,differences:complete?[]:[{id,fields}],checkedAt:new Date().toISOString()},...(complete?{verification:{confirmed:true,method:'exact_account_scoped_readback',checked:1,identity}}:{})};
  await store.reconcile!(launch,key,state,{...state,status:complete?'succeeded':'unknown',result:reconciled,...(complete?{error:undefined}:{error:identity?'The identity differs from the approved display name. Inspect it; no replacement was created.':'The acknowledged identity is not listed yet. Call reconcile_campaign_launch_step again; no replacement was created.'})});
  return store.read(launch.id);
}

type TikTokStep=Launch['plan']['targets'][number]['steps'][number];
type TikTokTarget=Launch['plan']['targets'][number];
async function reconcileTikTokMusic(launch:Launch,target:TikTokTarget,step:TikTokStep,key:string,state:Launch['steps'][string],receipt:Record<string,any>,store:LaunchStore,call:ExecuteTool){
  const id=receipt.result?.music_id===undefined||receipt.result?.music_id===null?'':String(receipt.result.music_id);
  if(!/^\d+$/.test(id))throw new Error('The acknowledged receipt does not contain the expected music_id. No ID was inferred from a file name.');
  const scene=String(step.arguments.musicScene??'CAROUSEL_ADS');
  const read=async(parameters:Record<string,unknown>)=>{
    const outer=(nativePayload(await call('tiktok_get_read_endpoint',{endpoint:'file/music/get',parameters:{advertiser_id:target.accountId,music_scene:scene,...parameters}})).data??{}) as Record<string,any>;
    return (Array.isArray(outer.musics)?outer:outer.data??{}) as Record<string,any>;
  };
  let music=(await read({search_type:'SEARCH_BY_MUSIC_ID',filtering:{music_ids:[id]}})).musics?.find((m:Record<string,any>)=>String(m.music_id)===id);
  for(let page=1;page<=5&&!music;page++){
    const data=await read({search_type:'SEARCH_BY_SOURCE',filtering:{sources:['USER']},page,page_size:1000});
    music=(data.musics??[]).find((m:Record<string,any>)=>String(m.music_id)===id);
    if(Number(data.page_info?.total_page??1)<=page)break;
  }
  const fields=!music?['/music_id']:[...(Array.isArray(music.sources)&&!music.sources.includes('USER')?['/sources']:[]),...(receipt.result?.signature&&music.signature&&music.signature!==receipt.result.signature?['/signature']:[])];
  const complete=fields.length===0;
  const reconciled={...receipt,reconciliation:{verifiedIds:complete?[id]:[],total:1,differences:complete?[]:[{id,fields}],checkedAt:new Date().toISOString()},...(complete?{verification:{confirmed:true,method:'exact_account_scoped_readback',checked:1,musicId:id}}:{})};
  await store.reconcile!(launch,key,state,{...state,status:complete?'succeeded':'unknown',result:reconciled,...(complete?{error:undefined}:{error:music?'The listed music differs from the uploaded file. Inspect it; nothing was uploaded again.':'TikTok does not list this music yet. Call reconcile_campaign_launch_step again; nothing was uploaded again.'})});
  return store.read(launch.id);
}
async function reconcileTikTokSmartCreative(launch:Launch,target:TikTokTarget,step:TikTokStep,key:string,state:Launch['steps'][string],receipt:Record<string,any>,store:LaunchStore,call:ExecuteTool){
  const results=Object.fromEntries(target.steps.filter(s=>launch.steps[stepKey(target,s)]?.status==='succeeded').map(s=>[s.id,launch.steps[stepKey(target,s)].result]));
  const configuration=(resolveArguments(step,target,launch.plan,results).configuration??{}) as Record<string,any>;
  const adgroupId=String(configuration.adgroup_id??'');
  if(!/^\d+$/.test(adgroupId)||String(receipt.result?.adgroup_id??adgroupId)!==adgroupId)throw new Error('The acknowledged receipt is not bound to this exact ad group. No IDs were inferred.');
  const read=nativePayload(await call('tiktok_get_smart_creative_materials',{advertiserId:target.accountId,adgroupIds:[adgroupId]}));
  const group=((read.groups??[]) as Record<string,any>[]).find(g=>g.adgroupId===adgroupId)??{};
  const keyOf=(m:Record<string,any>|undefined)=>m?.video_info?.video_id??m?.tiktok_item_id??m?.image_info?.[0]?.web_uri;
  const have=(group.smartCreative?.media_info_list??[]).map((x:Record<string,any>)=>keyOf(x.media_info)),said=(group.smartCreative?.title_list??[]).map((t:Record<string,any>)=>t.title);
  const missing=[...(configuration.media_info_list??[]).map((x:Record<string,any>)=>keyOf(x.media_info)).filter((k:unknown)=>!have.includes(k)),...(configuration.title_list??[]).map((t:Record<string,any>)=>t.title).filter((t:unknown)=>!said.includes(t))];
  const ads=(group.ads??[]) as Record<string,any>[],active=ads.filter(a=>a.operation_status!=='DISABLE').map(a=>String(a.ad_id));
  const fields=[...(group.smartCreative?[]:['/smart_creative']),...missing.map(m=>'/materials/'+String(m)),...(ads.length?[]:['/ads']),...active.map(id=>'/ads/'+id+'/operation_status')];
  const complete=fields.length===0;
  const reconciled={...receipt,reconciliation:{verifiedIds:complete?ads.map(a=>String(a.ad_id)):[],total:ads.length,differences:complete?[]:[{id:adgroupId,fields}],checkedAt:new Date().toISOString()},...(complete?{verification:{confirmed:true,method:'exact_account_scoped_readback',adgroupId,ads:ads.map(a=>({ad_id:a.ad_id,operation_status:a.operation_status}))}}:{})};
  await store.reconcile!(launch,key,state,{...state,status:complete?'succeeded':'unknown',result:reconciled,...(complete?{error:undefined}:{error:active.length?`Smart Creative ads ${active.join(', ')} are not paused. Pause them with tiktok_update_ad_status in an approved edit; nothing was changed here.`:'TikTok does not list every approved material or generated ad yet. Call reconcile_campaign_launch_step again; nothing was created again.'})});
  return store.read(launch.id);
}

const gaqlText=(v:string)=>"'"+v.replace(/\\/g,'\\\\').replace(/'/g,"\\'")+"'";
async function reconcileBing(launch:Launch,target:Launch['plan']['targets'][number],step:Launch['plan']['targets'][number]['steps'][number],key:string,state:Launch['steps'][string]|undefined,store:LaunchStore,call:ExecuteTool){
  if(!store.reconcile)throw new Error('Receipt reconciliation is not configured.');
  const receipt=state?.result as Record<string,any>|undefined;
  const ids=[...(receipt?.CampaignIds??[]),...(receipt?.AdGroupIds??[])].filter(Boolean);
  if(!state||!(state.status==='unknown'||interrupted(state))||ids.length)throw new Error('Only an uncertain Microsoft Advertising step without an acknowledged ID can be reconciled. No mutation was made.');
  const settled=Date.parse(state.settledAt??(state.status==='running'?new Date(Date.parse(state.startedAt!)+INTERRUPTED_AFTER_MS).toISOString():launch.updatedAt)??'');
  if(!Number.isFinite(settled)||Date.now()-settled<10*60_000)throw new Error('This Microsoft Advertising attempt is too recent to prove it was not applied. Reconcile it again after ten minutes. No mutation was made.');
  const results=Object.fromEntries(target.steps.filter(s=>launch.steps[stepKey(target,s)]?.status==='succeeded').map(s=>[s.id,launch.steps[stepKey(target,s)].result]));
  const args=resolveArguments(step,target,launch.plan,results),data=(args.data??{}) as Record<string,any>;
  const name=typeof data.Name==='string'?data.Name:undefined,group=step.tool==='bing_create_ad_group';
  if(!name)throw new Error('This Microsoft Advertising step names no campaign or ad group, so its outcome cannot be proven from the account. Keep it unresolved; no mutation was made.');
  const read=group
    ?nativePayload(await call('bing_get_ad_groups',{accountId:target.accountId,campaignId:String(args.campaignId),campaignType:String(args.campaignType??'Search')}))
    :nativePayload(await call('bing_get_campaigns',{accountId:target.accountId,campaignType:String(data.CampaignType??'Search')}));
  const rows=(group?read.AdGroups:read.Campaigns) as Record<string,any>[]|undefined;
  if(!Array.isArray(rows))throw new Error('Microsoft Advertising returned no list to compare. The step stays unresolved; no mutation was made.');
  const found=rows.filter(r=>r?.Name===name&&r?.Status!=='Deleted').map(r=>String(r.Id));
  const level=group?'ad group':'campaign',anchor={level,name,...(group?{campaignId:String(args.campaignId)}:{})};
  const reconciliation={mode:'bing_name_absence',anchor,found,checkedAt:new Date().toISOString()};
  if(found.length)await store.reconcile(launch,key,state,{...state,status:'unknown',result:{...receipt,reconciliation},error:`Microsoft Advertising has a live ${level} named "${name}" (${found.join(', ')}). It is not attached to this attempt automatically: inspect it, then remove it or close this launch. No mutation was made.`});
  else await store.reconcile(launch,key,state,{...state,status:'blocked',result:{...receipt,applied:false,outcome:'rejected',reconciliation},error:`Microsoft Advertising has no live ${level} named "${name}"${group?' in its campaign':''}: this attempt created nothing. Revise or close this launch.`});
  return store.read(launch.id);
}
async function reconcileReddit(launch:Launch,target:Launch['plan']['targets'][number],step:Launch['plan']['targets'][number]['steps'][number],key:string,state:Launch['steps'][string]|undefined,store:LaunchStore,call:ExecuteTool){
  if(!store.reconcile)throw new Error('Receipt reconciliation is not configured.');
  const receipt=state?.result as Record<string,any>|undefined;
  if(!state||!(state.status==='unknown'||interrupted(state))||receipt?.data?.id)throw new Error('Only an uncertain Reddit step without an acknowledged ID can be reconciled. No mutation was made.');
  const refused=/^Reddit API 4(?!08|29)\d\d:/.test(state.error??'');
  const settled=Date.parse(state.settledAt??(state.status==='running'?new Date(Date.parse(state.startedAt!)+INTERRUPTED_AFTER_MS).toISOString():launch.updatedAt)??'');
  if(!refused&&(!Number.isFinite(settled)||Date.now()-settled<10*60_000))throw new Error('This Reddit attempt is too recent to prove it was not applied. Reconcile it again after ten minutes. No mutation was made.');
  const results=Object.fromEntries(target.steps.filter(s=>launch.steps[stepKey(target,s)]?.status==='succeeded').map(s=>[s.id,launch.steps[stepKey(target,s)].result]));
  const data=(resolveArguments(step,target,launch.plan,results).data??{}) as Record<string,any>;
  const name=typeof data.name==='string'?data.name:undefined,group=step.tool==='reddit_create_ad_group',plural=group?'ad_groups':'campaigns';
  if(!name)throw new Error('This Reddit step names no campaign or ad group, so its outcome cannot be proven from the account. Keep it unresolved; no mutation was made.');
  const rows:Record<string,any>[]=[];
  for(let cursor:string|undefined,page=0;page<20;page++){
    const read=nativePayload(await call(`reddit_get_${plural}`,{adAccountId:target.accountId,limit:100,...(cursor?{cursor}:{})}));
    if(!Array.isArray(read.data))throw new Error('Reddit returned no list to compare. The step stays unresolved; no mutation was made.');
    rows.push(...read.data as Record<string,any>[]);
    if(!read.next_cursor)break;cursor=String(read.next_cursor);
  }
  const found=rows.filter(r=>r?.name===name&&(!group||String(r.campaign_id)===String(data.campaign_id))).map(r=>String(r.id));
  const level=group?'ad group':'campaign',anchor={level,name,...(group?{campaignId:String(data.campaign_id)}:{})};
  const reconciliation={mode:'reddit_name_absence',anchor,found,checkedAt:new Date().toISOString()};
  if(found.length)await store.reconcile(launch,key,state,{...state,status:'unknown',result:{...receipt,reconciliation},error:`Reddit has a ${level} named "${name}" (${found.join(', ')}). It is not attached to this attempt automatically: inspect it, then remove it or close this launch.`});
  else await store.reconcile(launch,key,state,{...state,status:'blocked',result:{...receipt,applied:false,outcome:'rejected',reconciliation},error:`Reddit has no ${level} named "${name}"${group?' in its campaign':''}: this attempt created nothing. Revise or close this launch.`});
  return store.read(launch.id);
}
const TIKTOK_NAMED_CREATE=/^tiktok_create_(campaign|campaign_advanced|adgroup)$/;
async function reconcileTikTokByName(launch:Launch,target:Launch['plan']['targets'][number],step:Launch['plan']['targets'][number]['steps'][number],key:string,state:Launch['steps'][string]|undefined,store:LaunchStore,call:ExecuteTool){
  if(!store.reconcile)throw new Error('Receipt reconciliation is not configured.');
  const receipt=state?.result as Record<string,any>|undefined;
  if(!state||!(state.status==='unknown'||interrupted(state)))throw new Error('Only an uncertain TikTok step without an acknowledged ID can be reconciled. No mutation was made.');
  const settled=Date.parse(state.settledAt??(state.status==='running'?new Date(Date.parse(state.startedAt!)+INTERRUPTED_AFTER_MS).toISOString():launch.updatedAt)??'');
  if(!Number.isFinite(settled)||Date.now()-settled<10*60_000)throw new Error('This TikTok attempt is too recent to prove it was not applied. Reconcile it again after ten minutes. No mutation was made.');
  const results=Object.fromEntries(target.steps.filter(s=>launch.steps[stepKey(target,s)]?.status==='succeeded').map(s=>[s.id,launch.steps[stepKey(target,s)].result]));
  const args=resolveArguments(step,target,launch.plan,results),configuration=(args.configuration??{}) as Record<string,any>;
  const group=step.tool==='tiktok_create_adgroup',name=group?configuration.adgroup_name:configuration.campaign_name,campaignId=String(configuration.campaign_id??'');
  if(typeof name!=='string'||!name)throw new Error('This TikTok step names no campaign or ad group, so its outcome cannot be proven from the account. Keep it unresolved; no mutation was made.');
  if(group&&!/^\d+$/.test(campaignId))throw new Error('This TikTok ad group has no exact campaign ID to look in. Keep it unresolved; no mutation was made.');
  const rows:Record<string,any>[]=[];
  for(let page=1;page<=20;page++){
    const read=nativePayload(await call('tiktok_get_read_endpoint',{endpoint:group?'adgroup/get':'campaign/get',parameters:{advertiser_id:target.accountId,filtering:group?{campaign_ids:[campaignId]}:{campaign_name:name},page,page_size:100}}));
    let data=(read.data??{}) as Record<string,any>;
    if(!Array.isArray(data.list)&&Array.isArray(data.data?.list))data=data.data;
    if(!Array.isArray(data.list))throw new Error('TikTok returned no list to compare. The step stays unresolved; no mutation was made.');
    rows.push(...data.list);
    if(!data.list.length||Number(data.page_info?.total_page??1)<=page)break;
  }
  const found=rows.filter(r=>(group?r?.adgroup_name:r?.campaign_name)===name&&!/DELETE/.test(String(r?.operation_status??''))&&!/DELETE$/.test(String(r?.secondary_status??''))).map(r=>String(group?r.adgroup_id:r.campaign_id));
  const level=group?'ad group':'campaign',anchor={level,name,...(group?{campaignId}:{})};
  const reconciliation={mode:'tiktok_name_absence',anchor,found,checkedAt:new Date().toISOString()};
  if(found.length)await store.reconcile(launch,key,state,{...state,status:'unknown',result:{...receipt,reconciliation},error:`TikTok has a ${level} named "${name}" (${found.join(', ')}). It is not attached to this attempt automatically: inspect it, then remove it or close this launch. No mutation was made.`});
  else await store.reconcile(launch,key,state,{...state,status:'blocked',result:{...receipt,applied:false,outcome:'rejected',reconciliation},error:`TikTok has no ${level} named "${name}"${group?' in its campaign':''}: this attempt created nothing. Retry the step or revise the launch.`});
  return store.read(launch.id);
}
async function reconcileGoogle(launch:Launch,target:Launch['plan']['targets'][number],step:Launch['plan']['targets'][number]['steps'][number],key:string,state:Launch['steps'][string]|undefined,store:LaunchStore,call:ExecuteTool){
  if(!store.reconcile)throw new Error('Receipt reconciliation is not configured.');
  const receipt=state?.result as Record<string,any>|undefined;
  if(!state||!(state.status==='unknown'||interrupted(state))||receipt?.applied===true)throw new Error('Only an uncertain Google Ads step without an acknowledged receipt can be reconciled. No mutation was made.');
  const settled=Date.parse(state.settledAt??(state.status==='running'?new Date(Date.parse(state.startedAt!)+INTERRUPTED_AFTER_MS).toISOString():launch.updatedAt)??'');
  if(!Number.isFinite(settled)||Date.now()-settled<10*60_000)throw new Error('This Google Ads attempt is too recent to prove it was not applied. Reconcile it again after ten minutes. No mutation was made.');
  const results=Object.fromEntries(target.steps.filter(s=>launch.steps[stepKey(target,s)]?.status==='succeeded').map(s=>[s.id,launch.steps[stepKey(target,s)].result]));
  const args=resolveArguments(step,target,launch.plan,results);
  const customerId=String(args.customerId??target.accountId).replace(/-/g,'');
  const ops=(Array.isArray(args.operations)?args.operations:[]) as {kind?:string;create?:Record<string,any>}[];
  const campaign=ops.find(o=>o.kind==='campaignOperation'&&typeof o.create?.name==='string')?.create;
  const group=ops.find(o=>o.kind==='adGroupOperation'&&typeof o.create?.name==='string'&&/^customers\/\d+\/campaigns\/\d+$/.test(String(o.create?.campaign)))?.create;
  let query:string,anchor:Record<string,string>;
  if(campaign){
    anchor={level:'campaign',name:campaign.name};
    query=`SELECT campaign.resource_name, campaign.status FROM campaign WHERE campaign.name = ${gaqlText(campaign.name)} AND campaign.status != 'REMOVED'`;
  }else if(group){
    anchor={level:'ad_group',name:group.name,campaign:group.campaign};
    query=`SELECT ad_group.resource_name, ad_group.status FROM ad_group WHERE ad_group.name = ${gaqlText(group.name)} AND ad_group.campaign = ${gaqlText(group.campaign)} AND ad_group.status != 'REMOVED'`;
  }else throw new Error('This Google Ads step creates no named campaign or ad group, so its outcome cannot be proven from the account. Inspect the account and keep this step unresolved; no mutation was made.');
  const read=nativePayload(await call('google_ads_run_gaql',{customerId,query}));
  if(!Array.isArray(read.data))throw new Error('Google Ads returned no rows to compare. The step stays unresolved; no mutation was made.');
  const found=(read.data as Record<string,any>[]).map(r=>String((anchor.level==='campaign'?r.campaign:r.adGroup)?.resourceName??'')).filter(Boolean);
  const checkedAt=new Date().toISOString(),reconciliation={mode:'google_name_absence',anchor,found,checkedAt};
  if(found.length){
    await store.reconcile(launch,key,state,{...state,status:'unknown',result:{...receipt,reconciliation},error:`Google Ads has a live ${anchor.level==='campaign'?'campaign':'ad group'} named "${anchor.name}" (${found.join(', ')}). It is not attached to this attempt automatically: inspect it, then remove it or close this launch. No mutation was made.`});
  }else{
    await store.reconcile(launch,key,state,{...state,status:'blocked',result:{...receipt,applied:false,outcome:'rejected',reconciliation},error:`Google Ads has no live ${anchor.level==='campaign'?'campaign':'ad group'} named "${anchor.name}", and its mutate is atomic: this attempt created nothing. Revise or close this launch.`});
  }
  return store.read(launch.id);
}
