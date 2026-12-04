export const COMPOSIO_DRIVE_SCOPE = 'composio:googledrive';
export const COMPOSIO_MICROSOFT_SCOPE = 'composio:one_drive';
const BASE = 'https://backend.composio.dev';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const GRAPH_API = 'https://graph.microsoft.com/v1.0';

type Toolkit = { slug: string; configKey: string; apiKey: string; label: string; api: string; prefix: string };
const DRIVE: Toolkit = { slug: 'googledrive', configKey: 'COMPOSIO_DRIVE_AUTH_CONFIG_ID', apiKey: 'COMPOSIO_API_KEY', label: 'Google Drive', api: DRIVE_API, prefix: '/drive/v3' };
const MICROSOFT: Toolkit = { slug: 'one_drive', configKey: 'COMPOSIO_MICROSOFT_AUTH_CONFIG_ID', apiKey: 'COMPOSIO_MICROSOFT_API_KEY', label: 'SharePoint and OneDrive', api: GRAPH_API, prefix: '/v1.0' };

export type ComposioEnv = Record<string, string | undefined>;
export type ComposioDrive = { userId: string; accountId: string };
export type ComposioFetch = (url: string, init: RequestInit, bytes?: number) => Promise<Response>;

export class ComposioError extends Error {
  constructor(public code: 'SOURCE_RECONNECT' | 'SOURCE_RETRY' | 'SOURCE_CONFIG' | 'SOURCE_ACCESS', message: string, public retryAfter?: number) {
    super(message);
  }
}

export function isComposioDrive(scopes: readonly string[] | null | undefined) {
  return Array.isArray(scopes) && scopes.length === 1 && scopes[0] === COMPOSIO_DRIVE_SCOPE;
}

export function isComposioMicrosoft(scopes: readonly string[] | null | undefined) {
  return Array.isArray(scopes) && scopes.length === 1 && scopes[0] === COMPOSIO_MICROSOFT_SCOPE;
}

const apiKey = (env: ComposioEnv, toolkit: Toolkit) => env[toolkit.apiKey]?.trim() || env.COMPOSIO_API_KEY?.trim() || '';

function configured(env: ComposioEnv, toolkit: Toolkit = DRIVE) {
  return Boolean(apiKey(env, toolkit) && env[toolkit.configKey]?.trim());
}

export function composioDriveEnabled(env: ComposioEnv) {
  return configured(env);
}

export function composioMicrosoftEnabled(env: ComposioEnv) {
  return configured(env, MICROSOFT);
}

export const composioUserId = (orgId: string, workspaceId: string) => `gma:${orgId}:${workspaceId}`;

function headers(env: ComposioEnv, toolkit: Toolkit = DRIVE) {
  return { 'x-api-key': apiKey(env, toolkit), 'content-type': 'application/json' };
}
async function failure(response: Response, toolkit: Toolkit = DRIVE): Promise<never> {
  const retry = Number(response.headers.get('retry-after')) || 30;
  await response.body?.cancel().catch(() => {});
  if (response.status === 429 || response.status >= 500) throw new ComposioError('SOURCE_RETRY', `${toolkit.label} is temporarily unavailable. The saved import can resume.`, Math.min(3600, Math.max(5, retry)));
  if (response.status === 401) throw new ComposioError('SOURCE_CONFIG', `The ${toolkit.label} service key is invalid.`);
  throw new ComposioError('SOURCE_RECONNECT', `Reconnect ${toolkit.label} in this workspace.`);
}

export function composioConnectUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  return url.hostname === 'composio.dev' || url.hostname.endsWith('.composio.dev') ? url.toString() : null;
}

export function composioFileUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  return url.hostname.endsWith('.r2.cloudflarestorage.com') ? url : null;
}

async function link(env: ComposioEnv, toolkit: Toolkit, userId: string, callbackUrl: string, request: ComposioFetch) {
  if (!configured(env, toolkit)) throw new ComposioError('SOURCE_CONFIG', `${toolkit.label} is not configured.`);
  const response = await request(BASE + '/api/v3.1/connected_accounts/link', {
    method: 'POST', headers: headers(env, toolkit), redirect: 'manual', signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ auth_config_id: env[toolkit.configKey]!.trim(), user_id: userId, callback_url: callbackUrl }),
  });
  if (!response.ok) await failure(response, toolkit);
  const data = await response.json() as { redirect_url?: string; connected_account_id?: string };
  const url = composioConnectUrl(data.redirect_url);
  if (!url) throw new ComposioError('SOURCE_CONFIG', `${toolkit.label} did not return a sign-in page.`);
  return { url, accountId: typeof data.connected_account_id === 'string' ? data.connected_account_id : undefined };
}

