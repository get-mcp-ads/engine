import { loadLandingAnalytics } from "./landing-analytics";
import { OPENAI_ADS_ATTRIBUTION, OPENAI_ADS_REPORT_NOTES } from "@get-mcp-ads/db/openai-ads";
import { numeric } from "./creative-metrics";
import { payloadWarnings, type ToolCall } from "./creative-performance";
import { businessAccountInfo, businessDefinitions, businessValues, newBusinessReview, sourceReportRequest } from "./business-review";
import { sourceLabels, type BusinessClient, type BusinessReview, type BusinessSource, type Metric, type Period, type SourceResult } from "./business-schema";
import type { LandingConfig, LandingCoverage, LandingFinding, LandingPage, LandingPages, LandingPageSource, LandingRecord, Values } from "./landing-schema";

type Row = Record<string, unknown>;
const obj = (v:unknown):Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {};
const arr = (v:unknown):Row[] => Array.isArray(v) ? v.map(obj) : [];
const str = (v:unknown):string|null => typeof v === "string" && v.trim() ? v : typeof v === "number" && Number.isSafeInteger(v) ? String(v) : null;
const unique = <T>(v:T[]) => [...new Set(v)];
const ADS_LIMIT = 30, PAGE_LIMIT = 60;
const tracking = /^(utm_[a-z0-9_]+|gclid|dclid|gbraid|wbraid|fbclid|ttclid|msclkid|epik)$/i;
const METHODS = [
  "Pages are joined by an explicit site origin and conservative URL normalization. Only known advertising tracking parameters are removed. Scheme, host, path case, trailing slash, fragments and functional query parameters remain distinct. No redirects, canonical tags or website content were fetched.",
  "Meta, TikTok and Pinterest use the currently readable ad destination configuration, not proof of the destination used during the reporting period. Ads with multiple distinct destinations or unresolved templates are left unassigned. Their spend is never copied to each possible page.",
  "Google Ads uses its native unexpanded landing-page report. GA4 uses the first page of a session, filtered to the chosen hostname. Search Console uses canonical indexed page URLs. These measurement scopes can disagree; a shared URL does not attribute GA4 purchases to an ad.",
  "Metrics stay separate by account, currency, reporting timezone and native attribution definition. Advertising results and GA4 outcomes are never added. Ads totals are independent account reports; page and device selections are bounded and are not account totals.",
  "Missing rows remain unknown, including the previous period. Ratios are recomputed from compatible denominators. Investigation thresholds are screening rules, not significance tests or causal conclusions; they do not establish wasted spend or a broken page.",
  "Search query exploration, page crawling, speed tests and automatic campaign changes are not part of this saved diagnosis. Preparing a test uses the evidence and requires a user-chosen action.",
];

export function normalizeLandingUrl(value:unknown, origin:string, relative=false):string|null {
  if(typeof value!=="string" || !value || value.length>2000 || /[\u0000-\u0020\u007f\\]/.test(value) || /\{|\}|%7b|%7d/i.test(value))return null;
  if(relative && (!value.startsWith("/") || value.startsWith("//")))return null;
  try {
    const u = relative ? new URL(value,origin) : new URL(value);
    if(!["https:","http:"].includes(u.protocol) || u.username || u.password)return null;
    const parts=u.search.slice(1).split("&").filter(Boolean).filter(part=>{
      try{return !tracking.test(part.split("=")[0]);}catch{return true;}
    });
    u.search=parts.length?"?"+parts.join("&"):"";
    if(/__[A-Z][A-Z0-9_]*__/.test(u.href))return null;
    return u.href.length<=2000 ? u.href : null;
  }catch{return null;}
}

export function newLandingReview(client:BusinessClient, input:LandingConfig & {since:string;until:string;title?:string}):BusinessReview {
  const excludesAdjust = client.sources.some(s => s.platform === "adjust");
  const excludesAppsFlyer = client.sources.some(s => s.platform === "appsflyer");
  client = { ...client, sources: client.sources.filter(s => s.platform !== "adjust" && s.platform !== "appsflyer") };
  if (!client.sources.length) throw new Error("Landing-page reviews need a web analytics or advertising source. Adjust attribution is available in business reviews and reports.");
  const review = newBusinessReview(client,input);
  if (excludesAppsFlyer) review.methodology = [...review.methodology, "AppsFlyer applications have no web landing-page evidence and are excluded from this page diagnosis. Their attribution remains available in this client's business review."];
  if (excludesAdjust) review.methodology = [...review.methodology, "Adjust applications have no web landing-page evidence and are excluded from this page diagnosis. Their attribution and revenue remain available in this client's business review."];
  return {...review,kind:"landing_pages",title:input.title??`${client.name} · Landing pages`,landingConfig:{site_origin:input.site_origin,min_sessions:input.min_sessions,page_limit:input.page_limit??12,...(input.key_event?{key_event:input.key_event}:{})},methodology:[...review.methodology,...METHODS],sources:review.sources.sort((a,b)=>Number(["ga4","search_console"].includes(a.source.platform))-Number(["ga4","search_console"].includes(b.source.platform))).map(s=>({...s,breakdown:{dimension:"Landing page",rows:[],limit:PAGE_LIMIT,partial:false}}))};
}

