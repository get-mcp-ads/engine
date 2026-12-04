import {afterEach,it,expect,vi} from 'vitest';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import worker from '../src/index';
import {callTool} from '../src/gateway';
import * as db from '../src/db';
import * as oauth from '../src/oauth';
import * as workspace from '../src/business-workspace';
import * as registry from '../src/registry';
import * as credentials from '../src/credentials';
import {newBusinessReview,businessPayload,businessText} from '../src/business-review';
import {businessAppUri} from '../src/business-app';
import {UI_EXTENSION,UI_MIME_TYPE} from '../src/client';
import type {Sql} from '../src/db';
const owner={orgId:'org-business',clerkUserId:'user-business',plan:'enterprise',orgCreatedAt:'2026-01-01',dev:true} as const;
const report=newBusinessReview({id:crypto.randomUUID(),revision:1,name:'Test client',objective:'Read acquisition',sources:[{platform:'tiktok_ads',account_id:'123',label:'Test account'}],updatedAt:'',notes:''},{since:'2026-07-01',until:'2026-07-07'});
const clients:Client[]=[];
afterEach(async()=>{await Promise.all(clients.splice(0).map(c=>c.close()));vi.restoreAllMocks();});
it('delivers the same evidence over the official SDK with or without Apps capabilities',async()=>{
 const sql=vi.fn(async(s:TemplateStringsArray)=>s.join('').includes('FROM ad_connections')?[{platform:'tiktok_ads',account_ids:['123']}]:[]) as unknown as Sql;
 vi.spyOn(db,'sqlFor').mockReturnValue(sql);vi.spyOn(oauth,'authenticateBearer').mockResolvedValue(owner);vi.spyOn(oauth,'touchToken').mockResolvedValue();
 vi.spyOn(workspace,'businessWorkspace').mockImplementation(async()=>({content:[{type:'text',text:businessText(report)}],structuredContent:businessPayload(report)}));
 let reference:unknown;
 for(const ui of [false,true]){
  const client=new Client({name:'Host identity is not a capability',version:'1'},{capabilities:ui?{extensions:{[UI_EXTENSION]:{mimeTypes:[UI_MIME_TYPE]}}}:{}});clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL('https://mcp.test/mcp'),{requestInit:{headers:{authorization:'Bearer fixture'}},fetch:(input,init)=>worker.fetch(new Request(input,init),{TOKEN_ENCRYPTION_KEY:"fixture-session-only"})}));
  const list=await client.listTools();expect(list.tools.find(t=>t.name==='create_business_review')?._meta?.ui).toBeDefined();
  expect(list.tools.find(t=>t.name==='continue_business_review')?._meta?.ui).toBeUndefined();
  const out=await client.callTool({name:'open_business_review',arguments:{id:report.id}});expect(out.isError).not.toBe(true);expect(Boolean(out._meta?.ui)).toBe(ui);
  expect(out.structuredContent).toMatchObject({review:{id:report.id},nextAction:{tool:'continue_business_review'}});expect(JSON.stringify(out.content)).toContain('continue_business_review');
  if(reference)expect(out.structuredContent).toEqual(reference);reference=out.structuredContent;
  const resource=await client.readResource({uri:businessAppUri()});expect(resource.contents[0].mimeType).toBe(UI_MIME_TYPE);expect((resource.contents[0] as any).text).toContain('ui/initialize');
 }
});
it('keeps endpoint restrictions, account authorization and metering on nested source calls',async()=>{
 let reads=0,rates=0,events=0;
 const sql=vi.fn(async(s:TemplateStringsArray)=>{const q=s.join('');if(q.includes('FROM ad_connections')){reads++;return [{platform:'tiktok_ads',account_ids:['123']}];}if(q.includes('INSERT INTO rate_windows')){rates++;return [{units:1}];}if(q.includes('INSERT INTO tool_events'))events++;return [];}) as unknown as Sql;
 vi.spyOn(credentials,'configFor').mockResolvedValue({} as never);vi.spyOn(registry,'collect').mockReturnValue([{name:'tiktok_get_insights',handler:async()=>({content:[{type:'text',text:'{"data":[]}'}]})}] as never);
 vi.spyOn(workspace,'businessWorkspace').mockImplementation(async(_n,_a,_sql,_o,accessible,call)=>{
  expect(accessible({platform:'tiktok_ads',account_id:'123',label:''})).toBe(true);expect(accessible({platform:'tiktok_ads',account_id:'999',label:''})).toBe(false);expect(accessible({platform:'ga4',account_id:'123',label:''})).toBe(false);
  await Promise.all([1,2].map(()=>call('tiktok_get_insights',{advertiserId:'123'})));
  return {content:[{type:'text',text:'done'}],structuredContent:{done:true}};
 });
 const out=await callTool('continue_business_review',{id:report.id},owner,sql,{},'tiktok_ads',{ui:false});expect(out.isError).not.toBe(true);expect(reads).toBe(1);expect(rates).toBeGreaterThanOrEqual(4);expect(events).toBe(2);
});
