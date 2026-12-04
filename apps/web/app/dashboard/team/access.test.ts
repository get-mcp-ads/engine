// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  invite: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("../team-actions", () => ({
  updateMemberAccessAction: mocks.update,
  inviteAction: mocks.invite,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
import { MemberAccess } from "./member-access";
import { InviteForm } from "./invite-form";
let root: Root, container: HTMLDivElement;
const a = "11111111-1111-4111-8111-111111111111",
  b = "22222222-2222-4222-8222-222222222222";
const workspaces = [
  { id: a, name: "Atelier" },
  { id: b, name: "Halvane" },
];
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (
    this: Element,
    s: string,
  ) {
    return s.includes(":fullscreen") ? false : matches.call(this, s);
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.hasPointerCapture = () => false;
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  mocks.update.mockResolvedValue({ ok: true, message: "Saved" });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function button(name: string) {
  const e = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (e) =>
      e.textContent?.trim() === name || e.getAttribute("aria-label") === name,
  );
  expect(e, `Missing ${name}`).toBeDefined();
  return e!;
}
async function click(e: HTMLElement) {
  await act(async () => e.click());
}
async function select(label: string, value: string) {
  const e = button(label);
  await act(async () =>
    e.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await click(
    [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (e) => e.textContent === value,
    )!,
  );
}
async function member(owner = true) {
  await act(async () =>
    root.render(
      React.createElement(MemberAccess, {
        userId: "person",
        who: "Alice",
        role: "member",
        grants: [{ workspaceId: a, permission: "read" }],
        workspaces,
        owner,
      }),
    ),
  );
  await click(button("Manage access"));
}
describe("member access confirmation", () => {
  it("does not submit a role selection until its confirmation", async () => {
    await member();
    await select("Member", "Administrator");
    expect(mocks.update).not.toHaveBeenCalled();
    await click(button("Review changes"));
    expect(document.body.textContent).toContain("Member → Administrator");
    expect(mocks.update).not.toHaveBeenCalled();
    await click(button("Confirm changes"));
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0][1].get("role")).toBe("admin");
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
  it("explains owner transfer and does nothing on cancel", async () => {
    await member();
    await select("Member", "Owner — transfer ownership");
    await click(button("Review changes"));
    expect(document.body.textContent).toContain(
      "You will become an Administrator",
    );
    await click(button("Back"));
    await click(button("Cancel"));
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("saves multiple workspaces and displays failure without closing", async () => {
    mocks.update.mockResolvedValue({
      ok: false,
      error: "Access could not be updated.",
    });
    await member();
    await click(
      document.querySelector('[role="checkbox"][aria-label="Halvane"]')!,
    );
    await click(button("Review changes"));
    expect(document.body.textContent).toContain("Access to 2 workspaces");
    await click(button("Confirm changes"));
    expect(
      JSON.parse(mocks.update.mock.calls[0][1].get("grants")),
    ).toHaveLength(2);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "could not be updated",
    );
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
  it("does not offer owner/admin escalation to administrators", async () => {
    await member(false);
    await act(async () =>
      button("Member").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      ),
    );
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(1);
  });
  it("invites a batch with its selected workspace permissions", async () => {
    mocks.invite.mockResolvedValue({
      ok: true,
      message: "2 invitations created.",
      invites: [],
      failures: [],
    });
    await act(async () =>
      root.render(
        React.createElement(InviteForm, {
          roles: ["admin", "member"],
          workspaces,
        }),
      ),
    );
    const input = document.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(input, "a@example.com; b@example.com");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(
      document.querySelector('[role="checkbox"][aria-label="Atelier"]')!,
    );
    await click(
      document.querySelector('[role="checkbox"][aria-label="Halvane"]')!,
    );
    await click(button("Invite 2 people"));
    expect(mocks.invite).toHaveBeenCalledOnce();
    const form = mocks.invite.mock.calls[0][1];
    expect(form.get("email")).toBe("a@example.com; b@example.com");
    expect(JSON.parse(form.get("grants"))).toHaveLength(2);
  });
});