async function account(env: ComposioEnv, toolkit: Toolkit, accountId: string, userId: string, request: ComposioFetch): Promise<ComposioDrive> {
  if (!configured(env, toolkit)) throw new ComposioError('SOURCE_CONFIG', `${toolkit.label} is not configured.`);
  const reconnect = () => new ComposioError('SOURCE_RECONNECT', `Reconnect ${toolkit.label} in this workspace.`);
  if (!/^[\w-]{1,100}$/.test(accountId)) throw reconnect();
  const response = await request(BASE + '/api/v3.1/connected_accounts/' + accountId, { headers: headers(env, toolkit), redirect: 'manual', signal: AbortSignal.timeout(20000) });
  if (!response.ok) await failure(response, toolkit);
  const data = await response.json() as { status?: string; user_id?: string; toolkit?: { slug?: string }; auth_config?: { id?: string } };
  if (data.status !== 'ACTIVE' || data.user_id !== userId || data.toolkit?.slug !== toolkit.slug || data.auth_config?.id !== env[toolkit.configKey]!.trim()) throw reconnect();
  return { userId, accountId };
}

async function revoke(env: ComposioEnv, toolkit: Toolkit, accountId: string, request: ComposioFetch) {
  if (!configured(env, toolkit) || !/^[\w-]{1,100}$/.test(accountId)) return false;
  const response = await request(BASE + '/api/v3.1/connected_accounts/' + accountId, { method: 'DELETE', headers: headers(env, toolkit), redirect: 'manual', signal: AbortSignal.timeout(10000) });
  await response.body?.cancel().catch(() => {});
  return response.ok;
}

async function proxy(env: ComposioEnv, toolkit: Toolkit, drive: ComposioDrive, url: string | URL, init: { headers?: Record<string, string>; timeoutMs?: number; bytes?: number }, request: ComposioFetch): Promise<Response> {
  if (!configured(env, toolkit)) throw new ComposioError('SOURCE_CONFIG', `${toolkit.label} is not configured.`);
  const target = new URL(url);
  if (target.origin + target.pathname.slice(0, toolkit.prefix.length) !== toolkit.api) throw new ComposioError('SOURCE_ACCESS', `Only ${toolkit.label} files can be read here.`);
  const parameters = [
    ...[...target.searchParams].map(([name, value]) => ({ name, value, type: 'query' })),
    ...Object.entries(init.headers ?? {}).map(([name, value]) => ({ name, value, type: 'header' })),
  ];
  const endpoint = toolkit === DRIVE ? target.pathname.slice(toolkit.prefix.length) || '/' : target.pathname;
  const response = await request(BASE + '/api/v3.1/tools/execute/proxy', {
    method: 'POST', headers: headers(env, toolkit), redirect: 'manual', signal: AbortSignal.timeout(init.timeoutMs ?? 20000),
    body: JSON.stringify({ endpoint, method: 'GET', connected_account_id: drive.accountId, user_id: drive.userId, parameters }),
  });
  if (!response.ok) await failure(response, toolkit);
  const data = await response.json() as { status?: number; data?: unknown; headers?: Record<string, string>; binary_data?: { url?: string; content_type?: string; size?: number } };
  const status = Number(data.status) || 502;
  if (data.binary_data) {
    const file = composioFileUrl(data.binary_data.url);
    if (!file) throw new ComposioError('SOURCE_ACCESS', `${toolkit.label} returned the file from an unexpected address.`);
    return request(file.toString(), { redirect: 'manual', signal: AbortSignal.timeout(init.timeoutMs ?? 600000) }, init.bytes);
  }
  const retry = data.headers?.['retry-after'] ?? data.headers?.['Retry-After'];
  return new Response(JSON.stringify(data.data ?? {}), { status: status >= 200 && status <= 599 ? status : 502, headers: { 'content-type': 'application/json', ...(retry ? { 'retry-after': String(retry) } : {}) } });
}

