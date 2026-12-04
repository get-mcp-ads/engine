import { amazonWorkspaceCall } from "./sources/amazon_ads/workspace-reports";
import {snapReportRows,snapMidnight} from "./sources/snapchat_ads/report";
import {aggregateMetrics,apiMetrics,metricDefinitions,normalizeMetricRow,type MetricValues} from "./creative-metrics";
import {payloadWarnings,openaiAppWarnings,type ToolCall} from "./creative-performance";
import type {TrendsInput} from "./creative-workspace-schema";
import {shiftDay} from "./creative-views";
import {PINTEREST_SYNC_REPORTING_COLUMN_SET} from "./sources/pinterest_ads/platforms/pinterest/catalog/api-v5.generated";
import {redditDays} from "./sources/reddit_ads/window";

type Row=Record<string,unknown>;
type Period={since:string;until:string};
type Daily={date:string;metrics:MetricValues};
const obj=(v:unknown):Row=>v!==null && typeof v==="object" && !Array.isArray(v)?v as Row:{};
const rows=(v:unknown,key:string):Row[]=>Array.isArray(obj(v)[key])?(obj(v)[key] as unknown[]).map(obj):[];
const day=(v:unknown):string=>String(v??"").slice(0,10);
const days=(p:Period):string[]=>{const result:string[]=[];for(let date=p.since;date<=p.until;date=shiftDay(date,1))result.push(date);return result;};
export function previousPeriod(p:Period):Period {
  const length=(Date.parse(p.until)-Date.parse(p.since))/86400000+1;
  return {since:shiftDay(p.since,-length),until:shiftDay(p.since,-1)};
}
export function metricDeltas(current:MetricValues,previous:MetricValues,platform:string) {
  return Object.fromEntries(Object.keys(current).map(key=>{
    const a=current[key],b=previous[key],absolute=a==null||b==null?null:a-b;
    return [key,{absolute,relativePercent:absolute===null||b===0?null:absolute/Math.abs(b!)*100,
      percentagePoints:metricDefinitions(platform).find(m=>m.key===key)?.format==="percent"?absolute:null}];
  }));
}

