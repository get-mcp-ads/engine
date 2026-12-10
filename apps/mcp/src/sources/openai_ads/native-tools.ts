import { z } from 'zod';
import { OpenAIAdsClient, OpenAIAdsError, OPENAI_ADS_OPERATIONS, OPENAI_ADS_DEFINITIONS, adsOperationShape, adsHash, adsBulkBody,adsBulkJobId,adsBulkResultsQuery,openaiAdsComparable,OPENAI_ADS_TARGET_STRATEGIES,type AdsOperation } from '@get-mcp-ads/db/openai-ads';
import type { OpenAIAdsMutations } from '@get-mcp-ads/db/openai-ads-mutations';
import { imageDimensions } from '../../launcher/media-dimensions';
import { AUDIENCE_DOCS, AUDIENCE_MAX_MEMBERS, registerOpenAIAudienceWrites } from './audiences';
import type { ToolShape } from '../../registry';
import type { OpenAIAdsConfig } from './tools';
export type AdsCollector = { tool(name:string,description:string,shape:ToolShape,handler:(args:Record<string,unknown>)=>Promise<unknown>):void };
const account = z.string().regex(/^adacct_[A-Za-z0-9_-]{1,128}$/).describe('Exact verified and selected ChatGPT Ads account ID; the token is scoped to this account.');
const approval = { requestId:z.string().guid().describe('Stable UUID for this exact logical change. Reuse to retrieve its receipt; never replace after an uncertain outcome.'), confirm:z.boolean().default(false).describe('False returns a saved preview. True applies only the exact preview explicitly approved by the person.'), confirmationToken:z.string().guid().optional().describe('Exact saved preview token returned for these arguments, account, actor and workspace.') };
const ok = (v:unknown) => ({content:[{type:'text' as const,text:JSON.stringify(v)}]});
export function adsToolError(error:unknown) {
  if(error instanceof z.ZodError)return {...ok({error:{code:'INVALID_INPUT',fields:error.issues.map(i=>({path:i.path.join('.'),code:i.code})),retryable:false},applied:false,outcome:'rejected'}),isError:true};
  if(!(error instanceof OpenAIAdsError))throw error;
  if(error.status===429){
    const wait=Number(error.retryAfter),retryAt=new Date(Date.now()+Math.min(600,Math.max(10,Number.isFinite(wait)?wait:30))*1000).toISOString();
    return {...ok({error:{code:error.code,message:`${error.message} Nothing was created or changed.`,status:429,requestId:error.requestId??null,retryable:true},applied:false,outcome:'rate_limited',retryAt,retrySafe:true}),isError:true,_meta:{providerNotApplied:'rate_limited',providerRetryAt:retryAt}};
  }
  return {...ok({error:{code:error.code,message:error.message,status:error.status,...(error.details?{nativeConstraint:error.details}:{}),requestId:error.requestId??null,occurredAtUtc:new Date().toISOString(),retryable:false,recoverable:false,human_action_required:true},applied:false,outcome:error.status>=400&&error.status<500?'rejected':'unknown'}),isError:true};
}
function mutations(config:OpenAIAdsConfig):OpenAIAdsMutations {
  if(!config.mutations)throw new OpenAIAdsError(503,'DURABLE_WRITES_UNAVAILABLE','Durable mutation storage is required before ChatGPT Ads writes.');
  return config.mutations;
}
function entity(op:AdsOperation,args:Record<string,any>) {
  const match=op.path.match(/^\/(campaigns|ad_groups|ads)\/(?:\{[^}]+\})/);
  return match?{kind:match[1] as 'campaigns'|'ad_groups'|'ads',id:String(args[{campaigns:'campaign_id',ad_groups:'ad_group_id',ads:'ad_id'}[match[1] as 'campaigns'|'ad_groups'|'ads']])}:null;
}
export function adsEditableSnapshot(value:Record<string,any>) {
  const fields=['id','name','status','description','start_time','end_time','budget','bidding_type','objective','billing_event_type','mode','product_feed_id','business_agent_id','targeting','landing_page_configuration','conversion_event_setting_ids','context_hints','bidding_config','product_set','creative'];
  const state=Object.fromEntries(fields.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]));
  if(state.creative&&typeof state.creative==='object') {
    state.creative={...state.creative};
    if(typeof state.creative.file_id==='string')delete state.creative.image_url;
    if(Array.isArray(state.creative.images))state.creative.images=state.creative.images.map((i:any)=>{if(!i||typeof i!=='object'||typeof i.file_id!=='string')return i;const {image_url:_url,...rest}=i;return rest;});
  }
  return state;
}
type FeedVariantChange = { id:string; title?:string; price?:{amount:number;currency:string}; availability?:{available?:boolean;status?:string} };
type FeedTarget = { productId:string; change:FeedVariantChange };
function feedTargets(args:Record<string,any>):FeedTarget[] {
  const targets=(args.body.products as {id:string;variants:FeedVariantChange[]}[]).flatMap(p=>p.variants.map(change=>({productId:p.id,change})));
  if(targets.length>500||new Set(targets.map(t=>t.change.id)).size!==targets.length)throw new OpenAIAdsError(400,'INVALID_PRODUCT_SELECTION','Update at most 500 distinct variants in one approved request.');
  if(targets.some(t=>t.change.title===undefined&&!t.change.price&&!Object.keys(t.change.availability??{}).length))throw new OpenAIAdsError(400,'EMPTY_PRODUCT_UPDATE','Each variant needs a title, price or availability change.');
  return targets;
}
const unverifiableProducts=():never=>{throw new OpenAIAdsError(409,'PRODUCT_STATE_UNVERIFIABLE','The exact product/variant identities or requested fields could not be read completely. No product update can be approved from this response.');};
function feedPrice(value:unknown):{amount:number;currency:string}|null {
  if(value===null)return null;
  if(typeof value!=='string')return unverifiableProducts();
  const match=/^(\d+)(?:\.(\d+))? ([A-Z]{3})$/.exec(value);
  if(!match)return unverifiableProducts();
  const decimals=new Intl.NumberFormat('en',{style:'currency',currency:match[3]}).resolvedOptions().maximumFractionDigits??2;
  const fraction=match[2]??'';
  if(fraction.slice(decimals).replaceAll('0',''))return unverifiableProducts();
  const amount=Number(BigInt(match[1]+fraction.slice(0,decimals).padEnd(decimals,'0')));
  if(!Number.isSafeInteger(amount))return unverifiableProducts();
  return {amount,currency:match[3]};
}
function feedVariantState(row:Record<string,unknown>,change:FeedVariantChange) {
  const state:Record<string,unknown>={};
  if(change.title!==undefined){if(typeof row.title!=='string'&&row.title!==null)return unverifiableProducts();state.title=row.title;}
  if(change.price)state.price=feedPrice(row.price);
  if(change.availability){
    if(typeof row.availability!=='string'&&row.availability!==null)return unverifiableProducts();
    const availability:Record<string,unknown>={};
    if(change.availability.status!==undefined)availability.status=row.availability;
    if(change.availability.available!==undefined){
      if(row.availability!==null&&!['in_stock','out_of_stock'].includes(row.availability as string))return unverifiableProducts();
      availability.available=row.availability===null?null:row.availability==='in_stock';
    }
    state.availability=availability;
  }
  return state;
}
async function feedProductSnapshot(client:OpenAIAdsClient,id:string,args:Record<string,any>) {
  const targets=feedTargets(args);
  const response=await client.native(id,'openai_ads_get_feed_products',{feed_id:args.feed_id,body:{filters:[{field:'item_id',operator:'in',values:targets.map(t=>t.change.id)}],limit:targets.length}});
  if(Array.isArray(response.data)&&response.has_more===false&&response.data.length<targets.length){
    const found=new Set(response.data.map((r:any)=>r?.item_id));
    const missing=targets.map(t=>t.change.id).filter(v=>!found.has(v));
    throw new OpenAIAdsError(404,'PRODUCT_NOT_IN_FEED',`These products are not in feed ${args.feed_id}: ${missing.slice(0,10).join(', ')}. This tool only updates products already in the feed. Nothing was changed.`);
  }
  if(!Array.isArray(response.data)||response.has_more!==false||response.data.length!==targets.length)return unverifiableProducts();
  const rows=new Map<string,Record<string,unknown>>();
  for(const row of response.data){
    if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.item_id!=='string'||rows.has(row.item_id))return unverifiableProducts();
    rows.set(row.item_id,row);
  }
  return {feedId:args.feed_id,products:targets.map(({productId,change})=>{
    const row=rows.get(change.id);
    if(!row||row.product_id!==productId)return unverifiableProducts();
    return {productId,variantId:change.id,...feedVariantState(row,change)};
  })};
}
async function capture(client:OpenAIAdsClient,id:string,op:AdsOperation,args:Record<string,any>) {
  if(op.name==='openai_ads_update_feed_products')return feedProductSnapshot(client,id,args);
  const target=entity(op,args);
  if(target){
    const current=await client.entity(id,target.kind,target.id),wanted=args.body?.bidding_config?.strategy;
    if(op.name==='openai_ads_update_ad_group'&&(OPENAI_ADS_TARGET_STRATEGIES as readonly string[]).includes(wanted)&&(current.bidding_config as any)?.target_strategy!==wanted)throw new OpenAIAdsError(409,'TARGET_STRATEGY_MISMATCH',`This ad group does not currently use ${wanted}. Only the amount of its existing target can be changed this way; send max_bid_micros to change its strategy.`);
    return adsEditableSnapshot(current);
  }
  if(op.name==='openai_ads_create_ad_group'){
    const parent=await client.entity(id,'campaigns',args.body.campaign_id);
    const bidding=args.body.bidding_config,kind=parent.bidding_type;
    if(kind && bidding.billing_event_type!==(kind==='impressions'?'impression':'click'))throw new OpenAIAdsError(400,'INCOMPATIBLE_BILLING','The group billing event must match its campaign objective.');
    const strategy=bidding.strategy??(bidding.max_bid_micros?'fixed_bid':kind==='clicks'?'maximize_clicks':kind==='conversions'?'maximize_conversions':null);
    if(!strategy||strategy==='maximize_clicks'&&kind!=='clicks'||strategy==='maximize_conversions'&&kind!=='conversions')throw new OpenAIAdsError(400,'INCOMPATIBLE_BIDDING','Choose a strategy compatible with the parent campaign.');
    if(strategy.startsWith('maximize_')&&!(parent.budget as any)?.daily_spend_limit_micros)throw new OpenAIAdsError(400,'AUTOBID_DAILY_BUDGET_REQUIRED','Intelligent bidding (maximize_clicks, maximize_conversions) requires a daily campaign budget.');
    if(args.body.product_set?.product_feed_id!==undefined&&args.body.product_set.product_feed_id!==parent.product_feed_id)throw new OpenAIAdsError(400,'PRODUCT_FEED_MISMATCH','The group product set must use its campaign feed.');
    return adsEditableSnapshot(parent);
  }
  if(op.name==='openai_ads_create_ad'){
    const parent=await client.entity(id,'ad_groups',args.body.ad_group_id);
    if(args.body.creative.type==='product_ad_template'){
      const existing=await client.list(id,'ads',{parentId:args.body.ad_group_id});
      if(existing.data.some(ad=>ad.status!=='archived'&&(ad.creative as any)?.type==='product_ad_template'))throw new OpenAIAdsError(400,'PRODUCT_TEMPLATE_EXISTS','A product group can contain only one non-archived product template.');
    }
    return adsEditableSnapshot(parent);
  }
  if(args.feed_id)return client.native(id,'openai_ads_get_feed_settings',{feed_id:args.feed_id});
  const a=await client.account(id);
  return {id:a.id,currency:a.currency_code,timezone:a.timezone,status:a.status};
}
function contains(actual:any,expected:any):boolean {
  if(Array.isArray(expected))return Array.isArray(actual)&&actual.length===expected.length&&expected.every((v,i)=>contains(actual[i],v));
  if(expected&&typeof expected==='object')return actual&&typeof actual==='object'&&Object.entries(expected).every(([k,v])=>contains(actual[k],v));
  return actual===expected;
}
async function verification(client:OpenAIAdsClient,id:string,op:AdsOperation,args:Record<string,any>,result:any,inventoryRetryMs:readonly number[]=INVENTORY_RETRY_MS) {
  if(op.name==='openai_ads_update_feed_products'){
    const current=await feedProductSnapshot(client,id,args);
    const expected=feedTargets(args).map(({productId,change:{id:variantId,...change}})=>({productId,variantId,...change}));
    return {confirmed:contains(current.products,expected),mode:'native_product_readback',current};
  }
  let target=entity(op,args);
  if(op.idempotentCreate)target={kind:op.path.slice(1) as 'campaigns'|'ad_groups'|'ads',id:result.id};
  if(!target)return {confirmed:null,mode:'provider_receipt'};
  const current=await client.entity(id,target.kind,target.id);
  const body={...(args.body??{})};delete body.campaign_id;delete body.ad_group_id;
  if(op.path.endsWith('/pause'))body.status='paused';
  if(op.path.endsWith('/activate'))body.status='active';
  if(op.path.endsWith('/archive'))body.status='archived';
  const {expected,actual}=openaiAdsComparable(body,current);
  let parentMembershipConfirmed:boolean|null=null;
  const parent=op.name==='openai_ads_create_ad_group'?{kind:'ad_groups' as const,id:args.body.campaign_id}:op.name==='openai_ads_create_ad'?{kind:'ads' as const,id:args.body.ad_group_id}:null;
  if(parent)for(const wait of [0,...inventoryRetryMs]){
    if(wait)await new Promise(r=>setTimeout(r,wait));
    parentMembershipConfirmed=(await client.list(id,parent.kind,{parentId:parent.id})).data.some(o=>o.id===target.id);
    if(parentMembershipConfirmed)break;
  }
  const fieldsConfirmed=current.id===target.id&&contains(actual,expected);
  return {confirmed:fieldsConfirmed&&parentMembershipConfirmed!==false,fieldsConfirmed,mode:'native_readback',current,parentMembershipConfirmed,...(parentMembershipConfirmed===false?{reason:'The provider acknowledged creation but its parent inventory does not contain the entity. Keep the returned ID and investigate; do not create a replacement automatically.'}:{})};
}
const INVENTORY_RETRY_MS=[1500,3000];
export function registerOpenAINative(c:AdsCollector,config:OpenAIAdsConfig,write:boolean) {
  const client=new OpenAIAdsClient(config.accessToken,config);
  for(const op of OPENAI_ADS_OPERATIONS.filter(o=>o.write===write)) {
    const nativeShape=adsOperationShape(op);
    if(op.name==='openai_ads_update_feed_products')nativeShape.body=nativeShape.body.describe('Delta changes to existing products and variants. Product price.amount uses integer minor currency units (7999 = USD 79.99), never campaign micros. Supply at most 500 distinct variants; exact native product_id/item_id and requested fields must be readable before approval.');
    const shape:ToolShape={adAccountId:account,...nativeShape,...(write?approval:{})};
    c.tool(op.name,`${write?'Preview and confirm':'Read'} the native ChatGPT Ads ${op.name.replace('openai_ads_','').replaceAll('_',' ')} contract. ${write?'Saved approval, stable requestId and exact native state are required. Creates are always paused; activation is separately gated. No automatic write retry. Budgets and bids use integer account-currency micros. ':''}Use openai_ads_get_write_schema for nested fields and native eligibility.`,shape,async raw=>{
      try {
        const args=z.object(shape).strict().parse(raw) as Record<string,any>;
        const {adAccountId,requestId,confirm,confirmationToken,...native}=args;
        if(!write)return ok(await client.native(adAccountId,op.name,native));
        client.validateMutation(adAccountId,op,native);
        const result=await mutations(config).run(adAccountId,op.name,requestId,native,confirm,confirmationToken,()=>capture(client,adAccountId,op,native),()=>client.native(adAccountId,op.name,native,requestId),r=>verification(client,adAccountId,op,native,r,config.inventoryRetryMs));
        return ok(result);
      }catch(error){return adsToolError(error);}
    });
  }
  if(!write) {
    c.tool('openai_ads_get_bulk_job','Read one limited-preview native bulk job. Only completed/partially_failed/failed are terminal. A completed job still requires every operation result and native entity readback.',{adAccountId:account,jobId:adsBulkJobId},async raw=>{try{const a=z.object({adAccountId:account,jobId:adsBulkJobId}).strict().parse(raw);return ok(await client.bulkJob(a.adAccountId,a.jobId));}catch(e){return adsToolError(e);}});
    c.tool('openai_ads_get_bulk_job_operations','Read one page of native bulk outcomes (created/updated/validated/failed/skipped). Follow the last operation_id as after only when has_more. Partial failure never rolls back earlier operations; do not resubmit an uncertain job.',{adAccountId:account,jobId:adsBulkJobId,query:adsBulkResultsQuery},async raw=>{try{const a=z.object({adAccountId:account,jobId:adsBulkJobId,query:adsBulkResultsQuery}).strict().parse(raw);return ok(await client.bulkResults(a.adAccountId,a.jobId,a.query));}catch(e){return adsToolError(e);}});
    c.tool('openai_ads_get_write_schema','Read pinned official native request definitions, paths and parameters. Lists actual supported operations and exclusions; schema support does not imply account eligibility.',{adAccountId:account,toolName:z.string().startsWith('openai_ads_').optional()},async a=>{
      client.scope(String(a.adAccountId));
      const ops=OPENAI_ADS_OPERATIONS.filter(o=>!a.toolName||o.name===a.toolName);
      return ok({operations:ops,definitions:OPENAI_ADS_DEFINITIONS,uploads:{binaryTool:'openai_ads_upload_image',urlTool:'openai_ads_upload_image_url',types:['PNG','JPEG','WebP'],minimumDimensions:'none documented; OpenAI validates',maxBytes:5242880},costTargets:{since:'2026-11',clicks:'fixed_bid max_bid_micros reads back as bidding_config.target_strategy target_cpc with target_micros, an average cost per click that actual costs may exceed',conversions:'fixed_bid max_bid_micros reads back as target_strategy target_cpa with target_micros, an average cost per conversion of that amount',impressions:'fixed_bid is unchanged',maximize:'unchanged',retirement:'Max Bid and Max CPC retire on 2027-01-01'},campaigns:{objectives:['impressions','clicks','conversions'],modes:['standard','product_feed','business_agent'],strategies:['fixed_bid','maximize_clicks','maximize_conversions'],budgets:['daily','lifetime'],creativeTypes:['chat_card','product_ad_template'],businessAgentPrerequisite:'Existing native business_agent_id; no provisioning endpoint is documented.'},bulk:{submit:'openai_ads_submit_bulk_job',status:'openai_ads_get_bulk_job',results:'openai_ads_get_bulk_job_operations',source:'https://developers.openai.com/ads/bulk-api',availability:'Limited preview, enabled per account; absent from downloadable OpenAPI.',input:'Independent strict documented schema. Describe the submit tool; do not substitute single-resource bodies.',types:['campaign.create','campaign.update','ad_group.create','ad_group.update','ad.create','ad.update'],maxOperations:1000,maxBytes:16777216},audiences:{create:'openai_ads_create_custom_audience',addMembers:'openai_ads_add_custom_audience_members',read:'openai_ads_get_custom_audience',operation:'openai_ads_get_audience_operation',identifiers:['email','phone (E.164)','email_sha256','phone_number_sha256'],hashing:'Normalized and SHA-256 hashed by Get MCP Ads before any request; raw identifiers are never sent, saved or returned.',maxMembersPerCall:AUDIENCE_MAX_MEMBERS,source:AUDIENCE_DOCS},exclusions:['API key provisioning','Billing and global account administration','Partner account creation and ownership','Raw customer identifiers, GAID, and audience removal, replacement or merge','Lead-sync webhooks','SFTP credential provisioning'],source:'https://developers.openai.com/ads/openapi.json',nativeEligibilityRequired:true});
    });
    c.tool('openai_ads_get_write_context','Read the selected account, conversion goals and feed inventory before a campaign proposal. Describes native campaign/bid combinations and missing prerequisites without granting eligibility or creating data.',{adAccountId:account},async a=>{
      try{
        const id=String(a.adAccountId);const advertiser=await client.account(id);
        const goals=await client.native(id,'openai_ads_get_conversion_settings',{query:{limit:500}});
        const feeds=await client.native(id,'openai_ads_get_feeds',{query:{limit:500,include:['product_count']}});
        return ok({account:advertiser,conversionSettings:goals,feeds,combinations:[{objective:'impressions',billing:'impression',strategy:'fixed_bid',budgets:['daily','lifetime']},{objective:'clicks',billing:'click',strategy:'fixed_bid',budgets:['daily','lifetime']},{objective:'clicks',billing:'click',strategy:'maximize_clicks',budgets:['daily']},{objective:'conversions',billing:'click',strategy:'fixed_bid',budgets:['daily','lifetime']},{objective:'conversions',billing:'click',strategy:'maximize_conversions',budgets:['daily']}],bidding:{intelligent:'maximize_clicks and maximize_conversions are what Ads Manager now calls intelligent bidding: omit max_bid_micros.',targets:'On click and conversion ad groups, max_bid_micros sent with fixed_bid (or no strategy) is read back as target_cpc or target_cpa on eligible accounts: an average cost per click or per conversion that actual costs can exceed or undercut. Impression groups keep a fixed bid. To change an existing target amount, update the ad group with its click billing_event_type, its existing strategy and target_micros, without max_bid_micros.',retirement:'Max Bid and Max CPC retire on 1 January 2027: remaining fixed click and conversion bids become target_cpc and target_cpa. Choose targets from recent actual CPC or CPA; restrictive targets or weak conversion signals reduce delivery.'},requirements:{conversions:'Exactly one active standard conversion setting owned by this advertiser.',productFeed:'An owned ingested feed and matching eligible products. One product_ad_template per group.',businessAgent:'An existing account-owned business_agent_id. No provisioning or listing endpoint is in the documented API.'},eligibility:'Native validation is authoritative; an empty inventory is a missing prerequisite, not successful creation.'});
      }catch(e){return adsToolError(e);}
    });
    c.tool('openai_ads_get_mutation','Read a durable approval or mutation receipt for the selected account, actor, workspace and connection. UNKNOWN or APPLYING must never be resubmitted.',{adAccountId:account,mutationId:z.string().guid()},async a=>{
      try{client.scope(String(a.adAccountId));return ok(await mutations(config).status(String(a.adAccountId),String(a.mutationId)));}catch(e){return adsToolError(e);}
    });
    return;
  }
  const bulkShape={adAccountId:account,body:adsBulkBody.describe('Documented Bulk API body. Defaults validate_only=true. Bulk inputs differ from single-resource bodies; parents refer to create keys in this job. Creation is always paused.'),...approval};
  c.tool('openai_ads_submit_bulk_job','Preview and confirm one limited-preview bulk job with up to 1000 operations. Saved approval and stable request/operation keys are required. Defaults to native validation-only; acceptance is not operation completion. Read job status and every outcome, then reconcile native entities. No automatic write retry.',bulkShape,async raw=>{
    try{
      const a=z.object(bulkShape).strict().parse(raw);client.validateBulk(a.adAccountId,a.body);
      const receipt=await mutations(config).run(a.adAccountId,'openai_ads_submit_bulk_job',a.requestId,a.body,a.confirm,a.confirmationToken,async()=>{
        const advertiser=await client.account(a.adAccountId),targets=[];
        for(const op of a.body.operations)if('target_resource_id' in op)targets.push(adsEditableSnapshot(await client.entity(a.adAccountId,{campaign:'campaigns',ad_group:'ad_groups',ad:'ads'}[op.type.split('.')[0]] as 'campaigns'|'ad_groups'|'ads',op.target_resource_id)));
        return {account:{id:advertiser.id,currency:advertiser.currency_code,timezone:advertiser.timezone},targets};
      },()=>client.submitBulk(a.adAccountId,a.body,a.requestId),async r=>({confirmed:null,mode:'asynchronous_job_receipt',job:await client.bulkJob(a.adAccountId,adsBulkJobId.parse(r.id)),nextAction:'Read every operation outcome and its native resource; job acceptance does not confirm advertising changes.'}));
      return ok({...receipt,...(receipt.applied?{jobAccepted:true,operationsVerified:false}:{}),nativeValidateOnly:a.body.validate_only});
    }catch(e){return adsToolError(e);}
  });
  const shape={adAccountId:account,bytesBase64:z.string().min(4).max(6_990_508).describe('Actual supplied image bytes, base64 encoded; never transcribe bytes from a screenshot.'),mimeType:z.enum(['image/png','image/jpeg','image/webp']).describe('Verified MIME type of these image bytes.'),filename:z.string().regex(/^[A-Za-z0-9_.-]{1,160}$/).describe('Stable plain image filename without a path; keep it unchanged for this request.'),...approval};
  c.tool('openai_ads_upload_image','Upload verified PNG/JPEG/WebP bytes to the selected ChatGPT Ads account after saved preview and confirmation. OpenAI checks size; at most 5 MiB. Returns native file_id for a chat_card. Never changes the account favicon.',shape,async raw=>{
    try {
      const a=z.object(shape).strict().parse(raw);
      const bytes=Uint8Array.from(atob(a.bytesBase64),v=>v.charCodeAt(0));
      const d=imageDimensions(bytes,a.mimeType);
      if(!d||bytes.byteLength>5*1024*1024)throw new OpenAIAdsError(400,'INVALID_IMAGE','Use a valid PNG, JPEG or WebP of at most 5 MiB.');
      client.scope(a.adAccountId);
      if(!config.writesEnabled)throw new OpenAIAdsError(403,'WRITES_DISABLED','ChatGPT Ads image uploads are disabled.');
      const digest=await crypto.subtle.digest('SHA-256',bytes),summary={sha256:[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join(''),byteLength:bytes.byteLength,mimeType:a.mimeType,filename:a.filename,dimensions:d};
      return ok(await mutations(config).run(a.adAccountId,'openai_ads_upload_image',a.requestId,summary,a.confirm,a.confirmationToken,async()=>{const acc=await client.account(a.adAccountId);return {id:acc.id,currency:acc.currency_code,timezone:acc.timezone};},()=>client.uploadImage(a.adAccountId,bytes,a.mimeType,a.filename),async r=>({confirmed:typeof r.file_id==='string',mode:'native_upload_receipt'})));
    }catch(e){return adsToolError(e);}
  });
  const urlShape={adAccountId:account,imageUrl:z.string().url().startsWith('https://').max(4000).describe('Exact public PNG/JPEG/WebP image URL approved by the person. OpenAI downloads and validates the image; use binary upload for frozen bytes.'),...approval};
  c.tool('openai_ads_upload_image_url','Import a public HTTPS image through the documented JSON upload endpoint after saved preview and confirmation. Returns native file_id. The native provider validates the image; account branding is untouched.',urlShape,async raw=>{
    try{
      const a=z.object(urlShape).strict().parse(raw);client.scope(a.adAccountId);
      if(!config.writesEnabled)throw new OpenAIAdsError(403,'WRITES_DISABLED','ChatGPT Ads uploads are disabled.');
      return ok(await mutations(config).run(a.adAccountId,'openai_ads_upload_image_url',a.requestId,{imageUrl:a.imageUrl},a.confirm,a.confirmationToken,async()=>{const acc=await client.account(a.adAccountId);return {id:acc.id,currency:acc.currency_code,timezone:acc.timezone};},()=>client.uploadImageUrl(a.adAccountId,a.imageUrl),async r=>({confirmed:typeof r.file_id==='string',mode:'native_upload_receipt'})));
    }catch(e){return adsToolError(e);}
  });
  registerOpenAIAudienceWrites(c,config,client,()=>mutations(config),adsToolError);
  const levels=[['campaign','campaigns','campaignId','campaign_id'],['ad_group','ad_groups','adGroupId','ad_group_id'],['ad','ads','adId','ad_id']] as const;
  const simple=(tool:string,opName:string|((a:Record<string,any>)=>string),kind:"campaigns"|"ad_groups"|"ads",param:string,path:string,extra:Record<string,z.ZodTypeAny>,describe:string,plan:(a:Record<string,any>,current:Record<string,any>)=>{body?:Record<string,unknown>;unchanged?:string;change:Record<string,unknown>})=>{
    const opOf=(a:Record<string,any>)=>OPENAI_ADS_OPERATIONS.find(o=>o.name===(typeof opName==='string'?opName:opName(a)))!;
    const shape={adAccountId:account,[param]:z.string().min(1).max(200).describe(`Native ${kind.replace(/s$/,'').replace('_',' ')} ID in the selected account.`),...extra,confirm:z.boolean().default(false).describe('False returns a saved preview. True applies exactly that preview.')};
    c.tool(tool,describe,shape,async raw=>{
      try{
        const a=z.object(shape).strict().parse(raw) as Record<string,any>;
        const current=adsEditableSnapshot(await client.entity(a.adAccountId,kind,a[param]));
        const p=plan(a,current),op=opOf(a);
        if(p.unchanged)return ok({applied:false,unchanged:true,action:tool,change:{target:a[param],...p.change},message:`${p.unchanged} Nothing was sent.`});
        const native={[path]:a[param],...(p.body?{body:p.body}:{})};
        client.validateMutation(a.adAccountId,op,native);
        const h=await adsHash({account:a.adAccountId,tool,current,...a,confirm:undefined});
        const requestId=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-${(8|parseInt(h[16],16)&3).toString(16)}${h.slice(17,20)}-${h.slice(20,32)}`;
        const run=(confirm:boolean,token?:string)=>mutations(config).run(a.adAccountId,op.name,requestId,native,confirm,token,()=>capture(client,a.adAccountId,op,native),()=>client.native(a.adAccountId,op.name,native,requestId),r=>verification(client,a.adAccountId,op,native,r,config.inventoryRetryMs));
        const saved=await run(false) as Record<string,any>;
        return ok(a.confirm?{...await run(true,saved.confirmationToken),action:tool,summary:{target:a[param],...p.change}}:{...saved,action:tool,summary:{target:a[param],...p.change}});
      }catch(e){return adsToolError(e);}
    });
  };
  for(const [level,kind,param,path] of levels){
    const label=level.replace('_',' ');
    simple(`openai_ads_rename_${level}`,`openai_ads_update_${level}`,kind,param,path,{name:z.string().trim().min(3).max(1000).describe('New name, 3 to 1,000 characters. This is the only thing the call changes.')},`Rename one ChatGPT Ads ${label}. The name is the only thing that changes. Previews by default.`,
      (a,current)=>({body:{name:a.name},change:{currentName:current.name??null,newName:a.name},...(current.name===a.name?{unchanged:'The entity already has this name.'}:{})}));
    simple(`openai_ads_update_${level}_status`,a=>`openai_ads_${a.status==='active'?'activate':'pause'}_${level}`,kind,param,path,{status:z.enum(['paused','active']).describe('paused or active. Only the status changes.')},`Pause or reactivate one ChatGPT Ads ${label}. Previews by default and shows the current status.`,
      (a,current)=>({change:{currentStatus:current.status??null,newStatus:a.status},...(current.status===a.status?{unchanged:`The ${label} is already ${a.status}.`}:{})}));
  }
  simple('openai_ads_update_campaign_budget','openai_ads_update_campaign','campaigns','campaignId','campaign_id',{dailyBudget:z.number().positive().max(10_000_000).optional().describe('New daily budget in the account currency (major units), for a campaign with a daily budget.'),lifetimeBudget:z.number().positive().max(100_000_000).optional().describe('New lifetime budget in the account currency (major units), for a campaign with a lifetime budget.')},'Change the daily or lifetime budget of one ChatGPT Ads campaign, in the account currency. The budget is the only thing that changes. Previews by default and shows the current budget.',
    (a,current)=>{
      const budget=(current.budget??{}) as Record<string,unknown>;
      if((a.dailyBudget==null)===(a.lifetimeBudget==null))throw new OpenAIAdsError(400,'BUDGET_REQUIRED','Give exactly one of dailyBudget or lifetimeBudget.');
      const field=a.dailyBudget!=null?'daily_spend_limit_micros':'lifetime_spend_limit_micros',other=field==='daily_spend_limit_micros'?'lifetime_spend_limit_micros':'daily_spend_limit_micros';
      if(budget[field]==null&&budget[other]!=null)throw new OpenAIAdsError(400,'BUDGET_KIND_MISMATCH',`This campaign has a ${other.startsWith('daily')?'daily':'lifetime'} budget: set ${other.startsWith('daily')?'dailyBudget':'lifetimeBudget'} instead. Nothing was changed.`);
      const micros=Math.round((a.dailyBudget??a.lifetimeBudget)*1_000_000),before=typeof budget[field]==='number'?(budget[field] as number)/1_000_000:null;
      return {body:{budget:{[field]:micros}},change:{budgetKind:field.startsWith('daily')?'daily':'lifetime',currentBudget:before,newBudget:micros/1_000_000},...(budget[field]===micros?{unchanged:'The campaign already has this budget.'}:{})};
    });
}
export const registerOpenAIAdsWrites=(c:AdsCollector,config:OpenAIAdsConfig)=>registerOpenAINative(c,config,true);
