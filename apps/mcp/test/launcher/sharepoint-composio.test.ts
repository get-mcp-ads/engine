import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptToken } from '../../src/crypto';
import type { Sql } from '../../src/db';
import type { BoundAccount, Env } from '../../src/types';
import { composioDriveEnabled, composioMicrosoftEnabled, graphShareId, isComposioMicrosoft, microsoftAccountIssuer, microsoftLinkIssuer } from '@get-mcp-ads/db/composio';
import { offeredCloudProviders } from '@get-mcp-ads/db/launcher';

const imported = vi.hoisted(() => ({ calls: [] as { requestId: string; sources: unknown[] }[] }));
vi.mock('../../src/launcher/media-store', () => ({
  importSelection: vi.fn(async (_sql: unknown, _env: unknown, _owner: unknown, requestId: string, sources: unknown[]) => {
    imported.calls.push({ requestId, sources });
    return { import: { id: 'import-1', state: 'importing' }, files: sources.map((_, i) => ({ id: `media-${i}`, state: 'queued' })) };
  }),
  importView: vi.fn(async () => ({ import: { id: 'import-1', state: 'ready' }, files: [] })),
}));
const { importFromLinks, linkProvider } = await import('../../src/launcher/link-import');
const { listCloud, sourceDownload, sourceMetadata, sourceThumbnail } = await import('../../src/launcher/cloud');

const workspaceId = '62000000-0000-4000-8000-000000000002';
const owner = { orgId: '62000000-0000-4000-8000-000000000001', workspaceId, clerkUserId: 'user_agency', plan: 'enterprise' } as BoundAccount;
const env = {
  TOKEN_ENCRYPTION_KEY: 'e'.repeat(64), APP_BASE_URL: 'https://app.example',
  COMPOSIO_API_KEY: 'key', COMPOSIO_MICROSOFT_AUTH_CONFIG_ID: 'ac_microsoft',
} as unknown as Env;
const connection = '62000000-0000-4000-8000-000000000003';
const DRIVE = 'b!brandDrive_01';
const FOLDER_LINK = 'https://brand.sharepoint.com/:f:/s/Marketing/EaBcD123?e=XpmYle';
const FILE_LINK = 'https://1drv.ms/i/c/bfe3ff4ae03d9944/IQ_single?e=abc';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const parent = { driveId: DRIVE, driveType: 'documentLibrary' };
const folder = (id: string, name: string) => ({ id, name, folder: { childCount: 1 }, parentReference: parent, cTag: `"c:{${id}},0"` });
const image = (id: string, name: string, cTag = `"c:{${id}},1"`) => ({ id, name, file: { mimeType: 'image/jpeg' }, size: 500000, parentReference: parent, cTag, eTag: `"{${id}},9"` });
const TREE: Record<string, unknown[]> = {
  ROOT01: [folder('LOOK01', 'LOOK WOMEN'), image('COVER1', 'cover.jpg'), { id: 'NOTE01', name: 'Plan', package: { type: 'oneNote' }, parentReference: parent }],
  LOOK01: [folder('RATIO1', '4.5'), image('WOMEN1', '1_XMAS.jpg')],
  RATIO1: [image('WOMEN2', '1_XMAS.jpg')],
};

async function database(scopes = ['composio:one_drive'], accounts = ['composio:brand.onmicrosoft.com:guest-1']) {
  const encrypted = await encryptToken(JSON.stringify({ composio_user_id: `gma:${owner.orgId}:${workspaceId}`, connected_account_id: 'ca_microsoft' }), env.TOKEN_ENCRYPTION_KEY!);
  return vi.fn(async (strings: TemplateStringsArray) => {
    const query = strings.join('');
    if (query.includes('launcher_admit_cost')) return [{ admitted: true }];
    if (query.startsWith('SELECT id FROM launcher_imports')) return [];
    if (query.startsWith('SELECT id,scopes,provider_account_id FROM launcher_connections')) return accounts.map((account, i) => ({ id: i ? connection.replace(/3$/, String(4 + i)) : connection, scopes, provider_account_id: account }));
    if (query.startsWith('SELECT c.* FROM launcher_connections')) return [{ id: connection, provider: 'sharepoint', scopes, encrypted_credentials: encrypted }];
    throw new Error(`Unexpected SQL: ${query}`);
  }) as unknown as Sql;
}

