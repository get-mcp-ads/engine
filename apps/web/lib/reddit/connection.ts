import { decryptToken, encryptToken } from "@get-mcp-ads/db/crypto";
import { adConnections } from "@get-mcp-ads/db/schema";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import type { Workspace } from "@/lib/workspace";
import { requireRedditConnectionAccess, canSelectReddit } from "./access";
import { listRedditAccounts, refreshRedditToken } from "./client";

export async function verifyRedditConnection(workspace: Workspace, connectionId?:string) {
  requireRedditConnectionAccess(workspace);
  const where = and(eq(adConnections.orgId, workspace.orgId), eq(adConnections.platform, "reddit_ads"),connectionId?eq(adConnections.id,connectionId):undefined);
  const [connection] = await db().select().from(adConnections).where(where).limit(1);
  const key = process.env.TOKEN_ENCRYPTION_KEY;
  if (!key || !connection?.encryptedRefreshToken) throw new Error("reddit_reconnect_required");
  const tokens = await refreshRedditToken(decryptToken(connection.encryptedRefreshToken, key));
  const encryptedRefreshToken = encryptToken(tokens.refreshToken!, key);
  const metadata = {
    ...connection.metadata,
    scope: tokens.scope ?? connection.metadata?.scope ?? null,
    expiresAt: new Date(Date.now() + tokens.expiresIn! * 1000).toISOString(),
    hasRefreshToken: true,
    refreshedAt: new Date().toISOString(),
  };
  const selected = canSelectReddit(workspace) && connection.status === "active";
  const updated = await db().update(adConnections).set({
    encryptedAccessToken: encryptToken(tokens.accessToken, key), encryptedRefreshToken,
    metadata, status: canSelectReddit(workspace) ? "active" : "pending", accountIds: selected ? connection.accountIds : [], updatedAt: new Date(),
  }).where(and(where,eq(adConnections.id,connection.id), eq(adConnections.encryptedRefreshToken, connection.encryptedRefreshToken)))
    .returning({ id: adConnections.id });
  if (!updated.length) throw new Error("reddit_connection_changed");

  const available = await listRedditAccounts(tokens.accessToken);
  const saved = await db().update(adConnections).set({
    metadata: { ...metadata, available, verifiedAt: new Date().toISOString() }, updatedAt: new Date(),
  }).where(and(where,eq(adConnections.id,connection.id), eq(adConnections.encryptedRefreshToken, encryptedRefreshToken)))
    .returning({ id: adConnections.id });
  if (!saved.length) throw new Error("reddit_connection_changed");
  return available;
}

export async function verifyAllRedditConnections(workspace: Workspace) {
  const rows=await db().select({id:adConnections.id}).from(adConnections).where(and(eq(adConnections.orgId,workspace.orgId),eq(adConnections.platform,"reddit_ads"),eq(adConnections.status,"active")));
  const available=[];
  for(const row of rows) available.push(...await verifyRedditConnection(workspace,row.id));
  return available;
}
