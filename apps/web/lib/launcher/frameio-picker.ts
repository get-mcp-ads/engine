import { z } from "zod";
import { LAUNCHER_LIMITS } from "@get-mcp-ads/db/launcher";
import {
  FrameioError,
  frameioMetadata,
  listFrameio,
  parseFrameioLocation,
  type FrameioFetch,
} from "@get-mcp-ads/db/frameio";
import { sha256 } from "@get-mcp-ads/data/crypto";
import { dataSql } from "@/lib/data-api";
import type { Workspace } from "@/lib/workspace";
import { PickerError, sourceCredentials } from "./source-credentials";

const inputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    connectionId: z.string().guid(),
    workspaceId: z.string().guid(),
    location: z.string().trim().max(2000),
    cursor: z.string().max(2000).optional(),
  }).strict(),
  z.object({
    action: z.literal("select"),
    connectionId: z.string().guid(),
    workspaceId: z.string().guid(),
    requestId: z.string().guid(),
    files: z.array(z.object({
      id: z.string().min(73).max(73),
      version: z.string().min(1).max(200),
    }).strict()).min(1).max(200),
  }).strict(),
]);

const request: FrameioFetch = (url, init) => fetch(url, {
  ...init,
  cache: "no-store",
});

function fromFrameio(error: FrameioError) {
  const result = new PickerError(error.message, error.status);
  result.code = error.code;
  if (error.code === "SOURCE_RETRY") {
    result.retryAfterSeconds = error.retryAfter ?? 30;
    result.retryAt = new Date(Date.now() + result.retryAfterSeconds * 1000).toISOString();
  }
  return result;
}

async function admit(w: Workspace, units: number) {
  const budgets = [
    { key: "source:frameio:minute", seconds: 60, units, limit: 2000 },
    { key: "source:frameio:day", seconds: 86400, units, limit: 100000 },
    { key: `source:frameio:${w.orgId}:${w.workspaceId}`, seconds: 60, units, limit: 600 },
  ];
  const [capacity] = await dataSql<{ admitted: boolean }>`SELECT launcher_admit_cost(${JSON.stringify(budgets)}::jsonb) AS admitted`;
  if (!capacity?.admitted)
    throw new PickerError("Media selection is busy. Retry shortly.", 429);
}

export async function frameioPickerAction(w: Workspace, user: string, raw: unknown) {
  if (w.permission !== "write")
    throw new PickerError("Workspace write access is required to select media.", 403);
  const input = inputSchema.parse(raw);
  if (input.workspaceId !== w.workspaceId)
    throw new PickerError("Your active workspace changed. Reopen this selection in the original workspace.", 409);
  const limits = LAUNCHER_LIMITS[w.plan];
  if (!limits.files)
    throw new PickerError("Choose a paid Launcher plan before selecting media.", 403);
  if (input.action === "select" && (
    input.files.length > limits.files ||
    new Set(input.files.map(f => f.id)).size !== input.files.length
  ))
    throw new PickerError(`Choose up to ${limits.files} different media per lot.`);
  try {
    const location = input.action === "list" ? parseFrameioLocation(input.location) : undefined;
    const { access_token: token } = await sourceCredentials(w, input.connectionId, "frameio");
    if (input.action === "list") {
      await admit(w, 1);
      const page = await listFrameio(token, location!, request, input.cursor);
      return { entries: page.entries, cursor: page.cursor ?? null };
    }
    const hash = await sha256(JSON.stringify({
      connectionId: input.connectionId,
      files: [...input.files].sort((a, b) => a.id.localeCompare(b.id)),
    }));
    const read = () => dataSql<{ id: string; input_hash: string; expires_at: string; files: unknown[] }>`SELECT id,input_hash,files,expires_at FROM launcher_drive_selections WHERE org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND user_id=${user} AND request_id=${input.requestId}`;
    const result = (row: Awaited<ReturnType<typeof read>>[number]) => {
      if (row.input_hash !== hash)
        throw new PickerError("This request already saved a different selection.", 409);
      if (new Date(row.expires_at).getTime() <= Date.now())
        throw new PickerError("This selection expired. Choose the files again.", 409);
      return { selectionId: row.id, count: row.files.length, expiresAt: row.expires_at };
    };
    const [previous] = await read();
    if (previous) return result(previous);
    await admit(w, input.files.length);
    const files: unknown[] = [];
    let bytes = 0;
    for (let i = 0; i < input.files.length; i += 8) {
      const part = await Promise.all(input.files.slice(i, i + 8).map(async chosen => {
        const item = await frameioMetadata(token, { fileId: chosen.id, version: chosen.version }, request);
        bytes += item.byteLength;
        return {
          id: item.id, name: item.name, folder: false, byteLength: item.byteLength, mimeType: item.mimeType, version: item.version,
          source: { provider: "frameio", connectionId: input.connectionId, fileId: item.id, version: item.version },
        };
      }));
      if (bytes > limits.batchBytes)
        throw new PickerError("This selection exceeds the volume allowed per lot. Reduce it; no files were copied.");
      files.push(...part);
    }
    await dataSql`INSERT INTO launcher_drive_selections(id,org_id,workspace_id,user_id,connection_id,request_id,input_hash,files) SELECT ${crypto.randomUUID()},${w.orgId},${w.workspaceId},${user},id,${input.requestId},${hash},${JSON.stringify(files)}::jsonb FROM launcher_connections WHERE id=${input.connectionId} AND org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND provider='frameio' AND revoked_at IS NULL ON CONFLICT(org_id,workspace_id,user_id,request_id) DO NOTHING`;
    const [saved] = await read();
    if (!saved) throw new PickerError("Your connection changed. Reconnect Frame.io.", 409);
    return result(saved);
  } catch (error) {
    if (error instanceof FrameioError) throw fromFrameio(error);
    throw error;
  }
}
