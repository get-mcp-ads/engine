import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const html=readFileSync(new URL('../src/creative-app-markup.ts',import.meta.url),'utf8').match(/String\.raw`([\s\S]*)`;\s*$/)[1];
const mp4=readFileSync(new URL('./fixtures/playback.mp4',import.meta.url));
const fixture={structuredContent:{title:'Meta video playback',platform:'meta_ads',account_id:'act_123',displayMode:'gallery',creatives:[
  {id:'ad-1/video:987',videoId:'987',name:'Business Manager ad',nameSource:'ad',platform:'meta_ads',kind:'video',thumbnail:'https://fixtures.example/poster.svg'},
  {id:'ad-2/video:654',videoId:'654',name:'Second ad',nameSource:'ad',platform:'meta_ads',kind:'video',thumbnail:'https://fixtures.example/poster.svg'},
]}};
const server=createServer((_req,res)=>{res.setHeader('content-type','text/html');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><script>
window.fixture=${JSON.stringify(fixture)};window.received=[];window.replyMode='ok';window.capabilities=window.qaCaps||{serverTools:{},message:{text:{},image:{}},openLinks:{}};
window.deliver=()=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:window.fixture},'*');
addEventListener('message',event=>{const m=event.data;if(!m||m.jsonrpc!=='2.0')return;received.push(m);
const reply=result=>event.source.postMessage({jsonrpc:'2.0',id:m.id,result},'*');
if(m.method==='ui/initialize')reply({protocolVersion:'2026-01-26',hostInfo:{name:'QA',version:'1'},hostCapabilities:capabilities,hostContext:{theme:'light',availableDisplayModes:['inline','fullscreen'],displayMode:'inline'}});
if(m.method==='ui/notifications/initialized')deliver();
if(m.method==='ui/request-display-mode')reply({mode:m.params.mode});
if(m.method==='ui/update-model-context'||m.method==='ui/open-link'||m.method==='ui/message')reply({});
if(m.method==='tools/call'){
 const send=()=>reply(replyMode==='error'?{isError:true,content:[{type:'text',text:'Denied'}]}:{content:[{type:'text',text:JSON.stringify({videos:replyMode==='missing'?[]:[{id:m.params.arguments.videoIds[0],source:'https://fixtures.example/playback.mp4'}]})}]});
 if(replyMode==='hold')window.release=send;else send();
}
});</script><iframe title="Gallery" style="width:100%;height:900px;border:0" sandbox="allow-scripts allow-same-origin"></iframe><script>document.querySelector('iframe').srcdoc=${JSON.stringify(html).replaceAll('<','\\u003c')};</script>`);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,channel:'chrome'});
const failures=[];let phase='synthetic';
try {
 for(const mobile of [false,true]) {
  const context=await browser.newContext({viewport:{width:mobile?390:1200,height:1000},isMobile:mobile,hasTouch:mobile});
  const page=await context.newPage();page.on('pageerror',e=>failures.push(e.message));
  await page.route('https://fixtures.example/**',route=>{
   const path=new URL(route.request().url()).pathname;
   return path==='/expired.mp4'?route.fulfill({status:403,body:'Expired'}):path.endsWith('.mp4')?route.fulfill({contentType:'video/mp4',headers:{'access-control-allow-origin':'*'},body:mp4}):route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="160" height="240"><rect width="160" height="240" fill="#444"/></svg>'});
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const f=page.frameLocator('iframe');
  const calls=()=>page.evaluate(()=>received.filter(m=>m.method==='tools/call'));
  const open=async()=>{await f.locator('.card').first().click();};
  const playing=async()=>{await page.waitForFunction(()=>{const v=document.querySelector('iframe').contentDocument.querySelector('#stage video');return v&&v.videoWidth===160&&v.currentTime>0.15&&!v.paused;});assert.equal(await f.locator('video').evaluate(v=>v.controls&&v.playsInline),true);};
  await f.locator('.card').first().waitFor();assert.equal((await calls()).length,0,'No source request before click');
  await open();await playing();
  assert.deepEqual((await calls())[0].params,{name:'meta_get_video_sources',arguments:{adAccountId:'act_123',videoIds:['987']}});
  await f.locator('#close').click();assert.equal(await f.locator('video').count(),0,'Closing removes playback');
  await open();await playing();assert.equal((await calls()).length,1);await f.locator('#close').click();
  await page.evaluate(()=>{fixture.structuredContent.creatives[0].video='https://fixtures.example/expired.mp4';deliver();});
  await open();await playing();assert.equal((await calls()).length,2);await f.locator('#close').click();
  await page.evaluate(()=>{delete fixture.structuredContent.creatives[0].video;replyMode='hold';deliver();});
  await open();await f.locator('[aria-busy="true"]').waitFor();await f.locator('#close').click();
  await page.evaluate(()=>release());await page.waitForTimeout(100);assert.equal(await f.locator('video').count(),0);
  await page.evaluate(()=>{replyMode='missing';deliver();});await open();await f.getByRole('button',{name:'Retry video'}).waitFor();
  assert.match(await f.locator('#stage').innerText(),/Meta did not return a playable file/);
  const beforeRetry=(await calls()).length;
  await page.evaluate(()=>{replyMode='error';});await f.getByRole('button',{name:'Retry video'}).click();
  await f.getByText('The video link could not be refreshed.',{exact:false}).waitFor();assert.equal((await calls()).length,beforeRetry+1);
  await page.evaluate(()=>{replyMode='ok';});await f.getByRole('button',{name:'Retry video'}).click();await playing();await f.locator('#close').click();
  await open();await playing();
  const beforeOpen=(await calls()).length;
  await f.locator('#out').click();
  await page.waitForFunction(()=>received.some(m=>m.method==='ui/open-link'));
  assert.equal((await calls()).length,beforeOpen+1);
  assert.equal(await page.evaluate(()=>received.filter(m=>m.method==='ui/open-link').at(-1).params.url),'https://fixtures.example/playback.mp4');
  await f.locator('#close').click();
  await open();await playing();await f.locator('#analyze-loupe').click();
  await page.waitForFunction(()=>received.some(m=>m.method==='ui/message'));
  const evidence=await page.evaluate(()=>received.filter(m=>m.method==='ui/message').at(-1).params.content);
  assert.equal(evidence.filter(b=>b.type==='image').length,3);
  assert.ok(evidence.filter(b=>b.type==='image').every(b=>b.mimeType==='image/jpeg'&&b.data.length>100));
  assert.match(evidence[0].text,/sparse samples/);assert.match(evidence[0].text,/"audio_attached":false/);
  assert.ok(evidence.some(b=>b.type==='text'&&/Sampled video frame:.*media ID.*s \/ .*s/.test(b.text)));
  await f.locator('body').evaluate(()=>{window.originalCanvasExport=HTMLCanvasElement.prototype.toDataURL;HTMLCanvasElement.prototype.toDataURL=function(){throw new DOMException('Tainted canvas','SecurityError');};});
  await open();await f.locator('#analyze-loupe').click();
  await page.waitForFunction(()=>received.filter(m=>m.method==='ui/message').length===2);
  const blocked=await page.evaluate(()=>received.filter(m=>m.method==='ui/message').at(-1).params.content);
  assert.equal(blocked.filter(b=>b.type==='image').length,0);assert.match(blocked[0].text,/frames_attached\":0/);
  await f.locator('body').evaluate(()=>{HTMLCanvasElement.prototype.toDataURL=window.originalCanvasExport;});
  await page.route('https://fixtures.example/playback.mp4',route=>route.fulfill({status:403,body:'Denied'}));
  await page.evaluate(()=>{deliver();});const beforeBad=(await calls()).length;await open();await f.getByRole('button',{name:'Retry video'}).waitFor();
  assert.equal((await calls()).length,beforeBad+1);await f.locator('#close').click();
  await page.evaluate(()=>{fixture.structuredContent.creatives=[{id:'image',platform:'meta_ads',kind:'image',name:'Collection cover',thumbnail:'https://fixtures.example/poster.svg',link:'https://fb.com/canvas_doc/123',landingPageUrl:'https://fb.com/canvas_doc/123'}];deliver();});
  await open();assert.equal(await f.locator('#out').innerText(),'View asset');
  await f.locator('#out').click();
  await page.waitForFunction(()=>received.filter(m=>m.method==='ui/open-link').at(-1)?.params.url==='https://fixtures.example/poster.svg');
  if(mobile) await page.screenshot({path:'/tmp/getmcpads-asset-links-mobile.png'});
  await f.locator('#landing').click();
  await page.waitForFunction(()=>received.filter(m=>m.method==='ui/open-link').at(-1)?.params.url==='https://fb.com/canvas_doc/123');
  await f.locator('#close').click();
  await page.evaluate(()=>{delete fixture.structuredContent.creatives[0].landingPageUrl;deliver();});
  await open();assert.equal(await f.locator('#landing').isVisible(),false);await f.locator('#close').click();
  await context.close();
 }
 phase='host without tools';
 const limited=await browser.newPage({viewport:{width:1200,height:1000}});
 await limited.addInitScript(()=>{window.qaCaps={openLinks:{}};});
 await limited.route('https://fixtures.example/**',route=>new URL(route.request().url()).pathname.endsWith('.mp4')
  ? route.fulfill({contentType:'video/mp4',headers:{'access-control-allow-origin':'*'},body:mp4})
  : route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="160" height="240"><rect width="160" height="240" fill="#444"/></svg>'}));
 await limited.goto(`http://127.0.0.1:${server.address().port}`);
 const lf=limited.frameLocator('iframe');await lf.locator('.card').first().waitFor();
 await lf.locator('.card').first().click();assert.equal(await lf.locator('video').count(),0);assert.match(await lf.locator('#note').innerText(),/includeSource/);await lf.locator('#close').click();
 await limited.evaluate(()=>{fixture.structuredContent.creatives[0].video='https://fixtures.example/playback.mp4';deliver();});
 await lf.locator('.card').first().click();
 await limited.waitForFunction(()=>{const v=document.querySelector('iframe').contentDocument.querySelector('video');return v&&v.currentTime>0.15;});
 assert.equal(await limited.evaluate(()=>received.filter(m=>m.method==='tools/call').length),0);await limited.close();
 if(process.env.META_VIDEO_QA_JSON){
  phase='live playback';
  const data=JSON.parse(readFileSync(process.env.META_VIDEO_QA_JSON,'utf8'));
  const source=data.structuredContent||data;
  const videos=source.creatives.filter(c=>c.kind==='video'&&c.video);
  assert.ok(videos.length,'Live probe must contain video sources');
  const page=await browser.newPage();page.on('pageerror',e=>failures.push(e.message));await page.goto(`http://127.0.0.1:${server.address().port}`);
  const f=page.frameLocator('iframe');await f.locator('.card').first().waitFor();
  for(let i=0;i<videos.length;i++){
   phase='live video '+(i+1);
   await page.evaluate(value=>{fixture={structuredContent:value};deliver();},{...source,creatives:[videos[i]]});
   await f.locator('.card').first().click();
   await page.waitForFunction(()=>{const v=document.querySelector('iframe').contentDocument.querySelector('#stage video');return v&&v.videoWidth>0&&v.currentTime>0.1&&!v.paused;},{},{timeout:45000});
   await f.locator('#close').click();
  }
  console.log(JSON.stringify({liveVideosDecoded:videos.length}));await page.close();
 }
 assert.deepEqual(failures,[]);console.log('Meta video: desktop/mobile HTML5 playback, lazy lookup, expired URL renewal, cancellation, errors and retry passed.');
} catch(error) { console.error({phase,browserErrors:failures}); throw error; } finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
