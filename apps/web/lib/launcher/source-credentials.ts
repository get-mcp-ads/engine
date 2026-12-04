import { decryptToken, encryptToken } from "@get-mcp-ads/db/crypto";
import { figmaGrantToken } from "@get-mcp-ads/db/figma-grants";
import { FigmaError } from "@get-mcp-ads/db/figma";
import {
  cloudTokenRequest,
  hasFileOnlyDriveScope,
  CLOUD_SCOPES,
  type CloudProvider,
} from "@get-mcp-ads/db/launcher";
import { dataSql } from "@/lib/data-api";
import type { Workspace } from "@/lib/workspace";
export class PickerError extends Error {
  code?: string;
  retryAfterSeconds?: number;
  retryAt?: string;
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
  static fromFigma(error: FigmaError) {
    const result = new PickerError(error.message, error.status);
    if (["SOURCE_RETRY", "SOURCE_ACCESS", "SOURCE_CHANGED", "SOURCE_CONFIG", "SOURCE_RECONNECT", "SOURCE_LINK", "SOURCE_METADATA", "SOURCE_RENDER", "MEDIA_SIZE"].includes(error.code))
      result.code = error.code;
    if (result.code === "SOURCE_RETRY") {
      result.retryAfterSeconds = Number.isFinite(error.retryAfter) && error.retryAfter! > 0
        ? Math.min(365 * 86400, Math.max(1, Math.ceil(error.retryAfter!))) : 30;
      result.retryAt = new Date(Date.now() + result.retryAfterSeconds * 1000).toISOString();
    }
    return result;
  }
}
type SourceCredentials = { access_token: string; namespace?: string };
export async function sourceCredentials(
  w: Workspace,
  id: string,
  provider: CloudProvider,
) {
  if (provider === "figma") {
    const key = process.env.TOKEN_ENCRYPTION_KEY;
    if (!key) throw new PickerError("Media connections are unavailable.", 503);
    try {
      return { access_token: await figmaGrantToken(dataSql, w, {
        connectionId: id, env: process.env,
        encrypt: value => encryptToken(value, key),
        decrypt: value => decryptToken(value, key),
      }) };
    } catch (error) {
      if (error instanceof FigmaError) throw PickerError.fromFigma(error);
      throw error;
    }
  }
  const [row] = await dataSql<{
    id: string;
    encrypted_credentials: string;
    scopes: string[];
  }>`SELECT c.id,c.encrypted_credentials,c.scopes FROM launcher_connections a JOIN launcher_connections c ON c.id=COALESCE(a.canonical_connection_id,a.id) AND c.org_id=a.org_id AND c.workspace_id=a.workspace_id WHERE a.id=${id} AND a.org_id=${w.orgId} AND a.workspace_id=${w.workspaceId} AND c.provider=${provider} AND a.revoked_at IS NULL AND c.revoked_at IS NULL`;
  if (
    !row ||
    (provider === "google_drive"
      ? !hasFileOnlyDriveScope(row.scopes)
      : CLOUD_SCOPES[provider].some((scope) => !row.scopes.includes(scope)))
  )
    throw new PickerError("Reconnect this media account to continue.", 403);
  id = row.id;
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  if (!key) throw new PickerError("Media connections are unavailable.", 503);
  const saved = JSON.parse(decryptToken(row.encrypted_credentials, key));
  if (saved.access_token && saved.expires_at > Date.now() + 60_000)
    return saved as SourceCredentials;
  const lease = crypto.randomUUID();
  const claimed =
    await dataSql`UPDATE launcher_connections SET refresh_lease=${lease},refresh_until=now()+interval '60 seconds' WHERE id=${id} AND org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND revoked_at IS NULL AND (refresh_until IS NULL OR refresh_until<now()) RETURNING id`;
  if (!claimed.length)
    throw new PickerError("The connection is refreshing. Retry shortly.", 409);
  try {
    if (!saved.refresh_token)
      throw new PickerError("Reconnect this media account.", 403);
    const refresh = cloudTokenRequest(provider, process.env, {
      grant_type: "refresh_token",
      refresh_token: saved.refresh_token,
    });
    const response = await fetch(refresh.url, {
      ...refresh.init,
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
    });
    if (response.status === 429 || response.status >= 500)
      throw new PickerError("This media source is temporarily unavailable. Retry shortly.", 503);
    if (!response.ok)
      throw new PickerError(
        "Reconnect this media account to refresh its access.",
        403,
      );
    const token = await response.json();
    if (
      !token.access_token ||
      (provider === "google_drive" &&
        token.scope &&
        !hasFileOnlyDriveScope(token.scope.split(" ")))
    )
      throw new PickerError(
        "Reconnect this media account with the required read permissions.",
        403,
      );
    const encrypted = encryptToken(
      JSON.stringify({
        ...saved,
        ...token,
        expires_at: Date.now() + (token.expires_in ?? 3600) * 1000,
      }),
      key,
    );
    const updated =
      await dataSql`UPDATE launcher_connections SET encrypted_credentials=${encrypted},refresh_lease=NULL,refresh_until=NULL,updated_at=now() WHERE id=${id} AND org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND revoked_at IS NULL AND refresh_lease=${lease} AND encrypted_credentials=${row.encrypted_credentials} RETURNING id`;
    if (!updated.length)
      throw new PickerError("This connection changed. Reload the page.", 409);
    return { ...saved, ...token } as SourceCredentials;
  } finally {
    await dataSql`UPDATE launcher_connections SET refresh_lease=NULL,refresh_until=NULL WHERE id=${id} AND refresh_lease=${lease}`;
  }
}