type Definition = Pick<Metric,"key"|"label"|"format"|"definition">;
export function landingDefinitions(source:BusinessSource, config:LandingConfig):Definition[] {
  if(source.platform!=="ga4")return businessDefinitions(source);
  return [...businessDefinitions(source),{key:"sessionKeyEventRate",label:config.key_event?`${config.key_event} session rate`:"Key-event session rate",format:"percent" as const,definition:config.key_event?`Percentage of sessions with the registered GA4 key event ${config.key_event}; not event occurrences divided by sessions.`:"Percentage of sessions with at least one configured GA4 key event. Outcomes may differ; no event is assumed to be a purchase."}];
}
export function landingMetrics(definitions:Definition[], current:Values, previous:Values):Metric[] {
  return definitions.map(d=>{const a=current[d.key]??null,b=previous[d.key]??null,absolute=a===null||b===null?null:a-b;return {...d,current:a,previous:b,absolute,relativePercent:absolute===null||b===0?null:absolute/Math.abs(b!)*100,direction:"neutral"};});
}
function sum(rows:Values[],key:string):number|null {
  if(!rows.length || rows.some(r=>r[key]===null || r[key]===undefined || !Number.isFinite(r[key])))return null;
  return rows.reduce((n,r)=>n+r[key]!,0);
}
function weighted(rows:Values[],key:string,weight:string):number|null {
  const total=sum(rows,weight);if(total===null || total<=0)return null;
  if(rows.some(r=>r[weight]!>0 && (r[key]===null || r[key]===undefined)))return null;
  return rows.reduce((n,r)=>n+(r[key]??0)*r[weight]!,0)/total;
}
export function aggregateLandingValues(rows:Values[], source:BusinessSource):Values {
  const result:Values={};
  if(source.platform==="ga4"){
    for(const k of ["sessions","engagedSessions","keyEvents","ecommercePurchases","purchaseRevenue"])result[k]=sum(rows,k);
    result.engagementRate=result.sessions!>0 && result.engagedSessions!==null ? result.engagedSessions!/result.sessions!*100 : null;
    result.sessionKeyEventRate=weighted(rows,"sessionKeyEventRate","sessions");
  }else if(source.platform==="search_console"){
    result.clicks=sum(rows,"clicks");result.impressions=sum(rows,"impressions");
    result.ctr=result.impressions!>0 && result.clicks!==null?result.clicks!/result.impressions!*100:null;
    result.position=weighted(rows,"position","impressions");
  }else{
    for(const k of ["spend","impressions","clicks",source.result_metric??"conversions"])result[k]=sum(rows,k);
    if(source.platform==="openai_ads")result.order_created_attributed_sales=sum(rows,"order_created_attributed_sales");
    result.ctr=result.impressions!>0&&result.clicks!==null?result.clicks!/result.impressions!*100:null;
    result.cpm=result.impressions!>0&&result.spend!==null?result.spend!/result.impressions!*1000:null;
    result.cpc=result.clicks!>0&&result.spend!==null?result.spend!/result.clicks!:null;
    result.cpa=result[source.result_metric??"conversions"]!>0&&result.spend!==null?result.spend!/result[source.result_metric??"conversions"]!:null;
  }
  return result;
}
function hasValues(v:Values){return Object.values(v).some(x=>x!==null);}
function recordMetrics(records:LandingRecord[], source:BusinessSource, config:LandingConfig):Metric[] {
  return landingMetrics(landingDefinitions(source,config),aggregateLandingValues(records.map(r=>r.current).filter(hasValues),source),aggregateLandingValues(records.map(r=>r.previous).filter(hasValues),source));
}
export const emptyCoverage = (limit:number):LandingCoverage => ({current:{loaded:false,returned:0,totalRows:null,partial:true},previous:{loaded:false,returned:0,totalRows:null,partial:true},matchedRecords:0,unassignedRecords:0,outsideSiteRecords:0,limit});
type Report = {data:Row[];partial:boolean;warnings:string[];totalRows:number|null};
export function report(payload:unknown, key:string, limit:number):Report {
  const p=obj(payload);
  if(p.error || p.success===false || p.status==="error" || Array.isArray(p.errors)&&p.errors.length || !Array.isArray(p[key]))throw Error("Source returned no readable report.");
  const all=arr(p[key]),data=all.slice(0,limit),meta=obj(p.metadata),pagination=obj(obj(p.debug).pagination),warnings=payloadWarnings(p);
  const totalRows=numeric(p.totalRowCount??p.rowCount),quality=Boolean(meta.subjectToThresholding||meta.dataLossFromOtherRow||Array.isArray(meta.samplingMetadatas)&&meta.samplingMetadatas.length);
  if(quality)warnings.push("GA4 applies thresholding, sampling or high-cardinality grouping; figures require a measurement check.");
  return {data,totalRows,warnings,partial:quality||p.partial===true||p.truncated===true||pagination.truncated===true||all.length>=limit||(totalRows!==null&&totalRows>data.length)};
}

