import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { OpenAIAdsMutations, openaiAdsMutationStore, OPENAI_ADS_MUTATIONS_DDL, type AdsMutationScope } from '@get-mcp-ads/db/openai-ads-mutations';
const url=process.env.DATABASE_URL_TEST;
if(url&&!['localhost','127.0.0.1'].includes(new URL(url).hostname))throw new Error('Local test database required.');
describe.skipIf(!url)('ChatGPT Ads durable approvals on isolated PostgreSQL',()=>{
 let pool:Pool,admin:Pool,sql:any;
 const schema='qa_openai_'+crypto.randomUUID().replaceAll('-',''),orgId=crypto.randomUUID(),connectionId=crypto.randomUUID();
 const scope:AdsMutationScope={orgId,connectionId,actor:'qa-actor',grantHash:'synthetic-grant',workspaceId:crypto.randomUUID()},accountId='adacct_qa';
 beforeAll(async()=>{
  admin=new Pool({connectionString:url});await admin.query('CREATE SCHEMA '+schema);
  pool=new Pool({connectionString:url,options:'-c search_path='+schema+',public',max:4});
  await pool.query('CREATE TABLE orgs(id uuid PRIMARY KEY); CREATE TABLE ad_connections(id uuid PRIMARY KEY,org_id uuid REFERENCES orgs(id))');
  await pool.query('INSERT INTO orgs VALUES($1)',[orgId]);await pool.query('INSERT INTO ad_connections VALUES($1,$2)',[connectionId,orgId]);
  await pool.query(OPENAI_ADS_MUTATIONS_DDL);
  sql=async(strings:TemplateStringsArray,...values:unknown[])=>{let text=strings[0];for(let i=0;i<values.length;i++)text+='$'+(i+1)+strings[i+1];return(await pool.query(text,values)).rows;};
 });
 afterAll(async()=>{await pool?.end();await admin?.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin?.end();});
 const runtime=(store=openaiAdsMutationStore(sql))=>new OpenAIAdsMutations({scope,store,authorize:async(id)=>{if(id!==accountId)throw new Error('Wrong account');}});
 it('persists preview and isolates actor, workspace, grant and connection',async()=>{
  const store=openaiAdsMutationStore(sql),r=await store.preview(scope,{accountId,tool:'openai_ads_update_campaign',requestId:crypto.randomUUID(),fingerprint:'hash',before:{status:'paused'}});
  expect((await store.read(scope,r.id))?.state).toBe('PREVIEW');
  for(const patch of [{actor:'other'},{workspaceId:crypto.randomUUID()},{grantHash:'rotated'},{connectionId:crypto.randomUUID()}])expect(await store.read({...scope,...patch},r.id)).toBeNull();
 });
 it('claims exactly once across simultaneous PostgreSQL connections',async()=>{
  const store=openaiAdsMutationStore(sql),r=await store.preview(scope,{accountId,tool:'openai_ads_create_campaign',requestId:crypto.randomUUID(),fingerprint:'hash',before:{}});
  expect((await Promise.all([store.claim(scope,r.id),store.claim(scope,r.id),store.claim(scope,r.id)])).filter(Boolean)).toHaveLength(1);
  await store.finish(scope,r.id,'APPLIED',{id:'cmpn_qa'});expect(await store.claim(scope,r.id)).toBe(false);
  expect((await store.read(scope,r.id))?.result).toEqual({id:'cmpn_qa'});
 });
 it('retains the original request binding instead of replacing it',async()=>{
  const store=openaiAdsMutationStore(sql),input={accountId,tool:'openai_ads_create_campaign',requestId:crypto.randomUUID(),fingerprint:'original',before:{name:'original'}};
  const r=await store.preview(scope,input),repeat=await store.preview(scope,{...input,fingerprint:'changed',before:{name:'changed'}});
  expect(repeat.id).toBe(r.id);expect(repeat.fingerprint).toBe('original');expect(repeat.before).toEqual({name:'original'});
  await expect(store.preview({...scope,workspaceId:crypto.randomUUID()},input)).rejects.toMatchObject({code:'REQUEST_CONFLICT'});
 });
 it('returns an applied receipt without replaying its mutation',async()=>{
  const m=runtime(),requestId=crypto.randomUUID(),args={name:'Campaign',status:'paused'};let posts=0;
  const capture=async()=>({status:'active'}),apply=async()=>{posts++;return {id:'cmpn_qa',status:'paused'};},verify=async()=>({confirmed:true});
  const p=await m.run(accountId,'openai_ads_create_campaign',requestId,args,false,undefined,capture,apply,verify);
  const first=await m.run(accountId,'openai_ads_create_campaign',requestId,args,true,p.confirmationToken,capture,apply,verify);
  const repeat=await m.run(accountId,'openai_ads_create_campaign',requestId,args,true,p.confirmationToken,capture,apply,verify);
  expect(first.applied).toBe(true);expect(repeat.replayedReceipt).toBe(true);expect(posts).toBe(1);
 });
 it('persists an unknown transport result and refuses resubmission',async()=>{
  const m=runtime(),requestId=crypto.randomUUID();let posts=0;
  const capture=async()=>({status:'paused'}),apply=async()=>{posts++;throw new Error('Lost acknowledgement');},verify=async()=>({confirmed:true});
  const p=await m.run(accountId,'openai_ads_create_ad',requestId,{},false,undefined,capture,apply,verify);
  for(let i=0;i<2;i++)expect(await m.run(accountId,'openai_ads_create_ad',requestId,{},true,p.confirmationToken,capture,apply,verify)).toMatchObject({applied:false,state:'UNKNOWN'});
  expect(posts).toBe(1);expect((await m.status(accountId,p.confirmationToken!)).state).toBe('UNKNOWN');
 });
 it('blocks stale and expired approvals without submitting',async()=>{
  const m=runtime(),requestId=crypto.randomUUID(),p=await m.run(accountId,'openai_ads_update_campaign',requestId,{},false,undefined,async()=>({name:'old'}),async()=>{},async()=>{});
  let posts=0;
  await expect(m.run(accountId,'openai_ads_update_campaign',requestId,{},true,p.confirmationToken,async()=>({name:'changed'}),async()=>{posts++;},async()=>{})).rejects.toMatchObject({code:'STALE_PREVIEW'});
  expect(posts).toBe(0);expect((await m.status(accountId,p.confirmationToken!)).state).toBe('REJECTED');
  const otherId=crypto.randomUUID(),other=await m.run(accountId,'openai_ads_pause_ad',otherId,{},false,undefined,async()=>({}),async()=>{},async()=>{});
  await pool.query("UPDATE openai_ads_mutations SET expires_at=now()-interval '1 minute' WHERE id=$1",[other.confirmationToken]);
  await expect(m.run(accountId,'openai_ads_pause_ad',otherId,{},true,other.confirmationToken,async()=>({}),async()=>{posts++;},async()=>{})).rejects.toMatchObject({code:'PREVIEW_EXPIRED'});expect(posts).toBe(0);
 });
});
