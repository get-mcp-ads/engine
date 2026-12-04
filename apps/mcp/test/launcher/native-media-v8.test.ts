import { describe, expect, it, vi } from 'vitest';
import { bindNativeMedia, listAccountMedia, verifyNativeMedia, checkStepNativeMedia } from '../../src/launcher/native-media';
import { freezeMedia } from '../../src/launcher/frozen-media';
import { resolveArguments, validatePlan } from '../../src/launcher/policy';
import { metaPlan } from './fixtures';
import { assetSchema, type Asset } from '../../src/launcher/schema';
import type { ExecuteTool } from '../../src/launcher/engine';
const out=(v:unknown)=>({content:[{type:'text',text:JSON.stringify(v)}]});
const image=(id='hash',accountId='123'):Asset=>({id:'hero',name:'Saved image',mimeType:'image/png',native:{platform:'meta_ads',accountId,kind:'image',id}});
const call=()=>vi.fn<ExecuteTool>(async(_name,args)=>out({images:(args.hashes as string[]).map(hash=>({hash,width:1080,height:1080,url:'https://scontent.fbcdn.net/example'}))}));
function plan(){const p=metaPlan();p.assets=[image()];p.targets[0].steps.shift();(p.targets[0].steps.find(s=>s.id==='creative')!.arguments.spec as any).object_story_spec.link_data.image_hash={$asset:'hero',field:'nativeId'};return p;}
describe('native library references',()=>{
  it('reuses an account-owned image without R2 or byte quota and preserves a verified identity',async()=>{
    const c=call(),p=await bindNativeMedia(plan(),c),sql=vi.fn();
    const frozen=await freezeMedia(p,sql as any,{}, {plan:'pro'} as any,'native-lot');
    expect(sql).not.toHaveBeenCalled();expect(frozen.assets[0]).toMatchObject({nativeVerified:{width:1080,height:1080,signature:'hash'}});
    expect(()=>validatePlan(frozen)).not.toThrow();
    const t=p.targets[0],s=t.steps.find(s=>s.id==='creative')!;
    expect((resolveArguments(s,t,p).spec as any).object_story_spec.link_data.image_hash).toBe('hash');
    await checkStepNativeMedia(p,s,c);expect(c).toHaveBeenCalledTimes(2);
  });
  it('batches 200 native images',async()=>{
    const p=plan();p.assets=Array.from({length:200},(_,i)=>({...image('hash'+i),id:'m'+i}));const c=call();
    await bindNativeMedia(p,c);expect(c).toHaveBeenCalledTimes(2);expect(c.mock.calls.every(v=>(v[1].hashes as unknown[]).length===100)).toBe(true);
    await expect(freezeMedia(p,vi.fn() as any,{}, {plan:'enterprise'} as any,'lot')).resolves.toMatchObject({assets:p.assets});
  });
  it('blocks reuse in another account, another platform, or a non-media field',()=>{
    const p=plan(),t=p.targets[0],s=t.steps.find(s=>s.id==='creative')!;
    p.assets[0].native!.accountId='456';expect(()=>resolveArguments(s,t,p)).toThrow('same advertising account');
    p.assets[0].native!.accountId='123';p.assets[0].native!.platform='tiktok_ads';expect(()=>resolveArguments(s,t,p)).toThrow('same advertising account');
    p.assets[0].native!.platform='meta_ads';s.arguments={pageId:{$asset:'hero',field:'nativeId'}};expect(()=>resolveArguments(s,t,p)).toThrow('matching native creative media');
    s.arguments={image_hash:{$asset:'hero',field:'url'}};expect(()=>resolveArguments(s,t,p)).toThrow('nativeId');
  });
  it('refuses missing media, forged MIME kind and changed native signatures on continuation',async()=>{
    await expect(verifyNativeMedia([image()],async()=>out({images:[]}))).rejects.toThrow('missing');
    await expect(verifyNativeMedia([{...image(),mimeType:'video/mp4'}],call())).rejects.toThrow('different image/video');
    await expect(verifyNativeMedia([{...image(),nativeVerified:{width:640}}],call())).rejects.toThrow('changed after review');
    expect(assetSchema.safeParse({...image(),url:'https://example.com/a.png'}).success).toBe(false);
  });
  it('waits for account-scoped video readiness and never downloads a native video',async()=>{
    const a:Asset={id:'v',name:'v',mimeType:'video/mp4',native:{platform:'tiktok_ads',accountId:'456',id:'v1',kind:'video'}};
    await expect(verifyNativeMedia([a],async()=>out({videos:[{video_id:'v1',width:1080,height:1920}]}))).rejects.toThrow('processing');
    const c=vi.fn<ExecuteTool>(async()=>out({videos:[{video_id:'v1',width:1080,height:1920,duration_seconds:5}]}));
    expect((await verifyNativeMedia([a],c)).size).toBe(1);expect(c.mock.calls[0]).toEqual(['tiktok_get_asset_urls',{advertiserId:'456',videoIds:['v1']}]);
    a.native!.platform='meta_ads';await expect(verifyNativeMedia([a],async()=>out({ready:false}))).rejects.toThrow('not ready');
  });
  it('uses Google account-scoped asset IDs and cursor pagination without unbounded listing',async()=>{
    const c=vi.fn<ExecuteTool>(async()=>out({imageAssets:[{asset:{id:'18',name:'Hero',imageAsset:{fullSize:{widthPixels:640,heightPixels:640,url:'https://tpc.googlesyndication.com/x'}}}}]}));
    const page=await listAccountMedia({platform:'google_ads',accountId:'1234567890',kind:'image',limit:1,cursor:'20'},c);
    expect(c.mock.calls[0][1]).toMatchObject({beforeAssetId:'20',limit:1});expect(page.cursor).toBe('18');
    expect(page.files[0]).toMatchObject({native:{id:'18',accountId:'1234567890'},width:640});
    await expect(listAccountMedia({platform:'google_ads',accountId:'123',kind:'image',limit:10,cursor:'1 OR TRUE'},c)).rejects.toThrow('cursor');
    const p=plan(),t=p.targets[0];t.platform='google_ads';t.accountId='1234567890';p.assets[0]={id:'hero',name:'Hero',mimeType:'image/jpeg',native:page.files[0].native};
    const s={...t.steps[0],arguments:{asset:{$asset:'hero',field:'nativeId'}}};
    expect(resolveArguments(s,t,p).asset).toBe('customers/1234567890/assets/18');
  });
  it('returns honest library warnings and only advances provider-confirmed pages',async()=>{
    const page=await listAccountMedia({platform:'tiktok_ads',accountId:'456',kind:'image',limit:25},async()=>out({images:[],warnings:['Access unavailable']}));
    expect(page.files).toEqual([]);expect(page.cursor).toBeUndefined();expect(page.warnings).toEqual(['Access unavailable']);
  });
});
it('preserves Snapchat nested dimensions and the native content hash across review and reuse', async()=>{
  const account='e2388280-0000-4000-8000-000000000001',id='e2a55a9b-63c5-4040-9fb5-d30a76d028bd';
  const media={id,ad_account_id:account,type:'IMAGE',media_status:'READY',image_metadata:{width_px:1080,height_px:1920,image_format:'PNG'},hash:'original-content',download_link:'https://storage.googleapis.com/example'};
  const page=await listAccountMedia({platform:'snapchat_ads',accountId:account,kind:'image',limit:25},async()=>out({media:[{media}]}));
  expect(page.files[0]).toMatchObject({width:1080,height:1920,signature:'original-content',ready:true});
  const asset:Asset={id:'snap',name:'Saved Snap image',mimeType:'image/png',native:page.files[0].native,nativeVerified:{width:1080,height:1920,signature:'original-content'}};
  await expect(verifyNativeMedia([asset],async()=>out({ready:true,media:{...media,hash:'replaced-content'}}))).rejects.toThrow('changed after review');
  const video={...media,type:'VIDEO',image_metadata:undefined,video_metadata:{width_px:720,height_px:1280}};
  const videos=await listAccountMedia({platform:'snapchat_ads',accountId:account,kind:'video',limit:25},async()=>out({media:[{media:video}]}));
  expect(videos.files[0]).toMatchObject({width:720,height:1280,signature:'original-content'});
});

