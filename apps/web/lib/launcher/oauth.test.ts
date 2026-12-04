import { beforeEach,afterEach,expect,it,vi } from 'vitest';
import { CLOUD_SCOPES } from '@get-mcp-ads/db/launcher';
import { decryptToken } from '@get-mcp-ads/db/crypto';
const mocks=vi.hoisted(()=>({auth:vi.fn(),workspace:vi.fn(),sql:vi.fn(),get:vi.fn(),set:vi.fn(),sameOrigin:vi.fn()}));
vi.mock('@/lib/auth',()=>({auth:mocks.auth}));
vi.mock('next/headers',()=>({cookies:async()=>({get:mocks.get,set:mocks.set})}));
vi.mock('@/lib/workspace',()=>({requireWorkspace:mocks.workspace}));
vi.mock('@/lib/data-api',()=>({dataSql:mocks.sql,sameOrigin:mocks.sameOrigin}));
import { startSource,finishSource } from './oauth';
const workspace={orgId:crypto.randomUUID(),workspaceId:crypto.randomUUID(),userId:crypto.randomUUID(),role:'owner'};
const request=(provider:string,state='valid-state')=>new Request('https://app.example.test/api/launcher-sources/'+provider+'/callback?code=fixture-code&state='+state);
beforeEach(()=>{
  vi.clearAllMocks();mocks.auth.mockResolvedValue({userId:'clerk-fixture'});mocks.workspace.mockResolvedValue(workspace);mocks.sameOrigin.mockReturnValue(true);mocks.sql.mockResolvedValue([]);mocks.get.mockReturnValue({value:'valid-state'});
  vi.stubEnv('APP_BASE_URL','https://app.example.test');vi.stubEnv('TOKEN_ENCRYPTION_KEY','1'.repeat(64));
  vi.stubEnv('LAUNCHER_FIGMA_ENABLED','true');
  for(const provider of ['GOOGLE','DROPBOX','FIGMA','FRAMEIO']){vi.stubEnv('LAUNCHER_'+provider+'_CLIENT_ID','fixture-id');vi.stubEnv('LAUNCHER_'+provider+'_CLIENT_SECRET','fixture-secret');}
  vi.stubGlobal('fetch',vi.fn());
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it.each(['', 'false', '1', 'TRUE'])('refuses new Figma consent until it is opened (%s)',async enabled=>{
  vi.stubEnv('LAUNCHER_FIGMA_ENABLED',enabled);
  const response=await startSource(new Request('https://app.example.test/api/launcher-sources/figma/start',{method:'POST'}),'figma');
  expect(response.status).toBe(503);
  expect(mocks.sql).not.toHaveBeenCalled();
  expect(mocks.set).not.toHaveBeenCalled();
});
it('starts Figma consent for any organization once it is opened',async()=>{
  mocks.workspace.mockResolvedValue({...workspace,orgId:crypto.randomUUID()});
  const response=await startSource(new Request('https://app.example.test/api/launcher-sources/figma/start',{method:'POST'}),'figma');
  expect(response.status).toBe(303);
  expect(new URL(response.headers.get('location')!).origin).toBe('https://www.figma.com');
});
it.each(['CLIENT_ID','CLIENT_SECRET'])('requires Figma %s',async part=>{
  vi.stubEnv('LAUNCHER_FIGMA_'+part,'');
  expect((await startSource(request('figma'),'figma')).status).toBe(503);
  expect(mocks.sql).not.toHaveBeenCalled();
});
it.each(['dropbox','figma'] as const)('binds %s offline consent to a workspace, PKCE and a short-lived host-only cookie',async provider=>{
  const response=await startSource(new Request('https://app.example.test/api/launcher-sources/'+provider+'/start',{method:'POST'}),provider);
  const target=new URL(response.headers.get('location')!);
  expect(target.searchParams.get('scope')).toBe(CLOUD_SCOPES[provider].join(' '));
  expect(target.searchParams.get('code_challenge_method')).toBe('S256');
  if(provider==='figma'){
    expect(target.origin+target.pathname).toBe('https://www.figma.com/oauth');
    expect(target.searchParams.has('token_access_type')).toBe(false);
    expect(target.searchParams.has('access_type')).toBe(false);
  }else expect(target.searchParams.get(provider==='dropbox'?'token_access_type':'access_type')).toBe('offline');
  expect(mocks.sql.mock.calls[0]).toContain(workspace.workspaceId);
  expect(mocks.sql.mock.calls[0][1]).not.toBe(target.searchParams.get('state'));
  expect(mocks.set).toHaveBeenCalledWith('gma_launcher_'+provider,target.searchParams.get('state'),expect.objectContaining({httpOnly:true,secure:true,maxAge:600,path:'/api/launcher-sources/'+provider}));
});
it('exchanges Figma PKCE with Basic auth and accepts its documented response without a scope field',async()=>{
  mocks.sql.mockResolvedValueOnce([{verifier:'saved-verifier'}]).mockResolvedValue([]);
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json({access_token:'figma-access',refresh_token:'figma-refresh',expires_in:7776000,user_id_string:'12345678901234567890'}))
    .mockResolvedValueOnce(Response.json({id:'12345678901234567890',email:'designer@example.test'}));
  expect((await finishSource(request('figma'),'figma')).headers.get('location')).toContain('status=connected');
  const [url,init]=vi.mocked(fetch).mock.calls[0];
  expect(url).toBe('https://api.figma.com/v1/oauth/token');
  expect(init?.headers).toEqual({'Content-Type':'application/x-www-form-urlencoded',Authorization:'Basic '+btoa('fixture-id:fixture-secret')});
  const body=init?.body as URLSearchParams;
  expect(Object.fromEntries(body)).toEqual({
    grant_type:'authorization_code',code:'fixture-code',
    redirect_uri:'https://app.example.test/api/launcher-sources/figma/callback',
    code_verifier:'saved-verifier',
  });
  expect(vi.mocked(fetch).mock.calls[1]).toEqual([
    'https://api.figma.com/v1/me',
    expect.objectContaining({method:'GET',headers:{Authorization:'Bearer figma-access'},redirect:'manual'}),
  ]);
  const insert=mocks.sql.mock.calls[1];
  expect(insert[0].join('')).toContain('launcher_connect_figma_account');
  expect(insert[3]).toBe('fixture-id');
  expect(insert[4]).toBe('12345678901234567890');
  expect(JSON.parse(insert[7])).toEqual(CLOUD_SCOPES.figma);
  const credentials=JSON.parse(decryptToken(insert[6],'1'.repeat(64)));
  expect(credentials.access_token).toBe('figma-access');
  expect(credentials.refresh_token).toBe('figma-refresh');
  expect(credentials.expires_at).toBeGreaterThan(Date.now()+7_775_900_000);
});
it('rejects explicit missing Figma read scope and non-string account identities',async()=>{
  mocks.sql.mockResolvedValue([{verifier:'saved-verifier'}]);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({access_token:'access',refresh_token:'refresh',scope:'current_user:read'}));
  expect((await finishSource(request('figma'),'figma')).headers.get('location')).toContain('permissions-required');
  expect(fetch).toHaveBeenCalledTimes(1);
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json({access_token:'access',refresh_token:'refresh'}))
    .mockResolvedValueOnce(Response.json({id:12345678901234567890,email:'designer@example.test'}));
  expect((await finishSource(request('figma'),'figma')).headers.get('location')).toContain('identity-unavailable');
  expect(mocks.sql.mock.calls.every(c=>c[0].join(' ').includes('DELETE FROM'))).toBe(true);
});
it.each(['http','network','invalid-json'])('retains the verified Figma token identity when its optional profile lookup fails (%s)',async failure=>{
  mocks.sql.mockResolvedValueOnce([{verifier:'saved-verifier'}]).mockResolvedValue([]);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({access_token:'new-access',refresh_token:'new-refresh',expires_in:3600,user_id_string:'12345678901234567890'}));
  if(failure==='network')vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Network unavailable'));
  else vi.mocked(fetch).mockResolvedValueOnce(failure==='http'?new Response(null,{status:401}):new Response('{invalid'));
  expect((await finishSource(request('figma'),'figma')).headers.get('location')).toContain('status=connected');
  const insert=mocks.sql.mock.calls[1];
  expect(insert[0].join('')).toContain('launcher_connect_figma_account');
  expect(insert[4]).toBe('12345678901234567890');
  expect(JSON.parse(decryptToken(insert[6],'1'.repeat(64)))).toMatchObject({refresh_token:'new-refresh',expires_at:0});
});
it('rejects a Figma profile identity that disagrees with its token identity',async()=>{
  mocks.sql.mockResolvedValueOnce([{verifier:'saved-verifier'}]).mockResolvedValue([]);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({access_token:'access',refresh_token:'refresh',user_id_string:'123'}))
    .mockResolvedValueOnce(Response.json({id:'456'}));
  expect((await finishSource(request('figma'),'figma')).headers.get('location')).toContain('identity-unavailable');
  expect(mocks.sql).toHaveBeenCalledTimes(1);
});
it('refuses cross-origin requests and shared-source changes by ordinary members',async()=>{
  mocks.sameOrigin.mockReturnValue(false);expect((await startSource(request('dropbox'),'dropbox')).status).toBe(403);
  mocks.sameOrigin.mockReturnValue(true);mocks.workspace.mockResolvedValue({...workspace,role:'member'});
  expect((await startSource(request('google_drive'),'google_drive')).status).toBe(403);expect(mocks.sql).not.toHaveBeenCalled();
});
it('rejects cookie mismatches, consumed states and workspace changes before token exchange',async()=>{
  expect((await finishSource(request('dropbox','wrong'),'dropbox')).headers.get('location')).toContain('invalid-state');
  expect(mocks.sql).not.toHaveBeenCalled();
  expect((await finishSource(request('dropbox'),'dropbox')).headers.get('location')).toContain('cancelled');
  expect(mocks.sql.mock.calls[0]).toContain(workspace.workspaceId);expect(fetch).not.toHaveBeenCalled();
});
it.each(['dropbox'] as const)('stores encrypted %s offline access only after granting every read scope',async provider=>{
  mocks.sql.mockResolvedValueOnce([{verifier:'saved-verifier'}]).mockResolvedValue([]);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({access_token:'private-access',refresh_token:'private-refresh',expires_in:3600,scope:CLOUD_SCOPES[provider].join(' ')})).mockResolvedValueOnce(Response.json(provider==='dropbox'?{account_id:'dbid:source-account',email:'source@example.test',root_info:{root_namespace_id:'12345'}}:{user:{permissionId:'source-account',emailAddress:'source@example.test'}}));
  expect((await finishSource(request(provider),provider)).headers.get('location')).toContain('status=connected');
  const insert=mocks.sql.mock.calls[1];expect(insert).toContain(workspace.workspaceId);
  const encrypted=insert[6];expect(encrypted).not.toContain('private-');
  const credentials=JSON.parse(decryptToken(encrypted,'1'.repeat(64)));expect(credentials.refresh_token).toBe('private-refresh');
  if(provider==='dropbox')expect(credentials.namespace).toBe('12345');
});
it('keeps an incomplete grant disconnected and never stores an online-only token',async()=>{
  mocks.sql.mockResolvedValue([{verifier:'v'}]);vi.mocked(fetch).mockResolvedValueOnce(Response.json({access_token:'access',scope:CLOUD_SCOPES.dropbox.join(' ')}));
  expect((await finishSource(request('dropbox'),'dropbox')).headers.get('location')).toContain('offline-access-required');
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({access_token:'access',refresh_token:'refresh',scope:'files.metadata.read'}));
  expect((await finishSource(request('dropbox'),'dropbox')).headers.get('location')).toContain('permissions-required');
  expect(mocks.sql.mock.calls.every(c=>c[0].join(' ').includes('DELETE FROM'))).toBe(true);
});
it('does not create anonymous duplicate accounts when identity lookup is unavailable',async()=>{
  mocks.sql.mockResolvedValueOnce([{verifier:'v'}]).mockResolvedValue([]);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({access_token:'access',refresh_token:'refresh',scope:CLOUD_SCOPES.dropbox.join(' ')})).mockRejectedValueOnce(new TypeError('Network unavailable'));
  expect((await finishSource(request('dropbox'),'dropbox')).headers.get('location')).toContain('identity-unavailable');
  expect(mocks.sql).toHaveBeenCalledTimes(1);
});
it('never opens the old Google consent for Drive, which goes through Composio for everyone',async()=>{
  vi.stubEnv('COMPOSIO_API_KEY','');vi.stubEnv('COMPOSIO_DRIVE_AUTH_CONFIG_ID','');
  expect((await startSource(new Request('https://app.example.test/api/launcher-sources/google_drive/start',{method:'POST'}),'google_drive')).status).toBe(503);
  expect((await finishSource(request('google_drive'),'google_drive')).headers.get('location')).toContain('not-configured');
  expect(fetch).not.toHaveBeenCalled();
  expect(mocks.set).not.toHaveBeenCalled();
});

