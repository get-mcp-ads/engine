import { describe, expect, it } from "vitest";
import type { Sql } from "../src/db";
import { sourceScope, sourcesOverview } from "../src/plugin-account";
import type { BoundAccount, Env } from "../src/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";
const MINE = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";
const ADMIN_LOGIN = "66666666-6666-4666-8666-666666666666";
const MEMBER_LOGIN = "77777777-7777-4777-8777-777777777777";
const env: Env = { TOKEN_ENCRYPTION_KEY: "b".repeat(64) };
const member: BoundAccount = {
  orgId: ORG, userId: MEMBER, clerkUserId: "user_member", plan: "enterprise", orgCreatedAt: "2026-10-01", dev: false,
  workspaces: [{ id: MINE, name: "Client A", permission: "read" }], workspaceId: MINE, permission: "read",
};
const connections = [
  { id: ADMIN_LOGIN, platform: "meta_ads", status: "active", label: "Agency", account_ids: ["a1", "a2"], metadata: { available: [{ id: "a1", label: "Client B" }, { id: "a2", label: "Client A" }, { id: "a3", label: "Unticked" }] }, updated_at: "2026-11-01", created_at: "2026-10-01", created_by: ADMIN },
  { id: MEMBER_LOGIN, platform: "meta_ads", status: "active", label: "Mine", account_ids: [], metadata: { available: [{ id: "m1", label: "My account" }, { id: "a1", label: "Client B" }] }, updated_at: "2026-11-02", created_at: "2026-10-02", created_by: MEMBER },
];

function database(role: string) {
  return (async (parts: TemplateStringsArray) => {
    const text = parts.join("?");
    if (text.includes("SELECT role FROM memberships")) return [{ role }];
    if (text.includes("FROM workspaces WHERE org_id")) return [{ id: MINE }, { id: OTHER }];
    if (text.includes("SELECT extra_accounts, extra_seats FROM orgs")) return [{ extra_accounts: 0, extra_seats: 0 }];
    if (text.includes("FROM ad_connections")) return connections;
    if (text.includes("NOT (workspace_id::text = ANY")) return [{ platform: "meta_ads", account_id: "a1" }];
    if (text.includes("FROM workspace_accounts")) return [{ platform: "meta_ads", account_id: "a2" }];
    throw new Error(`unexpected query: ${text.slice(0, 80)}`);
  }) as unknown as Sql;
}

describe("get_sources for a Member", () => {
  it("manages sources in their own workspaces", async () => {
    expect(await sourceScope(database("member"), member)).toMatchObject({ manage: true, owner: MEMBER, workspaces: [MINE] });
    expect(await sourceScope(database("member"), { ...member, workspaces: [], workspaceId: undefined })).toMatchObject({ manage: false, owner: null });
  });

  it("shows their own logins, their workspace's accounts and their own unused inventory, never another client's", async () => {
    const overview = await sourcesOverview(database("member"), member, env);
    expect(overview.canManage).toBe(true);
    const meta = overview.platforms.find((p) => p.platform === "meta_ads")!;
    expect(meta.connections).toEqual([{ id: MEMBER_LOGIN, label: "Mine", status: "active", accounts: 0 }]);
    expect(meta.accounts.map((a) => [a.id, a.selected]).sort()).toEqual([["a2", true], ["m1", false]]);
    expect(meta.status).toBe("connected");
  });
});
