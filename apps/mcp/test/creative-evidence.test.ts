import {afterEach,describe,it,expect,vi} from 'vitest';
import {creativeEvidence,evidenceArgs} from '../src/creative-evidence';
import type {ToolCall} from '../src/creative-performance';
import {callTool,ALWAYS} from '../src/gateway';
import type {BoundAccount} from '../src/types';
afterEach(()=>vi.unstubAllGlobals());
describe('client-owned cross-source analysis',()=>{
 it('advertises LinkedIn evidence but not unsupported KPI cards',()=>{
  const platforms=(name:string)=>(ALWAYS.find(t=>t.name===name)!.inputSchema.properties as any).platform.enum;
  expect(platforms('show_creatives')).toContain('linkedin_ads');
  expect(platforms('get_creative_gallery')).toContain('linkedin_ads');
  expect(platforms('get_creative_performance')).not.toContain('linkedin_ads');
 });
 it.each(['meta_ads','pinterest_ads','tiktok_ads','google_ads'] as const)('resolves %s selected native IDs and attaches images without AI or reports',async platform=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Uint8Array([255,216,255]),{headers:{'content-type':'image/jpeg'}})));
  const url='https://scontent.xx.fbcdn.net/image.jpg';
  const call=vi.fn<ToolCall>(async()=>({
   assets:[{ad_id:'123',ad_name:'Exact_ad_name',image_url:url}],
   creatives:[{adId:'123',adName:'Exact_ad_name',mediaType:'image',imageUrls:[url]}],
   images:[{image_id:'123',file_name:'upload.jpg',image_url:url}],
   imageAssets:[{asset:{id:'123',name:'upload.jpg',imageAsset:{fullSize:{url}}}}],
  }));
  const query=evidenceArgs.parse({platform,account_id:'456',...(['meta_ads','pinterest_ads'].includes(platform)?{adIds:['123']}:{imageIds:['123']})});
  const result=await creativeEvidence(call,query);
  expect(result.structuredContent.media_coverage).toMatchObject({attached_images:1,unresolved_ids:[]});
  expect(result.content.some(c=>c.type==='image')).toBe(true);
  expect(call).toHaveBeenCalledTimes(1);
  expect(call.mock.calls[0][0]).not.toMatch(/insights|performance/);
  if(platform==='google_ads')expect(call.mock.calls[0][1]).toMatchObject({customerId:'456',assetIds:['123']});
  if(platform==='meta_ads'||platform==='pinterest_ads')expect(result.structuredContent.evidence[0].name).toBe('Exact_ad_name');
 });
 it('returns playable TikTok source even without cover, with no invented audio evidence',async()=>{
  const result=await creativeEvidence(async()=>({videos:[{video_id:'v1',preview_url:'https://v16.tiktokcdn.com/file.mp4'}]}),{platform:'tiktok_ads',account_id:'456',videoIds:['v1','missing']});
  expect(result.isError).toBeUndefined();
  expect(result.structuredContent.media_coverage.unresolved_ids).toEqual(['missing']);
  expect(result.structuredContent.evidence[0]).toMatchObject({video_file_url:'https://v16.tiktokcdn.com/file.mp4',audio_attached:false,full_video_inspected:false,image_attached:false});
 });
 it('preserves all Pinterest carousel images and their shared ad reference',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Uint8Array([255,216,255]),{headers:{'content-type':'image/jpeg'}})));
  const result=await creativeEvidence(async()=>({creatives:[{adId:'123',adName:'Carousel ad',mediaType:'image',imageUrls:['https://i.pinimg.com/a.jpg','https://i.pinimg.com/b.jpg']}]}),{platform:'pinterest_ads',account_id:'456',adIds:['123']});
  expect(result.structuredContent.media_coverage).toMatchObject({attached_images:2,unresolved_ids:[]});
  expect(result.structuredContent.creatives.every(c=>c.relatedAds?.[0].id==='123')).toBe(true);
 });
 it('rejects combined oversized selections',()=>{
  expect(evidenceArgs.safeParse({platform:'tiktok_ads',account_id:'123',imageIds:Array(8).fill('x'),videoIds:['v']}).success).toBe(false);
 });
 it.each(['meta_ads','pinterest_ads','tiktok_ads','google_ads'])('cannot use %s inspection to escape a GA4 endpoint',async platform=>{
  const account:BoundAccount={orgId:'org',clerkUserId:'user',plan:'team',orgCreatedAt:'2026-01-01',dev:false};
  const result=await callTool('show_creatives',{platform,account_id:'123',adIds:['456'],imageIds:['456']},account,vi.fn(async()=>[]) as never,{},'ga4',{ui:false});
  expect(result.isError).toBe(true);expect(JSON.stringify(result)).toContain('TOOL_NOT_ON_ENDPOINT');
 });
});
