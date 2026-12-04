import { afterEach, expect, it, vi } from 'vitest';
import { collect } from '../src/registry';
import { encryptToken } from '../src/crypto';
import { nativePayload } from '../src/launcher/engine';

const account = 'e2388280-0000-4000-8000-000000000001', media = 'bb427192-1670-460b-94e1-6f06d31650ed', uploadId = '7a544b38-3037-42ec-8514-464610058e8c';
const config = { accessToken: 'SECRET_SNAP', orgId: 'org', jobSigningKey: 'a'.repeat(64), mediaOrigin: 'https://mcp.example.test' };
const tools = collect('snapchat_ads', config), PART = 8 * 1024 * 1024;
const call = async (name: string, args: any) => nativePayload(await tools.find(t => t.name === name)!.handler({ adAccountId: account, confirm: true, ...args }) as any) as any;
const path = (action: string) => `/europe/v1/media/${media}/multipart-upload-v2?action=${action}`;
const source = async (overrides = {}) => config.mediaOrigin + '/launcher-media/' + await encryptToken(JSON.stringify({ purpose: 'launcher-media', orgId: 'org', workspaceId: 'workspace', id: 'launch', revision: 1, assetId: 'hero', expires: Date.now() + 600_000, ...overrides }), config.jobSigningKey);
afterEach(() => vi.unstubAllGlobals());

