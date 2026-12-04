import { afterEach, describe, expect, it, vi } from 'vitest';
import { collect } from '../src/registry';
import { CREATIVE_IMAGE_HOSTS, platformImageUrl } from '../src/creatives';
import { creativeAppContents } from '../src/creative-app';
import { creativeEvidence, evidenceArgs } from '../src/creative-evidence';
import { ALWAYS } from '../src/gateway';

const accountId = 'adacct_media';
const url = (expiry: string) => 'https://sdmntprsouthcentralus.oaiusercontent.com/files/file_test/raw?se=' + encodeURIComponent(expiry) + '&sig=synthetic';
const ad = (id: string, image?: string) => ({ id, name: id, creative: { type: 'chat_card', file_id: 'file_' + id, ...(image ? { image_url: image } : {}) } });
const response = (data: unknown) => new Response(JSON.stringify(data));
const gallery = (fetcher: typeof fetch) => collect('openai_ads', { accessToken: 'synthetic', verifiedAccountId: accountId, allowedAccountIds: [accountId], fetch: fetcher }).find(t => t.name === 'openai_ads_list_ad_creatives')!;
const data = (result: any) => JSON.parse(result.content[0].text);
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('ChatGPT Ads gallery media', () => {
  it('allows the observed signed media host in image inspection and the iframe CSP', () => {
    const signed = url('2030-01-01T12:00:00Z');
    expect(platformImageUrl(signed)).toBe(signed);
    expect(CREATIVE_IMAGE_HOSTS).toContain('https://*.oaiusercontent.com');
    expect(creativeAppContents().contents[0]._meta.ui.csp.resourceDomains).toContain('https://*.oaiusercontent.com');
    expect(platformImageUrl('https://oaiusercontent.com.attacker.invalid/file')).toBeNull();
  });
  it.each(['2026-10-21T12:59:00Z', '2026-10-21T13:00:30Z'])('rehydrates expired or nearly expired signed media (%s)', async expiry => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-21T13:00:00Z'));
    const fresh = url('2026-10-21T13:20:00Z');
    const fetcher = vi.fn(async (input: RequestInfo | URL) => new URL(String(input)).pathname === '/v1/ads' ? response({ data: [ad('ad_test', url(expiry))], has_more: false }) : response(ad('ad_test', fresh)));
    const result = data(await gallery(fetcher).handler({ adAccountId: accountId }));
    expect(result).toMatchObject({ platform: 'openai_ads', account_id: accountId, assets: [{ thumbnail: fresh, assetUrl: fresh }], partial: false });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('keeps fresh URLs without redundant detail calls', async () => {
    const fresh = url('2030-01-01T00:00:00Z');
    const fetcher = vi.fn(async () => response({ data: [ad('ad_test', fresh)], has_more: false }));
    expect(data(await gallery(fetcher).handler({ adAccountId: accountId })).assets[0].thumbnail).toBe(fresh);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each(['FR_Actual_ad.png', undefined])('uses the native ad name, with an ID fallback when absent (%s)', async name => {
    const native = { ...ad('ad_test', url('2030-01-01T00:00:00Z')), name };
    Object.assign(native.creative, { title: 'Creative headline', file_name: 'uploaded_asset.png' });
    const fetcher = vi.fn(async () => response({ data: [native], has_more: false }));
    const item = data(await gallery(fetcher).handler({ adAccountId: accountId })).assets[0];
    expect(item).toMatchObject({ name: name ?? 'Ad ad_test', nameSource: 'ad', relatedAds: [{ id: 'ad_test', name: name ?? null }] });
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it('reports media still expired after its one detail read as unavailable', async () => {
    const expired = url('2020-01-01T00:00:00Z');
    const fetcher = vi.fn(async (input: RequestInfo | URL) => new URL(String(input)).pathname === '/v1/ads' ? response({ data: [ad('ad_test', expired)], has_more: false }) : response(ad('ad_test', expired)));
    const result = data(await gallery(fetcher).handler({ adAccountId: accountId }));
    expect(result).toMatchObject({ assets: [], partial: true, unavailableIds: ['ad_test'] });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('reads exact selected ad IDs for metrics cards without scanning another list page', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => response(ad(new URL(String(input)).pathname.split('/').at(-1)!, url('2030-01-01T00:00:00Z'))));
    const result = data(await gallery(fetcher).handler({ adAccountId: accountId, adIds: ['ad_one', 'ad_two', 'ad_one'] }));
    expect(result.assets.map((a: any) => a.id)).toEqual(['ad_one', 'ad_two']);
    expect(result).toMatchObject({ hasMore: false, nextCursor: null, nativeAdCount: 2 });
    expect(fetcher.mock.calls.map(([u]) => new URL(String(u)).pathname)).toEqual(['/v1/ads/ad_one', '/v1/ads/ad_two']);
  });
  it('rejects mismatched exact ad readback without leaking another creative', async () => {
    const fetcher = vi.fn(async () => response(ad('ad_other', url('2030-01-01T00:00:00Z'))));
    const result: any = await gallery(fetcher).handler({ adAccountId: accountId, adIds: ['ad_selected'] });
    expect(result.isError).toBe(true);
    expect(data(result).error.code).toBe('INVALID_RESPONSE');
    expect(JSON.stringify(result)).not.toContain('ad_other');
  });
});

it('inspects only the selected ChatGPT ad after refreshing its signed image', async () => {
  const fresh = url('2030-01-01T00:00:00Z');
  const native = vi.fn(async () => response(ad('ad_selected', fresh)));
  const download = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(new Uint8Array([255, 216, 255]), { headers: { 'content-type': 'image/jpeg' } }));
  vi.stubGlobal('fetch', download);
  try {
    expect((ALWAYS.find(t => t.name === 'show_creatives')!.inputSchema.properties as any).platform.enum).toContain('openai_ads');
    const query = evidenceArgs.parse({ platform: 'openai_ads', account_id: accountId, adIds: ['ad_selected'] });
    const call = vi.fn(async (_name: string, args: any) => data(await gallery(native).handler(args)));
    const result = await creativeEvidence(call, query);
    expect(call).toHaveBeenCalledWith('openai_ads_list_ad_creatives', { adAccountId: accountId, adIds: ['ad_selected'] });
    expect(result.structuredContent.media_coverage).toMatchObject({ requested_ids: ['ad_selected'], unresolved_ids: [], attached_images: 1 });
    expect(result.content.some(block => block.type === 'image')).toBe(true);
    expect(download).toHaveBeenCalledWith(fresh, expect.objectContaining({ redirect: 'manual' }));
    expect(download.mock.calls[0][1]).not.toHaveProperty('headers.Authorization');
  } finally { vi.unstubAllGlobals(); }
});
