import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ create: vi.fn(), revoke: vi.fn(), revalidated: [] as string[] }));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => state.revalidated.push(path) }));
vi.mock("@/lib/auth", () => ({ auth: { protect: async () => ({ userId: "local_user" }) } }));
vi.mock("@/lib/workspace", () => ({ requireWorkspace: async () => ({ orgId: "org_1", userId: "user_1" }) }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: async () => [] }));
vi.mock("@/lib/relay-keys", async (original) => ({ ...(await original<object>()), createRelayKey: state.create, revokeRelayKey: state.revoke }));

import { RelayKeyError } from "@/lib/relay-keys";
import { createRelayKeyAction, revokeRelayKeyAction } from "./actions";

beforeEach(() => { state.create.mockReset(); state.revoke.mockReset(); state.revalidated = []; });

describe("relay key actions", () => {
  it("creates a key for the signed-in person and shows it once", async () => {
    state.create.mockResolvedValue({ id: "k1", secret: "gmk_secret", endpoint: "https://engine.example.com/mcp" });
    expect(await createRelayKeyAction(null, new FormData())).toEqual({ ok: true, id: "k1", secret: "gmk_secret", endpoint: "https://engine.example.com/mcp" });
    expect(state.create).toHaveBeenCalledWith(expect.anything(), { orgId: "org_1", userId: "user_1" });
    expect(state.revalidated).toEqual(["/dashboard/cloud"]);
  });

  it("explains a refused creation and hides unexpected errors", async () => {
    state.create.mockRejectedValueOnce(new RelayKeyError("You already have 10 relay keys. Revoke one you no longer use first."));
    expect(await createRelayKeyAction(null, new FormData())).toEqual({ ok: false, error: expect.stringContaining("Revoke one") });
    state.create.mockRejectedValueOnce(new Error("connection reset"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await createRelayKeyAction(null, new FormData())).toEqual({ ok: false, error: "The key could not be created. Try again." });
  });

  it("revokes only through the owner's scope", async () => {
    const form = new FormData();
    form.set("id", "0b0c7a6e-1f6e-4c64-9d39-3f4b8f3f0a11");
    state.revoke.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await revokeRelayKeyAction(null, form)).toEqual({ ok: true });
    expect(state.revoke).toHaveBeenCalledWith(expect.anything(), { orgId: "org_1", userId: "user_1", id: "0b0c7a6e-1f6e-4c64-9d39-3f4b8f3f0a11" });
    expect(await revokeRelayKeyAction(null, form)).toEqual({ ok: false, error: "This key is already revoked or does not exist." });
  });
});
