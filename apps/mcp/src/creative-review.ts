import { amazonWorkspaceCall } from "./sources/amazon_ads/workspace-reports";
import { ADAPTERS, type CreativePerformance, type ToolCall } from "./creative-performance";
import { aggregateMetrics, metricDefinitions, type MetricValues, type MetricDefinition } from "./creative-metrics";
import { metricDeltas, previousPeriod, scopedPeriodRows } from "./creative-trends";
import { type CreateReviewInput, type SavedBrief } from "./creative-review-schema";
import { openaiCreativeAdId, type TrendsInput } from "./creative-workspace-schema";
import type { CreativeReference } from "./creatives";
import { ViewError } from "./creative-views";

type Period={since:string;until:string};
export type ReviewCreative={id:string;name:string;nameSource?:"ad"|"asset_group";kind:"image"|"video";platform:string;relatedAds?:CreativeReference[];relatedAssetGroups?:CreativeReference[];sharesAdWith:number;ads:number};
export type ReviewItem={
  creative:ReviewCreative; subject:TrendsInput["subject"]|null;
  metrics:MetricValues;previousMetrics:MetricValues;deltas:ReturnType<typeof metricDeltas>;
  status:"improving"|"declining"|"stable"|"insufficient_data";
  targetStatus:"on_target"|"off_target"|"not_set"|"unknown";
  reasons:string[];nextTest:{hypothesis:string;action:string;successMetric:string};evidenceComplete:boolean;
};
export type CreativeReview={
  id:string;title:string;createdAt:string;platform:CreateReviewInput["platform"];account_id:string;
  period:Period;comparisonPeriod:Period;primaryMetric:string;direction:"higher"|"lower";
  metrics:string[];metricDefinitions:MetricDefinition[];currency?:string;brief:SavedBrief|null;
  coverage:{partial:boolean;scope:string;reviewedAssets:number;candidateAssets:number};
  warnings:string[];methodology:string[];items:ReviewItem[];
  summary:Record<ReviewItem["status"],number>;
};
export type PublicReview=Omit<CreativeReview,"account_id"|"brief"> & {
  brief:Pick<SavedBrief,"clientName"|"objective"|"primaryMetric"|"direction"|"target"|"targetCurrency">|null;
};

