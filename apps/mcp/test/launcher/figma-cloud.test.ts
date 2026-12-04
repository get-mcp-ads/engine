import { afterEach, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { decryptToken, encryptToken } from '../../src/crypto';
import type { Sql } from '../../src/db';
import type { BoundAccount, Env } from '../../src/types';
import { disconnectSource } from '../../src/launcher/media-control';
import { importSelection } from '../../src/launcher/media-store';
import { mediaSchemas } from '../../src/launcher/media-tools';
import { SOURCE_HTML } from '../../src/launcher/source-app';
import {
  cloudToken,
  listCloud,
  sourceDownload,
  sourceMetadata,
  sourceThumbnail,
  type SourceFile,
} from '../../src/launcher/cloud';

const owner = {
  orgId: '31000000-0000-4000-8000-000000000001',
  workspaceId: '31000000-0000-4000-8000-000000000002',
  clerkUserId: 'user_figma',
  plan: 'enterprise',
} as BoundAccount;
const env = {
  TOKEN_ENCRYPTION_KEY: 'f'.repeat(64),
  LAUNCHER_FIGMA_CLIENT_ID: 'fixture-figma-client',
} as Env;
const refreshEnv = {
  ...env,
  LAUNCHER_FIGMA_CLIENT_ID: 'fixture-figma-client',
  LAUNCHER_FIGMA_CLIENT_SECRET: 'fixture-figma-secret',
} as Env;
const connectionId = '31000000-0000-4000-8000-000000000003';
const grantId = '31000000-0000-4000-8000-000000000006';
const fileKey = 'AbC123DesignFile';
const nodeId = '10:20';
const version = '4567890123';
const accessToken = 'private-figma-access-token';
const source: SourceFile = { provider: 'figma', connectionId, fileId: `${fileKey}:${nodeId}`, version };
const renderedUrl = 'https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/creative.png';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6bOQAAAAASUVORK5CYII=', 'base64');
const frame = {
  id: nodeId,
  name: 'Summer creative',
  type: 'FRAME',
  absoluteBoundingBox: { x: 0, y: 0, width: 1080, height: 1350 },
  children: [],
};
const fileDocument = {
  name: 'Campaign creatives',
  version,
  document: {
    id: '0:0',
    type: 'DOCUMENT',
    name: 'Document',
    children: [{ id: '0:1', type: 'CANVAS', name: 'Ads', children: [frame] }],
  },
};

async function connection(options: { provider?: string; scopes?: string[]; caller?: BoundAccount } = {}) {
  const caller = options.caller ?? owner;
  const encrypted = await encryptToken(JSON.stringify({
    access_token: accessToken,
    expires_at: Date.now() + 600_000,
  }), env.TOKEN_ENCRYPTION_KEY!);
  const sql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join('');
    if (query.includes('launcher_admit_cost')) return [{ admitted: true }];
    if (query.includes('launcher_connections')) {
      expect(values).toContain(caller.orgId);
      expect(values).toContain(caller.workspaceId);
      return [{
        id: query.startsWith('SELECT g.*') ? grantId : connectionId,
        provider: options.provider ?? 'figma',
        scopes: options.scopes ?? ['current_user:read', 'file_content:read'],
        encrypted_credentials: encrypted,
        revision: 1,
        refresh_required: false,
        refreshing: false,
      }];
    }
    throw new Error(`Unexpected SQL: ${query}`);
  });
  return sql as unknown as Sql;
}