it('starts Frame.io consent on Adobe IMS with offline access and PKCE',async()=>{
  const response=await startSource(new Request('https://app.example.test/api/launcher-sources/frameio/start',{method:'POST'}),'frameio');
  const target=new URL(response.headers.get('location')!);
  expect(target.origin+target.pathname).toBe('https://ims-na1.adobelogin.com/ims/authorize/v2');
  expect(target.searchParams.get('scope')).toBe('openid,profile,email,offline_access,additional_info.roles');
  expect(target.searchParams.get('code_challenge_method')).toBe('S256');
  expect(target.searchParams.get('redirect_uri')).toBe('https://app.example.test/api/launcher-sources/frameio/callback');
});
it('refuses Frame.io consent until its Adobe credentials are set',async()=>{
  vi.stubEnv('LAUNCHER_FRAMEIO_CLIENT_SECRET','');
  expect((await startSource(new Request('https://app.example.test/api/launcher-sources/frameio/start',{method:'POST'}),'frameio')).status).toBe(503);
});
it('stores a Frame.io connection under its Frame.io user, even when Adobe omits the scope',async()=>{
  mocks.sql.mockResolvedValueOnce([{verifier:'saved-verifier'}]).mockResolvedValue([]);
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json({access_token:'private-access',refresh_token:'private-refresh',expires_in:86399}))
    .mockResolvedValueOnce(Response.json({data:{id:'f1000000-0000-4000-8000-000000000001',email:'editor@example.test'}}));
  expect((await finishSource(request('frameio'),'frameio')).headers.get('location')).toContain('status=connected');
  const [tokenUrl,tokenInit]=vi.mocked(fetch).mock.calls[0];
  expect(tokenUrl).toBe('https://ims-na1.adobelogin.com/ims/token/v3');
  expect(String(tokenInit?.body)).toContain('code_verifier=saved-verifier');
  expect(String(tokenInit?.body)).not.toContain('client_secret');
  expect(tokenInit?.headers).toEqual({'Content-Type':'application/x-www-form-urlencoded',Authorization:'Basic '+btoa('fixture-id:fixture-secret')});
  expect(vi.mocked(fetch).mock.calls[1][0]).toBe('https://api.frame.io/v4/me');
  const insert=mocks.sql.mock.calls[1];
  expect(insert).toContain('frameio');expect(insert).toContain('f1000000-0000-4000-8000-000000000001');expect(insert).toContain('editor@example.test');
  expect(JSON.parse(decryptToken(insert[6],'1'.repeat(64))).refresh_token).toBe('private-refresh');
});
it('does not connect an Adobe user without Frame.io V4 access',async()=>{
  mocks.sql.mockResolvedValueOnce([{verifier:'v'}]).mockResolvedValue([]);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({access_token:'a',refresh_token:'r',expires_in:86399})).mockResolvedValueOnce(new Response('{}',{status:401}));
  expect((await finishSource(request('frameio'),'frameio')).headers.get('location')).toContain('identity-unavailable');
  expect(mocks.sql).toHaveBeenCalledTimes(1);
});
it('refuses SharePoint until its Composio auth config is set',async()=>{
  vi.stubEnv('COMPOSIO_API_KEY','key');vi.stubEnv('COMPOSIO_MICROSOFT_AUTH_CONFIG_ID','');
  expect((await startSource(new Request('https://app.example.test/api/launcher-sources/sharepoint/start',{method:'POST'}),'sharepoint')).status).toBe(503);
  expect((await finishSource(request('sharepoint'),'sharepoint')).headers.get('location')).toContain('not-configured');
  expect(fetch).not.toHaveBeenCalled();
});
it('signs SharePoint in to the brand organization it is asked for and saves that account',async()=>{
  vi.stubEnv('COMPOSIO_API_KEY','key');vi.stubEnv('COMPOSIO_MICROSOFT_AUTH_CONFIG_ID','ac_microsoft');
  const calls:{url:string;body:Record<string,any>}[]=[];
  vi.mocked(fetch).mockImplementation(async(input,init)=>{
    const url=String(input),body=init?.body?JSON.parse(String(init.body)):{};calls.push({url,body});
    if(url==='https://backend.composio.dev/api/v3/connected_accounts')return Response.json({id:'ca_ms',redirect_url:'https://backend.composio.dev/api/v3/s/abc'});
    if(url.endsWith('/connected_accounts/ca_ms'))return Response.json({status:'ACTIVE',user_id:`gma:${workspace.orgId}:${workspace.workspaceId}`,toolkit:{slug:'one_drive'},auth_config:{id:'ac_microsoft'}});
    if(url.endsWith('/tools/execute/proxy'))return Response.json({status:200,data:{id:'guest-1',mail:'agency@example.com',userPrincipalName:'agency_example.com#EXT#@brand.onmicrosoft.com'}});
    throw new Error('unexpected '+url);
  });
  const start=await startSource(new Request('https://app.example.test/api/launcher-sources/sharepoint/start',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'tenant=Brand'}),'sharepoint');
  expect(start.status).toBe(303);
  expect(start.headers.get('location')).toBe('https://backend.composio.dev/api/v3/s/abc');
  expect(calls[0].body).toEqual({auth_config:{id:'ac_microsoft'},connection:{user_id:`gma:${workspace.orgId}:${workspace.workspaceId}`,callback_url:expect.stringContaining('/api/launcher-sources/sharepoint/callback?state='),data:{issuer:'brand.onmicrosoft.com'}}});
  expect(mocks.set).toHaveBeenCalledWith('gma_launcher_sharepoint',expect.any(String),expect.objectContaining({path:'/api/launcher-sources/sharepoint'}));
  const verifier=String(mocks.sql.mock.calls.find(([strings])=>(strings as TemplateStringsArray).join('').includes('INSERT INTO launcher_oauth_states'))![6]);
  expect(verifier).toBe('composio:ca_ms:brand.onmicrosoft.com');
  mocks.sql.mockImplementation(async(strings:TemplateStringsArray)=>strings.join('').startsWith('DELETE FROM launcher_oauth_states')?[{verifier}]:[]);
  const finish=await finishSource(new Request('https://app.example.test/api/launcher-sources/sharepoint/callback?state=valid-state&status=success'),'sharepoint');
  expect(finish.headers.get('location')).toContain('status=connected');
  expect(calls.find(call=>call.url.endsWith('/tools/execute/proxy'))?.body).toMatchObject({endpoint:'/v1.0/me',connected_account_id:'ca_ms'});
  const saved=mocks.sql.mock.calls.find(([strings])=>(strings as TemplateStringsArray).join('').includes('launcher_connect_account'))!;
  expect(saved.slice(1,6)).toEqual([workspace.orgId,workspace.workspaceId,'sharepoint','composio:brand.onmicrosoft.com:guest-1','agency@example.com · brand']);
  expect(JSON.parse(String(saved[7]))).toEqual(['composio:one_drive']);
  expect(JSON.parse(decryptToken(String(saved[6]),'1'.repeat(64)))).toEqual({composio_user_id:`gma:${workspace.orgId}:${workspace.workspaceId}`,connected_account_id:'ca_ms',issuer:'brand.onmicrosoft.com'});
});
it('connects SharePoint to any organization by default and refuses an unknown one',async()=>{
  vi.stubEnv('COMPOSIO_API_KEY','key');vi.stubEnv('COMPOSIO_MICROSOFT_AUTH_CONFIG_ID','ac_microsoft');
  vi.mocked(fetch).mockResolvedValue(Response.json({id:'ca_any',redirect_url:'https://backend.composio.dev/api/v3/s/any'}));
  expect((await startSource(new Request('https://app.example.test/api/launcher-sources/sharepoint/start',{method:'POST'}),'sharepoint')).status).toBe(303);
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]!.body)).connection.data).toEqual({issuer:'common'});
  expect((await startSource(new Request('https://app.example.test/api/launcher-sources/sharepoint/start?tenant=bad%20name',{method:'POST'}),'sharepoint')).status).toBe(400);
});
