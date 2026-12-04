import { NO_REDIRECT } from "./redirects";

export function allowedImageUrl(value: unknown, suffixes: readonly string[], maxLength: number): URL | null {
  if (typeof value !== "string" || !value || value.length > maxLength || /[\s\x00-\x1f\\]/.test(value)) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (/^https:\/\/[^/?#]*:\d*(?:[/?#]|$)/i.test(value)) return null;
  const host = url.hostname.toLowerCase();
  return suffixes.some((suffix) => host.endsWith(suffix) && host.length > suffix.length) ? url : null;
}

export function sniffedBitmap(bytes: Uint8Array): string | null {
  const at = (offset: number, text: string) => bytes.length >= offset + text.length && [...text].every((c, i) => bytes[offset + i] === c.charCodeAt(0));
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && at(1, "PNG\r\n") && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (at(0, "GIF87a") || at(0, "GIF89a")) return "image/gif";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (at(4, "ftyp") && (at(8, "avif") || at(8, "avis"))) return "image/avif";
  return null;
}

export type BitmapLimits = { fetcher?: typeof fetch; timeoutMs: number; maxBytes: number; types: readonly string[]; onRefuse?: (reason: string) => void };
export type FetchedBitmap = { kind: "ok"; type: string; body: Uint8Array } | { kind: "too_large" };

export async function fetchBitmap(url: URL, limits: BitmapLimits): Promise<FetchedBitmap | null> {
  const fetcher = limits.fetcher ?? fetch;
  const refuse = (reason: string) => { limits.onRefuse?.(reason); return null; };
  const signal = AbortSignal.timeout(limits.timeoutMs);
  const expired = new Promise<null>((resolve) => { signal.addEventListener("abort", () => resolve(null), { once: true }); });
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    const response = await Promise.race([
      fetcher(url.href, { method: "GET", redirect: NO_REDIRECT, signal, headers: { accept: limits.types.join(", ") } }),
      expired,
    ]);
    if (!response) return refuse("timeout");
    const drop = <T>(value: T) => { void response.body?.cancel().catch(() => {}); return value; };
    if (response.status !== 200) return drop(refuse(`status:${response.status}`));
    const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!limits.types.includes(type)) return drop(refuse(`type:${type || "none"}`));
    const declared = Number(response.headers.get("content-length") ?? "");
    if (Number.isFinite(declared) && declared > limits.maxBytes) return drop({ kind: "too_large" as const });
    if (!response.body) return refuse("no_body");

    reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const read = await Promise.race([reader.read(), expired]);
      if (!read) return refuse("timeout");
      if (read.done) break;
      size += read.value.byteLength;
      if (size > limits.maxBytes) return { kind: "too_large" };
      chunks.push(read.value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    return sniffedBitmap(body) === type ? { kind: "ok", type, body } : refuse("bytes_mismatch");
  } catch (error) {
    return refuse(`exception:${error instanceof Error ? error.name : "unknown"}`);
  } finally {
    if (reader) void reader.cancel().catch(() => {});
  }
}
