import { afterEach, describe, expect, it, vi } from 'vitest';
import { checked, cloudToken, listCloud, resolveFolder, sourceDownload, sourceThumbnail } from '../../src/launcher/cloud';
import { CLOUD_SCOPES } from '@get-mcp-ads/db/launcher';
import { encryptToken } from '../../src/crypto';
import type { Sql } from '../../src/db';
import type { BoundAccount, Env } from '../../src/types';

const owner = { orgId: 'workspace', clerkUserId: 'user', plan: 'enterprise' } as BoundAccount;
const env = { TOKEN_ENCRYPTION_KEY: 'b'.repeat(64), LAUNCHER_DROPBOX_CLIENT_ID: 'fixture', LAUNCHER_DROPBOX_CLIENT_SECRET: 'fixture', COMPOSIO_API_KEY: 'fixture', COMPOSIO_DRIVE_AUTH_CONFIG_ID: 'ac_drive' } as Env;
async function connection(provider = 'dropbox', extra = {}) {
  const drive = provider === 'google_drive';
  const encrypted = await encryptToken(JSON.stringify(drive ? { composio_user_id: 'gma:workspace', connected_account_id: 'ca_drive' } : { access_token: 'fixture', expires_at: Date.now() + 600000, ...extra }), env.TOKEN_ENCRYPTION_KEY!);
  return vi.fn(async (strings:TemplateStringsArray) => strings.join('').includes('launcher_admit_cost')?[{admitted:true}]:[{ provider, scopes:drive?['composio:googledrive']:CLOUD_SCOPES.dropbox, encrypted_credentials: encrypted }]) as unknown as Sql;
}
function throughComposio(handler: (url: string, init: { headers: Record<string, string> }) => Promise<Response>) {
  return vi.fn(async (_proxy: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { endpoint: string; parameters: { name: string; value: string; type: string }[] };
    const query = new URLSearchParams(body.parameters.filter(p => p.type === 'query').map(p => [p.name, p.value]));
    const headers = Object.fromEntries(body.parameters.filter(p => p.type === 'header').map(p => [p.name, p.value]));
    const response = await handler(`https://www.googleapis.com/drive/v3${body.endpoint}?${query}`, { headers });
    return Response.json({ data: await response.json(), status: response.status, headers: {} });
  });
}
afterEach(() => vi.unstubAllGlobals());

