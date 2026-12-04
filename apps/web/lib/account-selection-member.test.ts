import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ sql: vi.fn(), execute: vi.fn(), connections: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@get-mcp-ads/db/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: mocks.sql }));
vi.mock("@/lib/db", () => ({ db: () => ({ execute: mocks.execute }) }));
vi.mock("@/lib/workspace", () => ({ listConnections: mocks.connections }));
import { applySelection } from "./account-selection";

const MINE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const member = { orgId: "org", userId: "user-1", workspaceId: MINE, role: "member", plan: "enterprise" } as never;
const rows = [
  { created_by: "admin-1", account_ids: ["a1", "a2"], available: [{ id: "a1" }, { id: "a2" }, { id: "a3" }] },
  { created_by: "user-1", account_ids: [], available: [{ id: "m1" }, { id: "m2" }, { id: "a3" }, { id: "mgr", manager: true }] },
];
const placed = [{ account_id: "a1", workspace_id: OTHER }, { account_id: "a2", workspace_id: MINE }];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.sql.mockImplementation(async (strings: TemplateStringsArray) => {
    const text = strings.join("?");
    if (text.includes("FROM ad_connections")) return rows;
    if (text.includes("FROM workspace_accounts")) return placed;
    if (text.includes("FROM workspaces")) return [{ id: MINE, is_default: true }];
    return [];
  });
  mocks.connections.mockResolvedValue([{ platform: "meta_ads", status: "active", accountIds: ["a1", "a2"], available: ["a1", "a2", "a3", "m1", "m2"].map((id) => ({ id })) }]);
});

const written = () => {
  const call = mocks.execute.mock.calls.find(([statement]) => JSON.stringify(statement).includes("ad_select_accounts"));
  return call ? JSON.parse(String(call[0].queryChunks.find((chunk: unknown) => typeof chunk === "string" && chunk.startsWith("[")))) : null;
};

it("adds an account from the member's own login and keeps every other workspace's selection", async () => {
  await expect(applySelection(member, "meta_ads", ["a2", "m1"], { confirmed: false, channel: "dashboard" })).resolves.toEqual({ ok: true });
  expect(written()?.sort()).toEqual(["a1", "a2", "m1"]);
});

it("removes only what the member's workspace held", async () => {
  await expect(applySelection(member, "meta_ads", [], { confirmed: false, channel: "dashboard" })).resolves.toEqual({ ok: true });
  expect(written()).toEqual(["a1"]);
});

it("refuses an account another workspace uses, one from someone else's login, and a manager", async () => {
  for (const id of ["a1", "x9", "mgr"]) {
    await expect(applySelection(member, "meta_ads", [id], { confirmed: false, channel: "dashboard" })).rejects.toThrow();
  }
  expect(written()).toBeNull();
});

it("refuses another workspace and a member without one", async () => {
  await expect(applySelection(member, "meta_ads", ["m1"], { confirmed: false, channel: "plugin", workspaceId: OTHER })).rejects.toThrow("only for a workspace you can open");
  await expect(applySelection({ ...(member as object), workspaceId: "00000000-0000-0000-0000-000000000000" } as never, "meta_ads", ["m1"], { confirmed: false, channel: "dashboard" })).rejects.toThrow("cannot change");
  expect(written()).toBeNull();
});