export const composioDriveLink = (env: ComposioEnv, userId: string, callbackUrl: string, request: ComposioFetch = fetch) => link(env, DRIVE, userId, callbackUrl, request);
export const composioDriveAccount = (env: ComposioEnv, accountId: string, userId: string, request: ComposioFetch = fetch) => account(env, DRIVE, accountId, userId, request);
export const composioDriveRevoke = (env: ComposioEnv, accountId: string, request: ComposioFetch = fetch) => revoke(env, DRIVE, accountId, request);
export const composioDriveFetch = (env: ComposioEnv, drive: ComposioDrive, url: string | URL, init: { headers?: Record<string, string>; timeoutMs?: number; bytes?: number }, request: ComposioFetch = fetch) => proxy(env, DRIVE, drive, url, init, request);

export async function composioMicrosoftConnect(env: ComposioEnv, userId: string, callbackUrl: string, issuer: string, request: ComposioFetch = fetch) {
  if (!configured(env, MICROSOFT)) throw new ComposioError('SOURCE_CONFIG', `${MICROSOFT.label} is not configured.`);
  if (!microsoftIssuerValid(issuer)) throw new ComposioError('SOURCE_ACCESS', 'Invalid Microsoft organization.');
  const response = await request(BASE + '/api/v3/connected_accounts', {
    method: 'POST', headers: headers(env, MICROSOFT), redirect: 'manual', signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ auth_config: { id: env[MICROSOFT.configKey]!.trim() }, connection: { user_id: userId, callback_url: callbackUrl, data: { issuer } } }),
  });
  if (!response.ok) await failure(response, MICROSOFT);
  const data = await response.json() as { id?: string; redirect_url?: string; redirect_uri?: string };
  const url = composioConnectUrl(data.redirect_url ?? data.redirect_uri);
  if (!url) throw new ComposioError('SOURCE_CONFIG', `${MICROSOFT.label} did not return a sign-in page.`);
  return { url, accountId: typeof data.id === 'string' ? data.id : undefined };
}
export const composioMicrosoftAccount = (env: ComposioEnv, accountId: string, userId: string, request: ComposioFetch = fetch) => account(env, MICROSOFT, accountId, userId, request);
export const composioMicrosoftRevoke = (env: ComposioEnv, accountId: string, request: ComposioFetch = fetch) => revoke(env, MICROSOFT, accountId, request);
export const composioMicrosoftFetch = (env: ComposioEnv, drive: ComposioDrive, url: string | URL, init: { headers?: Record<string, string>; timeoutMs?: number; bytes?: number }, request: ComposioFetch = fetch) => proxy(env, MICROSOFT, drive, url, init, request);

export function graphShareId(link: string) {
  const bytes = new TextEncoder().encode(link);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return 'u!' + btoa(binary).replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
}

export const MICROSOFT_ANY = 'common';
export const MICROSOFT_PERSONAL = 'consumers';

export function microsoftIssuerValid(issuer: string) {
  return issuer === MICROSOFT_ANY || issuer === MICROSOFT_PERSONAL || /^[a-z0-9][a-z0-9-]{0,62}\.onmicrosoft\.com$/.test(issuer);
}

export function microsoftTenantIssuer(tenant: string) {
  const name = tenant.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(name) ? name + '.onmicrosoft.com' : null;
}

export function microsoftLinkIssuer(link: string): string | null {
  let host: string;
  try { host = new URL(link).hostname.toLowerCase(); } catch { return null; }
  if (host === '1drv.ms' || host === 'onedrive.live.com') return MICROSOFT_PERSONAL;
  const tenant = host.match(/^([a-z0-9][a-z0-9-]*?)(?:-my)?\.sharepoint\.com$/)?.[1];
  return tenant ? microsoftTenantIssuer(tenant) : null;
}

export function microsoftTenantName(issuer: string) {
  return issuer.endsWith('.onmicrosoft.com') ? issuer.slice(0, -'.onmicrosoft.com'.length) : null;
}

export function microsoftAccountIssuer(providerAccountId: string | null | undefined) {
  const issuer = providerAccountId?.match(/^composio:([^:]+):/)?.[1];
  return issuer && microsoftIssuerValid(issuer) ? issuer : null;
}