describe('cloud media source boundaries', () => {
  it('downloads the selected Dropbox revision using the current content API contract', async () => {
    const sql=await connection();
    const source={provider:'dropbox' as const,connectionId:'connection',fileId:'id:stable',version:'0165bc0737c71a70000000387535243'};
    vi.stubGlobal('fetch',vi.fn(async (_url,init:RequestInit)=>{
      const args=JSON.parse(new Headers(init.headers).get('Dropbox-API-Arg')!);
      if('rev' in args||args.path!=='rev:'+source.version)return new Response('Deprecated revision argument',{status:400});
      return new Response('exact-revision');
    }));
    expect(await (await sourceDownload(sql,env,owner,source,14)).text()).toBe('exact-revision');
  });

  it('requests a bounded, uncropped Dropbox thumbnail with a supported mode', async () => {
    const sql=await connection();
    const source={provider:'dropbox' as const,connectionId:'connection',fileId:'id:stable',version:'0123456789'};
    const jpeg=new Uint8Array([255,216,255,192,0,17,8,0,1,0,1,3,1,17,0,2,17,0,3,17,0]);
    const fetcher=vi.fn(async (url:unknown,init:RequestInit)=>{
      if(String(url).endsWith('/get_metadata'))return Response.json({'.tag':'file',id:source.fileId,name:'hero.jpg',rev:source.version,size:2000});
      expect(String(url)).toBe('https://content.dropboxapi.com/2/files/get_thumbnail_v2');
      const args=JSON.parse(new Headers(init.headers).get('Dropbox-API-Arg')!);
      if(!['strict','bestfit','fitone_bestfit','original'].includes(args.mode))return new Response('Unknown thumbnail mode',{status:400});
      expect(args).toMatchObject({mode:'strict',size:'w640h480'});
      return new Response(jpeg,{headers:{'content-type':'application/octet-stream'}});
    });
    vi.stubGlobal('fetch',fetcher);
    const preview=await sourceThumbnail(sql,env,owner,source);
    expect(preview.mimeType).toBe('image/jpeg');expect(preview.data).toBe(Buffer.from(jpeg).toString('base64'));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('rejects non-image bytes served as a Dropbox binary thumbnail',async()=>{
    const sql=await connection();
    const source={provider:'dropbox' as const,connectionId:'connection',fileId:'id:stable',version:'0123456789'};
    vi.stubGlobal('fetch',vi.fn(async(url:unknown)=>String(url).endsWith('/get_metadata')
      ?Response.json({'.tag':'file',id:source.fileId,name:'hero.jpg',rev:source.version,size:2000})
      :new Response('<html>upstream error</html>',{headers:{'content-type':'application/octet-stream'}})));
    await expect(sourceThumbnail(sql,env,owner,source)).rejects.toThrow('Provider did not return an image thumbnail');
  });

  it('preserves the resource key when opening a nested Drive folder', async () => {
    const sql=await connection('google_drive');
    const seen:{headers:Record<string,string>}[]=[];
    vi.stubGlobal('fetch',throughComposio(async(_url,init)=>{seen.push(init);return Response.json({files:seen.length===1?[{id:'nested',name:'Portraits',mimeType:'application/vnd.google-apps.folder',resourceKey:'restricted-key'}]:[]});}));
    await listCloud(sql,env,owner,{connectionId:'connection',folder:'parent'});
    expect(seen).toHaveLength(2);
    expect(seen[1].headers).toMatchObject({'X-Goog-Drive-Resource-Keys':'nested/restricted-key'});
  });
  it('lists metadata without downloading originals and follows every Drive page in one inventory', async () => {
    const sql = await connection('google_drive');
    const urls: string[] = [];
    vi.stubGlobal('fetch', throughComposio(async url => {
      urls.push(url);
      const next = !url.includes('pageToken=');
      return Response.json({ files: [{ id: next ? 'one' : 'two', name: next ? 'hero.jpg' : 'cover.jpg', mimeType: 'image/jpeg', size: '42', version: '7' }], ...(next ? { nextPageToken: 'provider-cursor' } : {}) });
    }));
    const page = await listCloud(sql, env, owner, { connectionId: 'connection', folder: 'https://drive.google.com/drive/folders/folder' }) as { files: { name: string; source: unknown }[]; cursor: unknown; inventory: string };
    expect(page.inventory).toBe('tree');
    expect(page.cursor).toBeNull();
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain('pageToken=provider-cursor');
    expect(urls.every(url => !url.includes('alt=media'))).toBe(true);
    expect(page.files.map(f => f.name)).toEqual(['cover.jpg', 'hero.jpg']);
    expect(page.files[1].source).toMatchObject({ fileId: 'one', version: '7' });
  });

  it('keeps shared-folder paths separate from stable Dropbox IDs and carries Business namespaces', async () => {
    const sql = await connection('dropbox', { namespace: '1234' });
    const fetcher = vi.fn(async () => Response.json({ entries: [{ '.tag': 'file', id: 'id:stable', name: 'caf\u00e9.jpg', rev: 'r2', size: 99 }, { '.tag': 'folder', id: 'id:nested', name: 'Portraits' }], has_more: false }));
    vi.stubGlobal('fetch', fetcher);
    const folder = 'https://www.dropbox.com/scl/fo/fixture?rlkey=fixture';
    const result = await listCloud(sql, env, owner, { connectionId: 'connection', folder, subpath: '/Campaign' });
    const init = fetcher.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(init.body))).toMatchObject({ path: '/Campaign', recursive: false, shared_link: { url: folder } });
    expect((init.headers as Record<string, string>)['Dropbox-API-Path-Root']).toContain('1234');
    expect(result.files[0].source).toMatchObject({ fileId: 'id:stable', sharedPath: '/Campaign/caf\u00e9.jpg', namespace: '1234', version: 'r2' });
    expect(result.files[1].browse).toEqual({ folder, subpath: '/Campaign/Portraits', namespace: '1234' });
    fetcher.mockImplementationOnce(async () => new Response('bytes'));
    await sourceDownload(sql, env, owner, result.files[0].source);
    const download = fetcher.mock.calls[1][1] as RequestInit;
    const arg = (download.headers as Record<string, string>)['Dropbox-API-Arg'];
    expect(arg).toContain('\\u00e9');
    expect(JSON.parse(arg)).toEqual({ url: folder, path: '/Campaign/caf\u00e9.jpg' });
  });

  it('does not preview a different revision or substitute an original for a missing thumbnail', async () => {
    const sql = await connection('google_drive');
    const source = { provider: 'google_drive' as const, connectionId: 'connection', fileId: 'image', version: '1' };
    let revision = 'rev-2';
    const urls: string[] = [];
    vi.stubGlobal('fetch', throughComposio(async url => { urls.push(url); return Response.json({ id: 'image', version: '5', headRevisionId: revision, mimeType: 'image/jpeg', size: 123, name: 'a.jpg' }); }));
    const pinned = { ...source, version: 'rev-1' };
    await expect(sourceThumbnail(sql, env, owner, pinned)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' });
    expect(urls).toHaveLength(1);
    revision = 'rev-1';
    await expect(sourceThumbnail(sql, env, owner, pinned)).rejects.toMatchObject({ code: 'NO_THUMBNAIL' });
    expect(urls.every(url => !url.includes('alt=media'))).toBe(true);
  });

  it('stops revoked access, bounds Retry-After and does not follow source redirects', async () => {
    await expect(checked(new Response('', { status: 401 }))).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
    await expect(checked(new Response('', { status: 429, headers: { 'retry-after': '9000' } }))).rejects.toMatchObject({ code: 'SOURCE_RETRY', retryAfter: 3600 });
    await expect(checked(new Response('', { status: 302, headers: { location: 'https://untrusted.example' } }))).rejects.toMatchObject({ code: 'SOURCE_ACCESS' });
    const sql = vi.fn(async () => []) as unknown as Sql;
    await expect(cloudToken(sql, env, owner, 'revoked')).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
  });

  it('refuses token refresh races instead of overwriting another connection', async () => {
    const encrypted = await encryptToken(JSON.stringify({ access_token: 'old', refresh_token: 'fixture', expires_at: 0 }), env.TOKEN_ENCRYPTION_KEY!);
    const sql = vi.fn(async (strings: TemplateStringsArray) => strings.join('').startsWith('SELECT') ? [{ provider: 'dropbox', encrypted_credentials: encrypted }] : []);
    vi.stubGlobal('fetch', vi.fn());
    await expect(cloudToken(sql as unknown as Sql, env, owner, 'connection')).rejects.toMatchObject({ code: 'SOURCE_RETRY' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects off-provider URLs and parent traversal within shared folders', async () => {
    expect(() => resolveFolder('dropbox', 'https://dropbox.com.evil.example/sh/x')).toThrow();
    expect(() => resolveFolder('google_drive', 'https://evil.example/folders/x')).toThrow();
    expect(resolveFolder('dropbox', 'id:stable')).toEqual({ path: 'id:stable' });
    await expect(listCloud(await connection(), env, owner, { connectionId: 'connection', folder: 'https://www.dropbox.com/sh/x', subpath: '/../private' })).rejects.toMatchObject({ code: 'SOURCE_LINK' });
  });
});
it('sends an old Google Picker connection back to the new sign-in before any provider request',async()=>{
 const sql=vi.fn(async()=>[{provider:'google_drive',scopes:CLOUD_SCOPES.google_drive,encrypted_credentials:'never-decrypt'}]) as unknown as Sql;
 vi.stubGlobal('fetch',vi.fn());
 await expect(cloudToken(sql,env,owner,'connection')).rejects.toMatchObject({code:'SOURCE_RECONNECT'});
 expect(fetch).not.toHaveBeenCalled();
});
it('blocks a legacy full-Drive token before any provider request',async()=>{
 const sql=vi.fn(async()=>[{provider:'google_drive',scopes:['https://www.googleapis.com/auth/drive.readonly'],encrypted_credentials:'never-decrypt'}]) as unknown as Sql;
 vi.stubGlobal('fetch',vi.fn());
 await expect(cloudToken(sql,env,owner,'connection')).rejects.toMatchObject({code:'SOURCE_RECONNECT'});
 expect(fetch).not.toHaveBeenCalled();
});
