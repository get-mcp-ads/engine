import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const output = resolve(process.env.MCP_APPS_QA_OUTPUT || '/tmp/getmcpads-sheet-source-qa');
mkdirSync(output, {recursive:true});
const html = file => readFileSync(new URL('../src/'+file, import.meta.url),'utf8').match(/String\.raw`([\s\S]*?)`;/)[1];
const sheet = {
 workspace:{id:'workspace-qa'},
 export:{id:'c5949f7a-c0b9-45f1-a1ca-12da40457e87',revision:3,state:'draft',spreadsheet_url:null,next_run_at:null,error_message:null,
 config:{name:'Meta spend',query:{source:'meta_ads',account_ids:['act_123'],level:'account',dimensions:['date'],metrics:['spend']},period:{type:'today'},schedule:{type:'daily',time:'08:00',timezone:'Europe/Paris',weekday:1},target:{type:'new',title:'Meta spend',sheet_name:'Data',replace_existing_tab:false},google_connection_id:'google-1'}},
 accounts:[{source:'meta_ads',account_id:'act_123'}],catalog:{meta_ads:{name:'Meta Ads'}},connections:[{id:'google-1',label:'owner@example.test'}],limits:{intervalMinutes:60},jobs:[],connect_url:'https://app.example.com/exports/c5949f7a-c0b9-45f1-a1ca-12da40457e87/google'
};
const source = {workspace:{id:'workspace-qa'},files:['First.jpg','Second.jpg'].map((name,i)=>({id:String(i),name,mimeType:'image/jpeg',byteLength:100,source:{provider:'google_drive',connectionId:'drive-1',fileId:String(i),version:'1'}})),sourceContext:{connectionId:'drive-1',folder:'folder'},limits:{files:25,batchBytes:1000000}};
const browser = await chromium.launch({headless:true,channel:process.env.MCP_BROWSER_CHANNEL || 'chrome'});
const errors=[];
async function mount(markup,payload,kind) {
 const page=await browser.newPage({viewport:{width:820,height:1000}});
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://mcp-app-qa.test/app',route=>route.fulfill({contentType:'text/html',body:markup}));
 await page.route('https://mcp-app-qa.test/host',route=>route.fulfill({contentType:'text/html',body:'<iframe title="MCP app" sandbox="allow-scripts allow-same-origin" style="border:0;width:100%;height:900px"></iframe>'}));
 await page.goto('https://mcp-app-qa.test/host');
 await page.evaluate(({payload,kind})=>{
  window.calls=[];window.saved=payload;window.hold=false;window.fail=false;
  const iframe=document.querySelector('iframe');
  window.deliver=(method,params)=>iframe.contentWindow.postMessage({jsonrpc:'2.0',method,params},'*');
  window.addEventListener('message',event=>{
   if(event.source!==iframe.contentWindow)return;
   const m=event.data;calls.push(m);
   const reply=result=>event.source.postMessage({jsonrpc:'2.0',id:m.id,result},'*');
   if(m.method==='ui/initialize')reply({protocolVersion:'2026-01-26',hostCapabilities:{serverTools:{},message:{text:{}},openLinks:{}},hostContext:{theme:'light'}});
   if(m.method==='ui/notifications/initialized')deliver('ui/notifications/tool-result',{structuredContent:saved});
   if(m.method==='ui/notifications/size-changed')iframe.style.height=m.params.height+'px';
   if(m.method==='ui/message')reply(window.failMessage?{isError:true}:{});
   if(m.method==='ui/update-model-context'||m.method==='ui/open-link')reply({});
   if(m.method==='tools/call'){
    const respond=()=>{
     if(window.fail){reply({isError:true,content:[{type:'text',text:'Temporary test error. Retry.'}]});return;}
     const {name,arguments:args}=m.params;
     if(kind==='sheet'){
      if(name==='update_sheet_export'){saved.export.config=args.config;saved.export.revision++;}
      if(name==='start_sheet_export'){saved.export.state='active';saved.export.spreadsheet_url='https://docs.google.com/spreadsheets/d/test_file/edit#gid=0';saved.jobs=[{id:'first',state:'queued',row_count:0}];}
      if(name==='manage_sheet_export'){saved.export.state=args.action==='pause'?'paused':'active';saved.export.revision++;}
     }else if(name==='import_launcher_media')saved={workspace:saved.workspace,import:{id:'saved-import'},files:args.files.map((f,i)=>({id:'media-'+i,name:'File '+i,state:'copying'}))};
     else if(name==='get_launcher_media_import')saved={...saved,files:saved.files.map(f=>({...f,state:'ready'}))};
     reply({structuredContent:saved});
    };
    if(window.hold)window.release=respond;else respond();
   }
  });
 },{payload,kind});
 await page.locator('iframe').evaluate(n=>n.src='https://mcp-app-qa.test/app');
 const frame=page.frameLocator('iframe');
 await frame.locator(kind==='sheet'?'#start-export':'#grid .card input').first().waitFor();
 return {page,frame};
}
try {
 for(const [kind,markup,payload] of [['sheet',html('sheet-app-markup.ts'),sheet],['source',html('launcher/source-app.ts'),source]]) {
  const {page,frame}=await mount(markup,payload,kind);
  for(const width of [320,390,820,1440])for(const theme of ['light','dark']){
   await page.setViewportSize({width,height:1000});
   await page.evaluate(theme=>deliver('ui/notifications/host-context-changed',{theme}),theme);
   assert.equal(await frame.locator('body').evaluate(n=>n.scrollWidth<=innerWidth),true,`${kind} ${width}px ${theme}: no overflow`);
   assert.equal(await frame.locator('html').evaluate(()=>getComputedStyle(document.documentElement).colorScheme),theme,`${kind}: host theme applied`);
   await page.screenshot({path:resolve(output,`${kind}-${width}-${theme}.png`),fullPage:true});
  }
  await page.evaluate(()=>{calls=[];hold=true;});
  if(kind==='source')await frame.locator('.card input').first().check();
  const action=frame.locator(kind==='sheet'?'#start-export':'#import');
  await action.click();
  await page.waitForFunction(()=>typeof release==='function');
  assert.equal(await action.isDisabled(),true,'Pending actions prevent duplicate execution');
  assert.equal(await page.evaluate(()=>calls.filter(m=>m.method==='tools/call').length),1);
  assert.equal(await page.evaluate(()=>calls.filter(m=>m.method==='ui/message').length),0,'Execution does not require a prompt');
  await page.evaluate(()=>{hold=false;release();});
  await frame.locator(kind==='sheet'?'#result':'#chat').waitFor({state:'visible'});
  const first=await page.evaluate(()=>calls.find(m=>m.method==='tools/call'));
  assert.equal(first.params.name,kind==='sheet'?'start_sheet_export':'import_launcher_media');
  assert.equal(first.params.arguments.workspace_id,'workspace-qa');
  if(kind==='source')assert.deepEqual(first.params.arguments.files,[source.files[0].source]);
  else assert.equal(first.params.arguments.confirm,true);
  if(kind==='sheet'){
   assert.equal(await frame.locator('#open-file').isVisible(),true);
   assert.match(await frame.locator('#open-file').getAttribute('href'),/#gid=0$/);
   assert.equal(await page.evaluate(()=>calls.filter(m=>m.method==='ui/message').length),0);
   await frame.locator('#open-file').click();
   await page.waitForFunction(()=>calls.some(m=>m.method==='ui/open-link'));
   assert.equal(await page.evaluate(()=>calls.filter(m=>m.method==='ui/open-link').length),1);
   await frame.locator('#result details summary').click();
  }
  if(kind==='sheet'){
   await page.evaluate(()=>{calls=[];fail=true;});
   await frame.locator('#refresh-status').click();
   await frame.locator('#notice').filter({hasText:'Temporary test error'}).waitFor();
   assert.equal(await frame.locator('#result').isVisible(),true,'A failed refresh retains the previous result');
   await page.evaluate(()=>fail=false);
   await frame.locator('#refresh-status').click();
   await page.waitForFunction(()=>calls.filter(m=>m.method==='tools/call').length===2);
  }
  if(kind==='source'){
   assert.equal(await frame.locator('#chat').isDisabled(),true,'Continue waits for the copy');
   assert.equal(await frame.locator('#title').innerText(),'Copying files');
   await page.evaluate(()=>{calls=[];fail=true;});
   await page.waitForFunction(()=>calls.some(m=>m.params?.name==='get_launcher_media_import'),null,{timeout:8000});
   assert.equal(await frame.locator('#chat').isVisible(),true,'A failed progress read retains the previous state');
   await page.evaluate(()=>fail=false);
   await page.waitForFunction(()=>calls.filter(m=>m.params?.name==='get_launcher_media_import').length>=2,null,{timeout:8000});
   await frame.locator('#chat:not([disabled])').waitFor();
   assert.equal(await frame.locator('#title').innerText(),'Files ready');
   assert.equal((await page.evaluate(()=>calls.find(m=>m.params?.name==='get_launcher_media_import'))).params.arguments.id,'saved-import');
   await page.evaluate(()=>failMessage=true);await frame.locator('#chat').click();
   await frame.locator('#fallback').waitFor({state:'visible'});
   assert.match(await frame.locator('#fallback').inputValue(),/saved-import/);
   assert.match(await frame.locator('#notice').innerText(),/could not be notified/);
   await page.evaluate(()=>failMessage=false);await frame.locator('#chat').click();
   await frame.locator('#fallback').waitFor({state:'hidden'});
  }
  await page.close();
 }
 const keyboard=await mount(html('sheet-app-markup.ts'),sheet,'sheet');
 await keyboard.frame.locator('#settings summary').click();
 await keyboard.frame.locator('#name').press('Enter');
 await keyboard.frame.locator('#result').waitFor({state:'visible'});
 assert.equal(await keyboard.page.evaluate(()=>calls.filter(m=>m.params?.name==='start_sheet_export').length),1);
 await keyboard.page.close();
 assert.deepEqual(errors,[]);
 console.log(`Sheets and media selection browser checks passed. Screenshots: ${output}`);
} finally {await browser.close();}
