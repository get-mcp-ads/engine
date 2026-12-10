import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIAdsClient, OPENAI_ADS_OPERATIONS, adsOperationShape,adsBulkBody,openaiAdsComparable } from '@get-mcp-ads/db/openai-ads';
import { OpenAIAdsMutations, type AdsMutationStore, type AdsMutationScope, type AdsMutationRow } from '@get-mcp-ads/db/openai-ads-mutations';
import { z } from 'zod';
import { collect, writeToolNames } from '../src/registry';
import { registerOpenAIAdsWrites, adsEditableSnapshot } from '../src/sources/openai_ads/native-tools';
import { planSchema } from '../src/launcher/schema';
import { validatePlan } from '../src/launcher/policy';
import { launchContract } from '../src/launcher/contract';
const id='adacct_test',scope:AdsMutationScope={orgId:'org',connectionId:'connection',actor:'user',grantHash:'grant',workspaceId:'workspace'};
const campaign={name:'Paused acceptance campaign',status:'paused',budget:{lifetime_spend_limit_micros:1000000},bidding_type:'impressions'};
function fixture() {
 const rows=new Map<string,AdsMutationRow>(),requests:any[]=[],entities=new Map<string,any>();let timeout=false;
 const store:AdsMutationStore={
  async preview(s,i){const key=JSON.stringify(s)+i.requestId;let r=rows.get(key);if(!r){r={...i,id:crypto.randomUUID(),state:'PREVIEW',expiresAt:new Date(Date.now()+1800000).toISOString()};rows.set(key,r);}return r;},
  async read(s,id){return [...rows.entries()].find(([k,r])=>k.startsWith(JSON.stringify(s))&&r.id===id)?.[1]??null;},
  async claim(s,id){const r=await this.read(s,id);if(!r||r.state!=='PREVIEW')return false;r.state='APPLYING';return true;},
  async finish(s,id,state,result){const r=await this.read(s,id);if(!r||r.state!=='APPLYING')throw new Error('Store failed');r.state=state;r.result=result;},
 };
 const fetcher=vi.fn(async(url:any,init:any)=>{
  const path=new URL(url).pathname.replace('/v1','');requests.push({path,...init});
  if(init.method==='GET')return new Response(JSON.stringify(path==='/ad_account'?{id,name:'Test',currency_code:'EUR',timezone:'Europe/Paris',status:'active'}:entities.get(path)??{}));
  const body=init.body?JSON.parse(init.body):{};const data={...body,id:'cmpn_123'};entities.set('/campaigns/cmpn_123',data);
  if(timeout)throw new Error('Response lost after creation');return new Response(JSON.stringify(data));
 });
 const mutations=new OpenAIAdsMutations({scope,store,authorize:async(accountId)=>{if(accountId!==id)throw new Error('Wrong account');}});
 const config={accessToken:'synthetic-ads-management-key',verifiedAccountId:id,allowedAccountIds:[id],writesEnabled:true,activationEnabled:false,fetch:fetcher,mutations,inventoryRetryMs:[] as number[]};
 const tools:any[]=[];registerOpenAIAdsWrites({tool:(name,description,shape,handler)=>tools.push({name,shape,handler})},config);
 return {config,rows,requests,entities,store,fetcher,setTimeout:()=>{timeout=true;},raw:async(name:string,args:any)=>tools.find(t=>t.name===name).handler({adAccountId:id,...args}),call:async(name:string,args:any)=>JSON.parse((await tools.find(t=>t.name===name).handler({adAccountId:id,...args})).content[0].text)};
}
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
describe('ChatGPT Ads native writes and durable approvals',()=>{
 it('constructs every pinned schema and separates reads and writes',()=>{
  for(const op of OPENAI_ADS_OPERATIONS)expect(()=>z.object(adsOperationShape(op))).not.toThrow();
  expect(collect('openai_ads',fixture().config).length).toBeGreaterThan(8);
  expect(writeToolNames('openai_ads')).toContain('openai_ads_create_campaign');
  expect(writeToolNames('openai_ads')).not.toContain('openai_ads_get_conversion_insights');
 });
 it('previews without POST and binds approval, money and idempotency to exact input',async()=>{
  const f=fixture(),requestId=crypto.randomUUID(),p=await f.call('openai_ads_create_campaign',{requestId,body:campaign});
  expect(p).toMatchObject({applied:false,change:{body:campaign},state:'PREVIEW'});expect(f.requests.every(r=>r.method==='GET')).toBe(true);
  const args={requestId,body:campaign,confirm:true,confirmationToken:p.confirmationToken},result=await f.call('openai_ads_create_campaign',args);
  expect(result).toMatchObject({applied:true,result:{id:'cmpn_123',status:'paused'},verification:{confirmed:true}});
  expect(f.requests.filter(r=>r.method==='POST')).toHaveLength(1);expect(f.requests.find(r=>r.method==='POST').headers['Idempotency-Key']).toBe(requestId);
  expect((await f.call('openai_ads_create_campaign',args)).replayedReceipt).toBe(true);expect(f.requests.filter(r=>r.method==='POST')).toHaveLength(1);
 });
 it('rejects missing or changed approval and concurrent double application',async()=>{
  const f=fixture(),requestId=crypto.randomUUID();
  expect((await f.call('openai_ads_create_campaign',{requestId,body:campaign,confirm:true})).error.code).toBe('CONFIRMATION_REQUIRED');
  const p=await f.call('openai_ads_create_campaign',{requestId,body:campaign});
  expect((await f.call('openai_ads_create_campaign',{requestId,body:{...campaign,name:'Changed'},confirm:true,confirmationToken:p.confirmationToken})).error.code).toBe('PREVIEW_CHANGED');
  await Promise.all([1,2].map(()=>f.call('openai_ads_create_campaign',{requestId,body:campaign,confirm:true,confirmationToken:p.confirmationToken})));
  expect(f.requests.filter(r=>r.method==='POST')).toHaveLength(1);
 });
 it('rejects a stale provider snapshot before POST',async()=>{
  const f=fixture();f.entities.set('/campaigns/cmpn_123',{id:'cmpn_123',...campaign});
  const args={requestId:crypto.randomUUID(),campaign_id:'cmpn_123',body:{name:'Reviewed rename'}},p=await f.call('openai_ads_update_campaign',args);
  f.entities.get('/campaigns/cmpn_123').name='Changed by another operator';
  expect((await f.call('openai_ads_update_campaign',{...args,confirm:true,confirmationToken:p.confirmationToken})).error.code).toBe('STALE_PREVIEW');
  expect(f.requests.filter(r=>r.method==='POST')).toHaveLength(0);
 });
 it('binds product approval to the exact variant fields and blocks a concurrent price edit',async()=>{
  const f=fixture();let price='89.00 USD';
  f.config.fetch=vi.fn(async()=>new Response(JSON.stringify({data:[{product_id:'SKU-001',item_id:'SKU-001',title:'Shoe',price,availability:'in_stock'}],has_more:false})));
  const args={feed_id:'fd_owned',requestId:crypto.randomUUID(),body:{products:[{id:'SKU-001',variants:[{id:'SKU-001',price:{amount:7999,currency:'USD'}}]}]}};
  const preview=await f.call('openai_ads_update_feed_products',args);
  expect(preview.before).toEqual({feedId:'fd_owned',products:[{productId:'SKU-001',variantId:'SKU-001',price:{amount:8900,currency:'USD'}}]});
  expect(JSON.parse(f.config.fetch.mock.calls[0][1].body)).toEqual({filters:[{field:'item_id',operator:'in',values:['SKU-001']}],limit:1});
  price='99.00 USD';
  expect((await f.call('openai_ads_update_feed_products',{...args,confirm:true,confirmationToken:preview.confirmationToken})).error.code).toBe('STALE_PREVIEW');
  expect(f.config.fetch.mock.calls.every(([url,init])=>init.method==='POST'&&new URL(url).pathname.endsWith('/products/query'))).toBe(true);
 });
 it('reconciles asynchronous product changes by native reads without repeating the PATCH',async()=>{
  const f=fixture();let propagated=false;
  f.config.fetch=vi.fn(async(_url:any,init:any)=>new Response(JSON.stringify(init.method==='PATCH'?{id:'fd_owned',accepted:true}:{data:[{product_id:'group-1',item_id:'variant-1',title:propagated?'Approved title':'Old title',price:propagated?'79.99 USD':'89.00 USD',availability:propagated?'out_of_stock':'in_stock'}],has_more:false})));
  const args={feed_id:'fd_owned',requestId:crypto.randomUUID(),body:{products:[{id:'group-1',variants:[{id:'variant-1',title:'Approved title',price:{amount:7999,currency:'USD'},availability:{available:false,status:'out_of_stock'}}]}]}};
  const preview=await f.call('openai_ads_update_feed_products',args),confirmed={...args,confirm:true,confirmationToken:preview.confirmationToken};
  expect(await f.call('openai_ads_update_feed_products',confirmed)).toMatchObject({applied:true,verification:{confirmed:false,mode:'native_product_readback'},reconciliationRequired:true});
  propagated=true;
  expect(await f.call('openai_ads_update_feed_products',confirmed)).toMatchObject({applied:true,replayedReceipt:true,verification:{confirmed:true},reconciliationRequired:false});
  expect(f.config.fetch.mock.calls.filter(([,init])=>init.method==='PATCH')).toHaveLength(1);
 });
 it.each([
  {data:[{product_id:'other-group',item_id:'variant-1',price:'89.00 USD'}],has_more:false},
  {data:[{product_id:'group-1',item_id:'variant-1',price:'89.00 USD'}],has_more:true},
  {data:[{product_id:'group-1',item_id:'variant-1'}],has_more:false},
 ])('refuses product updates when the exact native state cannot be established (%j)',async body=>{
  const f=fixture();f.config.fetch=vi.fn(async()=>new Response(JSON.stringify(body)));
  const args={feed_id:'fd_owned',requestId:crypto.randomUUID(),body:{products:[{id:'group-1',variants:[{id:'variant-1',price:{amount:7999,currency:'USD'}}]}]}};
  expect((await f.call('openai_ads_update_feed_products',args)).error.code).toBe('PRODUCT_STATE_UNVERIFIABLE');
  expect(f.rows.size).toBe(0);expect(f.config.fetch.mock.calls.filter(([,init])=>init.method==='PATCH')).toHaveLength(0);
 });
 it.each([['7999 JPY',7999,'JPY'],['7.999 KWD',7999,'KWD']])('normalizes native product price %s using that currency’s minor units',async(price,amount,currency)=>{
  const f=fixture();f.config.fetch=vi.fn(async()=>new Response(JSON.stringify({data:[{product_id:'SKU',item_id:'SKU',price}],has_more:false})));
  const args={feed_id:'fd_owned',requestId:crypto.randomUUID(),body:{products:[{id:'SKU',variants:[{id:'SKU',price:{amount,currency}}]}]}};
  expect((await f.call('openai_ads_update_feed_products',args)).before.products[0].price).toEqual({amount,currency});
 });
 it('never replays a creation with an unknown outcome',async()=>{
  const f=fixture(),requestId=crypto.randomUUID(),p=await f.call('openai_ads_create_campaign',{requestId,body:campaign});f.setTimeout();
  const args={requestId,body:campaign,confirm:true,confirmationToken:p.confirmationToken};
  expect(await f.call('openai_ads_create_campaign',args)).toMatchObject({applied:false,state:'UNKNOWN',reconciliationRequired:true});
  expect(await f.call('openai_ads_create_campaign',args)).toMatchObject({applied:false,state:'UNKNOWN'});expect(f.requests.filter(r=>r.method==='POST')).toHaveLength(1);
 });
 it.each(['openai_ads_create_campaign','openai_ads_update_campaign','openai_ads_activate_campaign'])('blocks active delivery through %s',async tool=>{
  const f=fixture(),native=tool.includes('create')?{body:{...campaign,status:'active'}}:tool.includes('update')?{campaign_id:'cmpn_123',body:{status:'active'}}:{campaign_id:'cmpn_123'};
  expect((await f.call(tool,{...native,requestId:crypto.randomUUID(),confirm:true})).error.code).toMatch(/PAUSED_CREATION_REQUIRED|ACTIVATION_DISABLED/);expect(f.fetcher).not.toHaveBeenCalled();
 });
 it('rejects another account, path traversal, fractional money and unknown fields before networking',async()=>{
  const f=fixture(),client=new OpenAIAdsClient(f.config.accessToken,f.config);
  await expect(client.native('adacct_other','openai_ads_create_campaign',{body:campaign},crypto.randomUUID())).rejects.toMatchObject({code:'ACCOUNT_NOT_SELECTED'});
  await expect(client.native(id,'openai_ads_update_campaign',{campaign_id:'../../ad_account/activate',body:{name:'Attempt'}})).rejects.toThrow();
  for(const body of [{...campaign,budget:{lifetime_spend_limit_micros:1000000.5}},{...campaign,unknown_activation_field:true}])await expect(client.native(id,'openai_ads_create_campaign',{body},crypto.randomUUID())).rejects.toThrow();
  expect(f.fetcher).not.toHaveBeenCalled();
 });
 it('isolates receipts by actor, grant, workspace and connection',async()=>{
  const f=fixture(),p=await f.call('openai_ads_create_campaign',{requestId:crypto.randomUUID(),body:campaign});
  for(const patch of [{actor:'other'},{workspaceId:'other'},{grantHash:'rotated'},{connectionId:'other'}])expect(await f.store.read({...scope,...patch},p.confirmationToken)).toBeNull();
 });
 it('rejects an invalid image before uploading',async()=>{
  const f=fixture(),r=await f.call('openai_ads_upload_image',{bytesBase64:btoa('not an image'),mimeType:'image/png',filename:'qa.png',requestId:crypto.randomUUID()});
  expect(r.error.code).toBe('INVALID_IMAGE');expect(f.fetcher).not.toHaveBeenCalled();
 });
 it('ignores background review and signed URLs while retaining advertising edits',()=>{
  const first={id:'ad_123',name:'Reviewed',status:'paused',updated_at:1,review_status:'in_review',creative:{file_id:'file_123',title:'Approved title',body:'Copy',image_url:'https://cdn.invalid/file_123?sig=first'}};
  const second={...first,updated_at:2,review_status:'approved',creative:{...first.creative,image_url:'https://cdn.invalid/file_123?sig=rotated'}};
  expect(adsEditableSnapshot(first)).toEqual(adsEditableSnapshot(second));
  expect(adsEditableSnapshot(first)).not.toEqual(adsEditableSnapshot({...second,name:'Another operator changed the name'}));
  expect(adsEditableSnapshot(first)).not.toEqual(adsEditableSnapshot({...second,creative:{...second.creative,file_id:'file_replaced'}}));
 });
 it('keeps a created ad receipt and blocks success when the parent inventory omits it',async()=>{
  const f=fixture();f.config.fetch=vi.fn(async(url:any,init:any)=>{
   const route=new URL(url).pathname;
   const body=route==='/v1/ad_groups/adgrp_parent'?{id:'adgrp_parent',status:'paused'}:route==='/v1/ads'&&init.method==='GET'?{data:[],has_more:false}:route==='/v1/ads'?{...JSON.parse(init.body),id:'ad_123'}:{id:'ad_123',name:'Paused ad',status:'paused',creative:{type:'chat_card',title:'Title',body:'Copy',target_url:'https://example.com/',file_id:'file_123'}};
   return new Response(JSON.stringify(body));
  });
  const args={requestId:crypto.randomUUID(),body:{ad_group_id:'adgrp_parent',name:'Paused ad',status:'paused',creative:{type:'chat_card',title:'Title',body:'Copy',target_url:'https://example.com/',file_id:'file_123'}}};
  const p=await f.call('openai_ads_create_ad',args),result=await f.call('openai_ads_create_ad',{...args,confirm:true,confirmationToken:p.confirmationToken});
  expect(result).toMatchObject({applied:true,result:{id:'ad_123'},verification:{confirmed:false,parentMembershipConfirmed:false}});
  const again=await f.call('openai_ads_create_ad',{...args,confirm:true,confirmationToken:p.confirmationToken});expect(again.replayedReceipt).toBe(true);
  expect(f.config.fetch.mock.calls.filter(([,init])=>init.method==='POST')).toHaveLength(1);
 });
 it('reconciles delayed parent indexing without repeating the acknowledged creation',async()=>{
  const f=fixture();let indexed=false;
  const ad={id:'ad_123',name:'Paused ad',status:'paused',creative:{type:'chat_card',title:'Title',body:'Copy',target_url:'https://example.com/',file_id:'file_123'}};
  f.config.fetch=vi.fn(async(url:any,init:any)=>{
    const route=new URL(url).pathname;
    return new Response(JSON.stringify(route==='/v1/ad_groups/adgrp_parent'?{id:'adgrp_parent',status:'paused'}:route==='/v1/ads'&&init.method==='GET'?{data:indexed?[ad]:[],has_more:false}:ad));
  });
  const args={requestId:crypto.randomUUID(),body:{ad_group_id:'adgrp_parent',name:ad.name,status:ad.status,creative:ad.creative}},preview=await f.call('openai_ads_create_ad',args);
  const confirmed={...args,confirm:true,confirmationToken:preview.confirmationToken};
  expect(await f.call('openai_ads_create_ad',confirmed)).toMatchObject({verification:{confirmed:false},reconciliationRequired:true});
  indexed=true;
  expect(await f.call('openai_ads_create_ad',confirmed)).toMatchObject({replayedReceipt:true,verification:{confirmed:true},originalVerification:{confirmed:false},reconciliationRequired:false});
  expect(f.config.fetch.mock.calls.filter(([,init])=>init.method==='POST')).toHaveLength(1);
 });
 it('supports paused Launcher plans and rejects activation inside creation',()=>{
  const plan=planSchema.parse({title:'ChatGPT campaign',brief:'Paused acceptance',targets:[{id:'openai',platform:'openai_ads',accountId:id,currency:'EUR',formats:['image'],steps:[{id:'campaign',label:'Campaign',tool:'openai_ads_create_campaign',arguments:{requestId:crypto.randomUUID(),body:campaign}}]}]});
  expect(()=>validatePlan(plan)).not.toThrow();plan.targets[0].steps[0].arguments.body={...campaign,status:'active'};expect(()=>validatePlan(plan)).toThrow(/Activation/);
 });
 it('accepts a daily budget, rejects two budgets and requires real conversion/feed prerequisites',async()=>{
  const f=fixture(),client=new OpenAIAdsClient(f.config.accessToken,f.config);
  await expect(client.native(id,'openai_ads_create_campaign',{body:{...campaign,bidding_type:'clicks',budget:{daily_spend_limit_micros:1000000}}},crypto.randomUUID())).resolves.toMatchObject({status:'paused'});
  for(const body of [{...campaign,budget:{daily_spend_limit_micros:1000000,lifetime_spend_limit_micros:1000000}},{...campaign,bidding_type:'conversions'},{...campaign,mode:'product_feed'},{...campaign,mode:'business_agent'}])await expect(client.native(id,'openai_ads_create_campaign',{body},crypto.randomUUID())).rejects.toMatchObject({status:400});
  expect(f.requests.filter(r=>r.method==='POST')).toHaveLength(1);
 });
 it('rejects incompatible AutoBid and template media before submission',async()=>{
  const f=fixture(),client=new OpenAIAdsClient(f.config.accessToken,f.config);
  await expect(client.native(id,'openai_ads_create_ad_group',{body:{campaign_id:'cmpn_123',name:'Automatic group',status:'paused',bidding_config:{billing_event_type:'click',strategy:'maximize_clicks',max_bid_micros:1000}}},crypto.randomUUID())).rejects.toMatchObject({code:'AUTOBID_AMOUNT_FORBIDDEN'});
  await expect(client.native(id,'openai_ads_create_ad',{body:{ad_group_id:'adgrp_123',name:'Catalog ad',status:'paused',creative:{type:'product_ad_template',title:'{{product.title}}',body:'{{product.body}}',file_id:'file_123'}}},crypto.randomUUID())).rejects.toMatchObject({code:'INVALID_CREATIVE'});
  expect(f.fetcher).not.toHaveBeenCalled();
 });
 it('changes only the amount of an existing cost target, and creates targets through max_bid_micros',async()=>{
  const f=fixture(),client=new OpenAIAdsClient(f.config.accessToken,f.config),target={billing_event_type:'click',strategy:'target_cpa',target_micros:25000000};
  await expect(client.native(id,'openai_ads_update_ad_group',{ad_group_id:'adgrp_123',body:{bidding_config:target}},undefined)).resolves.toBeDefined();
  expect(JSON.parse(f.requests.at(-1).body)).toEqual({bidding_config:target});
  for(const [name,args] of [
   ['openai_ads_create_ad_group',{body:{campaign_id:'cmpn_123',name:'Target group',status:'paused',bidding_config:target}}],
   ['openai_ads_update_ad_group',{ad_group_id:'adgrp_123',body:{bidding_config:{...target,max_bid_micros:25000000}}}],
   ['openai_ads_update_ad_group',{ad_group_id:'adgrp_123',body:{bidding_config:{billing_event_type:'click',strategy:'target_cpc'}}}],
  ] as const)await expect(client.native(id,name,args as any,crypto.randomUUID())).rejects.toMatchObject({code:'TARGET_BID_UPDATE_ONLY'});
  await expect(client.native(id,'openai_ads_update_ad_group',{ad_group_id:'adgrp_123',body:{bidding_config:{billing_event_type:'click',max_bid_micros:1000,target_micros:1000}}},undefined)).rejects.toMatchObject({code:'TARGET_STRATEGY_REQUIRED'});
  expect(f.requests.filter(r=>r.method==='POST')).toHaveLength(1);
 });
 it('refuses a target amount change on a group that does not use that target',async()=>{
  const f=fixture();f.entities.set('/ad_groups/adgrp_123',{id:'adgrp_123',name:'Group',status:'paused',bidding_config:{billing_event_type:'click',target_strategy:'target_cpc',target_micros:500000}});
  expect((await f.call('openai_ads_update_ad_group',{ad_group_id:'adgrp_123',requestId:crypto.randomUUID(),body:{bidding_config:{billing_event_type:'click',strategy:'target_cpa',target_micros:25000000}}})).error.code).toBe('TARGET_STRATEGY_MISMATCH');
  expect((await f.call('openai_ads_update_ad_group',{ad_group_id:'adgrp_123',requestId:crypto.randomUUID(),body:{bidding_config:{billing_event_type:'click',strategy:'target_cpc',target_micros:600000}}})).confirmationToken).toBeTruthy();
 });
 it('compares a target readback with the request that produced it',()=>{
  const read={billing_event_type:'click',target_strategy:'target_cpa',target_micros:25000000};
  const legacy=openaiAdsComparable({bidding_config:{billing_event_type:'click',max_bid_micros:25000000}},{bidding_config:read});
  expect(legacy.actual.bidding_config).toEqual({billing_event_type:'click',strategy:'fixed_bid',max_bid_micros:25000000});
  const amount=openaiAdsComparable({bidding_config:{billing_event_type:'click',strategy:'target_cpa',target_micros:25000000}},{bidding_config:read});
  expect(amount.actual.bidding_config).toEqual(amount.expected.bidding_config);
 });
 it('carries serving diagnostics and bracketed native query arrays',async()=>{
  const f=fixture();f.config.fetch=vi.fn(async()=>new Response(JSON.stringify({data:[],has_more:false})));
  const client=new OpenAIAdsClient(f.config.accessToken,f.config);
  await client.list(id,'ads',{parentId:'adgrp_123',include:['serving_issues']});
  await client.native(id,'openai_ads_get_feeds',{query:{include:['product_count']}});
  const urls=f.config.fetch.mock.calls.map(([u])=>new URL(u));
  expect(urls[0].searchParams.get('ad_group_id')).toBe('adgrp_123');expect(urls[0].searchParams.getAll('include[]')).toEqual(['serving_issues']);expect(urls[1].searchParams.getAll('include[]')).toEqual(['product_count']);
 });
 it('imports a public image URL without passing account branding fields and rejects private URLs',async()=>{
  const f=fixture();f.config.fetch=vi.fn(async()=>new Response(JSON.stringify({file_id:'file_123'})));
  const client=new OpenAIAdsClient(f.config.accessToken,f.config);
  await expect(client.uploadImageUrl(id,'https://cdn.example.com/approved.png')).resolves.toEqual({file_id:'file_123'});
  expect(JSON.parse(f.config.fetch.mock.calls[0][1].body)).toEqual({image_url:'https://cdn.example.com/approved.png'});
  for(const url of ['http://cdn.example.com/image.png','https://user:password@example.com/a.png','https://127.0.0.1/a.png','https://localhost/a.png'])await expect(client.uploadImageUrl(id,url)).rejects.toMatchObject({code:'INVALID_IMAGE_URL'});
  expect(f.config.fetch).toHaveBeenCalledTimes(1);
 });
 it('validates native product templates and daily allocation caps in Launcher',()=>{
  const plan=planSchema.parse({title:'Catalog',brief:'Paused product feed',requirements:{dailyBudget:{currency:'EUR',maximum:1}},targets:[{id:'openai',platform:'openai_ads',accountId:id,currency:'EUR',formats:['product_feed'],steps:[{id:'campaign',label:'Catalog campaign',tool:'openai_ads_create_campaign',arguments:{requestId:crypto.randomUUID(),body:{...campaign,bidding_type:'clicks',mode:'product_feed',product_feed_id:'fd_owned',budget:{daily_spend_limit_micros:1000000}}}},{id:'group',label:'Catalog group',tool:'openai_ads_create_ad_group',arguments:{requestId:crypto.randomUUID(),body:{campaign_id:{$ref:'campaign#/result/id',sample:'cmpn_123'},name:'Catalog group',status:'paused',bidding_config:{billing_event_type:'click',strategy:'maximize_clicks'}}}},{id:'ad',label:'Product template',tool:'openai_ads_create_ad',arguments:{requestId:crypto.randomUUID(),body:{ad_group_id:{$ref:'group#/result/id',sample:'adgrp_123'},name:'Catalog template',status:'paused',creative:{type:'product_ad_template',title:'{{product.title}}',body:'{{product.body}}',price:'{{product.price}}'}}}}]}]});
  expect(()=>validatePlan(plan)).not.toThrow();expect(launchContract(plan).budgets).toMatchObject([{currency:'EUR',amount:1,period:'day'}]);
  plan.requirements!.dailyBudget!.maximum=.5;expect(()=>validatePlan(plan)).toThrow(/exceed/);
  plan.requirements!.dailyBudget!.maximum=1;
  const group=plan.targets[0].steps[1];(group.arguments.body as any).bidding_config.strategy='maximize_conversions';expect(()=>validatePlan(plan)).toThrow(/match the campaign/);
 });
 it('keeps bulk inputs distinct and validates create dependencies and no-delivery defaults',async()=>{
  const operations=[{operation_id:'campaign',type:'campaign.create',idempotency_key:'campaign-key',input:{name:'Paused campaign',max_budget_micros:1000000,billing_event_type:'click'}},{operation_id:'group',type:'ad_group.create',idempotency_key:'group-key',input:{campaign_idempotency_key:'campaign-key',name:'Paused group',max_bid_micros:1000}},{operation_id:'ad',type:'ad.create',idempotency_key:'ad-key',input:{campaign_idempotency_key:'campaign-key',ad_group_idempotency_key:'group-key',title:'Title',body:'Copy',target_url:'https://example.com/',source_image_url:'https://cdn.example.com/card.png'}}];
  const body=adsBulkBody.parse({operations});expect(body.validate_only).toBe(true);expect(body.operations.every(o=>o.input.status==='paused')).toBe(true);
  expect(()=>adsBulkBody.parse({operations:[...operations,operations[0]]})).toThrow();
  expect(()=>adsBulkBody.parse({operations:[operations[2]]})).toThrow();
  expect(()=>adsBulkBody.parse({operations:[{...operations[0],input:{...operations[0].input,budget:{lifetime_spend_limit_micros:1000000}}}]})).toThrow();
  const f=fixture(),client=new OpenAIAdsClient(f.config.accessToken,f.config);
  await expect(client.submitBulk(id,{operations:[{...operations[0],input:{...operations[0].input,status:'active'}}]},crypto.randomUUID())).rejects.toMatchObject({code:'PAUSED_CREATION_REQUIRED'});
  expect(f.fetcher).not.toHaveBeenCalled();
 });
 it('retains a single accepted bulk job receipt and never treats it as verified operations',async()=>{
  const f=fixture();let posts=0;
  f.config.fetch=vi.fn(async(url:any,init:any)=>{if(init.method==='POST'){posts++;return new Response(JSON.stringify({id:'blkmtnjob_123',status:'pending'}),{status:202});}return new Response(JSON.stringify(new URL(url).pathname.includes('bulk_mutation_jobs')?{id:'blkmtnjob_123',status:'pending'}:{id,status:'active',name:'Test',currency_code:'EUR',timezone:'Europe/Paris'}));});
  const args={requestId:crypto.randomUUID(),body:{validate_only:true,partial_failure:false,operations:[{operation_id:'budget',type:'campaign.update',target_resource_id:'cmpn_123',input:{status:'paused'}}]}};
  const preview=await f.call('openai_ads_submit_bulk_job',args),confirmed={...args,confirm:true,confirmationToken:preview.confirmationToken};
  expect(await f.call('openai_ads_submit_bulk_job',confirmed)).toMatchObject({applied:true,jobAccepted:true,operationsVerified:false,nativeValidateOnly:true});
  expect(await f.call('openai_ads_submit_bulk_job',confirmed)).toMatchObject({replayedReceipt:true});expect(posts).toBe(1);
 });
 it('turns a 429 on the write into a wait and applies the same approved request once afterwards',async()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-18T21:00:00.000Z'));
  const f=fixture(),real=f.fetcher.getMockImplementation()!;let throttled=false;
  f.fetcher.mockImplementation(async(url:any,init:any)=>{
   if(init.method==='POST'&&!throttled){throttled=true;f.requests.push({path:'throttled',...init});return new Response(JSON.stringify({error:{message:'Too many requests'}}),{status:429,headers:{'retry-after':'20'}});}
   return real(url,init);
  });
  const requestId=crypto.randomUUID(),p=await f.call('openai_ads_create_campaign',{requestId,body:campaign});
  const first=await f.raw('openai_ads_create_campaign',{requestId,body:campaign,confirm:true,confirmationToken:p.confirmationToken});
  expect(first._meta).toEqual({providerNotApplied:'rate_limited',providerRetryAt:'2026-11-18T21:00:20.000Z'});
  expect(JSON.parse(first.content[0].text)).toMatchObject({applied:false,outcome:'rate_limited',retrySafe:true});
  expect([...f.rows.values()][0].state).toBe('PREVIEW');
  const again=await f.call('openai_ads_create_campaign',{requestId,body:campaign});
  expect(again.confirmationToken).toBe(p.confirmationToken);
  expect(await f.call('openai_ads_create_campaign',{requestId,body:campaign,confirm:true,confirmationToken:again.confirmationToken})).toMatchObject({applied:true,result:{id:'cmpn_123'}});
  expect(f.requests.filter(r=>r.method==='POST').map(r=>r.path)).toEqual(['throttled','/campaigns']);
  vi.useRealTimers();
 });
 it('keeps a server error on the write uncertain and never reusable',async()=>{
  const f=fixture(),real=f.fetcher.getMockImplementation()!;
  f.fetcher.mockImplementation(async(url:any,init:any)=>init.method==='POST'?new Response('{}',{status:500}):real(url,init));
  const requestId=crypto.randomUUID(),p=await f.call('openai_ads_create_campaign',{requestId,body:campaign});
  const r=await f.raw('openai_ads_create_campaign',{requestId,body:campaign,confirm:true,confirmationToken:p.confirmationToken});
  expect(r._meta).toBeUndefined();
  expect([...f.rows.values()][0].state).not.toBe('PREVIEW');
 });
});
