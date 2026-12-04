import { afterEach,expect,it,vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { pickerPage } from '../../src/launcher/media-picker';
const windows:JSDOM[]=[];afterEach(()=>windows.splice(0).forEach(w=>w.window.close()));
it('runs the same selector outside an MCP host and returns a copyable conversation handoff',async()=>{
  const dom=new JSDOM(pickerPage('picker-id',[{connectionId:'connection',folder:'</script><img src=x onerror=alert(1)>'}]),{runScripts:'outside-only',url:'https://mcp.example/launcher-picker/cap'});windows.push(dom);
  const w=dom.window;await new Promise(r=>w.addEventListener('load',r,{once:true}));
  const requested:any[]=[];(w as any).fetch=vi.fn(async(_url:string,request:any)=>{const body=JSON.parse(request.body);requested.push(body);return {ok:true,json:async()=>({structuredContent:body.name==='list_launcher_source_files'?{files:[{name:'hero',byteLength:100,mimeType:'image/png',source:{provider:'google_drive',connectionId:'c',fileId:'one',version:'1',pickerProof:'proof'}}],sourceContext:{root:0},limits:{files:25,batchBytes:1000}}:{import:{id:'saved-import'},files:[{name:'hero',state:'ready'}]}})};});
  w.postMessage=((data:any)=>queueMicrotask(()=>w.dispatchEvent(new w.MessageEvent('message',{data,source:w,origin:w.location.origin})))) as any;
  (w as any).ResizeObserver=class{observe(){}};
  Array.from(w.document.scripts).forEach(s=>w.eval(s.textContent!));w.document.dispatchEvent(new w.Event('DOMContentLoaded',{bubbles:true}));
  const tick=()=>new Promise(r=>setTimeout(r,0));await tick();
  const work=()=>requested.filter(r=>r.name!=='preview_launcher_source_file');expect(work()).toEqual([{name:'list_launcher_source_files',args:{root:0}}]);expect(w.document.querySelector('img')).toBeNull();
  const check=w.document.querySelector<HTMLInputElement>('.card input')!;check.checked=true;check.dispatchEvent(new w.Event('change'));w.document.getElementById('import')!.click();await tick();
  expect(work()[1].name).toBe('import_launcher_media');expect(work()[1].args.files[0].pickerProof).toBe('proof');
  w.document.getElementById('chat')!.click();await tick();expect((w.document.getElementById('fallback') as HTMLTextAreaElement).value).toContain('saved-import');
});
