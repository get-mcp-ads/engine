import { expect,it,vi } from 'vitest';
import { imageDimensions,mp4Dimensions,storedDimensions } from '../../src/launcher/media-dimensions';
import { validateCreativeGroups } from '../../src/launcher/creative-groups';
import { metaPlan,googlePlan } from './fixtures';
const png=(w:number,h:number)=>{const b=Buffer.alloc(24);b.write('\x89PNG\r\n\x1a\n',0,'latin1');b.write('IHDR',12);b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);return b;};
const box=(name:string,body:Buffer)=>{const h=Buffer.alloc(8);h.writeUInt32BE(body.length+8);h.write(name,4);return Buffer.concat([h,body]);};
const moov=(rotate=false)=>{const header=Buffer.alloc(84);header.writeUInt32BE(1920*65536,76);header.writeUInt32BE(1080*65536,80);if(rotate){header.writeInt32BE(65536,44);header.writeInt32BE(-65536,52);}const handler=Buffer.alloc(12);handler.write('vide',8);return box('trak',Buffer.concat([box('tkhd',header),box('mdia',box('hdlr',handler))]));};
it('reads PNG/JPEG/GIF dimensions and rejects truncated or invalid metadata',()=>{
  expect(imageDimensions(png(1080,1920),'image/png')).toEqual({width:1080,height:1920});
  const jpeg=Buffer.from([255,216,255,224,0,4,0,0,255,192,0,8,8,4,56,7,128,0]);
  expect(imageDimensions(jpeg,'image/jpeg')).toEqual({width:1920,height:1080});
  const gif=Buffer.from('GIF89a000000','ascii');gif.writeUInt16LE(640,6);gif.writeUInt16LE(480,8);expect(imageDimensions(gif,'image/gif')).toEqual({width:640,height:480});
  expect(imageDimensions(png(0,4),'image/png')).toBeUndefined();expect(imageDimensions(jpeg.subarray(0,14),'image/jpeg')).toBeUndefined();
});
it('reads MP4 track dimensions and display rotation without treating audio tracks as video',()=>{
  expect(mp4Dimensions(moov())).toEqual({width:1920,height:1080});expect(mp4Dimensions(moov(true))).toEqual({width:1080,height:1920});
  const audio=moov();audio.write('soun',audio.indexOf('vide'));expect(mp4Dimensions(audio)).toBeUndefined();
});
it('honors JPEG EXIF display rotation and safely ignores malformed EXIF offsets',()=>{
  const exif=Buffer.alloc(32);exif.write('Exif\x00\x00',0,'latin1');exif.write('II',6);exif.writeUInt16LE(42,8);exif.writeUInt32LE(8,10);exif.writeUInt16LE(1,14);exif.writeUInt16LE(0x112,16);exif.writeUInt16LE(3,18);exif.writeUInt32LE(1,20);exif.writeUInt16LE(6,24);
  const header=Buffer.from([255,216,255,225,0,34]),sof=Buffer.from([255,192,0,8,8,4,56,7,128,0]);
  expect(imageDimensions(Buffer.concat([header,exif,sof]),'image/jpeg')).toEqual({width:1080,height:1920});
  exif.writeUInt32LE(0xfffffff0,10);expect(imageDimensions(Buffer.concat([header,exif,sof]),'image/jpeg')).toEqual({width:1920,height:1080});
});
it('skips a 500 MB mdat body and reads only bounded movie metadata',async()=>{
  const end=box('moov',moov()),large=500_000_000,head=Buffer.alloc(16);head.writeUInt32BE(large);head.write('mdat',4);
  const get=vi.fn(async(_key:string,opts:any)=>{const {offset,length}=opts.range;const source=offset===0?head:offset===large?end:offset===large+8?end.subarray(8):Buffer.alloc(0);const bytes=source.subarray(0,length);return {body:new ReadableStream({start(c){c.enqueue(bytes);c.close();}})};});
  expect(await storedDimensions({get} as any,'media','video/mp4',large+end.length)).toEqual({width:1920,height:1080});
  expect(get).toHaveBeenCalledTimes(3);expect(get.mock.calls.reduce((n,c)=>n+c[1].range.length,0)).toBeLessThan(200);
});
it('blocks a fabricated ratio and an unbound placement even when the native media references match',()=>{
  const p=metaPlan();p.assets[0].bytesBase64=png(1080,1080).toString('base64');
  p.creativeGroups=[{id:'creative',label:'Hero',format:'image',media:[{assetId:'hero',role:'variant',ratio:'1:1'}],uses:[{targetId:'meta',stepId:'creative'}]}];
  expect(()=>validateCreativeGroups(p)).not.toThrow();p.creativeGroups[0].media[0].ratio='9:16';expect(()=>validateCreativeGroups(p)).toThrow('differs from the original');
  p.creativeGroups[0].media[0].ratio='1:1';p.creativeGroups[0].media[0].placement='instagram.story';expect(()=>validateCreativeGroups(p)).toThrow('not bound');
});
it('follows the Meta image label into the exact asset customization placement rule',()=>{
  const p=metaPlan(),s=p.targets[0].steps.find(s=>s.id==='creative')!;
  s.arguments.spec={asset_feed_spec:{images:[{hash:{$ref:'image#/result/images/*/hash',sample:'h'},adlabels:[{name:'story'}]}],asset_customization_rules:[{image_label:{name:'story'},customization_spec:{publisher_platforms:['instagram'],instagram_positions:['story']}}]}};
  p.creativeGroups=[{id:'creative',label:'Hero',format:'image',media:[{assetId:'hero',role:'variant',placement:'instagram.story'}],uses:[{targetId:'meta',stepId:'creative'}]}];
  expect(()=>validateCreativeGroups(p)).not.toThrow();p.creativeGroups[0].media[0].placement='facebook.feed';expect(()=>validateCreativeGroups(p)).toThrow('not bound');
});
it('rejects a square variant put into Google’s landscape marketing field',()=>{
  const p=googlePlan(),s=p.targets[0].steps[0];p.assets[0].bytesBase64=png(1080,1080).toString('base64');
  p.creativeGroups=[{id:'creative',label:'Hero',format:'image',media:[{assetId:'hero',role:'variant',ratio:'1:1'}],uses:[{targetId:'google',stepId:'build'}]}];
  expect(()=>validateCreativeGroups(p)).toThrow('Google native image field');
  const ad=(s.arguments.operations as any[]).at(-1).create.ad.demandGenMultiAssetAd;ad.squareMarketingImages=ad.marketingImages;delete ad.marketingImages;
  expect(()=>validateCreativeGroups(p)).not.toThrow();
});
