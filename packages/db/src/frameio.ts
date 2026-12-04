import { MEDIA_FILE_LIMITS } from './launcher';

export type FrameioFetch = (url: string | URL, init: RequestInit, bytes?: number) => Promise<Response>;
export class FrameioError extends Error {
  constructor(public code: string, message: string, public status = 400, public retryAfter?: number) {
    super(message);
  }
}
const API = 'https://api.frame.io/v4/';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK_ERROR = 'Use a Frame.io project, folder or file link.';
export type FrameioLocation =
  | { kind: 'root' }
  | { kind: 'account'; accountId: string }
  | { kind: 'folder'; accountId: string; folderId: string }
  | { kind: 'share'; accountId: string; shareId: string }
  | { kind: 'link'; projectId: string; folderId?: string; fileId?: string }
  | { kind: 'shareLink'; shareId: string }
  | { kind: 'shortLink'; url: string };
export type FrameioEntry = {
  id: string; name: string; folder: boolean; mimeType: string; byteLength: number; version: string;
  accountId: string; browse?: string;
};
type Asset = {
  id: string; name: string; type: 'file' | 'folder' | 'version_stack'; media_type?: string | null;
  file_size?: number; created_at?: string; status?: string; parent_id?: string | null; project_id?: string;
  head_version?: Asset | null;
  media_links?: { original?: { download_url?: string | null } | null; thumbnail?: { url?: string | null } | null };
};
type Page<T> = { data: T[]; links?: { next?: string | null } };

const id = (value: string) => {
  if (!uuid.test(value)) throw new FrameioError('SOURCE_LINK', LINK_ERROR);
  return value.toLowerCase();
};
export const frameioAccountBrowse = (accountId: string) => `frameio:account:${id(accountId)}`;
export const frameioFolderBrowse = (accountId: string, folderId: string) => `frameio:folder:${id(accountId)}:${id(folderId)}`;
export const frameioFileId = (accountId: string, fileId: string) => `${id(accountId)}:${id(fileId)}`;
export function parseFrameioFileId(value: string) {
  const [accountId, fileId, extra] = value.split(':');
  if (!accountId || !fileId || extra !== undefined) throw new FrameioError('SOURCE_LINK', 'Select the file again from its Frame.io folder.');
  return { accountId: id(accountId), fileId: id(fileId) };
}
const isFrameio = (url: URL) => url.protocol === 'https:' && !url.username && !url.password && !url.port && (url.hostname === 'frame.io' || url.hostname.endsWith('.frame.io'));

export function parseFrameioLocation(input: string): FrameioLocation {
  if (input === '') return { kind: 'root' };
  if (input.startsWith('frameio:')) {
    const [, kind, first, second, extra] = input.split(':');
    if (extra === undefined && first) {
      if (kind === 'account' && second === undefined) return { kind: 'account', accountId: id(first) };
      if (kind === 'folder' && second) return { kind: 'folder', accountId: id(first), folderId: id(second) };
      if (kind === 'share' && second) return { kind: 'share', accountId: id(first), shareId: id(second) };
    }
    throw new FrameioError('SOURCE_LINK', LINK_ERROR);
  }
  let url: URL;
  try { url = new URL(input); } catch { throw new FrameioError('SOURCE_LINK', LINK_ERROR); }
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.protocol === 'https:' && url.hostname === 'f.io' && !url.username && !url.password && !url.port && parts.length === 1 && /^[A-Za-z0-9_-]{1,64}$/.test(parts[0]))
    return { kind: 'shortLink', url: url.origin + '/' + parts[0] };
  if (!isFrameio(url)) throw new FrameioError('SOURCE_LINK', LINK_ERROR);
  if (parts[0] === 'share' && parts[1]) return { kind: 'shareLink', shareId: id(parts[1]) };
  const at = parts.indexOf('project');
  if (at < 0 || !parts[at + 1]) throw new FrameioError('SOURCE_LINK', LINK_ERROR);
  const projectId = id(parts[at + 1]), rest = parts.slice(at + 2);
  if (rest[0] === 'view' && rest[1]) return { kind: 'link', projectId, fileId: id(rest[1]) };
  if (rest[0] && uuid.test(rest[0])) return { kind: 'link', projectId, folderId: id(rest[0]) };
  return { kind: 'link', projectId };
}

