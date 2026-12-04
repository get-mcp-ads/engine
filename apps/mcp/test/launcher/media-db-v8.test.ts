import { beforeAll,afterAll,afterEach,describe,it,expect,vi } from 'vitest';
import { sqlClient } from '../sql-client';
import type { Sql } from '../../src/db';
import { prepareUpload,handleUpload } from '../../src/launcher/upload';
import { reserveLaunch,scheduleLaunch,cancelLaunch,settleRun } from '../../src/launcher/jobs';
import { MEDIA_PART_BYTES } from '@get-mcp-ads/db/launcher';
import { COMPOSIO_DRIVE_SCOPE, composioUserId } from '@get-mcp-ads/db/composio';
import { importSelection,importOne,importView,purgeMedia,restoreMedia,mediaRecord } from '../../src/launcher/media-store';
import { cancelImport } from '../../src/launcher/media-control';
import { clientSettings,saveSettings } from '../../src/launcher/settings';
import { freezeMedia,hydrateStep } from '../../src/launcher/frozen-media';
import { encryptToken } from '../../src/crypto';
import { cloudToken } from '../../src/launcher/cloud';
import { launcherOwner } from '../../src/launcher/access';
import { costAdmission } from '../../src/launcher/cost-control';
import { purgeReleasedMedia,consumersReleased } from '../../src/launcher/media-lifecycle';
import { launchStore,hashPlan } from '../../src/launcher/store';
import { launchMediaLinks,handleLaunchMedia } from '../../src/launcher/media-http';
import { metaPlan,png } from './fixtures';
import { preparePicker,pickerView,handlePicker } from '../../src/launcher/media-picker';
import type { Env,BoundAccount } from '../../src/types';
const url=process.env.LAUNCHER_DATABASE_URL_TEST;
if(url&&!/^postgres(?:ql)?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\w+_test$/.test(url))throw new Error('Dedicated local test database required.');
const db=url?sqlClient(url):null,sql=db?.sql as unknown as Sql;
const owner:BoundAccount={orgId:crypto.randomUUID(),clerkUserId:'v8-'+crypto.randomUUID(),plan:'pro',orgCreatedAt:'2026-01-01',dev:false};
const objects=new Map<string,Uint8Array>();
const uploads=new Map<string,any>();
const bucket={
  async createMultipartUpload(key:string){const parts:Uint8Array[]=[];const session={uploadId:crypto.randomUUID(),async uploadPart(n:number,bytes:Uint8Array){parts[n-1]=bytes.slice();return {partNumber:n,etag:'e'+n};},async complete(){objects.set(key,Buffer.concat(parts));return {};},async abort(){}};uploads.set(session.uploadId,session);return session;},
  resumeMultipartUpload(_key:string,id:string){return uploads.get(id);},
  async get(key:string,options?:{range:{offset:number;length:number}}){const bytes=objects.get(key);if(!bytes)return null;const part=options?.range?bytes.slice(options.range.offset,options.range.offset+options.range.length):bytes;return {size:bytes.length,body:new ReadableStream({start(c){c.enqueue(part);c.close();}}),arrayBuffer:async()=>Uint8Array.from(part).buffer};},
  async head(key:string){const b=objects.get(key);return b?{size:b.length}:null;},async delete(key:string){objects.delete(key);},
} as unknown as R2Bucket;
const env:Env={TOKEN_ENCRYPTION_KEY:'b'.repeat(64),MCP_PUBLIC_URL:'https://mcp.example',COMPOSIO_API_KEY:'key',COMPOSIO_DRIVE_AUTH_CONFIG_ID:'ac_drive',LAUNCHER_MEDIA:bucket,LAUNCHER_QUEUE:{send:vi.fn(async()=>{})} as unknown as Queue};
let connection:string;
const drive=(handler:(input:string,init?:RequestInit)=>Promise<Response>)=>{
  const files=new Map<string,Response>();
  return vi.fn(async(input:string,init?:RequestInit)=>{
    const target=String(input);
    if(target.startsWith('https://files.r2.cloudflarestorage.com/')){const r=files.get(target)!;files.delete(target);return r;}
    if(target!=='https://backend.composio.dev/api/v3.1/tools/execute/proxy')return handler(target,init);
    const body=JSON.parse(String(init!.body)),u=new URL('https://www.googleapis.com/drive/v3'+body.endpoint),headers:Record<string,string>={};
    for(const p of body.parameters as {name:string;value:string;type:string}[]){if(p.type==='query')u.searchParams.append(p.name,p.value);else headers[p.name]=p.value;}
    const r=await handler(u.toString(),{headers});
    if(u.searchParams.get('alt')==='media'){const key='https://files.r2.cloudflarestorage.com/'+crypto.randomUUID();files.set(key,r);return Response.json({status:200,data:{},binary_data:{url:key}});}
    return Response.json({status:r.status,data:await r.json()});
  });
};
afterEach(()=>{vi.unstubAllGlobals();});
describe.skipIf(!db)('V8 actual SQL, mocked cloud and object storage integration',()=>{
  beforeAll(async()=>{
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${owner.orgId},'Disposable V8 pipeline','pro')`;
    const [user]=await sql`INSERT INTO users(clerk_user_id) VALUES(${owner.clerkUserId}) RETURNING id`;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${owner.orgId},${user.id},'owner')`;
    const credentials=await encryptToken(JSON.stringify({composio_user_id:composioUserId(owner.orgId,owner.orgId),connected_account_id:'ca_drive'}),env.TOKEN_ENCRYPTION_KEY!);
    const [c]=await sql`INSERT INTO launcher_connections(org_id,provider,label,encrypted_credentials,scopes,connected_by) VALUES(${owner.orgId},'google_drive','Fixture',${credentials},${JSON.stringify([COMPOSIO_DRIVE_SCOPE])}::jsonb,${user.id}) RETURNING id`;connection=c.id;
  });
  afterAll(async()=>{await sql`DELETE FROM orgs WHERE id=${owner.orgId}`;await sql`DELETE FROM users WHERE clerk_user_id=${owner.clerkUserId}`;await db!.close();});
  it('imports, freezes bytes outside SQL, hydrates only the needed step, scopes preview and purges',async()=>{
    const original=Buffer.from(png,'base64');
    vi.stubGlobal('fetch',drive(async(input:string)=>String(input).includes('alt=media')?new Response(original):Response.json({id:'image1',name:'hero.png',mimeType:'image/png',size:String(original.length),version:'1',capabilities:{canDownload:true}})));
    const source={provider:'google_drive' as const,connectionId:connection,fileId:'image1',version:'1'};
    const request=crypto.randomUUID();
    const batch=await importSelection(sql,env,owner,request,[source]);
    const again=await importSelection(sql,env,owner,request,[source]);expect(again.import.id).toBe(batch.import.id);
    const id=batch.files[0].id;
    await importOne(sql,env,id);await importOne(sql,env,id);
    const ready=await importView(sql,owner,batch.import.id);expect(ready.files[0].state).toBe('ready');
    const plan=metaPlan();plan.assets=[{id:'hero',name:'hero.png',mimeType:'image/png',mediaId:id}];
    const frozen=await freezeMedia(plan,sql,env,owner,request);expect(frozen.assets[0].bytesBase64).toBeUndefined();expect(frozen.assets[0].frozen?.sha256).toHaveLength(64);
    const store=launchStore(sql,owner),launch=await store.create(crypto.randomUUID(),await hashPlan(frozen),frozen);
    const [row]=await sql`SELECT plan FROM campaign_launches WHERE id=${launch.id}`;expect(JSON.stringify(row.plan)).not.toContain(png);
    const hydrated=await hydrateStep(frozen,frozen.targets[0].steps[0],sql,env,owner);expect(hydrated.assets[0].bytesBase64).toBe(png);
    expect((await hydrateStep(frozen,frozen.targets[0].steps[1],sql,env,owner)).assets[0].bytesBase64).toBeUndefined();
    await expect(freezeMedia(plan,sql,env,{...owner,clerkUserId:'other'},request)).rejects.toThrow('not available');
    const link=(await launchMediaLinks(launch,owner,env))[0].url;
    const response=await handleLaunchMedia(new Request(link,{headers:{range:'bytes=-8'}}),new URL(link),sql,env);expect(response?.status).toBe(206);expect(Buffer.from(await response!.arrayBuffer())).toEqual(original.subarray(-8));
    await sql`UPDATE launcher_media SET expires_at=now()-interval '1 minute' WHERE id=${id}`;
    expect((await handleLaunchMedia(new Request(link),new URL(link),sql,env))?.status).toBe(404);
    await purgeMedia(sql,env);expect(objects.size).toBe(0);
    expect((await importView(sql,owner,batch.import.id)).files[0].state).toBe('purged');
  });
  it('web picker limits browsing to requested folders, admits only listed versions and resumes the same import',async()=>{
    const original=Buffer.from(png,'base64'),meta={id:'picked-image',name:'chosen.png',mimeType:'image/png',size:String(original.length),version:'1',capabilities:{canDownload:true}};
    const fetcher=vi.fn(async(input:string)=>new URL(String(input)).pathname.endsWith('/files')?Response.json({files:String(input).includes('root-folder')?[meta,{id:'child-folder',name:'Child',mimeType:'application/vnd.google-apps.folder'}]:[]}):Response.json(meta));vi.stubGlobal('fetch',drive(fetcher));
    const requestId=crypto.randomUUID(),input={requestId,folders:[{connectionId:connection,folder:'root-folder'}]};
    const opened=await preparePicker(sql,env,owner,input),again=await preparePicker(sql,env,owner,input);expect(opened.id).toBe(again.id);
    const url=new URL(opened.pickerUrl),call=async(name:string,args:any,origin=url.origin)=>handlePicker(new Request(url,{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({name,args})}),url,sql,env);
    const page=await handlePicker(new Request(url),url,sql,env);expect(page?.status).toBe(200);expect(await page!.text()).toContain('selection done');
    const listed=await (await call('list_launcher_source_files',{root:0}))!.json() as any;
    expect(listed.structuredContent.files).toHaveLength(1);expect(listed.structuredContent.folders).toBe(1);expect(fetcher.mock.calls[0][0]).toContain('root-folder');
    const outside=await call('list_launcher_source_files',{connectionId:connection,folder:'another-private-folder'});expect(outside?.status).toBe(400);
    expect((await call('list_launcher_source_files',{root:0},'https://other.example'))?.status).toBe(403);
    const file=listed.structuredContent.files[0].source;
    expect((await call('import_launcher_media',{files:[{...file,fileId:'not-listed'}]}))?.status).toBe(400);
    expect((await call('meta_create_ad',{confirm:true}))?.status).toBe(400);
    const imported=await (await call('import_launcher_media',{files:[file]}))!.json() as any;
    const repeated=await (await call('import_launcher_media',{files:[file]}))!.json() as any;
    expect(imported.structuredContent.import.id).toBe(repeated.structuredContent.import.id);
    const saved=await pickerView(sql,owner,opened.id);expect(saved).toMatchObject({import:{id:imported.structuredContent.import.id}});
    const refreshed=await handlePicker(new Request(url),url,sql,env);expect(await refreshed!.text()).toContain(imported.structuredContent.import.id);
    await expect(pickerView(sql,{...owner,clerkUserId:'someone-else'},opened.id)).rejects.toThrow('unavailable');
    await expect(preparePicker(sql,env,owner,{...input,folders:[{connectionId:connection,folder:'changed'}]})).rejects.toThrow('folders changed');
    await sql`UPDATE launcher_media_pickers SET expires_at=now()-interval '1 second' WHERE id=${opened.id}`;
    expect((await call('list_launcher_source_files',{root:0}))?.status).toBe(400);
  });
  it('reserves monthly bytes atomically across simultaneous requests and rejects same-ID changes',async()=>{
    const org=crypto.randomUUID();await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Disposable quota race','pro')`;
    const period='2026-09-01T00:00:00Z';
    const reserve=async(request:string,hash='hash')=>{
      const files=[{id:crypto.randomUUID(),name:'x.png',mimeType:'image/png',byteLength:80,source:{provider:'direct'}}];
      return sql`SELECT launcher_reserve_import(${crypto.randomUUID()},${org},'fixture',${request},${hash},${period},80,100,100000,${JSON.stringify(files)}::jsonb) AS id`;
    };
    try{
      const requests=[crypto.randomUUID(),crypto.randomUUID()];const results=await Promise.allSettled(requests.map(r=>reserve(r)));expect(results.filter(x=>x.status==='fulfilled')).toHaveLength(1);
      const winner=requests[results.findIndex(x=>x.status==='fulfilled')];await expect(reserve(winner,'different')).rejects.toThrow('CONFLICT');
      const [[a],[b]]=await Promise.all([reserve(winner),reserve(winner)]);expect(a.id).toBe(b.id);
    }finally{await sql`DELETE FROM orgs WHERE id=${org}`;}
  });

  it('resumes a multipart upload, refuses changed bytes and missing parts, and rejects expired links',async()=>{
    const bytes=Buffer.alloc(MEDIA_PART_BYTES+200,0);Buffer.from(png,'base64').copy(bytes);
    const created=await prepareUpload(sql,env,owner,crypto.randomUUID(),[{name:'resume.png',mimeType:'image/png',byteLength:bytes.length}]);
    const view=await importView(sql,owner,created.importId),id=view.files[0].id;
    const request=async(action:string,body?:Uint8Array,part?:number)=>{const url=new URL(created.uploadUrl);url.searchParams.set('id',id);url.searchParams.set('action',action);if(part)url.searchParams.set('part',String(part));return handleUpload(new Request(url,{method:body?'PUT':'POST',body:body as BodyInit|undefined,headers:body?{'content-length':String(body.length)}:{}}),url,sql,env);};
    expect((await request('start'))?.status).toBe(200);
    expect((await request('part',bytes.subarray(0,MEDIA_PART_BYTES),1))?.status).toBe(200);
    const listing=await handleUpload(new Request(created.uploadUrl,{headers:{accept:'application/json'}}),new URL(created.uploadUrl),sql,env);
    expect(listing?.headers.get('content-type')).toContain('application/json');
    expect(await listing?.json()).toMatchObject({importId:created.importId,partBytes:MEDIA_PART_BYTES,files:[{id,name:'resume.png',state:'uploading',byteLength:bytes.length,partCount:2,uploadedParts:[1]}]});
    expect((await handleUpload(new Request(created.uploadUrl),new URL(created.uploadUrl),sql,env))?.headers.get('content-type')).toContain('text/html');
    const foreign=new URL(created.uploadUrl);foreign.searchParams.set('id',id);foreign.searchParams.set('action','start');
    expect((await handleUpload(new Request(foreign,{method:'POST',headers:{origin:'https://evil.example'}}),foreign,sql,env))?.status).toBe(403);
    expect((await request('finish'))?.status).toBe(409);
    expect((await request('start'))?.status).toBe(200);
    expect(await (await request('part',bytes.subarray(0,MEDIA_PART_BYTES),1))?.json()).toMatchObject({alreadyUploaded:true});
    const changed=Buffer.from(bytes.subarray(0,MEDIA_PART_BYTES));changed[90]=1;
    expect((await request('part',changed,1))?.status).toBe(409);
    expect((await request('part',bytes.subarray(MEDIA_PART_BYTES),2))?.status).toBe(200);
    expect(await (await request('finish'))?.json()).toMatchObject({ready:true,mediaId:id});
    expect((await importView(sql,owner,created.importId)).files[0].sha256).toHaveLength(64);
    expect(await (await request('finish'))?.json()).toMatchObject({ready:true});
    await sql`UPDATE launcher_media SET expires_at=now()-interval '1 minute' WHERE id=${id}`;
    expect((await request('start'))?.status).toBe(410);
  });
  it('reserves quota and approval atomically and enforces the workspace execution slot',async()=>{
    const store=launchStore(sql,owner),plan=metaPlan();
    const launch=await store.create(crypto.randomUUID(),await hashPlan(plan),plan);
    await expect(scheduleLaunch(sql,env,owner,launch)).rejects.toThrow('approve');
    await expect(reserveLaunch(sql,env,owner,{...launch,revision:9})).rejects.toThrow('REVISION');
    expect((await store.read(launch.id)).approvedAt).toBeNull();
    await expect(sql`SELECT launcher_approve_run(${launch.id},${owner.orgId},${owner.clerkUserId},${launch.revision},${launch.hash},now(),1,0)`).rejects.toThrow('MONTHLY_AD_LIMIT');
    expect((await store.read(launch.id)).approvedAt).toBeNull();
    await Promise.all([reserveLaunch(sql,env,owner,launch),reserveLaunch(sql,env,owner,launch)]);
    expect((await store.read(launch.id)).approvedAt).not.toBeNull();
    const [{n}]=await sql`SELECT count(*)::int AS n FROM launcher_runs WHERE launch_id=${launch.id}`;expect(n).toBe(1);
    const lease=crypto.randomUUID();
    const results=await Promise.all([sql`SELECT launcher_claim_run(${launch.id},${lease},1) AS ok`,sql`SELECT launcher_claim_run(${launch.id},${crypto.randomUUID()},1) AS ok`]);
    expect(results.filter(r=>r[0].ok)).toHaveLength(1);
  });
  it('does not claim a throttled checkpoint before its persisted reset, even from another worker',async()=>{
    const store=launchStore(sql,owner),plan=metaPlan();
    const launch=await store.approve(await store.create(crypto.randomUUID(),await hashPlan(plan),plan));
    const attempt=crypto.randomUUID();
    const actual='meta/'+plan.targets[0].steps[0].id;
    expect(await store.claim(launch,actual,attempt)).toBe(true);
    await store.finish(launch,actual,attempt,{status:'waiting',retryAt:new Date(Date.now()+60000).toISOString()});
    expect(await store.claim(launch,actual,crypto.randomUUID())).toBe(false);
    await sql`UPDATE campaign_launches SET steps=jsonb_set(steps,ARRAY[${actual},'retryAt'],to_jsonb((now()-interval '1 second')::text)) WHERE id=${launch.id}`;
    const results=await Promise.all([store.claim(launch,actual,crypto.randomUUID()),store.claim(launch,actual,crypto.randomUUID())]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('restores identical expired bytes without replaying successful or uncertain writes',async()=>{
    const original=Buffer.from(png,'base64');
    vi.stubGlobal('fetch',drive(async(input:string)=>String(input).includes('alt=media')?new Response(original):Response.json({id:'restore-image',name:'hero.png',mimeType:'image/png',size:String(original.length),version:'1'})));
    const source={provider:'google_drive' as const,connectionId:connection,fileId:'restore-image',version:'1'};
    const first=await importSelection(sql,env,owner,crypto.randomUUID(),[source]);await importOne(sql,env,first.files[0].id);
    const plan=metaPlan();plan.assets=[{id:'hero',name:'hero.png',mimeType:'image/png',mediaId:first.files[0].id}];
    const frozen=await freezeMedia(plan,sql,env,owner,crypto.randomUUID());
    const store=launchStore(sql,owner),launch=await store.create(crypto.randomUUID(),await hashPlan(frozen),frozen);
    await store.approve(launch);
    const checkpoints={'meta/image':{status:'blocked',retryableMedia:true},'meta/campaign':{status:'succeeded',result:{id:'existing-campaign'}},'meta/group':{status:'unknown',error:'Lost POST response'},'meta/creative':{status:'blocked',error:'Permission missing'}};
    await sql`UPDATE campaign_launches SET steps=${JSON.stringify(checkpoints)}::jsonb WHERE id=${launch.id}`;
    await sql`UPDATE launcher_media SET expires_at=now()-interval '1 minute' WHERE id=${first.files[0].id}`;
    await purgeMedia(sql,env);
    const replacement=await importSelection(sql,env,owner,crypto.randomUUID(),[source]);await importOne(sql,env,replacement.files[0].id);
    await restoreMedia(sql,owner,first.files[0].id,replacement.files[0].id);
    const resumed=await store.read(launch.id);
    expect(resumed.hash).toBe(launch.hash);expect(resumed.approvedAt).not.toBeNull();
    expect(resumed.steps).toEqual({...checkpoints,'meta/image':{status:'pending'}});
    expect((await mediaRecord(sql,owner,first.files[0].id)).state).toBe('ready');
    await sql`UPDATE launcher_media SET sha256=${'0'.repeat(64)} WHERE id=${replacement.files[0].id}`;
    await expect(restoreMedia(sql,owner,first.files[0].id,replacement.files[0].id)).rejects.toThrow('exact approved bytes');
    await expect(restoreMedia(sql,{...owner,clerkUserId:'other'},first.files[0].id,replacement.files[0].id)).rejects.toThrow('not available');
  });

  it('cancellation racing the cloud response stops the copy and cannot resurrect the import',async()=>{
    const original=Buffer.from(png,'base64');let id='';
    vi.stubGlobal('fetch',drive(async(input:string)=>{
      if(String(input).includes('alt=media')){await cancelImport(sql,owner,id);return new Response(original);}
      return Response.json({id:'cancel-image',name:'hero.png',mimeType:'image/png',size:String(original.length),version:'1'});
    }));
    const batch=await importSelection(sql,env,owner,crypto.randomUUID(),[{provider:'google_drive',connectionId:connection,fileId:'cancel-image',version:'1'}]);id=batch.import.id;
    await importOne(sql,env,batch.files[0].id);
    const cancelled=await importView(sql,owner,id);
    expect(cancelled.import.state).toBe('cancelled');expect(cancelled.files[0].state).toBe('cancelled');expect(Number(cancelled.import.reserved_bytes)).toBe(0);
    await importOne(sql,env,batch.files[0].id);expect((await importView(sql,owner,id)).files[0].state).toBe('cancelled');
  });

  it('shared client conventions require role and exact revision, and cannot persist budgets or schedules',async()=>{
    expect(clientSettings.safeParse({countries:['FR'],dailyBudget:20}).success).toBe(false);
    expect(clientSettings.safeParse({countries:['FR'],startDate:'2027-01-01'}).success).toBe(false);
    await sql`UPDATE memberships SET role='member' WHERE org_id=${owner.orgId}`;
    await expect(saveSettings(sql,owner,'test-client',0,{countries:['FR']})).rejects.toThrow('owner or administrator');
    await sql`UPDATE memberships SET role='owner' WHERE org_id=${owner.orgId}`;
    await saveSettings(sql,owner,'test-client',0,{countries:['FR'],languages:['fr']});
    const updates=await Promise.allSettled([saveSettings(sql,owner,'test-client',1,{countries:['FR'],note:'first'}),saveSettings(sql,owner,'test-client',1,{countries:['FR'],note:'second'})]);
    expect(updates.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    expect(updates.filter(r=>r.status==='rejected')).toHaveLength(1);
  });

  it('admits all chat files before downloading originals, and repeats preparation without duplicate copies',async()=>{
    const bytes=Buffer.from(png,'base64'),fetcher=vi.fn(async(_input:string,init?:RequestInit)=>init?.method==='HEAD'?new Response(null,{headers:{'content-length':String(bytes.length)}}):new Response(bytes));
    vi.stubGlobal('fetch',fetcher);
    const plan=metaPlan();plan.assets=[{id:'hero',name:'chat.png',mimeType:'image/png',url:'https://files.oaiusercontent.com/chat.png'}];
    await expect(freezeMedia(plan,sql,{...env,LAUNCHER_STORAGE_LIMIT_BYTES:'1'},owner,crypto.randomUUID())).rejects.toThrow('MEDIA_CAPACITY_PENDING');
    expect(fetcher.mock.calls.every(c=>c[1]?.method==='HEAD')).toBe(true);
    const request=crypto.randomUUID(),frozen=await freezeMedia(plan,sql,env,owner,request);
    const repeated=await freezeMedia(plan,sql,env,owner,request);
    expect(repeated.assets).toEqual(frozen.assets);
    expect(fetcher.mock.calls.filter(c=>c[1]?.method!=='HEAD')).toHaveLength(1);
    const imports=await sql`SELECT count(DISTINCT import_id)::int AS n FROM launcher_media WHERE id=${frozen.assets[0].mediaId!}`;
    expect(imports[0].n).toBe(1);
    await expect(freezeMedia({...plan,assets:[{...plan.assets[0],url:'https://files.oaiusercontent.com/changed.png'}]},sql,env,owner,request)).rejects.toThrow('selection changed');
  });

  it('rejects unbounded chat downloads and oversize binary arguments before transfer',async()=>{
    const fetcher=vi.fn(async()=>new Response(null));vi.stubGlobal('fetch',fetcher);
    const plan=metaPlan();plan.assets=[{id:'hero',name:'chat.png',mimeType:'image/png',url:'https://files.oaiusercontent.com/chat.png'}];
    await expect(freezeMedia(plan,sql,env,owner,crypto.randomUUID())).rejects.toThrow('prepare_launcher_upload');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const upload=await prepareUpload(sql,env,owner,crypto.randomUUID(),[{name:'big.png',mimeType:'image/png',byteLength:6*1024*1024}]);
    const files=await importView(sql,owner,upload.importId);
    await sql`UPDATE launcher_media SET state='ready',sha256=${'a'.repeat(64)} WHERE id=${files.files[0].id}`;
    plan.assets=[{id:'hero',name:'big.png',mimeType:'image/png',mediaId:files.files[0].id}];
    await expect(freezeMedia(plan,sql,env,owner,crypto.randomUUID())).rejects.toThrow('native binary upload');
  });

  it('isolates source tokens, imports, proposals and signed transfers between workspaces in one organization',async()=>{
    const workspaceId=crypto.randomUUID();
    await sql`UPDATE orgs SET plan='enterprise' WHERE id=${owner.orgId}`;
    await sql`INSERT INTO workspaces(id,org_id,name) VALUES(${workspaceId},${owner.orgId},'Other client')`;
    const other={...owner,workspaceId,plan:'enterprise' as const},plan=metaPlan(),request=crypto.randomUUID();
    const launch=await launchStore(sql,owner).create(request,await hashPlan(plan),plan);
    await expect(launchStore(sql,other).read(launch.id)).rejects.toThrow('unavailable');
    expect(await launchStore(sql,other).list()).toEqual({launches:[],nextCursor:null});
    await expect(cloudToken(sql,env,other,connection)).rejects.toThrow('Connect');
    const upload=await prepareUpload(sql,env,owner,crypto.randomUUID(),[{name:'scoped.png',mimeType:'image/png',byteLength:100}]);
    await expect(importView(sql,other,upload.importId)).rejects.toThrow('unavailable');
    const media=(await importView(sql,owner,upload.importId)).files[0];
    await expect(mediaRecord(sql,other,media.id)).rejects.toThrow('not available');
    await sql`UPDATE memberships SET role='member' WHERE org_id=${owner.orgId}`;
    await expect(launcherOwner(sql,other,true)).rejects.toThrow('access');
    const [user]=await sql`SELECT id FROM users WHERE clerk_user_id=${owner.clerkUserId}`;
    await sql`INSERT INTO workspace_memberships(org_id,workspace_id,user_id,permission) VALUES(${owner.orgId},${owner.orgId},${user.id},'read') ON CONFLICT(workspace_id,user_id) DO UPDATE SET permission='read'`;
    await expect(launcherOwner(sql,owner,true)).rejects.toThrow('write access');
    expect((await launcherOwner(sql,owner,false)).permission).toBe('read');
    const u=new URL(upload.uploadUrl);u.searchParams.set('id',media.id);u.searchParams.set('action','start');
    expect((await handleUpload(new Request(u,{method:'POST'}),u,sql,env))?.status).not.toBe(200);
    await sql`UPDATE memberships SET role='owner' WHERE org_id=${owner.orgId}`;
    await sql`UPDATE orgs SET plan='pro' WHERE id=${owner.orgId}`;
  });

  it('cancels pending ad work but retains confirmed and uncertain quota and receipts',async()=>{
    const plan=metaPlan(),ad=plan.targets[0].steps.find(s=>s.tool==='meta_create_ad')!;
    plan.targets[0].steps.push({...ad,id:'uncertain-ad'},{...ad,id:'pending-ad'});
    const store=launchStore(sql,owner),launch=await store.create(crypto.randomUUID(),await hashPlan(plan),plan);
    await reserveLaunch(sql,env,owner,launch);
    const approved=await store.read(launch.id);
    await store.claim(approved,'meta/'+ad.id,'one');await store.finish(approved,'meta/'+ad.id,'one',{status:'succeeded',result:{id:'saved-ad'}});
    await store.claim(approved,'meta/uncertain-ad','two');await store.finish(approved,'meta/uncertain-ad','two',{status:'unknown',error:'Lost receipt'});
    await settleRun(sql,owner,launch.id);
    const cancelled=await cancelLaunch(sql,owner,approved);
    expect(cancelled.cancelledAt).toBeTruthy();expect(cancelled.steps['meta/'+ad.id].result).toEqual({id:'saved-ad'});
    const [run]=await sql`SELECT state,reserved_ads,confirmed_ads FROM launcher_runs WHERE launch_id=${launch.id}`;
    expect(run).toMatchObject({state:'cancelled',reserved_ads:1,confirmed_ads:1});
    expect(await store.claim(cancelled,'meta/pending-ad','three')).toBe(false);
    await expect(scheduleLaunch(sql,env,owner,cancelled)).rejects.toThrow('LAUNCH_REVISION_CHANGED');
  });

  it('atomically limits shared source capacity without consuming any budget on rejected admission',async()=>{
    const key='fixture-'+crypto.randomUUID(),other=key+'-other';
    try{
      const results=await Promise.allSettled([1,2].map(()=>costAdmission(sql,[{key,seconds:60,units:80,limit:100},{key:other,seconds:60,units:1,limit:10}])));
      expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
      const rows=await sql`SELECT key,units::int FROM launcher_cost_windows WHERE key IN (${key},${other}) ORDER BY key`;
      expect(rows.map(r=>r.units)).toEqual([80,1]);
      await expect(costAdmission(sql,[{key,seconds:60,units:21,limit:100}])).rejects.toMatchObject({code:'MEDIA_CAPACITY_PENDING',retryAfter:60});
    }finally{await sql`DELETE FROM launcher_cost_windows WHERE key IN (${key},${other})`;}
  });

  it('counts partially received cloud bytes, releases unused reservation on cancel, and measures retries separately',async()=>{
    vi.stubGlobal('fetch',drive(async(input:string)=>{
      if(!String(input).includes('alt=media'))return Response.json({id:'partial',name:'partial.png',mimeType:'image/png',size:'1000',version:'1'});
      let reads=0;return new Response(new ReadableStream({pull(c){if(reads++===0)c.enqueue(Buffer.from(png,'base64'));else c.error(new TypeError('Interrupted download'));}}));
    }));
    const batch=await importSelection(sql,env,owner,crypto.randomUUID(),[{provider:'google_drive',connectionId:connection,fileId:'partial',version:'1'}]);
    const id=batch.files[0].id,size=Buffer.from(png,'base64').length;
    await importOne(sql,env,id);await importOne(sql,env,id);
    const [early]=await sql`SELECT attempts,transport_bytes::int FROM launcher_media WHERE id=${id}`;
    expect(early).toEqual({attempts:1,transport_bytes:size});
    await sql`UPDATE launcher_media SET lease_until=now()-interval '1 second' WHERE id=${id}`;
    await importOne(sql,env,id);
    const [file]=await sql`SELECT received_bytes::int,transport_bytes::int,uploaded_bytes::int FROM launcher_media WHERE id=${id}`;
    expect(file).toEqual({received_bytes:size,transport_bytes:2*size,uploaded_bytes:0});
    await cancelImport(sql,owner,batch.import.id);
    const cancelled=await importView(sql,owner,batch.import.id);
    expect(Number(cancelled.import.consumed_bytes)).toBe(size);expect(Number(cancelled.import.reserved_bytes)).toBe(0);
  });

  it('accounts for a partial direct-upload part before reporting a network failure',async()=>{
    const created=await prepareUpload(sql,env,owner,crypto.randomUUID(),[{name:'partial-upload.png',mimeType:'image/png',byteLength:1000}]);
    const id=(await importView(sql,owner,created.importId)).files[0].id,u=new URL(created.uploadUrl);
    u.searchParams.set('id',id);u.searchParams.set('action','start');
    expect((await handleUpload(new Request(u,{method:'POST'}),u,sql,env))?.status).toBe(200);
    u.searchParams.set('action','part');u.searchParams.set('part','1');
    const response=await handleUpload(new Request(u,{method:'PUT',body:Buffer.from(png,'base64'),headers:{'content-length':'1000'}}),u,sql,env);
    expect(response?.status).toBe(400);
    await cancelImport(sql,owner,created.importId);
    const [file]=await sql`SELECT received_bytes::int,uploaded_bytes::int FROM launcher_media WHERE id=${id}`;
    expect(file).toEqual({received_bytes:Buffer.from(png,'base64').length,uploaded_bytes:0});
  });

  it('purges completed native consumers early, protects other drafts and refuses a stale cleanup snapshot',async()=>{
    const plan=await freezeMedia(metaPlan(),sql,env,owner,crypto.randomUUID()),store=launchStore(sql,owner);
    const launch=await store.create(crypto.randomUUID(),await hashPlan(plan),plan),mediaId=plan.assets[0].mediaId!;
    await reserveLaunch(sql,env,owner,launch);const approved=await store.read(launch.id);
    for(const step of approved.plan.targets[0].steps){const key='meta/'+step.id;await store.claim(approved,key,key);await store.finish(approved,key,key,{status:'succeeded',result:{id:'native'}});}
    await sql`UPDATE launcher_runs SET state='complete' WHERE launch_id=${launch.id}`;
    await sql`UPDATE campaign_launches SET updated_at=now()-interval '11 minutes' WHERE id=${launch.id}`;
    await sql`UPDATE launcher_media SET created_at=now()-interval '11 minutes' WHERE id=${mediaId}`;
    const [snapshot]=await sql`SELECT id,(extract(epoch FROM updated_at)*1000)::bigint::text AS stamp FROM campaign_launches WHERE id=${launch.id}`;
    const other=await store.create(crypto.randomUUID(),await hashPlan(plan),plan);
    const [stale]=await sql`SELECT launcher_claim_media_purge(${mediaId}::uuid,${JSON.stringify([snapshot])}::jsonb) AS claimed`;
    expect(stale.claimed).toBe(false);await purgeReleasedMedia(sql,env);
    expect((await mediaRecord(sql,owner,mediaId)).state).toBe('ready');
    await sql`DELETE FROM campaign_launches WHERE id=${other.id}`;
    await purgeReleasedMedia(sql,env);
    const expired=await mediaRecord(sql,owner,mediaId);expect(expired.state).toBe('purged');expect(objects.has(expired.object_key!)).toBe(false);
    await expect(store.create(crypto.randomUUID(),await hashPlan(plan),plan)).rejects.toThrow('MEDIA_EXPIRED');
  });
  it('does not confuse URL acceptance or a pending readiness check with released media',()=>{
    const plan=metaPlan(),steps=Object.fromEntries(plan.targets[0].steps.map(s=>['meta/'+s.id,{status:'succeeded' as const}]));
    expect(consumersReleased(plan,steps,true)).toBe(true);expect(consumersReleased(plan,steps,false)).toBe(false);
    plan.targets[0].steps[3].arguments.spec={image_url:{$asset:'hero',field:'url'}};
    expect(consumersReleased(plan,steps,true)).toBe(false);
  });
});
