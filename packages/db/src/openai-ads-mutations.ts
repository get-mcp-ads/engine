import { adsHash, OpenAIAdsError } from './openai-ads';
export type AdsMutationState = 'PREVIEW' | 'APPLYING' | 'APPLIED' | 'REJECTED' | 'UNKNOWN';
export type AdsMutationScope = { orgId: string; workspaceId?: string; connectionId: string; actor: string; grantHash: string };
export type AdsMutationRow = { id: string; requestId: string; accountId: string; tool: string; fingerprint: string; before: unknown; state: AdsMutationState; expiresAt: string; result?: any };
export interface AdsMutationStore {
  preview(scope: AdsMutationScope, input: Omit<AdsMutationRow, 'id' | 'state' | 'expiresAt'>): Promise<AdsMutationRow>;
  read(scope: AdsMutationScope, id: string): Promise<AdsMutationRow | null>;
  claim(scope: AdsMutationScope, id: string): Promise<boolean>;
  finish(scope: AdsMutationScope, id: string, state: AdsMutationState, result: unknown): Promise<void>;
}
export const OPENAI_ADS_MUTATIONS_DDL = `CREATE TABLE IF NOT EXISTS openai_ads_mutations (
 id uuid PRIMARY KEY, org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
 workspace_id uuid, connection_id uuid NOT NULL REFERENCES ad_connections(id) ON DELETE CASCADE,
 actor text NOT NULL, grant_hash text NOT NULL, request_id uuid NOT NULL, account_id text NOT NULL,
 tool text NOT NULL, fingerprint text NOT NULL, before_state jsonb NOT NULL,
 state text NOT NULL CHECK(state IN ('PREVIEW','APPLYING','APPLIED','REJECTED','UNKNOWN')),
 result jsonb, expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(org_id,connection_id,actor,grant_hash,request_id)
)`;
export function openaiAdsMutationStore(sql: any): AdsMutationStore {
  const row = (r: any): AdsMutationRow => ({ id:r.id, requestId:r.request_id, accountId:r.account_id, tool:r.tool, fingerprint:r.fingerprint, before:r.before_state, state:r.state, expiresAt:new Date(r.expires_at).toISOString(), result:r.result });
  return {
    async preview(s,i) {
      const [r] = await sql`INSERT INTO openai_ads_mutations(id,org_id,workspace_id,connection_id,actor,grant_hash,request_id,account_id,tool,fingerprint,before_state,state)
        VALUES(${crypto.randomUUID()}::uuid,${s.orgId}::uuid,${s.workspaceId ?? null}::uuid,${s.connectionId}::uuid,${s.actor},${s.grantHash},${i.requestId}::uuid,${i.accountId},${i.tool},${i.fingerprint},${JSON.stringify(i.before)}::jsonb,'PREVIEW')
        ON CONFLICT(org_id,connection_id,actor,grant_hash,request_id) DO UPDATE SET request_id=excluded.request_id
        WHERE openai_ads_mutations.workspace_id IS NOT DISTINCT FROM excluded.workspace_id RETURNING *`;
      if(!r) throw new OpenAIAdsError(409,'REQUEST_CONFLICT','This requestId is already bound to another workspace.');
      return row(r);
    },
    async read(s,id) {
      const [r]=await sql`SELECT * FROM openai_ads_mutations WHERE id=${id}::uuid AND org_id=${s.orgId}::uuid AND workspace_id IS NOT DISTINCT FROM ${s.workspaceId ?? null}::uuid AND connection_id=${s.connectionId}::uuid AND actor=${s.actor} AND grant_hash=${s.grantHash}`;
      return r?row(r):null;
    },
    async claim(s,id) {
      const rows=await sql`UPDATE openai_ads_mutations SET state='APPLYING',updated_at=now() WHERE id=${id}::uuid AND org_id=${s.orgId}::uuid AND workspace_id IS NOT DISTINCT FROM ${s.workspaceId ?? null}::uuid AND connection_id=${s.connectionId}::uuid AND actor=${s.actor} AND grant_hash=${s.grantHash} AND state='PREVIEW' AND expires_at>now() RETURNING id`;
      return rows.length===1;
    },
    async finish(s,id,state,result) {
      const rows=await sql`UPDATE openai_ads_mutations SET state=${state},result=${JSON.stringify(result)}::jsonb,expires_at=CASE WHEN ${state}='PREVIEW' THEN now()+interval '30 minutes' ELSE expires_at END,updated_at=now() WHERE id=${id}::uuid AND org_id=${s.orgId}::uuid AND workspace_id IS NOT DISTINCT FROM ${s.workspaceId ?? null}::uuid AND connection_id=${s.connectionId}::uuid AND actor=${s.actor} AND grant_hash=${s.grantHash} AND state='APPLYING' RETURNING id`;
      if(rows.length!==1)throw new OpenAIAdsError(503,'RECEIPT_NOT_SAVED','Mutation receipt persistence failed. Inspect the provider before any replacement.');
    }
  };
}
export class OpenAIAdsMutations {
  constructor(private runtime: { scope: AdsMutationScope; store: AdsMutationStore; authorize(accountId: string, apply: boolean): Promise<void>; now?: () => number }) {}
  async status(accountId: string, id: string) {
    await this.runtime.authorize(accountId,false);
    const r=await this.runtime.store.read(this.runtime.scope,id);
    if(!r||r.accountId!==accountId)throw new OpenAIAdsError(404,'MUTATION_NOT_FOUND','This receipt is not accessible to the current account, actor, workspace and connection grant.');
    return r;
  }
  async run(accountId: string, tool: string, requestId: string, args: unknown, confirm: boolean, token: string|undefined, capture:()=>Promise<unknown>, apply:()=>Promise<any>, verify:(r:any)=>Promise<unknown>) {
    await this.runtime.authorize(accountId,confirm);
    const fingerprint=await adsHash({accountId,tool,requestId,args});
    if(!confirm) {
      const before=await capture();
      const r=token ? await this.status(accountId,token) : await this.runtime.store.preview(this.runtime.scope,{accountId,tool,requestId,fingerprint,before});
      if(r.fingerprint!==fingerprint||r.tool!==tool)throw new OpenAIAdsError(409,'PREVIEW_CHANGED','This requestId belongs to different arguments. Review a new request.');
      return {applied:false,action:tool,change:args,before:r.before,requestId,confirmationToken:r.id,expiresAt:r.expiresAt,state:r.state,nextAction:'Show this exact preview. Apply only after explicit approval, with the same requestId, arguments and confirmationToken. Never automatically retry a write.'};
    }
    if(!token)throw new OpenAIAdsError(400,'CONFIRMATION_REQUIRED','Obtain a saved preview before confirmation.');
    const r=await this.status(accountId,token);
    if(r.fingerprint!==fingerprint||r.tool!==tool)throw new OpenAIAdsError(409,'PREVIEW_CHANGED','The approved arguments changed. Obtain a fresh preview.');
    if(r.state==='APPLIED'){
      let verification:unknown;
      try{verification=await verify(r.result.result);}catch{verification={confirmed:false,reason:'Native reconciliation unavailable. The acknowledged write was not resubmitted.'};}
      const incomplete=(verification as {confirmed?:boolean}|undefined)?.confirmed===false;
      return {...r.result,applied:true,replayedReceipt:true,mutationId:r.id,originalVerification:r.result.verification,verification,reconciledAtUtc:new Date(this.runtime.now?.()??Date.now()).toISOString(),reconciliationRequired:incomplete,message:incomplete?'Native verification remains incomplete. Retain the acknowledged ID; no write was resubmitted.':'The acknowledged receipt was reconciled through native reads only.'};
    }
    if(r.state!=='PREVIEW')return {applied:false,mutationId:r.id,state:r.state,reconciliationRequired:true,nextAction:'Read the saved receipt and native state. This mutation cannot be replayed.'};
    if(Date.parse(r.expiresAt)<=(this.runtime.now?.()??Date.now()))throw new OpenAIAdsError(409,'PREVIEW_EXPIRED','Review a fresh request; this preview expired.');
    if(!await this.runtime.store.claim(this.runtime.scope,r.id))throw new OpenAIAdsError(409,'MUTATION_BUSY','This mutation was already claimed. Read its receipt.');
    let submitted=false;
    try {
      await this.runtime.authorize(accountId,true);
      if(await adsHash(await capture())!==await adsHash(r.before))throw new OpenAIAdsError(409,'STALE_PREVIEW','The native state changed after the preview. No write was submitted.');
      submitted=true;
      const result=await apply();
      let verification:unknown;
      try{verification=await verify(result);}catch{verification={confirmed:false,reason:'Native readback unavailable. Keep the acknowledged IDs and reconcile before continuing.'};}
      const incomplete=(verification as {confirmed?:boolean}|undefined)?.confirmed===false;
      const receipt={applied:true,action:tool,requestId,mutationId:r.id,result,verification,...(incomplete?{reconciliationRequired:true,message:'The provider acknowledged the write, but native verification is incomplete. Retain the IDs and inspect the receipt; never create a replacement automatically.'}:{})};
      await this.runtime.store.finish(this.runtime.scope,r.id,'APPLIED',receipt);
      return receipt;
    } catch(error) {
      const e=error instanceof OpenAIAdsError?error:new OpenAIAdsError(502,'SUBMISSION_UNCERTAIN','The provider may have accepted the write. Inspect native state; do not repeat it.');
      const rejected=!submitted || e.status>=400&&e.status<500;
      const state=e.status===429?'PREVIEW':rejected?'REJECTED':'UNKNOWN';
      try{await this.runtime.store.finish(this.runtime.scope,r.id,state,{code:e.code,submitted});}catch{}
      if(rejected)throw e;
      return {applied:false,action:tool,mutationId:r.id,requestId,state:'UNKNOWN',reconciliationRequired:true,nextAction:'The write may have succeeded. Read native state and this receipt; do not resubmit or create a replacement automatically.'};
    }
  }
}
