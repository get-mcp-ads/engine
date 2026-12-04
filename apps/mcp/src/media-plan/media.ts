import type { PlanDocument } from "./document";

type Call = (name: string, args: Record<string, unknown>) => Promise<{ structuredContent?: Record<string, any>; isError?: boolean; content?: { type: string; text?: string }[] }>;
type Creative = PlanDocument["creatives"][number];
type CreativeFile = NonNullable<Creative["files"]>[number];
export type MediaFileState = "copying" | "ready" | "failed" | "picker_required" | "connect_required" | "unreadable" | "not_found";
export type PlanMedia = {
  state: "none" | "copying" | "ready" | "attention";
  total: number; ready: number; copying: number; failed: number; needsAction: number;
  expiresAt: string | null;
  files: { creativeId: string; creative: string; name: string | null; provider: string | null; link: string; state: MediaFileState; reason?: string; connectUrl?: string }[];
};
const MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "video/quicktime"]);
const COPYING = new Set(["queued", "importing", "uploading"]);
const linkOf = (c: Creative) => c.source.kind === "link" ? c.source : null;
const unbound = (c: Creative) => !!linkOf(c) && !(c.files ?? []).some(f => (f.role ?? "main") === "main");

async function uuidFrom(seed: string) {
  const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed)))].map(b => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
type Mark = { importId?: string; issue?: { status: Exclude<MediaFileState, "copying" | "ready" | "failed">; reason: string } };
const WAIT_MS = 2500;
type Wait = ((ms: number) => Promise<void>) | null;
async function copyLink(call: Call, link: string, day: string, wait: Wait): Promise<Mark> {
  for (let attempt = 0; ; attempt++) {
    let mark: Mark, retry = false;
    try {
      const r = await call("import_launcher_media_from_link", { requestId: await uuidFrom(`media-plan:${day}:${link}`), links: [link] });
      const sc = r.structuredContent ?? {}, blocked = (sc.blocked ?? [])[0] as { status?: string; code?: string; reason?: string } | undefined;
      retry = sc.error?.code === "SOURCE_RETRY" || blocked?.code === "SOURCE_RETRY";
      if (r.isError) mark = { issue: { status: "unreadable", reason: String(sc.error?.message ?? r.content?.[0]?.text ?? "The link could not be read.").slice(0, 300) } };
      else if (sc.import?.id) mark = { importId: String(sc.import.id) };
      else if (blocked) mark = { issue: { status: blocked.status === "picker_required" || blocked.status === "connect_required" ? blocked.status : "unreadable", reason: String(blocked.reason ?? "").slice(0, 300) } };
      else mark = { issue: { status: "not_found", reason: "No image or video at this link." } };
    } catch (e) { mark = { issue: { status: "unreadable", reason: String((e as Error)?.message ?? e).slice(0, 300) } }; }
    if (!retry || !wait || attempt >= 2) return mark;
    await wait(WAIT_MS * (attempt + 1));
  }
}
async function copyLinks(call: Call, links: string[], day: string, wait: Wait) {
  const marks = new Map<string, Mark>(), bySource = new Map<string, string[]>();
  for (const l of links) bySource.set(provider(l) ?? l, [...(bySource.get(provider(l) ?? l) ?? []), l]);
  await Promise.all([...bySource.values()].map(async ls => { for (const l of ls) marks.set(l, await copyLink(call, l, day, wait)); }));
  return marks;
}
const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);

export async function startPlanMedia(call: Call, doc: PlanDocument, day = today(), wait: Wait = pause) {
  const links = [...new Set(doc.creatives.filter(c => unbound(c) && !linkOf(c)!.importId).map(c => linkOf(c)!.url))];
  const marks = await copyLinks(call, links, day, wait);
  for (const c of doc.creatives) { const m = unbound(c) && !linkOf(c)!.importId ? marks.get(linkOf(c)!.url) : undefined; if (m) Object.assign(c.source, m); }
  return doc;
}

