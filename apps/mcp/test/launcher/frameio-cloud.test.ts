import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptToken } from '../../src/crypto';
import type { Sql } from '../../src/db';
import type { BoundAccount, Env } from '../../src/types';
import { listCloud, sourceDownload, sourceMetadata, type SourceFile } from '../../src/launcher/cloud';
import { mediaSchemas } from '../../src/launcher/media-tools';
import { parseFrameioLocation, frameioMediaUrl } from '@get-mcp-ads/db/frameio';

const owner = {
  orgId: '41000000-0000-4000-8000-000000000001',
  workspaceId: '41000000-0000-4000-8000-000000000002',
  clerkUserId: 'user_frameio',
  plan: 'enterprise',
} as BoundAccount;
const env = { TOKEN_ENCRYPTION_KEY: 'e'.repeat(64) } as Env;
const connectionId = '41000000-0000-4000-8000-000000000003';
const account = 'a1000000-0000-4000-8000-000000000001';
const project = 'b1000000-0000-4000-8000-000000000001';
const root = 'c1000000-0000-4000-8000-000000000001';
const sub = 'c1000000-0000-4000-8000-000000000002';
const video = 'd1000000-0000-4000-8000-000000000001';
const stackHead = 'd1000000-0000-4000-8000-000000000002';
const share = 'e1000000-0000-4000-8000-000000000001';
const created = '2026-10-20T10:00:00.000000Z';
const token = 'private-frameio-access-token';

async function sql() {
  const encrypted = await encryptToken(JSON.stringify({ access_token: token, refresh_token: 'r', expires_at: Date.now() + 600_000 }), env.TOKEN_ENCRYPTION_KEY!);
  return vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join('');
    if (query.includes('launcher_admit_cost')) return [{ admitted: true }];
    if (query.includes('launcher_connections')) {
      expect(values).toContain(owner.orgId);
      expect(values).toContain(owner.workspaceId);
      return [{ id: connectionId, provider: 'frameio', scopes: ['openid', 'profile', 'email', 'offline_access', 'additional_info.roles'], encrypted_credentials: encrypted }];
    }
    throw new Error(`Unexpected SQL: ${query}`);
  }) as unknown as Sql;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const file = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, type: 'file', media_type: 'video/mp4', file_size: 1_000_000, created_at: created, status: 'transcoded', project_id: project, ...extra });

afterEach(() => vi.unstubAllGlobals());

describe('Frame.io links', () => {
  it('reads project, folder, file, share and short links, and refuses other hosts', () => {
    expect(parseFrameioLocation('')).toEqual({ kind: 'root' });
    expect(parseFrameioLocation(`https://next.frame.io/project/${project}`)).toEqual({ kind: 'link', projectId: project });
    expect(parseFrameioLocation(`https://next.frame.io/project/${project}/${sub}?view=grid`)).toEqual({ kind: 'link', projectId: project, folderId: sub });
    expect(parseFrameioLocation(`https://next.frame.io/project/${project}/view/${video}`)).toEqual({ kind: 'link', projectId: project, fileId: video });
    expect(parseFrameioLocation(`https://next.frame.io/share/${share}/`)).toEqual({ kind: 'shareLink', shareId: share });
    expect(parseFrameioLocation('https://f.io/GGa9wPw5')).toEqual({ kind: 'shortLink', url: 'https://f.io/GGa9wPw5' });
    expect(parseFrameioLocation(`frameio:folder:${account}:${sub}`)).toEqual({ kind: 'folder', accountId: account, folderId: sub });
    for (const bad of ['https://evil.example/project/' + project, 'http://next.frame.io/project/' + project, 'https://next.frame.io/project/not-an-id', 'frameio:folder:x:y', 'https://u:p@next.frame.io/project/' + project])
      expect(() => parseFrameioLocation(bad)).toThrow(/Frame\.io/);
  });

  it('accepts only Frame.io storage hosts for signed media links', () => {
    expect(frameioMediaUrl('https://assets.frame.io/x?sig=1').hostname).toBe('assets.frame.io');
    expect(frameioMediaUrl('https://bucket.s3.amazonaws.com/x').hostname).toBe('bucket.s3.amazonaws.com');
    expect(() => frameioMediaUrl('https://169.254.169.254/latest')).toThrow();
    expect(() => frameioMediaUrl('http://assets.frame.io/x')).toThrow();
  });

  it('accepts a Frame.io source, its account named in the file ID, without new schema fields', () => {
    expect(mediaSchemas.import_launcher_media.safeParse({ requestId: crypto.randomUUID(), files: [{ provider: 'frameio', connectionId, fileId: `${account}:${video}`, version: created }] }).success).toBe(true);
    expect(mediaSchemas.import_launcher_media.safeParse({ requestId: crypto.randomUUID(), files: [{ provider: 'frameio', connectionId, fileId: video, version: created, accountId: account }] }).success).toBe(false);
  });
});