function mockFile(size: number, mime = 'video/mp4', override?: (url: string, init: any) => Response | undefined) {
  const sent: { part: number; bytes: number }[] = [];
  const fetcher = vi.fn(async (url: string, init: any = {}) => {
    const overridden = override?.(url, init); if (overridden) return overridden;
    if (url.startsWith(config.mediaOrigin)) {
      expect(init.headers?.Authorization).toBeUndefined(); expect(init.redirect).toBe('manual');
      if (init.method === 'HEAD') return new Response(null, { headers: { 'content-length': String(size), 'content-type': mime } });
      const [start, end] = init.headers.Range.slice(6).split('-').map(Number), length = end - start + 1;
      return new Response(new Uint8Array(length).fill(start === 0 ? 1 : 2), { status: 206, headers: { 'content-length': String(length), 'content-type': mime, 'content-range': `bytes ${start}-${end}/${size}` } });
    }
    expect(url.startsWith('https://adsapi.snapchat.com/')).toBe(true);
    expect(init.headers.Authorization).toBe('Bearer SECRET_SNAP');
    if (init.method === 'GET') return Response.json({ media: [{ media: { id: media, ad_account_id: account, type: mime.startsWith('image/') ? 'IMAGE' : 'VIDEO', media_status: 'PENDING_UPLOAD' } }] });
    if (url.endsWith('action=INIT')) return Response.json({ upload_id: uploadId, add_path: path('ADD'), finalize_path: path('FINALIZE') });
    if (url.endsWith('action=ADD') || url.endsWith('/upload')) {
      const blob = init.body.get('file') as Blob;
      sent.push({ part: Number(init.body.get('part_number') ?? 1), bytes: blob.size });
      expect(new Uint8Array(await blob.arrayBuffer())[0]).toBe(sent.at(-1)!.part === 1 ? 1 : 2);
    }
    return Response.json({ request_status: 'SUCCESS' });
  });
  vi.stubGlobal('fetch', fetcher); return { fetcher, sent };
}
it('uploads two exact parts, preserves receipts and finalizes without another media registration', async () => {
  const { fetcher, sent } = mockFile(PART + 5), sourceUrl = await source();
  const prepared = await call('snapchat_prepare_frozen_upload', { mediaId: media, sourceUrl });
  expect(prepared.result.numberOfParts).toBe(2);
  const { uploadReceipt } = prepared.result;
  const first = await call('snapchat_upload_frozen_part', { uploadReceipt, sourceUrl, partNumber: 1 });
  const second = await call('snapchat_upload_frozen_part', { uploadReceipt, sourceUrl, partNumber: 2 });
  const finished = await call('snapchat_finalize_frozen_upload', { uploadReceipt, partReceipts: [first.result.partReceipt, second.result.partReceipt] });
  expect(sent).toEqual([{ part: 1, bytes: PART }, { part: 2, bytes: 5 }]);
  expect(finished).toMatchObject({ applied: true, result: { mediaId: media }, ready: false });
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('action=INIT'))).toHaveLength(1);
  expect(fetcher.mock.calls.filter(([url]) => url.includes('/adaccounts/'))).toHaveLength(0);
});
it.each(['image/png', 'image/jpeg'])('uploads a frozen %s without multipart initialization', async mime => {
  const { fetcher, sent } = mockFile(128, mime), sourceUrl = await source();
  const { result: { uploadReceipt } } = await call('snapchat_prepare_frozen_upload', { mediaId: media, sourceUrl });
  const { result: { partReceipt } } = await call('snapchat_upload_frozen_part', { uploadReceipt, sourceUrl, partNumber: 1 });
  await call('snapchat_finalize_frozen_upload', { uploadReceipt, partReceipts: [partReceipt] });
  expect(sent).toEqual([{ part: 1, bytes: 128 }]); expect(fetcher.mock.calls.some(([u]) => u.includes('action='))).toBe(false);
});
it.each([['image/png', 5_000_001], ['video/mp4', 500_000_001], ['text/html', 100], ['video/mp4', 0]])('rejects unsupported file %s %i before a native mutation', async (mime, size) => {
  const { fetcher } = mockFile(Number(size), String(mime));
  await expect(call('snapchat_prepare_frozen_upload', { mediaId: media, sourceUrl: await source() })).rejects.toThrow('size/type');
  expect(fetcher.mock.calls.every(([u]) => u.startsWith(config.mediaOrigin))).toBe(true);
});
it.each([{ orgId: 'foreign' }, { expires: 1 }, { purpose: 'wrong' }, { workspaceId: null }])('rejects a foreign or expired frozen source before fetch: %j', async fields => {
  const { fetcher } = mockFile(100);
  await expect(call('snapchat_prepare_frozen_upload', { mediaId: media, sourceUrl: await source(fields) })).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(['https://evil.example/file', 'https://mcp.example.test/other', 'http://mcp.example.test/launcher-media/x'])('rejects arbitrary URL %s before fetch', async sourceUrl => {
  const { fetcher } = mockFile(100);
  await expect(call('snapchat_prepare_frozen_upload', { mediaId: media, sourceUrl })).rejects.toThrow('signed frozen'); expect(fetcher).not.toHaveBeenCalled();
});
it('refuses to mix assets, revisions or advertisers between parts', async () => {
  const { fetcher } = mockFile(10), sourceUrl = await source();
  const { result: { uploadReceipt } } = await call('snapchat_prepare_frozen_upload', { mediaId: media, sourceUrl });
  fetcher.mockClear();
  for (const fields of [{ assetId: 'other' }, { revision: 2 }, { workspaceId: 'other' }]) await expect(call('snapchat_upload_frozen_part', { uploadReceipt, sourceUrl: await source(fields), partNumber: 1 })).rejects.toThrow('this frozen upload');
  await expect(call('snapchat_upload_frozen_part', { adAccountId: uploadId, uploadReceipt, sourceUrl, partNumber: 1 })).rejects.toThrow('another account');
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([200, 302, 206])('refuses ignored/redirected/truncated Range responses (%i) without sending bytes to Snap', async status => {
  const { fetcher } = mockFile(10, 'video/mp4', (url, init) => url.startsWith(config.mediaOrigin) && init.headers?.Range ? new Response('xx', { status, headers: { 'content-range': 'bytes 0-9/10', 'content-length': '10', 'content-type': 'video/mp4' } }) : undefined);
  const sourceUrl = await source(), { result: { uploadReceipt } } = await call('snapchat_prepare_frozen_upload', { mediaId: media, sourceUrl });
  await expect(call('snapchat_upload_frozen_part', { uploadReceipt, sourceUrl, partNumber: 1 })).rejects.toThrow();
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('action=ADD'))).toBe(false);
});
it('requires distinct acknowledged part receipts and refuses forged completion', async () => {
  const { fetcher } = mockFile(PART + 1), sourceUrl = await source();
  const { result: { uploadReceipt } } = await call('snapchat_prepare_frozen_upload', { mediaId: media, sourceUrl });
  const { result: { partReceipt } } = await call('snapchat_upload_frozen_part', { uploadReceipt, sourceUrl, partNumber: 1 });
  for (const partReceipts of [[partReceipt], [partReceipt, partReceipt], ['forged']]) await expect(call('snapchat_finalize_frozen_upload', { uploadReceipt, partReceipts })).rejects.toThrow();
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('action=FINALIZE'))).toBe(false);
});
it('a local preview never fetches the original or initializes an upload', async () => {
  const { fetcher } = mockFile(100);
  expect(await call('snapchat_prepare_frozen_upload', { mediaId: media, sourceUrl: await source(), confirm: false })).toMatchObject({ preview: true, providerValidated: false });
  expect(fetcher).not.toHaveBeenCalled();
});
it('transfers a frozen image in a single Launcher step and refuses video before mutation', async () => {
  const first = mockFile(128, 'image/jpeg');
  expect(await call('snapchat_upload_frozen_image', { mediaId: media, sourceUrl: await source() })).toMatchObject({ applied: true, result: { mediaId: media }, ready: false });
  expect(first.sent).toEqual([{ part: 1, bytes: 128 }]);
  const second = mockFile(128, 'video/mp4');
  await expect(call('snapchat_upload_frozen_image', { mediaId: media, sourceUrl: await source() })).rejects.toThrow('frozen image');
  expect(second.fetcher.mock.calls.every(([, init]) => init.method === 'HEAD')).toBe(true);
});
it.each([[400, true], [500, false]])('records a coded media refusal (HTTP %i) as rejected unless the server failed', async (status, rejected) => {
  mockFile(128, 'image/jpeg', (url, init) => url.endsWith('/upload') && init.method === 'POST'
    ? Response.json({ request_status: 'ERROR', error_code: 'E2601', debug_message: 'The media does not meet our requirements' }, { status }) : undefined);
  const raw: any = await tools.find(t => t.name === 'snapchat_upload_frozen_image')!.handler({ adAccountId: account, confirm: true, mediaId: media, sourceUrl: await source() });
  const body = JSON.parse(raw.content[0].text);
  expect(raw.isError).toBe(true);
  if (rejected) expect(body).toMatchObject({ applied: false, outcome: 'rejected' });
  else expect(body).not.toHaveProperty('outcome');
});
