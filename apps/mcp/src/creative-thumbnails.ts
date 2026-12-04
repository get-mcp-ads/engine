import { mcpIssuer } from "./urls";
import { decryptToken, encryptToken } from "./crypto";
import type { Env } from "./types";

export const THUMBNAIL_PATH = "/creatives/thumbnails/";
export const THUMBNAIL_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const THUMBNAIL_MAX_TOKEN_LENGTH = 1024;
export const THUMBNAIL_PLATFORMS = ["meta_ads"] as const;
export type ThumbnailPlatform = (typeof THUMBNAIL_PLATFORMS)[number];
const PURPOSE = "creative-thumbnail";
const TOKEN = /^[A-Za-z0-9_.-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NATIVE_ID = /^\d{1,30}$/;

export type ThumbnailGrant = {
  orgId: string;
  workspaceId: string;
  userId: string;
  platform: ThumbnailPlatform;
  accountId: string;
  adId: string;
  expires: number;
};

const usableKey = (env: Env): string | null =>
  env.TOKEN_ENCRYPTION_KEY && /^[a-f\d]{64}$/i.test(env.TOKEN_ENCRYPTION_KEY.trim()) ? env.TOKEN_ENCRYPTION_KEY : null;

export function thumbnailOrigin(env: Env): string {
  return mcpIssuer(env);
}

export const bareAccountId = (value: string) => value.replace(/^act_/, "");

function validGrant(value: Omit<ThumbnailGrant, "expires"> & { expires?: unknown }): boolean {
  return UUID.test(value.orgId) && UUID.test(value.workspaceId) && UUID.test(value.userId)
    && (THUMBNAIL_PLATFORMS as readonly string[]).includes(value.platform)
    && NATIVE_ID.test(value.accountId) && NATIVE_ID.test(value.adId);
}

export type ThumbnailSealer = (adId: string) => Promise<string | null>;

export async function sealThumbnail(grant: Omit<ThumbnailGrant, "expires">, env: Env, now = Date.now()): Promise<string | null> {
  const key = usableKey(env);
  const scope = { ...grant, accountId: bareAccountId(grant.accountId) };
  if (!key || !validGrant(scope)) return null;
  const token = await encryptToken(JSON.stringify({
    p: PURPOSE, v: 1, o: scope.orgId, w: scope.workspaceId, u: scope.userId, s: scope.platform, a: scope.accountId, ad: scope.adId, e: now + THUMBNAIL_LINK_TTL_MS,
  }), key);
  return token.length > THUMBNAIL_MAX_TOKEN_LENGTH ? null : `${thumbnailOrigin(env)}${THUMBNAIL_PATH}${token}`;
}

export async function openThumbnail(token: string, env: Env, now = Date.now()): Promise<ThumbnailGrant | null> {
  const key = usableKey(env);
  if (!key || !token || token.length > THUMBNAIL_MAX_TOKEN_LENGTH || !TOKEN.test(token)) return null;
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(await decryptToken(token, key)) as Record<string, unknown>; } catch { return null; }
  if (!parsed || typeof parsed !== "object" || parsed.p !== PURPOSE || parsed.v !== 1) return null;
  if (typeof parsed.e !== "number" || !Number.isFinite(parsed.e) || parsed.e <= now) return null;
  const fields = ["o", "w", "u", "s", "a", "ad"] as const;
  if (fields.some((f) => typeof parsed[f] !== "string")) return null;
  const grant = {
    orgId: parsed.o as string, workspaceId: parsed.w as string, userId: parsed.u as string,
    platform: parsed.s as ThumbnailPlatform, accountId: parsed.a as string, adId: parsed.ad as string, expires: parsed.e,
  };
  return validGrant(grant) ? grant : null;
}