describe('Frame.io inventory', () => {
  it('opens the only account on its projects, then lists media with version stacks and without uploads in progress', async () => {
    const calls: { url: string; auth: string | null }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, auth: new Headers(init?.headers).get('authorization') });
      if (url === 'https://api.frame.io/v4/accounts?page_size=50') return json({ data: [{ id: account, display_name: 'Nordlicht' }] });
      if (url.startsWith(`https://api.frame.io/v4/accounts/${account}/projects?`)) return json({ data: [{ id: project, name: 'UGC', root_folder_id: root, status: 'active' }], links: { next: null } });
      if (url.startsWith(`https://api.frame.io/v4/accounts/${account}/folders/${root}/children?`)) return json({
        data: [
          { id: sub, name: 'Hooks', type: 'folder' },
          file(video, 'concept-a_hook1.mp4'),
          { id: 'f1000000-0000-4000-8000-000000000001', name: 'stack', type: 'version_stack', head_version: file(stackHead, 'concept-a_hook2.mov', { media_type: 'video/quicktime' }) },
          file('d1000000-0000-4000-8000-000000000003', 'uploading.mp4', { status: 'created' }),
          file('d1000000-0000-4000-8000-000000000004', 'brief.pdf', { media_type: 'application/pdf' }),
        ],
        links: { next: `/v4/accounts/${account}/folders/${root}/children?after=abc` },
      });
      throw new Error('Unexpected fetch ' + url);
    }));
    const db = await sql();
    const projects = await listCloud(db, env, owner, { connectionId, folder: '' }) as any;
    expect(projects.files).toEqual([expect.objectContaining({ name: 'UGC', folder: true, browse: { folder: `frameio:folder:${account}:${root}` } })]);
    const page = await listCloud(db, env, owner, { connectionId, folder: projects.files[0].browse.folder }) as any;
    expect(page.files.map((f: any) => [f.name, f.folder])).toEqual([['Hooks', true], ['concept-a_hook1.mp4', false], ['concept-a_hook2.mov', false]]);
    expect(page.files[2].source).toEqual({ provider: 'frameio', connectionId, fileId: `${account}:${stackHead}`, version: created });
    expect(typeof page.cursor).toBe('string');
    expect(page.cursor).not.toContain('abc');
    expect(calls.every(c => c.url.startsWith('https://api.frame.io/') && c.auth === `Bearer ${token}`)).toBe(true);
  });

  it('follows an f.io short link to its share and lists the shared assets', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://f.io/GGa9wPw5') return new Response(null, { status: 302, headers: { location: `https://next.frame.io/share/${share}/` } });
      if (url === 'https://api.frame.io/v4/accounts?page_size=50') return json({ data: [{ id: 'a1000000-0000-4000-8000-000000000009', display_name: 'Other' }, { id: account, display_name: 'Nordlicht' }] });
      if (url === `https://api.frame.io/v4/accounts/a1000000-0000-4000-8000-000000000009/shares/${share}`) return json({ errors: [] }, 404);
      if (url === `https://api.frame.io/v4/accounts/${account}/shares/${share}`) return json({ data: { id: share } });
      if (url.startsWith(`https://api.frame.io/v4/accounts/${account}/shares/${share}/assets?`)) return json({ data: [file(video, 'UGC 01.mp4')], links: { next: null } });
      throw new Error('Unexpected fetch ' + url);
    }));
    const page = await listCloud(await sql(), env, owner, { connectionId, folder: 'https://f.io/GGa9wPw5' }) as any;
    expect(page.files).toEqual([expect.objectContaining({ name: 'UGC 01.mp4', source: expect.objectContaining({ fileId: `${account}:${video}` }) })]);
  });
});

describe('Frame.io originals', () => {
  const source: SourceFile = { provider: 'frameio', connectionId, fileId: `${account}:${video}`, version: created };

  it('downloads the original through its signed link, without sending our token', async () => {
    const seen: { url: string; auth: string | null }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      seen.push({ url, auth: new Headers(init?.headers).get('authorization') });
      if (url === `https://api.frame.io/v4/accounts/${account}/files/${video}?include=media_links.original`)
        return json({ data: file(video, 'a.mp4', { media_links: { original: { download_url: 'https://assets.frame.io/original/a.mp4?sig=1' } } }) });
      if (url === 'https://assets.frame.io/original/a.mp4?sig=1') return new Response('bytes', { status: 200 });
      throw new Error('Unexpected fetch ' + url);
    }));
    const response = await sourceDownload(await sql(), env, owner, source, 5);
    expect(await response.text()).toBe('bytes');
    expect(seen.at(-1)).toEqual({ url: 'https://assets.frame.io/original/a.mp4?sig=1', auth: null });
  });

  it('refuses a file without an original link, another version, or an unsupported host', async () => {
    const respond = (data: unknown) => vi.stubGlobal('fetch', vi.fn(async () => json({ data })));
    respond(file(video, 'a.mp4', { media_links: { original: { download_url: null } } }));
    await expect(sourceDownload(await sql(), env, owner, source)).rejects.toMatchObject({ code: 'SOURCE_ACCESS' });
    respond(file(video, 'a.mp4', { created_at: '2026-10-21T00:00:00Z', media_links: { original: { download_url: 'https://assets.frame.io/a' } } }));
    await expect(sourceDownload(await sql(), env, owner, source)).rejects.toMatchObject({ code: 'SOURCE_CHANGED' });
    respond(file(video, 'a.mp4', { media_links: { original: { download_url: 'https://example.com/a' } } }));
    await expect(sourceDownload(await sql(), env, owner, source)).rejects.toMatchObject({ code: 'SOURCE_ACCESS' });
  });

  it('checks size and kind before an import', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ data: file(video, 'huge.mp4', { file_size: 600_000_000 }) })));
    await expect(sourceMetadata(await sql(), env, owner, source)).rejects.toMatchObject({ code: 'MEDIA_SIZE' });
    vi.stubGlobal('fetch', vi.fn(async () => json({ data: file(video, 'ok.mp4') })));
    expect(await sourceMetadata(await sql(), env, owner, source)).toMatchObject({ name: 'ok.mp4', byteLength: 1_000_000, mimeType: 'video/mp4', source });
  });

  it('maps a provider rate limit to a retry after its delay', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 429, headers: { 'retry-after': '12' } })));
    await expect(sourceMetadata(await sql(), env, owner, source)).rejects.toMatchObject({ code: 'SOURCE_RETRY', retryAfter: 12 });
  });
});
