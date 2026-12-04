import { z } from 'zod';
import { MEDIA_FILE_LIMITS } from '@get-mcp-ads/db/launcher';
import { encryptToken, decryptToken } from './crypto';
import { PinterestClient } from './sources/pinterest_ads/platforms/pinterest/client';
import type { PinterestConfig } from './sources/pinterest_ads/config';
import type { ToolShape } from './registry';

type Row = Record<string, any>;
type Collector = { tool(name: string, description: string, shape: ToolShape, handler: (args: Row) => Promise<unknown>): void };
const MAX_VIDEO = MEDIA_FILE_LIMITS.video;
const account = { adAccountId: z.string().regex(/^\d+$/) };
const receipt = { uploadReceipt: z.string().min(1).max(24000).describe('Opaque upload receipt from pinterest_prepare_video_upload, bound to this organization, advertiser and frozen file.') };
const source = { sourceUrl: z.string().url().describe('Signed frozen Launcher video URL. Bind the imported asset using {$asset,field:"url"}; arbitrary external URLs are not accepted.') };
const confirm = { confirm: z.boolean().optional().describe('Preview by default; true transfers the approved video.') };
const output = (value: unknown, isError = false) => ({ ...(isError ? { isError: true } : {}), content: [{ type: 'text' as const, text: JSON.stringify(value) }] });

function nativeUpload(raw: string) {
  const u = new URL(raw);
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !/(^|\.)s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(u.hostname)) throw new Error('Pinterest returned an unsupported upload destination.');
  return u.href;
}
async function frozenSource(raw: string, config: PinterestConfig) {
  const u = new URL(raw);
  if (!config.mediaOrigin || !config.jobSigningKey || !config.orgId || u.origin !== new URL(config.mediaOrigin).origin || u.username || u.password || u.search || u.hash || !u.pathname.startsWith('/launcher-media/')) throw new Error('Video source must be a signed frozen Launcher file in this organization.');
  let token: Row;
  try { token = JSON.parse(await decryptToken(u.pathname.slice('/launcher-media/'.length), config.jobSigningKey)); }
  catch { throw new Error('Invalid frozen media link.'); }
  if (token.purpose !== 'launcher-media' || token.orgId !== config.orgId || !Number.isFinite(token.expires) || token.expires <= Date.now() || !token.id || !token.assetId || !token.revision) throw new Error('Frozen media link expired or belongs to another organization.');
  return { launchId: token.id, revision: token.revision, assetId: token.assetId, workspaceId: token.workspaceId };
}
async function readReceipt(value: string, accountId: string, config: PinterestConfig, allowExpiredRead = false) {
  let r: Row;
  try { r = JSON.parse(await decryptToken(value, config.jobSigningKey!)); }
  catch { throw new Error('Invalid Pinterest upload receipt.'); }
  if (r.purpose !== 'pinterest-video' || r.orgId !== config.orgId || r.adAccountId !== accountId || r.environment !== (config.environment ?? 'production') || !Number.isFinite(r.expires) || !allowExpiredRead && r.expires <= Date.now()) throw new Error('Pinterest upload receipt expired or belongs to another advertiser.');
  nativeUpload(r.url);
  return r;
}

