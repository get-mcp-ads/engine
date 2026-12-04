import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptToken } from '../../src/crypto';
import type { Sql } from '../../src/db';
import type { BoundAccount, Env } from '../../src/types';
import { composioConnectUrl, composioDriveEnabled, composioFileUrl, isComposioDrive } from '@get-mcp-ads/db/composio';

const metadataReads = { count: 0 };
const imported = vi.hoisted(() => ({ calls: [] as { requestId: string; sources: unknown[] }[] }));
vi.mock('../../src/launcher/media-store', () => ({
  importSelection: vi.fn(async (_sql: unknown, _env: unknown, _owner: unknown, requestId: string, sources: unknown[]) => {
    imported.calls.push({ requestId, sources });
    return { import: { id: 'import-1', state: 'importing' }, files: sources.map((_, i) => ({ id: `media-${i}`, state: 'queued' })) };
  }),
  importView: vi.fn(async () => ({ import: { id: 'import-1', state: 'ready' }, files: [] })),
}));
const { importFromLinks } = await import('../../src/launcher/link-import');
const { listCloud, sourceDownload, sourceMetadata } = await import('../../src/launcher/cloud');

const workspaceId = '61000000-0000-4000-8000-000000000002';
const owner = { orgId: '61000000-0000-4000-8000-000000000001', workspaceId, clerkUserId: 'user_pilot', plan: 'enterprise' } as BoundAccount;
const other = { ...owner, clerkUserId: 'user_other' } as BoundAccount;
const env = {
  TOKEN_ENCRYPTION_KEY: 'e'.repeat(64), APP_BASE_URL: 'https://app.example',
  COMPOSIO_API_KEY: 'key', COMPOSIO_DRIVE_AUTH_CONFIG_ID: 'ac_drive',
} as unknown as Env;
const connection = '61000000-0000-4000-8000-000000000003';
const root = 'https://drive.google.com/drive/folders/rootFolder123';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const folder = (id: string, name: string) => ({ id, name, mimeType: 'application/vnd.google-apps.folder' });
const image = (id: string, name: string) => ({ id, name, mimeType: 'image/jpeg', size: '500000', version: '3' });
const TREE: Record<string, unknown[]> = {
  rootFolder123: [folder('lookWomen01', 'LOOK WOMEN'), image('cover000001', 'cover.jpg')],
  lookWomen01: [folder('ratio45xx01', '4.5'), image('women000001', '1_XMAS.jpg')],
  ratio45xx01: [image('women450001', '1_XMAS.jpg')],
};

async function database() {
  const encrypted = await encryptToken(JSON.stringify({ composio_user_id: `gma:${owner.orgId}:${workspaceId}`, connected_account_id: 'ca_drive' }), env.TOKEN_ENCRYPTION_KEY!);
  return vi.fn(async (strings: TemplateStringsArray) => {
    const query = strings.join('');
    if (query.includes('launcher_admit_cost')) return [{ admitted: true }];
    if (query.startsWith('SELECT id FROM launcher_imports')) return [];
    if (query.startsWith('SELECT id,scopes,provider_account_id FROM launcher_connections')) return [{ id: connection, scopes: ['composio:googledrive'] }];
    if (query.startsWith('SELECT c.* FROM launcher_connections')) return [{ id: connection, provider: 'google_drive', scopes: ['composio:googledrive'], encrypted_credentials: encrypted }];
    throw new Error(`Unexpected SQL: ${query}`);
  }) as unknown as Sql;
}

function composio() {
  const calls: { endpoint: string; parameters: { name: string; value: string; type: string }[]; user: string; account: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    if (input.startsWith('https://files.r2.cloudflarestorage.com/')) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    expect(input).toBe('https://backend.composio.dev/api/v3.1/tools/execute/proxy');
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('key');
    const body = JSON.parse(String(init.body));
    calls.push({ endpoint: body.endpoint, parameters: body.parameters, user: body.user_id, account: body.connected_account_id });
    if (body.endpoint.endsWith('/media') || body.parameters.some((p: { name: string; value: string }) => p.name === 'alt' && p.value === 'media'))
      return json({ data: {}, status: 200, binary_data: { url: 'https://files.r2.cloudflarestorage.com/f/1?X-Amz-Signature=s', content_type: 'image/jpeg', size: 3 } });
    if (body.endpoint === '/files') {
      const q = body.parameters.find((p: { name: string }) => p.name === 'q').value as string;
      const id = q.match(/'([\w-]+)' in parents/)![1];
      return json({ data: { files: TREE[id] ?? [] }, status: 200, headers: {} });
    }
    const id = body.endpoint.split('/')[2];
    metadataReads.count++;
    return json({ data: { id, name: 'single.jpg', mimeType: 'image/jpeg', size: '400000', version: String(8 + metadataReads.count), headRevisionId: 'rev-content-1' }, status: 200, headers: {} });
  }));
  return calls;
}

