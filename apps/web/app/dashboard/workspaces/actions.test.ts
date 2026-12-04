import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  list: vi.fn(),
  sql: vi.fn(),
  cookie: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock("@/lib/workspace", () => ({
  requireWorkspace: mocks.actor,
  listClientWorkspaces: mocks.list,
}));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: mocks.sql }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ set: mocks.cookie }),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { workspaceAction } from "./actions";
const id = crypto.randomUUID();
function form(action: string, fields: Record<string, string> = {}) {
  const result = new FormData();
  for (const [key, value] of Object.entries({
    action,
    workspaceId: id,
    ...fields,
  }))
    result.set(key, value);
  return result;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.actor.mockResolvedValue({
    role: "owner",
    plan: "enterprise",
    userId: "user-a",
    orgId: "org-a",
  });
  mocks.list.mockResolvedValue([]);
  mocks.sql.mockResolvedValue([]);
});
describe("workspace management boundary", () => {
  it.each(["create", "rename", "archive", "grant", "assign"])(
    "denies Member %s without touching data",
    async (action) => {
      mocks.actor.mockResolvedValue({ role: "member", plan: "enterprise" });
      expect(await workspaceAction(null, form(action))).toHaveProperty("error");
      expect(mocks.sql).not.toHaveBeenCalled();
    },
  );
  it("blocks Team workspace creation at the server boundary", async () => {
    mocks.actor.mockResolvedValue({ role: "owner", plan: "team" });
    expect(
      await workspaceAction(null, form("create", { name: "Client" })),
    ).toEqual({ error: "Available on Enterprise." });
    expect(mocks.sql).not.toHaveBeenCalled();
  });
  it("refuses a forged workspace switch without changing the selection", async () => {
    expect(await workspaceAction(null, form("switch"))).toHaveProperty("error");
    expect(mocks.cookie).not.toHaveBeenCalled();
  });
  it("permits a switch only after current grants have been reloaded", async () => {
    mocks.list.mockResolvedValue([{ id }]);
    expect(await workspaceAction(null, form("switch"))).toEqual({
      message: "Saved.",
    });
    expect(mocks.cookie).toHaveBeenCalledWith(
      "gma_workspace",
      id,
      expect.objectContaining({ httpOnly: true, sameSite: "lax" }),
    );
  });
  it.each(["owner", "admin"])(
    "lets an Enterprise %s create and select the returned workspace",
    async (role) => {
      mocks.actor.mockResolvedValue({
        role,
        plan: "enterprise",
        orgId: "org-a",
        userId: "user-a",
      });
      mocks.sql.mockResolvedValueOnce([{ id }]);
      expect(
        await workspaceAction(
          null,
          form("create", { name: "  Maison Atelier  " }),
        ),
      ).toEqual({ message: "Saved." });
      expect(mocks.sql.mock.calls[0].slice(1)).toEqual([
        "org-a",
        "user-a",
        "Maison Atelier",
      ]);
      expect(mocks.cookie).toHaveBeenCalledWith(
        "gma_workspace",
        id,
        expect.any(Object),
      );
      expect(mocks.revalidate).toHaveBeenCalledWith("/dashboard", "layout");
    },
  );
  it("preserves the active workspace when the database rejects creation at capacity", async () => {
    mocks.sql.mockRejectedValueOnce(new Error("Workspace limit reached."));
    expect(
      await workspaceAction(null, form("create", { name: "Client" })),
    ).toEqual({ error: "Workspace limit reached." });
    expect(mocks.cookie).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it.each(["owner", "admin"])(
    "lets an %s rename Default on Team and records the old and new names",
    async (role) => {
      mocks.actor.mockResolvedValue({
        role,
        plan: "team",
        orgId: "org-a",
        userId: "user-a",
      });
      const before = { id, name: "Default", is_default: true };
      mocks.sql
        .mockResolvedValueOnce([before])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: "audit-id" }]);
      expect(
        await workspaceAction(
          null,
          form("rename", { name: "  Maison Atelier  " }),
        ),
      ).toEqual({ message: "Saved." });
      const [lookup, update, audit] = mocks.sql.mock.calls;
      expect(lookup[0].join("?")).toContain(
        "WHERE org_id=? AND id=? AND archived_at IS NULL",
      );
      expect(lookup.slice(1)).toEqual(["org-a", id]);
      expect(update[0].join("?")).toBe(
        "UPDATE workspaces SET name=? WHERE org_id=? AND id=?",
      );
      expect(update.slice(1)).toEqual(["Maison Atelier", "org-a", id]);
      expect(audit[0].join("?")).toContain("INSERT INTO audit_events");
      expect(audit.slice(1, 7)).toEqual([
        "org-a",
        id,
        "user-a",
        "user-a",
        "workspace.rename",
        id,
      ]);
      expect(audit).toContain(JSON.stringify(before));
      expect(audit).toContain(JSON.stringify({ name: "Maison Atelier" }));
      expect(mocks.cookie).not.toHaveBeenCalled();
      expect(mocks.revalidate).toHaveBeenCalledWith("/dashboard", "layout");
    },
  );
  it.each(["", "   ", "a".repeat(101)])(
    "rejects an invalid workspace name before reading or changing anything (%j)",
    async (name) => {
      expect(
        await workspaceAction(null, form("rename", { name })),
      ).toHaveProperty("error");
      expect(mocks.sql).not.toHaveBeenCalled();
      expect(mocks.revalidate).not.toHaveBeenCalled();
    },
  );
  it("does not rename an archived or foreign-organization workspace", async () => {
    expect(
      await workspaceAction(null, form("rename", { name: "Forged" })),
    ).toEqual({ error: "This workspace is unavailable." });
    expect(mocks.sql).toHaveBeenCalledTimes(1);
    expect(mocks.cookie).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});

describe("bulk account move boundary", () => {
  const source = "22222222-2222-4222-8222-222222222222";
  const accounts = [
    { platform: "meta_ads", account_id: "act_a", workspace_id: source },
  ];
  it("rejects a Member before reading or changing accounts", async () => {
    mocks.actor.mockResolvedValue({ role: "member", plan: "enterprise" });
    expect(
      await workspaceAction(
        null,
        form("move_accounts", { accounts: JSON.stringify(accounts) }),
      ),
    ).toHaveProperty("error");
    expect(mocks.sql).not.toHaveBeenCalled();
  });
  it("does not move to a foreign or archived workspace", async () => {
    expect(
      await workspaceAction(
        null,
        form("move_accounts", { accounts: JSON.stringify(accounts) }),
      ),
    ).toEqual({ error: "This workspace is unavailable." });
    expect(mocks.sql).toHaveBeenCalledTimes(1);
  });
  it("refuses duplicate selections and an empty selection", async () => {
    mocks.sql.mockResolvedValue([{ id, is_default: false }]);
    expect(
      await workspaceAction(
        null,
        form("move_accounts", {
          accounts: JSON.stringify([...accounts, ...accounts]),
        }),
      ),
    ).toHaveProperty("error");
    expect(
      await workspaceAction(null, form("move_accounts", { accounts: "[]" })),
    ).toHaveProperty("error");
    expect(mocks.sql).toHaveBeenCalledTimes(1);
  });
  it("preserves Enterprise gating when the request is forged", async () => {
    mocks.actor.mockResolvedValue({
      role: "admin",
      plan: "team",
      orgId: "org",
      userId: "user",
    });
    mocks.sql.mockResolvedValue([{ id, is_default: false }]);
    expect(
      await workspaceAction(
        null,
        form("move_accounts", { accounts: JSON.stringify(accounts) }),
      ),
    ).toEqual({ error: "Available on Enterprise." });
    expect(mocks.sql).toHaveBeenCalledTimes(1);
  });
  it("reports a stale selection instead of claiming success", async () => {
    mocks.sql
      .mockResolvedValueOnce([{ id, is_default: true }])
      .mockResolvedValueOnce([{ moved: 0 }]);
    expect(
      await workspaceAction(
        null,
        form("move_accounts", { accounts: JSON.stringify(accounts) }),
      ),
    ).toHaveProperty(
      "error",
      expect.stringContaining("No accounts were moved"),
    );
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("allows an Admin to recover accounts into Default after a downgrade", async () => {
    mocks.actor.mockResolvedValue({
      role: "admin",
      plan: "team",
      orgId: "org",
      userId: "user",
    });
    mocks.sql
      .mockResolvedValueOnce([{ id, is_default: true }])
      .mockResolvedValueOnce([{ moved: 1 }]);
    expect(
      await workspaceAction(
        null,
        form("move_accounts", { accounts: JSON.stringify(accounts) }),
      ),
    ).toEqual({ message: "Saved." });
    expect(mocks.revalidate).toHaveBeenCalled();
  });
});
