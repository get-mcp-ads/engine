import { beforeEach, expect, it, vi } from "vitest";
const { currentUser, execute } = vi.hoisted(() => ({ currentUser: vi.fn(), execute: vi.fn() }));
vi.mock("@/lib/auth", () => ({ currentUser }));
vi.mock("./db", () => ({ db: () => ({ execute }) }));
import { consentIdentity } from "./oidc-identity";
beforeEach(() => { vi.resetAllMocks(); execute.mockResolvedValue([{ id: "user" }]); currentUser.mockResolvedValue({ id: "clerk", primaryEmailAddress: { emailAddress: "review@example.com", verification: { status: "verified" } } }); });
it("reads the primary email of the local account and binds it to the local authenticated user", async () => {
  expect(await consentIdentity("user", "openid email")).toEqual({ sub: "user", email: "review@example.com", email_verified: false });
  expect(execute).toHaveBeenCalledOnce();
});
it("does not assert verification of an unverified email", async () => {
  currentUser.mockResolvedValue({ id: "clerk", primaryEmailAddress: { emailAddress: "pending@example.com", verification: { status: "unverified" } } });
  expect((await consentIdentity("user", "openid email"))?.email_verified).toBe(false);
});
it("rejects a mismatched account or missing session", async () => {
  execute.mockResolvedValue([]); await expect(consentIdentity("other", "openid email")).rejects.toThrow("identity_mismatch");
  currentUser.mockResolvedValue(null); await expect(consentIdentity("user", "openid email")).rejects.toThrow("unauthenticated");
});
it("discloses no identity for MCP-only grants and no email without email scope", async () => {
  expect(await consentIdentity("user", "mcp")).toBeNull(); expect(currentUser).not.toHaveBeenCalled();
  expect(await consentIdentity("user", "openid")).toEqual({ sub: "user" });
});
