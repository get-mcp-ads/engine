import { landingFocusUrls } from "./landing-analytics";
import { createLandingReview } from "./landing-schema";
import { newLandingReview, loadLandingSource, landingPages, landingText } from "./landing-review";
import type { Sql } from "./db";
import type { BoundAccount } from "./types";
import type { ToolCall } from "./creative-performance";
import { ViewError } from "./creative-views";
import { BUSINESS_SCHEMAS, saveBusinessClient, createBusinessReview, continueBusinessReview, saveBusinessDecision, sourceKey, businessSource, type BusinessSource, type BusinessReview } from "./business-schema";
import * as store from "./business-store";
import { newBusinessReview, loadBusinessSource, finishBusinessSource, businessPayload, businessText } from "./business-review";

type Response={content:{type:"text";text:string}[];structuredContent:Record<string,unknown>;isError?:boolean};
const result=(data:Record<string,unknown>,message?:string):Response=>({content:[{type:"text",text:message??JSON.stringify(data,null,2)}],structuredContent:data});
export async function businessWorkspace(name:string,args:Record<string,unknown>,sql:Sql,owner:BoundAccount,accessible:(s:BusinessSource)=>boolean,call:ToolCall,availableAccounts:{platform:string;account_id:string;label:string}[]=[]):Promise<Response>{
 const parsed=BUSINESS_SCHEMAS[name].safeParse(args);
 if(!parsed.success)return {...result({error:"BUSINESS_ARGUMENTS",message:parsed.error.issues.map(i=>i.message).join(" ")}),isError:true};
 const requireSources=(sources:BusinessSource[])=>{if(!sources.every(accessible))throw new ViewError("BUSINESS_ACCOUNT_UNAVAILABLE","One or more selected accounts are not enabled in this organisation or endpoint. Use list_accounts to choose the permitted scope; no client accounts were substituted.");};
 const readClient=async(id:string)=>{const c=await store.readBusinessClient(sql,owner,id);requireSources(c.sources);return c;};
 const readReview=async(id:string)=>{const r=await store.readBusinessReview(sql,owner,id);requireSources(r.sources.map(s=>s.source));return r;};
 const decisions=async(r:BusinessReview)=>(await store.listBusinessDecisions(sql,owner,r.clientId)).filter(d=>d.review_id===r.id).map(({sources,...d})=>d);
 const reportResult=async(r:BusinessReview)=>{
  const d=await decisions(r),payload=businessPayload(r,d);
  if(r.kind!=="landing_pages"){
   const selected=new Set(r.sources.map(s=>s.key));
   const candidates=availableAccounts.map(s=>({raw:s,parsed:businessSource.safeParse(s)}));
   const sourceCoverage={available:candidates.flatMap(c=>c.parsed.success&&!selected.has(sourceKey(c.parsed.data))?[c.parsed.data]:[]),unsupported:candidates.filter(c=>!c.parsed.success).map(c=>c.raw)};
   return result({...payload,sourceCoverage},businessText(r,d)+(sourceCoverage.available.length?"\nConnected accounts omitted from this snapshot: "+sourceCoverage.available.map(s=>s.platform+" · "+s.label).join(", ")+". Use continue_business_review.include_source only after confirming they belong to this client.":""));
  }
  const pages=landingPages(r);
  const compact={...pages,pages:pages.pages.map(p=>({...p,detailsLoaded:false,sources:p.sources.map(s=>({...s,recordCount:s.records.filter(r=>r.scope!=="segment").length,deviceCount:s.devices.length,channelCount:s.channels.length,records:[],devices:[],channels:[]}))}))};
  return result({...payload,displayMode:"landing_page_review",review:{...payload.review,sources:payload.review.sources.map(s=>({...s,...(s.landing?{landing:{...s.landing,records:[]}}:{})}))},landingPages:compact,nextAction:payload.nextAction?{...payload.nextAction,tool:"continue_landing_page_review"}:null},landingText(r));
 };
 try{
 if(name==="list_business_clients")return result({clients:(await store.listBusinessClients(sql,owner)).filter(c=>c.sources.every(accessible)),limit:100,visibility:"private"});
 if(name==="save_business_client"){
 const input=saveBusinessClient.parse(args);requireSources(input.profile.sources);if(input.id)await readClient(input.id);
 return result({client:await store.storeBusinessClient(sql,owner,input),visibility:"private",next:"Use create_business_review with this client's id and explicit dates."});
 }
 if(name==="delete_business_client"){await readClient(parsed.data.id);await store.removeBusinessClient(sql,owner,parsed.data.id,parsed.data.revision);return result({deleted:true});}
 if(name==="list_business_reviews"){
 await readClient(parsed.data.client_id);const all=await store.listBusinessReviews(sql,owner,parsed.data.client_id);
 return result({reviews:all.filter(r=>r.sources.every(s=>accessible(s.source))).map(r=>({id:r.id,title:r.title,period:r.period,comparisonPeriod:r.comparisonPeriod,status:r.status,createdAt:r.createdAt,kind:r.kind??"business",openTool:r.kind==="landing_pages"?"open_landing_page_review":"open_business_review"})),limit:50});
 }
 if(name==="list_business_decisions"){
 await readClient(parsed.data.client_id);return result({decisions:(await store.listBusinessDecisions(sql,owner,parsed.data.client_id)).filter(d=>d.sources.every(s=>accessible(s.source))).map(({sources,...d})=>d),limit:100});
 }
 if(name==="create_business_review"||name==="create_landing_page_review"){
 const input=name==="create_landing_page_review"?{...createLandingReview.parse(args),kind:"landing_pages" as const}:createBusinessReview.parse(args);const client=await readClient(input.client_id);const existing=await store.findBusinessRequest(sql,owner,input);
 if(existing){requireSources(existing.sources.map(s=>s.source));return reportResult(existing);}
 return reportResult(await store.storeBusinessReview(sql,owner,input,name==="create_landing_page_review"?newLandingReview(client,createLandingReview.parse(args)):newBusinessReview(client,input)));
 }
 if(name==="save_business_decision"){
 const input=saveBusinessDecision.parse(args),review=await readReview(input.review_id);
 return result({decision:await store.storeBusinessDecision(sql,owner,input,review),decisions:await decisions(review),campaignsChanged:false,notificationScheduled:false});
 }
 let review=await readReview(parsed.data.id);
 if(name.includes("landing_page")&&review.kind!=="landing_pages")throw new ViewError("LANDING_REVIEW_SCOPE","Choose a landing-page review, or use open_business_review for this saved business review.");
 if(name==="open_business_review"||name==="open_landing_page_review")return reportResult(review);
 if(name==="get_landing_page_evidence"){
  const data=landingPages(review),page=parsed.data.page_id?data.pages.find(p=>p.id===parsed.data.page_id):null,source=parsed.data.source_key?review.sources.find(s=>s.key===parsed.data.source_key):null;
  if(parsed.data.page_id&&!page||parsed.data.source_key&&!source||page&&source&&!page.sources.some(s=>s.sourceKey===source.key))throw new ViewError("LANDING_EVIDENCE_SCOPE","Choose a page_id/source_key present together in this saved review.");
  const {reportState,...safeSource}=source??{};
  return result({reviewId:review.id,clientName:review.clientName,period:review.period,comparisonPeriod:review.comparisonPeriod,config:review.landingConfig,page:page?{...page,detailsLoaded:true,sources:source?page.sources.filter(s=>s.sourceKey===source.key):page.sources}:null,source:source?safeSource:null,methodology:review.methodology});
 }
 if(name==="get_business_source_evidence"){
  const source=review.sources.find(s=>s.key===parsed.data.source_key);if(!source)throw new ViewError("BUSINESS_SOURCE_SCOPE","Choose a source_key present in this review.");
  const {reportState,...evidence}=source;return result({reviewId:review.id,clientName:review.clientName,period:review.period,comparisonPeriod:review.comparisonPeriod,source:evidence,methodology:review.methodology});
 }
 if(name==="delete_business_review"){await store.removeBusinessReview(sql,owner,review.id);return result({deleted:true});}
 const input=continueBusinessReview.parse(args);
 if(input.include_source){
  if(input.retry_source||review.kind==="landing_pages")throw new ViewError("BUSINESS_SOURCE_SCOPE","Add a source to a business review separately from retrying a source.");
  requireSources([input.include_source]);
  if(!review.sources.some(s=>s.key===sourceKey(input.include_source!))){
   if(review.sources.length>=12)throw new ViewError("BUSINESS_SOURCE_LIMIT","This review already contains twelve accounts.");
   const lease=await store.claimBusinessStep(sql,owner,review);
   if(!lease)throw new ViewError("BUSINESS_BUSY","Another request is updating this review. Reopen it before retrying.");
   try{
    const shell=newBusinessReview({id:review.clientId,revision:review.clientRevision,name:review.clientName,objective:review.objective,notes:"",updatedAt:review.createdAt,sources:[input.include_source]},review.period).sources[0];
    review=await store.persistBusinessStep(sql,owner,{...review,sources:[...review.sources,shell],revision:review.revision+1,status:"running"},lease);
   }finally{await store.releaseBusinessStep(sql,owner,review.id,lease);}
  }
  return reportResult(review);
 }
 const selected=input.retry_source?review.sources.find(s=>s.key===input.retry_source&&["error","partial"].includes(s.status)):review.sources.find(s=>s.status==="pending"&&!s.reportState)??review.sources.find(s=>s.status==="pending");
 if(!selected){if(input.retry_source)throw new ViewError("BUSINESS_RETRY_SCOPE","Choose an incomplete or failed source from this review.");return reportResult(review);}
 const lease=await store.claimBusinessStep(sql,owner,review);
 if(!lease)return {...result({error:"BUSINESS_BUSY",message:"Another request is loading this review. Reopen it shortly; completed sources are retained.",retryAfterSeconds:3,reviewId:review.id}),isError:true};
 try{
 const source=review.kind==="landing_pages"?await loadLandingSource(call,selected.source,review.period,review.comparisonPeriod,review.landingConfig!,selected,landingFocusUrls(review)):await loadBusinessSource(call,selected.source,review.period,review.comparisonPeriod,selected);
 review=await store.persistBusinessStep(sql,owner,finishBusinessSource(review,source),lease);
 }finally{await store.releaseBusinessStep(sql,owner,review.id,lease);}
 return reportResult(review);
 }catch(error){
 if(error instanceof ViewError)return {...result({error:error.code,message:error.message}),isError:true};
 return {...result({error:"BUSINESS_UNAVAILABLE",message:"The business workspace could not complete this request. Reopen the review to recover completed sources. Retry with the same request_id after a creation error; no advertising changes were executed."}),isError:true};
 }
}
