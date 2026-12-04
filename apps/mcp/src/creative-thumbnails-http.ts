import { grantedWorkspaceAccess, type WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { configFor, type ConnectionRecord } from "./credentials";
import {
  THUMBNAIL_MAX_TOKEN_LENGTH, THUMBNAIL_PATH, bareAccountId, openThumbnail, type ThumbnailGrant, type ThumbnailPlatform,
} from "./creative-thumbnails";
import type { Sql } from "./db";
import { workspaceConnection } from "./gateway";
import { allowedImageUrl, fetchBitmap } from "./image-relay";
import { costAdmission } from "./launcher/cost-control";
import { MediaError } from "./launcher/errors";
import { NO_REDIRECT } from "./redirects";
import type { Env } from "./types";

export const THUMBNAIL_MAX_BYTES = 75_000;
export const THUMBNAIL_SIZES = [480, 320] as const;
export const THUMBNAIL_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];
export const THUMBNAIL_HOSTS: Record<ThumbnailPlatform, readonly string[]> = { meta_ads: [".fbcdn.net"] };
const MAX_IMAGE_URL_LENGTH = 2048;
export const THUMBNAIL_TIMEOUTS = { graphMs: 5_000, imageMs: 5_000, totalMs: 15_000 };
const ADMISSION = { orgSeconds: 600, orgLimit: 600, globalSeconds: 60, globalLimit: 3_000, retryAfter: 60 };
const META_GRAPH = "https://graph.facebook.com/v26.0";

export const THUMBNAIL_RESPONSE_HEADERS = {
  "cache-control": "private, max-age=3600",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'",
  "cross-origin-resource-policy": "cross-origin",
  "access-control-allow-origin": "*",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
} as const;

