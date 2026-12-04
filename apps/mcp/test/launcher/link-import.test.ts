import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptToken } from '../../src/crypto';
import type { Sql } from '../../src/db';
import type { BoundAccount, Env } from '../../src/types';

const imported = vi.hoisted(() => ({ calls: [] as { requestId: string; sources: unknown[] }[], saved: [] as string[] }));
vi.mock('../../src/launcher/media-store', () => ({
  importSelection: vi.fn(async (_sql: unknown, _env: unknown, _owner: unknown, requestId: string, sources: unknown[]) => {
    imported.calls.push({ requestId, sources });
    return { import: { id: 'import-1', state: 'importing' }, files: sources.map((_, i) => ({ id: `media-${i}`, state: 'queued' })) };
  }),
  importView: vi.fn(async (_sql: unknown, _owner: unknown, id: string) => ({ import: { id, state: 'ready' }, files: imported.saved.map((name, i) => ({ id: `saved-${i}`, name, state: 'ready' })) })),
}));
const { importFromLinks, linkProvider, nameGroups } = await import('../../src/launcher/link-import');

const owner = { orgId: '51000000-0000-4000-8000-000000000001', workspaceId: '51000000-0000-4000-8000-000000000002', clerkUserId: 'user_link', plan: 'pro' } as BoundAccount;
const env = { TOKEN_ENCRYPTION_KEY: 'd'.repeat(64), APP_BASE_URL: 'https://app.example', LAUNCHER_FRAMEIO_CLIENT_ID: 'id', LAUNCHER_FRAMEIO_CLIENT_SECRET: 'secret' } as Env;
const frameioConnection = '51000000-0000-4000-8000-000000000003';
const driveConnection = '51000000-0000-4000-8000-000000000004';
const dropboxConnection = '51000000-0000-4000-8000-000000000005';
const olderDrive = '51000000-0000-4000-8000-000000000006';
const account = 'a2000000-0000-4000-8000-000000000001';
const project = 'b2000000-0000-4000-8000-000000000001';
const root = 'c2000000-0000-4000-8000-000000000001';
const created = '2026-10-20T10:00:00Z';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function database(options: { providers?: string[]; prior?: boolean; drives?: string[] } = {}) {
  const providers = options.providers ?? ['frameio', 'google_drive'];
  const encrypted = await encryptToken(JSON.stringify({ access_token: 't', refresh_token: 'r', expires_at: Date.now() + 600_000 }), env.TOKEN_ENCRYPTION_KEY!);
  return vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join('');
    if (query.includes('launcher_admit_cost')) return [{ admitted: true }];
    if (query.startsWith('SELECT id FROM launcher_imports')) return options.prior ? [{ id: 'import-prior' }] : [];
    if (query.startsWith('SELECT id,scopes,provider_account_id FROM launcher_connections')) {
      const provider = values.find(v => typeof v === 'string' && ['frameio', 'google_drive', 'dropbox', 'figma'].includes(v as string));
      if (!providers.includes(provider as string)) return [];
      return provider === 'frameio' ? [{ id: frameioConnection, scopes: [] }] : provider === 'dropbox' ? [{ id: dropboxConnection, scopes: [] }] : (options.drives ?? [driveConnection]).map(id => ({ id, scopes: ['https://www.googleapis.com/auth/drive.file'] }));
    }
    if (query.includes("provider='keepeek'")) return [];
    if (query.startsWith('SELECT c.* FROM launcher_connections')) {
      const drive = [driveConnection, olderDrive].find(id => values.includes(id));
      if (drive) return [{ id: drive, provider: 'google_drive', scopes: ['https://www.googleapis.com/auth/drive.file'], encrypted_credentials: encrypted }];
      if (values.includes(dropboxConnection)) return [{ id: dropboxConnection, provider: 'dropbox', scopes: [], encrypted_credentials: encrypted }];
      return [{ id: frameioConnection, provider: 'frameio', scopes: [], encrypted_credentials: encrypted }];
    }
    throw new Error(`Unexpected SQL: ${query}`);
  }) as unknown as Sql;
}
const media = (n: number, name: string, extra: Record<string, unknown> = {}) => ({
  id: `d2000000-0000-4000-8000-00000000000${n}`, name, type: 'file', media_type: 'video/mp4', file_size: 2_000_000, created_at: created, status: 'transcoded', ...extra,
});