export function landingReportRequest(source:BusinessSource,p:Period):{name:string;arguments:Row} {
  const q=sourceReportRequest(source,p,true);
  if(source.platform==="openai_ads")return {name:q.name,arguments:{...q.arguments,level:"ad",maxRows:ADS_LIMIT}};
  if(source.platform==="tiktok_ads")return {name:q.name,arguments:{...q.arguments,dataLevel:"AUCTION_AD",dimensions:["ad_id"],orderField:"spend",orderType:"DESC",limit:ADS_LIMIT}};
  if(source.platform==="meta_ads")return {name:q.name,arguments:{...q.arguments,level:"ad",limit:ADS_LIMIT}};
  if(source.platform==="pinterest_ads")return {name:q.name,arguments:{...q.arguments,level:"AD",columns:["AD_ID","AD_NAME","CAMPAIGN_ID","CAMPAIGN_NAME",...(q.arguments.columns as string[]).filter(k=>!k.startsWith("CAMPAIGN_"))],limit:ADS_LIMIT}};
  if(source.platform==="google_ads")return {name:"google_ads_get_landing_pages",arguments:{customerId:source.account_id,startDate:p.since,endDate:p.until,limit:PAGE_LIMIT}};
  throw Error("Use the native analytics page report.");
}

function mapping(originalUrls:string[],config:LandingConfig,reported=false,relative=false):Pick<LandingRecord,"url"|"mapping"|"originalUrls"> {
  const originals=unique(originalUrls.filter(Boolean)),resolved=originals.map(u=>normalizeLandingUrl(u,config.site_origin,relative));
  if(!originals.length || resolved.some(u=>!u))return {url:null,mapping:"unavailable",originalUrls:originals};
  const urls=unique(resolved as string[]);
  if(urls.length!==1)return {url:null,mapping:"ambiguous",originalUrls:originals};
  if(new URL(urls[0]).origin!==config.site_origin)return {url:urls[0],mapping:"outside_site",originalUrls:originals};
  return {url:urls[0],mapping:reported?"reported_page":"configured_destination",originalUrls:originals};
}
function strings(v:unknown):string[]{return v===null||v===undefined||v===""?[]:Array.isArray(v)?v.flatMap(strings):typeof v==="string"?[v]:["[unreadable destination]"];}
export function metaDestinations(raw:Row):string[] {
  const c=obj(raw.creative),story=obj(c.object_story_spec),link=obj(story.link_data),video=obj(story.video_data),feed=obj(c.asset_feed_spec);
  return unique([...strings(c.link_url),...strings(link.link),...strings(obj(obj(link.call_to_action).value).link),...strings(obj(obj(video.call_to_action).value).link),...arr(link.child_attachments).flatMap(a=>[...strings(a.link),...strings(obj(obj(a.call_to_action).value).link)]),...arr(feed.link_urls).flatMap(u=>[...strings(u.website_url),...strings(u.deeplink_url)])]);
}
async function adMetadata(call:ToolCall,source:BusinessSource,ids:string[]):Promise<Map<string,Row>> {
  if(!ids.length)return new Map();
  if(source.platform==="openai_ads"){
    if(ids.some(id=>!/^ad_[A-Za-z0-9_-]{1,128}$/.test(id)))throw Error("Invalid ChatGPT reporting ad identity.");
    const out=new Map<string,Row>();
    for(const id of ids){const row=obj(await call("openai_ads_get_ad",{adAccountId:source.account_id,adId:id}));if(row.id!==id)throw Error("Unexpected ChatGPT ad identity.");out.set(id,row);}
    return out;
  }
  if(ids.some(id=>!/^\d+$/.test(id)))throw Error("Invalid reporting ad identity.");
  let data:Row[];
  if(source.platform==="tiktok_ads"){
    const p=obj(await call("tiktok_get_entities_raw",{advertiserId:source.account_id,entityType:"ad",fields:["ad_id","ad_name","campaign_id","adgroup_id","creative_type","smart_plus_ad_id","landing_page_url","landing_page_urls"],filtering:{ad_ids:ids,primary_status:"STATUS_ALL"},pageSize:100}));
    const outer=obj(p.data),body=obj(outer.data);data=arr(body.list??outer.list);
    const parents=unique(data.filter(r=>ids.includes(String(r.ad_id))).map(r=>str(r.smart_plus_ad_id)).filter((id):id is string=>Boolean(id&&/^\d+$/.test(id)&&id!=="0")));
    if(parents.length){
      const details=new Map<string,Row>();
      try{
        const reply=obj(await call("tiktok_get_read_endpoint",{endpoint:"smart_plus/ad/get",parameters:{advertiser_id:source.account_id,filtering:{smart_plus_ad_ids:parents,primary_status:"STATUS_ALL"},page_size:100,fields:["smart_plus_ad_id","advertiser_id","landing_page_url_list","deeplink_list","ad_configuration"]}}));
        const outer=obj(reply.data),body=obj(outer.data);
        for(const r of arr(body.list??outer.list)){const id=str(r.smart_plus_ad_id);if(!id||!parents.includes(id))continue;if(details.has(id)||r.advertiser_id&&String(r.advertiser_id)!==source.account_id)throw Error("Ambiguous Smart+ identity.");details.set(id,r);}
      }catch{details.clear();}
      data=data.map(r=>{
        const id=str(r.smart_plus_ad_id);if(!id||!parents.includes(id))return r;
        const parent=details.get(id),configuration=obj(parent?.ad_configuration),singleSite=configuration.product_info_enabled==="NON_CATALOG"&&(!configuration.product_set_id||configuration.product_set_id==="0")&&arr(parent?.deeplink_list).length===0;
        return {...r,landing_page_url:undefined,landing_page_urls:parent?arr(parent.landing_page_url_list).flatMap(v=>strings(v.landing_page_url)):[],destination_unavailable:!parent||!singleSite,destination_reference:{type:"tiktok_smart_plus",id}};
      });
    }
  }else if(source.platform==="meta_ads"){
    const p=obj(await call("meta_get_creatives",{adAccountId:source.account_id,adIds:ids,limit:100}));
    data=Array.isArray(p.data)?arr(p.data):ids.map(id=>obj(p[id])).filter(r=>r.id);
  }else{
    const p=obj(await call("pinterest_get_account_entities",{adAccountId:source.account_id,entity:"AD",adIds:ids,entityStatuses:["ACTIVE","PAUSED","ARCHIVED"],pageSize:100}));
    data=arr(p.items??p.data);
  }
  const out=new Map<string,Row>();
  for(const row of data){const id=str(row.ad_id??row.id);if(id&&ids.includes(id)){if(out.has(id))throw Error("Duplicate metadata identity.");out.set(id,row);}}
  return out;
}

