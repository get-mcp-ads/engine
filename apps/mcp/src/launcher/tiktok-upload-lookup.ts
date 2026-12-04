import type { LaunchPlan, Step } from "./schema";

type Call = (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;

export const TIKTOK_UPLOADS: Record<string, { kind: "video" | "image"; tool: string; key: string; id: string }> = {
  tiktok_upload_ad_video: { kind: "video", tool: "tiktok_list_ad_videos", key: "videos", id: "video_id" },
  tiktok_upload_ad_image: { kind: "image", tool: "tiktok_list_ad_images", key: "images", id: "image_id" },
};
export const TIKTOK_UPLOAD_LOOKUP_MS = 600_000;
const SKEW_MS = 60_000, PAGE_SIZE = 100, MAX_PAGES = 10;

export type UploadLookup =
  | { status: "found"; id: string; row: Record<string, unknown> }
  | { status: "none" }
  | { status: "several"; ids: string[] }
  | { status: "unreadable"; why: string };

export function uploadIdentity(step: Step, plan: LaunchPlan) {
  const spec = TIKTOK_UPLOADS[step.tool];
  const fileName = step.arguments.fileName;
  if (!spec || typeof fileName !== "string" || !fileName) return null;
  const source = (step.arguments.fileUrl ?? step.arguments.bytesBase64) as { $asset?: unknown } | undefined;
  const asset = plan.assets.find(a => a.id === source?.$asset);
  const size = asset?.frozen?.byteLength ?? (asset as { byteLength?: unknown } | undefined)?.byteLength;
  return { spec, fileName, byteLength: typeof size === "number" && size > 0 ? size : undefined };
}

const createdAt = (value: unknown) => {
  if (typeof value !== "string" || !value) return NaN;
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z");
};

export async function findTikTokUpload(call: Call, advertiserId: string, identity: NonNullable<ReturnType<typeof uploadIdentity>>, from: number, until: number): Promise<UploadLookup> {
  const { spec, fileName, byteLength } = identity, found = new Map<string, Record<string, unknown>>();
  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) return { status: "unreadable", why: `The advertiser lists more ${spec.kind}s than one lookup reads.` };
    const data = await call(spec.tool, { advertiserId, page, pageSize: PAGE_SIZE });
    const rows = data[spec.key], warnings = data.warnings;
    if (Array.isArray(warnings) && warnings.length || !Array.isArray(rows)) return { status: "unreadable", why: `The ${spec.kind} library could not be read.` };
    for (const row of rows as Record<string, unknown>[]) {
      const id = row?.[spec.id], created = createdAt(row?.create_time);
      if (typeof id !== "string" || !id || row.file_name !== fileName) continue;
      if (byteLength !== undefined && row.size_bytes !== byteLength) continue;
      if (!(created >= from - SKEW_MS && created <= until + SKEW_MS)) continue;
      found.set(id, row);
    }
    const total = Number((data.pageInfo as { total_page?: unknown } | undefined)?.total_page ?? 1);
    if (!Number.isFinite(total) || page >= total) break;
  }
  const ids = [...found.keys()];
  if (ids.length === 1) return { status: "found", id: ids[0], row: found.get(ids[0])! };
  return ids.length ? { status: "several", ids } : { status: "none" };
}

export function uploadReceipt(step: Step, lookup: Extract<UploadLookup, { status: "found" }>, identity: NonNullable<ReturnType<typeof uploadIdentity>>, prior?: unknown) {
  return {
    applied: true, action: step.tool, result: lookup.row, media: { kind: identity.spec.kind, id: lookup.id },
    ...(prior && typeof prior === "object" ? { attemptReceipt: prior } : {}),
    verification: { confirmed: true, method: "library_identity", fileName: identity.fileName, ...(identity.byteLength !== undefined ? { sizeBytes: identity.byteLength } : {}), mediaId: lookup.id },
  };
}
