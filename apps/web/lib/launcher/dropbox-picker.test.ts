import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { encryptToken } from "@get-mcp-ads/db/crypto";
import { CLOUD_SCOPES } from "@get-mcp-ads/db/launcher";
import type { Workspace } from "@/lib/workspace";
const mocks = vi.hoisted(() => ({ sql: vi.fn() }));
vi.mock("@/lib/data-api", () => ({ dataSql: mocks.sql }));
import { dropboxPickerAction } from "./dropbox-picker";
const w = {
  orgId: crypto.randomUUID(),
  workspaceId: crypto.randomUUID(),
  permission: "write",
  plan: "enterprise",
} as Workspace;
const connectionId = crypto.randomUUID(),
  input = {
    action: "select",
    connectionId,
    requestId: crypto.randomUUID(),
    files: [{ id: "id:fixture", version: "abc123" }],
  };
let rows: unknown[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", "1".repeat(64));
  rows = [];
  const credentials = encryptToken(
    JSON.stringify({
      access_token: "private",
      namespace: "123",
      expires_at: Date.now() + 600000,
    }),
    "1".repeat(64),
  );
  mocks.sql.mockImplementation(
    async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join("");
      if (q.includes("launcher_admit_cost")) return [{ admitted: true }];
      expect(values).toContain(w.orgId);
      expect(values).toContain(w.workspaceId);
      if (q.startsWith("SELECT c.id"))
        return [
          {
            id: connectionId,
            encrypted_credentials: credentials,
            scopes: CLOUD_SCOPES.dropbox,
          },
        ];
      if (q.startsWith("INSERT")) {
        rows = [
          {
            id: values[0],
            input_hash: values[5],
            files: JSON.parse(values[6] as string),
            expires_at: new Date(Date.now() + 3600000).toISOString(),
          },
        ];
        return [];
      }
      return rows;
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        ".tag": "file",
        id: "id:fixture",
        name: "hero.jpg",
        size: 12345,
        rev: "abc123",
        is_downloadable: true,
      }),
    ),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("lists one folder in the connected namespace without downloading originals or exposing tokens", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({
      entries: [
        { ".tag": "folder", id: "id:folder", name: "Campaign" },
        { ".tag": "file", id: "id:img", name: "hero.jpg" },
        { ".tag": "file", id: "id:pdf", name: "brief.pdf" },
      ],
      has_more: true,
      cursor: "next",
    }),
  );
  const value = await dropboxPickerAction(w, "clerk", {
    action: "list",
    connectionId,
  });
  expect(value).toMatchObject({
    entries: [{ id: "id:folder" }, { id: "id:img" }],
    cursor: "next",
  });
  expect(JSON.stringify(value)).not.toContain("private");
  const init = vi.mocked(fetch).mock.calls[0][1]!;
  expect(JSON.parse(init.body as string)).toMatchObject({
    path: "",
    recursive: false,
    limit: 100,
  });
  expect(init.headers).toHaveProperty(
    "Dropbox-API-Path-Root",
    JSON.stringify({ ".tag": "root", root: "123" }),
  );
});
it("validates and freezes metadata once, then returns the same selection on retries", async () => {
  const first = await dropboxPickerAction(w, "clerk", input),
    second = await dropboxPickerAction(w, "clerk", input);
  expect(second).toEqual(first);
  expect(fetch).toHaveBeenCalledOnce();
  expect(rows[0]).toMatchObject({
    files: [
      {
        source: {
          provider: "dropbox",
          connectionId,
          fileId: "id:fixture",
          version: "abc123",
          namespace: "123",
        },
      },
    ],
  });
});
it.each([
  { rev: "abc124" },
  { is_downloadable: false },
  { name: "brief.pdf" },
  { size: 500000001 },
])(
  "rejects changed or unsuitable originals before saving: %j",
  async (override) => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        ".tag": "file",
        id: "id:fixture",
        name: "hero.jpg",
        size: 123,
        rev: "abc123",
        ...override,
      }),
    );
    await expect(dropboxPickerAction(w, "clerk", input)).rejects.toThrow();
    expect(rows).toHaveLength(0);
  },
);
it("blocks readonly workspaces and duplicate files before provider calls", async () => {
  await expect(
    dropboxPickerAction({ ...w, permission: "read" }, "clerk", input),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    dropboxPickerAction(w, "clerk", {
      ...input,
      files: [...input.files, ...input.files],
    }),
  ).rejects.toThrow("different media");
  expect(fetch).not.toHaveBeenCalled();
});
it("does not reuse a saved request for a different revision", async () => {
  await dropboxPickerAction(w, "clerk", input);
  await expect(
    dropboxPickerAction(w, "clerk", {
      ...input,
      files: [{ id: "id:fixture", version: "abc124" }],
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(fetch).toHaveBeenCalledOnce();
});
it("preserves the selection on a provider failure instead of saving partial results", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 429 }));
  await expect(dropboxPickerAction(w, "clerk", input)).rejects.toMatchObject({
    status: 429,
  });
  expect(rows).toEqual([]);
});
