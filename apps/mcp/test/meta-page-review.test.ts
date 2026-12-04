import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { collect } from '../src/registry';
const res=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status});
async function run(name:string,args:Record<string,unknown>){
 const tool=collect('meta_ads',{accessToken:'USER_SECRET'}).find(t=>t.name===name)!;
 const raw=await tool.handler(z.object(tool.shape).parse(args)) as any;
 expect(JSON.stringify(raw)).not.toMatch(/USER_SECRET|PAGE_SECRET/);
 return {...JSON.parse(raw.content[0].text),isError:raw.isError};
}
afterEach(()=>vi.unstubAllGlobals());
describe('Page post review preflight',()=>{
 it('derives a Page credential and reads the exact post without user-content edges',async()=>{
  const urls:URL[]=[];vi.stubGlobal('fetch',vi.fn(async(input:any,init:any)=>{
   const u=new URL(String(input));urls.push(u);const auth=new Headers(init.headers).get('authorization');
   if(u.searchParams.get('fields')==='access_token'){expect(u.pathname).toBe('/v26.0/123');expect(auth).toBe('Bearer USER_SECRET');return res({access_token:'PAGE_SECRET'});}
   expect(auth).toBe('Bearer PAGE_SECRET');expect(u.pathname).toBe('/v26.0/123_456');expect(u.searchParams.get('fields')).not.toMatch(/likes|comments|insights/);
   return res({id:'123_456',message:'Post',permalink_url:'https://www.facebook.com/reel/999/',shares:{count:0},attachments:{data:[{type:'video_inline'}]}});
  }));
  const r=await run('meta_get_page_posts',{pageId:'123',postId:'123_456'});
  expect(r.isError).not.toBe(true);expect(urls).toHaveLength(2);expect(r.data[0]).toMatchObject({id:'123_456',shares:{count:0},permalink_url:'https://www.facebook.com/reel/999/'});expect(r.coverage).toEqual({scope:'exact_post',has_more:false});
 });
 it('forwards list cursors and redacts credentials in native paging',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(input:any)=>{
   const u=new URL(String(input));if(u.searchParams.get('fields')==='access_token')return res({access_token:'PAGE_SECRET'});
   expect(u.pathname).toBe('/v26.0/123/posts');expect(u.searchParams.get('after')).toBe('cursor&safe');expect(u.searchParams.get('limit')).toBe('1');
   return res({data:[{id:'123_456'}],paging:{next:'https://graph.facebook.com/v26.0/123/posts?access_token=PAGE_SECRET&after=next',cursors:{after:'next'}}});
  }));const r=await run('meta_get_page_posts',{pageId:'123',limit:1,cursor:'cursor&safe'});expect(r.coverage.has_more).toBe(true);expect(r.paging.cursors.after).toBe('next');
 });
 it.each([{id:'123'},{error:{code:10,message:'Page access denied'}}])('fails explicitly without substituting a user token',async payload=>{
  const f=vi.fn(async()=>res(payload,'error' in payload?400:200));vi.stubGlobal('fetch',f);
  const r=await run('meta_get_page_posts',{pageId:'123'});expect(r.isError).toBe(true);expect(r.error).toContain('selected Page');expect(f).toHaveBeenCalledTimes(1);
 });
 it('retains post metadata with a disclosed attachment fallback',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(input:any)=>{const fields=new URL(String(input)).searchParams.get('fields')!;
   if(fields==='access_token')return res({access_token:'PAGE_SECRET'});if(fields.includes('attachments'))return res({error:{code:100,message:'Attachments unavailable'}},400);return res({data:[{id:'123_456',message:'Post'}]});
  }));const r=await run('meta_get_page_posts',{pageId:'123'});expect(r.isError).not.toBe(true);expect(r.data[0].message).toBe('Post');expect(r.warnings).toHaveLength(1);
 });
 it('does not present failed post reads as an empty success',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(input:any)=>new URL(String(input)).searchParams.get('fields')==='access_token'?res({access_token:'PAGE_SECRET'}):res({error:{code:10,message:'Post denied'}},400)));
  expect((await run('meta_get_page_posts',{pageId:'123'})).isError).toBe(true);
 });
 it.each([{pageId:'123',postId:'999_456'},{pageId:'123',postId:'123_456',cursor:'abc'}])('rejects foreign or ambiguous post selection before API calls',async args=>{
  const f=vi.fn();vi.stubGlobal('fetch',f);expect((await run('meta_get_page_posts',args)).isError).toBe(true);expect(f).not.toHaveBeenCalled();
 });
});
describe('Review entity discovery',()=>{
 it.each(['meta_get_campaigns','meta_get_adsets','meta_get_ads'])('uses the advertised default limit for direct routed %s reads',async name=>{
  vi.stubGlobal('fetch',vi.fn(async(input:any)=>{expect(new URL(String(input)).searchParams.get('limit')).toBe('100');return res({data:[{id:'400',status:'PAUSED'}]});}));
  const tool=collect('meta_ads',{accessToken:'USER_SECRET'}).find(t=>t.name===name)!;
  const result=await tool.handler({adAccountId:'act_123'}) as any;
  expect(result.isError).not.toBe(true);expect(JSON.parse(result.content[0].text).data).toHaveLength(1);
 });
 it.each(['adsetId','adSetId'])('uses %s to read the intended ad set retaining both statuses',async key=>{
  vi.stubGlobal('fetch',vi.fn(async(input:any)=>{const u=new URL(String(input));expect(u.pathname).toBe('/v26.0/300/ads');expect(u.searchParams.has('filtering')).toBe(false);return res({data:[{id:'400',status:'PAUSED',effective_status:'IN_PROCESS'}]});}));
  const r=await run('meta_get_ads',{adAccountId:'act_123',[key]:'300'});expect(r.data[0]).toMatchObject({status:'PAUSED',effective_status:'IN_PROCESS'});expect(r.coverage.status_filter).toBeNull();
 });
 it('rejects conflicting ad set spellings',async()=>{const f=vi.fn();vi.stubGlobal('fetch',f);expect((await run('meta_get_ads',{adAccountId:'act_123',adsetId:'300',adSetId:'301'})).isError).toBe(true);expect(f).not.toHaveBeenCalled();});
 it('encodes search filters as native arrays and preserves cursor and search',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(input:any)=>{const u=new URL(String(input));expect(u.pathname).toBe('/v26.0/act_123/campaigns');expect(u.searchParams.get('after')).toBe('next&cursor');
   expect(JSON.parse(u.searchParams.get('filtering')!)).toEqual([{field:'name',operator:'CONTAIN',value:'TEST&review'},{field:'effective_status',operator:'IN',value:['PAUSED']}]);
   return res({data:[],paging:{next:'https://graph.facebook.com/next',cursors:{after:'again'}}});
  }));const r=await run('meta_search_entities',{adAccountId:'123',entityType:'campaigns',nameFilter:'TEST&review',statusFilter:'PAUSED',cursor:'next&cursor'});
  expect(r.coverage).toMatchObject({has_more:true,returned_count:0,status_filter_field:'effective_status'});expect(r.notes.join(' ')).toContain('does not prove');
 });
});
