import { CLOUD_SCOPES, cloudTokenRequest } from './launcher';
import { FigmaError } from './figma';

export type FigmaGrantSql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<Record<string, any>[]>;
type Owner = { orgId: string; workspaceId?: string };
type Options = {
  connectionId: string;
  env: Record<string, string | undefined>;
  encrypt: (value: string) => string | Promise<string>;
  decrypt: (value: string) => string | Promise<string>;
};
type Grant = {
  id: string; encrypted_credentials: string; scopes: string[];
  revision: string | number; refresh_required: boolean; refreshing: boolean;
};
const reconnect = () => new FigmaError('SOURCE_RECONNECT', 'Reconnect Figma in this workspace to read your creative files.', 403);
const retry = () => new FigmaError('SOURCE_RETRY', 'Figma authorization is refreshing. Retry shortly.', 409, 5);

export async function figmaGrantToken(sql: FigmaGrantSql, owner: Owner, options: Options): Promise<string> {
  const clientId = options.env.LAUNCHER_FIGMA_CLIENT_ID;
  if (!clientId) throw new FigmaError('SOURCE_CONFIG', 'Figma OAuth is not configured.', 503);
  const read = async () => {
    const [row] = await sql`SELECT g.*,c.scopes,
      (g.refresh_lease IS NOT NULL AND g.refresh_until>now()) AS refreshing
      FROM launcher_connections a
      JOIN launcher_connections c ON c.id=COALESCE(a.canonical_connection_id,a.id)
        AND c.org_id=a.org_id AND c.workspace_id=a.workspace_id
      JOIN launcher_figma_grants g ON g.id=c.figma_grant_id AND g.provider_account_id=c.provider_account_id
      WHERE a.id=${options.connectionId} AND a.org_id=${owner.orgId}
        AND a.workspace_id=${owner.workspaceId ?? owner.orgId} AND c.provider='figma'
        AND g.client_id=${clientId} AND a.revoked_at IS NULL AND c.revoked_at IS NULL`;
    if (!row || CLOUD_SCOPES.figma.some(scope => !(row.scopes ?? []).includes(scope))) throw reconnect();
    return row as Grant;
  };
  const row = await read();
  if (row.refreshing) throw retry();
  const stored = JSON.parse(await options.decrypt(row.encrypted_credentials));
  if (!row.refresh_required && stored.access_token && stored.expires_at > Date.now() + 60_000)
    return String(stored.access_token);
  if (!stored.refresh_token) throw reconnect();
  const lease = crypto.randomUUID();
  const claimed = await sql`UPDATE launcher_figma_grants SET refresh_lease=${lease},refresh_until=now()+interval '60 seconds'
    WHERE id=${row.id} AND revision=${row.revision} AND encrypted_credentials=${row.encrypted_credentials}
      AND (refresh_until IS NULL OR refresh_until<now())
      AND EXISTS(SELECT 1 FROM launcher_connections a JOIN launcher_connections c
        ON c.id=COALESCE(a.canonical_connection_id,a.id) AND c.org_id=a.org_id AND c.workspace_id=a.workspace_id
        WHERE a.id=${options.connectionId} AND a.org_id=${owner.orgId} AND a.workspace_id=${owner.workspaceId ?? owner.orgId}
          AND c.figma_grant_id=launcher_figma_grants.id AND a.revoked_at IS NULL AND c.revoked_at IS NULL)
    RETURNING id`;
  if (!claimed.length) throw retry();
  try {
    const request = cloudTokenRequest('figma', options.env, { grant_type: 'refresh_token', refresh_token: stored.refresh_token });
    const response = await fetch(request.url, { ...request.init, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429 || response.status >= 500) {
        const delay = Number(response.headers.get('retry-after'));
        throw new FigmaError('SOURCE_RETRY', 'Figma is temporarily unavailable. Retry shortly.', 503,
          Number.isFinite(delay) && delay > 0 ? Math.min(365 * 86400, Math.max(5, Math.ceil(delay))) : 30);
      }
      throw reconnect();
    }
    const token = await response.json() as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
    if (typeof token.access_token !== 'string' || !token.access_token ||
      token.refresh_token !== undefined && (typeof token.refresh_token !== 'string' || !token.refresh_token) ||
      token.expires_in !== undefined && (!Number.isFinite(token.expires_in) || token.expires_in <= 0) ||
      token.scope !== undefined && (typeof token.scope !== 'string' || CLOUD_SCOPES.figma.some(scope => !token.scope!.split(/[\s,]+/).includes(scope))))
      throw reconnect();
    const encrypted = await options.encrypt(JSON.stringify({ ...stored, ...token, expires_at: Date.now() + (token.expires_in ?? 3600) * 1000 }));
    const saved = await sql`UPDATE launcher_figma_grants SET encrypted_credentials=${encrypted},
        refresh_required=false,revision=revision+1,refresh_lease=NULL,refresh_until=NULL,updated_at=now()
      WHERE id=${row.id} AND revision=${row.revision} AND encrypted_credentials=${row.encrypted_credentials} AND refresh_lease=${lease}
      RETURNING id`;
    if (!saved.length) {
      await sql`UPDATE launcher_figma_grants SET refresh_required=true WHERE id=${row.id}`;
      throw retry();
    }
    const current = await read();
    if (String(current.revision) !== String(Number(row.revision) + 1) || current.refreshing || current.refresh_required) throw retry();
    return token.access_token;
  } finally {
    await sql`UPDATE launcher_figma_grants SET refresh_lease=NULL,refresh_until=NULL WHERE id=${row.id} AND refresh_lease=${lease}`;
  }
}