it('requests the original Meta video for playback but keeps a distinct native video reference',async()=>{
 const c=vi.fn<ExecuteTool>(async()=>out({videos:[{id:'987',title:'Original video',source:'https://video.fbcdn.net/original.mp4',thumbnail_preferred:{uri:'https://scontent.fbcdn.net/poster.jpg'}}]}));
 const page=await listAccountMedia({platform:'meta_ads',accountId:'123',kind:'video',limit:25},c);
 expect(c).toHaveBeenCalledWith('meta_list_ad_videos',{adAccountId:'123',limit:25,includeSource:true});
 expect(page.files[0]).toMatchObject({mimeType:'video/mp4',native:{kind:'video',id:'987'},playbackUrl:'https://video.fbcdn.net/original.mp4',previewUrl:'https://scontent.fbcdn.net/poster.jpg'});
 const p=metaPlan();p.assets=[{id:'video',name:'Original',mimeType:'video/mp4',native:page.files[0].native}];
 const step={id:'creative',tool:'meta_create_adcreative',label:'Video',phase:'build' as const,arguments:{spec:{object_story_spec:{video_data:{video_id:{$asset:'video',field:'nativeId'}}}}}};
 expect((resolveArguments(step,p.targets[0],p).spec as any).object_story_spec.video_data.video_id).toBe('987');
});