const notFound = () => new Response(null, { status: 404, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const busy = () => new Response(null, { status: 429, headers: { "cache-control": "no-store", "retry-after": String(ADMISSION.retryAfter) } });

type Io = { fetcher: typeof fetch; deadline: number; now: () => number; trace?: string[] };
const note = (io: Io, step: string) => { if (io.trace && io.trace.length < 8) io.trace.push(step.slice(0, 80)); };
const left = (io: Io) => io.deadline - io.now();
const safeHost = (value: string) => { try { return new URL(value).hostname.slice(0, 60); } catch { return "invalid"; } };

export async function thumbnailRights(sql: Sql, grant: ThumbnailGrant): Promise<ConnectionRecord | null> {
  const rows = await sql`SELECT o.id FROM orgs o WHERE o.id = ${grant.orgId}::uuid LIMIT 1`;
  if (!rows.length) return null;
  const access = await grantedWorkspaceAccess(sql as unknown as WorkspaceSql, grant.orgId, grant.userId, [grant.workspaceId]);
  if (!access.length) return null;
  return workspaceConnection(sql, grant.orgId, grant.workspaceId, grant.platform, grant.accountId);
}

export async function admitThumbnail(sql: Sql, orgId: string): Promise<boolean> {
  try {
    await costAdmission(sql, [
      { key: "creative-thumbnail:global", seconds: ADMISSION.globalSeconds, units: 1, limit: ADMISSION.globalLimit },
      { key: `creative-thumbnail:${orgId}`, seconds: ADMISSION.orgSeconds, units: 1, limit: ADMISSION.orgLimit },
    ]);
    return true;
  } catch (error) {
    if (error instanceof MediaError) return false;
    throw error;
  }
}

export type ThumbnailSource = (grant: ThumbnailGrant, config: { accessToken?: string }, io: Io) => AsyncGenerator<URL>;

async function graph(path: string, params: Record<string, string>, token: string, io: Io): Promise<Record<string, unknown> | null> {
  const time = Math.min(THUMBNAIL_TIMEOUTS.graphMs, left(io));
  if (time <= 0) { note(io, "graph:no_time"); return null; }
  const url = new URL(`${META_GRAPH}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  try {
    const fetcher = io.fetcher;
    const response = await fetcher(url.href, { method: "GET", redirect: NO_REDIRECT, headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(time) });
    if (response.status !== 200) {
      const error = await response.json().then((b) => (b as { error?: { code?: unknown; error_subcode?: unknown } })?.error).catch(() => null);
      note(io, `graph:${response.status}:${String(error?.code ?? "")}/${String(error?.error_subcode ?? "")}`);
      return null;
    }
    const body = await response.json() as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body) || (body as Record<string, unknown>).error) { note(io, "graph:unreadable"); return null; }
    return body as Record<string, unknown>;
  } catch (error) {
    note(io, `graph:exception:${error instanceof Error ? error.name : "unknown"}`);
    return null;
  }
}

export const metaThumbnails: ThumbnailSource = async function* (grant, config, io) {
  const token = config.accessToken;
  if (!token) { note(io, "no_token"); return; }
  const ad = await graph(grant.adId, { fields: "account_id,creative{id}" }, token, io);
  if (!ad) return;
  if (bareAccountId(String(ad.account_id ?? "")) !== grant.accountId) { note(io, "ad_account_mismatch"); return; }
  const creative = ad.creative && typeof ad.creative === "object" ? (ad.creative as Record<string, unknown>).id : null;
  if (typeof creative !== "string" || !/^\d{1,30}$/.test(creative)) { note(io, "no_creative"); return; }
  for (const size of THUMBNAIL_SIZES) {
    const read = await graph(creative, { fields: "thumbnail_url", thumbnail_width: String(size), thumbnail_height: String(size) }, token, io);
    const url = allowedImageUrl(read?.thumbnail_url, THUMBNAIL_HOSTS[grant.platform], MAX_IMAGE_URL_LENGTH);
    if (url) yield url;
    else if (read) note(io, `thumbnail_url_refused:${typeof read.thumbnail_url === "string" ? safeHost(read.thumbnail_url) : "missing"}`);
  }
};

export const THUMBNAIL_SOURCES: Record<ThumbnailPlatform, ThumbnailSource> = { meta_ads: metaThumbnails };

export async function smallestThumbnail(grant: ThumbnailGrant, config: { accessToken?: string }, io: Io): Promise<{ type: string; body: Uint8Array } | null> {
  for await (const url of THUMBNAIL_SOURCES[grant.platform](grant, config, io)) {
    const time = Math.min(THUMBNAIL_TIMEOUTS.imageMs, left(io));
    if (time <= 0) return null;
    const image = await fetchBitmap(url, { fetcher: io.fetcher, timeoutMs: time, maxBytes: THUMBNAIL_MAX_BYTES, types: THUMBNAIL_TYPES, onRefuse: (reason) => note(io, `image:${reason}`) });
    if (image?.kind === "too_large") note(io, "image:too_large");
    if (image?.kind === "ok") return { type: image.type, body: image.body };
    if (image?.kind !== "too_large") return null;
  }
  return null;
}

export async function handleCreativeThumbnail(
  request: Request, url: URL, sql: Sql | null, env: Env,
  options: { fetcher?: typeof fetch; now?: () => number; rights?: typeof thumbnailRights; admit?: typeof admitThumbnail } = {},
): Promise<Response | null> {
  if (!url.pathname.startsWith(THUMBNAIL_PATH)) return null;
  if (request.method !== "GET" || url.search) return notFound();
  const now = options.now ?? Date.now;
  const started = now();
  const trace: string[] = [];
  const log = (outcome: string, bytes = 0) => console.log(JSON.stringify({ event: "creative_thumbnail", outcome, bytes, elapsedMs: now() - started, ...(trace.length ? { trace } : {}) }));
  try {
    const token = url.pathname.slice(THUMBNAIL_PATH.length);
    if (token.length > THUMBNAIL_MAX_TOKEN_LENGTH) return notFound();
    const grant = await openThumbnail(token, env, started);
    if (!grant) { log("token_refused"); return notFound(); }
    if (!sql) { log("no_database"); return notFound(); }
    if (!await (options.admit ?? admitThumbnail)(sql, grant.orgId)) { log("busy"); return busy(); }
    const connection = await (options.rights ?? thumbnailRights)(sql, grant);
    if (!connection) { log("refused"); return notFound(); }
    const config = await configFor(grant.platform, connection, env) as { accessToken?: string };
    const image = await smallestThumbnail(grant, config, { fetcher: options.fetcher ?? fetch.bind(globalThis), deadline: started + THUMBNAIL_TIMEOUTS.totalMs, now, trace });
    if (!image) { log("unavailable"); return notFound(); }
    log("ok", image.body.byteLength);
    return new Response(image.body, {
      status: 200,
      headers: { ...THUMBNAIL_RESPONSE_HEADERS, "content-type": image.type, "content-length": String(image.body.byteLength) },
    });
  } catch {
    log("error");
    return notFound();
  }
}
