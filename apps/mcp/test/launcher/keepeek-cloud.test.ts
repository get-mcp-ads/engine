import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptToken } from '../../src/crypto';
import type { Sql } from '../../src/db';
import type { BoundAccount, Env } from '../../src/types';
import { listCloud, sourceDownload, sourceMetadata, type SourceFile } from '../../src/launcher/cloud';
import { linkProvider } from '../../src/launcher/link-import';
import { keepeekInstance, keepeekLocation, verifyKeepeek } from '@get-mcp-ads/db/keepeek';

const owner = { orgId: '42000000-0000-4000-8000-000000000001', workspaceId: '42000000-0000-4000-8000-000000000002', clerkUserId: 'user_keepeek', plan: 'enterprise' } as BoundAccount;
const env = { TOKEN_ENCRYPTION_KEY: 'e'.repeat(64) } as Env;
const connectionId = '42000000-0000-4000-8000-000000000003';
const I = 'https://acmeretail.keepeek.com';
const creds = { instance: I, login: 'api_gma', password: 'secret-password' };
const BASIC = 'Basic ' + btoa('api_gma:secret-password');
async function sql() {
  const encrypted = await encryptToken(JSON.stringify(creds), env.TOKEN_ENCRYPTION_KEY!);
  return vi.fn(async (strings: TemplateStringsArray) => {
    const query = strings.join('');
    if (query.includes('launcher_admit_cost')) return [{ admitted: true }];
    if (query.includes('launcher_connections')) return [{ id: connectionId, provider: 'keepeek', scopes: [], encrypted_credentials: encrypted }];
    throw new Error(`Unexpected SQL: ${query}`);
  }) as unknown as Sql;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/hal+json' } });
const media = (id: number, title: string, mediaType = 'video/mp4') => ({ id, title, mediaType, fileSize: 12_000_000, updateDate: '2026-10-28T09:00:00Z',
  _links: { self: { href: `${I}/api/dam/medias/${id}` }, 'kpk:medium': { href: `https://assets.keepeek.com/medias/${id}/medium.jpg` } } });
type Seen = { url: string; authorization: string | null };
function keepeek(routes: Record<string, () => Response>) {
  const seen: Seen[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input), headers = new Headers(init?.headers);
    seen.push({ url, authorization: headers.get('authorization') });
    const route = routes[url];
    if (!route) throw new Error(`Unexpected request ${url}`);
    return route();
  }));
  return seen;
}
afterEach(() => vi.unstubAllGlobals());

describe('Keepeek instance and links', () => {
  it('takes the instance as the person types it, and refuses anything but a public https name', () => {
    expect(keepeekInstance('acmeretail.keepeek.com')).toBe(I);
    expect(keepeekInstance('https://AcmeRetail.keepeek.com/fr/media/12')).toBe(I);
    expect(keepeekInstance('https://dam.acmeretail.fr')).toBe('https://dam.acmeretail.fr');
    for (const bad of ['http://acmeretail.keepeek.com', 'https://127.0.0.1', 'https://localhost', 'https://u:p@acmeretail.keepeek.com', 'https://acmeretail.keepeek.com:8443', 'https://dam.corp', 'intranet'])
      expect(() => keepeekInstance(bad), bad).toThrow();
  });
  it('reads a media or a folder from the links Keepeek shows, on the connected instance only', () => {
    expect(keepeekLocation('', I)).toEqual({ kind: 'root' });
    expect(keepeekLocation('123456', I)).toEqual({ kind: 'media', id: '123456' });
    expect(keepeekLocation(`${I}/fr/media/123456`, I)).toEqual({ kind: 'media', id: '123456' });
    expect(keepeekLocation(`${I}/#/medias/123456?lang=fr`, I)).toEqual({ kind: 'media', id: '123456' });
    expect(keepeekLocation(`${I}/api/dam/medias/123456`, I)).toEqual({ kind: 'media', id: '123456' });
    expect(keepeekLocation(`${I}/#/folders/789`, I)).toEqual({ kind: 'folder', href: `${I}/api/dam/folder-tree/789` });
    expect(keepeekLocation(`${I}/api/dam/folder-tree/789/`, I)).toEqual({ kind: 'folder', href: `${I}/api/dam/folder-tree/789` });
    expect(() => keepeekLocation('https://other.keepeek.com/fr/media/1', I)).toThrow(/not on the connected Keepeek/);
    expect(() => keepeekLocation(`${I}/api/dam/users`, I)).toThrow();
    expect(linkProvider(`${I}/fr/media/1`)).toBe('keepeek');
  });
  it('checks the API account on the folder tree, and says when Keepeek refuses it', async () => {
    keepeek({ [`${I}/api/dam/folder-tree`]: () => json({ childrenCount: 1, _embedded: { child: { id: 1, title: 'Campaigns', _links: { self: { href: `${I}/api/dam/folder-tree/1` } } } } }) });
    expect(await verifyKeepeek(creds, (u, i) => fetch(u, i))).toEqual({ folders: 1 });
    keepeek({ [`${I}/api/dam/folder-tree`]: () => new Response(null, { status: 401 }) });
    await expect(verifyKeepeek(creds, (u, i) => fetch(u, i))).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
  });
});

