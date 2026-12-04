import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sqlClient } from '../sql-client';
import { CLOUD_SCOPES } from '@get-mcp-ads/db/launcher';
import { figmaAssetsMetadata } from '@get-mcp-ads/db/figma';
import { encryptToken } from '../../src/crypto';
import type { Sql } from '../../src/db';
import type { BoundAccount, Env } from '../../src/types';
import { importOne, importSelection } from '../../src/launcher/media-store';
import { sweepLauncher } from '../../src/launcher/jobs';

const url = process.env.LAUNCHER_DATABASE_URL_TEST;
if (url && !/^postgres(?:ql)?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\w+_test$/.test(url))
  throw new Error('Dedicated local test database required.');
const db = url ? sqlClient(url) : null, sql = db?.sql as unknown as Sql;
const owner = { orgId: crypto.randomUUID(), clerkUserId: `figma-retry-${crypto.randomUUID()}`, plan: 'pro', orgCreatedAt: '2026-01-01', dev: false } as BoundAccount;
const queue = { send: vi.fn(async (..._args: unknown[]) => {}) };
const env = {
  TOKEN_ENCRYPTION_KEY: 'b'.repeat(64), LAUNCHER_MEDIA: {} as R2Bucket,
  LAUNCHER_FIGMA_CLIENT_ID: 'retry-fixture-client',
  LAUNCHER_QUEUE: queue as unknown as Queue,
} as Env;
let connection: string, userId: string;
afterEach(() => { vi.unstubAllGlobals(); queue.send.mockReset().mockResolvedValue(undefined); });

