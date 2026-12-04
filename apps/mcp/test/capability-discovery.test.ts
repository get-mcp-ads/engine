import {afterEach,expect,it,vi} from 'vitest';
import {callTool,listTools,preflight,CAPABILITY_INSTRUCTIONS} from '../src/gateway';
import {allTools,PLATFORM_SPECS} from '../src/registry';
import {configFor} from '../src/credentials';
import * as crypto from '../src/crypto';
import type {Sql} from '../src/db';
import type {BoundAccount} from '../src/types';
const account:BoundAccount={orgId:'org',clerkUserId:'user',plan:'enterprise',orgCreatedAt:'2026-01-01',dev:true};
const sql=vi.fn(async()=>Object.keys(PLATFORM_SPECS).map(platform=>({platform,account_ids:['123'],metadata:platform==='bing_ads'?{environment:'sandbox',privatePreview:true}:null}))) as unknown as Sql;
const openaiEnv={ADS_SHOPIFY_CLIENT_ID:'client',ADS_OPENAI_ENABLED:'true',ADS_OPENAI_WRITES_ENABLED:'true',ADS_OPENAI_ACTIVATION_ENABLED:'true'};
const payload=(result:any)=>JSON.parse(result.content.find((c:any)=>c.type==='text').text);
const appOnly=(t:any)=>JSON.stringify(t._meta?.ui?.visibility)==='["app"]';
afterEach(()=>vi.restoreAllMocks());
it('describes RTB tools through run_tool while still blocking recursive routers',async()=>{
 const args={name:'describe_tool',arguments:{name:'rtb_house_get_insights'}};
 expect(preflight('run_tool',account,args)).toBeNull();
 const direct=await callTool('describe_tool',args.arguments,account,sql,{},'rtb_house');
 const routed=await callTool('run_tool',args,account,sql,{},'rtb_house');
 expect(routed).toEqual(direct);
 expect(payload(routed)).toMatchObject({name:'rtb_house_get_insights',implemented:true});
 expect(preflight('run_tool',account,{name:'run_tool'})).toHaveProperty('isError',true);
 expect((await callTool('run_tool',{name:'run_tool'},account,sql,{})).isError).toBe(true);
});
it.each(Object.keys(PLATFORM_SPECS))('reports every real %s tool, including deferred writes',async platform=>{
 const result=payload(await callTool('get_capabilities',{platform},account,sql,openaiEnv));
 expect(result.complete).toBe(true);
 expect(result.tools.map((t:any)=>t.name).sort()).toEqual(allTools().filter(t=>t.platform===platform).map(t=>t.name).sort());
 const listed=new Set((await listTools(sql,account,undefined,openaiEnv)).filter(t=>!appOnly(t)).map(t=>t.name));
 for(const tool of result.tools){expect(tool.implemented).toBe(true);expect(tool.available).toBe(!["amazon_ads", "reddit_ads", "bing_ads"].includes(platform)); if(platform === "reddit_ads") expect(tool.restrictions).toContain("source_temporarily_unavailable"); if(platform === "bing_ads") expect(tool.restrictions).toContain("source_temporarily_unavailable");expect(tool.listed).toBe(listed.has(tool.name));}
 if(['ga4','search_console'].includes(platform))expect(result.tools.some((t:any)=>t.write)).toBe(false);
});
it('exposes targeting fields and image/video/rename tools behind the reduced TikTok list',async()=>{
 const result=payload(await callTool('get_capabilities',{platform:'tiktok_ads'},account,sql,{}));
 expect(result.tools.find((t:any)=>t.name==='tiktok_update_adgroup_configuration').inputFields).toEqual(expect.arrayContaining(['configuration.location_ids','configuration.age_groups','configuration.excluded_audience_ids']));
 for(const name of ['tiktok_create_adgroup','tiktok_create_ads','tiktok_upload_ad_image','tiktok_upload_ad_video','tiktok_rename_ad'])expect(result.tools.find((t:any)=>t.name===name)).toMatchObject({implemented:true,available:true,listed:false});
});
it('declares per level which tool renames, and what the provider API refuses',async()=>{
 const google=payload(await callTool('get_capabilities',{platform:'google_ads'},account,sql,{}));
 expect(google.renaming.how).toContain('confirm');
 expect(google.renaming.levels.find((e:any)=>e.level==='ad')).toMatchObject({tool:null,reason:expect.stringContaining('immutable'),doc:expect.stringMatching(/^https:/)});
 expect(google.renaming.levels.map((e:any)=>e.tool).filter(Boolean)).toEqual(['google_ads_rename_account','google_ads_rename_campaign','google_ads_rename_adgroup','google_ads_rename_asset_group']);
 for(const name of ['google_ads_rename_account','google_ads_rename_adgroup','google_ads_rename_asset_group'])expect(google.tools.find((t:any)=>t.name===name)).toMatchObject({implemented:true,write:true,available:true,listed:false});
 expect(payload(await callTool('get_capabilities',{platform:'ga4'},account,sql,{})).renaming).toEqual({applicable:false,reason:expect.any(String)});
 const all=payload(await callTool('get_capabilities',{},account,sql,openaiEnv));
 expect(Object.keys(all.renaming.levels)).toEqual(expect.arrayContaining(['meta_ads','tiktok_ads','google_ads','x_ads','rtb_house','openai_ads']));
 expect(all.renaming.levels.rtb_house.every((e:any)=>e.tool===null&&e.reason)).toBe(true);
 expect(payload(await callTool('search_tools',{query:'rename'},account,sql,{})).renaming).toBeUndefined();
});
it('distinguishes access restrictions from absent implementations',async()=>{
 const result=payload(await callTool('get_capabilities',{platform:'meta_ads'},{...account,plan:'free'},sql,{ADS_META_READ_ONLY:'true'},'tiktok_ads'));
 expect(result.tools.find((t:any)=>t.name==='meta_create_ad')).toMatchObject({implemented:true,available:false,listed:false,restrictions:['deployment_read_only','different_endpoint_required']});
 const empty=vi.fn(async()=>[]) as unknown as Sql;
 expect(payload(await callTool('describe_tool',{name:'tiktok_create_ads'},account,empty,{}))).toMatchObject({implemented:true,available:false,restrictions:['connection_required']});
 expect(payload(await callTool('get_capabilities',{platform:'tiktok_ads'},account,null,{})).tools[0].restrictions).toContain('connection_status_unknown');
});
it('supports exact platform search and discovery through cached run_tool',async()=>{
 const result=payload(await callTool('search_tools',{platform:'pinterest_ads'},account,sql,{}));
 expect(result.complete).toBe(true);expect(result.tools.every((t:any)=>t.platform==='pinterest_ads')).toBe(true);
 expect(result.tools.map((t:any)=>t.name)).toContain('pinterest_create_ad');
 expect(payload(await callTool('run_tool',{name:'get_capabilities',arguments:{platform:'tiktok_ads'}},account,sql,{})).total).toBeGreaterThan(20);
 expect((await callTool('get_capabilities',{platform:'unknown'},account,sql,{})).isError).toBe(true);
});
it('puts real write names and the discovery instruction in list_accounts',async()=>{
 const result=payload(await callTool('list_accounts',{},account,sql,{}));
 expect(result.capabilityDiscovery.instructions).toBe(CAPABILITY_INSTRUCTIONS);
 expect(result.connections.find((c:any)=>c.platform==='tiktok_ads').implementedWriteTools).toContain('tiktok_create_ads');
});
it('passes TikTok app credentials to its adapter only',async()=>{
 vi.spyOn(crypto,'decryptToken').mockResolvedValue('access');
 const connection={platform:'tiktok_ads',account_ids:['123'],encrypted_access_token:'encrypted',encrypted_refresh_token:null,metadata:null};
 expect(await configFor('tiktok_ads',connection,{TOKEN_ENCRYPTION_KEY:'key',ADS_TIKTOK_CLIENT_ID:'app',ADS_TIKTOK_CLIENT_SECRET:'secret'})).toEqual({accessToken:'access',appId:'app',appSecret:'secret'});
 expect(await configFor('meta_ads',connection,{TOKEN_ENCRYPTION_KEY:'key',ADS_TIKTOK_CLIENT_SECRET:'secret'})).toEqual({accessToken:'access'});
});
it('loads Adjust only with selected applications and its stored reporting environment',async()=>{
 vi.spyOn(crypto,'decryptToken').mockResolvedValue('access');
 const connection={platform:'adjust',account_ids:['opaque-app'],encrypted_access_token:'encrypted',encrypted_refresh_token:null,metadata:{environment:'sandbox'}};
 expect(await configFor('adjust',connection,{TOKEN_ENCRYPTION_KEY:'key'},{environment:'production',appToken:'foreign-app'})).toEqual({accessToken:'access',allowedAppTokens:['opaque-app'],environment:'sandbox'});
 await expect(configFor('adjust',{...connection,metadata:null},{TOKEN_ENCRYPTION_KEY:'key'})).rejects.toThrow('reporting environment');
});
it('routes verified TikTok sandbox connections without allowing request arguments to select the environment',async()=>{
 vi.spyOn(crypto,'decryptToken').mockResolvedValue('access');
 const connection={platform:'tiktok_ads',account_ids:['123'],encrypted_access_token:'encrypted',encrypted_refresh_token:null,metadata:{environment:'sandbox',sandboxAdvertiserId:'123'}};
 const env={TOKEN_ENCRYPTION_KEY:'key'};
 expect(await configFor('tiktok_ads',connection,env,{tiktokEnvironment:'production'})).toMatchObject({tiktokEnvironment:'sandbox',sandboxAdvertiserId:'123'});
 await expect(configFor('tiktok_ads',{...connection,metadata:{...connection.metadata,sandboxAdvertiserId:'999'}},env)).rejects.toThrow('verified advertiser');
 await expect(configFor('tiktok_ads',{...connection,metadata:{...connection.metadata,environment:'typo'}},env)).rejects.toThrow('Invalid TikTok');
 expect(await configFor('tiktok_ads',{...connection,metadata:null},env,{tiktokEnvironment:'sandbox'})).not.toHaveProperty('tiktokEnvironment');
});

