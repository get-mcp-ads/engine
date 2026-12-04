import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const html = readFileSync(new URL('../src/launcher/app-markup.ts', import.meta.url), 'utf8').match(/String\.raw`([\s\S]*)`;\s*$/)[1];
const result = {
  id:'d826dbd5-cc98-4c96-8720-591fe840f152',revision:1,approvalHash:'a'.repeat(64),title:'Autumn collection · France',
  brief:'Reach new customers in France with the supplied creative. 20 EUR per platform per day. Create everything paused.',
  intent:'create',activate:false,approvedAt:null,status:'draft',activationAvailable:true,needsContinuation:false,
  assets:[{id:'hero',name:'Autumn collection.png',mimeType:'image/png'}],
  targets:['meta_ads','tiktok_ads','google_ads'].map((platform,i)=>({id:'target'+i,platform,accountId:'TEST-'+i,currency:'EUR',formats:['image'],steps:[
    {id:'campaign',label:platform==='google_ads'?'Create Demand Gen campaign':'Create Autumn campaign',...(platform==='meta_ads'?{tool:'meta_create_campaign'}:{}),phase:'build',status:'pending',arguments:{name:'Autumn collection',dailyBudget:20,targeting:{countries:['FR']}}},
    {id:'ad',label:'Create image ad',...(platform==='meta_ads'?{tool:'meta_create_ad'}:{}),phase:'build',status:'pending',arguments:{headline:'Made for slower days',message:'Discover the autumn collection.',finalUrls:['https://example.com/autumn']}},
    {id:'enable',label:'Activate campaign',phase:'activate',status:'pending',arguments:{status:'ACTIVE'}},
  ]})),
};
const usage=over=>({ads:3,monthlyLimit:500,usedThisPeriod:120,remaining:380,overQuota:false,largeLaunch:false,estimatedMinutes:2,...over});
const soon=new Date(Date.now()+5*60000).toISOString();
const tiktokBatch=(groups,perGroup)=>{const steps=[{id:'campaign',label:'Create TikTok campaign',tool:'tiktok_create_campaign_advanced',phase:'build',status:'pending',arguments:{configuration:{campaign_name:'BF27 TikTok FR',objective_type:'TRAFFIC'}}}];
  for(let g=1;g<=groups;g++){steps.push({id:'g'+g,label:'Create ad group',tool:'tiktok_create_adgroup',phase:'build',status:'pending',arguments:{configuration:{campaign_id:{$ref:'campaign#/result/campaign_id',sample:'1'},adgroup_name:'FR_BF27_TT_AG'+String(g).padStart(2,'0'),location_ids:['3017382']}}});
    for(let k=0;k*20<perGroup;k++){const n=Math.min(20,perGroup-k*20);steps.push({id:'g'+g+'ads'+(k?k+1:''),label:n+' ads in FR_BF27_TT_AG'+g,tool:'tiktok_create_ads',phase:'build',status:'pending',arguments:{configuration:{adgroup_id:{$ref:'g'+g+'#/result/adgroup_id',sample:'1'},creatives:Array.from({length:n},(_,i)=>({ad_name:'FR_BF27_TT_AG'+String(g).padStart(2,'0')+'_AD'+String(k*20+i+1).padStart(2,'0'),ad_format:'SINGLE_IMAGE',image_ids:[{$asset:'hero',field:'nativeId'}],ad_text:'Black Friday, up to 40% off.',landing_page_url:'https://example.com/bf',call_to_action:'SHOP_NOW'}))}}});}}
  return steps;};