describe('Figma provider backoff parsing', () => {
  it.each([9000, 172800, 2592000])('preserves a provider wait of %s seconds', async delay => {
    const request = vi.fn(async () => new Response(null, { status: 429, headers: { 'retry-after': String(delay) } }));
    await expect(figmaAssetsMetadata('fixture-token', [{ fileId: 'FileA:1:2', version: 'v1' }], request))
      .rejects.toMatchObject({ code: 'SOURCE_RETRY', retryAfter: delay });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each(['invalid', '-1', '0', 'Infinity'])('defaults an invalid Retry-After %s safely', async value => {
    await expect(figmaAssetsMetadata('fixture-token', [{ fileId: 'FileA:1:2', version: 'v1' }],
      async () => new Response(null, { status: 429, headers: { 'retry-after': value } })))
      .rejects.toMatchObject({ code: 'SOURCE_RETRY', retryAfter: 30 });
  });
});

describe.skipIf(!db)('Figma migration and durable backoff against PostgreSQL', () => {
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${owner.orgId},'Disposable Figma backoff','pro')`;
    const [user] = await sql`INSERT INTO users(clerk_user_id) VALUES(${owner.clerkUserId}) RETURNING id`;
    userId = user.id;
    await sql`INSERT INTO memberships(org_id,user_id,role) VALUES(${owner.orgId},${userId},'owner')`;
    const encrypted = await encryptToken(JSON.stringify({ access_token: 'fixture-token', expires_at: Date.now() + 3600000 }), env.TOKEN_ENCRYPTION_KEY!);
    const [created] = await sql`SELECT launcher_connect_figma_account(${owner.orgId},${owner.orgId},${env.LAUNCHER_FIGMA_CLIENT_ID},${owner.clerkUserId},'Figma fixture',${encrypted},${JSON.stringify(CLOUD_SCOPES.figma)}::jsonb,${userId}) AS id`;
    connection = created.id;
  });
  afterAll(async () => {
    await sql`DELETE FROM orgs WHERE id=${owner.orgId}`;
    await sql`DELETE FROM users WHERE id=${userId}`;
    await db!.close();
  });

  async function reserve() {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const request = new URL(input);
      if (request.pathname.endsWith('/nodes')) return Response.json({
        version: 'v1', nodes: { '1:2': { document: { id: '1:2', name: 'Creative', type: 'FRAME', absoluteBoundingBox: { width: 1080, height: 1080 } } } },
      });
      if (request.pathname.startsWith('/v1/images/')) return Response.json({ images: { '1:2': 'https://s3-alpha-sig.figma.com/export.png' } });
      return new Response(null, { headers: { 'content-length': '2048' } });
    }));
    const batch = await importSelection(sql, env, owner, crypto.randomUUID(), [{
      provider: 'figma', connectionId: connection, fileId: 'FileA:1:2', version: 'v1',
    }]);
    const id = batch.files[0].id;
    await sql`UPDATE launcher_media SET source=source-'figmaExport' WHERE id=${id}`;
    queue.send.mockClear();
    return id;
  }

  it('accepts Figma after migration while still rejecting unknown source providers', async () => {
    const [row] = await sql`SELECT provider FROM launcher_connections WHERE id=${connection}`;
    expect(row.provider).toBe('figma');
    await expect(sql`INSERT INTO launcher_connections(org_id,provider,label,encrypted_credentials,scopes,connected_by) VALUES(${owner.orgId},'untrusted','Invalid fixture','unused','[]'::jsonb,${userId})`)
      .rejects.toThrow(/launcher_connections_provider_check/);
  });

  it('stores the full provider deadline and refuses early queue/sweep attempts', async () => {
    const id = await reserve();
    const request = vi.fn(async () => new Response(null, { status: 429, headers: { 'retry-after': '9000' } }));
    vi.stubGlobal('fetch', request);
    await importOne(sql, env, id);
    const [pending] = await sql`SELECT state,attempts,extract(epoch FROM lease_until-now()) AS wait_seconds FROM launcher_media WHERE id=${id}`;
    expect(pending.state).toBe('queued');
    expect(pending.attempts).toBe(1);
    expect(Number(pending.wait_seconds)).toBeGreaterThan(8990);
    expect(queue.send).toHaveBeenCalledWith({ kind: 'media', id }, { delaySeconds: 3600 });
    await importOne(sql, env, id);
    queue.send.mockClear();
    await sweepLauncher(sql, env);
    expect(queue.send.mock.calls.map(([job]) => job)).not.toContainEqual({ kind: 'media', id });
    expect(request).toHaveBeenCalledTimes(1);
    const [early] = await sql`SELECT attempts FROM launcher_media WHERE id=${id}`;
    expect(early.attempts).toBe(1);

    await sql`UPDATE launcher_media SET lease_until=now()-interval '1 second' WHERE id=${id}`;
    await importOne(sql, env, id);
    const [resumed] = await sql`SELECT state,attempts FROM launcher_media WHERE id=${id}`;
    expect(resumed).toMatchObject({ state: 'queued', attempts: 2 });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('keeps nonretryable access refusals failed without scheduling another request', async () => {
    const id = await reserve();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
    await importOne(sql, env, id);
    const [row] = await sql`SELECT state,attempts,lease_until FROM launcher_media WHERE id=${id}`;
    expect(row).toMatchObject({ state: 'failed', attempts: 1, lease_until: null });
    expect(queue.send).not.toHaveBeenCalled();
  });

  it('retains the SQL retry outbox if queue dispatch fails', async () => {
    const id = await reserve();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503, headers: { 'retry-after': '120' } })));
    queue.send.mockRejectedValue(new Error('Queue unavailable'));
    await expect(importOne(sql, env, id)).resolves.toBeUndefined();
    const [row] = await sql`SELECT state,attempts,extract(epoch FROM lease_until-now()) AS wait_seconds FROM launcher_media WHERE id=${id}`;
    expect(row).toMatchObject({ state: 'queued', attempts: 1 });
    expect(Number(row.wait_seconds)).toBeGreaterThan(110);
  });

  it('does not retry a monthly provider wait before the temporary import expires', async () => {
    const id = await reserve();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 429, headers: { 'retry-after': '2592000' } })));
    await importOne(sql, env, id);
    const [row] = await sql`SELECT state,lease_until=expires_at AS waits_until_expiry FROM launcher_media WHERE id=${id}`;
    expect(row).toMatchObject({ state: 'queued', waits_until_expiry: true });
    await importOne(sql, env, id);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
