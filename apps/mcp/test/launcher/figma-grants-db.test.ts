import { beforeAll, afterAll, afterEach, describe, it, expect, vi } from 'vitest';
import { sqlClient } from '../sql-client';
import { figmaGrantToken } from '@get-mcp-ads/db/figma-grants';
import { CLOUD_SCOPES } from '@get-mcp-ads/db/launcher';
import { encryptToken, decryptToken } from '../../src/crypto';
import { Pool } from 'pg';

const url = process.env.LAUNCHER_DATABASE_URL_TEST;
if (url && !/^postgres(?:ql)?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/\w+_test$/.test(url))
  throw new Error('Dedicated local test database required.');
const db = url ? sqlClient(url) : null, sql = db?.sql!;
const org = crypto.randomUUID(), otherOrg = crypto.randomUUID(), workspace = crypto.randomUUID();
const key = 'd'.repeat(64), client = `figma-grants-${crypto.randomUUID()}`;
const env = { LAUNCHER_FIGMA_CLIENT_ID: client, LAUNCHER_FIGMA_CLIENT_SECRET: 'fixture-secret' };
const ownerA = { orgId: org, workspaceId: org }, ownerB = { orgId: org, workspaceId: workspace };
const seal = (access = 'initial', refresh = 'refresh-initial', expires = 0) =>
  encryptToken(JSON.stringify({ access_token: access, refresh_token: refresh, expires_at: expires }), key);
const token = (owner: typeof ownerA, id: string, clientId = client) => figmaGrantToken(sql, owner, {
  connectionId: id, env: { ...env, LAUNCHER_FIGMA_CLIENT_ID: clientId },
  encrypt: value => encryptToken(value, key), decrypt: value => decryptToken(value, key),
});
async function connect(owner: typeof ownerA, account: string, encrypted: string, clientId = client) {
  const [row] = await sql`SELECT launcher_connect_figma_account(${owner.orgId},${owner.workspaceId},${clientId},${account},
    'designer@example.test',${encrypted},${JSON.stringify(CLOUD_SCOPES.figma)}::jsonb,'fixture-user') AS id`;
  return row.id as string;
}
async function pair() {
  const account = crypto.randomUUID(), encrypted = await seal();
  return { account, a: await connect(ownerA, account, encrypted), b: await connect(ownerB, account, encrypted) };
}
function pendingRefresh() {
  let release!: (response: Response) => void, started!: () => void;
  const waiting = new Promise<void>(resolve => { started = resolve; });
  const response = new Promise<Response>(resolve => { release = resolve; });
  const fetcher = vi.fn(async () => { started(); return response; });
  vi.stubGlobal('fetch', fetcher);
  return { waiting, fetcher, release: (access = 'fresh') => release(Response.json({ access_token: access, expires_in: 3600 })) };
}
afterEach(() => vi.unstubAllGlobals());

