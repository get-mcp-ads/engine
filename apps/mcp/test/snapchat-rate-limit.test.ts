import { afterEach, expect, it, vi } from 'vitest';
import { collect } from '../src/registry';
import { encryptToken } from '../src/crypto';
import { nativePayload } from '../src/launcher/engine';
import { SnapClient, SnapRateLimited, trackSnapCall } from '../src/sources/snapchat_ads/client';

const account = 'e2388280-0000-4000-8000-000000000001', media = 'bb427192-1670-460b-94e1-6f06d31650ed', campaign = '7a544b38-3037-42ec-8514-464610058e8c';
const config = { accessToken: 'SECRET_SNAP', orgId: 'org', jobSigningKey: 'a'.repeat(64), mediaOrigin: 'https://mcp.example.test' };
const tools = collect('snapchat_ads', config);
const run = async (name: string, args: any) => tools.find(t => t.name === name)!.handler({ adAccountId: account, confirm: true, ...args }) as any;
const source = async () => config.mediaOrigin + '/launcher-media/' + await encryptToken(JSON.stringify({ purpose: 'launcher-media', orgId: 'org', workspaceId: 'workspace', id: 'launch', revision: 1, assetId: 'hero', expires: Date.now() + 60_000 }), config.jobSigningKey);
const limited = () => new Response('{"request_status":"ERROR"}', { status: 429, headers: { 'retry-after': '30' } });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function stub(route: (url: string, method: string) => Response | undefined) {
  const seen: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any = {}) => {
    const method = init.method ?? 'GET'; seen.push(`${method} ${url}`);
    if (url.startsWith(config.mediaOrigin)) return new Response(null, { headers: { 'content-length': '1000', 'content-type': 'video/mp4' } });
    return route(url, method) ?? Response.json({ request_status: 'SUCCESS' });
  }));
  return seen;
}

it('turns a Snapchat 429 on the write into a wait the Launcher honours, nothing applied', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-18T17:00:00.000Z'));
  stub((url, method) => {
    if (method === 'GET') return Response.json({ media: [{ media: { id: media, ad_account_id: account, type: 'VIDEO', media_status: 'PENDING_UPLOAD' } }] });
    if (url.endsWith('action=INIT')) return limited();
  });
  const r = await run('snapchat_prepare_frozen_upload', { mediaId: media, sourceUrl: await source() });
  expect(r._meta).toEqual({ providerNotApplied: 'rate_limited', providerRetryAt: '2026-11-18T17:00:30.000Z' });
  expect(JSON.parse(r.content[0].text)).toMatchObject({ applied: false, outcome: 'rate_limited' });
  expect(() => nativePayload(r)).toThrow('Saved progress will resume after 2026-11-18T17:00:30.000Z');
});

it('waits on a 429 before the write too: nothing was sent', async () => {
  const seen = stub((_url, method) => method === 'GET' ? limited() : undefined);
  const r = await run('snapchat_prepare_frozen_upload', { mediaId: media, sourceUrl: await source() });
  expect(r._meta?.providerNotApplied).toBe('rate_limited');
  expect(seen.filter(s => s.startsWith('POST'))).toHaveLength(0);
});

it('never makes a wait of a 429 that follows a sent write in the same call', async () => {
  stub((_url, method) => method === 'POST' ? Response.json({ request_status: 'SUCCESS' }) : limited());
  const api = new SnapClient({ accessToken: 'x' });
  const before = await trackSnapCall(() => api.request('/media/x', 'GET').catch(e => e));
  expect(before).toBeInstanceOf(SnapRateLimited);
  expect(before.afterWrite).toBe(false);
  const after = await trackSnapCall(async () => { await api.request('/adaccounts/a/campaigns', 'POST', { campaigns: [{}] }); return api.request('/campaigns/x', 'GET').catch(e => e); });
  expect(after).toBeInstanceOf(SnapRateLimited);
  expect(after.afterWrite).toBe(true);
  stub(() => limited());
  const refused = await trackSnapCall(async () => { await api.request('/adaccounts/a/campaigns', 'POST', { campaigns: [{}] }).catch(() => {}); return api.request('/campaigns/x', 'GET').catch(e => e); });
  expect(refused.afterWrite).toBe(false);
  expect((await api.request('/media/x', 'GET').catch(e => e)).afterWrite).toBe(true);
});
