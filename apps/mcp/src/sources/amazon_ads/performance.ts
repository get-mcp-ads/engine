import type { AdapterResult, PerformanceQuery, ToolCall } from "../../creative-performance";
import { aggregateMetrics } from "../../creative-metrics";
import { creativesFrom, type Creative } from "../../creatives";
import { amazonAssetId } from "./assets";

type Row=Record<string,any>;
function assetIds(value:any):string[]{
  if(!value||typeof value!=="object")return [];
  return [...new Set(Object.entries(value).flatMap(([key,v])=>{
    if(/assetid(s)?$/i.test(key))return (Array.isArray(v)?v:[v]).filter(id=>amazonAssetId.safeParse(id).success).map(id=>key==="assetId"&&typeof value.assetVersion==="string"?`${id}#${value.assetVersion}`:id);
    return typeof v==="object"?(Array.isArray(v)?v.flatMap(assetIds):assetIds(v)):[];
  }))];
}
export async function amazonPerformance(call: ToolCall, query: PerformanceQuery): Promise<AdapterResult> {
  const product=query.adProduct??"SP",attributionDays=query.attributionDays??"14";
  const reportType=product==="SP"?"spAdvertisedProduct":product==="SB"?"sbAds":"sdAdvertisedProduct";
  if(product!=="SP"&&attributionDays!=="14")throw new Error("Brands and Display require their native 14-day attribution.");
  const job=query.reportJobToken?null:await call("amazon_ads_create_report",{accountId:query.accountId,startDate:query.since,endDate:query.until,reportType,attributionDays,timeUnit:"SUMMARY"}) as Row;
  const token=query.reportJobToken??job!.jobToken;
  const report=job??await call("amazon_ads_get_report",{accountId:query.accountId,jobToken:token,limit:1000}) as Row;
  if(report.status==="FAILED"||report.failed)throw new Error("Amazon could not generate the creative performance report. Request a new report after checking dates and eligibility.");
  if(report.status!=="COMPLETED")return {creatives:[],warnings:["Amazon is still preparing the report. This is not an empty or zero-performance account."],reportPending:{status:report.status,reportJobToken:token,retryAfterSeconds:30,attributionDays},coverage:{scope:`${product} report pending`,matchedAssets:0,returnedAssets:0,partial:true}};
  if(report.reportType!==reportType||report.timeUnit!=="SUMMARY"||report.startDate!==query.since||report.endDate!==query.until||report.attributionDays!==attributionDays)throw new Error("Report does not match this creative request's dates, type or attribution. Omit reportJobToken to request a matching report.");
  if(!Array.isArray(report.rows))throw new Error("Amazon returned no report row array.");
  const rows:Row[]=report.rows.map((r:Row)=>({...r,spend:r.cost,conversions:product==="SP"?r[`purchases${attributionDays}d`]:r.purchasesClicks,revenue:product==="SP"?r[`sales${attributionDays}d`]:r.salesClicks}));
  const selected=[...rows].sort((a,b)=>Number(b.spend??0)-Number(a.spend??0)).slice(0,query.limit);
  const warnings=[`Amazon ${product}; ${attributionDays}-day click-attributed purchases and sales. View-attributed outcomes are excluded from these purchase KPIs.`,"Visuals are current native assets, not historical rendered ads. Whole-ad outcomes do not isolate an individual image or video."];
  if(product==="SB")warnings.push("Amazon sbAds currently covers multi-ad-group campaigns; legacy single-group Brands campaigns are excluded by Amazon. This is not a complete account report.");
  const references=new Map<string,{ids:string[];asins:string[];name?:string}>();let partial=Boolean(report.partial)||product==="SB";
  if(product==="SB"&&selected.length){
    const ids=selected.map(r=>String(r.adId));
    const data=await call("amazon_ads_get_sb_ads",{accountId:query.accountId,adIds:ids,maxResults:100}) as Row;
    partial ||= Boolean(data.partial);
    for(const ad of data.ads??[])if(ids.includes(String(ad.adId)))references.set(String(ad.adId),{ids:assetIds(ad.creative),asins:ad.creative?.asins??[],name:ad.name});
  }else if(product==="SD"&&selected.length){
    const groups=[...new Set(selected.map(r=>String(r.adGroupId)))];
    const data=await call("amazon_ads_get_sd_creatives",{accountId:query.accountId,adGroupIds:groups,count:100}) as Row;
    partial ||= Boolean(data.partial);
    for(const row of selected){const native=(data.creatives??[]).filter((c:Row)=>String(c.adGroupId)===String(row.adGroupId));references.set(String(row.adId),{ids:[...new Set<string>((native as Row[]).flatMap(c=>assetIds(c.properties)))],asins:row.promotedAsin?[row.promotedAsin]:[]});}
  }else for(const row of selected)references.set(String(row.adId),{ids:[],asins:row.advertisedAsin?[row.advertisedAsin]:[]});
  const asins=[...new Set([...references.values()].flatMap(r=>r.asins).filter((a):a is string=>typeof a==="string"&&/^[A-Z0-9]{10}$/.test(a)))];
  const assets=new Map<string,Creative>();
  if(asins.length){
    const payload=await call("amazon_ads_get_product_metadata",{accountId:query.accountId,asins:asins.slice(0,100),adProduct:product,limit:100});
    for(const c of creativesFrom("amazon_ads_get_product_metadata",payload))assets.set(c.nativeAssetId??c.id,c);
    partial ||= asins.length>100;
  }
  const libraryIds=[...new Set([...references.values()].flatMap(r=>r.ids))];
  for(const reference of libraryIds.slice(0,30)){
    const [assetId,version]=reference.split("#");
    try{const data=await call("amazon_ads_get_creative_asset",{accountId:query.accountId,assetId}) as Row;
      const candidates=(data.assets??[]).filter((c:Creative)=>c.nativeAssetId===assetId||c.id===assetId);
      const asset=version?candidates.find((c:Creative)=>c.nativeAssetVersion===version):candidates.length===1?candidates[0]:null;
      if(asset)assets.set(reference,asset);else if(candidates.length){partial=true;warnings.push("An asset has multiple versions without an exact version match; it was omitted rather than attributed arbitrarily.");}
    }catch{partial=true;warnings.push("Some linked assets could not be refreshed; no substitute URL was invented.");}
  }
  partial ||= libraryIds.length>30;
  const creatives=selected.flatMap(row=>{
    if(!row.adId)return [];
    const ref=references.get(String(row.adId)),matched=[...new Set([...(ref?.ids??[]),...(ref?.asins??[])])].map(id=>assets.get(id)).filter((c):c is Creative=>Boolean(c));
    return matched.map(asset=>({...asset,id:product==="SP"?String(row.adId):`${row.adId}:${asset.nativeAssetId??asset.id}`,nativeAssetId:asset.nativeAssetId??asset.id,
      ...(ref?.name?{name:ref.name,nameSource:"ad" as const}:{}),relatedAds:[{id:String(row.adId),name:ref?.name??null}],metrics:aggregateMetrics([row],query.metrics,"amazon_ads"),adIds:[String(row.adId)],ads:1,sharesAdWith:Math.max(0,matched.length-1)}));
  }).slice(0,query.limit);
  if(report.partial)warnings.push("Only the first 1,000 native rows were read. Rankings and totals cover that subset; use get_report pagination for full coverage.");
  const matchedAds=new Set(creatives.flatMap(c=>c.adIds)).size;
  if(matchedAds<selected.length)warnings.push("Some reported ads could not be matched to a current native visual.");
  if(libraryIds.length>30||asins.length>100)warnings.push("Media lookup was bounded; some native assets are omitted. Retrieve them with get_creative_asset or product metadata.");
  return {creatives,...(typeof report.currency==="string"?{currency:report.currency}:{}),totals:aggregateMetrics(rows,query.metrics,"amazon_ads"),warnings,coverage:{scope:`${product} ad totals, ${attributionDays}-day click attribution; shared visual cards are not additive`,reportedAds:rows.length,matchedAds,matchedAssets:assets.size,returnedAssets:creatives.length,partial:partial||matchedAds<rows.length}};
}