beforeEach(() => { imported.calls.length = 0; metadataReads.count = 0; });
afterEach(() => vi.unstubAllGlobals());

describe('google drive through composio', () => {
  it('opens for everyone once composio is configured', () => {
    expect(composioDriveEnabled(env as never)).toBe(true);
    expect(composioDriveEnabled({ ...env, COMPOSIO_API_KEY: '' } as never)).toBe(false);
    expect(composioDriveEnabled({ ...env, COMPOSIO_DRIVE_AUTH_CONFIG_ID: '' } as never)).toBe(false);
    expect(isComposioDrive(['composio:googledrive'])).toBe(true);
    expect(isComposioDrive(['https://www.googleapis.com/auth/drive.file'])).toBe(false);
  });

  it('accepts only composio sign-in pages and composio storage links', () => {
    expect(composioConnectUrl('https://connect.composio.dev/link/lk_1')).toBe('https://connect.composio.dev/link/lk_1');
    for (const bad of ['http://connect.composio.dev/x', 'https://composio.dev.evil.example/x', 'https://a:b@connect.composio.dev/x', 'javascript:alert(1)']) expect(composioConnectUrl(bad)).toBeNull();
    expect(composioFileUrl('https://temp.abc.r2.cloudflarestorage.com/f?sig=1')).not.toBeNull();
    for (const bad of ['https://evil.example/f', 'http://temp.abc.r2.cloudflarestorage.com/f', 'https://r2.cloudflarestorage.com.evil.example/f']) expect(composioFileUrl(bad)).toBeNull();
  });

  it('lists a folder and every subfolder from its link, with each path', async () => {
    const calls = composio();
    const page = await listCloud(await database(), env, owner, { connectionId: connection, folder: root }) as { files: { name: string; path?: string; source: { fileId: string; version: string } }[]; inventory: string };
    expect(page.inventory).toBe('tree');
    expect(page.files.map(f => `${f.path}|${f.name}`)).toEqual(['|cover.jpg', 'LOOK WOMEN|1_XMAS.jpg', 'LOOK WOMEN/4.5|1_XMAS.jpg']);
    expect(page.files[2].source).toMatchObject({ fileId: 'women450001', version: '3' });
    expect(calls.every(c => c.user === `gma:${owner.orgId}:${workspaceId}` && c.account === 'ca_drive')).toBe(true);
  });

  it('opens the workspace connection to every member of the workspace', async () => {
    composio();
    const page = await listCloud(await database(), env, other, { connectionId: connection, folder: root }) as { files: unknown[] };
    expect(page.files).toHaveLength(3);
  });

  it('refuses a drive connection when composio is not configured', async () => {
    composio();
    await expect(listCloud(await database(), { ...env, COMPOSIO_API_KEY: '' } as Env, owner, { connectionId: connection, folder: root })).rejects.toMatchObject({ code: 'SOURCE_CONFIG' });
  });

  it('reads a file link as that one file', async () => {
    composio();
    const page = await listCloud(await database(), env, owner, { connectionId: connection, folder: 'https://drive.google.com/file/d/singleFile0001/view' }) as { files: { name: string }[]; inventory: string };
    expect(page.inventory).toBe('file');
    expect(page.files.map(f => f.name)).toEqual(['single.jpg']);
  });

  it('keeps the same version when only drive metadata changes', async () => {
    composio();
    const sql = await database();
    const first = await sourceMetadata(sql, env, owner, { provider: 'google_drive', connectionId: connection, fileId: 'singleFile0001', version: '' });
    const second = await sourceMetadata(sql, env, owner, { provider: 'google_drive', connectionId: connection, fileId: 'singleFile0001', version: '' });
    expect(first.version).toBe('rev-content-1');
    expect(second.version).toBe(first.version);
    expect(second.source.version).toBe('rev-content-1');
  });

  it('downloads through the signed storage link', async () => {
    composio();
    const response = await sourceDownload(await database(), env, owner, { provider: 'google_drive', connectionId: connection, fileId: 'women450001', version: '3' }, 3);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('hands back the inventory of a folder with subfolders instead of importing it all', async () => {
    composio();
    const result = await importFromLinks(await database(), env, owner, { requestId: '61000000-0000-4000-8000-0000000000aa', links: [root] }) as { status: string; files: { path: string }[] };
    expect(result.status).toBe('choose_files');
    expect(result.files).toHaveLength(3);
    expect(imported.calls).toHaveLength(0);
  });
});
