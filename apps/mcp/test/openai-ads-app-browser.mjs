import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url));
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const html=readFileSync(join(root,'src/creative-app-markup.ts'),'utf8').match(/String\.raw`([\s\S]*)`;\s*$/)[1];
const output=resolve(process.env.OPENAI_ADS_QA_OUTPUT||'/tmp/getmcpads-openai-ads-app-qa');mkdirSync(output,{recursive:true});
const account='adacct_browser_fixture',ad='ad_browser_fixture',workspace='11111111-2222-4333-8444-555555555555';
const origin='https://sdmntprsouthcentralus.oaiusercontent.com';
const oldUrl=origin+'/files/old/raw?se=2020-01-01T00%3A00%3A00Z';
const newUrl=origin+'/files/new/raw?se=2030-01-01T00%3A00%3A00Z';
const period={since:'2026-10-13',until:'2026-10-14'},previous={since:'2026-10-11',until:'2026-10-12'};
const definitions=[{key:'spend',label:'Spend',format:'currency',aggregation:'sum'},{key:'impressions',label:'Impressions',format:'number',aggregation:'sum'},{key:'ctr',label:'CTR',format:'percent',aggregation:'derived'}];
const creative={id:ad,platform:'openai_ads',kind:'image',name:'Gift card — browser fixture',nameSource:'ad',relatedAds:[{id:ad,name:'Gift card — browser fixture'}],thumbnail:oldUrl,assetUrl:oldUrl,width:800,height:800};
const gallery={displayMode:'gallery',title:'ChatGPT Ads creatives',platform:'openai_ads',account_id:account,workspace:{id:workspace},period,creatives:[creative]};
const performance={...gallery,displayMode:'performance',title:'Creative performance',currency:'EUR',metrics:['spend','impressions','ctr'],metricDefinitions:definitions,totals:{spend:30,impressions:3000,ctr:2},query:{platform:'openai_ads',account_id:account,...period,metrics:['spend','impressions','ctr'],limit:24},creatives:[{...creative,thumbnail:newUrl,assetUrl:newUrl,metrics:{spend:30,impressions:3000,ctr:2},adIds:[ad],ads:1,sharesAdWith:0}]};
const trends={platform:'openai_ads',account_id:account,period,currency:'EUR',timezone:'Europe/Paris',subject:{type:'ad',ids:[ad]},metrics:['spend','impressions','ctr'],metricDefinitions:definitions,totals:performance.totals,daily:[{date:period.since,metrics:{spend:10,impressions:1000,ctr:2}},{date:period.until,metrics:{spend:20,impressions:2000,ctr:2}}],comparison:{period:previous,totals:{spend:15,impressions:1500,ctr:1},daily:[{date:previous.since,metrics:{spend:5,impressions:500,ctr:1}},{date:previous.until,metrics:{spend:10,impressions:1000,ctr:1}}],deltas:{spend:{absolute:15,relativePercent:100,percentagePoints:null},impressions:{absolute:1500,relativePercent:100,percentagePoints:null},ctr:{absolute:1,relativePercent:100,percentagePoints:1}}},warnings:['Synthetic browser regression data.'],coverage:{partial:false}};
const serialize=value=>JSON.stringify(value).replaceAll('<','\\u003c');
const server=createServer((req,res)=>{
 res.setHeader('content-type','text/html; charset=utf-8');
 if(req.url==='/app'){res.end(html);return;}
 res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f5f5f5;font-family:Arial}header{padding:16px;color:#333}iframe{width:100%;height:850px;border:0;display:block}</style><header>ChatGPT Ads · Synthetic browser regression</header><script>
 window.received=[];window.gallery=${serialize(gallery)};window.performanceFixture=${serialize(performance)};window.trendsFixture=${serialize(trends)};
 window.deliver=data=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:data}},'*');
 addEventListener('message',event=>{
  const m=event.data;if(!m||m.jsonrpc!=='2.0')return;received.push(m);
  const reply=result=>event.source.postMessage({jsonrpc:'2.0',id:m.id,result},'*');
  const data=value=>reply({structuredContent:value,content:[{type:'text',text:JSON.stringify(value)}]});
  if(m.method==='ui/initialize')reply({protocolVersion:'2026-01-26',hostInfo:{name:'claude',version:'browser-fixture'},hostCapabilities:{serverTools:{},message:{text:{}},openLinks:{}},hostContext:{theme:'light',displayMode:'inline',availableDisplayModes:['inline','fullscreen'],containerDimensions:{maxHeight:850}}});
  else if(m.method==='ui/notifications/initialized')deliver(gallery);
  else if(m.method==='ui/request-display-mode')reply({mode:m.params.mode});
  else if(m.method==='tools/call'){
   if(m.params.name==='openai_ads_get_ad')data({id:${serialize(ad)},creative:{type:'chat_card',image_url:${serialize(newUrl)}}});
   else if(m.params.name==='get_creative_performance')data(performanceFixture);
   else if(m.params.name==='get_creative_trends')data(trendsFixture);
   else reply({isError:true,content:[{type:'text',text:'Unexpected fixture tool'}]});
  }else if(m.id!==undefined)reply({});
 });</script><iframe src="/app" title="Creative MCP App"></iframe>`);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
 browser=await chromium.launch({headless:true,channel:process.env.GALLERY_BROWSER_CHANNEL||'chrome'});
 const page=await browser.newPage({viewport:{width:1250,height:1050},deviceScaleFactor:1});page.setDefaultTimeout(15000);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route(origin+'/**',route=>new URL(route.request().url()).pathname.includes('/old/')?route.fulfill({status:403,body:'Expired synthetic URL'}):route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="#d9e3d3"/><rect x="145" y="190" width="510" height="340" rx="28" fill="#244833"/><text x="400" y="350" text-anchor="middle" font-size="52" font-family="Georgia" fill="#fff">A thoughtful gift</text><text x="400" y="420" text-anchor="middle" font-size="26" font-family="Arial" fill="#fff">For every occasion</text><text x="400" y="650" text-anchor="middle" font-size="23" font-family="Arial" fill="#244833">SYNTHETIC QA CREATIVE</text></svg>'}));
 await page.goto('http://127.0.0.1:'+server.address().port);
 const frame=page.frameLocator('iframe');await frame.locator('.card').waitFor();
 const screenshot=async name=>{await frame.locator('body').evaluate(async()=>{await Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{})));});await page.screenshot({path:join(output,name),fullPage:true});};
 await page.waitForFunction(url=>{const img=document.querySelector('iframe').contentDocument.querySelector('.card img');return img&&img.src===url&&img.complete&&img.naturalWidth>0;},newUrl);
 const calls=()=>page.evaluate(()=>JSON.parse(JSON.stringify(received.filter(m=>m.method==='tools/call').map(m=>m.params))));
 let requests=await calls();assert.deepEqual(requests,[{name:'openai_ads_get_ad',arguments:{adAccountId:account,adId:ad,workspace_id:workspace}}]);
 assert.match(await frame.locator('#tally').innerText(),/ChatGPT Ads/);assert.equal(await frame.locator('#add-kpis').isVisible(),true);
 await screenshot('openai-gallery-refreshed.png');
 await frame.locator('#add-kpis').click();await frame.locator('#add-kpis').waitFor({state:'hidden'});
 requests=await calls();assert.deepEqual(requests.at(-1),{name:'get_creative_performance',arguments:{platform:'openai_ads',account_id:account,workspace_id:workspace,...period,metrics:['spend','impressions','ctr']}});
 assert.match(await frame.locator('#sheet').innerText(),/30/);
 await screenshot('openai-performance.png');
 await frame.locator('.card').click();await frame.locator('#detail-trends').click();await frame.locator('#trend-result').waitFor({state:'visible'});
 requests=await calls();assert.deepEqual(requests.at(-1),{name:'get_creative_trends',arguments:{platform:'openai_ads',account_id:account,workspace_id:workspace,...period,metrics:['spend','impressions','ctr'],subject:{type:'ad',ids:[ad]},compare_previous:true}});
 assert.equal(await frame.locator('#trend-status').innerText(),'');assert.match(await frame.locator('#trend-summary').innerText(),/100/);
 assert.equal(await frame.locator('#stage img').evaluate(img=>img.complete&&img.naturalWidth>0),true);
 await screenshot('openai-trends-comparison.png');
 assert.deepEqual(errors,[]);writeFileSync(join(output,'evidence.json'),JSON.stringify({synthetic:true,checks:['expired image refresh','native account/ad/workspace scope','Add KPIs','daily trend comparison'],calls:requests,pageErrors:errors},null,2));
 console.log('ChatGPT Ads browser checks passed. Evidence: '+output);
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