async function expiredConnection() {
  const original = await encryptToken(JSON.stringify({
    access_token: 'expired-figma-access', refresh_token: 'old-figma-refresh', expires_at: 0,
  }), env.TOKEN_ENCRYPTION_KEY!);
  let encrypted = original;
  let revision = 1;
  let writes = 0;
  let released = false;
  const sql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join('');
    if (query.startsWith('SELECT c.*')) {
      expect(values).toContain(owner.orgId);
      expect(values).toContain(owner.workspaceId);
      return [{
        id: connectionId, provider: 'figma', scopes: ['current_user:read', 'file_content:read'],
        encrypted_credentials: encrypted,
      }];
    }
    if (query.startsWith('SELECT g.*')) {
      expect(values).toContain(owner.orgId);
      expect(values).toContain(owner.workspaceId);
      expect(values).toContain(env.LAUNCHER_FIGMA_CLIENT_ID);
      return [{
        id: grantId, scopes: ['current_user:read', 'file_content:read'],
        encrypted_credentials: encrypted, revision, refresh_required: false, refreshing: false,
      }];
    }
    if (query.startsWith('UPDATE launcher_figma_grants SET encrypted_credentials=')) {
      expect(values).toContain(grantId);
      expect(values).toContain(revision);
      expect(values).toContain(original);
      encrypted = String(values[0]);
      revision++;
      writes++;
      return [{ id: grantId }];
    }
    if (query.startsWith('UPDATE launcher_figma_grants SET refresh_lease=NULL')) {
      released = true;
      return [];
    }
    if (query.startsWith('UPDATE launcher_figma_grants SET refresh_lease=')) {
      expect(values).toContain(owner.orgId);
      expect(values).toContain(owner.workspaceId);
      expect(values).toContain(grantId);
      return [{ id: grantId }];
    }
    throw new Error(`Unexpected refresh SQL: ${query}`);
  }) as unknown as Sql;
  return { sql, state: () => ({ encrypted, original, writes, released }) };
}