type Call = { endpoint: string; parameters: { name: string; value: string; type: string }[]; user: string; account: string };
function composio(options: { denied?: boolean; noThumbnail?: boolean } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    if (input.startsWith('https://files.r2.cloudflarestorage.com/')) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    expect(input).toBe('https://backend.composio.dev/api/v3.1/tools/execute/proxy');
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('key');
    const body = JSON.parse(String(init.body));
    calls.push({ endpoint: body.endpoint, parameters: body.parameters, user: body.user_id, account: body.connected_account_id });
    const endpoint = body.endpoint as string;
    expect(endpoint.startsWith('/v1.0/')).toBe(true);
    if (endpoint.endsWith('/content')) {
      if (options.noThumbnail && endpoint.includes('/thumbnails/')) return json({ data: { error: { code: 'itemNotFound' } }, status: 404, headers: {} });
      return json({ data: {}, status: 200, binary_data: { url: 'https://files.r2.cloudflarestorage.com/f/1?X-Amz-Signature=s', content_type: 'image/jpeg', size: 3 } });
    }
    if (endpoint.startsWith('/v1.0/shares/')) {
      if (options.denied) return json({ data: { error: { code: 'accessDenied' } }, status: 403, headers: {} });
      if (endpoint === `/v1.0/shares/${graphShareId(FOLDER_LINK)}/driveItem`) return json({ data: { ...folder('ROOT01', 'Black Friday'), parentReference: parent }, status: 200, headers: {} });
      if (endpoint === `/v1.0/shares/${graphShareId(FILE_LINK)}/driveItem`) return json({ data: image('SINGLE', 'single.jpg'), status: 200, headers: {} });
      return json({ data: { error: { code: 'itemNotFound' } }, status: 404, headers: {} });
    }
    const children = endpoint.match(/^\/v1\.0\/drives\/([^/]+)\/items\/([^/]+)\/children$/);
    if (children) {
      expect(decodeURIComponent(children[1])).toBe(DRIVE);
      return json({ data: { value: TREE[children[2]] ?? [] }, status: 200, headers: {} });
    }
    const item = endpoint.match(/^\/v1\.0\/drives\/([^/]+)\/items\/([^/]+)$/);
    if (item) return json({ data: image(item[2], 'single.jpg', '"c:{SINGLE},4"'), status: 200, headers: {} });
    throw new Error(`Unexpected endpoint: ${endpoint}`);
  }));
  return calls;
}

beforeEach(() => { imported.calls.length = 0; });
afterEach(() => vi.unstubAllGlobals());

