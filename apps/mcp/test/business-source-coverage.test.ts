import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {businessWorkspace} from '../src/business-workspace';
import {newBusinessReview} from '../src/business-review';
import * as store from '../src/business-store';
import type {BusinessReview} from '../src/business-schema';
let saved:BusinessReview;
const meta={platform:'meta_ads',account_id:'act_123',label:'Acquisition'};
const accounts=[meta,{platform:'google_ads',account_id:'456',label:'Shopping'},{platform:'rtb_house',account_id:'rtb',label:'Client'}];
const call=vi.fn();
const run=(args:any,allowed=true)=>businessWorkspace('continue_business_review',args,{} as any,{} as any,()=>allowed,call,accounts);
beforeEach(()=>{
 saved=newBusinessReview({id:crypto.randomUUID(),revision:1,name:'Client',objective:'',notes:'',updatedAt:'',sources:[{platform:'google_ads',account_id:'456',label:'Shopping'}]},{since:'2026-07-01',until:'2026-07-31'});
 saved.sources[0].status='ready';saved.status='ready';
 vi.spyOn(store,'readBusinessReview').mockImplementation(async()=>structuredClone(saved));
 vi.spyOn(store,'listBusinessDecisions').mockResolvedValue([]);
 vi.spyOn(store,'claimBusinessStep').mockResolvedValue('lease');
 vi.spyOn(store,'releaseBusinessStep').mockResolvedValue();
 vi.spyOn(store,'persistBusinessStep').mockImplementation(async(_sql,_owner,report)=>saved=structuredClone(report));
});
afterEach(()=>{vi.restoreAllMocks();call.mockReset();});
it('shows omitted supported accounts and unsupported sources without implying they had no activity',async()=>{
 const r=await businessWorkspace('open_business_review',{id:saved.id},{} as any,{} as any,()=>true,call,accounts);
 expect(r.structuredContent.sourceCoverage).toEqual({available:[{...meta,account_id:'123'}],unsupported:[accounts[2]]});
 expect(r.content[0].text).toContain('omitted');expect(call).not.toHaveBeenCalled();
});
it('adds only the chosen source, preserves dates and completed evidence, and deduplicates retries',async()=>{
 const previous=structuredClone(saved);const args={id:saved.id,include_source:meta};
 const r=await run(args);expect(r.isError).not.toBe(true);
 expect(saved.sources).toHaveLength(2);expect(saved.sources[0]).toEqual(previous.sources[0]);expect(saved.sources[1].source.account_id).toBe('123');
 expect(saved.period).toEqual(previous.period);expect(saved.comparisonPeriod).toEqual(previous.comparisonPeriod);expect(saved.status).toBe('running');
 expect(r.structuredContent.nextAction).toMatchObject({tool:'continue_business_review',arguments:{id:saved.id}});
 await run(args);expect(store.persistBusinessStep).toHaveBeenCalledTimes(1);expect(call).not.toHaveBeenCalled();
});
it('refuses out-of-scope additions and retains the existing report',async()=>{
 const before=structuredClone(saved);const r=await run({id:saved.id,include_source:meta},false);
 expect(r.isError).toBe(true);expect(saved).toEqual(before);expect(store.persistBusinessStep).not.toHaveBeenCalled();
});
it('does not overwrite a concurrently edited review',async()=>{
 vi.mocked(store.claimBusinessStep).mockResolvedValue(null);
 expect((await run({id:saved.id,include_source:meta})).isError).toBe(true);expect(store.persistBusinessStep).not.toHaveBeenCalled();
});
