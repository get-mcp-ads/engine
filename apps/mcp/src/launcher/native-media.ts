import { z } from 'zod';
import { nativeMediaSchema, type Asset, type LaunchPlan, type Step } from './schema';
import { nativePayload, type ExecuteTool } from './engine';
import { normalAccount } from './policy';
import { MediaError } from './errors';

type Row = Record<string, any>;
type Native = z.infer<typeof nativeMediaSchema>;
export const accountMediaQuery = z.object({
  platform: nativeMediaSchema.shape.platform,
  accountId: nativeMediaSchema.shape.accountId.describe('Selected connected advertising account to browse. Never another account’s native media ID.'),
  kind: nativeMediaSchema.shape.kind,
  cursor: z.string().min(1).max(2000).optional().describe('Next cursor from this same account and kind.'),
  limit: z.number().int().min(1).max(50).default(25),
}).strict();
export type AccountMediaQuery = z.infer<typeof accountMediaQuery>;
export type NativeItem = { name: string; native: Native; mimeType: Asset['mimeType']; width?: number; height?: number; signature?: string; previewUrl?: string; playbackUrl?: string; thumbnailOnly: boolean; ready?: boolean };
const positive = (v: unknown) => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined;
const https = (v: unknown) => { try { const u = new URL(String(v)); return u.protocol === 'https:' && !u.username && !u.password ? u.href : undefined; } catch { return undefined; } };
export function nativeKey(n: Native) { return JSON.stringify([n.platform, normalAccount(n.accountId), n.kind, n.id]); }
function item(q: Pick<AccountMediaQuery, 'platform' | 'accountId' | 'kind'>, row: Row): NativeItem {
  const google = row.asset ?? {}, image = google.imageAsset ?? {}, youtube = google.youtubeVideoAsset ?? {};
  const snap = q.kind === 'image' ? row.image_metadata ?? {} : row.video_metadata ?? {};
  const id = String(q.platform === 'snapchat_ads' ? row.id : q.platform === 'google_ads' ? google.id : q.platform === 'meta_ads' ? q.kind === 'image' ? row.hash : row.id : row[q.kind + '_id']);
  if (!id || id === 'undefined') throw new MediaError('NATIVE_MEDIA_RESPONSE', 'The account library returned a medium without a stable identifier.');
  const preview = q.platform === 'snapchat_ads' ? row.download_link : q.platform === 'google_ads' ? q.kind === 'image' ? image.fullSize?.url : /^[a-zA-Z0-9_-]{11}$/.test(youtube.youtubeVideoId ?? '') ? `https://i.ytimg.com/vi/${youtube.youtubeVideoId}/hqdefault.jpg` : undefined
    : q.platform === 'meta_ads' ? q.kind === 'image' ? row.url_128 ?? row.url : row.thumbnail_preferred?.uri ?? row.preferred_thumbnail_url ?? row.picture : q.kind === 'image' ? row.image_url : row.cover_url;
  return {
    name: String(row.name ?? row.file_name ?? row.title ?? google.name ?? youtube.youtubeVideoTitle ?? id).slice(0, 200),
    native: { platform: q.platform, accountId: q.accountId, kind: q.kind, id },
    mimeType: q.kind === 'video' ? 'video/mp4' : 'image/jpeg',
    width: positive(row.original_width ?? row.width ?? (q.platform === 'snapchat_ads' ? snap.width_px : image.fullSize?.widthPixels)),
    height: positive(row.original_height ?? row.height ?? (q.platform === 'snapchat_ads' ? snap.height_px : image.fullSize?.heightPixels)),
    signature: typeof row.signature === 'string' ? row.signature : q.platform === 'snapchat_ads' && typeof row.hash === 'string' ? row.hash : q.platform === 'meta_ads' && q.kind === 'image' ? id : undefined,
    playbackUrl: q.kind === 'video' ? https(q.platform === 'meta_ads' ? row.source : q.platform === 'snapchat_ads' ? row.download_link : q.platform === 'tiktok_ads' ? row.video_url : undefined) : undefined,
    previewUrl: https(preview), thumbnailOnly: q.kind === 'video' && q.platform !== 'snapchat_ads',
    ready: q.platform === 'snapchat_ads' ? row.media_status === 'READY' : q.platform === 'tiktok_ads' && q.kind === 'video' ? Boolean(positive(row.duration_seconds) && positive(row.width) && positive(row.height)) : undefined,
  };
}
export async function listAccountMedia(q: AccountMediaQuery, call: ExecuteTool) {
  let data: Row, rows: Row[], cursor: string | undefined;
  if (q.platform === 'meta_ads') {
    data = nativePayload(await call(q.kind === 'image' ? 'meta_list_ad_images' : 'meta_list_ad_videos', { adAccountId: q.accountId, limit: q.limit, ...(q.kind === 'video' ? { includeSource: true } : {}), ...(q.cursor ? { cursor: q.cursor } : {}) }));
    rows = data[q.kind === 'image' ? 'images' : 'videos'] ?? [];
    cursor = data.paging?.next ? data.paging?.cursors?.after : undefined;
  } else if (q.platform === 'tiktok_ads') {
    if (q.cursor && !/^[1-9]\d{0,5}$/.test(q.cursor)) throw new MediaError('NATIVE_CURSOR', 'Use the page cursor returned for this library.');
    const page = Number(q.cursor ?? 1);
    data = nativePayload(await call(q.kind === 'image' ? 'tiktok_list_ad_images' : 'tiktok_list_ad_videos', { advertiserId: q.accountId, page, pageSize: q.limit }));
    rows = data[q.kind === 'image' ? 'images' : 'videos'] ?? [];
    if (Number(data.pageInfo?.total_page ?? data.pageInfo?.totalPage) > page) cursor = String(page + 1);
  } else if (q.platform === 'snapchat_ads') {
    data = nativePayload(await call('snapchat_get_media', { adAccountId: q.accountId, limit: q.limit, ...(q.cursor ? { cursor: q.cursor } : {}) }));
    rows = (data.media ?? []).map((v: Row) => v.media).filter((v: Row) => v && v.ad_account_id === q.accountId && v.type === q.kind.toUpperCase());
    if (data.paging?.next_link) {
      try { cursor = new URL(data.paging.next_link).searchParams.get('cursor') ?? undefined; } catch { /* Do not invent a cursor. */ }
    }
  } else {
    if (q.cursor && !/^\d{1,30}$/.test(q.cursor)) throw new MediaError('NATIVE_CURSOR', 'Use the asset cursor returned for this library.');
    data = nativePayload(await call(q.kind === 'image' ? 'google_ads_list_image_assets' : 'google_ads_list_video_assets', { customerId: q.accountId, limit: q.limit, ...(q.cursor ? { beforeAssetId: q.cursor } : {}) }));
    rows = data[q.kind === 'image' ? 'imageAssets' : 'videoAssets'] ?? [];
    if (rows.length === q.limit) cursor = String(rows.at(-1)?.asset?.id);
  }
  return { files: rows.map(row => item(q, row)), cursor, warnings: data.warnings ?? [], sourceContext: q,
    incomingBytes: 0, notes: ['These account-owned media count toward the selected-file limit. No original is copied to R2.', 'A native ID is usable only in this same advertising account. Another destination needs an accessible original.', 'Library availability does not guarantee eligibility for every ad format or placement.', 'This is the selected account media library, not the previously displayed creative gallery. No files are selected by listing them; when showing this picker, wait for the user’s selection before choosing campaign assets.'] };
}

