import {afterEach,describe,it,expect,vi} from 'vitest';
import {inspectImages,IMAGE_BYTES_LIMIT} from '../src/creative-inspection';
import {callTool} from '../src/gateway';
import type {BoundAccount} from '../src/types';
const url='https://scontent.xx.fbcdn.net/image.jpg';
afterEach(()=>vi.unstubAllGlobals());
describe('image evidence delivered to the model',()=>{
 it('returns actual image blocks, preserves association and partial failures',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(input)=>String(input)===url?new Response(new Uint8Array([255,216,255]),{headers:{'content-type':'image/jpeg'}}):new Response('<html>login</html>',{headers:{'content-type':'text/html'}})));
  const result=await inspectImages([url,url,url+'bad']);
  expect(result.isError).toBeUndefined();
  expect(result.content.filter(b=>b.type==='image')).toEqual([{type:'image',data:'/9j/',mimeType:'image/jpeg',annotations:{audience:['user','assistant']}}]);
  expect(result.structuredContent.coverage.map(c=>c.status)).toEqual(['returned','failed']);
 });
 it('normalizes Snap image/jpg thumbnails to the MCP JPEG MIME type',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Uint8Array([255,216,255]),{headers:{'content-type':'image/jpg'}})));
  const r=await inspectImages(['https://adsapi.snapchat.com/media/video_thumbnail?media_id=test']);
  expect(r.content.find(x=>x.type==='image')).toMatchObject({mimeType:'image/jpeg',data:'/9j/'});
 });
 it.each(['multipart/form-data','application/octet-stream'])('recovers raw PNG bytes mislabelled by Snap CDN as %s',async mime=>{
  const bytes=new Uint8Array([137,80,78,71,13,10,26,10]);
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(new ReadableStream({start(c){c.enqueue(bytes.slice(0,4));c.enqueue(bytes.slice(4));c.close();}}),{headers:{'content-type':mime}})));
  const r=await inspectImages(['https://storage.googleapis.com/ad-manager-creatives-production-us/media/test.png']);
  expect(r.content.find(x=>x.type==='image')).toMatchObject({mimeType:'image/png'});
  expect(r.structuredContent.images_returned).toBe(1);
 });
 it('does not accept an HTML or multipart envelope as an image despite the Snap CDN host',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response('--boundary\r\n<html>error</html>',{headers:{'content-type':'multipart/form-data'}})));
  const r=await inspectImages(['https://storage.googleapis.com/ad-manager-creatives-production-us/media/test.png']);
  expect(r.isError).toBe(true);expect(r.structuredContent.coverage[0].reason).toContain('signature');
 });
 it('does not extend multipart recovery to other allowed hosts',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Uint8Array([137,80,78,71,13,10,26,10]),{headers:{'content-type':'multipart/form-data'}})));
  expect((await inspectImages([url])).isError).toBe(true);
 });
 it('rejects Facebook HTML permalinks without fetching them',async()=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  const result=await inspectImages(['https://facebook.com/ads/image/?d=html']);
  expect(result.isError).toBe(true);expect(fetcher).not.toHaveBeenCalled();
  expect(JSON.stringify(result)).toContain('adAccountId');
 });
 it('refuses off-platform redirects before a second request',async()=>{
  const fetcher=vi.fn(async()=>new Response(null,{status:302,headers:{location:'https://127.0.0.1/private'}}));vi.stubGlobal('fetch',fetcher);
  expect((await inspectImages([url])).isError).toBe(true);expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('bounds streamed bytes even without content-length',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Uint8Array(IMAGE_BYTES_LIMIT+1),{headers:{'content-type':'image/png'}})));
  expect((await inspectImages([url])).isError).toBe(true);
 });
 it('refresh-by-ad cannot bypass endpoint scoping',async()=>{
  const account:BoundAccount={orgId:'org',clerkUserId:'user',plan:'team',orgCreatedAt:'2026-01-01',dev:false};
  const result=await callTool('show_creatives',{adAccountId:'123',adIds:['456']},account,vi.fn(async()=>[]) as never,{},'ga4',{ui:false});
  expect(result.isError).toBe(true);expect(JSON.stringify(result)).toContain('TOOL_NOT_ON_ENDPOINT');
 });
});
