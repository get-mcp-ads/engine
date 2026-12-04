import type { Plan } from './schema';
import { composioMicrosoftEnabled } from './composio';
export const MEDIA_TTL_MS = 48 * 60 * 60 * 1000;
export const MEDIA_PART_BYTES = 8 * 1024 * 1024;
export const MEDIA_FILE_LIMITS = { image: 20_000_000, video: 500_000_000, audio: 10_000_000 } as const;
const unlimited = { files: 200, batchBytes: 10_000_000_000, monthlyBytes: null, monthlyAds: null, concurrentRuns: null };
export const LAUNCHER_LIMITS = {
  free: unlimited,
  starter: unlimited,
  pro: unlimited,
  team: unlimited,
  enterprise: unlimited,
} satisfies Record<Plan, { files: number; batchBytes: number; monthlyBytes: number | null; monthlyAds: number | null; concurrentRuns: null }>;
export const CLOUD_PROVIDERS = ['google_drive','dropbox','figma','frameio','keepeek','sharepoint'] as const;
export type CloudProvider = typeof CLOUD_PROVIDERS[number];
export const CLOUD_SCOPES = {
  google_drive: ['https://www.googleapis.com/auth/drive.file'],
  dropbox: ['files.metadata.read','files.content.read','sharing.read','account_info.read'],
  figma: ['current_user:read','file_content:read'],
  frameio: ['openid','profile','email','offline_access','additional_info.roles'],
  keepeek: [],
  sharepoint: [],
} as const;
export const CREDENTIAL_PROVIDERS: readonly CloudProvider[] = ['keepeek'];
export function figmaConnectionEnabled(env: Record<string, string | undefined>) {
  return Boolean(env.LAUNCHER_FIGMA_CLIENT_ID?.trim() && env.LAUNCHER_FIGMA_CLIENT_SECRET?.trim());
}

export function figmaConsentOpen(env: Record<string, string | undefined>) {
  return figmaConnectionEnabled(env) && env.LAUNCHER_FIGMA_ENABLED === 'true';
}
export function frameioConnectionEnabled(env: Record<string, string | undefined>) {
  return Boolean(env.LAUNCHER_FRAMEIO_CLIENT_ID?.trim() && env.LAUNCHER_FRAMEIO_CLIENT_SECRET?.trim());
}
export function offeredCloudProviders(env: Record<string, string | undefined>): CloudProvider[] {
  return CLOUD_PROVIDERS.filter(provider => provider === 'figma' ? figmaConnectionEnabled(env) : provider === 'frameio' ? frameioConnectionEnabled(env) : provider === 'sharepoint' ? composioMicrosoftEnabled(env) : true);
}
export function hasFileOnlyDriveScope(scopes: readonly string[]) {
  return scopes.length === 1 && scopes[0] === CLOUD_SCOPES.google_drive[0];
}
export function cloudCredentials(provider: CloudProvider, env: Record<string, string | undefined>) {
  if (provider === 'keepeek') throw new Error('Keepeek connects with an API account of its instance, not OAuth.');
  if (provider === 'sharepoint') throw new Error('SharePoint and OneDrive connect through Composio, not OAuth.');
  const prefix = { google_drive: 'LAUNCHER_GOOGLE', dropbox: 'LAUNCHER_DROPBOX', figma: 'LAUNCHER_FIGMA', frameio: 'LAUNCHER_FRAMEIO' }[provider];
  const clientId = env[prefix + '_CLIENT_ID'], clientSecret = env[prefix + '_CLIENT_SECRET'];
  if (!clientId || !clientSecret) throw new Error(`${provider} connection is not configured.`);
  const endpoints = {
    google_drive: { authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token' },
    dropbox: { authorizationUrl: 'https://www.dropbox.com/oauth2/authorize', tokenUrl: 'https://api.dropboxapi.com/oauth2/token' },
    figma: { authorizationUrl: 'https://www.figma.com/oauth', tokenUrl: 'https://api.figma.com/v1/oauth/token' },
    frameio: { authorizationUrl: 'https://ims-na1.adobelogin.com/ims/authorize/v2', tokenUrl: 'https://ims-na1.adobelogin.com/ims/token/v3' },
  }[provider];
  return { clientId, clientSecret, ...endpoints };
}

export function cloudTokenRequest(provider: CloudProvider, env: Record<string, string | undefined>, params: Record<string, string>) {
  const config = cloudCredentials(provider, env);
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  const body = new URLSearchParams(params);
  if (provider === 'figma' || provider === 'frameio') {
    const bytes = new TextEncoder().encode(config.clientId + ':' + config.clientSecret);
    headers.Authorization = 'Basic ' + btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
  } else {
    body.set('client_id', config.clientId);
    body.set('client_secret', config.clientSecret);
  }
  return { url: config.tokenUrl, init: { method: 'POST' as const, headers, body } };
}
