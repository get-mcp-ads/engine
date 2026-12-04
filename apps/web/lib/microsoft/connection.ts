import { workspaceSql } from "../workspace-db";
import { decryptToken, encryptToken } from "@get-mcp-ads/db/crypto";
import { adConnections } from "@get-mcp-ads/db/schema";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import type { Workspace } from "@/lib/workspace";
import { requireMicrosoftConnectionAccess } from "./access";
import { recordConnectionCreator } from "@/lib/connections";
import { validateConnectionTarget } from "@/lib/oauth/connection-intent";
import { sourceScope } from "@/lib/source-owner";
import { BingClient, type BingEnvironment, type BingIdentity } from "../../../mcp/src/sources/bing_ads/client";
import { refreshBingToken, type BingTokens } from "../../../mcp/src/sources/bing_ads/oauth";
import { oauthRedirectBase } from "@/lib/app-url";
export { BingClient };
export const MICROSOFT_CALLBACK = `${oauthRedirectBase()}/oauth/bing_ads/callback`;
export function encryptionKey() {
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  if (!key) throw new Error("microsoft_encryption_unavailable");
  return key;
}
export function credentials(identityProvider: BingIdentity) {
  if (identityProvider !== "Google" && identityProvider !== "Microsoft") throw new Error("microsoft_invalid_identity");
  const prefix = identityProvider === "Google" ? "ADS_BING_GOOGLE" : "ADS_BING";
  const clientId = process.env[`${prefix}_CLIENT_ID`];
  const clientSecret = process.env[`${prefix}_CLIENT_SECRET`];
  if (!clientId || !clientSecret) throw new Error("microsoft_credentials_missing");
  return { identityProvider, clientId, clientSecret };
}
export const connectionWhere = (orgId: string) => and(eq(adConnections.orgId, orgId), eq(adConnections.platform, "bing_ads"));
export async function saveMicrosoftConnection(workspace: Workspace, identityProvider: BingIdentity, tokens: BingTokens, environment: BingEnvironment = "sandbox", connectionId?: string) {
  if (!["sandbox", "production"].includes(environment)) throw new Error("microsoft_invalid_environment");
  requireMicrosoftConnectionAccess(workspace, environment, identityProvider);
  const accounts = await new BingClient({environment,identityProvider,accessToken:tokens.accessToken,developerToken:environment==="production"?process.env.ADS_BING_DEVELOPER_TOKEN:undefined}).accounts();
  const values = {
    encryptedAccessToken: encryptToken(tokens.accessToken, encryptionKey()),
    encryptedRefreshToken: encryptToken(tokens.refreshToken, encryptionKey()),
    accountIds: [] as string[], status: environment === "production" ? "active" as const : "pending" as const, updatedAt: new Date(),
    metadata: { environment, privatePreview: environment === "sandbox", identityProvider, scope: tokens.scope, expiresAt: new Date(Date.now() + tokens.expiresIn * 1000).toISOString(), available: accounts.map(a=>({...a,label:a.name||a.id})) },
  };
  const scope = sourceScope(workspace);
  if (!scope) throw new Error("microsoft_connection_unavailable");
  if (connectionId && !scope.all) await validateConnectionTarget(workspace.orgId, "bing_ads", connectionId, scope.userId);
  const [saved] = await workspaceSql<{id:string}>`SELECT ad_save_connection(${workspace.orgId}::uuid,'bing_ads'::platform,${connectionId??null}::uuid,${values.encryptedAccessToken},${values.encryptedRefreshToken},${JSON.stringify(values.metadata)}::jsonb,${values.status}::connection_status,NULL) AS id`;
  if (!connectionId) await recordConnectionCreator(workspace.orgId, saved.id, workspace.userId);
  return saved.id;
}
export async function verifyMicrosoftConnection(workspace: Workspace, environment: BingEnvironment = "sandbox", connectionId?: string) {
  if (!["sandbox", "production"].includes(environment)) throw new Error("microsoft_invalid_environment");
  const where = and(connectionWhere(workspace.orgId),connectionId ? eq(adConnections.id,connectionId) : undefined);
  const [connection] = await db().select().from(adConnections).where(where).limit(1);
  if (!connection?.encryptedRefreshToken || connection.metadata?.environment !== environment) throw new Error("microsoft_reconnect_required");
  const identity = connection.metadata.identityProvider as BingIdentity;
  requireMicrosoftConnectionAccess(workspace, environment, identity);
  const tokens = await refreshBingToken(credentials(identity), decryptToken(connection.encryptedRefreshToken, encryptionKey()));
  const encryptedRefreshToken = encryptToken(tokens.refreshToken, encryptionKey());
  const metadata = { ...connection.metadata, scope: tokens.scope, expiresAt: new Date(Date.now() + tokens.expiresIn * 1000).toISOString(), refreshedAt: new Date().toISOString() };
  const updated = await db().update(adConnections).set({ encryptedRefreshToken, encryptedAccessToken: encryptToken(tokens.accessToken, encryptionKey()), metadata, updatedAt: new Date() })
    .where(and(where, eq(adConnections.id,connection.id), eq(adConnections.encryptedRefreshToken, connection.encryptedRefreshToken))).returning({ id: adConnections.id });
  if (!updated.length) throw new Error("microsoft_connection_changed");
  const available = await new BingClient({ environment, identityProvider: identity, accessToken: tokens.accessToken, developerToken: environment === "production" ? process.env.ADS_BING_DEVELOPER_TOKEN : undefined }).accounts();
  const saved = await db().update(adConnections).set({ metadata: { ...metadata, available: available.map(a => ({ ...a, label: a.name || a.id })), verifiedAt: new Date().toISOString() }, updatedAt: new Date() })
    .where(and(where, eq(adConnections.id,connection.id), eq(adConnections.encryptedRefreshToken, encryptedRefreshToken))).returning({ id: adConnections.id });
  if (!saved.length) throw new Error("microsoft_connection_changed");
  return available;
}

export async function verifyMicrosoftSelectedConnection(workspace: Workspace) {
  const connections = await db().select().from(adConnections).where(connectionWhere(workspace.orgId));
  const available=[];
  for(const connection of connections) {
    if(connection.status!=='active' || connection.metadata?.environment!=='production') continue;
    available.push(...await verifyMicrosoftConnection(workspace,"production",connection.id));
  }
  return available;
}