function googleValues(row:Row, source:BusinessSource):Values {
  const m=obj(row.metrics);
  return businessValues(m,source);
}
function reportingRecord(raw:Row, source:BusinessSource, config:LandingConfig, meta:Map<string,Row>):LandingRecord {
  const base={scope:"ad" as const,entityType:"ad" as const,device:null,channel:null,current:{},previous:{}};
  if(source.platform==="google_ads"){
    const landing=obj(raw.landingPageView),campaign=obj(raw.campaign),group=obj(raw.adGroup),original=str(landing.unexpandedFinalUrl);
    if(!original || !str(landing.resourceName))throw Error("Missing Google landing-page identity.");
    return {...base,scope:"page",entityType:"landing_page",id:JSON.stringify([landing.resourceName,campaign.id??null,group.id??null]),name:str(campaign.name)??`Campaign ${campaign.id??"unavailable"}`,adId:null,campaignId:str(campaign.id),campaignName:str(campaign.name),...mapping([original],config,true)};
  }
  const id=str(raw.ad_id??raw.AD_ID);if(!id)throw Error("Missing reporting ad identity.");
  const m=meta.get(id)??{},originals=source.platform==="openai_ads"?obj(m.creative).type==="chat_card"?strings(obj(m.creative).target_url):[]:source.platform==="meta_ads"?metaDestinations(m):source.platform==="tiktok_ads"?[...strings(m.landing_page_url),...strings(m.landing_page_urls)]:strings(m.destination_url);
  return {...base,id,name:str(raw.ad_name??raw.AD_NAME)??str(m.ad_name??m.name)??`Ad ${id}`,adId:id,campaignId:str(raw.campaign_id??raw.CAMPAIGN_ID??m.campaign_id),campaignName:str(raw.campaign_name??raw.CAMPAIGN_NAME),...(m.destination_reference?{destinationReference:m.destination_reference as LandingRecord["destinationReference"]}:{}),...mapping(originals,config),...(m.destination_unavailable||!m.destination_reference&&/CATALOG|SHOPPING|COLLECTION|CAROUSEL|DYNAMIC/i.test([m.creative_type,m.ad_format,m.creative_material_mode].join(" "))?{url:null,mapping:"unavailable" as const}:{})};
}
export function put(map:Map<string,LandingRecord>,rec:LandingRecord,values:Values,side:"current"|"previous") {
  const prior=map.get(rec.id);
  if(prior&&hasValues(prior[side]))throw Error("Duplicate report identity.");
  map.set(rec.id,{...(prior??rec),[side]:values});
}

