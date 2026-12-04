export type KeepeekFetch = (url: string | URL, init: RequestInit, bytes?: number) => Promise<Response>;
export class KeepeekError extends Error {
  constructor(public code: string, message: string, public status = 400, public retryAfter?: number) {
    super(message);
  }
}
export type KeepeekCredentials = { instance: string; login: string; password: string };
export type KeepeekLocation = { kind: 'root' } | { kind: 'folder'; href: string } | { kind: 'media'; id: string };
export type KeepeekEntry = { id: string; name: string; folder: boolean; mimeType: string; byteLength: number; version: string; browse?: string };
type Hal = Record<string, unknown> & { _links?: Record<string, { href?: string } | { href?: string }[]>; _embedded?: Record<string, unknown> };

const LINK_ERROR = 'Use a Keepeek media or folder link of the connected instance, or a media ID.';
const PAGE = 50;
const mediaId = (value: string) => {
  if (!/^\d{1,18}$/.test(value)) throw new KeepeekError('SOURCE_LINK', LINK_ERROR);
  return value;
};

export function keepeekInstance(input: string): string {
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`); }
  catch { throw new KeepeekError('SOURCE_LINK', 'Enter the address of your Keepeek, such as yourcompany.keepeek.com.'); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') ||
    /(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(host)) throw new KeepeekError('SOURCE_LINK', 'Enter the https address of your Keepeek, such as yourcompany.keepeek.com.');
  return `https://${host}`;
}
export const keepeekAuthorization = (c: KeepeekCredentials) => {
  const bytes = new TextEncoder().encode(`${c.login}:${c.password}`);
  return 'Basic ' + btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
};
const sameInstance = (href: string, instance: string) => {
  try { const u = new URL(href); return u.origin === instance && u.pathname.startsWith('/api/dam/') && !u.username && !u.password; } catch { return false; }
};