describe('sharepoint and onedrive through composio', () => {
  it('is offered only once its composio auth config is set, independently of drive', () => {
    expect(composioMicrosoftEnabled(env as never)).toBe(true);
    expect(composioMicrosoftEnabled({ ...env, COMPOSIO_MICROSOFT_AUTH_CONFIG_ID: '' } as never)).toBe(false);
    expect(composioDriveEnabled(env as never)).toBe(false);
    expect(offeredCloudProviders(env as never)).toContain('sharepoint');
    expect(offeredCloudProviders({ ...env, COMPOSIO_MICROSOFT_AUTH_CONFIG_ID: '' } as never)).not.toContain('sharepoint');
    expect(isComposioMicrosoft(['composio:one_drive'])).toBe(true);
    expect(isComposioMicrosoft(['composio:googledrive'])).toBe(false);
  });

  it('uses its own Composio project key when one is set, and the shared key otherwise', async () => {
    const calls = composio();
    const own = { ...env, COMPOSIO_API_KEY: 'drive-key', COMPOSIO_MICROSOFT_API_KEY: 'key' } as unknown as Env;
    expect(composioMicrosoftEnabled({ COMPOSIO_MICROSOFT_API_KEY: 'key', COMPOSIO_MICROSOFT_AUTH_CONFIG_ID: 'ac' } as never)).toBe(true);
    expect(composioDriveEnabled({ COMPOSIO_MICROSOFT_API_KEY: 'key', COMPOSIO_DRIVE_AUTH_CONFIG_ID: 'ac' } as never)).toBe(false);
    await listCloud(await database(), own, owner, { connectionId: connection, folder: FILE_LINK });
    expect(calls.length).toBeGreaterThan(0);
  });

  it('recognises SharePoint and OneDrive links', () => {
    for (const link of [FOLDER_LINK, FILE_LINK, 'https://onedrive.live.com/?id=X', 'https://brand-my.sharepoint.com/:f:/g/personal/x/Ey']) expect(linkProvider(link)).toBe('sharepoint');
    for (const link of ['https://sharepoint.com.evil.example/x', 'https://evil.example/brand.sharepoint.com']) expect(linkProvider(link)).toBeNull();
  });

  it('reads the company a link belongs to from its address', () => {
    expect(microsoftLinkIssuer(FOLDER_LINK)).toBe('brand.onmicrosoft.com');
    expect(microsoftLinkIssuer('https://brand-my.sharepoint.com/:f:/g/personal/x/Ey')).toBe('brand.onmicrosoft.com');
    expect(microsoftLinkIssuer(FILE_LINK)).toBe('consumers');
    expect(microsoftLinkIssuer('https://onedrive.live.com/?id=X')).toBe('consumers');
    expect(microsoftLinkIssuer('https://evil.example/x')).toBeNull();
    expect(microsoftAccountIssuer('composio:brand.onmicrosoft.com:guest-1')).toBe('brand.onmicrosoft.com');
    expect(microsoftAccountIssuer('composio:common:user-1')).toBe('common');
    expect(microsoftAccountIssuer('composio:bad issuer:x')).toBeNull();
  });

  it('encodes a sharing link the way Graph expects', () => {
    expect(graphShareId('https://onedrive.live.com/redir?resid=1231244193912!12&authKey=1201919!12921!1')).toBe('u!aHR0cHM6Ly9vbmVkcml2ZS5saXZlLmNvbS9yZWRpcj9yZXNpZD0xMjMxMjQ0MTkzOTEyITEyJmF1dGhLZXk9MTIwMTkxOSExMjkyMSEx');
  });

  it('resolves a folder link and lists every subfolder with each path', async () => {
    const calls = composio();
    const page = await listCloud(await database(), env, owner, { connectionId: connection, folder: FOLDER_LINK }) as { files: { name: string; path?: string; source: Record<string, string> }[]; inventory: string };
    expect(page.inventory).toBe('tree');
    expect(page.files.map(f => `${f.path}|${f.name}`)).toEqual(['|cover.jpg', 'LOOK WOMEN|1_XMAS.jpg', 'LOOK WOMEN/4.5|1_XMAS.jpg']);
    expect(page.files[2].source).toMatchObject({ provider: 'sharepoint', fileId: 'WOMEN2', namespace: DRIVE, version: '"c:{WOMEN2},1"' });
    expect(calls.every(c => c.user === `gma:${owner.orgId}:${workspaceId}` && c.account === 'ca_microsoft')).toBe(true);
    expect(calls[0].parameters).toContainEqual({ name: 'Prefer', value: 'redeemSharingLinkIfNecessary', type: 'header' });
  });

  it('reads a file link as that one file', async () => {
    composio();
    const page = await listCloud(await database(), env, owner, { connectionId: connection, folder: FILE_LINK }) as { files: { name: string }[]; inventory: string };
    expect(page.inventory).toBe('file');
    expect(page.files.map(f => f.name)).toEqual(['single.jpg']);
  });

  it('versions a file by its content tag, downloads and previews it through signed storage', async () => {
    composio();
    const sql = await database();
    const source = { provider: 'sharepoint' as const, connectionId: connection, fileId: 'SINGLE', namespace: DRIVE, version: '' };
    const file = await sourceMetadata(sql, env, owner, source);
    expect(file.version).toBe('"c:{SINGLE},4"');
    const response = await sourceDownload(sql, env, owner, file.source, 3);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    const preview = await sourceThumbnail(sql, env, owner, file.source);
    expect(preview).toMatchObject({ name: 'single.jpg', mimeType: 'image/jpeg', data: 'AQID' });
  });

  it('says when no thumbnail exists', async () => {
    composio({ noThumbnail: true });
    const source = { provider: 'sharepoint' as const, connectionId: connection, fileId: 'SINGLE', namespace: DRIVE, version: '"c:{SINGLE},4"' };
    await expect(sourceThumbnail(await database(), env, owner, source)).rejects.toMatchObject({ code: 'NO_THUMBNAIL' });
  });

  it('refuses identifiers that could reach another Graph path', async () => {
    composio();
    for (const fileId of ['../me', 'a/b', 'x?y=1']) {
      await expect(sourceMetadata(await database(), env, owner, { provider: 'sharepoint', connectionId: connection, fileId, namespace: DRIVE, version: '' })).rejects.toMatchObject({ code: 'SOURCE_LINK' });
    }
  });

  it('asks to reconnect a sharepoint row that was not made through composio', async () => {
    composio();
    await expect(listCloud(await database(['Files.Read']), env, owner, { connectionId: connection, folder: FOLDER_LINK })).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
  });

  it('refuses when composio is not configured', async () => {
    composio();
    await expect(listCloud(await database(), { ...env, COMPOSIO_MICROSOFT_AUTH_CONFIG_ID: '' } as Env, owner, { connectionId: connection, folder: FOLDER_LINK })).rejects.toMatchObject({ code: 'SOURCE_CONFIG' });
  });

  it('hands back the inventory of a folder with subfolders instead of importing it all', async () => {
    composio();
    const result = await importFromLinks(await database(), env, owner, { requestId: '62000000-0000-4000-8000-0000000000aa', links: [FOLDER_LINK] }) as { status: string; files: { path: string }[] };
    expect(result.status).toBe('choose_files');
    expect(result.files).toHaveLength(3);
    expect(imported.calls).toHaveLength(0);
  });

  it('imports a file link at once', async () => {
    composio();
    const result = await importFromLinks(await database(undefined, ['composio:common:user-1']), env, owner, { requestId: '62000000-0000-4000-8000-0000000000ab', links: [FILE_LINK] }) as { status: string };
    expect(result.status).toBe('importing');
    expect(imported.calls[0].sources).toEqual([expect.objectContaining({ provider: 'sharepoint', fileId: 'SINGLE', namespace: DRIVE })]);
  });

  it('explains a link the connected Microsoft account cannot open', async () => {
    composio({ denied: true });
    const result = await importFromLinks(await database(), env, owner, { requestId: '62000000-0000-4000-8000-0000000000ac', links: [FOLDER_LINK] }) as { status: string; blocked: { status: string; reason: string }[] };
    expect(result.status).toBe('action_required');
    expect(result.blocked[0]).toMatchObject({ status: 'unreadable' });
    expect(result.blocked[0].reason).toContain('Microsoft account');
  });

  it('asks to connect to the brand when only another company is connected', async () => {
    const calls = composio();
    const result = await importFromLinks(await database(undefined, ['composio:other.onmicrosoft.com:guest-2']), env, owner, { requestId: '62000000-0000-4000-8000-0000000000ae', links: [FOLDER_LINK] }) as { blocked: { status: string; connectUrl: string; reason: string }[] };
    expect(calls).toHaveLength(0);
    expect(result.blocked[0].status).toBe('connect_required');
    expect(result.blocked[0].reason).toContain('brand');
  });

  it('tries the account connected to any organization when no brand connection exists', async () => {
    composio();
    const result = await importFromLinks(await database(undefined, ['composio:common:user-1']), env, owner, { requestId: '62000000-0000-4000-8000-0000000000af', links: [FOLDER_LINK] }) as { status: string };
    expect(result.status).toBe('choose_files');
  });

  it('asks to connect to the brand when the general account cannot open its link', async () => {
    composio({ denied: true });
    const result = await importFromLinks(await database(undefined, ['composio:common:user-1']), env, owner, { requestId: '62000000-0000-4000-8000-0000000000b0', links: [FOLDER_LINK] }) as { blocked: { status: string; reason: string }[] };
    expect(result.blocked[0].status).toBe('connect_required');
  });

  it('asks to connect when the workspace has no Microsoft connection', async () => {
    composio();
    const sql = vi.fn(async (strings: TemplateStringsArray) => {
      const query = strings.join('');
      if (query.startsWith('SELECT id FROM launcher_imports')) return [];
      if (query.startsWith('SELECT id,scopes,provider_account_id FROM launcher_connections')) return [];
      return [];
    }) as unknown as Sql;
    const result = await importFromLinks(sql, env, owner, { requestId: '62000000-0000-4000-8000-0000000000ad', links: [FOLDER_LINK] }) as { blocked: { status: string; connectUrl: string }[] };
    expect(result.blocked[0].status).toBe('connect_required');
  });
});
