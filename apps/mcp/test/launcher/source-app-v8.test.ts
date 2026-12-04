import { afterEach,describe,expect,it,vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { SOURCE_HTML } from '../../src/launcher/source-app';
const windows:JSDOM[]=[];
afterEach(()=>{windows.splice(0).forEach(w=>w.window.close());vi.restoreAllMocks();});
const file=(id:string,provider='google_drive')=>({id,name:id+'.png',mimeType:'image/png',byteLength:100,source:{provider,connectionId:provider+'-connection',fileId:id,version:'1'}});
const initial=()=>({files:[file('one'),file('two')],cursor:'second-page',sourceContext:{connectionId:'google_drive-connection',folder:'folder'},limits:{files:2,batchBytes:1000}});
async function mount(caps:any={serverTools:{},message:{}},respond:(name:string,args:any)=>any=()=>({}),init:{hostInfo?:any,hostContext?:any,result?:any,holdInit?:boolean,clock?:boolean}={}){
  const calls:any[]=[];let w:any,releaseInit=()=>{};
  const held=new Map<number,()=>void>();let heldId=0;
  const deliver=(data:any)=>w.dispatchEvent(new w.MessageEvent('message',{source:host as any,data:{jsonrpc:'2.0',...data}}));
  const host={postMessage(m:any){calls.push(m);if(!m.id||!m.method)return;const result=m.method==='ui/initialize'?{hostCapabilities:caps,hostInfo:init.hostInfo,hostContext:init.hostContext}:m.method==='tools/call'?respond(m.params.name,m.params.arguments):m.method==='ui/update-model-context'?{_meta:{'openai/modelContext':{updateId:'u'+calls.length}}}:{};
    if(m.method==='ui/initialize'&&init.holdInit){releaseInit=()=>deliver({id:m.id,result});return;}
    Promise.resolve(result).then(result=>deliver({id:m.id,result}));}};
  const dom=new JSDOM(SOURCE_HTML,{runScripts:'dangerously',url:'https://sandbox.test',beforeParse(win:any){w=win;Object.defineProperty(win,'parent',{value:host});win.ResizeObserver=class{observe(){}};if(init.clock){const set=win.setTimeout.bind(win),clear=win.clearTimeout.bind(win);win.setTimeout=(fn:any,ms?:number)=>ms&&ms>=1000&&ms<65000?(held.set(--heldId,fn),heldId):set(fn,ms);win.clearTimeout=(id:number)=>{held.delete(id);clear(id)};}}});windows.push(dom);
  const settle=()=>new Promise(resolve=>setTimeout(resolve,0));await settle();
  const notify=(v:any)=>deliver({method:'ui/notifications/tool-result',params:{structuredContent:v}});
  const get=(id:string)=>w.document.getElementById(id) as any;
  const click=async(id:string)=>{get(id).click();await settle();};
  const select=(i:number)=>{const c=w.document.querySelectorAll<HTMLInputElement>('.card input')[i];c.checked=!c.checked;c.dispatchEvent(new w.Event('change'));};
  notify(init.result??initial());const tools=()=>calls.filter(x=>x.method==='tools/call');
  const run=async(rounds=30)=>{for(let i=0;i<rounds&&held.size;i++){const due=[...held.values()];held.clear();due.forEach(fn=>fn());await settle();}};
  return {w,get,calls,click,select,notify,deliver,settle,tools,run,held,releaseInit:async()=>{releaseInit();await settle();},work:()=>tools().filter(x=>x.params.name!=='preview_launcher_source_file')};
}
it('only imports selected versions across source pages, preserving selection order',async()=>{
  const h=await mount(undefined,(name)=>name==='list_launcher_source_files'?{structuredContent:{...initial(),cursor:null,files:[file('three','dropbox')]}}:{structuredContent:{import:{id:'saved-lot'},files:[{name:'one',state:'queued'},{name:'three',state:'failed',error:'Access removed'}]}});
  expect(h.work()).toEqual([]);expect(h.tools().length).toBe(2);h.select(0);await h.click('next');h.select(0);await h.click('import');
  const imported=h.work().find(x=>x.params.name==='import_launcher_media').params.arguments;
  expect(imported.files).toEqual([file('one').source,file('three','dropbox').source]);
  expect(h.work().some(x=>x.params.name.includes('campaign'))).toBe(false);
  expect(h.get('imports').textContent).toContain('Access removed');expect(h.get('count').textContent).toBe('0 of 2 ready · 1 could not be copied');expect(h.get('title').textContent).toBe('Copying files');expect(h.get('chat').hidden).toBe(false);expect(h.get('chat').disabled).toBe(true);
  expect(h.get('import').disabled).toBe(true);
});
it('enforces file and volume limits in the picker before copying',async()=>{
  const h=await mount();h.notify({...initial(),limits:{files:1,batchBytes:150}});h.select(0);h.select(1);
  expect(h.get('import').disabled).toBe(true);await h.click('import');expect(h.work()).toEqual([]);
  h.select(1);expect(h.get('import').disabled).toBe(false);
});
it('uses only the preview tool and does not interpret filenames as markup',async()=>{
  const h=await mount(undefined,()=>({structuredContent:{name:'thumbnail'},content:[{type:'image',mimeType:'image/png',data:'fixture'}]}));
  h.notify({...initial(),files:[file('<img src=x onerror=alert(1)>')]});
  expect(h.w.document.querySelector('.card img')).toBeNull();
  h.w.document.querySelector<HTMLButtonElement>('.card button')!.click();await h.settle();
  expect(h.work()).toEqual([]);expect(h.tools().length).toBeGreaterThan(0);
  expect(h.w.document.querySelector('.card img')?.getAttribute('src')).toBe('data:image/png;base64,fixture');
  expect(h.w.document.querySelector('.card .media-name')?.textContent).toBe('<img src=x onerror=alert(1)>.png');
});
it('keeps a text path when the host cannot call tools from the App or send chat messages',async()=>{
  const h=await mount({});h.select(0);await h.click('import');
  expect(h.work()).toEqual([]);expect(h.get('fallback').hidden).toBe(false);expect(h.get('fallback').value).toContain('import_launcher_media');
  h.notify({import:{id:'saved-lot'},files:[{id:'ready',name:'one',state:'ready'},{id:'failed',name:'two',state:'failed'}]});await h.click('chat');
  expect(h.get('fallback').value).toContain('Keep failed or pending files visible');
  expect(h.calls.some(x=>x.method==='ui/open-link')).toBe(false);
});
it('reuses the same request ID after an ambiguous import response',async()=>{
  let attempts=0;const h=await mount(undefined,(name)=>name!=='import_launcher_media'?{structuredContent:{},content:[]}:++attempts===1?{isError:true,content:[{type:'text',text:'Response lost. Retry this lot.'}]}:{structuredContent:{import:{id:'saved-lot'},files:[]}});
  h.select(0);await h.click('import');await h.click('import');
  const calls=h.work().filter(x=>x.params.name==='import_launcher_media');
  expect(calls).toHaveLength(2);expect(calls[0].params.arguments.requestId).toBe(calls[1].params.arguments.requestId);
});
it('selects native library media without calling cloud import or presenting thumbnails as video playback',async()=>{
  const h=await mount();h.notify({files:[{name:'Native video',mimeType:'video/mp4',native:{platform:'google_ads',accountId:'123',kind:'video',id:'18'},previewUrl:'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg',thumbnailOnly:true}],sourceContext:{platform:'google_ads',accountId:'123',kind:'video',limit:25},limits:{files:25,batchBytes:2000}});
  h.select(0);await h.click('import');expect(h.work()).toEqual([]);expect(h.get('chat').hidden).toBe(true);expect(h.get('notice').textContent).toBe('Sent to the conversation.');
  expect(h.w.document.querySelector('.card img')?.getAttribute('src')).toBe('https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg');
  expect(h.w.document.querySelector('.card button')).toBeNull();
  expect(h.w.document.querySelector('.card video')).toBeNull();expect(h.w.document.body.textContent).toContain('Video thumbnail');
  const text=h.calls.find(x=>x.method==='ui/message').params.content[0].text;
  expect(text).toContain('Use this video from my Google Ads account for my campaign.');
  expect(text).toContain('"id":"18"');expect(text).toContain('own account');expect(text).not.toContain('media import null');
});

it('preserves the authorized workspace across pagination, import and the chat handoff',async()=>{
  const h=await mount(undefined,name=>name==='list_launcher_source_files'
    ?{structuredContent:{...initial(),cursor:null}}
    :{structuredContent:{import:{id:'saved-lot'},files:[{name:'one',state:'ready'}]}});
  h.notify({...initial(),workspace:{id:'client-b',name:'Client B',permission:'write'}});
  h.select(0);await h.click('next');await h.click('import');await h.click('chat');
  expect(h.work().map(t=>t.params.name)).toEqual(['list_launcher_source_files','import_launcher_media']);
  for(const call of h.work())expect(call.params.arguments.workspace_id).toBe('client-b');
  expect(h.calls.find(c=>c.method==='ui/message').params.content[0].text).toContain('workspace_id=client-b');
});

it('includes workspace scope in the text fallback when the host has no App tools',async()=>{
  const h=await mount({});h.notify({...initial(),workspace:{id:'client-b'}});h.select(0);await h.click('import');
  expect(h.get('fallback').value).toContain('"workspace_id":"client-b"');expect(h.work()).toEqual([]);
});

it('shows native thumbnails immediately, identifies the source account and handles unavailable previews', async()=>{
 const h=await mount();
 const native=(id:string)=>({platform:'meta_ads',accountId:'123',kind:'image',id});
 h.notify({workspace:{id:'w',name:'Acquisition workspace'},sourceContext:{platform:'meta_ads',accountId:'123',kind:'image'},files:[
 {name:'untitled_105',mimeType:'image/jpeg',native:native('hash-1'),previewUrl:'https://scontent.fbcdn.net/one.jpg'},
 {name:'Original filename.jpg',mimeType:'image/jpeg',native:native('hash-2'),previewUrl:'https://scontent.fbcdn.net/two.jpg'},
 {name:'Missing.jpg',mimeType:'image/jpeg',native:native('hash-3')},
 {name:'Unsafe.jpg',mimeType:'image/jpeg',native:native('hash-4'),previewUrl:'javascript:alert(1)'}]});
 expect(h.work()).toEqual([]);
 expect(h.get('source').textContent).toBe('Acquisition workspace · Meta · 123');
 expect(h.get('import').textContent).toBe('Use selection');expect(h.get('import').disabled).toBe(true);
 expect(h.w.document.querySelector('.card label')?.textContent).toContain('Image 1');
 expect(h.w.document.querySelectorAll('.card img')).toHaveLength(2);
 expect(h.w.document.querySelectorAll('.card input:checked')).toHaveLength(0);
 const first=h.w.document.querySelector<HTMLImageElement>('.card img')!;first.dispatchEvent(new h.w.Event('load'));
 expect(h.w.document.querySelector('.card')?.querySelector('.preview-status')).toBeNull();
 const second=h.w.document.querySelectorAll<HTMLImageElement>('.card img')[1];second.dispatchEvent(new h.w.Event('error'));
 expect(h.w.document.body.textContent).toContain('Preview unavailable. Refresh the library to retry.');
 expect(h.w.document.querySelectorAll('.card img')).toHaveLength(1);
 h.select(0);expect(h.get('import').textContent).toBe('Use 1 selected');await h.click('import');
 const handoff=h.calls.find(x=>x.method==='ui/message').params.content[0].text;
 expect(handoff).toContain('hash-1');expect(handoff).not.toContain('hash-2');expect(handoff).toContain('workspace_id=w');
});

it('keeps an Exports selection ticked, shows its previews and imports it under its own request ID', async()=>{
 const chosen={status:'selected',selectionId:'selection-1',preselected:true,importRequestId:'selection-1',files:[file('one','dropbox'),file('two','dropbox')],limits:{files:25,batchBytes:1000},workspace:{id:'workspace-1'}};
 const h=await mount({serverTools:{},message:{},openLinks:{}},name=>name==='preview_launcher_source_file'?{structuredContent:{},content:[{type:'image',mimeType:'image/png',data:'fixture'}]}:{structuredContent:{import:{id:'lot'},files:[{name:'one',state:'ready'}]}});
 h.notify(chosen);await h.settle();
 expect(h.w.document.querySelectorAll('.card input:checked')).toHaveLength(2);
 expect(h.w.document.querySelectorAll('.card img')).toHaveLength(2);
 expect(h.calls.some(c=>c.method==='ui/open-link')).toBe(false);
 await h.click('import');
 expect(h.work().find(c=>c.params.name==='import_launcher_media').params.arguments).toMatchObject({requestId:'selection-1',files:[file('one','dropbox').source,file('two','dropbox').source],workspace_id:'workspace-1'});
});
it('keeps user exclusions on repeated selection results and resets them for a new selection', async()=>{
 const h=await mount({});
 const picked={selectionId:'s1',preselected:true,files:[file('one','dropbox'),file('two','dropbox')]};
 h.notify(picked);h.select(0);h.notify(picked);
 expect(h.w.document.querySelectorAll('.card input:checked')).toHaveLength(1);
 await h.click('select-all');expect(h.w.document.querySelectorAll('.card input:checked')).toHaveLength(2);
 await h.click('clear');expect(h.get('import').disabled).toBe(true);
 h.notify({selectionId:'s2',preselected:true,files:[]});
 expect(h.get('count').textContent).toContain('0 selected');
});

it('switches native images and videos while preserving selections and sending video IDs, never thumbnails',async()=>{
 const media=(kind:string)=>({workspace:{id:'workspace'},files:[{name:kind,mimeType:kind+'/mp4',native:{platform:'meta_ads',accountId:'123',kind,id:kind==='video'?'video-id':'image-hash'},previewUrl:'https://scontent.fbcdn.net/poster.jpg',...(kind==='video'?{playbackUrl:'https://video.fbcdn.net/original.mp4'}:{})}],sourceContext:{platform:'meta_ads',accountId:'123',kind,limit:25}});
 const h=await mount(undefined,(_name,args)=>({structuredContent:media(args.kind)}));h.notify(media('image'));h.select(0);
 await h.click('kind-video');
 expect(h.work()[0].params.arguments).toEqual({platform:'meta_ads',accountId:'123',kind:'video',limit:25,workspace_id:'workspace'});
 const video=h.w.document.querySelector('video')!;expect(video.src).toBe('https://video.fbcdn.net/original.mp4');expect(video.poster).toBe('https://scontent.fbcdn.net/poster.jpg');expect(video.controls).toBe(true);
 h.select(0);expect(h.get('count').textContent).toContain('2 selected');await h.click('import');
 const message=h.calls.find(m=>m.method==='ui/message').params.content[0].text;
 expect(message).toContain('"id":"video-id"');expect(message).toContain('"kind":"video"');expect(message).toContain('"id":"image-hash"');expect(message).not.toContain('poster.jpg');
 await h.click('kind-image');expect(h.w.document.querySelector<HTMLInputElement>('.card input')!.checked).toBe(true);
});

const CHATGPT={serverTools:{},message:{text:{}},updateModelContext:{text:{},structuredContent:{}},experimental:{'openai/modelContext':{}}};
const library=()=>({workspace:{id:'w',name:'Form Running'},sourceContext:{platform:'meta_ads',accountId:'act_42',kind:'image'},limits:{files:25,batchBytes:1000},files:[
 {name:'Everyday pair.jpg',mimeType:'image/jpeg',native:{platform:'meta_ads',accountId:'act_42',kind:'image',id:'hash-pair'},previewUrl:'https://scontent.fbcdn.net/pair.jpg'},
 {name:'City wakes.jpg',mimeType:'image/jpeg',native:{platform:'meta_ads',accountId:'act_42',kind:'image',id:'hash-city'},previewUrl:'https://scontent.fbcdn.net/city.jpg'}]});
const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const contexts=(h:any)=>h.calls.filter((c:any)=>c.method==='ui/update-model-context');
it('shares ticked media with ChatGPT as titled attachments with HTTPS thumbnails and exact references, never importing',async()=>{
 const h=await mount(CHATGPT,undefined,{hostInfo:{name:'ChatGPT'}});h.notify(library());await wait(350);
 expect(contexts(h)).toHaveLength(0);
 h.select(1);await wait(350);
 expect(contexts(h)).toHaveLength(1);
 const [visible,background]=contexts(h)[0].params.content;
 expect(visible._meta).toMatchObject({'openai/title':'City wakes.jpg','openai/thumbnail':{src:'https://scontent.fbcdn.net/city.jpg'}});
 expect(visible.text).toContain('reference hash-city');
 expect(background.annotations).toEqual({audience:['assistant']});
 const json=JSON.parse(background.text);
 expect(json).toEqual(contexts(h)[0].params.structuredContent);
 expect(json.selection).toEqual([{key:JSON.stringify(library().files[1].native),name:'City wakes.jpg',mimeType:'image/jpeg',native:library().files[1].native}]);
 expect(json.note).toContain('Use exactly these files');
 expect(h.get('share').textContent).toBe('Attached to your next message to ChatGPT.');
 h.notify(initial());h.select(0);await wait(350);
 const cloud=contexts(h).at(-1).params.content;
 expect(cloud.filter((b:any)=>b._meta).map((b:any)=>b._meta['openai/title'])).toEqual(['City wakes.jpg','one.png']);
 expect(cloud[1]._meta['openai/thumbnail']).toBeUndefined();
 expect(cloud[1].text).toContain('not copied yet');
 expect(h.work()).toEqual([]);
});
it('clears the ticks when the attachment is removed, stays quiet, and restores the ticks ChatGPT still holds on remount',async()=>{
 const h=await mount(CHATGPT,undefined,{hostInfo:{name:'ChatGPT'}});h.notify(library());h.select(0);h.select(1);await wait(350);
 const held=contexts(h)[0].params;
 h.deliver({method:'ui/notifications/host-context-changed',params:{'openai/modelContext':{updateId:'host',content:[held.content[1],held.content[2]]}}});await h.settle();
 expect([...h.w.document.querySelectorAll('.card input')].map((c:any)=>c.checked)).toEqual([false,true]);
 await wait(350);expect(JSON.parse(contexts(h).at(-1).params.content.at(-1).text).selection.map((s:any)=>s.name)).toEqual(['City wakes.jpg']);
 const sent=contexts(h).length;
 h.deliver({method:'ui/notifications/host-context-changed',params:{'openai/modelContext':null}});await h.settle();
 expect(h.w.document.querySelectorAll('.card input:checked')).toHaveLength(0);
 expect(h.get('notice').textContent).toContain('Selection removed');
 h.notify(library());await wait(350);expect(contexts(h)).toHaveLength(sent);
 const again=await mount(CHATGPT,undefined,{hostInfo:{name:'ChatGPT'},hostContext:{'openai/modelContext':{updateId:'kept',...held}}});again.notify(library());
 expect([...again.w.document.querySelectorAll('.card input')].map((c:any)=>c.checked)).toEqual([true,true]);
 expect(again.get('count').textContent).toContain('2 selected');
 expect(again.work()).toEqual([]);
});

describe('a second copy opened by an older tool list',()=>{
 const by=(name:string)=>({toolInfo:{id:'call-1',tool:{name,inputSchema:{type:'object'}}}});
 const CHATGPT={serverTools:{},message:{text:{}},updateModelContext:{text:{},structuredContent:{}},experimental:{'openai/modelContext':{}}};
 const copying=()=>({import:{id:'saved-lot'},files:[{id:'m1',name:'one.png',state:'copying'},{id:'m2',name:'two.png',state:'queued'},{id:'m3',name:'three.png',state:'ready'}]});
 const line=(h:any)=>h.w.document.querySelector('#app > .k-follow') as HTMLElement|null;
 const quiet=(h:any)=>h.calls.filter((m:any)=>['tools/call','ui/update-model-context','ui/message'].includes(m.method));
 it.each(['import_launcher_media','get_launcher_media_import'])('steps aside to one line when %s opened it, and reads, shares and calls nothing',async(tool)=>{
  const h=await mount(CHATGPT,()=>({structuredContent:copying()}),{hostInfo:{name:'ChatGPT'},hostContext:by(tool),result:copying(),clock:true});
  await h.settle();
  expect(h.get('app').classList.contains('k-followed')).toBe(true);
  expect(line(h)!.querySelector('.k-follow__name')!.textContent).toBe('Copy of 3 files');
  expect(line(h)!.querySelector('.k-follow__note')!.textContent).toBe('Shown in the card above');
  expect(h.get('imports').children).toHaveLength(0);
  await h.run();await new Promise(r=>setTimeout(r,350));
  expect(quiet(h)).toEqual([]);
 });
 it('waits for ui/initialize when the result comes first, so the copy never draws the files',async()=>{
  const h=await mount(CHATGPT,()=>({structuredContent:copying()}),{hostContext:by('import_launcher_media'),result:copying(),holdInit:true});
  expect(h.get('imports').children).toHaveLength(0);
  await h.releaseInit();
  expect(line(h)!.textContent).toContain('Copy of 3 files');
  expect(h.get('imports').children).toHaveLength(0);
  expect(quiet(h)).toEqual([]);
 });
 it('stays whole when the picker or a link import opened it, or when the host does not say',async()=>{
  for(const hostContext of [by('list_launcher_source_files'),by('import_launcher_media_from_link'),{}]){
   const h=await mount(undefined,()=>({structuredContent:copying()}),{hostContext,result:copying()});
   expect(line(h),JSON.stringify(hostContext)).toBeNull();
   expect(h.get('imports').children.length).toBeGreaterThan(0);
  }
 });
 it('shows the whole card on Show here, which then follows the copy as the real one',async()=>{
  const h=await mount(undefined,()=>({structuredContent:copying()}),{hostContext:by('get_launcher_media_import'),result:copying(),clock:true});
  await h.settle();
  await h.run();
  expect(h.tools().map((t:any)=>t.params.name)).not.toContain('get_launcher_media_import');
  line(h)!.querySelector('button')!.click();
  await h.settle();
  expect(line(h)).toBeNull();
  expect(h.get('imports').children.length).toBeGreaterThan(0);
  await h.run(1);
  expect(h.tools().map((t:any)=>t.params.name)).toContain('get_launcher_media_import');
 });
});
