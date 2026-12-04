import {expect,it,vi} from 'vitest';
import {businessSourceError,BusinessRateLimitError} from '../src/business-source-error';
import {loadBusinessSource} from '../src/business-review';
it('preserves a safe quota explanation and stops before issuing more source reports',async()=>{
 const error=businessSourceError({content:[{type:'text',text:'Reads resume at 00:00 UTC. private upstream detail'},{type:'text',text:JSON.stringify({error:{code:'RATE_LIMITED'}})}]});
 expect(error).toBeInstanceOf(BusinessRateLimitError);expect(error.message).not.toContain('private');
 const call=vi.fn(async()=>{throw error});
 const result=await loadBusinessSource(call,{platform:'pinterest_ads',account_id:'123',label:'Client'},{since:'2026-07-01',until:'2026-07-31'},{since:'2026-05-31',until:'2026-06-30'});
 expect(result.status).toBe('error');expect(result.error).toContain('00:00 UTC');expect(result.error).not.toContain('connection');expect(call).toHaveBeenCalledTimes(1);expect(result.metrics).toEqual([]);
});
it('never forwards an arbitrary upstream error into a review',()=>{
 const error=businessSourceError({content:[{type:'text',text:'Secret payload: 00:00 UTC'}]});
 expect(error).not.toBeInstanceOf(BusinessRateLimitError);expect(error.message).not.toContain('Secret');
});