function provider(options: {
  returnedVersion?: string;
  renderUrl?: string | null;
  size?: string;
  cdnStatus?: number;
  cdnHeaders?: Record<string, string>;
  headStatus?: number;
} = {}) {
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    expect(init?.redirect).toBe('manual');
    if (url.hostname === 'api.figma.com') {
      expect(headers.get('authorization')).toBe(`Bearer ${accessToken}`);
      if (url.pathname === `/v1/files/${fileKey}`) return Response.json(fileDocument);
      if (url.pathname === `/v1/files/${fileKey}/nodes`) return Response.json({
        name: fileDocument.name,
        version: options.returnedVersion ?? version,
        nodes: { [nodeId]: { document: frame } },
      });
      if (url.pathname === `/v1/images/${fileKey}`) return Response.json({
        images: { [nodeId]: options.renderUrl === undefined ? renderedUrl : options.renderUrl },
      });
      throw new Error(`Unexpected Figma endpoint: ${url.href}`);
    }
    expect(url.href).toBe(renderedUrl);
    expect(headers.has('authorization')).toBe(false);
    expect(headers.has('x-figma-token')).toBe(false);
    if (init?.method === 'HEAD' && options.headStatus) {
      return new Response(null, { status: options.headStatus });
    }
    if (headers.get('range')) {
      expect(headers.get('range')).toBe('bytes=0-0');
      return new Response(png.subarray(0, 1), {
        status: 206,
        headers: { 'content-range': `bytes 0-0/${png.length}`, 'content-length': '1', 'content-type': 'image/png' },
      });
    }
    const responseHeaders = {
      'content-type': 'image/png',
      'content-length': options.size ?? String(png.length),
      ...options.cdnHeaders,
    };
    return new Response(init?.method === 'HEAD' ? null : png, {
      status: options.cdnStatus ?? 200,
      headers: responseHeaders,
    });
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

afterEach(() => vi.unstubAllGlobals());

describe('Figma cloud media boundary', () => {
  it.each([undefined, 'current_user:read file_content:read', 'current_user:read,\tfile_content:read'])(
    'refreshes expired Figma access with Basic authentication and persists rotated credentials (scope: %s)',
    async scope => {
      const connection = await expiredConnection();
      const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        const headers = new Headers(init?.headers);
        expect(init?.redirect).toBe('manual');
        if (url.pathname === '/v1/oauth/token') {
          expect(url.href).toBe('https://api.figma.com/v1/oauth/token');
          expect(init?.method).toBe('POST');
          expect(headers.get('authorization')).toBe(
            'Basic ' + Buffer.from('fixture-figma-client:fixture-figma-secret').toString('base64'),
          );
          expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded');
          const body = new URLSearchParams(String(init?.body));
          expect(Object.fromEntries(body)).toEqual({
            grant_type: 'refresh_token', refresh_token: 'old-figma-refresh',
          });
          expect(String(init?.body)).not.toContain('fixture-figma-secret');
          return Response.json({
            access_token: 'new-figma-access', refresh_token: 'rotated-figma-refresh',
            expires_in: 3600, ...(scope === undefined ? {} : { scope }),
          });
        }
        if (url.pathname === `/v1/images/${fileKey}`) {
          expect(headers.get('authorization')).toBe('Bearer new-figma-access');
          expect(url.searchParams.get('version')).toBe(version);
          return Response.json({ images: { [nodeId]: renderedUrl } });
        }
        expect(url.href).toBe(renderedUrl);
        expect(headers.has('authorization')).toBe(false);
        return new Response(png, { headers: { 'content-type': 'image/png' } });
      });
      vi.stubGlobal('fetch', fetcher);
      const started = Date.now();
      const downloaded = await sourceDownload(connection.sql, refreshEnv, owner, source, png.length);
      expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(png);
      const saved = connection.state();
      expect(saved).toMatchObject({ writes: 1, released: true });
      expect(saved.encrypted).not.toContain('new-figma-access');
      expect(saved.encrypted).not.toContain('rotated-figma-refresh');
      const credentials = JSON.parse(await decryptToken(saved.encrypted, env.TOKEN_ENCRYPTION_KEY!));
      expect(credentials).toMatchObject({ access_token: 'new-figma-access', refresh_token: 'rotated-figma-refresh' });
      expect(credentials.expires_at).toBeGreaterThanOrEqual(started + 3_600_000);
      expect((await cloudToken(connection.sql, refreshEnv, owner, connectionId, 'figma')).token).toBe('new-figma-access');
      expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/oauth/'))).toHaveLength(1);
    },
  );

  it('rejects an explicitly empty Figma refresh scope without persisting or using the new token', async () => {
    const connection = await expiredConnection();
    const fetcher = vi.fn(async () => Response.json({
      access_token: 'unusable-new-access', refresh_token: 'unusable-new-refresh', expires_in: 3600, scope: '',
    }));
    vi.stubGlobal('fetch', fetcher);
    await expect(sourceDownload(connection.sql, refreshEnv, owner, source, png.length))
      .rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const saved = connection.state();
    expect(saved).toMatchObject({ writes: 0, released: true });
    expect(saved.encrypted).toBe(saved.original);
  });

  it('lists a file as selectable PNG frames without rendering or downloading originals', async () => {
    const fetcher = provider();
    const result = await listCloud(await connection(), env, owner, {
      connectionId,
      folder: `https://www.figma.com/design/${fileKey}/Campaign-creatives`,
    });
    expect(result.files).toContainEqual(expect.objectContaining({
      mimeType: 'image/png',
      folder: false,
      source,
    }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(new URL(String(fetcher.mock.calls[0][0])).pathname).toBe(`/v1/files/${fileKey}`);
    expect(JSON.stringify(result)).not.toContain(accessToken);
    expect(JSON.stringify(result)).not.toContain(renderedUrl);
  });

  it('normalizes a frame link node ID before calling Figma', async () => {
    const fetcher = provider();
    const result = await listCloud(await connection(), env, owner, {
      connectionId,
      folder: `https://www.figma.com/design/${fileKey}/Campaign?node-id=10-20`,
    });
    expect(result.files).toHaveLength(1);
    expect(result.files[0].source).toEqual(source);
    const request = new URL(String(fetcher.mock.calls[0][0]));
    expect(request.pathname).toBe(`/v1/files/${fileKey}/nodes`);
    expect(request.searchParams.get('ids')).toBe(nodeId);
  });

  it('paginates a large Figma file at its original version and refuses a cursor for another file', async () => {
    const inventory = {
      ...fileDocument,
      document: { ...fileDocument.document, children: [{
        id: '0:1', type: 'CANVAS', name: 'Ads',
        children: Array.from({ length: 51 }, (_, index) => ({ ...frame, id: `10:${index + 1}` })),
      }] },
    };
    const fetcher = vi.fn(async () => Response.json(inventory));
    vi.stubGlobal('fetch', fetcher);
    const sql = await connection();
    const folder = `https://www.figma.com/design/${fileKey}/Campaign`;
    const first = await listCloud(sql, env, owner, { connectionId, folder });
    expect(first.files).toHaveLength(50);
    expect(first.cursor).toBeTruthy();
    const second = await listCloud(sql, env, owner, { connectionId, folder, cursor: first.cursor! });
    expect(second.files).toHaveLength(1);
    expect(second.cursor).toBeNull();
    const requests = fetcher.mock.calls as unknown as Array<[string | URL, RequestInit]>;
    expect(new URL(String(requests[1][0])).searchParams.get('version')).toBe(version);
    await expect(listCloud(sql, env, owner, {
      connectionId, folder: 'https://www.figma.com/design/OtherFile/Other', cursor: first.cursor!,
    })).rejects.toMatchObject({ code: 'SOURCE_CURSOR' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('measures the exact selected PNG export without exposing or downloading its signed URL', async () => {
    const fetcher = provider();
    const result = await sourceMetadata(await connection(), env, owner, source);
    expect(result).toMatchObject({
      mimeType: 'image/png',
      byteLength: png.length,
      folder: false,
      version,
      source,
    });
    const apiRequests = fetcher.mock.calls.filter(([url]) => String(url).startsWith('https://api.figma.com/'));
    expect(apiRequests.length).toBeGreaterThanOrEqual(2);
    for (const [url] of apiRequests) expect(new URL(String(url)).searchParams.get('version')).toBe(version);
    const exportRequest = apiRequests.map(([url]) => new URL(String(url))).find(url => url.pathname.startsWith('/v1/images/'))!;
    expect(exportRequest.searchParams.get('ids')).toBe(nodeId);
    expect(exportRequest.searchParams.get('format')).toBe('png');
    expect(exportRequest.searchParams.get('scale')).toBe('1');
    expect(fetcher.mock.calls.filter(([url]) => String(url) === renderedUrl).map(([, init]) => init?.method)).toEqual(['HEAD']);
    expect(JSON.stringify(result)).not.toContain(renderedUrl);
    expect(JSON.stringify(result)).not.toContain(accessToken);
  });

  it('reads only a one-byte range to measure signed exports that refuse HEAD', async () => {
    const fetcher = provider({ headStatus: 403 });
    const result = await sourceMetadata(await connection(), env, owner, source);
    expect(result.byteLength).toBe(png.length);
    const contentCalls = fetcher.mock.calls.filter(([url]) => String(url) === renderedUrl);
    expect(contentCalls).toHaveLength(2);
    expect(contentCalls[0][1]?.method).toBe('HEAD');
    expect(new Headers(contentCalls[1][1]?.headers).get('range')).toBe('bytes=0-0');
  });

  it('reuses the server-frozen export during background transfer without rerendering on Figma', async () => {
    const fetcher = provider();
    const sql = await connection();
    const frozen = await sourceMetadata(sql, env, owner, source);
    fetcher.mockClear();
    const replay = await sourceMetadata(sql, env, owner, frozen.source);
    const response = await sourceDownload(sql, env, owner, frozen.source, frozen.byteLength);
    expect(replay).toMatchObject({ byteLength: png.length, version, mimeType: 'image/png', source });
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
    expect(fetcher.mock.calls.every(([url]) => new URL(String(url)).hostname !== 'api.figma.com')).toBe(true);
    expect(JSON.stringify(frozen.source)).not.toContain(renderedUrl);
    expect(JSON.stringify(frozen.source)).not.toContain(accessToken);
  });

  it('refuses a frozen export copied to another workspace or selected node before requesting content', async () => {
    const fetcher = provider();
    const sql = await connection();
    const frozen = await sourceMetadata(sql, env, owner, source);
    const otherOwner = { ...owner, workspaceId: '31000000-0000-4000-8000-000000000099' };
    fetcher.mockClear();
    await expect(sourceDownload(await connection({ caller: otherOwner }), env, otherOwner, frozen.source, png.length))
      .rejects.toMatchObject({ code: 'SOURCE_ACCESS' });
    await expect(sourceDownload(sql, env, owner, { ...frozen.source, fileId: `${fileKey}:10:99` }, png.length))
      .rejects.toMatchObject({ code: 'SOURCE_ACCESS' });
    await expect(sourceDownload(sql, env, owner, { ...frozen.source, connectionId: '31000000-0000-4000-8000-000000000099' }, png.length))
      .rejects.toMatchObject({ code: 'SOURCE_ACCESS' });
    await expect(sourceDownload(sql, env, owner, { ...frozen.source, figmaExport: 'altered-ciphertext' }, png.length))
      .rejects.toMatchObject({ code: 'SOURCE_ACCESS' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('never accepts a server-only export snapshot in model-provided source arguments', () => {
    const request = { requestId: '31000000-0000-4000-8000-000000000005', files: [source] };
    expect(mediaSchemas.import_launcher_media.safeParse(request).success).toBe(true);
    expect(mediaSchemas.import_launcher_media.safeParse({
      ...request, files: [{ ...source, figmaExport: 'claimed-private-export' }],
    }).success).toBe(false);
    expect(mediaSchemas.preview_launcher_source_file.safeParse({
      source: { ...source, figmaExport: 'claimed-private-export' },
    }).success).toBe(false);
  });

  it('renews an expired private export snapshot using the same pinned Figma version', async () => {
    const fetcher = provider();
    const sql = await connection();
    const frozen = await sourceMetadata(sql, env, owner, source);
    const snapshot = JSON.parse(await decryptToken(frozen.source.figmaExport!, env.TOKEN_ENCRYPTION_KEY!));
    const expired = {
      ...frozen.source,
      figmaExport: await encryptToken(JSON.stringify({ ...snapshot, expires: Date.now() - 1 }), env.TOKEN_ENCRYPTION_KEY!),
    };
    fetcher.mockClear();
    const renewed = await sourceMetadata(sql, env, owner, expired);
    expect(renewed.source.figmaExport).not.toBe(expired.figmaExport);
    expect(renewed).toMatchObject({ byteLength: png.length, version });
    const apiRequests = fetcher.mock.calls.filter(([url]) => new URL(String(url)).hostname === 'api.figma.com');
    expect(apiRequests).toHaveLength(2);
    for (const [url] of apiRequests) expect(new URL(String(url)).searchParams.get('version')).toBe(version);
  });

  it('downloads the pinned version with no credentials on the image host', async () => {
    const fetcher = provider();
    const response = await sourceDownload(await connection(), env, owner, source, png.length);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
    const exportRequest = fetcher.mock.calls.map(([url]) => new URL(String(url))).find(url => url.pathname.startsWith('/v1/images/'))!;
    expect(exportRequest.searchParams.get('version')).toBe(version);
    expect(exportRequest.searchParams.get('ids')).toBe(nodeId);
    expect(exportRequest.searchParams.get('format')).toBe('png');
  });

  it('renders a reduced preview instead of fetching the full export as a thumbnail', async () => {
    const fetcher = provider();
    const result = await sourceThumbnail(await connection(), env, owner, source);
    expect(result.mimeType).toBe('image/png');
    expect(result.data).toBe(png.toString('base64'));
    const renders = fetcher.mock.calls.map(([url]) => new URL(String(url))).filter(url => url.pathname.startsWith('/v1/images/'));
    expect(renders.length).toBeGreaterThan(0);
    expect(renders.some(url => Number(url.searchParams.get('scale')) < 1)).toBe(true);
    for (const url of renders) expect(url.searchParams.get('version')).toBe(version);
  });

  it('rejects a metadata response for a different version before requesting a render', async () => {
    const fetcher = provider({ returnedVersion: 'newer-version' });
    await expect(sourceMetadata(await connection(), env, owner, source)).rejects.toThrow();
    expect(fetcher.mock.calls.every(([url]) => !String(url).includes('/v1/images/'))).toBe(true);
  });

  it('keeps an unrenderable frame visible as a failure instead of importing another node', async () => {
    const fetcher = provider({ renderUrl: null });
    await expect(sourceDownload(await connection(), env, owner, source, png.length)).rejects.toThrow();
    expect(fetcher.mock.calls.every(([url]) => new URL(String(url)).hostname === 'api.figma.com')).toBe(true);
  });

  it.each([
    'https://figma-alpha-api.s3.us-west-2.amazonaws.com.evil.example/creative.png',
    'https://127.0.0.1/creative.png',
    'http://figma-alpha-api.s3.us-west-2.amazonaws.com/images/creative.png',
    'https://user:secret@figma-alpha-api.s3.us-west-2.amazonaws.com/images/creative.png',
  ])('refuses an unsafe render URL before making a content request: %s', async renderUrl => {
    const fetcher = provider({ renderUrl });
    await expect(sourceDownload(await connection(), env, owner, source, png.length)).rejects.toThrow();
    expect(fetcher.mock.calls.every(([url]) => new URL(String(url)).hostname === 'api.figma.com')).toBe(true);
  });

  it('does not follow an image-host redirect to an arbitrary destination', async () => {
    const fetcher = provider({
      cdnStatus: 302,
      cdnHeaders: { location: 'https://untrusted.example/creative.png' },
    });
    await expect(sourceDownload(await connection(), env, owner, source, png.length)).rejects.toThrow();
    expect(fetcher.mock.calls.every(([url]) => !String(url).includes('untrusted.example'))).toBe(true);
  });

  it.each(['0', '-1', 'not-a-size', '20000001'])('refuses an unusable PNG size before reservation: %s', async size => {
    provider({ size });
    await expect(sourceMetadata(await connection(), env, owner, source)).rejects.toThrow();
  });

  it('does not reuse another provider connection for Figma access', async () => {
    const fetcher = provider();
    await expect(sourceMetadata(await connection({ provider: 'dropbox' }), env, owner, source)).rejects.toMatchObject({
      code: 'SOURCE_RECONNECT',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('refuses a Figma connection missing content permission before any provider request', async () => {
    const fetcher = provider();
    await expect(cloudToken(await connection({ scopes: ['current_user:read'] }), env, owner, connectionId, 'figma')).rejects.toMatchObject({
      code: 'SOURCE_RECONNECT',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('preserves a provider rate-limit delay for the durable import retry', async () => {
    const fetcher = vi.fn(async () => new Response(null, {
      status: 429,
      headers: { 'retry-after': '120' },
    }));
    vi.stubGlobal('fetch', fetcher);
    await expect(sourceDownload(await connection(), env, owner, source, png.length)).rejects.toMatchObject({
      retryAfter: 120,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('reserves measured Figma bytes and queues the stable node version for the campaign media pipeline', async () => {
    provider();
    const sourceSql = await connection();
    const batchId = '31000000-0000-4000-8000-000000000004';
    let reservedFiles: Array<{ id: string; source: SourceFile; byteLength: number; mimeType: string }> = [];
    const sql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = strings.join('');
      if (query.includes('FROM launcher_connections') || query.includes('launcher_admit_cost')) {
        return sourceSql(strings, ...values);
      }
      if (query.includes('FROM launcher_imports') && query.includes('input_hash')) return [];
      if (query.includes('FROM orgs')) return [{ created_at: new Date().toISOString(), current_period_end: null }];
      if (query.includes('launcher_reserve_import')) {
        reservedFiles = values.filter((value): value is string => typeof value === 'string')
          .filter(value => value.startsWith('[{'))
          .map(value => JSON.parse(value))[0];
        expect(reservedFiles).toHaveLength(1);
        expect(reservedFiles[0]).toMatchObject({ source, byteLength: png.length, mimeType: 'image/png' });
        expect(values).toContain(png.length);
        expect(values).toContain(owner.workspaceId);
        return [{ id: batchId }];
      }
      if (query.includes('FROM launcher_imports')) return [{ id: batchId, state: 'running', reserved_bytes: png.length }];
      if (query.includes('FROM launcher_media')) return reservedFiles.map(file => ({
        id: file.id, name: 'Summer creative.png', mime_type: file.mimeType,
        byte_length: file.byteLength, state: 'queued', error: null,
      }));
      throw new Error(`Unexpected SQL: ${query}`);
    }) as unknown as Sql;
    const send = vi.fn(async () => {});
    const result = await importSelection(sql, {
      ...env,
      LAUNCHER_MEDIA: {} as R2Bucket,
      LAUNCHER_QUEUE: { send } as unknown as Queue,
    }, owner, '31000000-0000-4000-8000-000000000005', [source]);
    expect(result.import.id).toBe(batchId);
    expect(result.files[0]).toMatchObject({ state: 'queued', byte_length: png.length });
    expect(send).toHaveBeenCalledWith({ kind: 'media', id: reservedFiles[0].id });
    expect(JSON.stringify(reservedFiles)).not.toContain(renderedUrl);
    expect(JSON.stringify(reservedFiles)).not.toContain(accessToken);
  });

  it('removes a Figma connection locally without sending its token to Google or Dropbox', async () => {
    const encrypted = await encryptToken(JSON.stringify({ access_token: accessToken }), env.TOKEN_ENCRYPTION_KEY!);
    const queries: string[] = [];
    const sql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = strings.join('');
      queries.push(query);
      expect(values).toContain(owner.orgId);
      if (query.includes('FROM memberships')) return [{ role: 'admin' }];
      expect(values).toContain(owner.workspaceId);
      if (query.startsWith('SELECT')) return [{ id: connectionId }];
      if (query.includes('RETURNING *')) return [{ id: connectionId, provider: 'figma', encrypted_credentials: encrypted }];
      return [];
    }) as unknown as Sql;
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      expect(new URL(String(input)).hostname).toBe('api.figma.com');
      return new Response(null, { status: 200 });
    });
    vi.stubGlobal('fetch', fetcher);
    const result = await disconnectSource(sql, env, owner, connectionId);
    expect(result).toMatchObject({ disconnected: true, originalFilesUnchanged: true });
    expect(queries.some(query => query.includes("SET encrypted_credentials=''"))).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.providerRevoked).toBe(false);
  });
});

it.each([false, true])('shows Figma dimensions and unknown size with only requested previews and imports (preselected: %s)', async preselected => {
  const calls: Array<{ id?: number; method: string; params: any }> = [];
  let win: any;
  const deliver = (data: unknown) => win.dispatchEvent(new win.MessageEvent('message', {
    source: host, data: { jsonrpc: '2.0', ...data as object },
  }));
  const host = {
    postMessage(message: typeof calls[number]) {
      calls.push(message);
      if (!message.id || !message.method) return;
      const result = message.method === 'ui/initialize'
        ? { hostCapabilities: { serverTools: {}, updateModelContext: { text: true, structuredContent: true } } }
        : message.method === 'tools/call' && message.params.name === 'preview_launcher_source_file'
          ? { structuredContent: { name: frame.name }, content: [{ type: 'image', mimeType: 'image/png', data: png.toString('base64') }] }
          : { structuredContent: { import: { id: 'saved-figma-import' }, files: [{ id: 'ready-media', name: frame.name, state: 'ready' }] } };
      Promise.resolve().then(() => deliver({ id: message.id, result }));
    },
  };
  const dom = new JSDOM(SOURCE_HTML, {
    runScripts: 'dangerously', url: 'https://sandbox.test',
    beforeParse(window: any) {
      win = window;
      Object.defineProperty(window, 'parent', { value: host });
      window.ResizeObserver = class { observe() {} };
    },
  });
  try {
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    await settle();
    deliver({ method: 'ui/notifications/tool-result', params: { structuredContent: {
      ...(preselected ? { preselected: true, selectionId: 'saved-figma-selection', importRequestId: '31000000-0000-4000-8000-000000000005' } : {}),
      files: [{ id: source.fileId, name: 'Summer creative.png', mimeType: 'image/png', byteLength: 0,
        sizePending: true, dimensions: { width: 1080, height: 1350 }, source }],
      sourceContext: { connectionId, folder: `https://www.figma.com/design/${fileKey}/Campaign` },
      limits: { files: 25, batchBytes: 2_000_000_000 },
    } } });
    await settle();
    expect(calls.filter(call => call.method === 'tools/call')).toEqual([]);
    expect(win.document.querySelector('.card').textContent).toContain('1080');
    expect(win.document.querySelector('.card').textContent).toContain('1350');
    expect(win.document.querySelector('.card').textContent).not.toContain('0.0 MB');
    const checkbox = win.document.querySelector('.card input');
    checkbox.checked = true;
    checkbox.dispatchEvent(new win.Event('change'));
    expect(win.document.getElementById('count').textContent).not.toContain('0.0 MB');
    expect(calls.filter(call => call.method === 'tools/call')).toEqual([]);
    if (preselected) {
      win.document.querySelector('.card button.preview').click();
      await settle();
      const previews = calls.filter(call => call.method === 'tools/call');
      expect(previews).toHaveLength(1);
      expect(previews[0].params).toMatchObject({ name: 'preview_launcher_source_file', arguments: { source } });
      expect(win.document.querySelector('.card img')?.getAttribute('src')).toBe(`data:image/png;base64,${png.toString('base64')}`);
    }
    await new Promise(resolve => setTimeout(resolve, 350));
    const shared = calls.filter(call => call.method === 'ui/update-model-context').at(-1);
    expect(shared?.params.structuredContent.selection[0]).toMatchObject({ source, sizePending: true, byteLength: null });
    win.document.getElementById('import').click();
    await settle();
    const imports = calls.filter(call => call.method === 'tools/call' && call.params.name === 'import_launcher_media');
    expect(imports).toHaveLength(1);
    expect(imports[0].params).toMatchObject({ name: 'import_launcher_media', arguments: { files: [source] } });
    expect(win.document.getElementById('count').textContent).toContain('1 file copied');
  } finally {
    dom.window.close();
  }
});
