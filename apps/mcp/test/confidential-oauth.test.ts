import {beforeEach,describe,it,expect,vi} from 'vitest';
import {handleOAuthRoute,oauthMetadata} from '../src/oauth';
import {sha256Hex,type Sql} from '../src/db';
let clients:Record<string,unknown>={},queries:string[]=[],inserted:unknown[]=[];
const sql=(async(parts:TemplateStringsArray,...values:unknown[])=>{
 const q=parts.join('?');queries.push(q);
 if(q.includes('INSERT INTO mcp_clients')){inserted=values;return [];}
 if(q.includes('FROM mcp_clients'))return clients[values[0] as string]?[clients[values[0] as string]]:[];
 return [];
}) as Sql;
async function token(body:Record<string,string>,authorization?:string){const request=new Request('https://mcp.test/oauth/token',{method:'POST',body:new URLSearchParams(body),headers:authorization?{authorization}:{}});return (await handleOAuthRoute(request,new URL(request.url),{MCP_ISSUER:'https://mcp.test'},sql))!;}
async function register(body:unknown){const request=new Request('https://mcp.test/oauth/register',{method:'POST',body:JSON.stringify(body)});return (await handleOAuthRoute(request,new URL(request.url),{MCP_ISSUER:'https://mcp.test'},sql))!;}
beforeEach(()=>{clients={public:{token_endpoint_auth_method:'none',client_secret_hash:null}};queries=[];inserted=[]});
describe('confidential OAuth clients',()=>{
 it('leaves public clients secretless and advertises all three methods',async()=>{
  const response=await register({redirect_uris:['http://localhost:8000/callback']});expect(response.status).toBe(201);expect(await response.json()).not.toHaveProperty('client_secret');
  expect(oauthMetadata({MCP_ISSUER:'https://mcp.test'}).token_endpoint_auth_methods_supported).toEqual(['none','client_secret_basic','client_secret_post']);
  expect((await token({client_id:'public',grant_type:'refresh_token',refresh_token:'x'})).status).toBe(400);expect(queries.some(q=>q.includes('FROM mcp_tokens'))).toBe(true);
 });
 it('returns a generated secret once and persists only its hash',async()=>{
  const r=await register({redirect_uris:['https://vertexaisearch.cloud.google.com/oauth-redirect'],token_endpoint_auth_method:'client_secret_post'});
  const body=await r.json();expect(r.status).toBe(201);expect(body.client_secret).toHaveLength(43);expect(inserted).toContain(await sha256Hex(body.client_secret));expect(inserted).not.toContain(body.client_secret);expect(r.headers.get('cache-control')).toBe('no-store');
 });
 it.each(['http://example.com/cb','https://a.test/#frag','javascript:alert(1)','https://user:pass@a.test/cb'])('rejects unsafe confidential callback %s',async uri=>expect((await register({redirect_uris:[uri],token_endpoint_auth_method:'client_secret_post'})).status).toBe(400));
 it('rejects missing, wrong, or mismatched credentials before reading or consuming a grant',async()=>{
  clients.secret={token_endpoint_auth_method:'client_secret_post',client_secret_hash:await sha256Hex('correct')};
  for(const secret of [undefined,'incorrect']){queries=[];expect((await token({client_id:'secret',grant_type:'refresh_token',refresh_token:'x',...(secret?{client_secret:secret}:{})})).status).toBe(401);expect(queries).toHaveLength(1);}
  queries=[];expect((await token({grant_type:'refresh_token'},`Basic ${btoa('secret:correct')}`)).status).toBe(401);expect(queries).toHaveLength(1);
 });
 it.each(['client_secret_post','client_secret_basic'])('authenticates %s before both code and refresh grants',async method=>{
  clients.secret={token_endpoint_auth_method:method,client_secret_hash:await sha256Hex('correct')};
  for(const grant_type of ['authorization_code','refresh_token']){
   queries=[];const fields={grant_type,code:'code',code_verifier:'v'.repeat(43),refresh_token:'refresh'};
   const r=method==='client_secret_post'?await token({...fields,client_id:'secret',client_secret:'correct'}):await token(fields,`Basic ${btoa('secret:correct')}`);
   expect(r.status).toBe(400);expect((await r.json()).error).toBe('invalid_grant');expect(queries).toHaveLength(2);
  }
 });
 it('logs rejection reasons without logging OAuth credentials',async()=>{
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  try {
   await token({client_id:'public',grant_type:'authorization_code',code:'private-code',code_verifier:'private-verifier'});
   const logged=JSON.stringify(warn.mock.calls);
   expect(logged).toContain('Unknown code.');
   expect(logged).not.toContain('private-code');
   expect(logged).not.toContain('private-verifier');
  } finally { warn.mockRestore(); }
 });
 it('refuses mixed methods and secrets injected into a public client',async()=>{
  expect((await token({client_id:'public',client_secret:'x'})).status).toBe(401);
  expect((await token({client_id:'secret'},`Basic ${btoa('secret:x')}`)).status).toBe(401);
  expect((await token({},'Basic !malformed')).status).toBe(401);
 });
});
