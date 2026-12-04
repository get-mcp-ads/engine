import { z } from 'zod';
import { LAUNCHER_LIMITS, MEDIA_FILE_LIMITS, offeredCloudProviders, type CloudProvider } from '@get-mcp-ads/db/launcher';
import { parseFrameioLocation, parseFrameioFileId } from '@get-mcp-ads/db/frameio';
import type { Sql } from '../db';
import type { BoundAccount, Env } from '../types';
import { handoffLink } from '../handoff';
import { listCloud, sourceMetadata, type CloudFile, type SourceFile } from './cloud';
import { importSelection, importView } from './media-store';
import { MediaError } from './errors';
import { MICROSOFT_ANY, MICROSOFT_PERSONAL, isComposioDrive, isComposioMicrosoft, microsoftAccountIssuer, microsoftLinkIssuer, microsoftTenantName } from '@get-mcp-ads/db/composio';

export const linkImportInput = z.object({
  requestId: z.string().guid().describe('New UUID; reuse only to retry.'),
  links: z.array(z.string().url().max(4000)).min(1).max(10).describe('Links the person pasted: Frame.io share (f.io), project, folder or file; Dropbox shared folder; Figma file or frame; Google Drive; SharePoint or OneDrive file or folder; Keepeek media or folder of the connected instance.'),
  kind: z.enum(['image', 'video', 'all']).default('all').describe('Keep only images, only videos, or both.'),
  connectionId: z.string().guid().optional().describe('Only when the person names one of several connected accounts of the same source.'),
}).strict();

export function linkProvider(link: string): CloudProvider | null {
  let host: string;
  try { host = new URL(link).hostname.toLowerCase(); } catch { return null; }
  if (host === 'f.io' || host === 'frame.io' || host.endsWith('.frame.io')) return 'frameio';
  if (host === 'dropbox.com' || host === 'www.dropbox.com') return 'dropbox';
  if (host === 'figma.com' || host === 'www.figma.com') return 'figma';
  if (host === 'drive.google.com' || host === 'docs.google.com') return 'google_drive';
  if (host.endsWith('.keepeek.com')) return 'keepeek';
  if (host === '1drv.ms' || host === 'onedrive.live.com' || host === 'sharepoint.com' || host.endsWith('.sharepoint.com')) return 'sharepoint';
  return null;
}
const LABEL: Record<CloudProvider, string> = { google_drive: 'Google Drive', dropbox: 'Dropbox', figma: 'Figma', frameio: 'Frame.io', keepeek: 'Keepeek', sharepoint: 'SharePoint or OneDrive' };
const COMPOSIO_LINKED: Partial<Record<CloudProvider, (scopes: string[] | null) => boolean>> = { google_drive: isComposioDrive, sharepoint: isComposioMicrosoft };
const NO_ACCESS: Partial<Record<CloudProvider, string>> = {
  google_drive: 'The connected Google account cannot open this link. Ask the person to check the link or connect the Google account that owns it.',
  sharepoint: 'The connected Microsoft account cannot open this link. Ask the person to check that the link was shared with that account, or to connect the Microsoft account it was shared with.',
};
async function keepeekHost(sql: Sql, owner: BoundAccount, link: string): Promise<CloudProvider | null> {
  let host: string;
  try { host = new URL(link).hostname.toLowerCase(); } catch { return null; }
  const [row] = await sql`SELECT 1 FROM launcher_connections WHERE org_id=${owner.orgId} AND workspace_id=${owner.workspaceId ?? owner.orgId} AND provider='keepeek' AND revoked_at IS NULL AND split_part(provider_account_id,'|',1)=${host} LIMIT 1`;
  return row ? 'keepeek' : null;
}
const PAGES = 10;
const FOLLOW = 'The card follows the copy and offers Connect or Google Drive for blocked links itself: do not poll or open pickers for it. Once its context shows ready media IDs (or, without the card, get_launcher_media_import says ready), use them in prepare_campaign_launch. Mention skipped files and subfolders. No ads are created until the person approves the proposal.';