it.each([false,true])('delivers the complete report through MCP transport (Apps=%s)',async ui=>{
 const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
 const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
 const {default:worker}=await import('../src/index');
 const database=await import('../src/db');
 const oauth=await import('../src/oauth');
 const {UI_EXTENSION,UI_MIME_TYPE}=await import('../src/client');
 vi.spyOn(database,'sqlFor').mockReturnValue(sql);
 vi.spyOn(oauth,'authenticateBearer').mockResolvedValue(account);
 vi.spyOn(oauth,'touchToken').mockResolvedValue();
 const client=new Client({name:'Capability regression',version:'1'},{capabilities:ui?{extensions:{[UI_EXTENSION]:{mimeTypes:[UI_MIME_TYPE]}}}:{}});
 try{
  await client.connect(new StreamableHTTPClientTransport(new URL('https://mcp.test/mcp'),{requestInit:{headers:{authorization:'Bearer fixture'}},fetch:(input,init)=>worker.fetch(new Request(input,init),{TOKEN_ENCRYPTION_KEY:'fixture',...openaiEnv})}));
  expect((await client.listTools()).tools.map(t=>t.name)).toContain('get_capabilities');
  for(const platform of Object.keys(PLATFORM_SPECS)){
   const result=payload(await client.callTool({name:'run_tool',arguments:{name:'get_capabilities',arguments:{platform}}}));
   expect(result.complete).toBe(true);
   expect(result.total).toBe(allTools().filter(t=>t.platform===platform).length);
  }
 }finally{await client.close();}
});
it('blocks every external Reddit route before credentials or provider calls while preview is closed',async()=>{
 const provider=vi.spyOn(globalThis,'fetch');
 const decrypt=vi.spyOn(crypto,'decryptToken');
 for(const name of ['reddit_health_check','reddit_create_campaign']){
  const direct=await callTool(name,{adAccountId:'123'},account,sql,{});
  const routed=await callTool('run_tool',{name,arguments:{adAccountId:'123'}},account,sql,{});
  for(const result of [direct,routed]){expect(result.isError).toBe(true);expect(JSON.stringify(result)).toContain('temporarily unavailable');}
 }
 expect(provider).not.toHaveBeenCalled();expect(decrypt).not.toHaveBeenCalled();
 expect((await listTools(sql,account)).some(t=>t.name.startsWith('reddit_'))).toBe(false);
});
it('keeps Microsoft sandbox tools gated before credentials or provider calls',async()=>{
 const provider=vi.spyOn(globalThis,'fetch'); const decrypt=vi.spyOn(crypto,'decryptToken');
 for(const env of [{},{ADS_BING_MCP_ENABLED:'true',ADS_BING_ALLOWED_ORG_IDS:'other-org'}]) {
  for(const name of ['bing_health_check','bing_create_campaign']) {
   const result=await callTool(name,{accountId:'123'},account,sql,env);
   expect(result.isError).toBe(true);expect(JSON.stringify(result)).toContain('not enabled for this connection');
  }
  expect((await listTools(sql,account,undefined,env)).some(t=>t.name.startsWith('bing_'))).toBe(false);
 }
 expect(provider).not.toHaveBeenCalled();expect(decrypt).not.toHaveBeenCalled();
});

