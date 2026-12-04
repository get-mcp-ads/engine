import { z } from "zod";
import type { ToolCall } from "../../creative-performance";
export const amazonReportJobs=z.record(z.string().min(1).max(200),z.string().min(1).max(8192)).refine(v=>Object.keys(v).length<=4,"At most four Amazon report jobs may be resumed.").optional().describe("Amazon only: opaque report tokens returned in nextAction, reused for these exact dates, account and attribution.");
export const amazonAdProduct=z.enum(["SP","SB","SD"]).optional().describe("Amazon ad family: SP default, SB Brands, SD Display. SB/SD purchase KPIs use 14-day click attribution.");
export const amazonAttribution=z.enum(["1","7","14","30"]).optional().describe("Amazon click attribution window in days. Defaults to 14; Brands/Display require 14.");
export class AmazonReportsPending extends Error {
  constructor(readonly reportJobs:Record<string,string>){super("Amazon is preparing the requested reports. Retry with these reportJobs after 30 seconds; missing rows are not zero.");}
}
export function pendingWorkspace(error:AmazonReportsPending,tool:string,args:Record<string,unknown>){
  return {status:"PENDING",reportPending:true,message:error.message,reportJobs:error.reportJobs,nextAction:{tool,args:{...args,reportJobs:error.reportJobs},retryAfterSeconds:30}};
}
export function amazonWorkspaceCall(upstream:ToolCall,saved:Record<string,string>={}):ToolCall{
  const jobs={...saved},cache=new Map<string,unknown>();
  return async(name,args)=>{
    if(name!=="amazon_ads_create_report")return upstream(name,args);
    const key=[args.reportType,args.timeUnit,args.startDate,args.endDate,args.attributionDays].join(":");
    if(cache.has(key))return cache.get(key);
    let token=jobs[key];
    if(!token){
      if(Object.keys(jobs).length>=4)throw new Error("These reportJobs do not match this request. Start again without reportJobs.");
      const created=await upstream(name,args) as Record<string,any>;
      if(typeof created.jobToken!=="string")throw new Error("Amazon did not return a resumable report token.");
      jobs[key]=created.jobToken;throw new AmazonReportsPending(jobs);
    }
    const r=await upstream("amazon_ads_get_report",{accountId:args.accountId,jobToken:token,limit:1000}) as Record<string,any>;
    if(r.status==="FAILED"||r.failed)throw new Error("Amazon report failed. Start again without reportJobs after checking dates and eligibility.");
    if(r.status!=="COMPLETED")throw new AmazonReportsPending(jobs);
    if(["reportType","timeUnit","startDate","endDate","attributionDays"].some(k=>r[k]!==args[k]))throw new Error("Amazon report dates, attribution or type do not match this request.");
    const result={...r,jobToken:token};cache.set(key,result);return result;
  };
}
