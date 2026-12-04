import { auth } from "@/lib/auth";
import { cookies } from "next/headers";
import { decryptToken } from "@get-mcp-ads/db/crypto";
import { encryptToken } from "@get-mcp-ads/db/crypto";
import { COMPOSIO_DRIVE_SCOPE, COMPOSIO_MICROSOFT_SCOPE, ComposioError, composioDriveAccount, composioDriveFetch, composioDriveLink, composioDriveEnabled, composioDriveRevoke, composioMicrosoftAccount, composioMicrosoftEnabled, composioMicrosoftFetch, composioMicrosoftConnect, MICROSOFT_ANY, microsoftTenantIssuer, microsoftTenantName, composioMicrosoftRevoke, isComposioDrive, isComposioMicrosoft, composioUserId, type ComposioDrive, type ComposioEnv } from "@get-mcp-ads/db/composio";
import { randomSecret, sha256, equalSecret } from "@get-mcp-ads/data/crypto";
import { dataSql, sameOrigin } from "@/lib/data-api";
import { requireWorkspace } from "@/lib/workspace";
import type { Workspace } from "@/lib/workspace";

const MARK = "composio";

export type ComposioProvider = "google_drive" | "sharepoint";
type Identity = { id: string; label: string };
type Kit = {
  scope: string;
  label: string;
  enabled: (env: ComposioEnv) => boolean;
  link: (env: ComposioEnv, userId: string, callbackUrl: string, issuer: string) => Promise<{ url: string; accountId?: string }>;
  account: typeof composioDriveAccount;
  revoke: typeof composioDriveRevoke;
  linked: (scopes: string[] | null | undefined) => boolean;
  identity: (drive: ComposioDrive, issuer: string) => Promise<Identity | null>;
};

const KITS: Record<ComposioProvider, Kit> = {
  google_drive: {
    scope: COMPOSIO_DRIVE_SCOPE,
    label: "Google Drive",
    enabled: composioDriveEnabled,
    link: (env, userId, callbackUrl) => composioDriveLink(env, userId, callbackUrl),
    account: composioDriveAccount,
    revoke: composioDriveRevoke,
    linked: isComposioDrive,
    identity: async (drive) => {
      const about = await composioDriveFetch(process.env, drive, "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,permissionId)", {});
      if (!about.ok) return null;
      const user = ((await about.json()) as { user?: { emailAddress?: string; permissionId?: string } }).user;
      return user?.permissionId ? { id: user.permissionId, label: user.emailAddress ?? "Google Drive" } : null;
    },
  },
  sharepoint: {
    scope: COMPOSIO_MICROSOFT_SCOPE,
    label: "SharePoint and OneDrive",
    enabled: composioMicrosoftEnabled,
    link: composioMicrosoftConnect,
    account: composioMicrosoftAccount,
    revoke: composioMicrosoftRevoke,
    linked: isComposioMicrosoft,
    identity: async (drive, issuer) => {
      const response = await composioMicrosoftFetch(process.env, drive, "https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName", {});
      if (!response.ok) return null;
      const me = (await response.json()) as { id?: string; mail?: string | null; userPrincipalName?: string };
      if (typeof me.id !== "string" || !me.id) return null;
      const tenant = microsoftTenantName(issuer);
      const name = me.mail || me.userPrincipalName || "Microsoft";
      return { id: issuer + ":" + me.id, label: tenant ? `${name} · ${tenant}` : name };
    },
  },
};

export const composioSourceEnabled = (provider: ComposioProvider) => KITS[provider].enabled(process.env);
const cookieName = (provider: ComposioProvider) => "gma_launcher_" + provider;
const cookiePath = (provider: ComposioProvider) => "/api/launcher-sources/" + provider;

function origin(request: Request) {
  return new URL(process.env.APP_BASE_URL || request.url).origin;
}

async function requestedIssuer(request: Request) {
  const fromQuery = new URL(request.url).searchParams.get("tenant");
  const form = fromQuery === null && request.headers.get("content-type")?.includes("form") ? await request.formData().catch(() => null) : null;
  const tenant = fromQuery ?? form?.get("tenant");
  if (typeof tenant !== "string" || !tenant) return MICROSOFT_ANY;
  return microsoftTenantIssuer(tenant);
}