it('exposes the complete Microsoft private catalog only to enabled workspaces and keeps writes open on every plan',async()=>{
 const env={ADS_BING_MCP_ENABLED:'true',ADS_BING_ALLOWED_ORG_IDS:'org'};
 const paid=payload(await callTool('get_capabilities',{platform:'bing_ads'},account,sql,env));
 expect(paid.total).toBe(51); expect(paid.tools.every((t:any)=>t.available)).toBe(true);
 expect(paid.tools.find((t:any)=>t.name==='bing_import_video')).toMatchObject({write:true,listed:false,implemented:true});
 const free=payload(await callTool('get_capabilities',{platform:'bing_ads'},{...account,plan:'free'},sql,env));
 expect(free.tools.filter((t:any)=>t.write).every((t:any)=>!t.restrictions.includes('plan_required'))).toBe(true);
});
it('lists the platform tools the Apps call for the Apps only, so ChatGPT lets them through',async()=>{
 const tools=await listTools(sql,account,undefined,{ADS_REDDIT_MCP_ENABLED:'true'});
 for(const name of ['meta_get_video_sources','tiktok_get_asset_urls','linkedin_list_ad_creatives','snapchat_list_ad_creatives','reddit_list_ad_creatives']){
  const tool=tools.find(t=>t.name===name) as any;
  expect(tool,name).toBeDefined();
  expect(tool._meta?.ui?.visibility ?? ['model','app'],name).toContain('app');
 }
 const meta=await listTools(sql,account,'meta_ads');
 expect((meta.find(t=>t.name==='meta_get_video_sources') as any)?._meta?.ui?.visibility).toEqual(['app']);
 expect(meta.some(t=>t.name==='tiktok_get_asset_urls')).toBe(false);
 expect((tools.find(t=>t.name==='meta_get_insights') as any)?._meta?.ui?.visibility).not.toEqual(['app']);
});