export function keepeekLocation(input: string, instance: string): KeepeekLocation {
  const value = input.trim();
  if (value === '' || value === 'keepeek:root') return { kind: 'root' };
  if (/^\d{1,18}$/.test(value)) return { kind: 'media', id: value };
  let url: URL;
  try { url = new URL(value); } catch { throw new KeepeekError('SOURCE_LINK', LINK_ERROR); }
  if (url.origin !== instance) throw new KeepeekError('SOURCE_LINK', `This link is not on the connected Keepeek (${new URL(instance).hostname}).`);
  if (url.pathname.startsWith('/api/dam/')) {
    const media = url.pathname.match(/^\/api\/dam\/medias\/(\d{1,18})\/?$/);
    if (media) return { kind: 'media', id: media[1] };
    if (/^\/api\/dam\/folder-tree(?:\/\d{1,18})?\/?$/.test(url.pathname) || /^\/api\/dam\/folders\/\d{1,18}\/?$/.test(url.pathname)) return url.pathname.replace(/\/$/, '') === '/api/dam/folder-tree' ? { kind: 'root' } : { kind: 'folder', href: `${instance}${url.pathname.replace(/\/$/, '')}` };
    throw new KeepeekError('SOURCE_LINK', LINK_ERROR);
  }
  const where = `${url.pathname}${url.hash}`, params = url.searchParams;
  const media = where.match(/\/medias?\/(\d{1,18})(?:[/?#]|$)/i)?.[1] ?? params.get('mediaId') ?? params.get('media');
  if (media) return { kind: 'media', id: mediaId(media) };
  const folder = where.match(/\/(?:folders?|folder-tree)\/(\d{1,18})(?:[/?#]|$)/i)?.[1] ?? params.get('folderId') ?? params.get('folder');
  if (folder) return { kind: 'folder', href: `${instance}/api/dam/folder-tree/${mediaId(folder)}` };
  throw new KeepeekError('SOURCE_LINK', LINK_ERROR);
}

async function read(c: KeepeekCredentials, href: string, request: KeepeekFetch): Promise<Hal> {
  if (!sameInstance(href, c.instance)) throw new KeepeekError('SOURCE_ACCESS', 'Keepeek answered with a link outside the connected instance.');
  const response = await request(href, { headers: { authorization: keepeekAuthorization(c), accept: 'application/hal+json, application/json' }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
  if (response.status === 401 || response.status === 403) { await response.body?.cancel(); throw new KeepeekError(response.status === 401 ? 'SOURCE_RECONNECT' : 'SOURCE_ACCESS', response.status === 401 ? 'Keepeek refused the API account. Reconnect Keepeek with a valid login and password.' : 'The Keepeek API account cannot read this media or folder.', response.status); }
  if (response.status === 404) { await response.body?.cancel(); throw new KeepeekError('SOURCE_ACCESS', 'This Keepeek media or folder does not exist, or the API account cannot see it.', 404); }
  if (response.status === 429 || response.status >= 500) { await response.body?.cancel(); throw new KeepeekError('SOURCE_RETRY', 'Keepeek is temporarily unavailable. The saved import can resume.', response.status, Math.min(3600, Math.max(5, Number(response.headers.get('retry-after')) || 30))); }
  if (!response.ok) { await response.body?.cancel(); throw new KeepeekError('SOURCE_ACCESS', `Keepeek answered ${response.status}.`, response.status); }
  try { return await response.json() as Hal; } catch { throw new KeepeekError('SOURCE_METADATA', 'Keepeek did not answer with JSON. Check the instance address.'); }
}
const list = (value: unknown): Hal[] => Array.isArray(value) ? value.filter((x): x is Hal => !!x && typeof x === 'object') : value && typeof value === 'object' ? [value as Hal] : [];
const link = (h: Hal, ...names: string[]) => {
  for (const name of names) { const l = h._links?.[name]; const href = Array.isArray(l) ? l[0]?.href : l?.href; if (typeof href === 'string' && href) return href; }
  return undefined;
};
function entry(m: Hal): KeepeekEntry {
  const id = String(m.id ?? '');
  if (!/^\d{1,18}$/.test(id)) throw new KeepeekError('SOURCE_METADATA', 'Keepeek returned a media without an ID.');
  const mime = typeof m.mediaType === 'string' && /^[a-z]+\/[\w.+-]+$/i.test(m.mediaType) ? m.mediaType.toLowerCase() : 'application/octet-stream';
  const title = typeof m.title === 'string' && m.title ? m.title : typeof m.originalFileName === 'string' ? m.originalFileName : `Keepeek ${id}`;
  return { id, name: title, folder: false, mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime, byteLength: Number(m.fileSize ?? 0) || 0, version: String(m.updateDate ?? m.statusUpdateDate ?? '') };
}

export async function listKeepeek(c: KeepeekCredentials, location: KeepeekLocation, request: KeepeekFetch, cursor?: string): Promise<{ entries: KeepeekEntry[]; cursor?: string }> {
  if (location.kind === 'media') return { entries: [await keepeekMetadata(c, location.id, request)] };
  const page = cursor ? Number(cursor) : 1;
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) throw new KeepeekError('SOURCE_CURSOR', 'Reopen the Keepeek folder.');
  const href = location.kind === 'root' ? `${c.instance}/api/dam/folder-tree` : location.href;
  const entries: KeepeekEntry[] = [];
  if (page === 1) {
    const tree = await read(c, href, request);
    for (const child of list(tree._embedded?.child)) {
      const self = link(child, 'self');
      if (!self || !sameInstance(self, c.instance)) continue;
      entries.push({ id: `folder:${String(child.id ?? self)}`, name: String(child.title ?? child.id ?? 'Folder'), folder: true, mimeType: 'application/vnd.keepeek.folder', byteLength: 0, version: '', browse: self });
    }
  }
  if (location.kind === 'root') return { entries };
  const medias = await read(c, `${href}/medias?page=${page}&size=${PAGE}`, request);
  const found = list(medias._embedded?.media);
  entries.push(...found.map(entry));
  const total = Number(medias.totalCount ?? found.length);
  return { entries, ...(page * PAGE < total && found.length ? { cursor: String(page + 1) } : {}) };
}
export async function keepeekMetadata(c: KeepeekCredentials, id: string, request: KeepeekFetch): Promise<KeepeekEntry> {
  return entry(await read(c, `${c.instance}/api/dam/medias/${mediaId(id)}`, request));
}
function publicUrl(href: string) {
  let url: URL;
  try { url = new URL(href); } catch { throw new KeepeekError('SOURCE_ACCESS', 'Keepeek returned an invalid file link.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || /^[\d.]+$/.test(url.hostname) || url.hostname.includes(':') || !url.hostname.includes('.')) throw new KeepeekError('SOURCE_ACCESS', 'Keepeek returned a file link that cannot be read.');
  return url;
}
export async function keepeekDownloadUrl(c: KeepeekCredentials, id: string, request: KeepeekFetch): Promise<URL> {
  const permalink = await read(c, `${c.instance}/api/dam/medias/${mediaId(id)}/permalinks/original`, request).catch(error => {
    if (error instanceof KeepeekError && error.status === 404) return null;
    throw error;
  });
  const href = permalink && link(permalink, 'latest-version', 'self');
  if (!href) throw new KeepeekError('SOURCE_ACCESS', 'This Keepeek media has no original permalink. Ask your Keepeek administrator to allow permalinks for the API account.');
  return publicUrl(href);
}
export async function keepeekThumbnailUrl(c: KeepeekCredentials, id: string, request: KeepeekFetch): Promise<URL> {
  const media = await read(c, `${c.instance}/api/dam/medias/${mediaId(id)}`, request);
  const href = link(media, 'kpk:medium', 'kpk:small', 'preview', 'kpk:whr');
  if (!href) throw new KeepeekError('NO_THUMBNAIL', 'Keepeek has no preview of this media.');
  return publicUrl(href);
}
export const keepeekFileHeaders = (c: KeepeekCredentials, url: URL): Record<string, string> => (url.origin === c.instance ? { authorization: keepeekAuthorization(c) } : {});
export async function verifyKeepeek(c: KeepeekCredentials, request: KeepeekFetch) {
  const tree = await read(c, `${c.instance}/api/dam/folder-tree`, request);
  return { folders: list(tree._embedded?.child).length };
}