export async function loadLandingSource(call:ToolCall,source:BusinessSource,period:Period,comparisonPeriod:Period,config:LandingConfig,resume?:SourceResult,focusUrls:string[]=[]):Promise<SourceResult> {
  if (source.platform === "appsflyer") throw new Error("AppsFlyer applications do not expose web landing-page evidence. Use a business review.");
  if (source.platform === "adjust") throw new Error("Adjust applications do not expose web landing-page evidence. Use a business review.");
  const shell:SourceResult={key:`${source.platform}:${source.account_id}`,source,status:"error",currency:null,timezone:null,fetchedAt:new Date().toISOString(),metrics:[],breakdown:{dimension:"Landing page",rows:[],limit:PAGE_LIMIT,partial:false},warnings:[],attribution:source.platform==="pinterest_ads"?"30-day click, 30-day engagement, 1-day view; ad-action time; Pinterest reporting timezone.":source.platform==="ga4"?"GA4 session landing page and hostname-filtered site evidence; key-event session rates retain GA4 measurement.":source.platform==="search_console"?"Web search, canonical indexed pages. Page-level evidence, not property totals.":"Platform-reported outcomes and attribution settings; never deduplicated with other sources.",findings:[],error:null,landing:{records:[],coverage:emptyCoverage(["ga4","search_console","google_ads"].includes(source.platform)?PAGE_LIMIT:ADS_LIMIT),metadataAsOf:null,warnings:[]}};
  const info:Awaited<ReturnType<typeof businessAccountInfo>>=resume?.reportState?{currency:resume.currency,timezone:resume.timezone,warnings:[]}:await businessAccountInfo(call,source);Object.assign(shell,info);
  const defs=landingDefinitions(source,config),periods=[period,comparisonPeriod];
  shell.metrics=landingMetrics(defs,{},{});
  if(source.platform==="openai_ads"&&info.blocked)return {...shell,status:"error",error:info.blocked};
  if(source.platform==="openai_ads"){shell.attribution=OPENAI_ADS_ATTRIBUTION;shell.warnings.push(...OPENAI_ADS_REPORT_NOTES);}
  if(["ga4","search_console"].includes(source.platform)){
    await loadLandingAnalytics(call,source,periods,config,shell,resume,focusUrls);
    if(source.platform==="ga4")shell.warnings.push("GA4 landing paths do not include their entry hostname. They are resolved against the explicitly chosen origin; a hostname filter does not prove the entry host for cross-domain sessions.");
    shell.warnings.push("Page figures are individually reported; no site/property total is reconstructed from the selected pages.");
  }else{
    const tasks=periods.flatMap((p,i)=>[{key:i?"previousTotal":"currentTotal",q:sourceReportRequest(source,p,false),total:true},{key:i?"previousDetail":"currentDetail",q:landingReportRequest(source,p),total:false}]);
    const prepared:NonNullable<SourceResult["reportState"]>["reports"]={};
    const reportKey=source.platform==="pinterest_ads"||source.platform==="openai_ads"?"rows":"data";
    const prepare=async(t:typeof tasks[number])=>{
      const prior=resume?.status==="pending"?resume.reportState?.reports[t.key]:undefined;
      if(prior?.payload||prior?.failed){prepared[t.key]=prior;return;}
      try{
        const payload=obj(await call(t.q.name,{...t.q.arguments,...(prior?.token?{reportToken:prior.token}:{})}));
        if(source.platform==="pinterest_ads"&&payload.status==="pending"&&typeof payload.reportToken==="string")prepared[t.key]={token:payload.reportToken};
        else{report(payload,source.platform==="google_ads"&&!t.total?"landingPages":reportKey,t.total?2:source.platform==="google_ads"?PAGE_LIMIT:ADS_LIMIT);prepared[t.key]={payload};}
      }catch{prepared[t.key]={failed:true};}
    };
    if(source.platform==="openai_ads"){
      let failed=false;for(const task of tasks){if(failed)prepared[task.key]={failed:true};else{await prepare(task);failed=prepared[task.key]?.failed===true;}}
    }else await Promise.all(tasks.map(prepare));
    if(Object.values(prepared).some(p=>p.token))return {...shell,status:"pending",reportState:{reports:prepared},warnings:[...shell.warnings,"Pinterest is preparing historical reports. Continue after the indicated delay; completed sources are retained."]};
    const totals:Values[]=[];
    for(const side of ["current","previous"]){
      try{const p=prepared[side+"Total"].payload!,r=report(p,reportKey,2);if(r.data.length!==1||r.partial)throw Error("No single complete account total.");totals.push(businessValues(r.data[0],source));shell.warnings.push(...r.warnings);}
      catch{totals.push({});shell.warnings.push(`${side} independent account totals are unavailable; they are not inferred from page rows.`);}
    }
    shell.metrics=landingMetrics(defs,totals[0],totals[1]);
    const detail=(["current","previous"] as const).map(side=>{
      try{const p=prepared[side+"Detail"].payload!,r=report(p,source.platform==="google_ads"?"landingPages":reportKey,source.platform==="google_ads"?PAGE_LIMIT:ADS_LIMIT);shell.landing!.coverage[side]={loaded:true,returned:r.data.length,totalRows:r.totalRows,partial:r.partial};shell.warnings.push(...r.warnings);return r.data;}
      catch{shell.warnings.push(`${side} page/ad report is unavailable; completed evidence is retained.`);return [];}
    });
    let metadata=new Map<string,Row>();
    if(source.platform!=="google_ads"){
      const ids=unique(detail.flat().map(r=>str(r.ad_id??r.AD_ID)).filter((id):id is string=>id!==null));
      try{if(source.platform==="openai_ads"&&Object.values(prepared).some(r=>r.failed))throw Error("ChatGPT report reads stopped.");metadata=await adMetadata(call,source,ids);}catch{shell.warnings.push("Ad destination metadata could not be read. Reporting rows remain unassigned, with their original metrics.");}
      shell.landing!.metadataAsOf=new Date().toISOString();
      shell.warnings.push("Ad destinations reflect current configuration. Historical delivery URLs, redirects and destination experiments may differ. Known catalog/dynamic/multi-card formats are left unassigned because a configured fallback URL does not identify every destination.");
    }
    const records=new Map<string,LandingRecord>();
    for(let i=0;i<2;i++){
      const side=i?"previous":"current";
      try{const batch=new Map<string,LandingRecord>();for(const row of detail[i]){const rec=reportingRecord(row,source,config,metadata);put(batch,rec,source.platform==="google_ads"?googleValues(row,source):businessValues(row,source),side);}for(const rec of batch.values())put(records,rec,rec[side],side);}
      catch{shell.landing!.coverage[side].partial=true;shell.landing!.coverage[side].loaded=false;shell.warnings.push(`${side} report has missing or duplicate identities. Ambiguous rows were withheld.`);}
    }
    shell.landing!.records=[...records.values()];
    if(source.platform==="tiktok_ads")shell.warnings.push("TikTok ads are selected by native spend-descending order separately in each period. An ad omitted from one bounded selection remains unknown for that period.");
    if(source.platform==="google_ads"&&source.result_metric&&source.result_metric!=="conversions")shell.warnings.push("The native landing-page report exposes a limited metric set. A custom result metric absent from that report remains unknown at page level; it is never substituted with primary conversions.");
  }
  const coverage=shell.landing!.coverage,records=shell.landing!.records.filter(r=>r.scope!=="segment");
  coverage.matchedRecords=records.filter(r=>r.url&&["reported_page","configured_destination"].includes(r.mapping)).length;
  coverage.unassignedRecords=records.filter(r=>["ambiguous","unavailable"].includes(r.mapping)).length;
  coverage.outsideSiteRecords=records.filter(r=>r.mapping==="outside_site").length;
  if(coverage.unassignedRecords)shell.warnings.push(`${coverage.unassignedRecords} reporting identities have no exclusive readable destination. Their metrics are retained separately and excluded from page totals.`);
  if(coverage.outsideSiteRecords)shell.warnings.push(`${coverage.outsideSiteRecords} reporting identities point outside the selected origin and are kept separate.`);
  if(coverage.current.partial||coverage.previous.partial)shell.warnings.push("The page/ad selection is bounded or incomplete. A missing row is unknown, not zero, and matched-record counts are not a percentage of account spend.");
  shell.warnings=unique(shell.warnings);shell.landing!.warnings=shell.warnings;
  shell.breakdown.limit=coverage.limit;
  shell.breakdown.partial=coverage.current.partial||coverage.previous.partial||coverage.unassignedRecords>0;
  const pageMap=new Map<string,LandingRecord[]>();
  for(const r of records)if(r.url&&["reported_page","configured_destination"].includes(r.mapping))pageMap.set(r.url,[...(pageMap.get(r.url)??[]),r]);
  shell.breakdown.rows=[...pageMap].map(([url,rows])=>({id:url,name:url,current:aggregateLandingValues(rows.map(r=>r.current).filter(hasValues),source),previous:aggregateLandingValues(rows.map(r=>r.previous).filter(hasValues),source)}));
  if(shell.reportState)return shell;
  if(!coverage.current.loaded&&!coverage.previous.loaded){shell.status="error";shell.error="Neither page-report period could be read. Check the source connection and selected site, then retry this source.";}
  else shell.status=shell.breakdown.partial||!coverage.current.loaded||!coverage.previous.loaded||source.platform!=="search_console"&&(!shell.currency||!shell.timezone)?"partial":"ready";
  return shell;
}

