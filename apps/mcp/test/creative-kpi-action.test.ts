import { afterEach, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { CREATIVE_APP_HTML } from '../src/creative-app-markup';
const windows: JSDOM[] = [];
afterEach(() => windows.splice(0).forEach(dom => dom.window.close()));
const gallery = () => ({title:'July visuals',displayMode:'gallery',platform:'tiktok_ads',account_id:'account-1',workspace:{id:'workspace-1'},period:{since:'2026-07-01',until:'2026-07-31'},galleryQuery:{limit:24},creatives:[{id:'one',name:'One',kind:'image',platform:'tiktok_ads'}]});
async function mount(initial: any = gallery(), tools = true) {
 const dom=new JSDOM(CREATIVE_APP_HTML,{runScripts:'outside-only',url:'https://sandbox.test',pretendToBeVisual:true});windows.push(dom);
 const w=dom.window,calls:any[]=[];
 const deliver=(message:any)=>w.dispatchEvent(new w.MessageEvent('message',{source:host as any,data:{jsonrpc:'2.0',...message}}));
 const host={postMessage(m:any){calls.push(m);if(m.method==='ui/initialize')queueMicrotask(()=>deliver({id:m.id,result:{protocolVersion:'2026-01-26',hostCapabilities:{...(tools?{serverTools:{}}:{}),message:{text:{}}}}}));else if(m.method==='ui/message')queueMicrotask(()=>deliver({id:m.id,result:{}}));}};
 Object.defineProperty(w,'parent',{value:host});(w as any).ResizeObserver=class{observe(){}};
 w.eval(CREATIVE_APP_HTML.match(/<script>([\s\S]*)<\/script>/)![1]);
 const settle=()=>new Promise(resolve=>setTimeout(resolve,0));await settle();
 const notify=(payload:any)=>deliver({method:'ui/notifications/tool-result',params:{structuredContent:payload}});notify(initial);
 const get=(id:string)=>w.document.getElementById(id) as HTMLButtonElement;
 const requests=()=>calls.filter(c=>c.method==='tools/call');
 return {calls,get,notify,requests,settle,reply:async(result:any)=>{deliver({id:requests().at(-1).id,result});await settle();}};
}
it('loads KPIs directly in the displayed workspace and blocks duplicate clicks until complete',async()=>{
 const h=await mount();h.get('add-kpis').click();h.get('add-kpis').click();
 expect(h.requests()).toHaveLength(1);expect(h.get('add-kpis').disabled).toBe(true);
 expect(h.requests()[0].params).toEqual({name:'get_creative_performance',arguments:{platform:'tiktok_ads',account_id:'account-1',workspace_id:'workspace-1',since:'2026-07-01',until:'2026-07-31',metrics:['spend','impressions','ctr'],limit:24}});
 expect(h.calls.some(c=>c.method==='ui/message')).toBe(false);
 await h.reply({structuredContent:{...gallery(),displayMode:'performance',metrics:['spend'],creatives:[{...gallery().creatives[0],metrics:{spend:42}}]}});
 expect(h.get('add-kpis').hidden).toBe(true);
 expect(h.get('action-notice').textContent).toContain('Performance loaded');
});
it('preserves the gallery on tool errors and retries without prompting',async()=>{
 const h=await mount();h.get('add-kpis').click();await h.reply({isError:true,content:[{type:'text',text:'Try again'}]});
 expect(h.get('title').textContent).toBe('July visuals');expect(h.get('add-kpis').disabled).toBe(false);
 expect(h.get('action-notice').textContent).toContain('Try again');h.get('add-kpis').click();expect(h.requests()).toHaveLength(2);
 expect(h.calls.some(c=>c.method==='ui/message')).toBe(false);
});
it('ignores a delayed report after the host switches the displayed account',async()=>{
 const h=await mount();h.get('add-kpis').click();h.notify({...gallery(),title:'Another account',account_id:'account-2',workspace:{id:'workspace-2'}});
 await h.reply({structuredContent:{...gallery(),metrics:['spend']}});
 expect(h.get('title').textContent).toBe('Another account');h.get('add-kpis').click();
 expect(h.requests().at(-1).params.arguments).toMatchObject({account_id:'account-2',workspace_id:'workspace-2'});
});
it('keeps a conversation path when the dates are missing or the host cannot call tools',async()=>{
 for(const [data,tools] of [[{...gallery(),period:null},true],[gallery(),false]] as const){
  const h=await mount(data,tools);h.get('add-kpis').click();await h.settle();
  expect(h.requests()).toHaveLength(0);expect(h.calls.some(c=>c.method==='ui/message')).toBe(true);
 }
});
it('does not guess an Amazon product and resumes a pending report with its saved token',async()=>{
 const data={...gallery(),platform:'amazon_ads',galleryQuery:{limit:24,adProduct:'SB'}};
 const h=await mount({...data,galleryQuery:{limit:24}});h.get('add-kpis').click();expect(h.requests()).toHaveLength(0);
 h.notify(data);h.get('add-kpis').click();const args=h.requests()[0].params.arguments;
 await h.reply({structuredContent:{status:'PENDING',nextAction:{tool:'get_creative_performance',args:{...args,reportJobToken:'pending-token'}}}});
 expect(h.get('title').textContent).toBe('July visuals');expect(h.get('add-kpis').disabled).toBe(false);
 h.get('add-kpis').click();expect(h.requests().at(-1).params.arguments.reportJobToken).toBe('pending-token');
});

it('offers ChatGPT Ads KPIs and keeps its native account and workspace',async()=>{
 const h=await mount({...gallery(),platform:'openai_ads',account_id:'adacct_test',creatives:[{id:'ad_one',name:'Gift card',kind:'image',thumbnail:'https://images.oaiusercontent.com/gift.png',platform:'openai_ads',relatedAds:[{id:'ad_one',name:'Gift card'}]}]});
 expect(h.get('add-kpis').hidden).toBe(false); expect(h.get('tally').textContent).toContain('ChatGPT Ads');
 h.get('add-kpis').click();
 expect(h.requests()[0].params).toMatchObject({name:'get_creative_performance',arguments:{platform:'openai_ads',account_id:'adacct_test',workspace_id:'workspace-1'}});
});

it('loads ChatGPT Ads trends with native ad IDs instead of reporting missing account context',async()=>{
 const h=await mount({...gallery(),platform:'openai_ads',account_id:'adacct_test',creatives:[{id:'ad_one',name:'Gift card',kind:'image',thumbnail:'https://images.oaiusercontent.com/gift.png',platform:'openai_ads',relatedAds:[{id:'ad_one',name:'Gift card'}]}]});
 (h.get('sheet').querySelector('.card') as HTMLButtonElement).click();
 h.get('detail-trends').click();
 expect(h.get('trend-status').textContent).not.toContain('account context is missing');
 expect(h.requests().at(-1).params).toMatchObject({name:'get_creative_trends',arguments:{platform:'openai_ads',account_id:'adacct_test',workspace_id:'workspace-1',subject:{type:'ad',ids:['ad_one']},compare_previous:true}});
 await h.reply({structuredContent:{platform:'openai_ads',account_id:'adacct_test',metrics:['spend'],period:{since:'2026-07-01',until:'2026-07-31'},totals:{spend:10},daily:[{date:'2026-07-01',metrics:{spend:10}}],comparison:{period:{since:'2026-05-31',until:'2026-06-30'},totals:{spend:5},daily:[{date:'2026-05-31',metrics:{spend:5}}],deltas:{spend:{absolute:5,relativePercent:100,percentagePoints:null}}},currency:'EUR',warnings:[]}});
 expect(h.get('trend-result').hidden).toBe(false); expect(h.get('trend-summary').textContent).toContain('100');
});
