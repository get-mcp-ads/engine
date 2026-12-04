import { beforeEach, expect, it, vi } from "vitest";
import { FigmaError, figmaAssetsMetadata, listFigmaAssets } from "@get-mcp-ads/db/figma";
import type { Workspace } from "@/lib/workspace";
const mocks = vi.hoisted(() => ({ sql: vi.fn(), credentials: vi.fn() }));
vi.mock("@/lib/data-api", () => ({ dataSql: mocks.sql }));
vi.mock("./source-credentials", async importOriginal => ({
  ...await importOriginal<typeof import("./source-credentials")>(),
  sourceCredentials: mocks.credentials,
}));
vi.mock("@get-mcp-ads/db/figma", async importOriginal => ({
  ...await importOriginal<typeof import("@get-mcp-ads/db/figma")>(),
  figmaAssetsMetadata: vi.fn(),
  listFigmaAssets: vi.fn(),
}));
import { figmaPickerAction } from "./figma-picker";

const w = {
  orgId: crypto.randomUUID(), workspaceId: crypto.randomUUID(),
  permission: "write", plan: "enterprise",
} as Workspace;
const connectionId = crypto.randomUUID();
const input = {
  action: "select", connectionId, workspaceId: w.workspaceId,
  requestId: crypto.randomUUID(), files: [{ id: "FigmaFile123:1:2", version: "101" }],
};
type Row = { id: string; input_hash: string; expires_at: string; files: unknown[] };
let rows: Row[] = [];
let revoked = false;
beforeEach(() => {
  vi.clearAllMocks();
  rows = [];
  revoked = false;
  mocks.credentials.mockResolvedValue({ access_token: "private-token" });
  mocks.sql.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join("");
    expect(values).toContain(w.orgId);
    expect(values).toContain(w.workspaceId);
    expect(values).toContain("clerk-user");
    if (q.startsWith("INSERT")) {
      expect(q).toContain("provider='figma'");
      expect(q).toContain("revoked_at IS NULL");
      if (!revoked) rows.push({
        id: values[0] as string,
        input_hash: values[5] as string,
        files: JSON.parse(values[6] as string),
        expires_at: new Date(Date.now() + 3600000).toISOString(),
      });
      return [];
    }
    return rows;
  });
  vi.mocked(listFigmaAssets).mockResolvedValue({
    name: "Summer launch", version: "101",
    assets: [{ id: "FigmaFile123:1:2", nodeId: "1:2", name: "Hero.png", width: 1080, height: 1080 }],
  });
  vi.mocked(figmaAssetsMetadata).mockImplementation(async (_token, selections) => selections.map(({ fileId, version }) => ({
    id: fileId, version, name: "Hero.png", mimeType: "image/png", byteLength: 12345, folder: false,
    exportUrl: "https://s3-alpha-sig.figma.com/private-export?signature=private-signature",
  })));
});

it("lists a linked frame with dimensions and a frozen version without exposing credentials", async () => {
  const value = await figmaPickerAction(w, "clerk-user", {
    action: "list", connectionId, workspaceId: w.workspaceId,
    location: "https://www.figma.com/design/FigmaFile123/Summer?node-id=1-2",
  });
  expect(value).toEqual({
    fileName: "Summer launch",
    entries: [{ id: "FigmaFile123:1:2", nodeId: "1:2", name: "Hero.png", width: 1080, height: 1080, version: "101" }],
  });
  expect(mocks.credentials).toHaveBeenCalledWith(w, connectionId, "figma");
  expect(listFigmaAssets).toHaveBeenCalledWith("private-token", { fileKey: "FigmaFile123", nodeId: "1:2" }, expect.any(Function));
  expect(JSON.stringify(value)).not.toContain("private-token");
  expect(figmaAssetsMetadata).not.toHaveBeenCalled();
});

it("saves only verified source versions and reuses the original result after a retry", async () => {
  const first = await figmaPickerAction(w, "clerk-user", input);
  expect(await figmaPickerAction(w, "clerk-user", input)).toEqual(first);
  expect(figmaAssetsMetadata).toHaveBeenCalledOnce();
  expect(mocks.credentials).toHaveBeenCalledTimes(2);
  expect(rows[0].files).toEqual([{
    id: "FigmaFile123:1:2", version: "101", name: "Hero.png",
    mimeType: "image/png", byteLength: 12345, folder: false,
    source: { provider: "figma", connectionId, fileId: "FigmaFile123:1:2", version: "101" },
  }]);
});

