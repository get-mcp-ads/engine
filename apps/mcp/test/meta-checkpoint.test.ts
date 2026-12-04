import {afterEach, describe, expect, it, vi} from 'vitest';
import {collect} from '../src/registry';

const args={adAccountId:'123',adSetId:'300',creativeId:'400',name:'Reviewed ad'};
const checkpoint={code:31,error_subcode:3858385,message:'Authenticate this account private-token',fbtrace_id:'Meta_trace-123'};
const invoke=async (mode:Record<string,unknown>={confirm:true})=>{
 const response=await collect('meta_ads',{accessToken:'private-token'}).find(t=>t.name==='meta_create_ad')!.handler({...args,...mode}) as any;
 expect(response.isError).toBe(true);
 return JSON.parse(response.content[0].text);
};
function provider(body:unknown,status=400,failGet=false){
 return vi.stubGlobal('fetch',vi.fn(async (_url:unknown,init:RequestInit={})=>{
  if(init.method==='GET'&&!failGet)return Response.json({id:'300',account_id:'123'});
  return new Response(typeof body==='string'?body:JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
 }));
}
afterEach(()=>vi.unstubAllGlobals());

describe('Meta checkpoint write evidence',()=>{
 it('retains the native trace and marks exactly the rejected creation recoverable',async()=>{
  provider({error:checkpoint});
  const result=await invoke();
  expect(result).toMatchObject({applied:false,outcome:'rejected',retrySafe:false,code:31,subcode:3858385,httpStatus:400,fbtrace_id:'Meta_trace-123',recovery:{type:'meta_security_checkpoint',version:1}});
  expect(result.nextAction).toContain('retry_campaign_launch_step');
  expect(JSON.stringify(result)).not.toContain('private-token');
  expect((fetch as any).mock.calls.filter(([,i]:any[])=>i.method==='POST')).toHaveLength(1);
 });
 it('treats the same refusal sent with HTTP 200 as a rejected creation',async()=>{
  provider({error:checkpoint},200);
  const result=await invoke();
  expect(result).toMatchObject({applied:false,outcome:'rejected',retrySafe:false,code:31,subcode:3858385,httpStatus:200,fbtrace_id:'Meta_trace-123',recovery:{type:'meta_security_checkpoint',version:1}});
  expect((fetch as any).mock.calls.filter(([,i]:any[])=>i.method==='POST')).toHaveLength(1);
 });
 it('does not turn a validate-only refusal into a rejected write receipt',async()=>{
  provider({error:checkpoint});
  const result=await invoke({validateOnly:true});
  expect(result).toMatchObject({outcome:'not_applied',fbtrace_id:'Meta_trace-123'});
  expect(result.recovery).toBeUndefined();expect(result.applied).toBeUndefined();
  const post=(fetch as any).mock.calls.find(([,i]:any[])=>i.method==='POST');
  expect(JSON.parse(post[1].body.get('execution_options'))).toEqual(['validate_only']);
 });
 it('does not turn an ownership read error into proof of a rejected write',async()=>{
  provider({error:checkpoint},400,true);
  const result=await invoke();
  expect(result.recovery).toBeUndefined();expect(result.outcome).toBe('not_applied');
  expect((fetch as any).mock.calls.every(([,i]:any[])=>i.method==='GET')).toBe(true);
 });
 it.each([{}, {success:false}, {success:true,id:'500'}, {success:true,copied_adset_id:'300'}])('refuses ambiguous native validation success (%j)',async result=>{
  provider(result,200);
  const response=await invoke({validateOnly:true});
  expect(response).toMatchObject({validatedByMeta:false,outcome:'unknown',retrySafe:false,result});
  expect(response.applied).toBeUndefined();expect(response.recovery).toBeUndefined();
 });
 it.each([
  [{error:checkpoint},500],
  [{error:checkpoint},502],
  [{error:checkpoint,id:'native-id'},200],
  [{error:{...checkpoint,is_transient:true}},200],
  [{error:{...checkpoint,is_transient:true}},400],
  [{error:checkpoint,id:'native-id'},400],
  [{error:checkpoint,success:true},400],
  ['<html>Proxy failed</html>',502],
  [null,200],
  [[],200],
 ])('never treats an ambiguous response as safe rejection (%j, HTTP %i)',async(body,status)=>{
  provider(body,status as number);
  const result=await invoke();
  expect(result.outcome).toBe('unknown');expect(result.retrySafe).toBe(false);
  expect(result.recovery).toBeUndefined();expect(result.applied).toBeUndefined();
 });
 it('keeps timeouts ambiguous and never retries the mutation',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(_url:unknown,init:RequestInit={})=>{
   if(init.method==='POST')throw new Error('timeout');
   return Response.json({account_id:'123'});
  }));
  const result=await invoke();
  expect(result).toMatchObject({outcome:'unknown',retrySafe:false});
  expect((fetch as any).mock.calls.filter(([,i]:any[])=>i.method==='POST')).toHaveLength(1);
 });
 it('preserves trace details for other native refusals without allowing checkpoint recovery',async()=>{
  provider({error:{...checkpoint,code:10,error_subcode:1341012}});
  const result=await invoke();
  expect(result).toMatchObject({code:10,subcode:1341012,httpStatus:400,fbtrace_id:'Meta_trace-123'});
  expect(result.recovery).toBeUndefined();
 });
 it.each([{access_token:'private-token'},'private-token'])('drops malformed or credential-echoing trace fields (%j)',async trace=>{
  provider({error:{...checkpoint,fbtrace_id:trace}});
  expect((await invoke()).fbtrace_id).toBeUndefined();
 });
});
