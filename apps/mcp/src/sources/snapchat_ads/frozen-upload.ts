import { z } from 'zod';
import { MEDIA_FILE_LIMITS } from '@get-mcp-ads/db/launcher';
import { encryptToken, decryptToken } from '../../crypto';
import type { ToolShape } from '../../registry';
import { SnapClient, SnapRateLimited, SnapValidationRejection, snapRateLimitedResult, trackSnapCall, type SnapConfig, type Row } from './client';

const PART_SIZE = 8 * 1024 * 1024;
const uuid = z.string().guid().describe('Native Snapchat entity UUID.');
const account = { adAccountId: uuid };
const source = { sourceUrl: z.string().url().describe('Signed frozen Launcher media URL; bind {$asset,field:"url"}.') };
const receipt = { uploadReceipt: z.string().min(1).max(24000).describe('Opaque receipt from snapchat_prepare_frozen_upload, bound to this account and frozen original.') };
const confirm = { confirm: z.boolean().default(false).describe('False previews locally; true applies exactly this reviewed transfer.') };
type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (args: Row) => Promise<unknown>): void };

async function sourceIdentity(raw: string, config: SnapConfig) {
  const url = new URL(raw);
  if (!config.orgId || !config.jobSigningKey || !config.mediaOrigin || url.origin !== new URL(config.mediaOrigin).origin || url.username || url.password || url.search || url.hash || !url.pathname.startsWith('/launcher-media/')) throw new Error('Source must be a signed frozen Launcher file.');
  const value = JSON.parse(await decryptToken(url.pathname.slice('/launcher-media/'.length), config.jobSigningKey));
  if (value.purpose !== 'launcher-media' || value.orgId !== config.orgId || !Number.isFinite(value.expires) || value.expires <= Date.now() || !value.id || !value.revision || !value.assetId || !value.workspaceId) throw new Error('Frozen source expired or belongs to another organization.');
  return { launchId: value.id, revision: value.revision, assetId: value.assetId, workspaceId: value.workspaceId };
}
function nativePath(path: unknown, mediaId: string, action: string): string {
  if (typeof path !== 'string' || !new RegExp('^/(?:[a-z]{2,16}/)?v1/media/' + mediaId + '/multipart-upload-v2\\?action=' + action + '$').test(path)) throw new Error('Snap returned an invalid multipart destination.');
  return path;
}
async function readReceipt(raw: string, accountId: string, config: SnapConfig) {
  if (!config.jobSigningKey || !config.orgId) throw new Error('Frozen uploads are not configured.');
  const value = JSON.parse(await decryptToken(raw, config.jobSigningKey));
  if (value.purpose !== 'snap-frozen-upload' || value.orgId !== config.orgId || value.accountId !== accountId || !Number.isFinite(value.expires) || value.expires <= Date.now()) throw new Error('Upload receipt expired or belongs to another account.');
  uuid.parse(value.mediaId);
  if (value.type === 'VIDEO') {
    uuid.parse(value.uploadId);
    nativePath(value.addPath, value.mediaId, 'ADD'); nativePath(value.finalizePath, value.mediaId, 'FINALIZE');
  }
  return value;
}
async function boundedBytes(response: Response, length: number) {
  if (!response.body) throw new Error('Frozen file has no bytes.');
  const reader = response.body.getReader(), bytes = new Uint8Array(length); let offset = 0;
  try {
    while (true) {
      const next = await reader.read(); if (next.done) break;
      if (offset + next.value.length > length) throw new Error('Frozen response exceeds the requested part.');
      bytes.set(next.value, offset); offset += next.value.length;
    }
    if (offset !== length) throw new Error('Frozen response is truncated.');
    return bytes;
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export function registerSnapFrozenUploads(c: Collector, config: SnapConfig) {
  const api = new SnapClient(config);
  const handlers = new Map<string, (args: Row) => Promise<any>>();
  function register(name: string, description: string, shape: ToolShape, run: (args: Row) => Promise<unknown>) {
    handlers.set(name, run);
    c.tool(name, description, shape, async raw => {
      try { return { content: [{ type: 'text' as const, text: JSON.stringify(await trackSnapCall(() => run(z.object(shape).strict().parse(raw)))) }] }; }
      catch (error) { if (error instanceof SnapRateLimited && !error.afterWrite) return snapRateLimitedResult(error); return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error: (error as Error).message, retrySafe: false, ...(error instanceof SnapValidationRejection ? { applied: false, outcome: 'rejected' } : {}) }) }] }; }
    });
  }
  register('snapchat_prepare_frozen_upload', 'Prepare a resumable upload for an existing media object from a frozen Launcher file. Images: PNG/JPEG up to 5 MB. Videos: MP4/MOV up to the shared 500 MB limit. Returns a signed receipt and part count; does not create another media or ad.', { ...account, ...source, mediaId: uuid, ...confirm }, async a => {
    if (!a.confirm) return { preview: true, payload: { mediaId: a.mediaId, sourceUrl: a.sourceUrl }, providerValidated: false };
    const identity = await sourceIdentity(a.sourceUrl, config);
    const head = await fetch(a.sourceUrl, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(20000) });
    const size = Number(head.headers.get('content-length')), mime = head.headers.get('content-type')?.split(';')[0];
    await head.body?.cancel();
    const type = ['image/png', 'image/jpeg'].includes(mime ?? '') ? 'IMAGE' : ['video/mp4', 'video/quicktime'].includes(mime ?? '') ? 'VIDEO' : null;
    if (!head.ok || !type || !Number.isSafeInteger(size) || size <= 0 || size > (type === 'IMAGE' ? 5_000_000 : MEDIA_FILE_LIMITS.video)) throw new Error('Frozen file is unavailable or exceeds the supported size/type.');
    if (a.imageOnly && type !== 'IMAGE') throw new Error('This tool requires a frozen image. Use multipart preparation for video.');
    const medium = await api.entity('media', a.mediaId, a.adAccountId);
    if (medium.type !== type || medium.media_status !== 'PENDING_UPLOAD') throw new Error('Use a matching, account-owned media object awaiting upload.');
    const count = Math.ceil(size / PART_SIZE);
    let upload: Row = {};
    if (type === 'VIDEO') {
      const form = new FormData(); form.append('file_name', mime === 'video/mp4' ? 'creative.mp4' : 'creative.mov'); form.append('file_size', String(size)); form.append('number_of_parts', String(count));
      const result = await api.request(`/media/${a.mediaId}/multipart-upload-v2?action=INIT`, 'POST', form);
      upload = { uploadId: uuid.parse(result.upload_id), addPath: nativePath(result.add_path, a.mediaId, 'ADD'), finalizePath: nativePath(result.finalize_path, a.mediaId, 'FINALIZE') };
    }
    const expires = Date.now() + 60 * 60_000;
    const uploadReceipt = await encryptToken(JSON.stringify({ purpose: 'snap-frozen-upload', orgId: config.orgId, accountId: a.adAccountId, ...identity, mediaId: a.mediaId, type, mime, size, count, expires, ...upload }), config.jobSigningKey!);
    return { applied: true, result: { mediaId: a.mediaId, uploadReceipt, numberOfParts: count, partSize: PART_SIZE, byteLength: size }, ready: false };
  });
  register('snapchat_upload_frozen_part', 'Transfer one exact frozen file range using the saved upload receipt. One-based part number, at most 8 MiB in memory. Save every partReceipt for finalization; successful parts are never replayed by the Launcher.', { ...account, ...source, ...receipt, partNumber: z.number().int().min(1).max(Math.ceil(MEDIA_FILE_LIMITS.video / PART_SIZE)).describe('One-based part number, at most the preparation receipt numberOfParts.'), ...confirm }, async a => {
    if (!a.confirm) return { preview: true, payload: { sourceUrl: a.sourceUrl, partNumber: a.partNumber }, providerValidated: false };
    const r = await readReceipt(a.uploadReceipt, a.adAccountId, config), identity = await sourceIdentity(a.sourceUrl, config);
    if (Object.entries(identity).some(([key, value]) => r[key] !== value) || a.partNumber > r.count) throw new Error('Part does not belong to this frozen upload.');
    await api.entity('media', r.mediaId, a.adAccountId);
    const offset = (a.partNumber - 1) * PART_SIZE, length = Math.min(PART_SIZE, r.size - offset), end = offset + length - 1;
    const input = await fetch(a.sourceUrl, { headers: { Range: `bytes=${offset}-${end}` }, redirect: 'manual', signal: AbortSignal.timeout(30000) });
    if (input.status !== 206 || input.headers.get('content-range') !== `bytes ${offset}-${end}/${r.size}` || Number(input.headers.get('content-length')) !== length || input.headers.get('content-type')?.split(';')[0] !== r.mime) { await input.body?.cancel(); throw new Error('Frozen range differs from the approved file.'); }
    const bytes = await boundedBytes(input, length), form = new FormData();
    if (r.type === 'VIDEO') { form.append('upload_id', r.uploadId); form.append('part_number', String(a.partNumber)); }
    form.append('file', new Blob([bytes], { type: r.mime }), r.type === 'VIDEO' ? 'part.bin' : r.mime === 'image/png' ? 'creative.png' : 'creative.jpg');
    await api.request(r.type === 'VIDEO' ? r.addPath : `/media/${r.mediaId}/upload`, 'POST', form, true, r.type === 'VIDEO');
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(a.uploadReceipt)))).map(v => v.toString(16).padStart(2, '0')).join('');
    const partReceipt = await encryptToken(JSON.stringify({ purpose: 'snap-frozen-part', digest, partNumber: a.partNumber }), config.jobSigningKey!);
    return { applied: true, result: { mediaId: r.mediaId, partNumber: a.partNumber, byteLength: length, partReceipt } };
  });
  register('snapchat_finalize_frozen_upload', 'Finalize only after every frozen upload part has an acknowledged signed partReceipt. Returns mediaId; follow with snapchat_get_media_status until ready:true before creating a creative.', { ...account, ...receipt, partReceipts: z.array(z.string().min(1).max(2000)).min(1).max(Math.ceil(MEDIA_FILE_LIMITS.video / PART_SIZE)).describe('Every saved partReceipt from this upload, once each. No missing or duplicate parts.'), ...confirm }, async a => {
    if (!a.confirm) return { preview: true, parts: a.partReceipts.length, providerValidated: false };
    const r = await readReceipt(a.uploadReceipt, a.adAccountId, config);
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(a.uploadReceipt)))).map(v => v.toString(16).padStart(2, '0')).join('');
    const numbers = new Set<number>();
    for (const raw of a.partReceipts) {
      const p = JSON.parse(await decryptToken(raw, config.jobSigningKey!));
      if (p.purpose !== 'snap-frozen-part' || p.digest !== digest || !Number.isInteger(p.partNumber) || p.partNumber < 1 || p.partNumber > r.count) throw new Error('Part receipt belongs to another upload.');
      numbers.add(p.partNumber);
    }
    if (numbers.size !== r.count || a.partReceipts.length !== r.count) throw new Error('Every part must be acknowledged exactly once before finalization.');
    await api.entity('media', r.mediaId, a.adAccountId);
    if (r.type === 'VIDEO') {
      const form = new FormData(); form.append('upload_id', r.uploadId);
      await api.request(r.finalizePath, 'POST', form, true, true);
    }
    return { applied: true, result: { mediaId: r.mediaId }, ready: false };
  });
  register('snapchat_upload_frozen_image', 'Upload one frozen PNG/JPEG up to 5 MB into an existing media object. Bounded transfer with one native mutation; no extra multipart steps. Follow /result/mediaId with get_media_status ready:true. Supports large image lots without expanding each image into video upload parts.', { ...account, ...source, mediaId: uuid, ...confirm }, async a => {
    if (!a.confirm) return { preview: true, payload: { mediaId: a.mediaId, sourceUrl: a.sourceUrl }, providerValidated: false };
    const prepared = await handlers.get('snapchat_prepare_frozen_upload')!({ ...a, imageOnly: true });
    await handlers.get('snapchat_upload_frozen_part')!({ ...a, uploadReceipt: prepared.result.uploadReceipt, partNumber: 1 });
    return { applied: true, result: { mediaId: a.mediaId }, ready: false };
  });
}
