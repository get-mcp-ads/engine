import { grantedWorkspaceAccess, type WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { configFor, type ConnectionRecord } from "./credentials";
import type { Sql } from "./db";
import { workspaceConnection } from "./gateway";
import { fetchBitmap } from "./image-relay";
import { costAdmission } from "./launcher/cost-control";
import { MediaError } from "./launcher/errors";
import { PRODUCT_THUMBNAIL_PATH, openProductThumbnail, type ProductThumbnailGrant } from "./product-thumbnails";
import { NO_REDIRECT } from "./redirects";
import type { Env } from "./types";

export const PRODUCT_THUMBNAIL_MAX_BYTES = 1_000_000;
export const PRODUCT_THUMBNAIL_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];
export const PRODUCT_THUMBNAIL_TIMEOUTS = { graphMs: 5_000, imageMs: 8_000, totalMs: 15_000 };
const ADMISSION = { orgSeconds: 600, orgLimit: 1_200, globalSeconds: 60, globalLimit: 3_000, retryAfter: 60 };
const META_GRAPH = "https://graph.facebook.com/v26.0";
const MAX_IMAGE_URL_LENGTH = 2048;

const PRIVATE_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.home\.arpa|.*\.lan|metadata\.google\.internal)$/i;

export function publicImageUrl(value: unknown): URL | null {
  if (typeof value !== "string" || !value || value.length > MAX_IMAGE_URL_LENGTH || /[\s\x00-\x1f\\]/.test(value)) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.port || /^https?:\/\/[^/?#]*:\d*(?:[/?#]|$)/i.test(value)) return null;
  const host = url.hostname.toLowerCase();
  if (host.endsWith(".") || !host.includes(".") || host.startsWith("[") || /^[\d.]+$/.test(host) || PRIVATE_HOST.test(host)) return null;
  url.protocol = "https:";
  return url;
}

export const PRODUCT_THUMBNAIL_HEADERS = {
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

type Io = { fetcher: typeof fetch; deadline: number; now: () => number; trace: string[] };
const note = (io: Io, step: string) => { if (io.trace.length < 8) io.trace.push(step.slice(0, 80)); };
const left = (io: Io) => io.deadline - io.now();
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});

export async function productThumbnailRights(sql: Sql, grant: ProductThumbnailGrant): Promise<ConnectionRecord | null> {
  const access = await grantedWorkspaceAccess(sql as unknown as WorkspaceSql, grant.orgId, grant.userId, [grant.workspaceId]);
  if (!access.length) return null;
  return workspaceConnection(sql, grant.orgId, grant.workspaceId, "meta_ads", grant.accountId);
}

export async function admitProductThumbnail(sql: Sql, orgId: string): Promise<boolean> {
  try {
    await costAdmission(sql, [
      { key: "product-thumbnail:global", seconds: ADMISSION.globalSeconds, units: 1, limit: ADMISSION.globalLimit },
      { key: `product-thumbnail:${orgId}`, seconds: ADMISSION.orgSeconds, units: 1, limit: ADMISSION.orgLimit },
    ]);
    return true;
  } catch (error) {
    if (error instanceof MediaError) return false;
    throw error;
  }
}