async function checked(response: Response) {
  if (response.ok) return response;
  await response.body?.cancel();
  if (response.status === 429 || response.status >= 500) {
    const requested = Number(response.headers.get('retry-after'));
    const retryAfter = Number.isFinite(requested) && requested > 0 ? Math.min(3600, Math.max(5, Math.ceil(requested))) : 30;
    throw new FrameioError('SOURCE_RETRY', 'Frame.io is temporarily unavailable. Retry this saved selection later.', 429, retryAfter);
  }
  if (response.status === 401) throw new FrameioError('SOURCE_RECONNECT', 'Reconnect Frame.io to continue.', 403);
  if (response.status === 403) throw new FrameioError('SOURCE_ACCESS', 'Your Frame.io role does not allow downloading this file. Ask a project owner for download access.', 403);
  throw new FrameioError('SOURCE_ACCESS', 'This Frame.io item is unavailable. Check the link and your project access.', 400);
}
async function api<T>(token: string, path: string, request: FrameioFetch, params?: URLSearchParams): Promise<T> {
  return (await checked(await request(API + path + (params?.size ? '?' + params : ''), {
    headers: { authorization: `Bearer ${token}` }, redirect: 'manual', signal: AbortSignal.timeout(20000),
  }))).json() as Promise<T>;
}
const after = (next: string | null | undefined) => {
  if (!next) return undefined;
  const value = new URL(next, API).searchParams.get('after');
  return value && value.length <= 2000 ? value : undefined;
};
const pageParams = (cursor?: string) =>
  new URLSearchParams({ page_size: '50', ...(cursor ? { after: cursor } : {}) });