const SCENARIOS={base:result,
  under:{...structuredClone(result),usage:usage()},
  over:{...structuredClone(result),usage:usage({usedThisPeriod:498,remaining:2,overQuota:true})},
  large:{...structuredClone(result),id:'a826dbd5-cc98-4c96-8720-591fe840f152',title:'Black Friday · France, every ad group',targets:[{id:'tiktok',platform:'tiktok_ads',accountId:'7990000000000000001',currency:'EUR',formats:['image'],steps:tiktokBatch(11,48).slice(0,-1)}],contract:{budgets:[]},usage:usage({ads:520,monthlyLimit:5000,usedThisPeriod:1200,remaining:3800,largeLaunch:true,estimatedMinutes:34})},
  waiting:(()=>{const v=structuredClone(result);Object.assign(v,{approvedAt:new Date(Date.now()-120000).toISOString(),status:'in_progress',needsContinuation:true});
    v.targets[0].steps.forEach(s=>{if(s.phase!=='activate'){s.status='succeeded';s.result={id:'1202'+s.id.length+'0000417'};}});
    v.targets[1].steps.forEach((s,i)=>{if(s.phase==='activate')return;if(i===0){s.status='succeeded';s.result={campaign_id:'1859330017'};}else Object.assign(s,{status:'waiting',retryAt:soon,error:'The provider refused this request for its rate limit (HTTP 429) before applying anything. Saved progress will resume after '+soon+'.'});});
    v.targets[2].steps[0].status='running';return v;})()};