async function report(call:ToolCall,q:TrendsInput,p:Period,daily:boolean) {
  const common={startDate:p.since,endDate:p.until,limit:1000};
  const ids=[...new Set(q.subject.ids)];
  if(q.platform==="openai_ads") {
    const response=obj(await call("openai_ads_get_insights",{adAccountId:q.account_id,...p,level:"ad",metrics:apiMetrics(q.metrics,q.platform),timeGranularity:daily?"daily":"none",maxRows:10000}));
    if(!Array.isArray(response.rows))throw new Error("ChatGPT Ads did not return a readable ad report.");
    const native=rows(response,"rows");
    if(native.some(row=>typeof row.ad_id!=="string" || !/^ad_[A-Za-z0-9_-]{1,128}$/.test(row.ad_id)))throw new Error("ChatGPT Ads returned a report without verified ad IDs.");
    return {data:native.filter(row=>ids.includes(String(row.ad_id))).map(row=>({...row,date:row.readable_time})),truncated:response.truncated===true || response.partial===true,warnings:openaiAppWarnings(payloadWarnings(response))};
  }
  if(q.platform==="amazon_ads") {
    const attributionDays=q.attributionDays??"14";
    const r=obj(await call("amazon_ads_create_report",{accountId:q.account_id,startDate:p.since,endDate:p.until,reportType:q.adProduct==="SB"?"sbAds":q.adProduct==="SD"?"sdAdvertisedProduct":"spAdvertisedProduct",attributionDays,timeUnit:daily?"DAILY":"SUMMARY"}));
    if(r.status!=="COMPLETED")throw new Error("Amazon report must complete before trends can be calculated.");
    return {data:rows(r,"rows").filter(row=>ids.includes(String(row.adId))).map(row=>({...row,ad_id:String(row.adId),spend:row.cost,conversions:q.adProduct&&q.adProduct!=="SP"?row.purchasesClicks:row[`purchases${attributionDays}d`],revenue:q.adProduct&&q.adProduct!=="SP"?row.salesClicks:row[`sales${attributionDays}d`]})),truncated:r.partial===true,warnings:[`Amazon ${q.adProduct??"SP"}; ${attributionDays}-day click attribution. Profile-local reporting dates. Current product visuals are not historical rendered ads.`]};
  }
  if(q.platform==="reddit_ads") {
    const w=redditDays(p.since,p.until,daily?["AD_ID","DATE"]:["AD_ID"]);
    const response=obj(await call("reddit_get_insights",{adAccountId:q.account_id,startsAt:w.startsAt,endsAt:w.endsAt,fields:apiMetrics(q.metrics,q.platform),breakdowns:w.breakdowns,limit:100}));
    return {data:w.keep(rows(response,"rows")).filter(row=>ids.includes(String(row.ad_id))),truncated:response.truncated===true,warnings:["Reddit UTC report days; whole-ad metrics. CPA counts click-attributed purchases."]};
  }
  if(q.platform==="snapchat_ads") {
    const info=obj(await call("snapchat_health_check",{adAccountId:q.account_id}));
    const timezone=String(info.timezone ?? "UTC");
    const response=obj(await call("snapchat_get_insights",{adAccountId:q.account_id,startTime:snapMidnight(p.since,timezone),endTime:snapMidnight(shiftDay(p.until,1),timezone),granularity:daily?"DAY":"TOTAL",breakdown:"ad",fields:apiMetrics(q.metrics,q.platform)}));
    const native=obj(response.data);
    const partial=Boolean(obj(native.paging).next_link || obj(native.paging).next || native.truncated);
    return {data:snapReportRows(native).filter(row=>ids.includes(String(row.ad_id))),truncated:partial,
      warnings:partial?["Snapchat account breakdown is paginated; selected-ad evidence is incomplete."]:[]};
  }
  if(q.platform==="tiktok_ads") return call("tiktok_get_insights",{
    ...common,advertiserId:q.account_id,dataLevel:"AUCTION_AD",adIds:ids,
    dimensions:daily?["ad_id","stat_time_day"]:["ad_id"],metrics:apiMetrics(q.metrics,q.platform),
  });
  if(q.platform==="meta_ads") return call("meta_get_insights",{
    adAccountId:q.account_id,level:"ad",adIds:ids,metrics:apiMetrics(q.metrics,q.platform),
    timeRange:p,timeIncrement:daily?1:"all_days",limit:1000,
  });
  if(q.platform==="pinterest_ads") {
    const columns=[...new Set(["AD_ID",...apiMetrics(q.metrics,q.platform)])];
    return call("pinterest_run_report",{...common,adAccountId:q.account_id,level:"AD",entityIds:ids,
      columns,granularity:daily?"DAY":"TOTAL",executionMode:columns.every(c=>PINTEREST_SYNC_REPORTING_COLUMN_SET.has(c))?"auto":"async"});
  }
  return call("google_ads_get_pmax_assets",{...common,customerId:q.account_id,assetId:q.subject.asset_id,assetGroupIds:ids,daily,metrics:apiMetrics(q.metrics,q.platform)});
}
function normalizedRows(payload:unknown,q:TrendsInput,p:Period,isDaily:boolean) {
  const rawRows=rows(payload,q.platform==="google_ads"?"pmaxAssets":q.platform==="pinterest_ads"?"rows":"data");
  const kept=new Map<string,{id:string;date:string;metrics:MetricValues}>();
  const warnings=payloadWarnings(payload);
  let partial=obj(payload).truncated===true || (q.platform!=="openai_ads" && rawRows.length>=1000);
  for(const raw of rawRows) {
    let id=String(raw.ad_id??raw.AD_ID??raw.PIN_PROMOTION_ID??"");
    let date=day(raw.stat_time_day??raw.date_start??raw.DATE??raw.DATE_START??raw.date);
    let metricRow=raw;
    if(q.platform==="google_ads") {
      id=String((obj(raw.assetGroup??raw.asset_group)).id??"");
      const relation=obj(raw.assetGroupAsset??raw.asset_group_asset);
      const assetId=String(obj(raw.asset).id??relation.asset??"").split("/").pop();
      if(assetId!==q.subject.asset_id)throw new Error("The PMax report returned a different asset. Trends were not rendered.");
      date=day(obj(raw.segments).date);metricRow=obj(raw.metrics);
    }
    if(!q.subject.ids.includes(id))throw new Error("The reporting source returned rows outside the selected IDs. Trends were not rendered.");
    if(isDaily && (!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<p.since||date>p.until))throw new Error("The reporting source did not return valid daily dates. Try a shorter period or different KPIs.");
    const values=normalizeMetricRow(q.platform==="tiktok_ads"?{...metricRow,conversions:metricRow.conversions??metricRow.conversion}:metricRow,q.metrics,q.platform);
    const key=`${id}:${isDaily?date:"total"}`;
    const previous=kept.get(key);
    if(previous && JSON.stringify(previous.metrics)!==JSON.stringify(values))throw new Error("The source returned conflicting rows for the same scope. Trends were not rendered to avoid double counting.");
    kept.set(key,{id,date,metrics:values});
  }
  if(partial)warnings.push("The report is truncated; narrow the selected IDs or period before relying on totals.");
  return {rows:[...kept.values()],warnings,partial};
}
export async function scopedPeriodRows(call:ToolCall,q:TrendsInput,p:Period) {
  if(q.subject.ids.length>100)throw new Error("Narrow the review to at most 100 contributing ads.");
  return normalizedRows(await report(call,q,p,false),q,p,false);
}
async function periodReport(call:ToolCall,q:TrendsInput,p:Period) {
  const [dailyPayload,totalPayload]=q.platform==="amazon_ads"||q.platform==="openai_ads"?[await report(call,q,p,true),await report(call,q,p,false)]:await Promise.all([report(call,q,p,true),report(call,q,p,false)]);
  const daily=normalizedRows(dailyPayload,q,p,true),total=normalizedRows(totalPayload,q,p,false);
  const series:Daily[]=days(p).map(date=>({date,metrics:aggregateMetrics(daily.rows.filter(r=>r.date===date).map(r=>r.metrics),q.metrics,q.platform)}));
  return {period:p,daily:series,totals:aggregateMetrics(total.rows.map(r=>r.metrics),q.metrics,q.platform),
    partial:daily.partial||total.partial,warnings:[...daily.warnings,...total.warnings]};
}
async function accountInfo(call:ToolCall,q:TrendsInput):Promise<{currency?:string;timezone:string|null;warnings:string[]}> {
  try {
    let info:Row;
    if(q.platform==="openai_ads") {
      info=obj(await call("openai_ads_get_account",{adAccountId:q.account_id}));
      if(info.id!==q.account_id)throw new Error("ChatGPT Ads returned a different account. Trends were not rendered.");
    }
    else if(q.platform==="tiktok_ads") info=rows(obj(await call("tiktok_get_advertiser_info",{advertiserIds:[q.account_id]})).data,"list")[0]??{};
    else if(q.platform==="meta_ads")info=obj(await call("meta_get_account_details",{adAccountId:q.account_id}));
    else if(q.platform==="reddit_ads")info={...obj(obj(await call("reddit_health_check",{adAccountId:q.account_id})).account),timezone:"UTC"};
    else if(q.platform==="snapchat_ads")info=obj(await call("snapchat_health_check",{adAccountId:q.account_id}));
    else if(q.platform==="google_ads")info=obj(await call("google_ads_get_account_details",{customerId:q.account_id}));
    else if(q.platform==="amazon_ads")info=obj(obj(await call("amazon_ads_get_profile",{accountId:q.account_id})).profile);
    else info=rows(await call("pinterest_list_ad_accounts",{}),"accounts").find(r=>String(r.id)===q.account_id)??{};
    const currency=info.currency??info.currencyCode??info.currency_code;
    const timezone=q.platform==="pinterest_ads"?"America/Los_Angeles":info.timezone_name??info.timeZone??info.timezone;
    return {currency:typeof currency==="string"&&/^[A-Z]{3}$/.test(currency)?currency:undefined,timezone:typeof timezone==="string"&&timezone?timezone:null,warnings:[]};
  } catch(error) {if(q.platform==="openai_ads")throw error;return {timezone:null,warnings:["Account currency and timezone could not be read; amounts are shown without an assumed currency."]};}
}
export async function getCreativeTrends(call:ToolCall,input:TrendsInput) {
  if(input.platform==="amazon_ads")call=amazonWorkspaceCall(call,input.reportJobs);
  if(input.platform==="snapchat_ads") {
    const upstream=call;
    let account:Promise<unknown>|undefined;
    call=(name,args)=>name==="snapchat_health_check"?(account??=upstream(name,args)):upstream(name,args);
  }
  const q={...input,metrics:[...new Set(input.metrics)],subject:{...input.subject,ids:[...new Set(input.subject.ids)]}};
  const verifiedInfo=q.platform==="openai_ads"?await accountInfo(call,q):null;
  const [current,info]=await Promise.all([periodReport(call,q,{since:q.since,until:q.until}),verifiedInfo?Promise.resolve(verifiedInfo):accountInfo(call,q)]);
  const previous=q.compare_previous?await periodReport(call,q,previousPeriod(q)):null;
  const warnings=[...current.warnings,...(previous?.warnings??[]),...info.warnings,
    "Only the selected IDs are compared in both periods. Whole-ad outcomes do not isolate the contribution of one image or video.",
    "A day with no returned row is unavailable, not an invented zero. Conversion attribution can revise recent dates. First delivery is unknown; daily trends alone do not establish creative fatigue."];
  if(q.platform==="pinterest_ads")warnings.push("Pinterest attribution: 30-day click, 30-day engagement, 1-day view; ad action time, Pinterest reporting timezone.");
  if(q.platform==="google_ads")warnings.push("Performance Max asset metrics can overlap across assets; these are not account totals or an A/B test.");
  return {platform:q.platform,account_id:q.account_id,subject:q.subject,metrics:q.metrics,
    metricDefinitions:metricDefinitions(q.platform).filter(m=>q.metrics.includes(m.key)),currency:info.currency,timezone:info.timezone,
    period:current.period,daily:current.daily,totals:current.totals,
    ...(previous?{comparison:{period:previous.period,daily:previous.daily,totals:previous.totals,deltas:metricDeltas(current.totals,previous.totals,q.platform)}}:{}),
    coverage:{partial:current.partial||Boolean(previous?.partial),scope:q.platform==="google_ads"?"One Performance Max asset in the selected asset groups":"Whole-ad metrics for the selected ad IDs"},
    warnings:[...new Set(warnings)],firstSeen:null,fetchedAt:new Date().toISOString()};
}