function pageSource(s:SourceResult,records:LandingRecord[],config:LandingConfig):LandingPageSource {
  const totals=records.filter(r=>r.scope!=="segment"),segments=records.filter(r=>r.scope==="segment");
  const grouped=(dimension:"device"|"channel")=>unique(segments.map(r=>r[dimension]).filter((n):n is string=>Boolean(n))).map(name=>({name,metrics:recordMetrics(segments.filter(r=>r[dimension]===name),s.source,config)}));
  return {sourceKey:s.key,platform:s.source.platform,label:s.source.label||sourceLabels[s.source.platform],currency:s.currency,timezone:s.timezone,partial:s.status!=="ready"||totals.some(r=>hasValues(r.current)!==hasValues(r.previous)),mappingMethods:unique(totals.map(r=>r.mapping)),metrics:recordMetrics(totals,s.source,config),devices:grouped("device"),channels:grouped("channel"),records,warnings:unique([...s.warnings,...(totals.some(r=>hasValues(r.current)!==hasValues(r.previous))?["Some reporting identities are absent in one period. Metrics cover observed rows only; the missing contribution is unknown."]:[])])};
}
export function landingFindings(page:LandingPage,config:LandingConfig):LandingFinding[] {
  const findings:LandingFinding[]=[];
  for(const source of page.sources){
    if(source.platform!=="ga4")continue;
    const rate=source.metrics.find(m=>m.key==="sessionKeyEventRate"),sessions=source.metrics.find(m=>m.key==="sessions");
    const caveat=source.partial?" The saved selection is partial; verify complete page/segment coverage before acting.":"";
    if(rate?.current!==null&&rate?.previous!==null&&rate?.relativePercent!==null&&rate?.relativePercent!==undefined&&rate.relativePercent<=-20&&sessions?.current!>=config.min_sessions&&sessions?.previous!>=config.min_sessions){
      findings.push({id:source.sourceKey+":rate-decline",kind:"rate_decline",title:"Lower observed key-event session rate",detail:`The rate is down ${Math.abs(rate.relativePercent).toFixed(1)}% versus the previous period.${caveat}`,sourceKey:source.sourceKey,metricKey:"sessionKeyEventRate",device:null,evidence:[`Current ${rate.current}%; previous ${rate.previous}%; sessions ${sessions!.current} / ${sessions!.previous}.`,rate.definition,`Screening rule: at least ${config.min_sessions} sessions per period and a relative rate decrease of at least 20%; not a significance test.`],nextStep:"Check event measurement and acquisition/device mix, then choose a page test only if the decline remains on comparable traffic."});
    }
    const mobile=source.devices.find(d=>d.name.toLowerCase()==="mobile"),desktop=source.devices.find(d=>d.name.toLowerCase()==="desktop"),get=(v:typeof mobile,k:string)=>v?.metrics.find(m=>m.key===k)?.current??null;
    const mr=get(mobile,"sessionKeyEventRate"),dr=get(desktop,"sessionKeyEventRate"),ms=get(mobile,"sessions"),ds=get(desktop,"sessions");
    if(mr!==null&&dr!==null&&dr>0&&ms!==null&&ds!==null&&ms>=config.min_sessions&&ds>=config.min_sessions&&mr<=dr*0.7){
      findings.push({id:source.sourceKey+":mobile-gap",kind:"mobile_gap",title:"Mobile warrants a closer look",detail:`The observed mobile key-event session rate is at least 30% below desktop.${caveat}`,sourceKey:source.sourceKey,metricKey:"sessionKeyEventRate",device:"mobile",evidence:[`Mobile ${mr}% on ${ms} sessions; desktop ${dr}% on ${ds} sessions.`,rate?.definition??"GA4 key-event session rate.",`Screening rule: ${config.min_sessions} sessions per device and a 30% relative gap. Different audience/channel mixes can explain this gap.`],nextStep:"Compare acquisition mix and measurement on mobile and desktop, then inspect the mobile journey. These figures alone do not establish a page defect."});
    }
  }
  return findings;
}
export function landingPages(review:BusinessReview):LandingPages {
  const config=review.landingConfig!;
  const pages=new Map<string,LandingPage>();
  for(const s of review.sources){
    const byUrl=new Map<string,LandingRecord[]>();
    for(const r of s.landing?.records??[])if(r.url&&["reported_page","configured_destination"].includes(r.mapping))byUrl.set(r.url,[...(byUrl.get(r.url)??[]),r]);
    for(const [url,records] of byUrl){const p=pages.get(url)??{id:url,url,originalUrls:[],sources:[],findings:[]};p.originalUrls=unique([...p.originalUrls,...records.flatMap(r=>r.originalUrls)]);p.sources.push(pageSource(s,records,config));pages.set(url,p);}
  }
  const all=[...pages.values()];for(const page of all)page.findings=landingFindings(page,config);
  all.sort((a,b)=>b.findings.length-a.findings.length||a.url.localeCompare(b.url));
  return {siteOrigin:config.site_origin,pages:all,unassigned:review.sources.map(s=>({sourceKey:s.key,records:(s.landing?.records??[]).filter(r=>r.scope!=="segment"&&["ambiguous","unavailable","outside_site"].includes(r.mapping))})).filter(s=>s.records.length),coverage:review.sources.map(s=>({sourceKey:s.key,status:s.status,coverage:s.landing?.coverage??null})),methodology:METHODS};
}