beforeEach(() => { imported.calls.length = 0; imported.saved.length = 0; });
afterEach(() => vi.unstubAllGlobals());

describe('link import', () => {
  it('recognises each source from its link', () => {
    expect(linkProvider('https://f.io/abc')).toBe('frameio');
    expect(linkProvider(`https://next.frame.io/project/${project}`)).toBe('frameio');
    expect(linkProvider('https://www.dropbox.com/scl/fo/x/y')).toBe('dropbox');
    expect(linkProvider('https://www.figma.com/design/AbC/x')).toBe('figma');
    expect(linkProvider('https://drive.google.com/drive/folders/x')).toBe('google_drive');
    expect(linkProvider('https://wetransfer.com/x')).toBeNull();
  });

  it('suggests concept groups from file names, and nothing when names do not group', () => {
    expect(nameGroups(['Concept-A_hook1.mp4', 'Concept-A_hook2.mp4', 'concept-b_hook1.mp4', 'concept-b_hook2.mov'])).toEqual([
      { concept: 'concept a', files: ['Concept-A_hook1.mp4', 'Concept-A_hook2.mp4'] },
      { concept: 'concept b', files: ['concept-b_hook1.mp4', 'concept-b_hook2.mov'] },
    ]);
    expect(nameGroups(['summer.mp4', 'winter.mp4'])).toEqual([]);
    expect(nameGroups(['ugc_1.mp4', 'ugc_2.mp4'])).toEqual([]);
  });

  it('keeps the ratio versions of one creative in the same concept', () => {
    expect(nameGroups(['GMA_Hero_9x16_v1.mp4', 'GMA_Hero_1x1_v1.mp4', 'GMA_Hero_9x16_v2.mp4', 'GMA_Hero_1x1_v2.mp4', 'GMA_Promo_9x16.mp4', 'GMA_Promo_1080x1080.mp4'])).toEqual([
      { concept: 'gma hero', files: ['GMA_Hero_9x16_v1.mp4', 'GMA_Hero_1x1_v1.mp4', 'GMA_Hero_9x16_v2.mp4', 'GMA_Hero_1x1_v2.mp4'] },
      { concept: 'gma promo', files: ['GMA_Promo_9x16.mp4', 'GMA_Promo_1080x1080.mp4'] },
    ]);
    expect(nameGroups(['GMA_Static_1x1.png', 'GMA_Static_4x5.png', 'GMA_Static_9x16.png', 'GMA_Static_16x9.png', 'GMA_Static_2x3.png'])).toEqual([]);
  });

  it('keeps a decimal ratio such as 1.91x1 inside its creative', () => {
    const kit = ['GMA_Hero_1x1.mp4', 'GMA_Hero_4x5.mp4', 'GMA_Hero_9x16.mp4', 'GMA_Hero_16x9.mp4', 'GMA_Hero_2x3.mp4', 'GMA_Static_1x1.jpg', 'GMA_Static_4x5.jpg',
      'GMA_Static_9x16.jpg', 'GMA_Static_16x9.jpg', 'GMA_Static_2x3.jpg', 'GMA_Static_1.91x1.jpg', 'GMA_Logo_1x1.png', 'GMA_Logo_4x1.png'];
    expect(nameGroups(kit)).toEqual([
      { concept: 'gma hero', files: kit.slice(0, 5) },
      { concept: 'gma static', files: kit.slice(5, 11) },
      { concept: 'gma logo', files: kit.slice(11) },
    ]);
    expect(nameGroups(['GMA_Static_1.91x1_v2.jpg', 'GMA_Static_1x1_v2.jpg', 'GMA_Promo_1.91x1.jpg', 'GMA_Promo_1x1.jpg'])).toEqual([
      { concept: 'gma static', files: ['GMA_Static_1.91x1_v2.jpg', 'GMA_Static_1x1_v2.jpg'] },
      { concept: 'gma promo', files: ['GMA_Promo_1.91x1.jpg', 'GMA_Promo_1x1.jpg'] },
    ]);
    expect(nameGroups(['Hero_v1.2.mp4', 'Hero_v1.3.mp4', 'Promo_v1.mp4', 'Promo_v2.mp4'])).toEqual([
      { concept: 'hero v1', files: ['Hero_v1.2.mp4', 'Hero_v1.3.mp4'] },
      { concept: 'promo', files: ['Promo_v1.mp4', 'Promo_v2.mp4'] },
    ]);
  });

  it('imports the images and videos of a Frame.io folder in one call, without subfolders or other files', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://api.frame.io/v4/accounts?page_size=50') return json({ data: [{ id: account, display_name: 'Nordlicht' }] });
      if (url === `https://api.frame.io/v4/accounts/${account}/projects/${project}`) return json({ data: { id: project, name: 'UGC', root_folder_id: root } });
      if (url.startsWith(`https://api.frame.io/v4/accounts/${account}/folders/${root}/children?`)) return json({
        data: [
          { id: 'c2000000-0000-4000-8000-000000000009', name: 'Archive', type: 'folder' },
          media(1, 'concept-a_hook1.mp4'), media(2, 'concept-a_hook2.mp4'), media(3, 'concept-b_hook1.mp4'), media(4, 'concept-b_hook2.mp4'),
          media(5, 'notes.pdf', { media_type: 'application/pdf' }),
          media(6, 'master.mov', { media_type: 'video/quicktime', file_size: 900_000_000 }),
        ],
        links: { next: null },
      });
      throw new Error('Unexpected fetch ' + url);
    }));
    const requestId = crypto.randomUUID();
    const result = await importFromLinks(await database(), env, owner, { requestId, links: [`https://next.frame.io/project/${project}`] }) as any;
    expect(result.status).toBe('importing');
    expect(imported.calls).toHaveLength(1);
    expect(imported.calls[0].requestId).toBe(requestId);
    expect(imported.calls[0].sources).toEqual([1, 2, 3, 4].map(n => ({ provider: 'frameio', connectionId: frameioConnection, fileId: `${account}:d2000000-0000-4000-8000-00000000000${n}`, version: created })));
    expect(result.links).toEqual([{ link: `https://next.frame.io/project/${project}`, provider: 'frameio', mediaFound: 4, subfolders: ['Archive'] }]);
    expect(result.skipped).toMatchObject({ count: 1, names: ['master.mov'] });
    expect(result.suggestedGroups).toHaveLength(2);
  });

  it('keeps only the file named by a Frame.io file link', async () => {
    const file = 'd2000000-0000-4000-8000-000000000002';
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://api.frame.io/v4/accounts?page_size=50') return json({ data: [{ id: account, display_name: 'Nordlicht' }] });
      if (url === `https://api.frame.io/v4/accounts/${account}/projects/${project}`) return json({ data: { id: project, name: 'UGC', root_folder_id: root } });
      if (url === `https://api.frame.io/v4/accounts/${account}/files/${file}`) return json({ data: { ...media(2, 'b.mp4'), parent_id: root, project_id: project } });
      if (url.startsWith(`https://api.frame.io/v4/accounts/${account}/folders/${root}/children?`)) return json({ data: [media(1, 'a.mp4'), media(2, 'b.mp4')], links: { next: null } });
      throw new Error('Unexpected fetch ' + url);
    }));
    await importFromLinks(await database(), env, owner, { requestId: crypto.randomUUID(), links: [`https://next.frame.io/project/${project}/view/${file}`] });
    expect(imported.calls[0].sources).toEqual([expect.objectContaining({ fileId: `${account}:${file}` })]);
  });

  it('asks to connect a missing source, sends an old Drive connection to the new sign-in and refuses unknown hosts, without importing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no provider call expected'); }));
    const result = await importFromLinks(await database({ providers: ['google_drive'] }), env, owner, {
      requestId: crypto.randomUUID(),
      links: ['https://f.io/abc', 'https://drive.google.com/drive/folders/abc', 'https://wetransfer.com/x'],
    }) as any;
    expect(result.status).toBe('action_required');
    expect(imported.calls).toHaveLength(0);
    expect(result.blocked).toEqual([
      expect.objectContaining({ provider: 'frameio', status: 'connect_required', connectUrl: expect.stringContaining('https://app.example/') }),
      expect.objectContaining({ provider: 'google_drive', status: 'connect_required', connectUrl: expect.stringContaining('https://app.example/') }),
      expect.objectContaining({ link: 'https://wetransfer.com/x', status: 'unsupported' }),
    ]);
  });

  it('keeps only the file a Dropbox folder link previews', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.dropboxapi.com/2/files/list_folder') {
        expect(JSON.parse(String(init?.body))).toMatchObject({ path: '/GMA_Launch_Oct26' });
        return json({ entries: [
          { '.tag': 'folder', id: 'id:sub', name: 'Archive' },
          { '.tag': 'file', id: 'id:a', name: 'GMA_Hero_9x16.mp4', size: 2582779, rev: 'r1' },
          { '.tag': 'file', id: 'id:b', name: 'GMA_Hero_16x9.mp4', size: 3011148, rev: 'r2' },
        ], has_more: false });
      }
      throw new Error('Unexpected fetch ' + url);
    }));
    const result = await importFromLinks(await database({ providers: ['dropbox'] }), env, owner, { requestId: crypto.randomUUID(), links: ['https://www.dropbox.com/home/GMA_Launch_Oct26?preview=GMA_Hero_16x9.mp4'] }) as any;
    expect(imported.calls[0].sources).toEqual([expect.objectContaining({ provider: 'dropbox', fileId: 'id:b', version: 'r2' })]);
    expect(result.links).toEqual([{ link: 'https://www.dropbox.com/home/GMA_Launch_Oct26?preview=GMA_Hero_16x9.mp4', provider: 'dropbox', mediaFound: 1 }]);
  });

  it('does not offer Frame.io before its credentials are configured', async () => {
    const result = await importFromLinks(await database({ providers: [] }), { ...env, LAUNCHER_FRAMEIO_CLIENT_ID: undefined } as Env, owner, { requestId: crypto.randomUUID(), links: ['https://f.io/abc'] }) as any;
    expect(result.blocked).toEqual([expect.objectContaining({ provider: 'frameio', status: 'unsupported' })]);
  });

  it('returns the saved import when the same request is retried', async () => {
    const result = await importFromLinks(await database({ prior: true }), env, owner, { requestId: crypto.randomUUID(), links: ['https://f.io/abc'] }) as any;
    expect(result).toMatchObject({ status: 'importing', import: { id: 'import-prior' } });
    expect(imported.calls).toHaveLength(0);
  });

  it('suggests the same groups again when the same request is retried', async () => {
    imported.saved.push('GMA_Hero_9x16.mp4', 'GMA_Hero_1x1.mp4', 'GMA_Logo_1x1.png', 'GMA_Logo_4x1.png');
    const result = await importFromLinks(await database({ prior: true }), env, owner, { requestId: crypto.randomUUID(), links: ['https://f.io/abc'] }) as any;
    expect(result.suggestedGroups).toEqual([
      { concept: 'gma hero', files: ['GMA_Hero_9x16.mp4', 'GMA_Hero_1x1.mp4'] },
      { concept: 'gma logo', files: ['GMA_Logo_1x1.png', 'GMA_Logo_4x1.png'] },
    ]);
    expect(result.groupsNote).toMatch(/Ratio tokens/);
    expect(imported.calls).toHaveLength(0);
  });
});