export async function startComposioSource(request: Request, w: Workspace, provider: ComposioProvider) {
  if (!process.env.TOKEN_ENCRYPTION_KEY) return new Response("Media encryption unavailable.", { status: 503 });
  const kit = KITS[provider];
  const issuer = provider === "sharepoint" ? await requestedIssuer(request) : MICROSOFT_ANY;
  if (!issuer) return new Response("Unknown Microsoft organization.", { status: 400 });
  const base = origin(request);
  const state = randomSecret("");
  try {
    const link = await kit.link(process.env, composioUserId(w.orgId, w.workspaceId), base + cookiePath(provider) + "/callback?" + new URLSearchParams({ state }), issuer);
    await dataSql`INSERT INTO launcher_oauth_states(token_hash,org_id,workspace_id,user_id,provider,verifier,expires_at) VALUES(${await sha256(state)},${w.orgId},${w.workspaceId},${w.userId},${provider},${MARK + ":" + (link.accountId ?? "") + ":" + issuer},now()+interval '10 minutes')`;
    (await cookies()).set(cookieName(provider), state, { httpOnly: true, secure: base.startsWith("https:"), sameSite: "lax", path: cookiePath(provider), maxAge: 600 });
    return Response.redirect(link.url, 303);
  } catch {
    return new Response(`${kit.label} is temporarily unavailable.`, { status: 503 });
  }
}

export const startComposioDrive = (request: Request, w: Workspace) => startComposioSource(request, w, "google_drive");

export async function finishComposioSource(request: Request, w: Workspace, provider: ComposioProvider): Promise<string> {
  const kit = KITS[provider];
  const jar = await cookies();
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const expected = jar.get(cookieName(provider))?.value;
  jar.set(cookieName(provider), "", { httpOnly: true, secure: origin(request).startsWith("https:"), sameSite: "lax", path: cookiePath(provider), maxAge: 0 });
  if (!state || !expected || !equalSecret(state, expected)) return "invalid-state";
  const [pending] = await dataSql<{ verifier: string }>`DELETE FROM launcher_oauth_states WHERE token_hash=${await sha256(state)} AND org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND user_id=${w.userId} AND provider=${provider} AND expires_at>now() RETURNING verifier`;
  if (!pending || !pending.verifier.startsWith(MARK + ":")) return "invalid-state";
  const [linked = "", issuer = MICROSOFT_ANY] = pending.verifier.slice(MARK.length + 1).split(":");
  const returned = url.searchParams.get("connected_account_id");
  const accountId = returned || linked;
  if (url.searchParams.get("status") === "failed" || url.searchParams.has("error") || !accountId || (returned && linked && returned !== linked)) return "cancelled";
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  if (!key) return "not-configured";
  try {
    const drive = await kit.account(process.env, accountId, composioUserId(w.orgId, w.workspaceId));
    const identity = await kit.identity(drive, issuer);
    if (!identity) return "identity-unavailable";
    const encrypted = encryptToken(JSON.stringify({ composio_user_id: drive.userId, connected_account_id: drive.accountId, ...(provider === "sharepoint" ? { issuer } : {}) }), key);
    await dataSql`SELECT launcher_connect_account(${w.orgId},${w.workspaceId},${provider},${"composio:" + identity.id},${identity.label},${encrypted},${JSON.stringify([kit.scope])}::jsonb,${w.userId})`;
    return "connected";
  } catch (error) {
    return error instanceof ComposioError && error.code === "SOURCE_CONFIG" ? "not-configured" : "connection-failed";
  }
}

export const finishComposioDrive = (request: Request, w: Workspace) => finishComposioSource(request, w, "google_drive");

export async function disconnectComposioSource(request: Request, provider: ComposioProvider) {
  const kit = KITS[provider];
  const session = await auth();
  if (!session.userId) return new Response(null, { status: 401 });
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const w = await requireWorkspace();
  if (!["owner", "admin"].includes(w.role)) return Response.json({ error: "Workspace administrator required." }, { status: 403 });
  if (!kit.enabled(process.env)) return Response.json({ error: "Not available." }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as { connectionId?: unknown };
  const id = typeof body.connectionId === "string" ? body.connectionId : "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "Connection required." }, { status: 400 });
  const [row] = await dataSql<{ id: string; scopes: string[]; encrypted_credentials: string }>`UPDATE launcher_connections SET revoked_at=COALESCE(revoked_at,now()),updated_at=now(),refresh_lease=NULL,refresh_until=NULL WHERE id=${id} AND org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND provider=${provider} AND canonical_connection_id IS NULL RETURNING id,scopes,encrypted_credentials`;
  if (!row || !kit.linked(row.scopes)) return Response.json({ error: "Connection unavailable." }, { status: 404 });
  let providerRevoked = false;
  try {
    const key = process.env.TOKEN_ENCRYPTION_KEY;
    if (key && row.encrypted_credentials) {
      const stored = JSON.parse(decryptToken(row.encrypted_credentials, key)) as { connected_account_id?: string };
      providerRevoked = await kit.revoke(process.env, String(stored.connected_account_id ?? ""));
    }
  } catch {}
  await dataSql`UPDATE launcher_connections SET encrypted_credentials='' WHERE id=${row.id} AND org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND revoked_at IS NOT NULL`;
  return Response.json({ disconnected: true, providerRevoked });
}

export const disconnectComposioDrive = (request: Request) => disconnectComposioSource(request, "google_drive");
