import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../src/registry';

const run = async (n: string, a: Record<string, unknown>) => JSON.parse((await collect('meta_ads', { accessToken: 'private-token', apiVersion: 'v26.0' }).find(t => t.name === n)!.handler(a) as any).content[0].text);
let stored: string, requests: { method: string; url: URL }[];
beforeEach(() => {
  stored = 'ISO copy'; requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url: any, init: any = {}) => {
    const u = new URL(String(url)), method = init.method || 'GET'; requests.push({ method, url: u });
    if (method === 'POST') { stored = new URLSearchParams(init.body).get('name') ?? stored; return Response.json({ success: true }); }
    return Response.json({ id: u.pathname.split('/').pop(), account_id: '123', currency: 'EUR', name: stored });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('Meta rename readback', () => {
  it('confirms the exact name read back from Meta', async () => {
    const result = await run('meta_rename_campaign', { adAccountId: '123', campaignId: '200', name: 'ISO_META_COPY', confirm: true });
    expect(result).toMatchObject({ applied: true, verification: { id: '200', name: 'ISO_META_COPY', confirmed: true } });
  });
  it('flags a different name instead of claiming success', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: any, init: any = {}) => (init.method || 'GET') === 'POST' ? Response.json({ success: true }) : Response.json({ id: '300', account_id: '123', currency: 'EUR', name: 'Old name' })));
    const result = await run('meta_rename_adset', { adAccountId: '123', adSetId: '300', name: 'New name', confirm: true });
    expect(result.verification).toMatchObject({ confirmed: false, name: 'Old name' });
  });
  it('stays a preview without confirm', async () => {
    const result = await run('meta_rename_ad', { adAccountId: '123', adId: '400', name: 'ISO ad' });
    expect(result.verification).toBeUndefined();
    expect(requests).toHaveLength(0);
  });
});

describe('Meta pixels', () => {
  it('no longer reads the removed ad account offline_conversion_data_sets edge', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: any) => { requests.push({ method: 'GET', url: new URL(String(url)) }); return Response.json({ data: [], paging: {} }); }));
    const result = await run('meta_get_pixels', { adAccountId: 'act_123', includeDatasets: true });
    expect(requests.some(r => r.url.pathname.endsWith('/offline_conversion_data_sets'))).toBe(false);
    expect(JSON.stringify(result)).not.toContain('offline_conversion_data_sets');
  });
});
