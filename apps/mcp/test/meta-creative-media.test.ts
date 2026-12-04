import {describe,it,expect} from 'vitest';
import {metaCreativeMedia} from '../src/sources/meta_ads/platforms/meta/creative-media';
import {creativesFrom} from '../src/creatives';
import {getCreativeGallery} from '../src/creative-gallery';
import {ADAPTERS} from '../src/creative-performance';
const url = 'https://scontent.xx.fbcdn.net/cover.jpg';
describe('Meta ad media rather than uploaded/catalog inventory',()=>{
  it('excludes catalog templates even when Meta returns a product thumbnail',()=>{
    expect(metaCreativeMedia({product_set_id:'p',thumbnail_url:url,object_story_spec:{template_data:{image_url:'{{product.image_url}}'}}})).toEqual({format:'catalog_dpa',media:[]});
  });
  it.each(['image','video'])('retains an explicit %s collection cover, without catalog children',kind=>{
    const cover = kind==='image'?{link_data:{image_hash:'cover',product_set_id:'p',child_attachments:[{picture:'https://example.com/product'}]}}:{video_data:{video_id:'v',image_url:url},template_data:{product_set_id:'p'}};
    const result=metaCreativeMedia({object_story_spec:cover});
    expect(result.format).toBe('collection');expect(result.media).toHaveLength(1);
    expect(result.media[0]).toMatchObject(kind==='image'?{image_hash:'cover'}:{video_id:'v'});
  });
  it('keeps ordered mixed carousel media without substituting parent thumbnails',()=>{
    const {media,format}=metaCreativeMedia({thumbnail_url:url,object_story_spec:{link_data:{child_attachments:[{image_hash:'a'},{video_id:'v',picture:url},{image_hash:'b'}]}}});
    expect(format).toBe('carousel');expect(media.map(m=>m.media_id)).toEqual(['image:a','video:v','image:b']);expect(media[0].thumbnail_url).toBeUndefined();
  });
  it('preserves flexible media and the real ad name including extensions',()=>{
    const {media}=metaCreativeMedia({asset_feed_spec:{images:[{url},{url:url+'2'}],videos:[{video_id:'v',thumbnail_url:url}]}});
    const result=creativesFrom('meta_get_creative_assets',{assets:[{ad_id:'a',ad_name:'Real ad.mp4',creative_name:'upload.jpeg',media}]});
    expect(result).toHaveLength(3);expect(new Set(result.map(c=>c.id)).size).toBe(3);
    expect(result.every(c=>c.name==='Real ad.mp4' && c.nameSource==='ad')).toBe(true);
  });
  it('uses the ad ID rather than a filename if its name is unavailable',()=>{
    const [result]=creativesFrom('meta_get_creative_assets',{assets:[{ad_id:'a',creative_name:'upload.png',media:[{media_id:'image:x',image_url:url}]}]});
    expect(result.name).toContain('a');expect(result.name).not.toContain('upload');
  });
  it('pages through DPA-only ads to find ad-linked visuals without reports',async()=>{
    const calls:string[]=[];
    const result=await getCreativeGallery(async(name,args)=>{calls.push(name);return args.cursor?{assets:[{ad_id:'a',ad_name:'Business ad',media:[{media_id:'image:x',image_url:url}]}]}:{assets:[{ad_id:'dpa',creative_format:'catalog_dpa',media:[]}],paging:{next:'https://graph.facebook.com/next',cursors:{after:'cursor'}}};},{platform:'meta_ads',account_id:'123',media_type:'all',limit:10});
    expect(calls).toEqual(['meta_get_creative_assets','meta_get_creative_assets']);expect(result.creatives[0].name).toBe('Business ad');expect(result.coverage).toMatchObject({excludedCatalogAds:1});
  });
  it('keeps carousel media with shared ad metrics, excludes DPA cards and prefers current names',async()=>{
    const result=await ADAPTERS.meta_ads!(async name=>name==='meta_get_insights'?{data:[{ad_id:'a',ad_name:'Old name',spend:10,impressions:100},{ad_id:'dpa',spend:20,impressions:200}]}:name==='meta_get_account_details'?{currency:'EUR'}:{assets:[{ad_id:'a',ad_name:'Actual ad',media:[{media_id:'1',image_url:url},{media_id:'2',image_url:url+'2'}]},{ad_id:'dpa',creative_format:'catalog_dpa',media:[]}]},{accountId:'123',since:'2026-07-01',until:'2026-07-31',metrics:['spend','impressions'],limit:10});
    expect(result.creatives).toHaveLength(2);expect(result.creatives.every(c=>c.name==='Actual ad' && c.sharesAdWith===1 && c.metrics.spend===10)).toBe(true);expect(result.totals?.spend).toBe(30);
  });
  it('names a collection as a collection, image or video alike, and keeps catalog-only ads out',async()=>{
    const result=await ADAPTERS.meta_ads!(async name=>name==='meta_get_insights'?{data:[{ad_id:'col',ad_name:'Collection ad',spend:30,impressions:300},{ad_id:'one',ad_name:'Single ad',spend:10,impressions:100}]}:name==='meta_get_account_details'?{currency:'EUR'}:{assets:[
      {ad_id:'col',ad_name:'Collection ad',creative_format:'collection',media:[{media_id:'video:9',video_id:'9',thumbnail_url:url}]},
      {ad_id:'one',ad_name:'Single ad',creative_format:'single',media:[{media_id:'image:1',image_url:url}]}]},{accountId:'123',since:'2026-07-01',until:'2026-07-31',metrics:['spend'],limit:10});
    expect(result.creatives.map(c=>[c.name,c.kind,c.format])).toEqual([['Collection ad','video','collection'],['Single ad','image','single']]);
  });
});

