import { recordAudit } from "@get-mcp-ads/db/audit";
import { decryptToken, encryptToken } from "@get-mcp-ads/db/crypto";
import { ShopifyClient, shopifyMissingScopes, shopifyShopDomain, type ShopifyTokens } from "@get-mcp-ads/db/shopify";
import { oauthRedirectUri } from "@/lib/app-url";
import { autoSelectSingleAccount, saveConnection } from "@/lib/connections";
import { ROUND_TRIP_COOKIE_PATH } from "@/lib/oauth/round-trip-cookies";
import { sourceScope } from "@/lib/source-owner";
import type { Workspace } from "@/lib/workspace";
import { workspaceSql } from "@/lib/workspace-db";

export const SHOPIFY_STATE_COOKIE = "gma_shopify_state";
export const SHOPIFY_GRANT_COOKIE = "gma_shopify_grant";
const STATE_SECONDS = 10 * 60;
const GRANT_SECONDS = 30 * 60;
export const SHOPIFY_LINK_MAX_AGE_SECONDS = 15 * 60;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function shopifyApp(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.ADS_SHOPIFY_CLIENT_ID, clientSecret = process.env.ADS_SHOPIFY_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export const shopifyRedirectUri = () => oauthRedirectUri("shopify");

function key(): string {
  const value = process.env.TOKEN_ENCRYPTION_KEY;
  if (!value) throw new Error("TOKEN_ENCRYPTION_KEY is missing");
  return value;
}

const cookieOptions = (maxAge: number) =>
  ({ httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: ROUND_TRIP_COOKIE_PATH, maxAge });
export const clearedShopifyCookie = (name: string) => ({ name, value: "", options: cookieOptions(0) });

function seal(purpose: string, payload: Record<string, unknown>, seconds: number, now: number): string {
  return encryptToken(JSON.stringify({ v: 1, purpose, ...payload, exp: now + seconds * 1000 }), key());
}

function unseal(purpose: string, value: string | undefined, now: number): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(decryptToken(value, key())) as Record<string, unknown>;
    return parsed.v === 1 && parsed.purpose === purpose && typeof parsed.exp === "number" && parsed.exp > now ? parsed : null;
  } catch {
    return null;
  }
}

export type ShopifyRoundTrip = { shop: string; state: string; orgId?: string };

export function shopifyStateCookie(trip: ShopifyRoundTrip, now = Date.now()) {
  return { name: SHOPIFY_STATE_COOKIE, value: seal("shopify-state", trip, STATE_SECONDS, now), options: cookieOptions(STATE_SECONDS) };
}

export function readShopifyState(value: string | undefined, now = Date.now()): ShopifyRoundTrip | null {
  const parsed = unseal("shopify-state", value, now);
  const shop = shopifyShopDomain(parsed?.shop);
  if (!parsed || !shop || typeof parsed.state !== "string" || parsed.state.length < 32) return null;
  return { shop, state: parsed.state, ...(typeof parsed.orgId === "string" && uuid.test(parsed.orgId) ? { orgId: parsed.orgId } : {}) };
}

export type ShopifyGrant = { shop: string; name: string; tokens: ShopifyTokens };

export function shopifyGrantCookie(grant: ShopifyGrant, now = Date.now()) {
  return { name: SHOPIFY_GRANT_COOKIE, value: seal("shopify-grant", grant, GRANT_SECONDS, now), options: cookieOptions(GRANT_SECONDS) };
}

export function readShopifyGrant(value: string | undefined, now = Date.now()): ShopifyGrant | null {
  const parsed = unseal("shopify-grant", value, now);
  const shop = shopifyShopDomain(parsed?.shop);
  const tokens = parsed?.tokens as Partial<ShopifyTokens> | undefined;
  if (!parsed || !shop || !tokens || typeof tokens.accessToken !== "string" || typeof tokens.refreshToken !== "string"
    || typeof tokens.expiresAt !== "string" || typeof tokens.scope !== "string") return null;
  return { shop, name: typeof parsed.name === "string" && parsed.name ? parsed.name : shop,
    tokens: { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt, refreshExpiresAt: typeof tokens.refreshExpiresAt === "string" ? tokens.refreshExpiresAt : null, scope: tokens.scope } };
}

export type ShopifyRow = { id: string; org_id: string; status: string; created_by: string | null; scope: string | null };

export function shopifyRows(shop: string): Promise<ShopifyRow[]> {
  return workspaceSql<ShopifyRow>`SELECT id, org_id::text AS org_id, status::text AS status, created_by::text AS created_by, metadata->>'scope' AS scope
    FROM ad_connections WHERE platform = 'shopify' AND metadata->>'shop' = ${shop}
    ORDER BY (status = 'active') DESC, updated_at DESC, id`;
}