export async function verifyNativeMedia(assets: Asset[], call: ExecuteTool): Promise<Map<string, NativeItem>> {
  const groups = new Map<string, Native[]>(), found = new Map<string, NativeItem>();
  for (const asset of assets) if (asset.native) {
    if (!asset.mimeType.startsWith(asset.native.kind + '/')) throw new MediaError('NATIVE_MEDIA_TYPE', 'The selected native medium has a different image/video type.');
    const n = asset.native, key = JSON.stringify([n.platform, normalAccount(n.accountId), n.kind]);
    const group = groups.get(key) ?? []; if (!group.some(v => v.id === n.id)) group.push(n); groups.set(key, group);
  }
  for (const group of groups.values()) {
    const q = group[0], chunkSize = q.platform === 'snapchat_ads' ? 1 : q.platform === 'google_ads' ? 8 : q.platform === 'meta_ads' && q.kind === 'video' ? 1 : q.kind === 'video' ? 60 : 100;
    for (let i = 0; i < group.length; i += chunkSize) {
      const chunk = group.slice(i, i + chunkSize), ids = chunk.map(n => n.id);
      let data: Row, rows: Row[];
      if (q.platform === 'snapchat_ads') {
        data = nativePayload(await call('snapchat_get_media_status', { adAccountId: q.accountId, mediaId: ids[0] }));
        if (data.ready !== true || data.media?.id !== ids[0] || data.media?.ad_account_id !== q.accountId || data.media?.type !== q.kind.toUpperCase()) throw new MediaError('NATIVE_MEDIA_UNAVAILABLE', 'The Snapchat medium is not ready or does not belong to this account/type.');
        rows = [data.media];
      } else if (q.platform === 'meta_ads' && q.kind === 'video') {
        data = nativePayload(await call('meta_get_uploaded_video', { adAccountId: q.accountId, videoId: ids[0] }));
        if (data.ready !== true) throw new MediaError('NATIVE_MEDIA_UNAVAILABLE', 'The selected Meta video is not ready in this account library.');
        rows = [{ id: ids[0], picture:data.thumbnailUrl }];
      } else if (q.platform === 'meta_ads') {
        data = nativePayload(await call('meta_list_ad_images', { adAccountId: q.accountId, hashes: ids, limit: 100 })); rows = data.images ?? [];
      } else if (q.platform === 'tiktok_ads') {
        data = nativePayload(await call('tiktok_get_asset_urls', { advertiserId: q.accountId, [q.kind === 'image' ? 'imageIds' : 'videoIds']: ids })); rows = data[q.kind === 'image' ? 'images' : 'videos'] ?? [];
      } else {
        if (ids.some(id => !/^\d{1,30}$/.test(id))) throw new MediaError('NATIVE_MEDIA_ID', 'Google native references require numeric asset IDs from this account library.');
        data = nativePayload(await call(q.kind === 'image' ? 'google_ads_list_image_assets' : 'google_ads_list_video_assets', { customerId: q.accountId, assetIds: ids, limit: 8 })); rows = data[q.kind === 'image' ? 'imageAssets' : 'videoAssets'] ?? [];
      }
      for (const row of rows) { const v = item(q, row); if (ids.includes(v.native.id) && v.ready !== false) found.set(nativeKey(v.native), v); }
      if (chunk.some(n => !found.has(nativeKey(n)))) throw new MediaError('NATIVE_MEDIA_UNAVAILABLE', 'A selected native medium is missing, inaccessible or still processing in this advertising account. No replacement upload was performed.');
    }
  }
  for (const asset of assets) if (asset.native && asset.nativeVerified) {
    const current = found.get(nativeKey(asset.native))!;
    for (const field of ['width', 'height', 'signature'] as const) if (asset.nativeVerified[field] !== undefined && asset.nativeVerified[field] !== current[field]) throw new MediaError('NATIVE_MEDIA_CHANGED', 'The selected native medium changed after review. Prepare a new proposal.');
  }
  return found;
}
export async function bindNativeMedia(plan: LaunchPlan, call: ExecuteTool): Promise<LaunchPlan> {
  const found = await verifyNativeMedia(plan.assets, call);
  return { ...plan, assets: plan.assets.map(a => { const v = a.native && found.get(nativeKey(a.native)); return v ? { ...a, nativeVerified: { ...(v.width ? { width: v.width } : {}), ...(v.height ? { height: v.height } : {}), ...(v.signature ? { signature: v.signature } : {}) } } : a; }) };
}
export async function checkStepNativeMedia(plan: LaunchPlan, step: Step, call: ExecuteTool) {
  const ids = new Set<string>();
  const visit = (v: any) => { if (!v || typeof v !== 'object') return; if (v.$asset) ids.add(v.$asset); Object.values(v).forEach(visit); };
  visit(step.arguments);
  await verifyNativeMedia(plan.assets.filter(a => ids.has(a.id)), call);
}
export async function nativeMediaPreviewLinks(plan: LaunchPlan, call: ExecuteTool) {
  try {
    const found=await verifyNativeMedia(plan.assets,call);
    return plan.assets.flatMap(a=>{const v=a.native&&found.get(nativeKey(a.native));return v?.previewUrl?[{id:a.id,url:v.previewUrl,thumbnailOnly:v.thumbnailOnly}]:[];});
  } catch { return []; }
}