function identity(c:Omit<ReviewCreative,"name"|"nameSource">, subject:TrendsInput["subject"]|null):ReviewCreative {
  const source=subject?.type==="asset_group_asset" || c.platform==="google_ads" && !c.relatedAds?.length ? "asset_group" : "ad";
  const original=(source==="ad"?c.relatedAds:c.relatedAssetGroups)??[];
  const ids=[...new Set(subject?.ids??original.map(ref=>ref.id))];
  const refs=ids.slice(0,100).map(id=>{
    const value=original.find(ref=>ref.id===id && typeof ref.name==="string" && ref.name.trim());
    return {id:String(id).slice(0,200),name:value?.name?.slice(0,1000)??null};
  });
  const noun=source==="ad"?"Ad":"Asset group";
  const names=[...new Set(refs.map(ref=>ref.name??`${noun} ${ref.id}`))];
  return {id:c.id,name:names.join(" / ")||`${noun} name unavailable`,nameSource:source,kind:c.kind,platform:c.platform,
    ...(source==="ad"?{relatedAds:refs}:{relatedAssetGroups:refs}),sharesAdWith:c.sharesAdWith,ads:c.ads};
}
export function normalizeReviewBusinessNames(review:CreativeReview):CreativeReview {
  return {...review,items:review.items.map(item=>({...item,creative:identity(item.creative,item.subject)}))};
}
export function reviewSubject(c:CreativePerformance,platform:string):TrendsInput["subject"]|null {
  const ids=[...new Set((platform==="google_ads"?c.relatedAssetGroups?.map(g=>g.id):c.adIds)??[])];
  if(!ids.length || ids.some(id=>!(platform==="openai_ads"?openaiCreativeAdId:platform==="snapchat_ads"?/^[0-9a-f-]{36}$/i:/^\d+$/).test(id)) || platform==="google_ads" && !/^\d+$/.test(c.id))return null;
  return platform==="google_ads"?{type:"asset_group_asset",ids,asset_id:c.id}:{type:"ad",ids};
}
export function assessReviewItem(c:CreativePerformance,previous:MetricValues,options:{
  primaryMetric:string;direction:"higher"|"lower";brief:SavedBrief|null;currency?:string;evidenceComplete:boolean;platform:string;
}):ReviewItem {
  const {primaryMetric:key,direction,brief,currency}=options, current=c.metrics;
  const reasons:string[]=[];
  const definition=metricDefinitions(options.platform).find(m=>m.key===key)!;
  const profileApplies=brief?.primaryMetric===key && brief.direction===direction;
  const target=profileApplies?brief!.target:null;
  const currencyMatches=definition.format!=="currency" || Boolean(currency && brief?.targetCurrency===currency);
  let eligible=options.evidenceComplete;
  if(!eligible)reasons.push("Some contributing IDs or reporting rows are unavailable; the comparison is incomplete.");
  if(current[key]==null || previous[key]==null){eligible=false;reasons.push("The chosen KPI is unavailable in one of the two periods; absence is not zero or proof of a new creative.");}
  if(brief?.minSpend!=null && (current.spend==null || current.spend<brief.minSpend || previous.spend==null || previous.spend<brief.minSpend)){
    eligible=false;reasons.push(`One period is below the client's minimum spend of ${brief.minSpend} ${currency??"in account currency"}, or its spend is unavailable.`);
  }
  if(brief?.minResults!=null && brief.conversionMetric && [current,previous].some(m=>m[brief.conversionMetric!]==null || m[brief.conversionMetric!]!<brief.minResults!)){
    eligible=false;reasons.push(`One period is below the client's minimum of ${brief.minResults} ${brief.conversionMetric} results, or its conversion count is unavailable.`);
  }
  const change=current[key]==null||previous[key]==null?null:current[key]!-previous[key]!;
  const favorable=change===null?null:change*(direction==="higher"?1:-1);
  const status:ReviewItem["status"]=!eligible?"insufficient_data":favorable===0?"stable":favorable!>0?"improving":"declining";
  const targetStatus:ReviewItem["targetStatus"]=target==null?"not_set":current[key]==null||!currencyMatches||!options.evidenceComplete?"unknown":(direction==="higher"?current[key]!>=target:current[key]!<=target)?"on_target":"off_target";
  if(change!==null){
    const evidence=(value:number)=>new Intl.NumberFormat("en",{maximumFractionDigits:4}).format(value)+(definition.format==="percent"?"%":definition.format==="currency"?` ${currency??"(currency unverified)"}`:definition.format==="duration"?" s":definition.format==="ratio"?"×":"");
    reasons.push(`${definition.label}: ${evidence(previous[key]!)} → ${evidence(current[key]!)} (${direction} is the chosen direction). This is an observed change, not statistical significance.`);
  }
  if(target!==null && !currencyMatches)reasons.push("The target currency does not match a verified reporting currency; target attainment is unknown.");
  if(c.sharesAdWith>0)reasons.push("Whole-ad results overlap with other visuals. Do not add these cards or attribute the outcome to one visual.");
  if(c.ads>1)reasons.push("Results combine multiple ads using this asset; inspect one ad before attributing a change to its content.");
  const action=status==="insufficient_data"?"Resolve missing reporting or wait for the stated evidence thresholds before choosing a creative test.":status==="declining"?"Check audience, placement, spend and conversion tracking changes. If comparable, inspect the creative and test one replacement element against the original.":status==="improving"?"Inspect this creative, then test one controlled variant while keeping audience, placement and budget comparable. Validate conversion quality before increasing investment.":"Inspect the creative and test one clearly defined element against the current version, keeping delivery conditions comparable.";
  return {creative:identity(c,reviewSubject(c,options.platform)),subject:reviewSubject(c,options.platform),metrics:current,previousMetrics:previous,deltas:metricDeltas(current,previous,options.platform),status,targetStatus,reasons,
    nextTest:{hypothesis:status==="insufficient_data"?"There is not enough comparable evidence to choose a test yet.":`A controlled creative variation may improve ${definition.label}; the observed period difference does not establish which creative element caused it.`,action,successMetric:key},evidenceComplete:options.evidenceComplete};
}

