import {afterEach,expect,it,vi}from'vitest';
import{collect}from'../src/registry';
const tool=collect('meta_ads',{accessToken:'fixture'}).find(t=>t.name==='meta_get_uploaded_video')!;
afterEach(()=>vi.unstubAllGlobals());
it.each([true,false])('requires the exact ID in the selected account after title lookup: member=%s',async member=>{
 const calls:URL[]=[];vi.stubGlobal('fetch',vi.fn(async(input)=>{const u=new URL(String(input));calls.push(u);
  if(u.pathname==='/v26.0/77')return Response.json({id:'77',title:'Same business title',status:{video_status:'ready'}});
  expect(u.pathname).toBe('/v26.0/act_123/advideos');
  return Response.json({data:u.searchParams.has('title')?[{id:member?'77':'88',status:{video_status:'ready'}}]:[]});
 }));
 const result=JSON.parse((await tool.handler({adAccountId:'123',videoId:'77'})as any).content[0].text);
 expect(result.ready).toBe(member);expect(calls).toHaveLength(3);expect(calls[2].searchParams.get('title')).toBe('Same business title');
});
it('keeps scoped pagination when video metadata is inaccessible',async()=>{
 vi.stubGlobal('fetch',vi.fn(async(input)=>{const u=new URL(String(input));
  if(u.pathname==='/v26.0/77')return Response.json({error:{message:'Permission denied'}},{status:403});
  return Response.json(u.searchParams.has('after')?{data:[{id:'77',status:{video_status:'processing'}}]}:{data:[],paging:{next:'unused',cursors:{after:'next-page'}}});
 }));
 const result=JSON.parse((await tool.handler({adAccountId:'123',videoId:'77'})as any).content[0].text);expect(result).toMatchObject({ready:false,state:'processing'});
});
