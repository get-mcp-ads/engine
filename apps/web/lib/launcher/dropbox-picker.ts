import { z } from "zod";
import { LAUNCHER_LIMITS, MEDIA_FILE_LIMITS } from "@get-mcp-ads/db/launcher";
import { sha256 } from "@get-mcp-ads/data/crypto";
import { dataSql } from "@/lib/data-api";
import type { Workspace } from "@/lib/workspace";
import { sourceCredentials, PickerError } from "./source-credentials";

const fileId = z.string().regex(/^id:[A-Za-z0-9_-]+$/);
const inputSchema = z
  .object({
    action: z.enum(["list", "select"]),
    connectionId: z.string().guid(),
    folder: z
      .string()
      .max(2000)
      .refine((v) => v === "" || /^id:[A-Za-z0-9_-]+$/.test(v))
      .optional(),
    cursor: z.string().max(12000).optional(),
    requestId: z.string().guid().optional(),
    files: z
      .array(
        z
          .object({ id: fileId, version: z.string().regex(/^[a-f0-9]+$/i) })
          .strict(),
      )
      .min(1)
      .max(200)
      .optional(),
  })
  .strict();
const mimes: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};
type Entry = {
  ".tag": string;
  id: string;
  name: string;
  size?: number;
  rev?: string;
  is_downloadable?: boolean;
};
const media = (f: Entry) => {
  const mime = mimes[f.name.split(".").pop()?.toLowerCase() ?? ""];
  return {
    id: f.id,
    name: f.name,
    folder: f[".tag"] === "folder",
    byteLength: f.size ?? 0,
    mimeType: mime ?? "",
    version: f.rev ?? "",
  };
};
export async function dropboxPickerAction(
  w: Workspace,
  user: string,
  raw: unknown,
) {
  if (w.permission !== "write")
    throw new PickerError("Workspace write access is required.", 403);
  const input = inputSchema.parse(raw),
    limits = LAUNCHER_LIMITS[w.plan];
  if (!limits.files)
    throw new PickerError(
      "Choose a paid Launcher plan before selecting media.",
      403,
    );
  if (input.action === "select" && (!input.files || !input.requestId))
    throw new PickerError("Choose images and videos first.");
  if (
    input.files &&
    (input.files.length > limits.files ||
      new Set(input.files.map((f) => f.id)).size !== input.files.length)
  )
    throw new PickerError(
      `Choose up to ${limits.files} different media per lot.`,
    );
  const credential = await sourceCredentials(w, input.connectionId, "dropbox");
  if (!credential.namespace)
    throw new PickerError(
      "Reconnect Dropbox to access the correct personal or team folder.",
      403,
    );
  const headers = {
    Authorization: "Bearer " + credential.access_token,
    "Content-Type": "application/json",
    "Dropbox-API-Path-Root": JSON.stringify({
      ".tag": "root",
      root: credential.namespace,
    }),
  };
  async function api(route: string, body: unknown) {
    const response = await fetch(
      "https://api.dropboxapi.com/2/files/" + route,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok)
      throw new PickerError(
        response.status === 401
          ? "Reconnect Dropbox to continue."
          : response.status === 429
            ? "Dropbox is busy. Retry shortly."
            : "Dropbox could not read these files. Retry or reconnect your account.",
        response.status === 429 ? 429 : 400,
      );
    return response.json();
  }
  async function admit(units: number) {
    const budgets = [
      { key: "source:dropbox:minute", seconds: 60, units, limit: 2000 },
      { key: "source:dropbox:day", seconds: 86400, units, limit: 100000 },
      {
        key: `source:dropbox:${w.orgId}:${w.workspaceId}`,
        seconds: 60,
        units,
        limit: 600,
      },
    ];
    const [capacity] = await dataSql<{
      admitted: boolean;
    }>`SELECT launcher_admit_cost(${JSON.stringify(budgets)}::jsonb) AS admitted`;
    if (!capacity?.admitted)
      throw new PickerError("Media selection is busy. Retry shortly.", 429);
  }
  if (input.action === "list") {
    await admit(1);
    const page = await api(
      input.cursor ? "list_folder/continue" : "list_folder",
      input.cursor
        ? { cursor: input.cursor }
        : {
            path: input.folder ?? "",
            recursive: false,
            limit: 100,
            include_deleted: false,
          },
    );
    return {
      entries: (page.entries as Entry[])
        .map(media)
        .filter((f) => f.folder || f.mimeType),
      cursor: page.has_more ? page.cursor : null,
    };
  }
  const hash = await sha256(
    JSON.stringify({
      connectionId: input.connectionId,
      files: [...input.files!].sort((a, b) => a.id.localeCompare(b.id)),
    }),
  );
  const read = () =>
    dataSql<{
      id: string;
      input_hash: string;
      expires_at: string;
      files: unknown[];
    }>`SELECT id,input_hash,files,expires_at FROM launcher_drive_selections WHERE org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND user_id=${user} AND request_id=${input.requestId}`;
  const result = (row: Awaited<ReturnType<typeof read>>[number]) => {
    if (row.input_hash !== hash)
      throw new PickerError(
        "This request already saved a different selection.",
        409,
      );
    if (new Date(row.expires_at).getTime() <= Date.now())
      throw new PickerError(
        "This selection expired. Choose the files again.",
        409,
      );
    return {
      selectionId: row.id,
      count: row.files.length,
      expiresAt: row.expires_at,
    };
  };
  const [previous] = await read();
  if (previous) return result(previous);
  await admit(input.files!.length);
  const files: unknown[] = [];
  let bytes = 0;
  for (let i = 0; i < input.files!.length; i += 8) {
    const part = await Promise.all(
      input.files!.slice(i, i + 8).map(async (chosen) => {
        const f = (await api("get_metadata", { path: chosen.id })) as Entry,
          item = media(f);
        const kind = item.mimeType.startsWith("image/")
          ? "image"
          : item.mimeType.startsWith("video/")
            ? "video"
            : null;
        if (f.id !== chosen.id || f.rev !== chosen.version)
          throw new PickerError(
            "A file changed after you selected it. Open the folder again to select its new version.",
            409,
          );
        if (
          !kind ||
          item.folder ||
          f.is_downloadable === false ||
          !Number.isSafeInteger(item.byteLength) ||
          item.byteLength <= 0 ||
          item.byteLength > MEDIA_FILE_LIMITS[kind]
        )
          throw new PickerError(
            "Choose downloadable images up to 20 MB or videos up to 500 MB.",
          );
        bytes += item.byteLength;
        return {
          ...item,
          source: {
            provider: "dropbox",
            connectionId: input.connectionId,
            fileId: f.id,
            version: f.rev,
            namespace: credential.namespace,
          },
        };
      }),
    );
    if (bytes > limits.batchBytes)
      throw new PickerError(
        "This selection exceeds the volume allowed per lot. Reduce it; no files were copied.",
      );
    files.push(...part);
  }
  await dataSql`INSERT INTO launcher_drive_selections(id,org_id,workspace_id,user_id,connection_id,request_id,input_hash,files) SELECT ${crypto.randomUUID()},${w.orgId},${w.workspaceId},${user},id,${input.requestId},${hash},${JSON.stringify(files)}::jsonb FROM launcher_connections WHERE id=${input.connectionId} AND org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND revoked_at IS NULL ON CONFLICT(org_id,workspace_id,user_id,request_id) DO NOTHING`;
  const [saved] = await read();
  if (!saved)
    throw new PickerError("Your connection changed. Reconnect Dropbox.", 409);
  return result(saved);
}
