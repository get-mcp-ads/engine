import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { OpenAIAdsMutations, type AdsMutationRow, type AdsMutationScope, type AdsMutationStore } from '@get-mcp-ads/db/openai-ads-mutations';
import { auditSnapshot } from '@get-mcp-ads/db/audit';
import { registerOpenAIAdsWrites } from '../src/sources/openai_ads/native-tools';
import { hashMembers } from '../src/sources/openai_ads/audiences';
import { writeToolNames } from '../src/registry';

const id = 'adacct_test', scope: AdsMutationScope = { orgId: 'org', connectionId: 'connection', actor: 'user', grantHash: 'grant', workspaceId: 'workspace' };
const sha = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');
const EMAIL = 'Alex.Martin+ads@Example.COM', PHONE = '+33 6 82 85 25 69';

function fixture(audience: Record<string, any> = { id: 'caud_1', name: 'ISO buyers', description: null, status: 'ready', membership_revision: 3 }) {
  const rows = new Map<string, AdsMutationRow>(), requests: any[] = [], audiences = [audience];
  const store: AdsMutationStore = {
    async preview(s, i) { const key = JSON.stringify(s) + i.requestId; let r = rows.get(key); if (!r) { r = { ...i, id: crypto.randomUUID(), state: 'PREVIEW', expiresAt: new Date(Date.now() + 1800000).toISOString() }; rows.set(key, r); } return r; },
    async read(s, rid) { return [...rows.entries()].find(([k, r]) => k.startsWith(JSON.stringify(s)) && r.id === rid)?.[1] ?? null; },
    async claim(s, rid) { const r = await this.read(s, rid); if (!r || r.state !== 'PREVIEW') return false; r.state = 'APPLYING'; return true; },
    async finish(s, rid, state, result) { const r = await this.read(s, rid); if (!r || r.state !== 'APPLYING') throw new Error('Store failed'); r.state = state; r.result = result; },
  };
  const fetch = vi.fn(async (url: any, init: any) => {
    const u = new URL(url), path = u.pathname.replace('/v1', '');
    let body: any = null, file: string | null = null, purpose: unknown = null;
    if (init.body instanceof FormData) { file = await (init.body.get('file') as Blob).text(); purpose = init.body.get('purpose'); }
    else if (init.body) body = JSON.parse(init.body);
    requests.push({ method: init.method, path, body, file, purpose, headers: init.headers });
    if (init.method === 'GET') {
      if (path === '/ad_account') return new Response(JSON.stringify({ id, name: 'Test', currency_code: 'EUR', timezone: 'Europe/Paris' }));
      if (path === '/custom_audiences') return new Response(JSON.stringify({ object: 'list', data: audiences, first_id: null, last_id: null, has_more: false }));
      const op = path.match(/^\/custom_audiences\/([^/]+)\/operations\/([^/]+)$/);
      if (op) return new Response(JSON.stringify({ operation_id: op[2], custom_audience_id: op[1], operation: 'add', status: 'processing' }));
      const one = audiences.find(a => path === `/custom_audiences/${a.id}`);
      return new Response(JSON.stringify(one ?? {}), { status: one ? 200 : 404 });
    }
    if (path === '/uploads') return new Response(JSON.stringify({ file_id: 'oaisdmntci_1' }));
    if (path === '/custom_audiences') {
      const created = { id: 'caud_new', created_at: 1, updated_at: 1, name: body.name, description: body.description ?? null, status: body.file_id ? 'processing' : 'ready', hash_spec_version: 'custom_audience_join_hash_v1', uploaded_identifier_count_range: 'none', matched_identifier_count_range: 'none', matched_user_count_range: 'none', invalid_identifier_count_range: 'none', membership_revision: 0 };
      audiences.push(created); return new Response(JSON.stringify(created));
    }
    const add = path.match(/^\/custom_audiences\/([^/]+)\/add$/);
    if (add) return new Response(JSON.stringify({ operation_id: 'caudop_1', custom_audience_id: add[1], operation: 'add', status: 'processing' }));
    return new Response('{}', { status: 404 });
  });
  const config = { accessToken: 'synthetic-ads-management-key', verifiedAccountId: id, allowedAccountIds: [id], writesEnabled: true, activationEnabled: false, fetch, mutations: new OpenAIAdsMutations({ scope, store, authorize: async () => {} }) };
  const tools: any[] = []; registerOpenAIAdsWrites({ tool: (name, _d, shape, handler) => tools.push({ name, shape, handler }) }, config);
  const call = async (name: string, args: any) => JSON.parse((await tools.find(t => t.name === name).handler({ adAccountId: id, ...args })).content[0].text);
  return { rows, requests, audiences, call, posts: () => requests.filter(r => r.method === 'POST') };
}
afterEach(() => { vi.restoreAllMocks(); });