import {vi,afterEach} from 'vitest';
import {collect} from '../src/registry';
afterEach(()=>vi.unstubAllGlobals());
it('resolves ad image hashes and Page-hosted video sources through the real handler without exposing Page tokens',async()=>{
  const requested:URL[]=[];
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
    const u=new URL(String(input));requested.push(u);
    const path=u.pathname;
    const body=path.endsWith('/ads')?{data:[{id:'ad',name:'Business Manager ad',creative:{id:'creative',name:'file.mov',object_story_spec:{page_id:'page',link_data:{child_attachments:[{image_hash:'h'},{video_id:'vid',picture:url}]}}}}]}:
      path.endsWith('/adimages')?{data:[{hash:'h',permalink_url:url}]}:
      path.endsWith('/page')?{access_token:'page-secret'}:
      path.endsWith('/vid')?(new Headers(init?.headers).get('Authorization')==='Bearer page-secret'?{id:'vid',picture:url,source:'https://video.xx.fbcdn.net/v.mp4'}:{id:'vid',picture:url,from:{id:'page'}}):{};
    return new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
  }));
  const tool=collect('meta_ads',{accessToken:'user-secret'}).find(t=>t.name==='meta_get_creative_assets')!;
  const result=await tool.handler({adAccountId:'123',adIds:['ad'],limit:10}) as {content:{text:string}[]};
  const payload=JSON.parse(result.content[0].text);
  const media=creativesFrom('meta_get_creative_assets',payload);
  expect(media).toHaveLength(2);expect(media.every(c=>c.name==='Business Manager ad')).toBe(true);
  expect(media.find(c=>c.kind==='video')?.video).toBe('https://video.xx.fbcdn.net/v.mp4');
  expect(JSON.stringify(result)).not.toContain('page-secret');
  expect(requested.find(u=>u.pathname.endsWith('/ads'))?.searchParams.get('filtering')).toBe(JSON.stringify([{field:'id',operator:'IN',value:['ad']}]));
  expect(requested.every(u=>!u.searchParams.has('ids'))).toBe(true);
  expect(requested.find(u=>u.pathname.endsWith('/adimages'))?.searchParams.get('hashes')).toBe('["h"]');
});
it('recovers historical ads omitted from account inventory by their exact ID',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
    const u=new URL(String(input));
    return new Response(JSON.stringify(u.pathname.endsWith('/ads')?{data:[]}:{id:'historical',account_id:'123',name:'Historical ad',creative:{id:'c',image_url:url}}),{headers:{'content-type':'application/json'}});
  }));
  const tool=collect('meta_ads',{accessToken:'test'}).find(t=>t.name==='meta_get_creative_assets')!;
  const result=await tool.handler({adAccountId:'123',adIds:['historical'],limit:10}) as {content:{text:string}[]};
  expect(creativesFrom('meta_get_creative_assets',JSON.parse(result.content[0].text))[0]).toMatchObject({name:'Historical ad',nameSource:'ad',thumbnail:url});
});

it('preserves native video IDs for lazy playback in libraries, galleries and performance cards', async () => {
  const library = creativesFrom('meta_list_ad_videos', {videos:[{id:'native-video',title:'upload.mp4',picture:url}]});
  expect(library[0]).toMatchObject({kind:'video',videoId:'native-video'});
  const payload = {assets:[{ad_id:'ad',ad_name:'Real ad name',media:[{media_id:'video:native-video',video_id:'native-video',thumbnail_url:url}]}]};
  const gallery = await getCreativeGallery(async()=>payload,{platform:'meta_ads',account_id:'123',media_type:'all',limit:10});
  expect(gallery.creatives[0]).toMatchObject({id:'ad/video:native-video',name:'Real ad name',videoId:'native-video'});
  const report = await ADAPTERS.meta_ads!(async name=>name==='meta_get_insights'?{data:[{ad_id:'ad',spend:10,impressions:100}]}:name==='meta_get_account_details'?{currency:'EUR'}:payload,{accountId:'123',since:'2026-07-01',until:'2026-07-31',metrics:['spend'],limit:10});
  expect(report.creatives[0]).toMatchObject({videoId:'native-video',name:'Real ad name'});
});