describe.skipIf(!db)('Figma shared grants with actual PostgreSQL', () => {
  beforeAll(async () => {
    await sql`INSERT INTO orgs(id,name,plan) VALUES(${org},'Figma grant tests','enterprise'),(${otherOrg},'Other tenant','enterprise')`;
    await sql`INSERT INTO workspaces(id,org_id,name) VALUES(${workspace},${org},'Second workspace')`;
  });
  afterAll(async () => {
    await sql`DELETE FROM orgs WHERE id=${org} OR id=${otherOrg}`;
    await db!.close();
  });

  it('shares one refreshed token across independently connected workspaces without copying grants', async () => {
    const { account, a, b } = await pair();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'shared-fresh', expires_in: 3600 })));
    expect(await token(ownerA, a)).toBe('shared-fresh');
    expect(await token(ownerB, b)).toBe('shared-fresh');
    expect(fetch).toHaveBeenCalledTimes(1);
    const rows = await sql`SELECT figma_grant_id,encrypted_credentials FROM launcher_connections WHERE id IN (${a},${b})`;
    expect(new Set(rows.map(r => r.figma_grant_id)).size).toBe(1);
    expect(rows.every(r => r.encrypted_credentials === '')).toBe(true);
    expect(await sql`SELECT id FROM launcher_figma_grants WHERE client_id=${client} AND provider_account_id=${account}`).toHaveLength(1);
  });

  it('denies foreign connection IDs even when that workspace also has access to the same Figma account', async () => {
    const { a, b } = await pair();
    vi.stubGlobal('fetch', vi.fn());
    await expect(token(ownerB, a)).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
    await expect(token({ orgId: otherOrg, workspaceId: otherOrg }, b)).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('serializes concurrent refreshes across workspaces', async () => {
    const { a, b } = await pair(), pending = pendingRefresh();
    const first = token(ownerA, a);
    await pending.waiting;
    await expect(token(ownerB, b)).rejects.toMatchObject({ code: 'SOURCE_RETRY', retryAfter: 5 });
    pending.release();
    expect(await first).toBe('fresh');
    expect(await token(ownerB, b)).toBe('fresh');
    expect(pending.fetcher).toHaveBeenCalledTimes(1);
  });

  it('keeps disconnection local and does not revive it when another workspace reconnects', async () => {
    const { account, a, b } = await pair();
    await sql`UPDATE launcher_connections SET revoked_at=now(),encrypted_credentials='' WHERE id=${a}`;
    await connect(ownerB, account, await seal('reconnected', 'new-refresh'));
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'new-shared', expires_in: 3600 })));
    await expect(token(ownerA, a)).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
    expect(await token(ownerB, b)).toBe('new-shared');
    const [row] = await sql`SELECT revoked_at IS NOT NULL AS revoked FROM launcher_connections WHERE id=${a}`;
    expect(row.revoked).toBe(true);
  });

  it('saves a completed refresh for other workspaces but never returns it to a disconnected caller', async () => {
    const { a, b } = await pair(), pending = pendingRefresh();
    const first = token(ownerA, a);
    await pending.waiting;
    await sql`UPDATE launcher_connections SET revoked_at=now() WHERE id=${a}`;
    pending.release();
    await expect(first).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
    expect(await token(ownerB, b)).toBe('fresh');
    expect(pending.fetcher).toHaveBeenCalledTimes(1);
  });

  it('fences a late refresh after reconnection and renews the new credentials before either workspace uses them', async () => {
    const { account, a, b } = await pair(), pending = pendingRefresh();
    const first = token(ownerA, a);
    await pending.waiting;
    await connect(ownerB, account, await seal('oauth-new', 'refresh-new', Date.now() + 3600000));
    await expect(token(ownerB, b)).rejects.toMatchObject({ code: 'SOURCE_RETRY' });
    pending.release('obsolete-late-result');
    await expect(first).rejects.toMatchObject({ code: 'SOURCE_RETRY' });
    const [grant] = await sql`SELECT encrypted_credentials,refresh_required,refresh_lease FROM launcher_figma_grants WHERE client_id=${client} AND provider_account_id=${account}`;
    expect(JSON.parse(await decryptToken(grant.encrypted_credentials, key)).access_token).toBe('oauth-new');
    expect(grant).toMatchObject({ refresh_required: true, refresh_lease: null });
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect((init!.body as URLSearchParams).get('refresh_token')).toBe('refresh-new');
      return Response.json({ access_token: 'after-reconnect', expires_in: 3600 });
    });
    vi.stubGlobal('fetch', fetcher);
    expect(await token(ownerB, b)).toBe('after-reconnect');
    expect(await token(ownerA, a)).toBe('after-reconnect');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('purges the shared secret only after the last connection is revoked', async () => {
    const { account, a, b } = await pair();
    await sql`UPDATE launcher_connections SET revoked_at=now() WHERE id=${a}`;
    expect(await sql`SELECT id FROM launcher_figma_grants WHERE client_id=${client} AND provider_account_id=${account}`).toHaveLength(1);
    await sql`UPDATE launcher_connections SET revoked_at=now() WHERE id=${b}`;
    expect(await sql`SELECT id FROM launcher_figma_grants WHERE client_id=${client} AND provider_account_id=${account}`).toHaveLength(0);
    expect((await sql`SELECT figma_grant_id FROM launcher_connections WHERE id IN (${a},${b})`).every(r => r.figma_grant_id === null)).toBe(true);
  });

  it('does not purge a grant attached by another workspace while the last old connection is disconnecting', async () => {
    const account = crypto.randomUUID(), encrypted = await seal();
    const a = await connect(ownerA, account, encrypted);
    const pool = new Pool({ connectionString: url }), attaching = await pool.connect(), removing = await pool.connect();
    try {
      await attaching.query('BEGIN');
      const attached = await attaching.query(
        'SELECT launcher_connect_figma_account($1,$2,$3,$4,$5,$6,$7::jsonb,$8) AS id',
        [org, workspace, client, account, 'designer@example.test', encrypted, JSON.stringify(CLOUD_SCOPES.figma), 'fixture-user'],
      );
      const [{ pid }] = (await removing.query('SELECT pg_backend_pid() AS pid')).rows;
      const removal = removing.query('UPDATE launcher_connections SET revoked_at=now() WHERE id=$1', [a]);
      let waiting = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const [state] = await sql`SELECT wait_event_type FROM pg_stat_activity WHERE pid=${pid}`;
        if (state?.wait_event_type === 'Lock') { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      await attaching.query('COMMIT');
      await removal;
      const [connection] = await sql`SELECT figma_grant_id FROM launcher_connections WHERE id=${attached.rows[0].id}`;
      expect(connection.figma_grant_id).not.toBeNull();
      expect(await sql`SELECT id FROM launcher_figma_grants WHERE client_id=${client} AND provider_account_id=${account}`).toHaveLength(1);
    } finally {
      await attaching.query('ROLLBACK');
      attaching.release(); removing.release(); await pool.end();
    }
  });

  it('partitions credentials by OAuth app as well as Figma identity', async () => {
    const account = crypto.randomUUID();
    const a = await connect(ownerA, account, await seal('app-one', 'refresh-one', Date.now() + 3600000));
    const b = await connect(ownerB, account, await seal('app-two', 'refresh-two', Date.now() + 3600000), client + '-other');
    vi.stubGlobal('fetch', vi.fn());
    expect(await token(ownerA, a)).toBe('app-one');
    expect(await token(ownerB, b, client + '-other')).toBe('app-two');
    await expect(token(ownerB, b)).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reconnects a previously removed workspace while the last active workspace deletes the old grant', async () => {
    const { account, a, b } = await pair();
    await sql`UPDATE launcher_connections SET revoked_at=now() WHERE id=${b}`;
    const [detached] = await sql`SELECT figma_grant_id FROM launcher_connections WHERE id=${b}`;
    expect(detached.figma_grant_id).toBeNull();
    const pool = new Pool({ connectionString: url }), removing = await pool.connect(), reconnecting = await pool.connect();
    try {
      await removing.query('BEGIN');
      await removing.query('UPDATE launcher_connections SET revoked_at=now() WHERE id=$1', [a]);
      const [{ pid }] = (await reconnecting.query('SELECT pg_backend_pid() AS pid')).rows;
      const renewed = reconnecting.query(
        'SELECT launcher_connect_figma_account($1,$2,$3,$4,$5,$6,$7::jsonb,$8) AS id',
        [org, workspace, client, account, 'designer@example.test', await seal('new'), JSON.stringify(CLOUD_SCOPES.figma), 'fixture-user'],
      );
      let waiting = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const [state] = await sql`SELECT wait_event_type FROM pg_stat_activity WHERE pid=${pid}`;
        if (state?.wait_event_type === 'Lock') { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      await removing.query('COMMIT');
      expect((await renewed).rows[0].id).toBe(b);
      const [connection] = await sql`SELECT figma_grant_id,revoked_at FROM launcher_connections WHERE id=${b}`;
      expect(connection.figma_grant_id).not.toBeNull();
      expect(connection.revoked_at).toBeNull();
    } finally {
      await removing.query('ROLLBACK');
      removing.release(); reconnecting.release(); await pool.end();
    }
  });

  it('does not use a shared grant to broaden a workspace connection with insufficient scopes', async () => {
    const { a, b } = await pair();
    await sql`UPDATE launcher_connections SET scopes='["current_user:read"]'::jsonb WHERE id=${a}`;
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'valid', expires_in: 3600 })));
    await expect(token(ownerA, a)).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
    expect(await token(ownerB, b)).toBe('valid');
    await expect(token(ownerA, a)).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('requires a verified OAuth attachment rather than adopting arbitrary legacy credentials', async () => {
    const [row] = await sql`INSERT INTO launcher_connections(org_id,workspace_id,provider,label,encrypted_credentials,scopes,connected_by)
      VALUES(${org},${org},'figma','Unverified',${await seal('legacy','legacy-refresh',Date.now()+3600000)},${JSON.stringify(CLOUD_SCOPES.figma)}::jsonb,'fixture-user') RETURNING id`;
    vi.stubGlobal('fetch', vi.fn());
    await expect(token(ownerA, row.id)).rejects.toMatchObject({ code: 'SOURCE_RECONNECT' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