const mimes: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
function mimeOf(asset: Asset) {
  const declared = asset.media_type?.split(';')[0].trim().toLowerCase();
  if (declared && /^(image|video)\/[\w.+-]+$/.test(declared)) return declared;
  return mimes[asset.name.split('.').pop()?.toLowerCase() ?? ''] ?? '';
}
function file(accountId: string, asset: Asset): FrameioEntry | null {
  const head = asset.type === 'version_stack' ? asset.head_version : asset;
  if (!head || head.type !== 'file' || head.status === 'created' || !uuid.test(head.id)) return null;
  const mimeType = mimeOf(head);
  if (!mimeType || typeof head.created_at !== 'string') return null;
  return { id: frameioFileId(accountId, head.id), name: head.name, folder: false, mimeType, byteLength: Number(head.file_size ?? 0), version: head.created_at, accountId };
}
function entries(accountId: string, assets: Asset[]): FrameioEntry[] {
  return assets.flatMap(asset => {
    if (asset.type === 'folder' && uuid.test(asset.id))
      return [{ id: asset.id.toLowerCase(), name: asset.name, folder: true, mimeType: '', byteLength: 0, version: '', accountId, browse: frameioFolderBrowse(accountId, asset.id) }];
    const item = file(accountId, asset);
    return item ? [item] : [];
  });
}
type Account = { id: string; display_name: string };
type Project = { id: string; name: string; root_folder_id: string; status?: string };
async function accounts(token: string, request: FrameioFetch) {
  const page = await api<Page<Account>>(token, 'accounts', request, new URLSearchParams({ page_size: '50' }));
  return page.data.filter(account => uuid.test(account.id));
}
async function resolveLink(token: string, link: Extract<FrameioLocation, { kind: 'link' }>, request: FrameioFetch) {
  for (const account of (await accounts(token, request)).slice(0, 20)) {
    let project: Project;
    try { project = (await api<{ data: Project }>(token, `accounts/${account.id}/projects/${link.projectId}`, request)).data; }
    catch (error) { if (error instanceof FrameioError && error.code === 'SOURCE_ACCESS') continue; throw error; }
    let folderId = link.folderId ?? project.root_folder_id;
    if (link.fileId) {
      const asset = (await api<{ data: Asset }>(token, `accounts/${account.id}/files/${link.fileId}`, request)).data;
      if (asset.project_id && asset.project_id !== project.id) break;
      folderId = asset.parent_id && uuid.test(asset.parent_id) ? asset.parent_id : project.root_folder_id;
    }
    return { accountId: account.id.toLowerCase(), folderId: id(folderId), rootFolderId: id(project.root_folder_id) };
  }
  throw new FrameioError('SOURCE_ACCESS', 'This Frame.io project is not available to the connected account.');
}
async function resolveShortLink(location: string, request: FrameioFetch): Promise<string> {
  let current = new URL(location);
  for (let hop = 0; hop < 3; hop++) {
    const response = await request(current, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(10000) });
    await response.body?.cancel();
    const next = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (!next) break;
    current = new URL(next, current);
    if (!isFrameio(current) && current.hostname !== 'f.io') break;
    const parts = current.pathname.split('/').filter(Boolean);
    if (parts[0] === 'share' && parts[1] && uuid.test(parts[1])) return parts[1].toLowerCase();
  }
  throw new FrameioError('SOURCE_LINK', 'This Frame.io share link is unavailable. Open it in Frame.io and copy its address again.');
}
async function resolveShare(token: string, shareId: string, request: FrameioFetch) {
  for (const account of (await accounts(token, request)).slice(0, 20)) {
    try { await api(token, `accounts/${account.id}/shares/${shareId}`, request); }
    catch (error) { if (error instanceof FrameioError && error.code === 'SOURCE_ACCESS') continue; throw error; }
    return account.id.toLowerCase();
  }
  throw new FrameioError('SOURCE_ACCESS', 'This Frame.io share belongs to an account the connected user cannot read. Connect a member of that account, or share the folder with them.');
}
async function shareAssets(token: string, accountId: string, shareId: string, request: FrameioFetch, cursor?: string) {
  const page = await api<Page<Asset>>(token, `accounts/${accountId}/shares/${shareId}/assets`, request, pageParams(cursor));
  return { entries: entries(accountId, page.data), cursor: after(page.links?.next) };
}
async function children(token: string, accountId: string, folderId: string, request: FrameioFetch, cursor?: string) {
  const page = await api<Page<Asset>>(token, `accounts/${accountId}/folders/${folderId}/children`, request, pageParams(cursor));
  return { entries: entries(accountId, page.data), cursor: after(page.links?.next) };
}

export async function listFrameio(token: string, location: FrameioLocation, request: FrameioFetch, cursor?: string): Promise<{ entries: FrameioEntry[]; cursor?: string }> {
  if (location.kind === 'folder') return children(token, location.accountId, location.folderId, request, cursor);
  if (location.kind === 'share') return shareAssets(token, location.accountId, location.shareId, request, cursor);
  if (location.kind === 'shareLink' || location.kind === 'shortLink') {
    const shareId = location.kind === 'shareLink' ? location.shareId : await resolveShortLink(location.url, request);
    return shareAssets(token, await resolveShare(token, shareId, request), shareId, request, cursor);
  }
  if (location.kind === 'link') {
    const resolved = await resolveLink(token, location, request);
    try { return await children(token, resolved.accountId, resolved.folderId, request, cursor); }
    catch (error) {
      if (!(location.fileId && error instanceof FrameioError && error.code === 'SOURCE_ACCESS')) throw error;
      return children(token, resolved.accountId, resolved.rootFolderId, request, cursor);
    }
  }
  let accountId: string;
  if (location.kind === 'account') accountId = location.accountId;
  else {
    const list = await accounts(token, request);
    if (!list.length) throw new FrameioError('SOURCE_ACCESS', 'No Frame.io account is available to this connection.');
    if (list.length > 1) return {
      entries: list.map(account => ({ id: account.id.toLowerCase(), name: account.display_name, folder: true, mimeType: '', byteLength: 0, version: '', accountId: account.id.toLowerCase(), browse: frameioAccountBrowse(account.id) })),
    };
    accountId = list[0].id.toLowerCase();
  }
  const page = await api<Page<Project>>(token, `accounts/${accountId}/projects`, request, pageParams(cursor));
  return {
    entries: page.data.filter(project => project.status !== 'inactive' && uuid.test(project.id) && uuid.test(project.root_folder_id))
      .map(project => ({ id: project.id.toLowerCase(), name: project.name, folder: true, mimeType: '', byteLength: 0, version: '', accountId, browse: frameioFolderBrowse(accountId, project.root_folder_id) })),
    cursor: after(page.links?.next),
  };
}