const GROUPS_NOTE = 'Suggested from file names only. Confirm the grouping with the person before building ad sets. Ratio tokens (9x16, 1x1) never split a concept: they are versions of one creative, not separate ad sets.';
const RATIO_TOKEN = /^(?:\d{1,2}x\d{1,2}|\d{3,4}x\d{3,4})$/;
const DECIMAL_RATIO = /(^|[\s_.-])\d{1,2}\.\d{1,2}x\d{1,2}(?:\.\d{1,2})?(?=$|[\s_.-])/g;
export function nameGroups(names: string[]) {
  const key = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, '').toLowerCase().replace(DECIMAL_RATIO, '$1')
    .split(/[\s_.-]+/).filter(Boolean).filter(part => !RATIO_TOKEN.test(part))
    .filter((part, i, parts) => !(i > 0 && i === parts.length - 1 && /^(?:v|h|hook|var|variant|version|take|cut|opt|option)?\d{1,3}[a-z]?$/.test(part)))
    .join(' ');
  const groups = new Map<string, string[]>();
  for (const name of names) {
    const k = key(name);
    groups.set(k, [...(groups.get(k) ?? []), name]);
  }
  const result = [...groups].map(([concept, files]) => ({ concept, files }));
  return result.length > 1 && result.length < names.length ? result : [];
}

async function connections(sql: Sql, owner: BoundAccount, provider: CloudProvider, connectionId?: string) {
  const workspaceId = owner.workspaceId ?? owner.orgId;
  const rows = await sql`SELECT id,scopes,provider_account_id FROM launcher_connections WHERE org_id=${owner.orgId} AND workspace_id=${workspaceId} AND provider=${provider} AND revoked_at IS NULL AND canonical_connection_id IS NULL ORDER BY created_at DESC`;
  return (connectionId ? rows.filter(row => row.id === connectionId) : rows) as { id: string; scopes: string[] | null; provider_account_id?: string | null }[];
}

export function driveFileId(link: string) {
  const url = new URL(link);
  if (url.pathname.includes('/folders/')) return null;
  const id = url.pathname.match(/\/(?:file|document|spreadsheets|presentation)\/d\/([\w-]+)/)?.[1] ?? url.searchParams.get('id');
  return id && /^[\w-]{10,}$/.test(id) ? { fileId: id, resourceKey: url.searchParams.get('resourcekey') ?? undefined } : null;
}

type Read = { files: CloudFile[]; subfolders: string[]; more: boolean };
async function readLink(sql: Sql, env: Env, owner: BoundAccount, connectionId: string, provider: CloudProvider, link: string, room: number): Promise<Read> {
  let only: string | undefined, onlyName: string | undefined;
  if (provider === 'frameio') { const target = parseFrameioLocation(link); if (target.kind === 'link') only = target.fileId; }
  if (provider === 'dropbox') onlyName = new URL(link).searchParams.get('preview') ?? undefined;
  const files: CloudFile[] = [], subfolders: string[] = [];
  let cursor: string | undefined, pages = 0;
  do {
    const page = await listCloud(sql, env, owner, { connectionId, folder: link, ...(cursor ? { cursor } : {}) }) as { files: CloudFile[]; cursor?: string | null };
    for (const file of page.files) {
      if (file.folder) { if (!onlyName) subfolders.push(file.name); continue; }
      if (onlyName ? file.name === onlyName : !only || parseFrameioFileId(file.id).fileId === only) files.push(file);
    }
    cursor = page.cursor ?? undefined;
  } while (cursor && ++pages < PAGES && files.length < room && !((only || onlyName) && files.length));
  return { files, subfolders, more: Boolean(cursor) };
}