export async function buildCreativeReview(call:ToolCall,q:CreateReviewInput,brief:SavedBrief|null) {
  if(q.platform==="amazon_ads")call=amazonWorkspaceCall(call,q.reportJobs);
  const primaryMetric=q.primaryMetric??brief?.primaryMetric??"ctr",direction=q.direction??brief?.direction??"higher";
  const metrics=[...new Set(["spend","impressions",primaryMetric,...(brief?.conversionMetric?[brief.conversionMetric]:[])])];
  const period={since:q.since,until:q.until},comparisonPeriod=previousPeriod(period);
  const result=await ADAPTERS[q.platform]!(call,{accountId:q.account_id,...period,attributionDays:q.attributionDays,adProduct:q.adProduct,metrics,limit:q.creative_ids?.length?60:q.limit});
  const requested=new Set(q.creative_ids);
  const creatives=(requested.size?result.creatives.filter(c=>requested.has(c.id)):result.creatives).slice(0,q.limit);
  if(requested.size && (requested.size>q.limit || [...requested].some(id=>!creatives.some(c=>c.id===id))))
    throw new ViewError("REVIEW_SELECTION_UNAVAILABLE","Some selected creatives are outside the current top 60 assets or review limit. Narrow the selection or reload the gallery; no partial selection was substituted.");
  const warnings=[...result.warnings];
  if(!brief && !q.primaryMetric)warnings.push("No client objective is saved. This review describes CTR with higher as the direction; it does not evaluate business profitability.");
  if(brief && (primaryMetric!==brief.primaryMetric || direction!==brief.direction))warnings.push("This review overrides the saved primary KPI or direction. The saved KPI target is not applied.");
  if(q.platform==="pinterest_ads")warnings.push("Pinterest attribution: 30-day click, 30-day engagement, 1-day view; ad action time and Pinterest reporting timezone.");
  const empty=()=>Object.fromEntries(metrics.map(k=>[k,null])) as MetricValues;
  const prior=new Map<string,{metrics:MetricValues;complete:boolean}>();
  const current=new Map<string,MetricValues>();
  let comparisonPartial=false;
  const subjects=creatives.map(c=>({c,subject:reviewSubject(c,q.platform)}));
  const load=async(ids:string[],p:Period,assetId?:string)=>{
    const subject:TrendsInput["subject"]=assetId?{type:"asset_group_asset",ids,asset_id:assetId}:{type:"ad",ids};
    const rows=await scopedPeriodRows(call,{...q,metrics,subject,compare_previous:false},p);
    warnings.push(...rows.warnings);comparisonPartial ||= rows.partial;
    return rows;
  };
  if(q.platform==="google_ads") {
    for(const {c,subject} of subjects){
      if(!subject || subject.ids.length>10){prior.set(c.id,{metrics:empty(),complete:false});continue;}
      const [now,data]=await Promise.all([load(subject.ids,period,subject.asset_id),load(subject.ids,comparisonPeriod,subject.asset_id)]);
      const currentComplete=!now.partial && subject.ids.every(id=>now.rows.some(r=>r.id===id));
      current.set(c.id,currentComplete?aggregateMetrics(now.rows.map(r=>r.metrics),metrics,q.platform):empty());
      const complete=currentComplete && !data.partial && subject.ids.every(id=>data.rows.some(r=>r.id===id));
      prior.set(c.id,{metrics:complete?aggregateMetrics(data.rows.map(r=>r.metrics),metrics,q.platform):empty(),complete});
    }
  }else{
    const ids=[...new Set(subjects.flatMap(s=>s.subject?.ids??[]))];
    if(ids.length>100)throw new ViewError("REVIEW_SCOPE_TOO_LARGE","These assets use more than 100 ads. Select fewer creatives for a reliable review.");
    const noRows={rows:[],partial:false,warnings:[]};
    const [now,data]=ids.length?(q.platform==="amazon_ads"||q.platform==="openai_ads"?[await load(ids,period),await load(ids,comparisonPeriod)]:await Promise.all([load(ids,period),load(ids,comparisonPeriod)])):[noRows,noRows];
    for(const {c,subject} of subjects){
      const currentComplete=Boolean(subject && !now.partial && subject.ids.every(id=>now.rows.some(r=>r.id===id)));
      current.set(c.id,currentComplete?aggregateMetrics(now.rows.filter(r=>subject?.ids.includes(r.id)).map(r=>r.metrics),metrics,q.platform):empty());
      const complete=Boolean(currentComplete && subject && !data.partial && subject.ids.every(id=>data.rows.some(r=>r.id===id)));
      const rows=data.rows.filter(r=>subject?.ids.includes(r.id));
      prior.set(c.id,{metrics:complete?aggregateMetrics(rows.map(r=>r.metrics),metrics,q.platform):empty(),complete});
    }
  }
  const items=creatives.map(c=>{const previous=prior.get(c.id)!;return assessReviewItem({...c,metrics:current.get(c.id)??empty()},previous.metrics,{primaryMetric,direction,brief,currency:result.currency,platform:q.platform,evidenceComplete:previous.complete});});
  const summary={improving:0,declining:0,stable:0,insufficient_data:0};items.forEach(i=>summary[i.status]++);
  const review:CreativeReview={id:crypto.randomUUID(),title:q.title??`${brief?.clientName??"Creative"} review · ${q.since} – ${q.until}`,createdAt:new Date().toISOString(),platform:q.platform,account_id:q.account_id,
    period,comparisonPeriod,primaryMetric,direction,metrics,metricDefinitions:metricDefinitions(q.platform).filter(m=>metrics.includes(m.key)),currency:result.currency,brief,
    coverage:{partial:result.coverage.partial||comparisonPartial||items.some(item=>!item.evidenceComplete),scope:"Current top-spend assets; both periods use the same contributing ad IDs. Shared cards are not additive.",reviewedAssets:items.length,candidateAssets:result.creatives.length},
    warnings:[...new Set(warnings)],methodology:["This is a frozen report with a same-length previous period, not a live view.","Changes are descriptive, not a randomized test, significance score, or creative fatigue diagnosis.","First delivery is unknown. Missing prior rows remain unavailable, never an invented zero.","Client minimum spend/results are screening rules, not statistical confidence. Countries and products in the brief are context, not reporting filters.","The sample is selected from current delivery; ads that stopped delivering may be absent. It is not an exhaustive account review.","Test suggestions require creative inspection; this report has not watched videos or identified a winning hook."],items,summary};
  return {review,creatives};
}

export function publicReview(review:CreativeReview):PublicReview {
  const {account_id:_account,brief,...report}=normalizeReviewBusinessNames(review);
  const matches=brief?.primaryMetric===review.primaryMetric && brief.direction===review.direction;
  return {...report,brief:brief?{clientName:brief.clientName,objective:brief.objective,primaryMetric:review.primaryMetric,direction:review.direction,target:matches?brief.target:null,targetCurrency:matches?brief.targetCurrency:null}:null};
}
