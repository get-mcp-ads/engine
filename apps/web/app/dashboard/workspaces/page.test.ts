import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  list: vi.fn(),
  sql: vi.fn(),
}));
vi.mock("@/lib/workspace", () => ({
  requireWorkspace: mocks.actor,
  listClientWorkspaces: mocks.list,
}));
vi.mock("@/lib/workspace-db", () => ({ workspaceSql: mocks.sql }));
vi.mock("./actions", () => ({ workspaceAction: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
import WorkspacesPage from "./page";
const id = "11111111-1111-4111-8111-111111111111";
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  mocks.actor.mockResolvedValue({
    role: "owner",
    plan: "enterprise",
    orgId: id,
    workspaceId: id,
    userId: "owner",
    extras: { accounts: 2 },
  });
  mocks.list.mockResolvedValue([]);
  mocks.sql.mockResolvedValue([]);
});
describe("workspace management loading", () => {
  it("loads provider labels and all roles within this organization's workspaces", async () => {
    mocks.sql
      .mockResolvedValueOnce([{ id, name: "Maison Atelier", is_default: true }])
      .mockResolvedValueOnce([
        {
          platform: "meta_ads",
          account_id: "act_demo",
          workspace_id: id,
          name: "Atelier France",
          currency: "EUR",
        },
      ])
      .mockResolvedValueOnce([
        {
          user_id: "owner",
          name: "Alex",
          email: "alex@example.test",
          role: "owner",
        },
      ])
      .mockResolvedValueOnce([]);
    const html = renderToStaticMarkup(await WorkspacesPage());
    expect(html).toContain("Atelier France");
    expect(html).toContain("Meta Ads");
    expect(html).toContain("Ad accounts");
    expect(html).toContain("People");
    expect(html).toContain("Create workspace");
    expect(html).not.toContain("<select");
    const accountQuery = mocks.sql.mock.calls[1];
    expect(accountQuery[0].join("?")).toContain("c.org_id=a.org_id");
    expect(accountQuery).toContain(id);
    expect(accountQuery).toContain(JSON.stringify([id]));
    expect(mocks.sql.mock.calls[2][0].join("?")).not.toContain(
      "m.role='member'",
    );
  });
  it("shows locked creation on Team", async () => {
    mocks.actor.mockResolvedValue({
      role: "owner",
      plan: "team",
      orgId: id,
      extras: { accounts: 0 },
    });
    const html = renderToStaticMarkup(await WorkspacesPage());
    expect(html).toContain("Create workspace");
    expect(html).toContain("Enterprise");
  });
  it("does not read any organization's accounts or people for an unassigned Member", async () => {
    mocks.actor.mockResolvedValue({
      role: "member",
      plan: "team",
      orgId: id,
      userId: "member",
      extras: { accounts: 0 },
    });
    const html = renderToStaticMarkup(await WorkspacesPage());
    expect(html).toContain("No workspace assigned yet");
    expect(html).not.toContain("People");
    expect(mocks.sql).not.toHaveBeenCalled();
    expect(mocks.list).toHaveBeenCalledWith(id, "member");
  });
  it("only loads a Member's authorized workspaces and never the organization member list", async () => {
    mocks.actor.mockResolvedValue({
      role: "member",
      plan: "enterprise",
      orgId: "org",
      userId: "member",
      workspaceId: id,
      extras: { accounts: 0 },
    });
    mocks.list.mockResolvedValue([
      { id, name: "Allowed client", is_default: false, permission: "read" },
    ]);
    mocks.sql.mockResolvedValue([
      {
        platform: "meta_ads",
        account_id: "a",
        workspace_id: id,
        name: "Allowed account",
        currency: null,
      },
    ]);
    const html = renderToStaticMarkup(await WorkspacesPage());
    expect(html).toContain("Allowed account");
    expect(html).toContain("Read only");
    expect(html).not.toContain("Move Allowed account");
    expect(html).not.toContain("Search people");
    expect(mocks.sql).toHaveBeenCalledTimes(1);
    expect(mocks.sql.mock.calls[0]).toContain(JSON.stringify([id]));
  });
});