async function readFile(token: string, sourceId: string, request: FrameioFetch, include?: string) {
  const { accountId, fileId } = parseFrameioFileId(sourceId);
  return { accountId, asset: (await api<{ data: Asset }>(token, `accounts/${accountId}/files/${fileId}`, request, include ? new URLSearchParams({ include }) : undefined)).data };
}
type Source = { fileId: string; version: string };
export async function frameioMetadata(token: string, source: Source, request: FrameioFetch): Promise<FrameioEntry> {
  const { accountId, asset } = await readFile(token, source.fileId, request);
  const item = file(accountId, asset);
  if (!item || item.id !== source.fileId.toLowerCase()) throw new FrameioError('SOURCE_ACCESS', 'This Frame.io file is not a ready image or video.');
  if (item.version !== source.version) throw new FrameioError('SOURCE_CHANGED', 'This Frame.io file changed. Select it again.', 409);
  const kind = item.mimeType.startsWith('video/') ? 'video' : 'image';
  if (!Number.isSafeInteger(item.byteLength) || item.byteLength <= 0 || item.byteLength > MEDIA_FILE_LIMITS[kind])
    throw new FrameioError('MEDIA_SIZE', 'Choose Frame.io images up to 20 MB or videos up to 500 MB.');
  return item;
}
export function frameioMediaUrl(value: unknown): URL {
  let url: URL;
  try { url = new URL(String(value)); } catch { throw new FrameioError('SOURCE_ACCESS', 'Frame.io returned no usable download link.'); }
  const host = url.hostname;
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !(host === 'frame.io' || host.endsWith('.frame.io') || host.endsWith('.amazonaws.com') || host.endsWith('.cloudfront.net')))
    throw new FrameioError('SOURCE_ACCESS', 'Frame.io returned an unsupported download address.');
  return url;
}
export async function frameioDownloadUrl(token: string, source: Source, request: FrameioFetch) {
  const { asset } = await readFile(token, source.fileId, request, 'media_links.original');
  if (asset.created_at !== source.version) throw new FrameioError('SOURCE_CHANGED', 'This Frame.io file changed. Select it again.', 409);
  const link = asset.media_links?.original?.download_url;
  if (!link) throw new FrameioError('SOURCE_ACCESS', 'Frame.io does not allow downloading the original of this file (download permission or watermarking).');
  return frameioMediaUrl(link);
}
export async function frameioThumbnailUrl(token: string, source: Source, request: FrameioFetch) {
  const { asset } = await readFile(token, source.fileId, request, 'media_links.thumbnail');
  if (asset.created_at !== source.version) throw new FrameioError('SOURCE_CHANGED', 'This Frame.io file changed. Select it again.', 409);
  const link = asset.media_links?.thumbnail?.url;
  if (!link) throw new FrameioError('NO_THUMBNAIL', 'Frame.io has no preview for this file yet.');
  return { name: asset.name, url: frameioMediaUrl(link) };
}