async function graph(path: string, params: Record<string, string>, token: string, io: Io): Promise<Record<string, unknown> | null> {
  const time = Math.min(PRODUCT_THUMBNAIL_TIMEOUTS.graphMs, left(io));
  if (time <= 0) { note(io, "graph:no_time"); return null; }
  const url = new URL(`${META_GRAPH}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  try {
    const fetcher = io.fetcher;
    const response = await fetcher(url.href, { method: "GET", redirect: NO_REDIRECT, headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(time) });
    if (response.status !== 200) {
      const error = await response.json().then((b) => rec(rec(b).error)).catch(() => ({} as Record<string, unknown>));
      note(io, `graph:${response.status}:${String(error.code ?? "")}/${String(error.error_subcode ?? "")}`);
      return null;
    }
    const body = rec(await response.json());
    if (body.error) { note(io, "graph:unreadable"); return null; }
    return body;
  } catch (error) {
    note(io, `graph:exception:${error instanceof Error ? error.name : "unknown"}`);
    return null;
  }
}

async function sharedWith(business: string, catalogId: string, token: string, io: Io): Promise<boolean> {
  let after: string | undefined;
  for (let page = 0; page < 5; page++) {
    const list = await graph(`${business}/client_product_catalogs`, { fields: "id", limit: "100", ...(after ? { after } : {}) }, token, io);
    if (!list) return false;
    if (Array.isArray(list.data) && list.data.some((c) => String(rec(c).id) === catalogId)) return true;
    const next = rec(rec(list.paging).cursors).after;
    if (!rec(list.paging).next || typeof next !== "string" || next === after) return false;
    after = next;
  }
  return false;
}

export async function productImageUrl(grant: ProductThumbnailGrant, config: { accessToken?: string }, io: Io): Promise<URL | null> {
  const token = config.accessToken;
  if (!token) { note(io, "no_token"); return null; }
  const [product, account] = await Promise.all([
    graph(grant.productId, { fields: "image_url,product_catalog{id,business{id}}" }, token, io),
    graph(`act_${grant.accountId}`, { fields: "business{id}" }, token, io),
  ]);
  if (!product || !account) return null;
  const catalog = rec(product.product_catalog);
  if (String(catalog.id ?? "") !== grant.catalogId) { note(io, "catalog_mismatch"); return null; }
  const business = String(rec(account.business).id ?? "");
  if (!business) { note(io, "no_business"); return null; }
  if (String(rec(catalog.business).id ?? "") !== business && !await sharedWith(business, grant.catalogId, token, io)) { note(io, "catalog_not_accessible"); return null; }
  const url = publicImageUrl(product.image_url);
  if (!url) note(io, "image_url_refused");
  return url;
}

export async function handleProductThumbnail(
  request: Request, url: URL, sql: Sql | null, env: Env,
  options: { fetcher?: typeof fetch; now?: () => number; rights?: typeof productThumbnailRights; admit?: typeof admitProductThumbnail } = {},
): Promise<Response | null> {
  if (!url.pathname.startsWith(PRODUCT_THUMBNAIL_PATH)) return null;
  if (request.method !== "GET" || url.search) return notFound();
  const now = options.now ?? Date.now;
  const started = now();
  const trace: string[] = [];
  const log = (outcome: string, bytes = 0) => console.log(JSON.stringify({ event: "product_thumbnail", outcome, bytes, elapsedMs: now() - started, ...(trace.length ? { trace } : {}) }));
  try {
    const grant = await openProductThumbnail(url.pathname.slice(PRODUCT_THUMBNAIL_PATH.length), env, started);
    if (!grant) { log("token_refused"); return notFound(); }
    if (!sql) { log("no_database"); return notFound(); }
    if (!await (options.admit ?? admitProductThumbnail)(sql, grant.orgId)) { log("busy"); return busy(); }
    const connection = await (options.rights ?? productThumbnailRights)(sql, grant);
    if (!connection) { log("refused"); return notFound(); }
    const config = await configFor("meta_ads", connection, env) as { accessToken?: string };
    const io: Io = { fetcher: options.fetcher ?? fetch.bind(globalThis), deadline: started + PRODUCT_THUMBNAIL_TIMEOUTS.totalMs, now, trace };
    const source = await productImageUrl(grant, config, io);
    if (!source) { log("unavailable"); return notFound(); }
    const time = Math.min(PRODUCT_THUMBNAIL_TIMEOUTS.imageMs, left(io));
    const image = time > 0 ? await fetchBitmap(source, { fetcher: io.fetcher, timeoutMs: time, maxBytes: PRODUCT_THUMBNAIL_MAX_BYTES, types: PRODUCT_THUMBNAIL_TYPES, onRefuse: (reason) => note(io, `image:${reason}`) }) : null;
    if (image?.kind !== "ok") { if (image?.kind === "too_large") note(io, "image:too_large"); log("unavailable"); return notFound(); }
    log("ok", image.body.byteLength);
    return new Response(image.body, { status: 200, headers: { ...PRODUCT_THUMBNAIL_HEADERS, "content-type": image.type, "content-length": String(image.body.byteLength) } });
  } catch {
    log("error");
    return notFound();
  }
}