export async function shopifyStoreName(shop: string, accessToken: string, fetcher: typeof fetch = fetch): Promise<string> {
  try {
    const { data } = await new ShopifyClient(shop, accessToken, { fetch: fetcher }).graphql<{ shop: { name: string } }>("query ShopName { shop { name } }", {});
    return data.shop.name.trim().slice(0, 120) || shop;
  } catch {
    return shop;
  }
}

async function replaceTokens(rowId: string, grant: ShopifyGrant): Promise<boolean> {
  const rows = await workspaceSql<{ id: string }>`UPDATE ad_connections SET
      encrypted_access_token = ${encryptToken(grant.tokens.accessToken, key())}, encrypted_refresh_token = ${encryptToken(grant.tokens.refreshToken, key())},
      status = 'active', updated_at = now(),
      metadata = (coalesce(metadata, '{}'::jsonb) - 'shopifyLease' - 'shopifyLeaseUntil' - 'expiredReason') || jsonb_build_object(
        'scope', ${grant.tokens.scope}::text, 'expiresAt', ${grant.tokens.expiresAt}::text, 'refreshExpiresAt', ${grant.tokens.refreshExpiresAt}::text,
        'hasRefreshToken', true, 'connectedAt', ${new Date().toISOString()}::text)
    WHERE id = ${rowId}::uuid AND platform = 'shopify' AND metadata->>'shop' = ${grant.shop} RETURNING id`;
  return rows.length > 0;
}

export type ShopifyOutcome =
  | { kind: "connected"; ticked: boolean; again?: boolean }
  | { kind: "elsewhere" }
  | { kind: "scopes_missing" }
  | { kind: "forbidden" };

export async function keepShopifyStoreConnected(grant: ShopifyGrant): Promise<string | null> {
  const [active] = (await shopifyRows(grant.shop)).filter((row) => row.status === "active");
  if (!active) return null;
  return (await replaceTokens(active.id, grant)) ? active.org_id : null;
}

export async function attachShopifyStore(workspace: Workspace, grant: ShopifyGrant): Promise<ShopifyOutcome> {
  const scope = sourceScope(workspace);
  if (!scope) return { kind: "forbidden" };
  if (shopifyMissingScopes(grant.tokens.scope).length) return { kind: "scopes_missing" };
  const owner = scope.all ? undefined : scope.userId;

  const previous = (await shopifyRows(grant.shop)).find((row) => row.org_id === workspace.orgId);
  let ticked = false;
  if (previous) {
    if (!(await replaceTokens(previous.id, grant))) throw new Error("The Shopify connection changed during the round trip.");
  } else {
    const available = [{ id: grant.shop, label: grant.name, detail: grant.shop }];
    const expiresIn = Math.max(1, Math.round((Date.parse(grant.tokens.expiresAt) - Date.now()) / 1000));
    const savedId = await saveConnection(workspace.orgId, "shopify",
      { accessToken: grant.tokens.accessToken, refreshToken: grant.tokens.refreshToken, expiresIn, scope: grant.tokens.scope, raw: { shop: grant.shop, refreshExpiresAt: grant.tokens.refreshExpiresAt } },
      available, undefined, grant.name, { userId: workspace.userId, scoped: Boolean(owner) });
    try {
      ticked = owner ? false : (await autoSelectSingleAccount(workspace.orgId, "shopify", available, savedId)) !== null;
    } catch (error) {
      console.warn("[oauth:shopify] the store could not be ticked automatically", error);
    }
  }
  await recordAudit(workspaceSql, { orgId: workspace.orgId, userId: workspace.userId, action: "platform.connected", platform: "shopify" });
  return { kind: "connected", ticked, again: Boolean(previous) };
}

export async function shopifyStoreToReconnect(orgId: string, connectionId: string | null, owner?: string): Promise<string | null> {
  if (connectionId && !uuid.test(connectionId)) return null;
  const rows = await workspaceSql<{ shop: string | null }>`SELECT metadata->>'shop' AS shop FROM ad_connections
    WHERE org_id = ${orgId}::uuid AND platform = 'shopify' AND (${connectionId}::uuid IS NULL OR id = ${connectionId}::uuid)
      AND (${owner ?? null}::uuid IS NULL OR created_by = ${owner ?? null}::uuid)
    ORDER BY (status = 'active'), updated_at DESC, id LIMIT 1`;
  return shopifyShopDomain(rows[0]?.shop);
}
