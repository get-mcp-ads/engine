import type { ToolCall } from "./creative-performance";
import type { BusinessReview, BusinessSource, Period, SourceResult } from "./business-schema";
import type { LandingConfig, LandingRecord } from "./landing-schema";
import { sourceReportRequest, businessValues } from "./business-review";
import { numeric } from "./creative-metrics";
import { normalizeLandingUrl, report, put, emptyCoverage } from "./landing-review";

type Row=Record<string,unknown>;
const obj=(v:unknown):Row=>v&&typeof v==="object"&&!Array.isArray(v)?v as Row:{};
const arr=(v:unknown):Row[]=>Array.isArray(v)?v.map(obj):[];
const str=(v:unknown)=>typeof v==="string"&&v? v:null;
const unique=<T>(v:T[])=>[...new Set(v)];
const PAGE_LIMIT=60, SEGMENT_LIMIT=1000;
const regexEscape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const TRACKING_PAIR="(?i:utm_[a-z0-9_]+|gclid|dclid|gbraid|wbraid|fbclid|ttclid|msclkid|epik)(?:=[^&#]*)?";
export function landingPageExpression(url:string,full=false):string {
  const u=new URL(url),prefix=regexEscape((full?u.origin:"")+u.pathname),pairs=u.search.slice(1).split("&").filter(Boolean);
  const query=pairs.length?"\\?(?:"+TRACKING_PAIR+"&)*"+pairs.map(regexEscape).join("(?:&"+TRACKING_PAIR+")*&")+"(?:&"+TRACKING_PAIR+")*":"(?:\\?"+TRACKING_PAIR+"(?:&"+TRACKING_PAIR+")*)?";
  return "^"+prefix+query+regexEscape(u.hash)+"$";
}
export function gaLandingRequest(p:Period,config:LandingConfig,url?:string,segments=false):Row {
  const expressions:Row[]=[{filter:{fieldName:"hostName",stringFilter:{matchType:"EXACT",value:new URL(config.site_origin).hostname,caseSensitive:false}}}];
  if(url)expressions.push({filter:{fieldName:"landingPagePlusQueryString",stringFilter:{matchType:"FULL_REGEXP",value:landingPageExpression(url),caseSensitive:true}}});
  return {dateRanges:[{startDate:p.since,endDate:p.until}],dimensions:url?(segments?["deviceCategory","sessionSourceMedium"]:[]):["landingPagePlusQueryString"],metrics:["sessions","engagedSessions","keyEvents","ecommercePurchases","purchaseRevenue",config.key_event?`sessionKeyEventRate:${config.key_event}`:"sessionKeyEventRate"],dimensionFilter:{andGroup:{expressions}},orderBys:[{metric:{metricName:"sessions"},desc:true}],limit:url?(segments?SEGMENT_LIMIT:1):PAGE_LIMIT};
}
const gaValues=(row:Row,source:BusinessSource,config:LandingConfig)=>({...businessValues(row,source),sessionKeyEventRate:numeric(row[config.key_event?`sessionKeyEventRate:${config.key_event}`:"sessionKeyEventRate"])!==null?numeric(row[config.key_event?`sessionKeyEventRate:${config.key_event}`:"sessionKeyEventRate"])!*100:null});

export function landingFocusUrls(review:BusinessReview):string[] {
  const lists=review.sources.filter(s=>!["ga4","search_console"].includes(s.source.platform)).map(s=>s.breakdown.rows.slice().sort((a,b)=>(b.current.spend??-1)-(a.current.spend??-1)).map(r=>r.id));
  const interleaved:string[]=[];
  for(let i=0;i<Math.max(0,...lists.map(l=>l.length));i++)for(const list of lists)if(list[i])interleaved.push(list[i]);
  return unique([...interleaved,...review.sources.flatMap(s=>(s.landing?.records??[]).filter(r=>r.scope==="page"&&r.mapping==="reported_page").map(r=>r.url!))]);
}

