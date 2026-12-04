import type { BoundAccount,Env } from '../types';
import { LAUNCHER_LIMITS } from '@get-mcp-ads/db/launcher';

const messages:Record<string,string>={
  MONTHLY_MEDIA_LIMIT:'The workspace monthly media allowance is insufficient. Your saved drafts are unchanged. Reduce the selection or wait for renewal.',
  MONTHLY_AD_LIMIT:'This proposal exceeds the remaining monthly ad allowance. It was not approved or published. Reduce the number of ads or wait for renewal.',
  MEDIA_CAPACITY_PENDING:'Media service capacity is temporarily busy. Keep this selection and try later.',
  TOO_MANY_IMPORTS:'Too many imports are pending in this workspace. Finish or cancel an existing import first.',
  TOO_MANY_LAUNCHES:'Too many launches are pending in this workspace. Inspect existing launches before adding another.',
  IMPORT_REQUEST_CONFLICT:'This request ID belongs to another selection. Use a new ID only for a genuinely new selection.',
  LAUNCH_REVISION_CHANGED:'This approval no longer matches the saved proposal. Reopen and review its current revision.',
};
const quotaCodes=new Set(['PLAN_REQUIRED','BATCH_FILES','BATCH_BYTES','BATCH_LIMIT','MONTHLY_MEDIA_LIMIT','MONTHLY_AD_LIMIT']);
export function launcherError(error:unknown,owner:BoundAccount,env:Env,args:Record<string,unknown>={}){
  const raw=error instanceof Error?error.message:'Launcher operation could not complete. Reopen the saved import or proposal.';
  const code=error instanceof MediaError?error.code:Object.keys(messages).find(k=>raw.includes(k))??'LAUNCHER_VALIDATION';
  const quota=quotaCodes.has(code);
  const id=typeof args.id==='string'&&/^[a-f\d-]{36}$/i.test(args.id)?args.id:undefined;
  const data={error:{code,message:messages[code]??raw,...(error instanceof MediaError&&error.retryAfter?{retryAfterSeconds:error.retryAfter}:{}),actions:quota?['reduce_selection','inspect_usage']:code==='MEDIA_CAPACITY_PENDING'?['retry_later']:code==='SOURCE_RECONNECT'?['reconnect_source']:code==='MEDIA_EXPIRED'?['reimport_original','reuse_native_media']:['inspect_saved_state']},draftPreserved:true,...(id?{launchId:id}:{}),...(quota?{limits:LAUNCHER_LIMITS[owner.plan],usageTool:'get_launcher_usage'}:{})};
  return {isError:true,content:[{type:'text' as const,text:JSON.stringify(data)}],structuredContent:{...data,result:data}};
}

export class MediaError extends Error {
  constructor(public code: string, message: string, public retryAfter?: number) { super(message); }
}