describe('Keepeek as a Launcher media source', () => {
  it('lists folders, then the media of a folder page by page, with the API account on the instance only', async () => {
    const seen = keepeek({
      [`${I}/api/dam/folder-tree/789`]: () => json({ childrenCount: 1, _embedded: { child: { id: 790, title: 'AH26', _links: { self: { href: `${I}/api/dam/folder-tree/790` } } } } }),
      [`${I}/api/dam/folder-tree/789/medias?page=1&size=50`]: () => json({ totalCount: 51, _embedded: { media: [media(1, 'LR_AH26_UGC_9x16.mp4'), ...Array.from({ length: 49 }, (_, i) => media(i + 2, `LR_${i}.jpg`, 'image/jpg'))] } }),
      [`${I}/api/dam/folder-tree/789/medias?page=2&size=50`]: () => json({ totalCount: 51, _embedded: { media: media(51, 'LR_last.mp4') } }),
    });
    const db = await sql();
    const first = await listCloud(db, env, owner, { connectionId, folder: `${I}/#/folders/789` }) as { files: any[]; cursor: string };
    expect(first.files[0]).toMatchObject({ id: 'folder:790', name: 'AH26', folder: true, browse: { folder: `${I}/api/dam/folder-tree/790` } });
    expect(first.files[1]).toMatchObject({ id: '1', name: 'LR_AH26_UGC_9x16.mp4', mimeType: 'video/mp4', byteLength: 12_000_000, version: '2026-10-28T09:00:00Z', source: { provider: 'keepeek', connectionId, fileId: '1' } });
    expect(first.files[2].mimeType).toBe('image/jpeg');
    expect(first.cursor).toBeTruthy();
    const second = await listCloud(db, env, owner, { connectionId, folder: `${I}/#/folders/789`, cursor: first.cursor }) as { files: any[]; cursor: string | null };
    expect(second.files.map(f => f.id)).toEqual(['51']);
    expect(second.cursor).toBeNull();
    expect(seen.every(s => s.authorization === BASIC)).toBe(true);
  });
  it('downloads the original through its permalink, following the storage redirect without the API account', async () => {
    const source: SourceFile = { provider: 'keepeek', connectionId, fileId: '1', version: '2026-10-28T09:00:00Z' };
    const seen = keepeek({
      [`${I}/api/dam/medias/1`]: () => json(media(1, 'LR_AH26_UGC_9x16.mp4')),
      [`${I}/api/dam/medias/1/permalinks/original`]: () => json({ _links: { 'latest-version': { href: `${I}/permalinks/domain1/2026/10/28/LR_AH26_UGC_9x16.mp4` } } }),
      [`${I}/permalinks/domain1/2026/10/28/LR_AH26_UGC_9x16.mp4`]: () => new Response(null, { status: 302, headers: { location: 'https://cdn.keepeek.com/f/LR_AH26_UGC_9x16.mp4?sig=1' } }),
      'https://cdn.keepeek.com/f/LR_AH26_UGC_9x16.mp4?sig=1': () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'video/mp4' } }),
    });
    const db = await sql();
    expect(await sourceMetadata(db, env, owner, source)).toMatchObject({ name: 'LR_AH26_UGC_9x16.mp4', version: source.version });
    const file = await sourceDownload(db, env, owner, source);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(seen.find(s => s.url.startsWith(`${I}/permalinks/`))?.authorization).toBe(BASIC);
    expect(seen.find(s => s.url.startsWith('https://cdn.keepeek.com/'))?.authorization).toBeNull();
  });
  it('never follows an API link Keepeek gives outside its instance', async () => {
    keepeek({ [`${I}/api/dam/folder-tree`]: () => json({ childrenCount: 1, _embedded: { child: { id: 1, title: 'Ailleurs', _links: { self: { href: 'https://evil.example/api/dam/folder-tree/1' } } } } }) });
    const listed = await listCloud(await sql(), env, owner, { connectionId, folder: '' }) as { files: unknown[] };
    expect(listed.files).toEqual([]);
  });
});
