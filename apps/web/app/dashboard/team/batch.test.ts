import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  workspace: vi.fn(),
  sql: vi.fn(),
  invite: vi.fn(),
  seats: vi.fn(),
  validate: vi.fn(),
  reserve: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  currentUser: async () => ({ firstName: "Alex" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/workspace", () => ({
  requireWorkspace: m.workspace,
  setActiveWorkspace: vi.fn(),
}));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: m.sql }));
vi.mock("@/lib/team", () => ({
  TeamError: class extends Error {},
  SeatsExhausted: class extends Error {},
  inviteMember: m.invite,
  seatsInUse: m.seats,
  reserveBatchInvitations: m.reserve,
  changeRole: vi.fn(),
  leaveOrg: vi.fn(),
  removeMember: vi.fn(),
  renameOrg: vi.fn(),
  revokeInvitation: vi.fn(),
}));
vi.mock("@/lib/team-access", async (original) => ({
  ...(await original<object>()),
  validateWorkspaceGrants: m.validate,
}));
import { inviteAction, updateMemberAccessAction } from "../team-actions";
const workspace = "11111111-1111-4111-8111-111111111111";
function form(emails = "a@example.com,b@example.com") {
  const f = new FormData();
  f.set("email", emails);
  f.set("role", "member");
  f.set(
    "grants",
    JSON.stringify([{ workspaceId: workspace, permission: "read" }]),
  );
  return f;
}
beforeEach(() => {
  vi.clearAllMocks();
  m.workspace.mockResolvedValue({
    orgId: workspace,
    userId: "owner",
    role: "owner",
    plan: "team",
    legacyProSeats: 0,
  });
  m.sql.mockResolvedValue([]);
  m.validate.mockResolvedValue(undefined);
  m.reserve.mockResolvedValue(undefined);
  m.seats.mockResolvedValue(1);
  m.invite.mockImplementation(async (_o, _a, email) => ({
    email,
    url: "https://example.com/invite",
    emailed: true,
  }));
});
it("rejects any invalid email before inviting anyone", async () => {
  expect(await inviteAction(null, form("a@example.com,wrong"))).toMatchObject({
    ok: false,
  });
  expect(m.invite).not.toHaveBeenCalled();
});
it("deduplicates a batch and applies the same role and workspace scopes", async () => {
  const result = await inviteAction(
    null,
    form("A@example.com; a@example.com b@example.com"),
  );
  expect(result).toMatchObject({
    ok: true,
    invites: [{ email: "a@example.com" }, { email: "b@example.com" }],
  });
  expect(m.invite).toHaveBeenCalledTimes(2);
  expect(m.invite.mock.calls[0][6]).toEqual([
    { workspaceId: workspace, permission: "read" },
  ]);
});
it("returns every successful link and every failure in a partial batch", async () => {
  m.invite.mockRejectedValueOnce(new Error("mail"));
  const result = await inviteAction(null, form());
  expect(result).toMatchObject({
    ok: true,
    invites: [{ email: "b@example.com" }],
    failures: [{ email: "a@example.com" }],
  });
});
it("denies administrator role escalation", async () => {
  m.workspace.mockResolvedValue({
    role: "admin",
    plan: "team",
    orgId: workspace,
  });
  const f = form();
  f.set("role", "admin");
  expect(await inviteAction(null, f)).toMatchObject({ ok: false });
  expect(m.invite).not.toHaveBeenCalled();
});
it("requires confirmation before member access writes", async () => {
  const f = form();
  f.set("userId", workspace);
  f.set("expectedRole", "member");
  expect(await updateMemberAccessAction(null, f)).toMatchObject({
    ok: false,
    error: "Confirm this access change first.",
  });
  expect(m.sql).not.toHaveBeenCalled();
});
it("checks the batch invitation quota before inviting", async () => {
  m.reserve.mockRejectedValueOnce(new Error("quota"));
  const f = form();
  expect(await inviteAction(null, f)).toMatchObject({ ok: false });
  expect(m.invite).not.toHaveBeenCalled();
});
