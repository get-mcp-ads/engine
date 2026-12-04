import { MEDIA_FILE_LIMITS } from './launcher';

export type FigmaFetch = (url: string | URL, init: RequestInit, bytes?: number) => Promise<Response>;
export class FigmaError extends Error {
  constructor(public code: string, message: string, public status = 400, public retryAfter?: number) {
    super(message);
  }
}
export type FigmaLocation = { fileKey: string; nodeId?: string };
export type FigmaAsset = { id: string; name: string; nodeId: string; width: number; height: number };
type Node = {
  id: string; name?: string; type?: string; visible?: boolean; opacity?: number;
  absoluteBoundingBox?: { width: number; height: number };
  absoluteRenderBounds?: { width: number; height: number } | null;
  children?: Node[]; exportSettings?: unknown[];
};
type FileResponse = { name?: string; version?: string; document?: Node; nodes?: Record<string, { document: Node } | null> };
const fileKeyPattern = /^[A-Za-z0-9]{1,200}$/;
const nodePattern = /^I?\d+:\d+(?:;\d+:\d+)*$/;
function location(fileKey: string, nodeId?: string): FigmaLocation {
  if (!fileKeyPattern.test(fileKey) || (nodeId !== undefined && (nodeId.length > 200 || !nodePattern.test(nodeId))))
    throw new FigmaError('SOURCE_LINK', 'Use a Figma design file or frame link.');
  return { fileKey, ...(nodeId ? { nodeId } : {}) };
}
export function parseFigmaLocation(input: string): FigmaLocation {
  if (fileKeyPattern.test(input)) return location(input);
  if (!input.startsWith('https://')) {
    const match = /^([A-Za-z0-9]+):(.+)$/.exec(input);
    if (match) return location(match[1], match[2]);
  }
  let url: URL;
  try { url = new URL(input); } catch { throw new FigmaError('SOURCE_LINK', 'Use a Figma design file or frame link.'); }
  const match = /^\/(?:design|file)\/([A-Za-z0-9]+)(?:\/|$)/.exec(url.pathname);
  if (url.protocol !== 'https:' || !['figma.com', 'www.figma.com'].includes(url.hostname) || url.username || url.password || url.port || !match)
    throw new FigmaError('SOURCE_LINK', 'Use a Figma design file or frame link.');
  return location(match[1], url.searchParams.get('node-id')?.replace(/-/g, ':'));
}
export function figmaFileId(fileKey: string, nodeId: string) {
  location(fileKey, nodeId);
  return `${fileKey}:${nodeId}`;
}
export function parseFigmaFileId(id: string): Required<FigmaLocation> {
  const match = /^([A-Za-z0-9]+):(.+)$/.exec(id);
  if (!match) throw new FigmaError('SOURCE_LINK', 'Select a frame from the Figma file first.');
  return location(match[1], match[2]) as Required<FigmaLocation>;
}
function checkVersion(version: string) {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(version))
    throw new FigmaError('SOURCE_METADATA', 'Figma did not return a usable file version. Reopen the file.');
  return version;
}
async function checked(response: Response) {
  if (response.ok) return response;
  await response.body?.cancel();
  if (response.status === 429 || response.status >= 500) {
    const requestedDelay = Number(response.headers.get('retry-after'));
    const retryAfter = Number.isFinite(requestedDelay) && requestedDelay > 0
      ? Math.min(365 * 86400, Math.max(5, Math.ceil(requestedDelay))) : 30;
    throw new FigmaError('SOURCE_RETRY', 'Figma is temporarily unavailable. Retry this saved selection later.', 429, retryAfter);
  }
  throw new FigmaError('SOURCE_ACCESS', 'This Figma file cannot be read. Check your connection and file access.', response.status === 401 || response.status === 403 ? 403 : 400);
}
async function api<T>(token: string, path: string, params: URLSearchParams, request: FigmaFetch): Promise<T> {
  return (await checked(await request(`https://api.figma.com/v1/${path}?${params}`, {
    headers: { authorization: `Bearer ${token}` }, redirect: 'manual', signal: AbortSignal.timeout(20000),
  }))).json() as Promise<T>;
}
function asset(fileKey: string, node: Node): FigmaAsset | null {
  const bounds = node.absoluteRenderBounds ?? node.absoluteBoundingBox;
  if (node.visible === false || node.opacity === 0 || !bounds || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width <= 0 || bounds.height <= 0) return null;
  return { id: figmaFileId(fileKey, node.id), nodeId: node.id, name: `${(node.name || 'Figma creative').slice(0, 180)}.png`, width: Math.ceil(bounds.width), height: Math.ceil(bounds.height) };
}
export async function listFigmaAssets(token: string, target: FigmaLocation, request: FigmaFetch, version?: string): Promise<{ name: string; version: string; assets: FigmaAsset[] }> {
  location(target.fileKey, target.nodeId);
  const params = new URLSearchParams({ depth: '3', ...(version ? { version: checkVersion(version) } : {}), ...(target.nodeId ? { ids: target.nodeId } : {}) });
  const data = await api<FileResponse>(token, `files/${target.fileKey}${target.nodeId ? '/nodes' : ''}`, params, request);
  const frozenVersion = checkVersion(String(data.version ?? ''));
  if (version && frozenVersion !== version) throw new FigmaError('SOURCE_CHANGED', 'Figma returned another file version. Reopen the selection.', 409);
  const root: Node | undefined = target.nodeId ? data.nodes?.[target.nodeId]?.document : data.document;
  if (!root) throw new FigmaError('SOURCE_ACCESS', 'This Figma frame is unavailable. Choose another frame.');
  const assets: FigmaAsset[] = [];
  function visit(node: Node, explicit = false) {
    if (node.visible === false || node.opacity === 0) return;
    if (explicit || ['FRAME', 'COMPONENT', 'INSTANCE', 'GROUP'].includes(node.type ?? '') || node.exportSettings?.length) {
      const item = asset(target.fileKey, node);
      if (item) { assets.push(item); return; }
    }
    for (const child of node.children ?? []) visit(child);
  }
  visit(root, !!target.nodeId && !['DOCUMENT', 'CANVAS', 'SECTION'].includes(root.type ?? ''));
  return { name: String(data.name ?? 'Figma file'), version: frozenVersion, assets };
}
async function readAsset(token: string, fileId: string, version: string, request: FigmaFetch) {
  const target = parseFigmaFileId(fileId);
  const data = await api<FileResponse>(token, `files/${target.fileKey}/nodes`, new URLSearchParams({ ids: target.nodeId, version: checkVersion(version), depth: '1' }), request);
  if (String(data.version ?? '') !== version) throw new FigmaError('SOURCE_CHANGED', 'Figma returned another file version. Select the frame again.', 409);
  const node: Node | undefined = data.nodes?.[target.nodeId]?.document;
  const item = node?.id === target.nodeId ? asset(target.fileKey, node) : null;
  if (!item) throw new FigmaError('SOURCE_ACCESS', 'This Figma frame has no visible image to export.');
  return { ...target, ...item };
}
export function figmaExportUrl(value: unknown): URL {
  let url: URL;
  try { url = new URL(String(value)); } catch { throw new FigmaError('SOURCE_RENDER', 'Figma could not render this frame. Choose a visible frame.'); }
  const hosts = ['figma-alpha-api.s3.us-west-2.amazonaws.com', 'figma-alpha-api.s3-us-west-2.amazonaws.com', 's3-alpha-sig.figma.com', 's3-alpha.figma.com'];
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.includes(url.hostname))
    throw new FigmaError('SOURCE_RENDER', 'Figma returned an unsupported image address. Export the frame as a local PNG instead.');
  return url;
}
async function renderUrl(token: string, fileId: string, version: string, request: FigmaFetch, scale = 1) {
  const { fileKey, nodeId } = parseFigmaFileId(fileId);
  const data = await api<{err?:string;images?:Record<string,string|null>}>(token, `images/${fileKey}`, new URLSearchParams({ ids: nodeId, version: checkVersion(version), format: 'png', scale: String(scale) }), request);
  if (data.err || !data.images?.[nodeId]) throw new FigmaError('SOURCE_RENDER', 'Figma could not render this frame. Choose a visible frame.');
  return figmaExportUrl(data.images[nodeId]);
}
async function exportSize(url: URL, request: FigmaFetch) {
  let response = await request(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(20000) });
  if ([400, 403, 405].includes(response.status) || (response.ok && !response.headers.has('content-length'))) {
    await response.body?.cancel();
    response = await request(url, { headers: { range: 'bytes=0-0' }, redirect: 'manual', signal: AbortSignal.timeout(20000) }, 1);
  }
  await checked(response);
  const size = Number(response.status === 206 ? response.headers.get('content-range')?.match(/\/(\d+)$/)?.[1] : response.headers.get('content-length'));
  await response.body?.cancel();
  if (!Number.isSafeInteger(size) || size < 12 || size > MEDIA_FILE_LIMITS.image)
    throw new FigmaError('MEDIA_SIZE', 'Choose a Figma PNG export up to 20 MB with an available file size.');
  return size;
}
export type FigmaExportMetadata = {
  id: string; name: string; mimeType: 'image/png'; byteLength: number;
  folder: false; version: string;
  exportUrl: string;
};
export async function figmaAssetsMetadata(
  token: string,
  selections: Array<{ fileId: string; version: string }>,
  request: FigmaFetch,
): Promise<FigmaExportMetadata[]> {
  if (selections.length > 200)
    throw new FigmaError('MEDIA_SIZE', 'Choose up to 200 Figma creatives per lot.');
  const prepared = selections.map(selected => ({
    ...parseFigmaFileId(selected.fileId), fileId: selected.fileId, version: checkVersion(selected.version),
  }));
  const groups = new Map<string, Map<string, typeof prepared[number]>>();
  for (const item of prepared) {
    const key = `${item.fileKey}:${item.version}`;
    if (!groups.has(key)) groups.set(key, new Map());
    groups.get(key)!.set(item.nodeId, item);
  }
  const results = new Map<string, FigmaExportMetadata>();
  for (const group of groups.values()) {
    const items = [...group.values()];
    for (let offset = 0; offset < items.length; offset += 50) {
      const chunk = items.slice(offset, offset + 50);
      const { fileKey, version } = chunk[0];
      const ids = chunk.map(item => item.nodeId).join(',');
      const data = await api<FileResponse>(token, `files/${fileKey}/nodes`,
        new URLSearchParams({ ids, version, depth: '1' }), request);
      if (String(data.version ?? '') !== version)
        throw new FigmaError('SOURCE_CHANGED', 'Figma returned another file version. Select the frames again.', 409);
      const assets = chunk.map(item => {
        const node = data.nodes?.[item.nodeId]?.document;
        const visible = node?.id === item.nodeId ? asset(fileKey, node) : null;
        if (!visible) throw new FigmaError('SOURCE_ACCESS', 'A selected Figma frame has no visible image to export.');
        return { ...item, name: visible.name };
      });
      const renders = await api<{ err?: string; images?: Record<string, string | null> }>(token,
        `images/${fileKey}`, new URLSearchParams({ ids, version, format: 'png', scale: '1' }), request);
      if (renders.err) throw new FigmaError('SOURCE_RENDER', 'Figma could not render these frames. Choose visible frames.');
      const exports = assets.map(item => {
        const value = renders.images?.[item.nodeId];
        if (!value) throw new FigmaError('SOURCE_RENDER', 'Figma could not render a selected frame. Choose a visible frame.');
        return { ...item, url: figmaExportUrl(value) };
      });
      for (let probe = 0; probe < exports.length; probe += 3) {
        const metadata = await Promise.all(exports.slice(probe, probe + 3).map(async item => ({
          id: item.fileId, name: item.name, mimeType: 'image/png' as const,
          byteLength: await exportSize(item.url, request), folder: false as const, version,
          exportUrl: item.url.href,
        })));
        for (const item of metadata) results.set(`${item.id}:${item.version}`, item);
      }
    }
  }
  return prepared.map(item => results.get(`${item.fileId}:${item.version}`)!);
}
export async function figmaAssetMetadata(token: string, fileId: string, version: string, request: FigmaFetch) {
  const [item] = await figmaAssetsMetadata(token, [{ fileId, version }], request);
  return { id: item.id, name: item.name, mimeType: item.mimeType, byteLength: item.byteLength, folder: item.folder, version: item.version };
}
export async function figmaAssetDownload(token: string, fileId: string, version: string, request: FigmaFetch, byteLength: number = MEDIA_FILE_LIMITS.image) {
  const url = await renderUrl(token, fileId, version, request);
  return checked(await request(url, { redirect: 'manual', signal: AbortSignal.timeout(120000) }, byteLength));
}
export async function figmaAssetThumbnail(token: string, fileId: string, version: string, request: FigmaFetch) {
  const item = await readAsset(token, fileId, version, request);
  const scale = Math.max(0.01, Math.min(1, 640 / Math.max(item.width, item.height)));
  const url = await renderUrl(token, fileId, version, request, scale);
  return { name: item.name, response: await checked(await request(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) }, 1_000_000)) };
}