export async function withPlanMedia(call: Call, doc: PlanDocument, day = today(), wait: Wait = null): Promise<PlanMedia> {
  const lots = new Map<string, Promise<any>>();
  const lot = (id: string) => { if (!lots.has(id)) lots.set(id, call("get_launcher_media_import", { id }).then(r => r.isError ? null : r.structuredContent ?? null, () => null)); return lots.get(id)!; };
  const stale = async (c: Creative) => { const id = linkOf(c)!.importId; if (!id) return true; const v = await lot(id); return !v || ((v.files ?? []) as { state: string }[]).some(f => f.state === "purged" || f.state === "purging"); };
  const again: Creative[] = [];
  for (const c of doc.creatives) if (unbound(c) && await stale(c)) again.push(c);
  if (again.length) {
    const marks = await copyLinks(call, [...new Set(again.map(c => linkOf(c)!.url))], day, wait);
    for (const c of again) { const m = marks.get(linkOf(c)!.url)!; const src = linkOf(c)!; delete src.importId; delete src.issue; Object.assign(src, m); }
  }
  const files: PlanMedia["files"] = [];
  let expiresAt: string | null = null;
  for (const c of doc.creatives) {
    const link = linkOf(c);
    if (!link || !unbound(c)) continue;
    const base = { creativeId: c.id, creative: c.name, link: link.url, provider: provider(link.url) };
    if (!link.importId) { files.push({ ...base, name: null, state: link.issue?.status ?? "copying", ...(link.issue ? { reason: link.issue.reason } : {}) }); continue; }
    const view = await lot(link.importId);
    const rows = (view?.files ?? []) as { id: string; name: string; mime_type: string; byte_length: number; state: string; error?: string | null; expires_at?: string }[];
    if (!view) { files.push({ ...base, name: null, state: "failed", reason: "This copy belongs to a teammate or no longer exists: import the plan again to copy its files." }); continue; }
    if (!rows.length) { files.push({ ...base, name: null, state: "copying" }); continue; }
    const usable = rows.filter(f => MIME.has(f.mime_type));
    for (const f of rows) {
      const state: MediaFileState = f.state === "ready" ? (MIME.has(f.mime_type) ? "ready" : "failed") : COPYING.has(f.state) ? "copying" : "failed";
      files.push({ ...base, name: f.name, state, ...(state === "failed" ? { reason: f.state === "ready" ? `${f.mime_type} is not an image or video the platforms take.` : f.state === "purged" ? "The copy has expired: import the plan again to copy it anew." : String(f.error ?? "The copy failed.").slice(0, 300) } : {}) });
      if (f.state === "ready" && f.expires_at && (!expiresAt || f.expires_at < expiresAt)) expiresAt = f.expires_at;
    }
    if (!usable.length || usable.some(f => f.state !== "ready")) continue;
    c.files = usable.map((f): CreativeFile => ({ role: "main", kind: f.mime_type.startsWith("video/") ? "video" : "image", mimeType: f.mime_type as CreativeFile["mimeType"], name: f.name, mediaId: f.id, ...(usable.length === 1 && c.ratios.length === 1 ? { ratio: c.ratios[0] } : nameRatio(f.name, c.ratios) ? { ratio: nameRatio(f.name, c.ratios)! } : {}), ...(f.byte_length > 0 ? { byteLength: Number(f.byte_length) } : {}) }));
    if (c.status === "missing" || c.status === "linked") c.status = "ready";
  }
  for (const c of doc.creatives) {
    if (!c.coverCreativeId || (c.files ?? []).some(f => f.role === "cover") || !(c.files ?? []).some(f => f.kind === "video")) continue;
    const img = doc.creatives.find(x => x.id === c.coverCreativeId)?.files?.find(f => (f.role ?? "main") === "main" && f.kind === "image");
    if (img) c.files = [...(c.files ?? []), { ...img, role: "cover" }];
  }
  const count = (s: MediaFileState) => files.filter(f => f.state === s).length;
  const needsAction = files.filter(f => !["ready", "copying"].includes(f.state)).length;
  return {
    state: !files.length ? "none" : count("copying") ? "copying" : needsAction ? "attention" : "ready",
    total: files.length, ready: count("ready"), copying: count("copying"), failed: count("failed"), needsAction, expiresAt, files,
  };
}
function provider(url: string) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "f.io" || host.endsWith("frame.io") ? "frameio" : host.endsWith("dropbox.com") ? "dropbox" : host.endsWith("figma.com") ? "figma" : /(^|\.)(drive|docs)\.google\.com$/.test(host) ? "google_drive" : host.endsWith(".keepeek.com") ? "keepeek" : host === "1drv.ms" || host === "onedrive.live.com" || host === "sharepoint.com" || host.endsWith(".sharepoint.com") ? "sharepoint" : null;
  } catch { return null; }
}
export const copyingCreatives = (m: PlanMedia) => new Set(m.files.filter(f => f.state === "copying").map(f => f.creativeId));
export const unavailableCreatives = (m: PlanMedia) => new Map(m.files.filter(f => !["copying", "ready"].includes(f.state)).map(f => [f.creativeId, f]));

export function nameRatio(name: string, ratios: string[]) {
  const m = name.match(/(?:^|[^0-9.])(\d{1,2}(?:[.,]\d{1,2})?)\s*[x×:]\s*(\d{1,2})(?![0-9])/i);
  if (!m) return null;
  const r = `${m[1].replace(",", ".")}:${m[2]}`;
  return ratios.includes(r) ? r : null;
}
