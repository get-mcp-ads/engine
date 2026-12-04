import { mcpOrigin } from "../urls";
import { launcherOwner } from './access';
import { decryptToken, encryptToken } from "../crypto";
import type { Sql } from "../db";
import type { BoundAccount, Env } from "../types";
import type { Launch } from "./schema";
import { mediaRecord } from "./media-store";
import { parseByteRange } from "./storage";
import { decodeAsset } from "./media";
import { launchStore } from "./store";
import { admitPreview } from './cost-control';
import { MediaError } from './errors';

const path = "/launcher-media/";
export async function launchMediaLinks(launch: Launch, owner: BoundAccount, env: Env) {
  if (!env.TOKEN_ENCRYPTION_KEY || !/^[a-f\d]{64}$/i.test(env.TOKEN_ENCRYPTION_KEY)) return [];
  const origin = mcpOrigin(env);
  return Promise.all(launch.plan.assets.filter(a=>!a.native).map(async asset => {
    const token = await encryptToken(JSON.stringify({ purpose: "launcher-media", id: launch.id, revision: launch.revision, assetId: asset.id, orgId: owner.orgId, workspaceId: owner.workspaceId??owner.orgId, clerkUserId: owner.clerkUserId, expires: Date.now() + 10 * 60_000 }), env.TOKEN_ENCRYPTION_KEY!);
    return { id: asset.id, url: origin + path + token };
  }));
}
export async function handleLaunchMedia(request: Request, url: URL, sql: Sql | null, env: Env): Promise<Response | null> {
  if (!url.pathname.startsWith(path)) return null;
  const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow, noarchive", "access-control-allow-origin": "*" };
  if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405, headers });
  try {
    const [encoded, fileName, ...extra] = url.pathname.slice(path.length).split("/");
    if (!sql || !env.TOKEN_ENCRYPTION_KEY || encoded.length > 4000 || extra.length) throw new Error("Unavailable");
    const token = JSON.parse(await decryptToken(encoded, env.TOKEN_ENCRYPTION_KEY));
    if (token.purpose !== "launcher-media" || !Number.isFinite(token.expires) || token.expires < Date.now()) throw new Error("Expired");
    if (fileName !== undefined && !(typeof token.assetId === "string" && new RegExp(`^${token.assetId}\\.[a-z0-9]{2,5}$`).test(fileName))) throw new Error("Unavailable");
    const owner=await launcherOwner(sql,{orgId:token.orgId,clerkUserId:token.clerkUserId,workspaceId:token.workspaceId??token.orgId});
    const launch = await launchStore(sql, owner).read(token.id);
    if (launch.revision !== token.revision) throw new Error("Stale");
    const asset = launch.plan.assets.find(a => a.id === token.assetId); if (!asset) throw new Error("Unavailable");
    if (asset.mediaId) {
      const record = await mediaRecord(sql, owner, asset.mediaId);
      if (record.state !== "ready" || Date.parse(record.expires_at) <= Date.now() || record.sha256 !== asset.frozen?.sha256 || !record.object_key || !env.LAUNCHER_MEDIA) throw new Error("Expired");
      let range;
      try { range = parseByteRange(request.headers.get("range"),record.byte_length); }
      catch { return new Response(null,{status:416,headers:{...headers,"content-range":`bytes */${record.byte_length}`}}); }
      await admitPreview(sql,owner,request.method==='HEAD'?0:range?.length??record.byte_length);
      const object = request.method === "HEAD" ? await env.LAUNCHER_MEDIA.head(record.object_key) : await env.LAUNCHER_MEDIA.get(record.object_key, range ? {range} : undefined);
      if (!object) throw new Error("Unavailable");
      return new Response(request.method === "HEAD" ? null : (object as R2ObjectBody).body, {status:range ? 206 : 200,headers:{...headers,"content-type":record.mime_type,"accept-ranges":"bytes","content-length":String(range?.length ?? record.byte_length),...(range ? {"content-range":`bytes ${range.offset}-${range.offset+range.length-1}/${record.byte_length}`} : {})}});
    }
    const bytes = decodeAsset(asset), size = bytes.length;
    await admitPreview(sql,owner,request.method==='HEAD'?0:size);
    const mediaHeaders = { ...headers, "content-type": asset.mimeType, "accept-ranges": "bytes" };
    const range = request.headers.get("range");
    if (range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(range);
      const start = Number(match?.[1]), end = match?.[2] ? Number(match[2]) : size - 1;
      if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size || end >= size)
        return new Response(null, { status: 416, headers: { ...mediaHeaders, "content-range": `bytes */${size}` } });
      return new Response(request.method === "HEAD" ? null : bytes.slice(start, end + 1), { status: 206, headers: { ...mediaHeaders, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) } });
    }
    return new Response(request.method === "HEAD" ? null : bytes, { headers: { ...mediaHeaders, "content-length": String(size) } });
  } catch(error) { return new Response(null, { status: error instanceof MediaError&&error.code==='MEDIA_CAPACITY_PENDING'?429:404, headers: {...headers,...(error instanceof MediaError&&error.retryAfter?{'retry-after':String(error.retryAfter)}:{})} }); }
}
