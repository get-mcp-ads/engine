import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const browser=await chromium.launch({headless:true,channel:"chrome"});
try {
 for(const file of ['business-app-markup.ts','creative-app-markup.ts','sheet-app-markup.ts']) {
  const source=readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
  const html=source.match(/String\.raw`([\s\S]*)`;\s*$/)[1];
  const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const instrumented=html.replace(script,script.replace(/\}\)\(\);?\s*$/, 'window.scopeProbe = function () { return request("tools/call", {name:"open_creative_view", arguments:{id:"saved-item"}}); };})();'));
  assert.ok(instrumented.includes('window.scopeProbe'),file);
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://scope.test/**',route=>route.fulfill({contentType:'text/html',body:instrumented}));
  await page.setContent(`<iframe src="https://scope.test/app"></iframe><script>var calls=[];window.addEventListener('message',e=>{var m=e.data;if(m.method==='tools/call')calls.push(m.params);if(m.id)e.source.postMessage({jsonrpc:'2.0',id:m.id,result:m.method==='ui/initialize'?{protocolVersion:'2026-01-26',hostCapabilities:{serverTools:{}}}:{content:[{type:'text',text:'{}'}]}},'*');});</script>`);
  const frame=page.frames().find(f=>f!==page.mainFrame());await frame.waitForFunction(()=>typeof window.scopeProbe==='function');
  await page.evaluate(()=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:{workspace:{id:'workspace-a'}},content:[{type:'text',text:'{}'}]}},'*'));
  await frame.evaluate(()=>window.scopeProbe());
  assert.equal(await page.evaluate(()=>calls.at(-1).arguments.workspace_id),'workspace-a',file);
  await page.evaluate(()=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:{workspace:{id:'workspace-b'}},content:[{type:'text',text:'{}'}]}},'*'));
  await frame.evaluate(()=>window.scopeProbe());
  assert.equal(await page.evaluate(()=>calls.at(-1).arguments.workspace_id),'workspace-b',file);
  assert.deepEqual(errors,[],file);await page.close();console.log(file+': workspace preserved in follow-up tool calls');
 }
}finally{await browser.close();}