export async function importFromLinks(sql: Sql, env: Env, owner: BoundAccount, raw: z.input<typeof linkImportInput>) {
  const input = linkImportInput.parse(raw);
  const limits = LAUNCHER_LIMITS[owner.plan];
  if (!limits.files) throw new MediaError('PLAN_REQUIRED', 'Media imports require a paid Launcher plan.');
  const workspaceId = owner.workspaceId ?? owner.orgId;
  const [prior] = await sql`SELECT id FROM launcher_imports WHERE org_id=${owner.orgId} AND workspace_id=${workspaceId} AND user_id=${owner.clerkUserId} AND request_id=${input.requestId}`;
  const request = { links: input.links, kind: input.kind };
  if (prior) {
    const view = await importView(sql, owner, prior.id), groups = nameGroups(view.files.map(file => String((file as { name?: unknown }).name ?? '')));
    return { status: 'importing', request, ...view, ...(groups.length ? { suggestedGroups: groups, groupsNote: GROUPS_NOTE } : {}), nextAction: FOLLOW };
  }

  const inventories: { link: string; files: CloudFile[]; truncated: boolean }[] = [];
  const blocked: Record<string, unknown>[] = [], read: { link: string; provider: CloudProvider; files: CloudFile[]; subfolders: string[]; more: boolean }[] = [];
  for (const link of input.links) {
    const provider = linkProvider(link) ?? await keepeekHost(sql, owner, link);
    if (!provider) { blocked.push({ link, status: 'unsupported', reason: 'Use a Frame.io, Dropbox, Figma, Google Drive, SharePoint, OneDrive or Keepeek link, or prepare_launcher_upload for files on this device.' }); continue; }
    const candidates = await connections(sql, owner, provider, input.connectionId);
    if (!candidates.length && !offeredCloudProviders(env as Record<string, string | undefined>).includes(provider)) {
      blocked.push({ link, provider, status: 'unsupported', reason: `${LABEL[provider]} is not available in this workspace yet. Ask the person to download the files and use prepare_launcher_upload.` });
      continue;
    }
    if (!candidates.length && provider !== 'sharepoint') {
      blocked.push({ link, provider, status: 'connect_required', connectUrl: await handoffLink(env, owner, '/dashboard/exports?source=' + provider, workspaceId), reason: `Connect ${LABEL[provider]} once in this workspace, then retry with the same links and a new requestId.` });
      continue;
    }
    if (provider === 'sharepoint') {
      const issuer = microsoftLinkIssuer(link);
      const tenant = issuer ? microsoftTenantName(issuer) : null;
      const linked = candidates.filter(row => isComposioMicrosoft(row.scopes));
      const rank = (row: { provider_account_id?: string | null }) => {
        const own = microsoftAccountIssuer(row.provider_account_id);
        return own === issuer ? 0 : own === MICROSOFT_ANY || (issuer === MICROSOFT_PERSONAL && own === MICROSOFT_PERSONAL) ? 1 : 2;
      };
      const usable = linked.filter(row => rank(row) < 2).sort((a, b) => rank(a) - rank(b)).slice(0, 3);
      const connectUrl = await handoffLink(env, owner, '/dashboard/exports?source=sharepoint' + (tenant ? '&tenant=' + encodeURIComponent(tenant) : ''), workspaceId);
      const connectReason = tenant
        ? `Connect the Microsoft account this link was shared with, signing in to ${tenant}, then retry with the same links and a new requestId. A guest account from another company may need ${tenant}'s IT administrator to approve Get MCP Ads once.`
        : 'Connect the Microsoft account this link was shared with, then retry with the same links and a new requestId.';
      let lastError: MediaError | undefined, done = false;
      for (const connection of usable) {
        try {
          const page = await listCloud(sql, env, owner, { connectionId: connection.id, folder: link }) as { files: CloudFile[]; inventory?: string; truncated?: boolean };
          const media = page.files.filter(file => !file.folder);
          if (page.inventory === 'tree' && (page.truncated || media.some(file => file.path))) inventories.push({ link, files: media, truncated: Boolean(page.truncated) });
          else read.push({ link, provider, files: media, subfolders: [], more: false });
          done = true; break;
        } catch (error) {
          if (!(error instanceof MediaError)) throw error;
          lastError = error;
          if (!['SOURCE_ACCESS', 'SOURCE_LINK'].includes(error.code)) break;
        }
      }
      if (done) continue;
      const noAccess = !lastError || ['SOURCE_ACCESS', 'SOURCE_LINK'].includes(lastError.code);
      if (noAccess && !usable.some(row => rank(row) === 0)) blocked.push({ link, provider, status: 'connect_required', connectUrl, reason: connectReason });
      else blocked.push({ link, provider, status: 'unreadable', code: lastError?.code ?? 'SOURCE_ACCESS', reason: noAccess ? NO_ACCESS.sharepoint : lastError!.message });
      continue;
    }
    const composioLinked = COMPOSIO_LINKED[provider];
    if (composioLinked) {
      const linked = candidates.filter(row => composioLinked(row.scopes));
      if (!linked.length) {
        blocked.push({ link, provider, status: 'connect_required', connectUrl: await handoffLink(env, owner, '/dashboard/exports?source=' + provider, workspaceId), reason: `Connect ${LABEL[provider]} once in this workspace, then retry with the same links and a new requestId.` });
        continue;
      }
      try {
        const page = await listCloud(sql, env, owner, { connectionId: linked[0].id, folder: link }) as { files: CloudFile[]; inventory?: string; truncated?: boolean };
        const media = page.files.filter(file => !file.folder);
        if (page.inventory === 'tree' && (page.truncated || media.some(file => file.path))) inventories.push({ link, files: media, truncated: Boolean(page.truncated) });
        else read.push({ link, provider, files: media, subfolders: [], more: false });
      } catch (error) {
        if (!(error instanceof MediaError)) throw error;
        blocked.push({ link, provider, status: 'unreadable', code: error.code, reason: error.code === 'SOURCE_ACCESS' ? NO_ACCESS[provider] : error.message });
      }
      continue;
    }
    let lastError: unknown;
    for (const connection of candidates.slice(0, 3)) {
      try {
        const room = limits.files - read.reduce((n, r) => n + r.files.length, 0);
        read.push({ link, provider, ...await readLink(sql, env, owner, connection.id, provider, link, Math.max(room, 1)) });
        lastError = undefined; break;
      } catch (error) {
        lastError = error;
        if (!(error instanceof MediaError && ['SOURCE_ACCESS', 'SOURCE_LINK'].includes(error.code))) break;
      }
    }
    if (lastError) {
      if (!(lastError instanceof MediaError)) throw lastError;
      blocked.push({ link, provider, status: 'unreadable', code: lastError.code, reason: lastError.message });
    }
  }

  if (inventories.length) {
    const shown = inventories.flatMap(inventory => inventory.files.map(file => ({ name: file.name, path: file.path ?? '', mimeType: file.mimeType, byteLength: file.byteLength, source: file.source })));
    return {
      status: 'choose_files',
      request,
      inventory: inventories.map(inventory => ({ link: inventory.link, files: inventory.files.length, ...(inventory.truncated ? { truncated: true } : {}) })),
      files: shown,
      ...(blocked.length ? { blocked } : {}),
      nextAction: 'These folders hold subfolders. Match the brief to files by path and name, ask the person only when two files fit the same slot, then call import_launcher_media with the chosen source objects and a new requestId. Nothing was imported yet.',
    };
  }
  const fits = (file: CloudFile) => {
    const kind = file.mimeType.startsWith('video/') ? 'video' : file.mimeType.startsWith('image/') ? 'image' : null;
    if (!kind || (input.kind !== 'all' && input.kind !== kind)) return false;
    return file.sizePending || (file.byteLength > 0 && file.byteLength <= MEDIA_FILE_LIMITS[kind]);
  };
  const seen = new Set<string>(), chosen: CloudFile[] = [], skipped: string[] = [];
  for (const file of read.flatMap(r => r.files)) {
    const key = `${file.source.provider}:${file.source.fileId}:${file.source.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!fits(file)) { skipped.push(file.name); continue; }
    chosen.push(file);
  }
  const overLimit = chosen.length > limits.files ? chosen.splice(limits.files).map(file => file.name) : [];
  const summary = {
    links: read.map(r => ({ link: r.link, provider: r.provider, mediaFound: r.files.filter(fits).length, ...(r.subfolders.length ? { subfolders: r.subfolders.slice(0, 20) } : {}), ...(r.more ? { moreNotRead: true } : {}) })),
    ...(blocked.length ? { blocked } : {}),
    ...(skipped.length ? { skipped: { count: skipped.length, reason: input.kind === 'all' ? 'Not an image or video, or over 20 MB (images) / 500 MB (videos).' : `Not a ${input.kind}, or over the size limit.`, names: skipped.slice(0, 20) } } : {}),
    ...(overLimit.length ? { overPlanLimit: { count: overLimit.length, planFiles: limits.files, names: overLimit.slice(0, 20) } } : {}),
  };
  if (!chosen.length) return {
    status: blocked.length ? 'action_required' : 'no_media',
    request,
    ...summary,
    nextAction: blocked.length
      ? 'The card shows each blocked link with its one action (connect, or Google Drive) and retries by itself. Without the card, give the person each link and reason, then call this tool again with a new requestId.'
      : 'No image or video was found at these links. Subfolders are not read: ask whether to open one, then pass its link.',
  };
  const sources: SourceFile[] = chosen.map(file => file.source);
  const view = await importSelection(sql, env, owner, input.requestId, sources);
  const groups = nameGroups(chosen.map(file => file.name));
  return {
    status: 'importing',
    request,
    ...view,
    ...summary,
    ...(groups.length ? { suggestedGroups: groups, groupsNote: GROUPS_NOTE } : {}),
    nextAction: FOLLOW,
  };
}
