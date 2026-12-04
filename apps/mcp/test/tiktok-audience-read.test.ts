import {afterEach,expect,it,vi} from 'vitest';
import {collect} from '../src/registry';
import {callTool} from '../src/gateway';
import type {Sql} from '../src/db';
const requests:URL[]=[];
const response=(data:unknown)=>new Response(JSON.stringify({code:0,message:'OK',data,request_id:'native-request'}),{headers:{'content-type':'application/json'}});
const payload=(r:any)=>JSON.parse(r.content[0].text);
const tool=(name:string)=>collect('tiktok_ads',{accessToken:'fixture'}).find(t=>t.name===name)!;
const report={advertiserId:'123',metrics:['spend','impressions','clicks'],startDate:'2026-09-01',endDate:'2026-09-09',limit:5};
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();requests.length=0;});
function mock(data:any){vi.stubGlobal('fetch',vi.fn(async(url:any,init:any)=>{expect(init?.method).toBe('GET');const u=new URL(String(url));requests.push(u);return response(data);}));}
it('preserves unquoted native pixel IDs on read-only ad reads',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('{"code":0,"data":{"list":[{"ad_id":"123","tracking_pixel_id":7990000000000000101}]}}')));
 const r=payload(await tool('tiktok_get_ads').handler({advertiserId:'123',limit:10}));
 expect(r.data.list[0].tracking_pixel_id).toBe('7990000000000000101');
});
it.each(['tiktok_get_ads','tiktok_get_campaigns'])('applies the advertised page default on routed %s reads',async name=>{
 vi.stubGlobal('fetch',vi.fn(async(url:any)=>{
  expect(new URL(String(url)).searchParams.get('page_size')).toBe('100');
  return response({list:[],page_info:{total_page:1}});
 }));
 expect((await tool(name).handler({advertiserId:'123'}) as any).isError).not.toBe(true);
});
it('reads campaigns with native delivery statuses rather than the rejected legacy status field',async()=>{
 const entity={campaign_id:'1',operation_status:'DISABLE',secondary_status:'CAMPAIGN_STATUS_DELETE'};
 vi.stubGlobal('fetch',vi.fn(async(url:any)=>{
  const fields=JSON.parse(new URL(String(url)).searchParams.get('fields')!);
  if(fields.includes('status'))return Response.json({code:40002,message:'fields: unsupported status'});
  expect(fields).toEqual(expect.arrayContaining(['operation_status','secondary_status']));
  return response({list:[entity],page_info:{total_page:1}});
 }));
 const result:any=await tool('tiktok_get_campaigns').handler({advertiserId:'123',limit:100});
 expect(result.isError).not.toBe(true);expect(payload(result).data.list).toEqual([entity]);
});
it('reads native Smart+ targeting without confusing absent fields with empty settings',async()=>{
 const row={adgroup_id:'2',campaign_id:'1',placements:['PLACEMENT_TIKTOK'],targeting_optimization_mode:'AUTOMATIC',targeting_spec:{age_groups:[],gender:'GENDER_UNLIMITED',location_ids:['3017382'],excluded_audience_ids:['9'],smart_audience_enabled:true}};
 mock({list:[row],page_info:{page:2,total_page:3}});
 const result=payload(await tool('tiktok_get_targeting').handler({advertiserId:'123',smartPlus:true,adgroupIds:['2'],page:2,limit:1}));
 expect(requests[0].pathname).toContain('/smart_plus/adgroup/get/');expect(requests[0].searchParams.has('fields')).toBe(false);
 expect(JSON.parse(requests[0].searchParams.get('filtering')!)).toEqual({primary_status:'STATUS_ALL',adgroup_ids:['2']});
 expect(result.data.list[0]).toEqual(row);expect(result.targetingCoverage[0].settings).toMatchObject({age_groups:[],placements:['PLACEMENT_TIKTOK'],excluded_audience_ids:['9'],targeting_optimization_mode:'AUTOMATIC'});
 expect(result.targetingCoverage[0].notReturned).toContain('languages');expect(result.targetingCoverage[0].settings).not.toHaveProperty('languages');expect(result.pagination.nextPage).toBe(3);
});
it('returns complete classic fields and audience metadata pagination',async()=>{
 mock({list:[{adgroup_id:'2',campaign_id:'1',audience_ids:['8'],excluded_audience_ids:['9'],actions:[{action_category_ids:['10']}]}],page_info:{total_page:1}});
 const r=payload(await tool('tiktok_get_adgroups').handler({advertiserId:'123',campaignId:'1'}));
 expect(requests[0].pathname).not.toContain('smart_plus');expect(requests[0].searchParams.has('fields')).toBe(false);expect(r.targetingCoverage[0].settings.actions).toEqual([{action_category_ids:['10']}]);
 await tool('tiktok_get_audiences').handler({advertiserId:'123',page:3,limit:20});expect(requests[1].searchParams.get('page')).toBe('3');
});
it.each(['AUCTION_CAMPAIGN','AUCTION_ADGROUP'])('routes age/gender to real AUDIENCE at %s and preserves separate distributions',async dataLevel=>{
 mock({list:[{dimensions:{age:'AGE_25_34'},metrics:{spend:'12'}}],page_info:{page:1,total_page:2}});
 const r=await tool('tiktok_get_insights').handler({...report,dataLevel,dimensions:['age','gender']});
 expect((r as any).isError).not.toBe(true);const p=payload(r);expect(p.reportType).toBe('AUDIENCE');expect(p.reports).toHaveLength(2);expect(p).not.toHaveProperty('data');
 for(const [i,u]of requests.entries()){expect(u.searchParams.get('report_type')).toBe('AUDIENCE');expect(u.searchParams.get('data_level')).toBe(dataLevel);expect(JSON.parse(u.searchParams.get('dimensions')!)).toEqual([dataLevel==='AUCTION_CAMPAIGN'?'campaign_id':'adgroup_id',i===0?'age':'gender']);}
 expect(p.reports[0].nextPage).toBe(2);
 const validated=payload(await tool('tiktok_validate_query').handler({metrics:['spend'],dimensions:['age'],dataLevel}));expect(validated.valid).toBe(true);expect(validated.providerValidated).toBe(false);
});
it('preserves explicit campaign and group filters, sorting and page number',async()=>{
 mock({list:[],page_info:{page:3,total_page:3}});
 const p=payload(await tool('tiktok_get_audience_report').handler({...report,dataLevel:'AUCTION_ADGROUP',dimensions:['adgroup_id','age'],campaignIds:['1'],adgroupIds:['2'],orderField:'spend',page:3}));
 expect(JSON.parse(requests[0].searchParams.get('filtering')!)).toEqual([{field_name:'campaign_ids',filter_type:'IN',filter_value:'["1"]'},{field_name:'adgroup_ids',filter_type:'IN',filter_value:'["2"]'}]);
 expect(requests[0].searchParams.get('page')).toBe('3');expect(requests[0].searchParams.get('order_type')).toBe('DESC');expect(p.nextPage).toBeNull();expect(p.data).toEqual([]);
});
it.each([
 {dimensions:['age'],reportType:'BASIC'},
 {dimensions:['age'],queryLifetime:true},
 {dimensions:['campaign_id','age'],dataLevel:'AUCTION_ADGROUP'},
 {dimensions:['age'],startDate:'2026-02-30'},
 {dimensions:['age'],adgroupIds:['1'],dataLevel:'AUCTION_CAMPAIGN'},
 {dimensions:['stat_time_day'],campaignIds:['1']},
])('does not silently broaden or change an invalid report %j',async args=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 expect((await tool('tiktok_get_insights').handler({...report,...args}) as any).isError).toBe(true);expect(fetch).not.toHaveBeenCalled();
});
it('surfaces provider failure rather than claiming no targeting/audience data',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({code:40001,message:'No permission for this endpoint',request_id:'rejected'}))));
 for(const [name,args]of [['tiktok_get_targeting',{advertiserId:'123',smartPlus:true}],['tiktok_get_audience_report',{...report,dimensions:['age']}]] as const){
  const r:any=await tool(name).handler(args);expect(r.isError).toBe(true);expect(JSON.stringify(r)).toContain('No permission');
 }
});
it('rejects an unselected advertiser for the new tools before any provider call',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);const sql=vi.fn(async()=>[{platform:'tiktok_ads',account_ids:['123']}]) as unknown as Sql;
 for(const name of ['tiktok_get_targeting','tiktok_get_audience_report']){
  const result=await callTool(name,{...report,advertiserId:'999',dimensions:['age']},{orgId:'org',clerkUserId:'user',plan:'enterprise',orgCreatedAt:'2026-01-01',dev:true},sql,{});
  expect(result.isError).toBe(true);expect(JSON.stringify(result)).toContain('ACCOUNT_NOT_ALLOWED');
 }
 expect(fetch).not.toHaveBeenCalled();
});
it.each([false,true])('serves targeting and routed audience data over MCP transport (Apps=%s)',async ui=>{
 const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
 const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
 const {default:worker}=await import('../src/index');
 const database=await import('../src/db');const oauth=await import('../src/oauth');const credentials=await import('../src/credentials');const rate=await import('../src/rate-limit');
 const {UI_EXTENSION,UI_MIME_TYPE}=await import('../src/client');
 const sql=vi.fn(async()=>[{platform:'tiktok_ads',account_ids:['123']}]) as unknown as Sql;
 vi.spyOn(database,'sqlFor').mockReturnValue(sql);vi.spyOn(credentials,'configFor').mockResolvedValue({accessToken:'fixture'});
 vi.spyOn(oauth,'authenticateBearer').mockResolvedValue({orgId:'org',clerkUserId:'user',plan:'enterprise',orgCreatedAt:'2026-01-01',dev:true});vi.spyOn(oauth,'touchToken').mockResolvedValue();vi.spyOn(rate,'reserveRate').mockResolvedValue({ok:true});
 mock({list:[],page_info:{total_page:1}});
 const client=new Client({name:'Audience regression',version:'1'},{capabilities:ui?{extensions:{[UI_EXTENSION]:{mimeTypes:[UI_MIME_TYPE]}}}:{}});
 try{
  await client.connect(new StreamableHTTPClientTransport(new URL('https://mcp.test/mcp'),{requestInit:{headers:{authorization:'Bearer fixture'}},fetch:(input,init)=>worker.fetch(new Request(input,init),{TOKEN_ENCRYPTION_KEY:'fixture'})}));
  expect((await client.listTools()).tools.map(t=>t.name)).toEqual(expect.arrayContaining(['tiktok_get_targeting','tiktok_get_audience_report']));
  expect((await client.callTool({name:'tiktok_get_targeting',arguments:{advertiserId:'123',smartPlus:true}})).isError).not.toBe(true);
  const r=await client.callTool({name:'run_tool',arguments:{name:'tiktok_get_insights',arguments:{...report,dimensions:['age'],dataLevel:'AUCTION_ADGROUP'}}});
  expect(r.isError).not.toBe(true);expect(payload(r).reportType).toBe('AUDIENCE');expect(requests.map(u=>u.pathname)).toEqual(expect.arrayContaining(['/open_api/v1.3/smart_plus/adgroup/get/','/open_api/v1.3/report/integrated/get/']));
 }finally{await client.close();}
});
