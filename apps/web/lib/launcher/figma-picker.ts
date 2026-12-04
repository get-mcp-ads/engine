import { z } from "zod";
import { LAUNCHER_LIMITS } from "@get-mcp-ads/db/launcher";
import {
  FigmaError,
  figmaAssetsMetadata,
  listFigmaAssets,
  parseFigmaFileId,
  parseFigmaLocation,
  type FigmaFetch,
} from "@get-mcp-ads/db/figma";
import { sha256 } from "@get-mcp-ads/data/crypto";
import { dataSql } from "@/lib/data-api";
import type { Workspace } from "@/lib/workspace";
import { PickerError, sourceCredentials } from "./source-credentials";

const inputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("list"),
    connectionId: z.string().guid(),
    workspaceId: z.string().guid(),
    location: z.string().trim().min(1).max(2000),
  }).strict(),
  z.object({
    action: z.literal("select"),
    connectionId: z.string().guid(),
    workspaceId: z.string().guid(),
    requestId: z.string().guid(),
    files: z.array(z.object({
      id: z.string().min(1).max(400),
      version: z.string().min(1).max(200),
    }).strict()).min(1).max(200),
  }).strict(),
]);

const request: FigmaFetch = (url, init) => fetch(url, {
  ...init,
  redirect: "manual",
  cache: "no-store",
  signal: AbortSignal.timeout(30_000),
});

export async function figmaPickerAction(w: Workspace, user: string, raw: unknown) {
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
    throw new PickerError(`Choose up to ${limits.files} different creatives per lot.`);
  try {
    const location = input.action === "list" ? parseFigmaLocation(input.location) : undefined;
    if (input.action === "select") input.files.forEach(f => parseFigmaFileId(f.id));
    const credential = await sourceCredentials(w, input.connectionId, "figma");
    if (input.action === "list") {
      const page = await listFigmaAssets(credential.access_token, location!, request);
      return {
        fileName: page.name,
        entries: page.assets.map(asset => ({ ...asset, version: page.version })),
      };
    }
    const hash = await sha256(JSON.stringify({
      connectionId: input.connectionId,
      files: [...input.files].sort((a, b) => a.id.localeCompare(b.id)),
    }));
    const read = () => dataSql<{
      id: string;
      input_hash: string;
      expires_at: string;
      files: unknown[];
    }>`SELECT id,input_hash,files,expires_at FROM launcher_drive_selections WHERE org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND user_id=${user} AND request_id=${input.requestId}`;
    const result = (row: Awaited<ReturnType<typeof read>>[number]) => {
      if (row.input_hash !== hash)
        throw new PickerError("This request already saved a different selection.", 409);
      if (new Date(row.expires_at).getTime() <= Date.now())
        throw new PickerError("This selection expired. Choose the creatives again.", 409);
      return { selectionId: row.id, count: row.files.length, expiresAt: row.expires_at };
    };
    const [previous] = await read();
    if (previous) return result(previous);
    const assets = await figmaAssetsMetadata(
      credential.access_token,
      input.files.map(chosen => ({ fileId: chosen.id, version: chosen.version })),
      request,
    );
    const byId = new Map(assets.map(asset => [asset.id, asset]));
    if (assets.length !== input.files.length || byId.size !== input.files.length)
      throw new PickerError("A creative version could not be verified. Reopen the Figma file.", 409);
    let bytes = 0;
    const files = input.files.map(chosen => {
      const asset = byId.get(chosen.id);
      if (!asset || asset.version !== chosen.version)
        throw new PickerError("A creative version could not be verified. Reopen the Figma file.", 409);
      bytes += asset.byteLength;
      return {
        id: asset.id,
        name: asset.name,
        mimeType: asset.mimeType,
        byteLength: asset.byteLength,
        folder: asset.folder,
        version: asset.version,
        source: {
          provider: "figma",
          connectionId: input.connectionId,
          fileId: chosen.id,
          version: chosen.version,
        },
      };
    });
    if (bytes > limits.batchBytes)
      throw new PickerError("This selection exceeds the volume allowed per lot. Reduce it; no files were copied.");
    await dataSql`INSERT INTO launcher_drive_selections(id,org_id,workspace_id,user_id,connection_id,request_id,input_hash,files) SELECT ${crypto.randomUUID()},${w.orgId},${w.workspaceId},${user},id,${input.requestId},${hash},${JSON.stringify(files)}::jsonb FROM launcher_connections WHERE id=${input.connectionId} AND org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND provider='figma' AND revoked_at IS NULL ON CONFLICT(org_id,workspace_id,user_id,request_id) DO NOTHING`;
    const [saved] = await read();
    if (!saved)
      throw new PickerError("Your connection changed. Reconnect Figma.", 409);
    return result(saved);
  } catch (error) {
    if (error instanceof FigmaError) throw PickerError.fromFigma(error);
    throw error;
  }
}