it('keeps media links distinct from ad destinations across Meta and Pinterest',async()=>{
 const destination='https://fb.com/canvas_doc/123';
 const payload={assets:[{ad_id:'ad',ad_name:'Business ad',link_url:destination,media:[{media_id:'image:x',image_url:url}]}]};
 const gallery=await getCreativeGallery(async()=>payload,{platform:'meta_ads',account_id:'123',media_type:'all',limit:10});
 expect(gallery.creatives[0]).toMatchObject({link:url,assetUrl:url,landingPageUrl:destination});
 const [pin]=creativesFrom('pinterest_list_ad_creatives',{creatives:[{adId:'p',pinTitle:'Pin',mediaType:'VIDEO',thumbnailUrl:'https://i.pinimg.com/cover.jpg',videoUrl:'https://i.pinimg.com/asset.mp4',destinationUrl:'https://shop.example/product'}]});
 expect(pin).toMatchObject({link:'https://i.pinimg.com/asset.mp4',assetUrl:'https://i.pinimg.com/asset.mp4',landingPageUrl:'https://shop.example/product'});
 const [video]=creativesFrom('meta_list_ad_videos',{videos:[{id:'v',picture:url,source:'https://video.xx.fbcdn.net/asset.mp4',permalink_url:'https://facebook.com/watch?v=v'}]});
 expect(video.link).toBe(video.video);
 const [previewOnly]=creativesFrom('meta_list_ad_videos',{videos:[{id:'v',picture:url,permalink_url:'https://facebook.com/watch?v=v'}]});
 expect(previewOnly.assetUrl).toBeNull();expect(previewOnly.link).toBeNull();
});

it('refreshes every exact hash, replacing Facebook HTML and stale previews with full CDN files',async()=>{
  const html='https://www.facebook.com/ads/image/?d=HTML';
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
    const u=new URL(String(input));
    return Response.json(u.pathname.endsWith('/ads')?{data:[{id:'123',name:'Actual ad',creative:{id:'c',asset_feed_spec:{images:[{hash:'h1',url:html},{hash:'h2',url:url+'expired'}]}}}]}:
      {data:[{hash:'h1',permalink_url:html,url:url+'fresh1'},{hash:'h2',permalink_url:html,url:url+'fresh2'}]});
  }));
  const tool=collect('meta_ads',{accessToken:'test'}).find(t=>t.name==='meta_get_creative_assets')!;
  const result=await tool.handler({adAccountId:'123',adIds:['123'],limit:1}) as {content:{text:string}[]};
  const media=creativesFrom('meta_get_creative_assets',JSON.parse(result.content[0].text));
  expect(media.map(m=>m.thumbnail)).toEqual([url+'fresh1',url+'fresh2']);
  expect(media.every(m=>m.name==='Actual ad')).toBe(true);
});

it('recovers a video even when the user-token node read fails and from is unavailable',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
    const u=new URL(String(input));
    if(u.pathname.endsWith('/ads'))return Response.json({data:[{id:'123',name:'Video ad',creative:{id:'c',object_story_spec:{page_id:'456',video_data:{video_id:'789'}}}}]});
    if(u.pathname.endsWith('/456'))return Response.json({access_token:'page-secret'});
    if(new Headers(init?.headers).get('Authorization')==='Bearer page-secret')return Response.json({id:'789',source:'https://video.xx.fbcdn.net/video.mp4'});
    return Response.json({error:{message:'Page token required',code:100}},{status:400});
  }));
  const tool=collect('meta_ads',{accessToken:'test'}).find(t=>t.name==='meta_get_creative_assets')!;
  const result=await tool.handler({adAccountId:'123',adIds:['123'],limit:1}) as {content:{text:string}[]};
  const [media]=creativesFrom('meta_get_creative_assets',JSON.parse(result.content[0].text));
  expect(media).toMatchObject({name:'Video ad',videoId:'789',pageId:'456',thumbnail:null,video:'https://video.xx.fbcdn.net/video.mp4'});
  expect(JSON.stringify(result)).not.toContain('page-secret');
});

it('does not pass HTML-only image library permalinks as image bytes',()=>{
  expect(creativesFrom('meta_list_ad_images',{images:[{hash:'h',permalink_url:'https://facebook.com/ads/image/?d=html'}]})).toEqual([]);
});

it('excludes an exact ad fallback belonging to another account',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>Response.json(String(input).includes('/ads?')?{data:[]}:{id:'999',account_id:'other',name:'Other client',creative:{id:'c',image_url:url}})));
  const tool=collect('meta_ads',{accessToken:'test'}).find(t=>t.name==='meta_get_creative_assets')!;
  const result=await tool.handler({adAccountId:'123',adIds:['999'],limit:1}) as {content:{text:string}[]};
  const payload=JSON.parse(result.content[0].text);
  expect(payload.assets).toEqual([]);expect(JSON.stringify(result)).not.toContain('Other client');
  expect(payload.warnings.some((w:{message:string})=>w.message.includes('owning account'))).toBe(true);
});
