import {beforeAll,afterAll,describe,it,expect} from "vitest";
import {Client} from "pg";
import {readFile} from "node:fs/promises";
import {grantedWorkspaceAccess,type WorkspaceSql} from "@get-mcp-ads/db/workspaces";
import {authenticateBearer,handleOAuthRoute} from "../src/oauth";
import {sha256Hex} from "../src/db";
import type {Sql} from "../src/db";
const url=process.env.DATABASE_URL_TEST;
const local=url&&["localhost","127.0.0.1"].includes(new URL(url).hostname);
describe.skipIf(!local)("explicit OAuth scope against PostgreSQL",()=>{
 const db=new Client({connectionString:url});
 const org=crypto.randomUUID(),other=crypto.randomUUID(),owner=crypto.randomUUID(),member=crypto.randomUUID();
 let a:string,b:string;
 const sql=(async(parts:TemplateStringsArray,...values:unknown[]) => (await db.query(parts.reduce((s,p,i)=>s+p+(i<values.length?`$${i+1}`:""),""),values)).rows) as unknown as Sql;
 const ws=sql as unknown as WorkspaceSql;
 beforeAll(async()=>{
  await db.connect();await db.query("BEGIN");
  const migration=await readFile(new URL("../../../packages/db/drizzle/0029_mcp_workspace_grants.sql",import.meta.url),"utf8");
  await db.query(migration.replace(/BEGIN;|COMMIT;/g,""));
  await db.query(await readFile(new URL("../../../packages/db/drizzle/0037_mcp_oidc.sql",import.meta.url),"utf8"));
  await db.query(migration.replace(/BEGIN;|COMMIT;/g,""));
  await db.query((await readFile(new URL("../../../packages/db/drizzle/0086_mcp_all_workspaces.sql",import.meta.url),"utf8")).replace(/BEGIN;|COMMIT;/g,""));
  await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Multi OAuth test','enterprise'),(${other},'Foreign OAuth test','enterprise')`;
  await sql`INSERT INTO users(id,clerk_user_id) VALUES(${owner},${'oauth_owner_'+owner}),(${member},${'oauth_member_'+member})`;
  await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${org},${owner},'owner'),(${org},${member},'member')`;
  [a,b]=(await sql`INSERT INTO workspaces(org_id,name) VALUES(${org},'Client A'),(${org},'Client B') RETURNING id`).map((r:any)=>r.id);
  await sql`INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) VALUES(${org},${a},${member},'read')`;
  await sql`INSERT INTO mcp_clients(client_id,redirect_uris) VALUES('multi-test','["https://claude.test/cb"]'::jsonb),('oidc-integration','["https://client.test/cb"]'::jsonb) ON CONFLICT(client_id) DO NOTHING`;
 });
 afterAll(async()=>{await db.query("ROLLBACK");await db.end();});
 it("intersects grant, organisation and membership without disclosing foreign workspaces",async()=>{
  expect((await grantedWorkspaceAccess(ws,org,owner,[a,b,other])).map(w=>w.id).sort()).toEqual([a,b].sort());
  expect((await grantedWorkspaceAccess(ws,org,member,[a,b,other])).map(w=>[w.id,w.permission])).toEqual([[a,"read"]]);
 });
 it("rechecks archived workspaces and revoked memberships, whatever the stored plan",async()=>{
  await sql`UPDATE orgs SET plan='team' WHERE id=${org}`;expect((await grantedWorkspaceAccess(ws,org,owner,[a,b])).map(w=>w.id).sort()).toEqual([a,b].sort());
  await sql`UPDATE orgs SET plan='enterprise' WHERE id=${org}`;
  await sql`UPDATE workspaces SET archived_at=now() WHERE id=${b}`;expect((await grantedWorkspaceAccess(ws,org,owner,[a,b])).map(w=>w.id)).toEqual([a]);
  await sql`UPDATE workspaces SET archived_at=NULL WHERE id=${b}`;
  await sql`DELETE FROM workspace_memberships WHERE workspace_id=${a} AND user_id=${member}`;expect(await grantedWorkspaceAccess(ws,org,member,[a,b])).toEqual([]);
 });
 it("exchanges PKCE codes and refreshes exact multi-workspace grants, while legacy tokens stay narrow",async()=>{
  const verifier="workspace-verifier-".repeat(4),code="test-code-"+crypto.randomUUID();
  const challenge=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))).toString("base64url");
  await sql`INSERT INTO mcp_auth_codes(workspace_id,workspace_ids,org_id,user_id,code_hash,client_id,redirect_uri,code_challenge,expires_at) VALUES(${a},${[a,b]}::uuid[],${org},${owner},${await sha256Hex(code)},'multi-test','https://claude.test/cb',${challenge},now()+interval '10 minutes')`;
  const token=async(args:Record<string,string>)=>{const req=new Request("https://mcp.test/oauth/token",{method:"POST",body:new URLSearchParams(args)});const response=await handleOAuthRoute(req,new URL(req.url),{MCP_ISSUER:"https://mcp.test"},sql);expect(response?.status).toBe(200);return response!.json() as Promise<any>;};
  const initial=await token({grant_type:"authorization_code",code,code_verifier:verifier,client_id:"multi-test",redirect_uri:"https://claude.test/cb"});
  const auth=(bearer:string)=>authenticateBearer(sql,new Request("https://mcp.test/mcp",{headers:{authorization:`Bearer ${bearer}`}}),{MCP_ISSUER:"https://mcp.test"});
  expect((await auth(initial.access_token))?.workspaces?.map(w=>w.id).sort()).toEqual([a,b].sort());
  const refreshed=await token({grant_type:"refresh_token",refresh_token:initial.refresh_token,client_id:"multi-test"});expect(await auth(initial.access_token)).toBeNull();expect((await auth(refreshed.access_token))?.workspaces).toHaveLength(2);
  await sql`INSERT INTO mcp_tokens(workspace_id,org_id,user_id,token_hash) VALUES(${a},${org},${owner},${await sha256Hex('legacy-test')})`;
  expect((await auth('legacy-test'))?.workspaces?.map(w=>w.id)).toEqual([a]);
  await sql`UPDATE workspaces SET archived_at=now() WHERE id=${a}`;expect((await auth(refreshed.access_token))?.workspaceId).toBe(b);expect(await auth('legacy-test')).toBeNull();
 });
 it("persists OIDC consent, rotates refresh credentials atomically and revokes UserInfo access",async()=>{
  await sql`UPDATE workspaces SET archived_at=NULL WHERE id=${a}`;
  await sql`UPDATE users SET email='review@example.com' WHERE id=${owner}`;
  const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
  const env={MCP_ISSUER:"https://mcp.test",OIDC_SIGNING_JWK:JSON.stringify({...await crypto.subtle.exportKey("jwk",pair.privateKey),kid:"integration"})};
  const verifier="oidc-verifier-".repeat(4),code=crypto.randomUUID();
  const challenge=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier))).toString("base64url");
  const identity={sub:owner,email:"review@example.com",email_verified:true};
  await sql`INSERT INTO mcp_auth_codes(workspace_id,workspace_ids,org_id,user_id,code_hash,client_id,redirect_uri,code_challenge,expires_at,oauth_scope,oidc_nonce,oidc_identity)
    VALUES(${a},${[a]}::uuid[],${org},${owner},${await sha256Hex(code)},'oidc-integration','https://client.test/cb',${challenge},now()+interval '10 minutes','mcp openid email','nonce',${JSON.stringify(identity)}::jsonb)`;
  const request=async(path:string,form?:Record<string,string>,bearer?:string)=>{
    const req=new Request("https://mcp.test"+path,{method:form?"POST":"GET",body:form?new URLSearchParams(form):undefined,headers:bearer?{authorization:`Bearer ${bearer}`}:{}});
    return (await handleOAuthRoute(req,new URL(req.url),env,sql))!;
  };
  const issued=await request('/oauth/token',{grant_type:'authorization_code',code,code_verifier:verifier,client_id:'oidc-integration',redirect_uri:'https://client.test/cb'});
  expect(issued.status).toBe(200);const initial=await issued.json() as any;
  expect(JSON.parse(Buffer.from(initial.id_token.split('.')[1],'base64url').toString())).toMatchObject({...identity,nonce:'nonce'});
  expect(await (await request('/oauth/userinfo',undefined,initial.access_token)).json()).toEqual(identity);
  const form={grant_type:'refresh_token',refresh_token:initial.refresh_token,client_id:'oidc-integration'};
  const concurrent=await Promise.all([request('/oauth/token',form),request('/oauth/token',form)]);
  expect(concurrent.map(r=>r.status).sort()).toEqual([200,400]);
  const refreshed=await concurrent.find(r=>r.status===200)!.json() as any;
  expect((await request('/oauth/userinfo',undefined,initial.access_token)).status).toBe(401);
  expect(await (await request('/oauth/userinfo',undefined,refreshed.access_token)).json()).toEqual(identity);
  await sql`UPDATE mcp_tokens SET revoked_at=now() WHERE token_hash=${await sha256Hex(refreshed.access_token)}`;
  expect((await request('/oauth/userinfo',undefined,refreshed.access_token)).status).toBe(401);
 });

 it("a grant to all workspaces follows workspaces created later and live member access",async()=>{
  await sql`UPDATE workspaces SET archived_at=NULL WHERE org_id=${org}`;
  await sql`INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) VALUES(${org},${a},${member},'read') ON CONFLICT DO NOTHING`;
  const auth=(bearer:string)=>authenticateBearer(sql,new Request("https://mcp.test/mcp",{headers:{authorization:`Bearer ${bearer}`}}),{MCP_ISSUER:"https://mcp.test"});
  await sql`INSERT INTO mcp_tokens(workspace_id,workspace_ids,all_workspaces,org_id,user_id,token_hash) VALUES(${a},${[a]}::uuid[],true,${org},${owner},${await sha256Hex('all-owner')}),(${a},${[a]}::uuid[],true,${org},${member},${await sha256Hex('all-member')}),(${a},${[a]}::uuid[],false,${org},${owner},${await sha256Hex('exact-owner')})`;
  expect((await auth('all-owner'))?.workspaces?.map(w=>w.id).sort()).toEqual([org,a,b].sort());
  const [c]=(await sql`INSERT INTO workspaces(org_id,name) VALUES(${org},'Client C') RETURNING id`).map((r:any)=>r.id);
  expect((await auth('all-owner'))?.workspaces?.map(w=>w.id).sort()).toEqual([org,a,b,c].sort());
  expect((await auth('exact-owner'))?.workspaces?.map(w=>w.id)).toEqual([a]);
  expect((await auth('all-member'))?.workspaces?.map(w=>w.id)).toEqual([a]);
  await sql`INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) VALUES(${org},${c},${member},'write')`;
  expect((await auth('all-member'))?.workspaces?.map(w=>w.id).sort()).toEqual([a,c].sort());
  await sql`DELETE FROM workspace_memberships WHERE user_id=${member}`;expect(await auth('all-member')).toBeNull();
  await sql`UPDATE workspaces SET archived_at=now() WHERE id=${c}`;expect((await auth('all-owner'))?.workspaces?.map(w=>w.id).sort()).toEqual([org,a,b].sort());
 });
});
