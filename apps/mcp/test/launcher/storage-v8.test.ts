import { describe,it,expect,vi } from 'vitest';
import { createHash } from 'node:crypto';
import { storeStream,parseByteRange,checkMediaSize } from '../../src/launcher/storage';
import { resolveFolder } from '../../src/launcher/cloud';
import { LAUNCHER_LIMITS,MEDIA_PART_BYTES } from '@get-mcp-ads/db/launcher';
import { toolAllowed } from '../../src/tool-access';
function fixture(size:number,mime='video/mp4') {
  let remaining=size,first=true;
  const hash=createHash('sha256');
  const stream=new ReadableStream<Uint8Array>({pull(c){if(!remaining){c.close();return;}const bytes=new Uint8Array(Math.min(1024*1024,remaining));if(first){bytes.set(mime==='video/mp4'?[0,0,0,24,102,116,121,112,105,115,111,109]:[137,80,78,71,13,10,26,10,0,0,0,0]);first=false;}remaining-=bytes.length;hash.update(bytes);c.enqueue(bytes);}});
  return {stream,hash};
}
function bucket() {
  const sizes:number[]=[];
  const upload={uploadId:'multipart-test',uploadPart:vi.fn(async(n:number,bytes:Uint8Array)=>{sizes.push(bytes.length);return {partNumber:n,etag:'etag-'+n};}),complete:vi.fn(async()=>({})),abort:vi.fn(async()=>{})};
  return {value:{createMultipartUpload:vi.fn(async()=>upload)} as unknown as R2Bucket,upload,sizes};
}
describe('V8 bounded media transport',()=>{
  it('rejects unsupported source types before reading any original',()=>{
    for(const mime of ['application/pdf','image/svg+xml','text/html','application/octet-stream'])expect(()=>checkMediaSize(mime,100)).toThrow('not supported');
  });
  it('measures received bytes on an interruption before the first R2 part is flushed',async()=>{
    const r2=bucket(),measured=vi.fn(),bytes=new Uint8Array(1234);let reads=0;
    const stream=new ReadableStream<Uint8Array>({pull(c){if(reads++===0)c.enqueue(bytes);else c.error(new TypeError('Interrupted source'));}});
    await expect(storeStream(r2.value,'partial',stream,'video/mp4',2000,new Date(Date.now()+60000).toISOString(),{measured})).rejects.toThrow('Interrupted');
    expect(measured).toHaveBeenCalledWith(expect.objectContaining({receivedBytes:1234,storedBytes:0,r2ClassA:1,aborted:true,completed:false}));
    expect(r2.upload.uploadPart).not.toHaveBeenCalled();
  });
  it('streams a 500 MB video in bounded parts and verifies its complete digest',async()=>{
    const r2=bucket(),file=fixture(500_000_000);
    const saved=await storeStream(r2.value,'private',file.stream,'video/mp4',500_000_000,new Date(Date.now()+60000).toISOString());
    expect(saved.sha256).toBe(file.hash.digest('hex'));
    expect(r2.sizes.reduce((n,b)=>n+b,0)).toBe(500_000_000);
    expect(Math.max(...r2.sizes)).toBe(MEDIA_PART_BYTES);
    expect(r2.upload.complete).toHaveBeenCalledOnce();expect(r2.upload.abort).not.toHaveBeenCalled();
  },20000);
  it.each([25,100,200])('streams a lot of %i images without combining originals in memory',async count=>{
    const r2=bucket();for(let i=0;i<count;i++)await storeStream(r2.value,'file-'+i,fixture(10000,'image/png').stream,'image/png',10000,new Date(Date.now()+60000).toISOString());
    expect(r2.upload.complete).toHaveBeenCalledTimes(count);expect(Math.max(...r2.sizes)).toBe(10000);
  });
  it('aborts rather than accepting truncated or growing files',async()=>{
    for(const actual of [1024,4096]){const r2=bucket();await expect(storeStream(r2.value,'x',fixture(actual).stream,'video/mp4',2048,new Date(Date.now()+60000).toISOString())).rejects.toThrow(/incomplete|changed/);expect(r2.upload.abort).toHaveBeenCalledOnce();expect(r2.upload.complete).not.toHaveBeenCalled();}
  });
  it('rejects executable content claiming to be an image',async()=>{
    const r2=bucket(),bytes=new TextEncoder().encode('<html><script>alert(1)</script></html>');
    await expect(storeStream(r2.value,'x',new ReadableStream({start(c){c.enqueue(bytes);c.close();}}),'image/png',bytes.length,new Date(Date.now()+60000).toISOString())).rejects.toThrow('bytes');expect(r2.upload.abort).toHaveBeenCalledOnce();
  });
  it('does not complete storage when source revision verification fails',async()=>{
    const r2=bucket();await expect(storeStream(r2.value,'x',fixture(1024).stream,'video/mp4',1024,new Date(Date.now()+60000).toISOString(),{verify:async()=>{throw new Error('changed');}})).rejects.toThrow('changed');expect(r2.upload.complete).not.toHaveBeenCalled();
  });
  it('supports valid suffix/open ranges and rejects multiple or invalid ranges',()=>{
    expect(parseByteRange('bytes=-10',100)).toEqual({offset:90,length:10});expect(parseByteRange('bytes=90-',100)).toEqual({offset:90,length:10});expect(parseByteRange('bytes=0-999',100)).toEqual({offset:0,length:100});
    for(const value of ['bytes=100-','bytes=2-1','bytes=0-1,3-4','bytes=-0'])expect(()=>parseByteRange(value,100)).toThrow();
  });
  it('opens the Launcher on every plan with the same limits',()=>{
    for(const plan of ['free','pro','team','enterprise'] as const){expect(toolAllowed('prepare_campaign_launch',plan)).toBe(true);expect(LAUNCHER_LIMITS[plan]).toEqual(LAUNCHER_LIMITS.enterprise);}
    expect(LAUNCHER_LIMITS.enterprise.files).toBe(200);
    expect(LAUNCHER_LIMITS.enterprise.monthlyAds).toBeNull();
  });
  it('resolves only supported folder locations',()=>{
    expect(resolveFolder('google_drive','https://drive.google.com/drive/folders/abc_123?resourcekey=key')).toEqual({path:'abc_123',resourceKey:'key'});
    expect(resolveFolder('dropbox','https://www.dropbox.com/home/Assets')).toEqual({path:'/Assets'});
    expect(resolveFolder('dropbox','https://www.dropbox.com/scl/fo/id?rlkey=a').sharedLink).toContain('rlkey=a');
    for(const input of ['https://evil.example/home/Assets','https://dropbox.com@evil.example/home/Assets'])expect(()=>resolveFolder('dropbox',input)).toThrow();
  });
});
