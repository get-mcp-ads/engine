import type { Asset, LaunchPlan } from "./schema";
import type { Env } from "../types";
import type { z } from "zod";
import { ATTACHMENT_HELP, type attachmentSchema } from "./schema";
import { Buffer } from 'node:buffer';
import { isMp3Head, MP3_MAX_BYTES } from '../mp3';

export function bindAttachments(plan: LaunchPlan, files: z.infer<typeof attachmentSchema>[] = []): LaunchPlan {
  if (new Set(files.map(f => f.file_id)).size !== files.length) throw new Error("Attachment file IDs must be unique.");
  return { ...plan, assets: plan.assets.map(asset => {
    if (!asset.fileId) return asset;
    const file = files.find(f => f.file_id === asset.fileId);
    if (!file) throw new Error(`Missing host attachment for ${asset.name}. Pass the file in the top-level files field; a host without that field cannot send it. ${ATTACHMENT_HELP}`);
    if (file.mime_type && file.mime_type !== asset.mimeType) throw new Error(`Attachment MIME differs from the proposed asset ${asset.name}.`);
    const { fileId: _fileId, ...rest } = asset;
    return { ...rest, url: file.download_url };
  }) };
}

export function publicHttps(input: string): URL {
  const url = new URL(input);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.port || !host.includes(".") ||
      /(^|\.)(localhost|local|internal|test|invalid)$/.test(host) || /^[\d.]+$/.test(host) || host.includes(":"))
    throw new Error(`Media must use a public HTTPS hostname without credentials or a custom port. ${ATTACHMENT_HELP}`);
  return url;
}
const limits = (mime: string) => mime.startsWith("audio/") ? MP3_MAX_BYTES : (mime.startsWith("image/") ? 5 : 16) * 1024 * 1024;
export async function inspectAttachment(asset: Asset, env: Env): Promise<number> {
  if (!asset.url) return decodeAsset(asset).length;
  const hosts = (env.LAUNCHER_MEDIA_HOSTS ?? "files.oaiusercontent.com").split(",").map(h => h.trim().toLowerCase()).filter(Boolean);
  let url = publicHttps(asset.url);
  for (let hop = 0; hop < 4; hop++) {
    if (!hosts.some(h => url.hostname === h || url.hostname.endsWith("." + h))) throw new Error(`Media host ${url.hostname} is not configured for import. ${ATTACHMENT_HELP}`);
    const response = await fetch(url.href, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(20_000) });
    await response.body?.cancel();
    if ([301,302,303,307,308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) break;
      url = publicHttps(new URL(location,url).href); continue;
    }
    const size = Number(response.headers.get("content-length"));
    if (response.ok && Number.isSafeInteger(size) && size >= 12 && size <= limits(asset.mimeType)) return size;
    break;
  }
  throw new Error("This attachment cannot be sized safely for chat import. Use prepare_launcher_upload or an authorized Drive, SharePoint or Dropbox source; images up to 20 MB and videos up to 500 MB use those resumable paths.");
}
export function decodeAsset(asset: Asset): Uint8Array {
  const value = asset.bytesBase64 ?? "";
  if (!value || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error(`Invalid base64 media: ${asset.name}.`);
  const data = Buffer.from(value,'base64');
  if (!data.length || data.length > limits(asset.mimeType)) throw new Error(`Media size exceeds the supported limit: ${asset.name}.`);
  const head = data.subarray(0, 12).toString("latin1");
  const valid = asset.mimeType === "image/png" ? head.startsWith("\x89PNG\r\n\x1a\n") :
    asset.mimeType === "image/jpeg" ? data[0] === 0xff && data[1] === 0xd8 :
    asset.mimeType === "image/gif" ? /^GIF8[79]a/.test(head) :
    asset.mimeType === "image/webp" ? head.startsWith("RIFF") && head.slice(8) === "WEBP" :
    asset.mimeType === "video/webm" ? data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3 :
    asset.mimeType === "audio/mpeg" ? isMp3Head(data) :
    ["ftyp", "moov", "mdat", "wide"].includes(head.slice(4, 8));
  if (!valid) throw new Error(`Media bytes do not match ${asset.mimeType}: ${asset.name}.`);
  return data;
}
function base64(chunks: Uint8Array[]) {
  let binary = "";
  for (const chunk of chunks) for (let i = 0; i < chunk.length; i += 8192) binary += String.fromCharCode(...chunk.subarray(i, i + 8192));
  return btoa(binary);
}
export async function importAssets(plan: LaunchPlan, env: Env, received?:(asset:Asset,bytes:number)=>Promise<void>): Promise<LaunchPlan> {
  const hosts = (env.LAUNCHER_MEDIA_HOSTS ?? "files.oaiusercontent.com").split(",").map(h => h.trim().toLowerCase()).filter(Boolean);
  let total = 0;
  const assets: Asset[] = [];
  for (const input of plan.assets) {
    if (input.native) { assets.push(input); continue; }
    let asset = { ...input };
    if (asset.url) {
      let url = publicHttps(asset.url);
      let response: Response | undefined;
      for (let hop = 0; hop < 4; hop++) {
        if (!hosts.some(h => url.hostname === h || url.hostname.endsWith("." + h)))
          throw new Error(`Media host ${url.hostname} is not configured for import. Supply bytesBase64 or configure LAUNCHER_MEDIA_HOSTS for your attachment/storage host.`);
        response = await fetch(url.href, { redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { accept: asset.mimeType } });
        if (![301, 302, 303, 307, 308].includes(response.status)) break;
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location) throw new Error("Media redirect has no location.");
        url = publicHttps(new URL(location, url).href);
      }
      const contentType = response?.headers.get("content-type")?.split(";")[0].trim();
      if (!response?.ok || !response.body || contentType && ![asset.mimeType, "application/octet-stream"].includes(contentType)) {
        await response?.body?.cancel(); throw new Error(`Unable to import the actual ${asset.mimeType} bytes for ${asset.name}.`);
      }
      const limit = Math.min(limits(asset.mimeType), 24 * 1024 * 1024 - total);
      if (Number(response.headers.get("content-length")) > limit) { await response.body.cancel(); throw new Error("Media exceeds the import limit."); }
      const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
      try { while (true) {
        const part = await reader.read(); if (part.done) break;
        size += part.value.byteLength;
        if (size > limit) { await reader.cancel(); throw new Error("Media exceeds the import limit."); }
        chunks.push(part.value);
      } } finally { await reader.cancel().catch(()=>{});reader.releaseLock();await received?.(asset,size); }
      asset = { id: asset.id, name: asset.name, mimeType: asset.mimeType, bytesBase64: base64(chunks) };
    }
    total += decodeAsset(asset).byteLength;
    if (total > 24 * 1024 * 1024) throw new Error("A launch can contain at most 24 MiB of supplied media. Split larger batches.");
    assets.push(asset);
  }
  return { ...plan, assets };
}
export function mediaPreview(asset: Asset) {
  const size = asset.bytesBase64 ? Math.floor(asset.bytesBase64.length * 3 / 4) - (asset.bytesBase64.endsWith("==") ? 2 : asset.bytesBase64.endsWith("=") ? 1 : 0) : 0;
  return { id: asset.id, name: asset.name, mimeType: asset.mimeType, byteLength: asset.frozen?.byteLength ?? size, mediaId: asset.mediaId, native: asset.native, dimensions: asset.frozen?.dimensions??asset.nativeVerified, incomingBytes: asset.native ? 0 : undefined, sha256: asset.frozen?.sha256, expiresAt: asset.frozen?.expiresAt, reuse: true,
    previewUrl: asset.bytesBase64 && size <= 1_000_000 ? `data:${asset.mimeType};base64,${asset.bytesBase64}` : undefined };
}