const scriptJSON = x => JSON.stringify(x).replaceAll('<','\\u003c');
const server = createServer((req,res)=>{const q=new URL(req.url,'http://x').searchParams,pick=SCENARIOS[q.get('s')||'base'],theme=q.get('theme')==='dark'?'dark':'light',opener=q.get('tool');res.setHeader('content-type','text/html; charset=utf-8');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:${theme==='dark'?'#262624':'#f5f5f5'}}iframe{width:100%;border:0;display:block;height:1000px}</style><script>
window.received=[];window.saved=${scriptJSON(pick)};window.fresh=${scriptJSON(pick)};window.hold=false;window.fail=false;
window.deliver=()=>document.querySelector('iframe').contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:saved,_meta:{launcherMedia:[{id:'hero',url:'https://fixtures.example/hero.svg'}]}}},'*');
addEventListener('message',event=>{const m=event.data;if(!m||m.jsonrpc!=='2.0')return;received.push(m);const reply=result=>event.source.postMessage({jsonrpc:'2.0',id:m.id,result},'*');
if(m.method==='ui/initialize')reply({hostCapabilities:window.noTools?{}:{serverTools:{},message:{text:{}},updateModelContext:{}},hostContext:{theme:'${theme}'${opener?`,toolInfo:{id:'call-1',tool:{name:${JSON.stringify(opener)},inputSchema:{type:'object'}}}`:''}}});
if(m.method==='ui/notifications/initialized')deliver();
if(m.method==='ui/notifications/size-changed')document.querySelector('iframe').style.height=m.params.height+'px';
if(m.method==='ui/message'||m.method==='ui/update-model-context')reply({});
if(m.method==='tools/call'){
const respond=()=>{if(window.fail){reply({isError:true,content:[{type:'text',text:'Account selection was revoked. No provider call was made.'}]});return;}
const name=m.params.name,args=m.params.arguments;
if(name==='set_campaign_launch_activation'){saved.activate=args.activate;saved.revision++;saved.approvalHash='b'.repeat(64);}
if(name==='set_campaign_launch_destination'){if(window.refuseDestination){reply({isError:true,content:[{type:'text',text:'Ad set step target0/adset: no advertisable app was found for this account. Choose the app and set its promoted_object.'}]});return;}saved.targets.find(t=>t.id===args.targetId).destination=args.destination;saved.revision++;saved.approvalHash='d'.repeat(64);}
if(name==='publish_campaign_launch'){saved.approvedAt=new Date().toISOString();saved.status=saved.activate?'activation_submitted':'created_paused';saved.targets.forEach(t=>t.steps.forEach(s=>{if(saved.activate||s.phase!=='activate')s.status='succeeded';}));}
reply({structuredContent:saved,content:[{type:'text',text:JSON.stringify(saved)}]});};if(window.hold)window.release=respond;else respond();}
});</script><iframe title="Campaign Launcher" sandbox="allow-scripts allow-same-origin"></iframe><script>document.querySelector('iframe').srcdoc=${scriptJSON(html)};</script>`);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const HERO='<svg xmlns="http://www.w3.org/2000/svg" width="540" height="720"><rect width="540" height="720" fill="#d4d9c7"/><circle cx="385" cy="275" r="150" fill="#9ba888"/><path d="M130 260H370L400 580H100Z" fill="#455d47"/><text x="42" y="75" font-family="Georgia" font-size="48" fill="#263c28">Autumn edit</text><text x="42" y="680" font-family="Arial" font-size="19" fill="#263c28">DEMONSTRATION CREATIVE</text></svg>';
const output=resolve(process.env.LAUNCHER_QA_OUTPUT||'/tmp/getmcpads-launcher-qa');mkdirSync(output,{recursive:true});
let browser;
try {
  browser=await chromium.launch({headless:true,channel:'chrome'});
  const page=await browser.newPage({viewport:{width:820,height:1050}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://fixtures.example/**',r=>r.fulfill({contentType:'image/svg+xml',body:HERO}));
  const url=`http://127.0.0.1:${server.address().port}`;
  await page.goto(url);const frame=page.frameLocator('iframe');await frame.locator('#title').waitFor();
  assert.equal(await frame.locator('#activation').isChecked(),false);
  assert.equal(await frame.locator('.platform').count(),3);
  assert.deepEqual(await frame.locator('.platform').first().locator('.role').allInnerTexts(),['Campaign','Ad','Destination']);
  assert.equal(await frame.locator('input[data-destination]').count(),1);
  assert.equal(await frame.locator('.platform').first().locator('input[data-destination="target0"]').isChecked(),false);
  assert.match(await frame.locator('#targets').innerText(),/Made for slower days/);
  assert.equal(await frame.locator('#publish').innerText(),'Approve and create paused');
  assert.equal(await page.evaluate(()=>received.filter(x=>x.method==='tools/call').length),0);
  await page.screenshot({path:resolve(output,'proposal-desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:900});
  assert.equal(await frame.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
  await page.screenshot({path:resolve(output,'proposal-mobile.png'),fullPage:true});
  await page.evaluate(()=>window.hold=true);
  await frame.locator('#publish').click();
  assert.equal(await frame.locator('#publish').isDisabled(),true);
  await page.waitForFunction(()=>typeof release==='function');await page.evaluate(()=>{hold=false;release();});
  await frame.locator('#status').filter({hasText:'Created paused'}).waitFor();
  assert.equal(await page.evaluate(()=>received.filter(x=>x.method==='tools/call'&&x.params.name==='publish_campaign_launch').length),1);
  const approved=await page.evaluate(()=>received.find(x=>x.method==='tools/call'&&x.params.name==='publish_campaign_launch').params.arguments);
  assert.deepEqual(approved,{id:result.id,revision:1,approvalHash:'a'.repeat(64),confirm:true});
  await page.evaluate(()=>{saved=structuredClone(fresh);saved.id='f826dbd5-cc98-4c96-8720-591fe840f152';saved.title='Autumn collection · France, second wave';deliver();});
  await frame.locator('#status').filter({hasText:'Proposal'}).waitFor();
  assert.equal(await frame.locator('#activation').isChecked(),false);
  await page.evaluate(()=>window.fail=true);await frame.locator('#activation').click();
  await frame.locator('#notice').filter({hasText:'Account selection was revoked'}).waitFor();
  assert.equal(await frame.locator('#activation').isChecked(),false);
  assert.match(await frame.locator('#sum').innerText(),/Nothing goes live/);
  await page.evaluate(()=>window.fail=false);
  const destination=frame.locator('input[data-destination="target0"]');
  await page.evaluate(()=>window.refuseDestination=true);await destination.click();
  await frame.locator('#notice').filter({hasText:'no advertisable app'}).waitFor();
  assert.equal(await destination.isChecked(),false);assert.equal(await destination.isDisabled(),false);
  await page.evaluate(()=>window.refuseDestination=false);await destination.focus();await page.keyboard.press('Space');
  await frame.locator('#notice').filter({hasText:'Website and app saved as revision 2'}).waitFor();
  assert.equal(await destination.isChecked(),true);
  assert.equal(await destination.evaluate(e=>document.activeElement===e),true);
  const chosen=await page.evaluate(()=>received.filter(x=>x.method==='tools/call'&&x.params.name==='set_campaign_launch_destination').at(-1).params.arguments);
  assert.deepEqual(chosen,{id:'f826dbd5-cc98-4c96-8720-591fe840f152',revision:1,approvalHash:'a'.repeat(64),targetId:'target0',destination:'web_and_app'});
  await page.screenshot({path:resolve(output,'destination-chosen.png'),fullPage:true});
  await frame.locator('#activation').check();await frame.locator('#notice').filter({hasText:'Activation choice saved'}).waitFor();
  await frame.locator('#publish').click();await frame.locator('#status').filter({hasText:'Activation submitted'}).waitFor();
  const second=await page.evaluate(()=>received.filter(x=>x.method==='tools/call'&&x.params.name==='publish_campaign_launch').at(-1).params.arguments);
  assert.equal(second.revision,3);assert.equal(second.approvalHash,'b'.repeat(64));
  assert.equal(await frame.locator('input[data-destination]').count(),0);
  assert.match(await frame.locator('.platform').first().locator('.acct').innerText(),/Website and app/);
  await page.screenshot({path:resolve(output,'destination-approved.png'),fullPage:true});
  await frame.locator('#pause').click();await page.waitForFunction(()=>received.some(x=>x.method==='ui/message'));
  assert.match(await page.evaluate(()=>received.find(x=>x.method==='ui/message').params.content[0].text),/Prepare a pause proposal/);
  await page.evaluate(()=>window.fail=true);await frame.locator('#reload').click();await frame.locator('#notice').filter({hasText:'Account selection was revoked'}).waitFor();
  assert.equal(await frame.locator('#status').innerText(),'Activation submitted');
  await page.reload();await frame.locator('#title').waitFor();
  await frame.locator('body').evaluate(()=>window.dispatchEvent(new MessageEvent('message',{source:window,data:{jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{structuredContent:{id:'forged',title:'Forged'}}}})));
  assert.equal(await frame.locator('#title').innerText(),result.title);
  const fallback=await browser.newPage();await fallback.addInitScript(()=>window.noTools=true);await fallback.goto(url);
  const noTools=fallback.frameLocator('iframe');await noTools.locator('#title').waitFor();await noTools.locator('#publish').click();
  await noTools.locator('#fallback').waitFor();assert.match(await noTools.locator('#fallback').inputValue(),/publish_campaign_launch/);
  const open=async(s,theme='light',width=820)=>{const p=await browser.newPage({viewport:{width,height:1050}});p.on('pageerror',e=>errors.push(s+': '+e.message));await p.route('https://fixtures.example/**',r=>r.fulfill({contentType:'image/svg+xml',body:HERO}));await p.goto(`${url}/?s=${s}&theme=${theme}`);const f=p.frameLocator('iframe');await f.locator('#title').waitFor();await p.waitForTimeout(600);return {p,f};};
  const calls=(p,name)=>p.evaluate(n=>received.filter(x=>x.method==='tools/call'&&x.params.name===n).map(x=>x.params.arguments),name);
  for(const theme of ['light','dark'])for(const width of [820,390]){
    const tag=`${theme}-${width}`;
    {const {p,f}=await open('under',theme,width);
      assert.equal(await f.locator('#sum .quota').innerText(),'Uses 3 of the 380 ads left this month · About 2 minutes to create');
      assert.equal(await f.locator('#publish').isVisible(),true);
      assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
      await p.screenshot({path:resolve(output,`usage-under-${tag}.png`),fullPage:true});await p.close();}
    {const {p,f}=await open('over',theme,width);
      assert.equal(await f.locator('#sum .quota').innerText(),"Only 2 of this month's 500 ads are left. Remove 1 to approve it.");
      assert.equal(await f.locator('#publish').isHidden(),true,'No Approve the quota would refuse');
      assert.equal(await f.locator('#reduce').innerText(),'Reduce in chat');
      await p.screenshot({path:resolve(output,`usage-over-${tag}.png`),fullPage:true});
      await f.locator('#reduce').click();await p.waitForFunction(()=>received.some(x=>x.method==='ui/message'));
      assert.match(await p.evaluate(()=>received.find(x=>x.method==='ui/message').params.content[0].text),/to 2 ads or fewer/);
      assert.deepEqual(await calls(p,'publish_campaign_launch'),[]);await p.close();}
    {const {p,f}=await open('waiting',theme,width);
      assert.match(await f.locator('#sum').innerText(),/Waiting for TikTok: resumes at \d/);
      assert.equal(await f.locator('#targets .issue').count(),0,'A wait is never shown as a refusal');
      const tt=f.locator('.platform').nth(1);
      assert.match(await tt.locator('.state').first().innerText(),/Created/);
      assert.match(await tt.locator('.row').nth(1).locator('.state').innerText(),/Waiting for TikTok\s*Resumes at \d/);
      assert.equal(await tt.locator('.row').nth(1).locator('.dot').getAttribute('data-s'),'waiting');
      await p.screenshot({path:resolve(output,`waiting-${tag}.png`),fullPage:true});await p.close();}
  }
  {const {p,f}=await open('large');
    assert.equal(await f.locator('[data-row-key]').count(),1+11+520,'Every ad of every TikTok batch is a line');
    assert.equal(await f.locator('[data-row-key]:visible').count(),1+11+33);
    assert.equal(await f.locator('.fold').count(),11);
    assert.equal(await f.locator('.fold').first().innerText(),'Show 45 more ads');
    await f.locator('.fold').first().scrollIntoViewIfNeeded();await p.screenshot({path:resolve(output,'large-folded-light-820.png')});
    await f.locator('.fold').first().click();
    assert.equal(await f.locator('.fold').first().innerText(),'Show fewer ads');
    assert.equal(await f.locator('.fold').first().evaluate(e=>document.activeElement===e&&e.getAttribute('aria-expanded')==='true'),true);
    assert.equal(await f.locator('[data-row-key]:visible').count(),1+11+33+45);
    await p.screenshot({path:resolve(output,'large-tree-light-820.png'),clip:{x:0,y:0,width:820,height:1050}});
    await f.locator('.fold').first().click();
    assert.equal(await f.locator('#intro').innerText(),'TikTok · 520 ads · Revision 1');
    assert.equal(await f.locator('#sum .quota').innerText(),'Uses 520 of the 3,800 ads left this month · About 34 minutes to create');
    await f.locator('#publish').click();
    await f.locator('#confirm-count').waitFor();
    assert.equal(await f.locator('#confirm-count').evaluate(e=>document.activeElement===e),true,'The field takes the focus');
    assert.deepEqual(await calls(p,'publish_campaign_launch'),[],'The first press only asks');
    assert.equal(await f.locator('#publish').isDisabled(),true);
    await f.locator('#approval').screenshot({path:resolve(output,'large-confirm-light-820.png')});
    await f.locator('#confirm-count').fill('502');assert.equal(await f.locator('#publish').isDisabled(),true);
    await p.keyboard.press('Escape');await f.locator('#confirm-count').waitFor({state:'detached'});
    assert.equal(await f.locator('#publish').innerText(),'Approve and create paused');
    await f.locator('#publish').click();await f.locator('#confirm-count').fill('520');await p.keyboard.press('Enter');
    await f.locator('#status').filter({hasText:'Created paused'}).waitFor();
    const [approved]=await calls(p,'publish_campaign_launch');
    assert.equal(approved.confirmAdCount,520);assert.equal(approved.confirm,true);
    await p.close();}
  for(const width of [390]){const {p,f}=await open('large','dark',width);await f.locator('#publish').click();await f.locator('#confirm-count').fill('52');
    assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    await p.waitForTimeout(300);await f.locator('#approval').screenshot({path:resolve(output,`large-confirm-dark-${width}.png`)});await p.close();}
  {const {p,f}=await open('large');await f.locator('#publish').click();await f.locator('#confirm-count').fill('52');
    await p.evaluate(()=>{saved.usage={...saved.usage,usedThisPeriod:4900,remaining:100,overQuota:true};deliver();});
    await f.locator('#confirm-count').waitFor({state:'detached'});
    assert.equal(await f.locator('#uncount').isHidden(),true,'No Cancel without the count');
    assert.equal(await f.locator('#publish').isHidden(),true);
    assert.equal(await f.locator('#reduce').evaluate(e=>document.activeElement===e),true,'The focus lands on Reduce in chat');
    await p.keyboard.press('Tab');assert.notEqual(await f.locator('body').evaluate(()=>document.activeElement.id),'uncount');
    await f.locator('#reduce').focus();
    await p.evaluate(()=>{saved.usage={...saved.usage,usedThisPeriod:5000,remaining:0};deliver();});
    await f.locator('#reduce').waitFor({state:'hidden'});
    assert.equal(await f.locator('#sum').evaluate(e=>document.activeElement===e),true,'Then on the summary, which says why');
    await f.locator('#approval').screenshot({path:resolve(output,'large-over-quota-focus-light-820.png')});
    assert.deepEqual(await calls(p,'publish_campaign_launch'),[]);await p.close();}
  for (const [theme,width] of [['light',820],['dark',820],['light',360],['dark',360]]) {
    const p=await browser.newPage({viewport:{width,height:600}});p.on('pageerror',e=>errors.push('followed: '+e.message));
    await p.route('https://fixtures.example/**',r=>r.fulfill({contentType:'image/svg+xml',body:HERO}));
    await p.goto(`${url}/?s=waiting&theme=${theme}&tool=publish_campaign_launch`);const f=p.frameLocator('iframe');
    await f.locator('.k-follow').waitFor();await p.waitForTimeout(400);
    assert.equal(await f.locator('.k-follow__name').innerText(),'Autumn collection · France');
    assert.equal(await f.locator('#content').isHidden(),true);assert.equal(await f.locator('#empty').isHidden(),true);
    const h=await p.evaluate(()=>received.filter(x=>x.method==='ui/notifications/size-changed').map(x=>x.params.height));
    assert.ok(h.length&&h.every(x=>x<=64),'Reported heights '+h.join(', '));
    assert.equal(await f.locator('body').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    console.log(`Followed line ${theme} ${width}px: reported height ${h[h.length-1]}px`);
    await p.screenshot({path:resolve(output,`followed-${theme}-${width}.png`),clip:{x:0,y:0,width,height:Math.max(...h)+24}});
    assert.deepEqual(await p.evaluate(()=>received.filter(x=>['tools/call','ui/update-model-context','ui/message'].includes(x.method))),[]);
    if (theme==='light'&&width===820) {
      await f.locator('.k-follow__show').focus();await p.keyboard.press('Enter');
      await f.locator('#title').waitFor();assert.equal(await f.locator('.k-follow').count(),0);
      assert.equal(await f.locator('.platform').count(),3);
      await p.screenshot({path:resolve(output,'followed-shown-light-820.png'),fullPage:true});
    }
    await p.close();
  }
  assert.deepEqual(errors,[]);console.log(`Launcher browser checks passed. Screenshots: ${output}`);
} finally {await browser?.close();await new Promise(r=>server.close(r));}
