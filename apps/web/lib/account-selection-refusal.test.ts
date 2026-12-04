import { describe, expect, it, vi } from "vitest";
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: vi.fn() }));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ listConnections: vi.fn() }));
import { refusedAccounts } from "./account-selection";

const available = [
  { id: "1", label: "Client A" },
  { id: "2", label: "Client B" },
  { id: "767", label: "Barbara Bui", manager: true },
];

describe("refusedAccounts", () => {
  it("accepts a selection of reachable accounts", () => {
    expect(refusedAccounts(available, ["1", "2"])).toBeNull();
  });

  it("names a manager account and says what to do", () => {
    const message = refusedAccounts(available, ["1", "767"]);
    expect(message).toContain("Barbara Bui (767) is a manager account");
    expect(message).toContain("Tick the accounts under it instead.");
    expect(message).toContain("Nothing was changed.");
  });

  it("names an account that is no longer reachable", () => {
    const message = refusedAccounts(available, ["1", "999"]);
    expect(message).toContain("999 is no longer reachable with this login");
    expect(message).toContain("fully set up");
  });

  it("names both kinds together, and caps a long list", () => {
    const message = refusedAccounts(available, ["767", "a", "b", "c", "d", "e", "f", "g"]);
    expect(message).toContain("is a manager account");
    expect(message).toContain("a, b, c, d, e and 2 more are no longer reachable");
    expect(message).toContain("Untick them and save again.");
  });
});
