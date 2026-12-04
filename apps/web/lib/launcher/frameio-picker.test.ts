import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Workspace } from "@/lib/workspace";
const mocks = vi.hoisted(() => ({ sql: vi.fn(), credentials: vi.fn() }));
vi.mock("@/lib/data-api", () => ({ dataSql: mocks.sql }));
vi.mock("./source-credentials", async importOriginal => ({
  ...await importOriginal<typeof import("./source-credentials")>(),
  sourceCredentials: mocks.credentials,
}));
import { frameioPickerAction } from "./frameio-picker";

const w = { orgId: crypto.randomUUID(), workspaceId: crypto.randomUUID(), permission: "write", plan: "pro" } as Workspace;
const connectionId = crypto.randomUUID();
const account = "a3000000-0000-4000-8000-000000000001";
const file = "d3000000-0000-4000-8000-000000000001";
const created = "2026-10-20T10:00:00Z";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let inserted: unknown[][] = [];
let saved: { id: string; input_hash: string; files: unknown[]; expires_at: string }[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  inserted = [];
  saved = [];
  mocks.credentials.mockResolvedValue({ access_token: "private-token" });
  mocks.sql.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("");
    if (query.includes("launcher_admit_cost")) return [{ admitted: true }];
    expect(values).toContain(w.orgId);
    expect(values).toContain(w.workspaceId);
    if (query.startsWith("INSERT")) {
      expect(query).toContain("provider='frameio'");
      inserted.push(values);
      saved.push({ id: values[0] as string, input_hash: values[5] as string, files: JSON.parse(values[6] as string), expires_at: new Date(Date.now() + 3600000).toISOString() });
      return [];
    }
    return saved;
  });
});
afterEach(() => vi.unstubAllGlobals());

it("lists a pasted Frame.io link with the connection's token", async () => {
  const project = "b3000000-0000-4000-8000-000000000001", root = "c3000000-0000-4000-8000-000000000001";
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer private-token");
    const url = String(input);
    if (url === "https://api.frame.io/v4/accounts?page_size=50") return json({ data: [{ id: account, display_name: "Studio" }] });
    if (url === `https://api.frame.io/v4/accounts/${account}/projects/${project}`) return json({ data: { id: project, name: "UGC", root_folder_id: root } });
    if (url.startsWith(`https://api.frame.io/v4/accounts/${account}/folders/${root}/children?`))
      return json({ data: [{ id: file, name: "hook.mp4", type: "file", media_type: "video/mp4", file_size: 10, created_at: created, status: "uploaded" }], links: { next: null } });
    throw new Error("Unexpected fetch " + url);
  }));
  const result = await frameioPickerAction(w, "clerk-user", { action: "list", connectionId, workspaceId: w.workspaceId, location: `https://next.frame.io/project/${project}` });
  expect(result).toEqual({ entries: [expect.objectContaining({ id: `${account}:${file}`, name: "hook.mp4", folder: false })], cursor: null });
  expect(mocks.credentials).toHaveBeenCalledWith(w, connectionId, "frameio");
});

it("freezes the selected file version, once per request", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({ data: { id: file, name: "hook.mp4", type: "file", media_type: "video/mp4", file_size: 1000, created_at: created, status: "transcoded" } })));
  const select = { action: "select", connectionId, workspaceId: w.workspaceId, requestId: crypto.randomUUID(), files: [{ id: `${account}:${file}`, version: created }] };
  const first = await frameioPickerAction(w, "clerk-user", select);
  expect(first).toMatchObject({ count: 1 });
  expect(saved[0].files).toEqual([expect.objectContaining({ source: { provider: "frameio", connectionId, fileId: `${account}:${file}`, version: created } })]);
  expect(await frameioPickerAction(w, "clerk-user", select)).toEqual(first);
  expect(inserted).toHaveLength(1);
});

it("refuses a file that changed since it was listed, and a link from another site", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({ data: { id: file, name: "hook.mp4", type: "file", media_type: "video/mp4", file_size: 1000, created_at: "2026-10-21T00:00:00Z", status: "transcoded" } })));
  await expect(frameioPickerAction(w, "clerk-user", { action: "select", connectionId, workspaceId: w.workspaceId, requestId: crypto.randomUUID(), files: [{ id: `${account}:${file}`, version: created }] }))
    .rejects.toMatchObject({ code: "SOURCE_CHANGED" });
  await expect(frameioPickerAction(w, "clerk-user", { action: "list", connectionId, workspaceId: w.workspaceId, location: "https://evil.example/project/x" }))
    .rejects.toMatchObject({ code: "SOURCE_LINK" });
  expect(inserted).toHaveLength(0);
});

it("requires write access and a paid plan", async () => {
  await expect(frameioPickerAction({ ...w, permission: "read" } as Workspace, "clerk-user", { action: "list", connectionId, workspaceId: w.workspaceId, location: "" })).rejects.toMatchObject({ status: 403 });
  await expect(frameioPickerAction({ ...w, plan: "free" } as Workspace, "clerk-user", { action: "list", connectionId, workspaceId: w.workspaceId, location: "" })).rejects.toMatchObject({ status: 403 });
});
