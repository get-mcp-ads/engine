import { describe, expect, it } from "vitest";
import { preflight } from "../src/gateway";
import type { BoundAccount } from "../src/types";

const account: BoundAccount = {
  orgId: "00000000-0000-4000-8000-000000000001",
  clerkUserId: "user_owner",
  userId: "00000000-0000-4000-8000-000000000002",
  plan: "enterprise",
  orgCreatedAt: new Date(0).toISOString(),
  dev: false,
  workspaces: [
    { id: "00000000-0000-4000-8000-000000000003", name: "Main", permission: "read" },
    { id: "00000000-0000-4000-8000-000000000004", name: "Client A", permission: "read" },
  ],
};
const readOnly = { ...account, readOnly: true };
const refusedAsReadOnly = (name: string, who: BoundAccount, args: Record<string, unknown> = {}) =>
  JSON.stringify(preflight(name, who, args) ?? {}).includes("READ_ONLY");

describe("read only access tokens", () => {
  it("refuses workspace-free changes that a workspace check would miss", () => {
    for (const name of ["invite_teammate", "manage_clients", "connect_source", "disconnect_source", "select_ad_accounts", "update_plugin_settings", "remember", "note_event"]) {
      expect(refusedAsReadOnly(name, readOnly), name).toBe(true);
    }
  });

  it("refuses platform writes, launches and uploads, directly or through the router", () => {
    for (const name of ["meta_update_campaign_budget", "google_ads_create_campaign", "publish_campaign_launch", "prepare_launcher_upload", "meta_upload_ad_image"]) {
      expect(refusedAsReadOnly(name, readOnly), name).toBe(true);
    }
    expect(refusedAsReadOnly("run_write_tool", readOnly, { name: "meta_update_campaign_status", arguments: {} })).toBe(true);
  });

  it("lets reads through, reporting that starts provider jobs included", () => {
    for (const name of ["list_accounts", "meta_get_insights", "get_capabilities", "get_creative_performance", "get_creative_trends", "open_creative_view"]) {
      expect(refusedAsReadOnly(name, readOnly), name).toBe(false);
    }
  });

  it("tells a single workspace token to make a token with Write, not to ask an administrator", () => {
    const single: BoundAccount = { ...account, workspaces: [account.workspaces![0]], workspaceId: account.workspaces![0].id, permission: "read", readOnly: true, writableMember: true };
    const text = JSON.stringify(preflight("remember", single, { action: "add", text: "x" }));
    expect(text).toContain("This access token is read only");
    expect(text).not.toContain("Ask an administrator");
  });

  it("sends a member who can only read to an administrator, not to a new token", () => {
    const single: BoundAccount = { ...account, workspaces: [account.workspaces![0]], workspaceId: account.workspaces![0].id, permission: "read", readOnly: true };
    const text = JSON.stringify(preflight("remember", single, { action: "add", text: "x" }));
    expect(text).toContain("Ask an administrator");
    expect(text).not.toContain("This access token is read only");
    expect(refusedAsReadOnly("open_creative_view", single)).toBe(false);
  });

  it("changes nothing for a token without the flag", () => {
    expect(refusedAsReadOnly("invite_teammate", account)).toBe(false);
  });
});