describe('ChatGPT Ads custom audiences', () => {
  it('registers both tools as writes', () => {
    expect(writeToolNames('openai_ads')).toEqual(expect.arrayContaining(['openai_ads_create_custom_audience', 'openai_ads_add_custom_audience_members']));
  });

  it('normalizes and hashes by the documented rule, deduplicates, and names invalid entries by position only', async () => {
    const { identifiers, summary } = await hashMembers([{ email: `  ${EMAIL} ` }, { phone: PHONE }, { phone: '0033682852569' }, { email_sha256: sha('sam@example.com').toUpperCase() }]);
    expect(identifiers).toEqual([
      { identifier_type: 'email_sha256', identifier: sha('alex.martin+ads@example.com') },
      { identifier_type: 'email_sha256', identifier: sha('sam@example.com') },
      { identifier_type: 'phone_number_sha256', identifier: sha('+33682852569') },
    ].sort((a, b) => a.identifier_type.localeCompare(b.identifier_type) || a.identifier.localeCompare(b.identifier)));
    expect(summary).toMatchObject({ count: 3, email_sha256: 2, phone_number_sha256: 1, duplicatesRemoved: 1 });
    const refused = hashMembers([{ email: 'ok@example.com' }, { phone: '06 82 85 25 69' }, { email: 'no-at-sign' }]);
    await expect(refused).rejects.toMatchObject({ code: 'INVALID_IDENTIFIERS' });
    const message = await refused.catch(e => e.message);
    expect(message).toContain('positions 1, 2');
    expect(message).not.toMatch(/06 82|no-at-sign/);
  });

  it('adds hashed members to a ready audience after approval, bound to its revision, and never keeps a raw value', async () => {
    const f = fixture(), requestId = crypto.randomUUID(), args = { customAudienceId: 'caud_1', requestId, members: [{ email: EMAIL }, { phone: PHONE }] };
    const preview = await f.call('openai_ads_add_custom_audience_members', args);
    expect(preview).toMatchObject({ applied: false, state: 'PREVIEW', change: { customAudienceId: 'caud_1', members: { count: 2, email_sha256: 1, phone_number_sha256: 1 } }, before: { id: 'caud_1', status: 'ready', membership_revision: 3 } });
    expect(f.posts()).toHaveLength(0);
    const applied = await f.call('openai_ads_add_custom_audience_members', { ...args, confirm: true, confirmationToken: preview.confirmationToken });
    expect(applied).toMatchObject({ applied: true, result: { operation_id: 'caudop_1', status: 'processing' }, verification: { confirmed: null, mode: 'asynchronous_operation_receipt' } });
    const [post] = f.posts();
    expect(post.path).toBe('/custom_audiences/caud_1/add');
    expect(post.headers['Idempotency-Key']).toBe(requestId);
    expect(post.body).toEqual({ expected_revision: 3, identifiers: [{ identifier_type: 'email_sha256', identifier: sha('alex.martin+ads@example.com') }, { identifier_type: 'phone_number_sha256', identifier: sha('+33682852569') }] });
    expect(await f.call('openai_ads_add_custom_audience_members', { ...args, confirm: true, confirmationToken: preview.confirmationToken })).toMatchObject({ replayedReceipt: true });
    expect(f.posts()).toHaveLength(1);
    const kept = JSON.stringify([preview, applied, [...f.rows.values()], auditSnapshot({ requested: args })]);
    for (const value of ['alex.martin', 'Example.COM', '82 85 25 69', '682852569', sha('alex.martin+ads@example.com'), sha('+33682852569')]) expect(kept).not.toContain(value);
  });

  it('refuses an audience that is not ready, and a revision that moved after the preview', async () => {
    const pending = fixture({ id: 'caud_1', name: 'ISO buyers', status: 'processing', membership_revision: 0 });
    expect((await pending.call('openai_ads_add_custom_audience_members', { customAudienceId: 'caud_1', requestId: crypto.randomUUID(), members: [{ email: 'a@example.com' }] })).error.code).toBe('AUDIENCE_NOT_READY');
    const f = fixture(), args = { customAudienceId: 'caud_1', requestId: crypto.randomUUID(), members: [{ email: 'a@example.com' }] };
    const preview = await f.call('openai_ads_add_custom_audience_members', args);
    f.audiences[0].membership_revision = 4;
    expect((await f.call('openai_ads_add_custom_audience_members', { ...args, confirm: true, confirmationToken: preview.confirmationToken })).error.code).toBe('STALE_PREVIEW');
    expect([...pending.posts(), ...f.posts()]).toHaveLength(0);
  });

  it('creates an empty audience, or one from a hashed list file, and refuses a name already in use', async () => {
    const f = fixture(), empty = { requestId: crypto.randomUUID(), name: 'ISO_CHATGPT_AUDIENCE_empty', description: 'Recette Get MCP Ads' };
    const p1 = await f.call('openai_ads_create_custom_audience', empty);
    expect(await f.call('openai_ads_create_custom_audience', { ...empty, confirm: true, confirmationToken: p1.confirmationToken })).toMatchObject({ applied: true, result: { id: 'caud_new' }, verification: { confirmed: true } });
    expect(f.posts().map(r => [r.path, r.body])).toEqual([['/custom_audiences', { name: 'ISO_CHATGPT_AUDIENCE_empty', description: 'Recette Get MCP Ads' }]]);

    const g = fixture(), requestId = crypto.randomUUID(), listed = { requestId, name: 'ISO_CHATGPT_AUDIENCE_list', members: [{ email: EMAIL }, { phone: PHONE }] };
    const p2 = await g.call('openai_ads_create_custom_audience', listed);
    expect(p2.change).toMatchObject({ members: { count: 2 }, list: { mimetype: 'text/csv', identifier_resolution: 'auto' } });
    await g.call('openai_ads_create_custom_audience', { ...listed, confirm: true, confirmationToken: p2.confirmationToken });
    const [upload, create] = g.posts();
    expect(upload).toMatchObject({ path: '/uploads', purpose: 'custom_audience' });
    expect(upload.file.split('\n')).toEqual(['email_sha256,phone_number_sha256', `${sha('alex.martin+ads@example.com')},`, `,${sha('+33682852569')}`]);
    expect(create).toMatchObject({ path: '/custom_audiences', body: { name: 'ISO_CHATGPT_AUDIENCE_list', file_id: 'oaisdmntci_1', filename: `getmcpads-audience-${requestId}.csv`, mimetype: 'text/csv', file_size: new TextEncoder().encode(upload.file).byteLength, identifier_resolution: 'auto' } });
    expect(JSON.stringify([p2, [...g.rows.values()]])).not.toContain(sha('alex.martin+ads@example.com'));

    const taken = await fixture().call('openai_ads_create_custom_audience', { requestId: crypto.randomUUID(), name: 'ISO buyers' });
    expect(taken.error).toMatchObject({ code: 'AUDIENCE_NAME_EXISTS' });
  });

  it('sends a single-type list as plain text with its identifier type', async () => {
    const f = fixture(), args = { requestId: crypto.randomUUID(), name: 'ISO_CHATGPT_AUDIENCE_emails', members: [{ email: 'a@example.com' }, { email: 'b@example.com' }] };
    const p = await f.call('openai_ads_create_custom_audience', args);
    await f.call('openai_ads_create_custom_audience', { ...args, confirm: true, confirmationToken: p.confirmationToken });
    const [upload, create] = f.posts();
    expect(upload.file).toBe([sha('a@example.com'), sha('b@example.com')].sort().join('\n'));
    expect(create.body).toMatchObject({ mimetype: 'text/plain', identifier_type: 'email_sha256' });
    expect(create.body.identifier_resolution).toBeUndefined();
  });
});
