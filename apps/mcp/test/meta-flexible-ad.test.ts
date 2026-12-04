import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {collect,writeToolNames} from '../src/registry';
import {setReadbackWait} from '../src/meta-writes';

const config={accessToken:'private-token',apiVersion:'v26.0'};
const run=async(n:string,a:any)=>JSON.parse((await collect('meta_ads',config).find(t=>t.name===n)!.handler(a) as any).content[0].text);
const group={imageHashes:['abc12345def'],videoIds:['777'],primaryTexts:['One','Two'],headlines:['Head'],descriptions:['Desc'],callToAction:{type:'SHOP_NOW',link:'https://example.com/shop'}};
const base={adAccountId:'123',adSetId:'300',name:'Flex ad',pageId:'44',groups:[group]};
let posts:URLSearchParams[];let objective:string;
beforeEach(()=>{
 posts=[];objective='OUTCOME_SALES';setReadbackWait(0);
 vi.stubGlobal('fetch',vi.fn(async(url:any,init:any={})=>{
  const u=new URL(String(url)),node=u.pathname.split('/').pop()!;
  if(init.method==='POST'){const body=new URLSearchParams(init.body);posts.push(body);return Response.json(body.has('execution_options')?{success:true}:{id:'900'});}
  if(node==='300')return Response.json({id:'300',account_id:'123',campaign:{objective}});
  return Response.json({id:node,account_id:'123',status:'PAUSED',creative_asset_groups_spec:{groups:[{group_uuid:'g1'}]}});
 }));
});
afterEach(()=>vi.unstubAllGlobals());

describe('Meta flexible ad format',()=>{
 it('is published as a write',()=>{expect(writeToolNames('meta_ads')).toEqual(expect.arrayContaining(['meta_create_flexible_ad','meta_update_flexible_ad']));});
 it('puts the groups on the ad, paused, with an inline creative',async()=>{
  const r=await run('meta_create_flexible_ad',{...base,instagramUserId:'55',confirm:true});
  expect(r.applied).toBe(true);
  const body=posts[0];
  expect(body.get('status')).toBe('PAUSED');
  expect(JSON.parse(body.get('creative')!)).toEqual({name:'Flex ad',object_story_spec:{page_id:'44',instagram_user_id:'55',link_data:{link:'https://example.com/shop',image_hash:'abc12345def',message:'One',name:'Head',description:'Desc',call_to_action:{type:'SHOP_NOW',value:{link:'https://example.com/shop'}}}}});
  expect(JSON.parse(body.get('creative_asset_groups_spec')!)).toEqual({groups:[{
   images:[{hash:'abc12345def'}],videos:[{video_id:'777'}],
   texts:[{text:'One',text_type:'primary_text'},{text:'Two',text_type:'primary_text'},{text:'Head',text_type:'headline'},{text:'Desc',text_type:'description'}],
   call_to_action:{type:'SHOP_NOW',value:{link:'https://example.com/shop'}},
  }]});
 });
 it('refuses a campaign objective the format does not support before writing',async()=>{
  objective='OUTCOME_TRAFFIC';
  const r=await run('meta_create_flexible_ad',{...base,confirm:true});
  expect(r.error).toContain('Sales or App promotion');expect(posts).toHaveLength(0);
 });
 it('refuses a group without media and mixed call to action types',async()=>{
  expect((await run('meta_create_flexible_ad',{...base,groups:[{...group,imageHashes:[],videoIds:[]}],confirm:true})).error).toContain('at least one image or video');
  expect((await run('meta_create_flexible_ad',{...base,groups:[group,{...group,callToAction:{type:'LEARN_MORE',link:'https://example.com'}}],confirm:true})).error).toContain('same call to action');
  expect(posts).toHaveLength(0);
 });
 it('refuses more than five texts of a kind',async()=>{
  const r=await run('meta_create_flexible_ad',{...base,groups:[{...group,headlines:['a','b','c','d','e','f']}],confirm:true});
  expect(r.error).toBeTruthy();expect(posts).toHaveLength(0);
 });
 it('replaces the groups of an existing ad',async()=>{
  const r=await run('meta_update_flexible_ad',{adAccountId:'123',adId:'500',groups:[group],validateOnly:true});
  expect(r.validatedByMeta).toBe(true);
  expect(JSON.parse(posts[0].get('creative_asset_groups_spec')!).groups).toHaveLength(1);
 });
});
