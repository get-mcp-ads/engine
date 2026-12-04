import { createHash } from 'node:crypto';
import { MEDIA_PART_BYTES, MEDIA_FILE_LIMITS } from '@get-mcp-ads/db/launcher';
import { MediaError } from './cloud';
import { isMp3Head } from '../mp3';

export function checkMediaHead(data:Uint8Array,mime:string) {
  const head=String.fromCharCode(...data.subarray(0,12));
  const valid=mime==='image/png'?head.startsWith('\x89PNG\r\n\x1a\n'):mime==='image/jpeg'?data[0]===255&&data[1]===216:
    mime==='image/gif'?/^GIF8[79]a/.test(head):mime==='image/webp'?head.startsWith('RIFF')&&head.slice(8,12)==='WEBP':
    mime==='video/webm'?data[0]===26&&data[1]===69&&data[2]===223&&data[3]===163:
    mime==='audio/mpeg'?isMp3Head(data):
    ['video/mp4','video/quicktime'].includes(mime)&&['ftyp','moov','mdat','wide'].includes(head.slice(4,8));
  if(!valid)throw new MediaError('MEDIA_TYPE','The file bytes do not match the selected image/video type.');
}
export function checkMediaSize(mime:string,size:number) {
  if(!['image/png','image/jpeg','image/gif','image/webp','video/mp4','video/webm','video/quicktime','audio/mpeg'].includes(mime))throw new MediaError('MEDIA_TYPE','This file type is not supported. Select a JPEG, PNG, GIF, WebP, MP4, MOV or WebM file, or an MP3 music file.');
  const limit=mime.startsWith('image/')?MEDIA_FILE_LIMITS.image:mime.startsWith('audio/')?MEDIA_FILE_LIMITS.audio:MEDIA_FILE_LIMITS.video;
  if(!Number.isSafeInteger(size)||size<12||size>limit)throw new MediaError('MEDIA_SIZE',`This file must be between 12 and ${limit} bytes. Replace or compress it; changing plan does not change the per-file limit.`);
}
export type TransferMeasure = {receivedBytes:number;storedBytes:number;r2ClassA:number;aborted:boolean;completed:boolean;elapsedMs:number};
export async function storeStream(bucket:R2Bucket,key:string,stream:ReadableStream<Uint8Array>,mime:string,size:number,expiresAt:string,hooks:{started?:(id:string)=>Promise<void>;part?:(part:R2UploadedPart,total:number)=>Promise<void>;verify?:()=>Promise<void>;measured?:(measure:TransferMeasure)=>Promise<void>}={}) {
  checkMediaSize(mime,size);
  const startedAt=Date.now();let r2ClassA=1,aborted=false,completed=false;
  const upload=await bucket.createMultipartUpload(key,{httpMetadata:{contentType:mime},customMetadata:{expiresAt}});
  const reader=stream.getReader(), hash=createHash('sha256');
  let total=0,flushed=0,used=0,index=1,headChecked=false;
  const buffer=new Uint8Array(MEDIA_PART_BYTES),parts:R2UploadedPart[]=[];
  async function flush() {
    if(!headChecked){checkMediaHead(buffer.subarray(0,used),mime);headChecked=true;}
    r2ClassA++;const part=await upload.uploadPart(index++,buffer.subarray(0,used));parts.push(part);
    flushed+=used;await hooks.part?.(part,flushed);used=0;
  }
  try {
    await hooks.started?.(upload.uploadId);
    while(true){
      if(Date.parse(expiresAt)<=Date.now())throw new MediaError('MEDIA_EXPIRED','The temporary import expired.');
      const {done,value}=await reader.read(); if(done)break;
      total+=value.byteLength;if(total>size)throw new MediaError('SOURCE_CHANGED','The source size changed during import. Select its new version.');
      hash.update(value);
      for(let offset=0;offset<value.length;){const n=Math.min(buffer.length-used,value.length-offset);buffer.set(value.subarray(offset,offset+n),used);used+=n;offset+=n;if(used===buffer.length)await flush();}
    }
    if(total!==size)throw new MediaError('SOURCE_CHANGED','The source was incomplete or changed during import.');
    if(used)await flush();
    await hooks.verify?.();
    const sha256=hash.digest('hex');
    r2ClassA++;await upload.complete(parts);completed=true;
    return {sha256,byteLength:total,parts:parts.length};
  } catch(error){await reader.cancel().catch(()=>{});await upload.abort().then(()=>{aborted=true;}).catch(()=>{});throw error;}
  finally{reader.releaseLock();await hooks.measured?.({receivedBytes:total,storedBytes:flushed,r2ClassA,aborted,completed,elapsedMs:Date.now()-startedAt});}
}
export function parseByteRange(value:string|null,size:number) {
  if(!value)return null;
  const m=/^bytes=(\d*)-(\d*)$/.exec(value); if(!m||(!m[1]&&!m[2]))throw new Error('Invalid range');
  const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
  const end=m[1]&&m[2]?Math.min(Number(m[2]),size-1):size-1;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||start>=size)throw new Error('Invalid range');
  return {offset:start,length:end-start+1};
}