export function landingText(review:BusinessReview):string {
  const pages=landingPages(review),lines=[`${review.title}\nSite: ${pages.siteOrigin}. ${review.period.since} → ${review.period.until}; previous ${review.comparisonPeriod.since} → ${review.comparisonPeriod.until}.`,`${pages.pages.length} matched pages in the saved selection. Status: ${review.status}.`];
  for(const s of review.sources){const c=s.landing?.coverage;lines.push(`${sourceLabels[s.source.platform]} [${s.status}] — ${c?`${c.matchedRecords} matched, ${c.unassignedRecords} unassigned, ${c.outsideSiteRecords} outside-site reporting identities`:"not loaded"}. Currency ${s.currency??"unknown"}; timezone ${s.timezone??"unknown"}.`);if(s.error)lines.push(s.error);for(const w of s.warnings)lines.push(`Limit: ${w}`);}
  for(const p of pages.pages.slice(0,10)){lines.push(`\n${p.url}`);for(const s of p.sources){const selected=s.metrics.filter(m=>["spend","sessions","sessionKeyEventRate","clicks"].includes(m.key));lines.push(`${s.label}: ${selected.map(m=>`${m.label} ${m.current??"unknown"} (previous ${m.previous??"unknown"})${m.format==="percent"?"%":""}`).join("; ")}.`);}for(const f of p.findings)lines.push(`${f.title}: ${f.detail} Next: ${f.nextStep}`);lines.push(`Evidence: get_landing_page_evidence ${JSON.stringify({id:review.id,page_id:p.id})}.`);}
  lines.push(`All pages, limits, metric definitions and exact ad identities are in structuredContent. Use get_landing_page_evidence with page_id or source_key for full saved evidence without another API call.`,...METHODS);
  lines.push(review.status==="running"?`Next: continue_landing_page_review ${JSON.stringify({id:review.id})}. Repeat while nextAction exists; respect retryAfterSeconds, then open_landing_page_review.`:`Open: open_landing_page_review ${JSON.stringify({id:review.id})}. Save a user-chosen test with save_business_decision, page_id and optionally source_key/metric_key/entity_id=page_id. Saving executes no ad changes and schedules no notification.`);
  return lines.join("\n");
}