it("refuses another workspace, readonly access and duplicates before accessing Figma", async () => {
  await expect(figmaPickerAction(w, "clerk-user", { ...input, workspaceId: crypto.randomUUID() }))
    .rejects.toMatchObject({ status: 409 });
  await expect(figmaPickerAction({ ...w, permission: "read" }, "clerk-user", input))
    .rejects.toMatchObject({ status: 403 });
  await expect(figmaPickerAction(w, "clerk-user", { ...input, files: [...input.files, ...input.files] }))
    .rejects.toThrow("different creatives");
  expect(mocks.credentials).not.toHaveBeenCalled();
});

it("rejects arbitrary source URLs before obtaining credentials", async () => {
  await expect(figmaPickerAction(w, "clerk-user", {
    ...input, files: [{ id: "https://example.com/asset.png", version: "101" }],
  })).rejects.toMatchObject({ status: 400 });
  expect(mocks.credentials).not.toHaveBeenCalled();
});

it("does not reinterpret an existing request as a new version or revive an expired selection", async () => {
  await figmaPickerAction(w, "clerk-user", input);
  await expect(figmaPickerAction(w, "clerk-user", {
    ...input, files: [{ ...input.files[0], version: "102" }],
  })).rejects.toMatchObject({ status: 409 });
  rows[0].expires_at = new Date(Date.now() - 1000).toISOString();
  await expect(figmaPickerAction(w, "clerk-user", input)).rejects.toThrow("expired");
  expect(figmaAssetsMetadata).toHaveBeenCalledOnce();
});

it("rejects a version mismatch and never saves a partial selection", async () => {
  vi.mocked(figmaAssetsMetadata).mockResolvedValueOnce([{
    id: input.files[0].id, name: "Hero.png", mimeType: "image/png",
    byteLength: 12345, folder: false, version: "102",
    exportUrl: "https://s3-alpha-sig.figma.com/private-export",
  }]);
  await expect(figmaPickerAction(w, "clerk-user", input)).rejects.toMatchObject({ status: 409 });
  expect(rows).toEqual([]);
});

it("keeps provider retry errors actionable and leaves the request unsaved", async () => {
  vi.mocked(figmaAssetsMetadata).mockRejectedValueOnce(new FigmaError("SOURCE_RETRY", "Figma is busy. Retry later.", 429, 392719));
  await expect(figmaPickerAction(w, "clerk-user", input)).rejects.toMatchObject({ status: 429, message: "Figma is busy. Retry later.", code: "SOURCE_RETRY", retryAfterSeconds: 392719, retryAt: expect.any(String) });
  expect(rows).toEqual([]);
});

it("refuses a connection revoked while exports were being prepared", async () => {
  revoked = true;
  await expect(figmaPickerAction(w, "clerk-user", input)).rejects.toMatchObject({ status: 409 });
  expect(rows).toEqual([]);
});

it("prepares a whole selection in one batch and strips signed export URLs before saving", async () => {
  const files = Array.from({ length: 25 }, (_, i) => ({ id: `FigmaFile123:1:${i}`, version: "101" }));
  const result = await figmaPickerAction(w, "clerk-user", { ...input, files });
  expect(figmaAssetsMetadata).toHaveBeenCalledOnce();
  expect(figmaAssetsMetadata).toHaveBeenCalledWith(
    "private-token",
    files.map(({ id, version }) => ({ fileId: id, version })),
    expect.any(Function),
  );
  expect(rows[0].files).toHaveLength(25);
  for (const value of [JSON.stringify(rows), JSON.stringify(result)]) {
    expect(value).not.toContain("exportUrl");
    expect(value).not.toContain("private-export");
    expect(value).not.toContain("private-signature");
    expect(value).not.toContain("private-token");
  }
});

it("rejects an incomplete batch without saving a partial selection", async () => {
  vi.mocked(figmaAssetsMetadata).mockResolvedValueOnce([]);
  await expect(figmaPickerAction(w, "clerk-user", input)).rejects.toMatchObject({ status: 409 });
  expect(rows).toEqual([]);
});