function multipart(parameters: Record<string, string>, video: ReadableStream<Uint8Array>, size: number, mime: string) {
  const boundary = 'getmcpads-' + crypto.randomUUID();
  const encoder = new TextEncoder();
  const prefix = encoder.encode(Object.entries(parameters).map(([key, value]) => {
    if (!/^[\w.-]+$/.test(key) || key === 'file' || typeof value !== 'string' || value.length > 16000) throw new Error('Invalid native upload parameters.');
    return `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`;
  }).join('') + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="creative.${mime === 'video/mp4' ? 'mp4' : 'mov'}"\r\nContent-Type: ${mime}\r\n\r\n`);
  const suffix = encoder.encode(`\r\n--${boundary}--\r\n`);
  const reader = video.getReader(); let stage = 0, count = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (stage === 0) { controller.enqueue(prefix); stage = 1; return; }
        const next = await reader.read();
        if (next.done) {
          if (count !== size) throw new Error('Frozen video length changed during upload.');
          controller.enqueue(suffix); controller.close(); reader.releaseLock(); return;
        }
        count += next.value.byteLength;
        if (count > size || count > MAX_VIDEO) throw new Error('Frozen video exceeds the approved file size.');
        controller.enqueue(next.value);
      } catch (error) { await reader.cancel().catch(() => {}); controller.error(error); }
    },
    cancel(reason) { return reader.cancel(reason); },
  });
  return { body, boundary, length: prefix.byteLength + size + suffix.byteLength };
}

export function registerPinterestVideoUploads(c: Collector, config: PinterestConfig, readOnly: boolean) {
  const api = new PinterestClient(config);
  const register = (name: string, description: string, shape: ToolShape, execute: (a: Row) => Promise<unknown>) => {
    const schema = z.object(shape).strict();
    c.tool(name, description, schema.shape, async raw => {
      try { return output(await execute(schema.parse(raw))); }
      catch (error) { return output({ applied: false, error: (error as Error).message, retrySafe: false }, true); }
    });
  };
  if (readOnly) {
    register('pinterest_get_video_upload', 'Read processing status for this advertiser-bound uploaded video. Only ready:true permits video Pin creation; registration or HTTP 204 is insufficient.', { ...account, ...receipt }, async a => {
      const r = await readReceipt(a.uploadReceipt, a.adAccountId, config, true);
      await api.getAdAccount(a.adAccountId);
      const media = await api.getResource('/media/' + r.mediaId, {}) as Row;
      if (String(media.media_id) !== r.mediaId) throw new Error('Pinterest returned another media ID.');
      return { mediaId: r.mediaId, status: media.status, ready: media.status === 'succeeded', failed: media.status === 'failed' };
    });
    return;
  }
  register('pinterest_prepare_video_upload', 'Register an upload for a frozen Launcher video and save its opaque receipt before transferring bytes. Does not create a Pin or ad. Preview, confirm, upload, then check processing.', { ...account, ...source, ...confirm }, async a => {
    if (!a.confirm) return { applied: false, action: 'prepare_video_upload', adAccountId: a.adAccountId, payload: { sourceUrl: a.sourceUrl }, validation: { local: true, pinterest: false } };
    const identity = await frozenSource(a.sourceUrl, config);
    const head = await fetch(a.sourceUrl, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(20000) });
    const size = Number(head.headers.get('content-length')), mime = head.headers.get('content-type')?.split(';')[0];
    if (!head.ok || !Number.isSafeInteger(size) || size <= 0 || size > MAX_VIDEO || !['video/mp4', 'video/quicktime'].includes(mime ?? '')) throw new Error('Frozen video is unavailable, has an unsupported type or exceeds 500 MB (500,000,000 bytes).');
    await api.getAdAccount(a.adAccountId);
    const media = await api.mutate('/media', 'POST', { media_type: 'video' }) as Row;
    if (!/^\d+$/.test(media.media_id) || !media.upload_parameters || typeof media.upload_parameters !== 'object') throw new Error('Pinterest media registration outcome unknown; inspect before registering again.');
    const expires = Date.now() + 60 * 60_000;
    const uploadReceipt = await encryptToken(JSON.stringify({ purpose: 'pinterest-video', orgId: config.orgId, adAccountId: a.adAccountId, environment: config.environment ?? 'production', ...identity, size, mime, mediaId: String(media.media_id), url: nativeUpload(media.upload_url), parameters: media.upload_parameters, expires }), config.jobSigningKey!);
    return { applied: true, result: { mediaId: String(media.media_id), uploadReceipt }, expiresAt: new Date(expires).toISOString(), ready: false };
  });
  register('pinterest_upload_video', 'Stream the frozen video to the native destination saved in uploadReceipt. No bearer credential is sent to storage. Does not register another media or activate advertising. Follow with pinterest_get_video_upload.', { ...account, ...source, ...receipt, ...confirm }, async a => {
    if (!a.confirm) return { applied: false, action: 'upload_video', payload: { sourceUrl: a.sourceUrl }, validation: { local: true, pinterest: false } };
    const r = await readReceipt(a.uploadReceipt, a.adAccountId, config), identity = await frozenSource(a.sourceUrl, config);
    if (Object.entries(identity).some(([key, value]) => r[key] !== value)) throw new Error('Upload source differs from the registered frozen asset.');
    await api.getAdAccount(a.adAccountId);
    const input = await fetch(a.sourceUrl, { redirect: 'manual', signal: AbortSignal.timeout(120000) });
    if (!input.ok || !input.body || Number(input.headers.get('content-length')) !== r.size || input.headers.get('content-type')?.split(';')[0] !== r.mime) { await input.body?.cancel(); throw new Error('Frozen video no longer matches the registered size/type.'); }
    const form = multipart(r.parameters, input.body, r.size, r.mime);
    let body = form.body, piping: Promise<void> | undefined;
    if (typeof FixedLengthStream !== 'undefined') {
      const fixed = new FixedLengthStream(form.length); piping = form.body.pipeTo(fixed.writable); piping.catch(() => {}); body = fixed.readable;
    }
    const options = { method: 'POST', redirect: 'manual', headers: { 'content-type': `multipart/form-data; boundary=${form.boundary}`, 'content-length': String(form.length) }, body, duplex: 'half', signal: AbortSignal.timeout(120000) } as RequestInit;
    try {
      const response = await fetch(nativeUpload(r.url), options);
      await response.body?.cancel();
      if (!response.ok) throw new Error(`Pinterest storage upload returned HTTP ${response.status}; inspect this media before retrying.`);
      await piping;
      return { applied: true, result: { mediaId: r.mediaId, byteLength: r.size }, ready: false };
    } catch { throw new Error('Pinterest video transfer outcome unknown. Check the saved media receipt; do not register another video automatically.'); }
  });
}