export async function loadLandingAnalytics(call:ToolCall,source:BusinessSource,periods:Period[],config:LandingConfig,shell:SourceResult,resume:SourceResult|undefined,focusUrls:string[]):Promise<void> {
  const saved=resume?.status==="pending"?obj(resume.reportState?.reports.analytics?.payload):{},resuming=Array.isArray(saved.targets),limit=config.page_limit??12;
  let targets:string[]=resuming?(saved.targets as string[]):[],index=resuming?Number(saved.nextIndex??0):0;
  if(resuming){shell.landing=structuredClone(resume!.landing!);shell.warnings=[...resume!.warnings].filter(w=>!w.startsWith("Loading exact page evidence:"));}
  else {
    const discovered:string[]=[];
    for(const p of periods){
      try{
        let r:ReturnType<typeof report>;
        if(source.platform==="ga4"){
          const payload=obj(await call("ga4_batch_run_reports",{propertyId:source.account_id,reports:[gaLandingRequest(p,config)]}));r=report(arr(payload.reports)[0],"data",PAGE_LIMIT);
        }else{
          const q=sourceReportRequest(source,p,true);r=report(await call(q.name,{...q.arguments,limit:PAGE_LIMIT,filters:[{field:"page",operator:"contains",value:config.site_origin+"/"}]}),"data",PAGE_LIMIT);
        }
        for(const row of r.data){const raw=source.platform==="ga4"?row.landingPagePlusQueryString:row.page,u=normalizeLandingUrl(raw,config.site_origin,source.platform==="ga4");if(u&&new URL(u).origin===config.site_origin)discovered.push(u);}
      }catch{shell.warnings.push("Page discovery could not be completed for one period; selected ad destinations are still investigated when available.");}
    }
    targets=unique([...focusUrls,...discovered]).filter(u=>normalizeLandingUrl(u,config.site_origin)===u&&new URL(u).origin===config.site_origin&&!(source.platform==="ga4"&&new URL(u).hash)).slice(0,limit);
    shell.landing!.coverage=emptyCoverage(limit);
    for(const side of ["current","previous"] as const)shell.landing!.coverage[side]={loaded:false,returned:0,totalRows:targets.length,partial:false};
    shell.warnings.push(`This is a selected-page diagnosis (up to ${limit} pages), prioritizing observed Ads destinations, then discovery from both periods. It is not a complete site audit. Each page total is queried directly, including recognized tracking variants.`);
  }
  const records=new Map(shell.landing!.records.map(r=>[r.id,r])),coverage=shell.landing!.coverage,selected=targets.slice(index,index+2);
  for(const url of selected){
    const rec:LandingRecord={id:JSON.stringify(["page",url]),name:url,url,originalUrls:[url],matchExpression:landingPageExpression(url,source.platform==="search_console"),mapping:"reported_page",scope:"page",entityType:"page",adId:null,campaignId:null,campaignName:null,device:null,channel:null,current:{},previous:{}};
    for(let i=0;i<2;i++){
      const side=i?"previous":"current";
      try{
        let total:ReturnType<typeof report>,segments:ReturnType<typeof report>|undefined;
        if(source.platform==="ga4"){
          const payload=obj(await call("ga4_batch_run_reports",{propertyId:source.account_id,reports:[gaLandingRequest(periods[i],config,url),gaLandingRequest(periods[i],config,url,true)]})),reports=arr(payload.reports);
          total=report(reports[0],"data",2);
          try{segments=report(reports[1],"data",SEGMENT_LIMIT);}catch{coverage[side].partial=true;shell.warnings.push(`${side} device/channel report is unavailable for ${url}.`);}
        }else{
          const q=sourceReportRequest(source,periods[i],false);total=report(await call(q.name,{...q.arguments,limit:2,filters:[{field:"page",operator:"includingRegex",value:landingPageExpression(url,true)}]}),"data",2);
        }
        coverage[side].loaded=true;coverage[side].returned++;coverage[side].partial ||= total.partial;shell.warnings.push(...total.warnings);
        if(total.data.length>1)throw Error("Expected one page aggregate.");
        if(total.data.length===1)put(records,rec,source.platform==="ga4"?gaValues(total.data[0],source,config):businessValues(total.data[0],source),side);
        else{records.set(rec.id,records.get(rec.id)??rec);shell.warnings.push(`${side} page aggregate returned no row for ${url}; absence remains unknown.`);coverage[side].partial=true;}
        if(segments){
          coverage[side].partial ||= segments.partial;shell.warnings.push(...segments.warnings);
          const batch=new Map<string,LandingRecord>();
          for(const row of segments.data){const device=str(row.deviceCategory),channel=str(row.sessionSourceMedium);if(!device||!channel)throw Error("Invalid segment identity.");const segment:LandingRecord={...rec,id:JSON.stringify(["segment",url,device,channel]),scope:"segment",device,channel};put(batch,segment,gaValues(row,source,config),side);}
          for(const row of batch.values())put(records,row,row[side],side);
          const pageSessions=records.get(rec.id)?.[side].sessions,values=[...batch.values()].map(r=>r[side].sessions),segmentSessions=values.every(v=>v!==null&&v!==undefined)?values.reduce<number>((n,v)=>n+(v??0),0):null;
          if(pageSessions!==null&&pageSessions!==undefined&&segmentSessions!==null&&Math.abs(pageSessions-segmentSessions)>0.5){
            coverage[side].partial=true;
            shell.warnings.push(`${side} GA4 device/channel sessions (${segmentSessions}) do not reconcile with the native page aggregate (${pageSessions}) for ${url}. The page total is retained. Check measurement and segment coverage before interpreting device/channel differences.`);
          }
        }
      }catch{coverage[side].partial=true;records.set(rec.id,records.get(rec.id)??rec);shell.warnings.push(`${side} exact page evidence could not be completed for ${url}. Missing figures are unknown.`);}
    }
  }
  shell.landing!.records=[...records.values()];index+=selected.length;
  if(index<targets.length){shell.status="pending";shell.reportState={reports:{analytics:{payload:{targets,nextIndex:index}}}};shell.warnings.push(`Loading exact page evidence: ${index}/${targets.length} pages processed. Continue to retain and complete this selection.`);}
  if(!targets.length)shell.warnings.push("No usable page URLs were found for this origin. Unknown entry pages, fragments in GA4 and other origins are not guessed.");
}
