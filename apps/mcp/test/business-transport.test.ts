import {afterEach,it,expect,vi} from 'vitest';
import {z} from 'zod';
import {collect} from '../src/registry';
import {businessSource} from '../src/business-schema';
import {loadBusinessSource,businessPayload,newBusinessReview,finishBusinessSource} from '../src/business-review';
const p={since:'2026-07-01',until:'2026-07-07'},before={since:'2026-06-24',until:'2026-06-30'};
const json=(v:unknown)=>new Response(JSON.stringify(v),{headers:{'content-type':'application/json'}});
const config={accessToken:'fixture',clientId:'fixture',clientSecret:'fixture',refreshToken:'fixture',developerToken:'fixture'};
const invoke=(platform:any)=>async(name:string,args:Record<string,unknown>)=>{const t=collect(platform,config).find(t=>t.name===name)!;const out=await t.handler(z.object(t.shape).parse(args)) as any;if(out.isError)throw Error(out.content[0].text);return JSON.parse(out.content[0].text);};
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
it.each(['tiktok_ads','meta_ads','google_ads','ga4','search_console'])('executes native %s handlers with real HTTP response shapes',async platform=>{
 const requests:{url:URL;body:any}[]=[];
 vi.stubGlobal('fetch',vi.fn(async(input:unknown,init?:RequestInit)=>{
  const u=new URL(String(input));const body=init?.body?JSON.parse(String(init.body).startsWith('{')?String(init.body):'{}'):{};requests.push({url:u,body});
  if(u.hostname==='oauth2.googleapis.com')return json({access_token:'fixture',expires_in:3600,token_type:'Bearer'});
  if(platform==='tiktok_ads')return u.pathname.includes('advertiser/info')?json({code:0,data:{list:[{advertiser_id:'123',currency:'EUR',timezone:'Europe/Paris'}]}}):json({code:0,data:{list:[{dimensions:{advertiser_id:'123',campaign_id:'456',campaign_name:'Exact campaign'},metrics:{spend:'100',impressions:'1000',clicks:'20',conversion:'5'}}],page_info:{total_page:1,page:1,total_number:1}}});
  if(platform==='meta_ads')return u.pathname.endsWith('/insights')?json({data:[{account_id:'123',campaign_id:'456',campaign_name:'Exact campaign',spend:'100',impressions:'1000',clicks:'20',actions:[{action_type:'offsite_conversion.fb_pixel_purchase',value:'5'}]}]}):json({id:'act_123',currency:'EUR',timezone_name:'Europe/Paris'});
  if(platform==='google_ads'){const data={results:[{customer:{id:'123',currencyCode:'EUR',timeZone:'Europe/Paris'},campaign:{id:'456',name:'Exact campaign'},metrics:{costMicros:'100000000',impressions:'1000',clicks:'20',conversions:5}}]};return json(u.pathname.endsWith(':searchStream')?[data]:data);}
  if(platform==='ga4')return u.pathname.includes(':runReport')?json({dimensionHeaders:(body.dimensions||[]).map((d:any)=>({name:d.name})),metricHeaders:body.metrics.map((m:any)=>({name:m.name,type:'TYPE_FLOAT'})),rows:[{dimensionValues:(body.dimensions||[]).map(()=>({value:'Paid Social'})),metricValues:body.metrics.map((m:any)=>({value:String(({sessions:100,engagedSessions:50,keyEvents:10,ecommercePurchases:5,purchaseRevenue:100} as any)[m.name])}))}],rowCount:1,metadata:{subjectToThresholding:true,currencyCode:'EUR',timeZone:'Europe/Paris'}}):json({name:'properties/123',currencyCode:'EUR',timeZone:'Europe/Paris'});
  return json({rows:[{keys:(body.dimensions||[]).map(()=> 'https://example.com/page'),clicks:20,impressions:1000,ctr:0.02,position:4}],responseAggregationType:'byProperty'});
 }));
 const source=businessSource.parse({platform,account_id:platform==='search_console'?'sc-domain:example.com':'123'}),r=await loadBusinessSource(invoke(platform),source,p,before);
 expect(r.status,r.error||r.warnings.join(' ')).toBe(platform==='ga4'?'partial':'ready');
 expect(r.breakdown.rows).toHaveLength(1);
 if(platform==='ga4'){expect(r.metrics.find(m=>m.key==='engagementRate')?.current).toBe(50);expect(r.warnings.join(' ')).toContain('thresholding');}
 else {expect(r.metrics.find(m=>m.key==='ctr')?.current).toBe(2);if(platform!=='search_console')expect(r.metrics.find(m=>m.key==='spend')?.current).toBe(100);}
 const reports=requests.filter(r=>r.url.pathname.includes('integrated/get')||r.url.pathname.endsWith('/insights')||r.url.pathname.includes(':runReport')||r.url.pathname.includes('searchAnalytics/query')||r.body.query?.includes('metrics.'));
 expect(reports.length).toBeGreaterThanOrEqual(4);
});
it('resumes Pinterest reporting jobs without polling loops, duplicate creation or leaked tokens',async()=>{
 let creates=0,polls=0,downloads=0,ready=false;
 vi.stubGlobal('fetch',vi.fn(async(input:unknown,init?:RequestInit)=>{
  const u=new URL(String(input));
  if(u.pathname.endsWith('/ad_accounts'))return json({items:[{id:'123',currency:'EUR'}]});
  if(u.pathname.endsWith('/reports')){
   if(init?.method==='POST')return json({token:'private-job-'+(++creates)});
   polls++;return json(ready?{report_status:'FINISHED',url:'https://reports.example/'+u.searchParams.get('token')}:{report_status:'IN_PROGRESS'});
  }
  if(u.hostname==='reports.example'){downloads++;return json([{CAMPAIGN_ID:'456',CAMPAIGN_NAME:'Exact campaign',SPEND_IN_DOLLAR:100,IMPRESSION_1:1000,CLICKTHROUGH_1:20,TOTAL_CHECKOUT:5}]);}
  throw Error('Unexpected fixture URL');
 }));
 const source=businessSource.parse({platform:'pinterest_ads',account_id:'123'}),call=invoke('pinterest_ads');
 let r=await loadBusinessSource(call,source,p,before);
 expect(r.status).toBe('pending');expect(creates).toBe(4);expect(polls).toBe(0);
 const report=finishBusinessSource(newBusinessReview({id:crypto.randomUUID(),revision:1,name:'Client',objective:'',notes:'',updatedAt:'',sources:[source]},p),r);
 const payload=businessPayload(report);expect(payload.nextAction?.retryAfterSeconds).toBe(3);expect(JSON.stringify(payload)).not.toContain('private-job');
 r=await loadBusinessSource(call,source,p,before,r);expect(r.status).toBe('pending');expect(creates).toBe(4);expect(polls).toBe(4);
 ready=true;r=await loadBusinessSource(call,source,p,before,r);
 expect(r.status,r.error||r.warnings.join(' ')).toBe('ready');expect(creates).toBe(4);expect(polls).toBe(8);expect(downloads).toBe(4);expect(r.reportState).toBeUndefined();expect(r.metrics.find(m=>m.key==='spend')?.current).toBe(100);expect(r.breakdown.rows[0].name).toBe('Exact campaign');
});
