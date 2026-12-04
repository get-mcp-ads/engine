export type Dimensions = { width: number; height: number };
const valid=(width:number,height:number):Dimensions|undefined=>Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0&&width<=100_000&&height<=100_000?{width,height}:undefined;
function exifOrientation(bytes:Uint8Array):number|undefined {
  if(bytes.length<14||String.fromCharCode(...bytes.subarray(0,6))!=='Exif\x00\x00')return;
  const data=bytes.subarray(6),v=new DataView(data.buffer,data.byteOffset,data.byteLength);
  const little=data[0]===73&&data[1]===73;if(!little&&!(data[0]===77&&data[1]===77))return;
  try {
    if(v.getUint16(2,little)!==42)return;
    const offset=v.getUint32(4,little),count=v.getUint16(offset,little);
    if(count>1024||offset+2+12*count>data.length)return;
    for(let i=0;i<count;i++){
      const pos=offset+2+12*i;
      if(v.getUint16(pos,little)===0x112&&v.getUint16(pos+2,little)===3&&v.getUint32(pos+4,little)===1){const orientation=v.getUint16(pos+8,little);return orientation>=1&&orientation<=8?orientation:undefined;}
    }
  }catch{return;}
}
export function imageDimensions(bytes:Uint8Array,mime:string):Dimensions|undefined {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),text=(offset:number,size:number)=>String.fromCharCode(...bytes.subarray(offset,offset+size));
  try {
    if(mime==='image/png'&&text(12,4)==='IHDR')return valid(view.getUint32(16),view.getUint32(20));
    if(mime==='image/gif'&&/^GIF8[79]a/.test(text(0,6)))return valid(view.getUint16(6,true),view.getUint16(8,true));
    if(mime==='image/webp'&&text(0,4)==='RIFF'&&text(8,4)==='WEBP') {
      const n24=(i:number)=>bytes[i]+bytes[i+1]*256+bytes[i+2]*65536;
      if(text(12,4)==='VP8X')return valid(1+n24(24),1+n24(27));
      if(text(12,4)==='VP8 '&&text(23,3)==='\x9d\x01\x2a')return valid(view.getUint16(26,true)&16383,view.getUint16(28,true)&16383);
      if(text(12,4)==='VP8L'&&bytes[20]===47){const n=view.getUint32(21,true);return valid((n&16383)+1,((n>>>14)&16383)+1);}
    }
    if(mime==='image/jpeg'&&bytes[0]===255&&bytes[1]===216) {
      let orientation:number|undefined;
      for(let i=2;i+4<=bytes.length;){
        if(bytes[i++]!==255)return;while(bytes[i]===255)i++;const marker=bytes[i++];
        if(marker===0xd9||marker===0xda)return;if(marker===0x01||marker>=0xd0&&marker<=0xd7)continue;
        const size=view.getUint16(i);if(size<2||i+size>bytes.length)return;
        if(marker===0xe1)orientation=exifOrientation(bytes.subarray(i+2,i+size))??orientation;
        if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){
          const width=view.getUint16(i+5),height=view.getUint16(i+3);return orientation&&orientation>=5?valid(height,width):valid(width,height);
        }
        i+=size;
      }
    }
  } catch { return; }
}
function boxes(bytes:Uint8Array) {
  const result:{type:string;body:Uint8Array}[]=[],v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  for(let i=0;i+8<=bytes.length&&result.length<256;){
    let size=v.getUint32(i),head=8;const type=String.fromCharCode(...bytes.subarray(i+4,i+8));
    if(size===1){if(i+16>bytes.length)return [];size=Number(v.getBigUint64(i+8));head=16;}if(size===0)size=bytes.length-i;
    if(!Number.isSafeInteger(size)||size<head||i+size>bytes.length)return [];
    result.push({type,body:bytes.subarray(i+head,i+size)});i+=size;
  }return result;
}
export function mp4Dimensions(moov:Uint8Array):Dimensions|undefined {
  for(const track of boxes(moov).filter(b=>b.type==='trak')){
    const children=boxes(track.body),tkhd=children.find(b=>b.type==='tkhd')?.body,mdia=children.find(b=>b.type==='mdia')?.body;
    const handler=mdia&&boxes(mdia).find(b=>b.type==='hdlr')?.body;
    if(!tkhd||!handler||String.fromCharCode(...handler.subarray(8,12))!=='vide')continue;
    const matrix=tkhd[0]===1?52:tkhd[0]===0?40:-1;
    if(matrix<0||tkhd.length<matrix+44)return;
    const v=new DataView(tkhd.buffer,tkhd.byteOffset,tkhd.byteLength),width=v.getUint32(matrix+36)/65536,height=v.getUint32(matrix+40)/65536;
    const rotate=Math.abs(v.getInt32(matrix+4))===65536&&Math.abs(v.getInt32(matrix+12))===65536&&v.getInt32(matrix)===0&&v.getInt32(matrix+16)===0;
    return rotate?valid(height,width):valid(width,height);
  }
}
export async function storedDimensions(bucket:R2Bucket,key:string,mime:string,size:number):Promise<Dimensions|undefined> {
  const range=async(offset:number,length:number)=>{
    const object=await bucket.get(key,{range:{offset,length}});if(!object)return undefined;
    const reader=object.body.getReader(),out=new Uint8Array(length);let used=0;
    try{while(used<length){const part=await reader.read();if(part.done)break;const n=Math.min(length-used,part.value.length);out.set(part.value.subarray(0,n),used);used+=n;}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    return out.subarray(0,used);
  };
  if(mime.startsWith('image/')){const head=await range(0,Math.min(size,262144));return head&&imageDimensions(head,mime);}
  if(!['video/mp4','video/quicktime'].includes(mime))return;
  let offset=0;
  for(let count=0;offset+8<=size&&count<64;count++){
    const head=await range(offset,Math.min(16,size-offset));if(!head||head.length<8)return;
    const v=new DataView(head.buffer,head.byteOffset,head.byteLength);let length=v.getUint32(0),header=8;
    if(length===1){if(head.length<16)return;length=Number(v.getBigUint64(8));header=16;}if(length===0)length=size-offset;
    if(!Number.isSafeInteger(length)||length<header||offset+length>size)return;
    if(String.fromCharCode(...head.subarray(4,8))==='moov'){
      if(length>4*1024*1024)return;
      const body=await range(offset+header,length-header);return body&&mp4Dimensions(body);
    }offset+=length;
  }
}
