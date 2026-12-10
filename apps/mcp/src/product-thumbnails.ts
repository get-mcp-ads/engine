import { bareAccountId, thumbnailOrigin } from "./creative-thumbnails";
import { decryptToken, encryptToken } from "./crypto";
import type { Env } from "./types";

export const PRODUCT_THUMBNAIL_PATH = "/products/thumbnails/";
export const PRODUCT_THUMBNAIL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PRODUCT_THUMBNAIL_MAX_TOKEN_LENGTH = 1024;
const PURPOSE = "product-thumbnail";
const TOKEN = /^[A-Za-z0-9_.-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NATIVE_ID = /^\d{1,30}$/;

export type ProductThumbnailGrant = {
  orgId: string;
  workspaceId: string;
  userId: string;
  accountId: string;
  catalogId: string;
  productId: string;
  expires: number;
};

const usableKey = (env: Env): string | null =>
  env.TOKEN_ENCRYPTION_KEY && /^[a-f\d]{64}$/i.test(env.TOKEN_ENCRYPTION_KEY.trim()) ? env.TOKEN_ENCRYPTION_KEY : null;

function validGrant(value: Omit<ProductThumbnailGrant, "expires">): boolean {
  return UUID.test(value.orgId) && UUID.test(value.workspaceId) && UUID.test(value.userId)
    && NATIVE_ID.test(value.accountId) && NATIVE_ID.test(value.catalogId) && NATIVE_ID.test(value.productId);
}

export const productThumbnailOrigin = thumbnailOrigin;

export async function sealProductThumbnail(grant: Omit<ProductThumbnailGrant, "expires">, env: Env, now = Date.now()): Promise<string | null> {
  const key = usableKey(env);
  const scope = { ...grant, accountId: bareAccountId(grant.accountId) };
  if (!key || !validGrant(scope)) return null;
  const token = await encryptToken(JSON.stringify({
    p: PURPOSE, v: 1, o: scope.orgId, w: scope.workspaceId, u: scope.userId, a: scope.accountId, c: scope.catalogId, pr: scope.productId, e: now + PRODUCT_THUMBNAIL_TTL_MS,
  }), key);
  return token.length > PRODUCT_THUMBNAIL_MAX_TOKEN_LENGTH ? null : `${thumbnailOrigin(env)}${PRODUCT_THUMBNAIL_PATH}${token}`;
}

export async function openProductThumbnail(token: string, env: Env, now = Date.now()): Promise<ProductThumbnailGrant | null> {
  const key = usableKey(env);
  if (!key || !token || token.length > PRODUCT_THUMBNAIL_MAX_TOKEN_LENGTH || !TOKEN.test(token)) return null;
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(await decryptToken(token, key)) as Record<string, unknown>; } catch { return null; }
  if (!parsed || typeof parsed !== "object" || parsed.p !== PURPOSE || parsed.v !== 1) return null;
  if (typeof parsed.e !== "number" || !Number.isFinite(parsed.e) || parsed.e <= now) return null;
  if ((["o", "w", "u", "a", "c", "pr"] as const).some((f) => typeof parsed[f] !== "string")) return null;
  const grant = {
    orgId: parsed.o as string, workspaceId: parsed.w as string, userId: parsed.u as string,
    accountId: parsed.a as string, catalogId: parsed.c as string, productId: parsed.pr as string, expires: parsed.e,
  };
  return validGrant(grant) ? grant : null;
}
