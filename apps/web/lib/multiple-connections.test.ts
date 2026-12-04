import {describe,it,expect,beforeAll,afterAll} from "vitest";
import {Client} from "pg";
import {randomUUID} from "node:crypto";
const url=process.env.DATABASE_URL_TEST;
const platforms=['google_ads','meta_ads','tiktok_ads','bing_ads','pinterest_ads','snapchat_ads','linkedin_ads','reddit_ads','ga4','search_console','rtb_house','amazon_ads','apple_ads','x_ads'];
describe.skipIf(!url || !['127.0.0.1','localhost'].includes(new URL(url).hostname))('independent source authorizations on PostgreSQL',()=>{
 const c=new Client({connectionString:url});
 beforeAll(async()=>{await c.connect();});afterAll(async()=>{await c.end();});
 const save=async(org:string,platform:string,accounts:string[],id:string|null=null,token='fixture')=>(await c.query("SELECT ad_save_connection($1,$2,$3,$4,$5,$6,'active',NULL) id",[org,platform,id,token,token+'-refresh',JSON.stringify({available:accounts.map(id=>({id,label:id}))})])).rows[0].id as string;
 it.each(platforms)('%s: add, route, reconnect and remove without changing the other grant',async platform=>{
  await c.query('BEGIN');try{
   const org=randomUUID();await c.query("INSERT INTO orgs(id,name,plan) VALUES($1,'Fixture','enterprise')",[org]);
   const a=await save(org,platform,['A','shared'],null,'token-a');
   const b=await save(org,platform,['B','shared'],null,'token-b');
   expect(a).not.toBe(b);
   await c.query('SELECT ad_select_accounts($1,$2,$3,30)',[org,platform,JSON.stringify(['A','B','shared'])]);
   const before=(await c.query('SELECT id,account_ids,encrypted_access_token FROM ad_connections WHERE org_id=$1 ORDER BY id',[org])).rows;
   expect(before.find(r=>r.id===a).account_ids).toContain('A');expect(before.find(r=>r.id===b).account_ids).toContain('B');
   expect(before.flatMap(r=>r.account_ids).filter(id=>id==='shared')).toHaveLength(1);
   await save(org,platform,['A2','shared'],a,'token-a2');
   const unchanged=(await c.query('SELECT id,account_ids,encrypted_access_token FROM ad_connections WHERE id=$1',[b])).rows[0];
   expect(unchanged).toEqual(before.find(r=>r.id===b));
   expect((await c.query('SELECT account_ids FROM ad_connections WHERE id=$1',[a])).rows[0].account_ids).not.toContain('A');
   await c.query('DELETE FROM ad_connections WHERE id=$1',[a]);
   expect((await c.query('SELECT account_id FROM workspace_accounts WHERE org_id=$1',[org])).rows.map(r=>r.account_id)).toContain('B');
   expect((await c.query('SELECT encrypted_access_token FROM ad_connections WHERE id=$1',[b])).rows[0].encrypted_access_token).toBe('token-b');
  }finally{await c.query('ROLLBACK');}
 });
 it('preserves workspace assignment when a duplicated account changes its credential route',async()=>{
  await c.query('BEGIN');try{
   const org=randomUUID(),workspace=randomUUID();await c.query("INSERT INTO orgs(id,name,plan) VALUES($1,'Fixture','enterprise')",[org]);
   await c.query("INSERT INTO workspaces(id,org_id,name) VALUES($1,$2,'Client')",[workspace,org]);
   const a=await save(org,'google_ads',['A']);const b=await save(org,'google_ads',['A']);
   await c.query("SELECT ad_select_accounts($1,'google_ads','[\"A\"]',30)",[org]);
   await c.query('UPDATE workspace_accounts SET workspace_id=$1 WHERE org_id=$2',[workspace,org]);
   await c.query("UPDATE ad_connections SET status='expired' WHERE id=$1",[a]);
   await c.query("SELECT ad_select_accounts($1,'google_ads','[\"A\"]',30)",[org]);
   expect((await c.query('SELECT workspace_id FROM workspace_accounts WHERE org_id=$1',[org])).rows[0].workspace_id).toBe(workspace);
   expect((await c.query('SELECT account_ids FROM ad_connections WHERE id=$1',[b])).rows[0].account_ids).toEqual(['A']);
  }finally{await c.query('ROLLBACK');}
 });
 it('rejects foreign reconnect targets and unknown accounts, and selects past the old plan cap',async()=>{
  await c.query('BEGIN');try{
   const org=randomUUID(),other=randomUUID();await c.query("INSERT INTO orgs(id,name,plan) VALUES($1,'Fixture','free'),($2,'Foreign','enterprise')",[org,other]);
   const id=await save(other,'google_ads',['X']);await save(org,'google_ads',['A','B']);
   for(const work of [()=>save(org,'google_ads',['X'],id),()=>c.query("SELECT ad_select_accounts($1,'google_ads','[\"X\"]',99)",[org])]){
    await c.query('SAVEPOINT refusal');await expect(work()).rejects.toThrow();await c.query('ROLLBACK TO SAVEPOINT refusal');
   }
   expect((await c.query('SELECT account_ids FROM ad_connections WHERE org_id=$1',[org])).rows[0].account_ids).toEqual([]);
   await c.query("SELECT ad_select_accounts($1,'google_ads','[\"A\",\"B\"]',NULL)",[org]);
   expect((await c.query('SELECT account_ids FROM ad_connections WHERE org_id=$1',[org])).rows[0].account_ids.sort()).toEqual(['A','B']);
  }finally{await c.query('ROLLBACK');}
 });
 it('serializes simultaneous first-account additions against the shared free-plan cap',async()=>{
  const org=randomUUID();
  const peers=[new Client({connectionString:url}),new Client({connectionString:url})];
  await Promise.all(peers.map(peer=>peer.connect()));
  try {
   await c.query("INSERT INTO orgs(id,name,plan) VALUES($1,'Concurrent fixture','free')",[org]);
   const a=await save(org,'google_ads',['A']),b=await save(org,'meta_ads',['B']);
   const outcomes=await Promise.all(peers.map((peer,i)=>peer.query("SELECT ad_auto_select_account($1,$2,$3,$4) id",[org,i?'meta_ads':'google_ads',i?b:a,i?'B':'A'])));
   expect(outcomes.map(r=>r.rows[0].id).filter(Boolean)).toHaveLength(1);
   expect((await c.query('SELECT sum(jsonb_array_length(account_ids))::int n FROM ad_connections WHERE org_id=$1',[org])).rows[0].n).toBe(1);
  } finally { await c.query('DELETE FROM orgs WHERE id=$1',[org]);await Promise.all(peers.map(peer=>peer.end())); }
 });

});
