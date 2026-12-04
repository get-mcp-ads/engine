// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ action: vi.fn(), refresh: vi.fn() }));
vi.mock("./actions", () => ({ workspaceAction: mocks.action }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh, push: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
import { WorkspaceManager } from "./workspace-manager";
import type { WorkspaceManagerProps } from "./model";
let root: Root, container: HTMLDivElement, props: WorkspaceManagerProps;
const a = "11111111-1111-4111-8111-111111111111",
  b = "22222222-2222-4222-8222-222222222222";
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
  mocks.action.mockResolvedValue({ message: "Saved." });
  props = {
    activeId: a,
    userId: "owner",
    role: "owner",
    enterprise: true,
    team: true,
    limit: 30,
    workspaces: [
      { id: a, name: "Halvane", is_default: true },
      { id: b, name: "Atelier", is_default: false },
    ],
    accounts: [
      {
        platform: "meta_ads",
        account_id: "act_a",
        workspace_id: a,
        name: "Halvane France",
        currency: "EUR",
      },
      {
        platform: "google_ads",
        account_id: "123",
        workspace_id: a,
        name: "Halvane Search",
        currency: "EUR",
      },
      {
        platform: "meta_ads",
        account_id: "act_b",
        workspace_id: b,
        name: "Atelier France",
        currency: "EUR",
      },
      {
        platform: "tiktok_ads",
        account_id: "456",
        workspace_id: b,
        name: "Atelier Video",
        currency: null,
      },
    ],
    people: [
      {
        user_id: "owner",
        name: "Jordan",
        email: "owner@example.test",
        role: "owner",
      },
      {
        user_id: "admin",
        name: "Marie",
        email: "admin@example.test",
        role: "admin",
      },
      {
        user_id: "member",
        name: "Alice",
        email: "alice@example.test",
        role: "member",
      },
    ],
    grants: [{ user_id: "member", workspace_id: a, permission: "read" }],
  };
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
async function render() {
  await act(async () =>
    root.render(React.createElement(WorkspaceManager, props)),
  );
}
function el<T extends HTMLElement = HTMLElement>(s: string) {
  const e = document.querySelector<T>(s);
  expect(e, `Missing ${s}`).not.toBeNull();
  return e!;
}
function button(name: string) {
  const e = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (e) =>
      e.getAttribute("aria-label") === name || e.textContent?.trim() === name,
  );
  expect(e, `Missing button ${name}`).toBeDefined();
  return e!;
}
async function click(e: HTMLElement) {
  await act(async () => e.click());
}
async function key(e: HTMLElement, k: string) {
  await act(async () =>
    e.dispatchEvent(
      new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }),
    ),
  );
}
async function input(e: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(e, value);
    e.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function people() {
  const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (e) => e.textContent?.startsWith("People"),
  )!;
  await act(async () =>
    tab.dispatchEvent(
      new MouseEvent("mousedown", { button: 0, bubbles: true }),
    ),
  );
}
async function option(text: string) {
  const node = [
    ...document.querySelectorAll<HTMLElement>('[role="option"]'),
  ].find((e) => e.textContent === text);
  expect(node).toBeDefined();
  await click(node!);
}

describe("workspace management interactions", () => {
  it("searches real account names and platforms without leaking other workspaces into the list", async () => {
    await render();
    const list = () => el('ul[aria-label="Accounts in Halvane"]').textContent;
    expect(list()).toContain("Halvane France");
    expect(list()).not.toContain("Atelier France");
    await input(el('input[aria-label="Search accounts"]'), "google");
    expect(list()).toContain("Halvane Search");
    expect(list()).not.toContain("Halvane France");
  });
  it("makes inherited full access visible and saves only the chosen Member permission", async () => {
    await render();
    await people();
    expect(
      el('ul[aria-label="People in Halvane"]').textContent?.match(/Full access/g),
    ).toHaveLength(2);
    await key(button("Access for Alice"), "Enter");
    await option("Read + Write");
    const form = mocks.action.mock.calls[0][1] as FormData;
    expect(Object.fromEntries(form)).toEqual({
      action: "grant",
      workspaceId: a,
      userId: "member",
      permission: "write",
    });
    expect(button("Access for Alice").textContent).toContain("Read + Write");
    expect(mocks.refresh).toHaveBeenCalled();
  });
  it("retains the saved permission and explains a failed update", async () => {
    mocks.action.mockResolvedValue({
      error: "Your access changed. Reload this page.",
    });
    await render();
    await people();
    await key(button("Access for Alice"), "Enter");
    await option("No access");
    expect(button("Access for Alice").textContent).toContain("Read only");
    expect(el('[role="alert"]').textContent).toContain("Your access changed");
  });
  it("requires an explicit selection and confirmation before moving accounts", async () => {
    await render();
    await click(button("Add accounts"));
    expect(mocks.action).not.toHaveBeenCalled();
    await click(button("Add Atelier France"));
    await click(button("Add Atelier Video"));
    expect(el('[role="dialog"]').textContent).toContain("Ads keep running");
    expect(mocks.action).not.toHaveBeenCalled();
    await click(button("Move 2 accounts"));
    const form = mocks.action.mock.calls[0][1] as FormData;
    expect(form.get("action")).toBe("move_accounts");
    expect(form.get("workspaceId")).toBe(a);
    expect(JSON.parse(String(form.get("accounts")))).toEqual([
      { platform: "meta_ads", account_id: "act_b", workspace_id: b },
      { platform: "tiktok_ads", account_id: "456", workspace_id: b },
    ]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(el('ul[aria-label="Accounts in Halvane"]').textContent).toContain(
      "Atelier France",
    );
  });
  it("keeps a failed move visible without pretending accounts changed", async () => {
    mocks.action.mockResolvedValue({ error: "No accounts were moved." });
    await render();
    await click(button("Add accounts"));
    await click(button("Add Atelier France"));
    await click(button("Move 1 account"));
    expect(el('[role="alert"]').textContent).toBe("No accounts were moved.");
    expect(button("Add Atelier France").getAttribute("aria-checked")).toBe(
      "true",
    );
  });
  it("renames through a focused dialog with no permanent edit field", async () => {
    await render();
    expect(document.querySelector('input[name="name"]')).toBeNull();
    await key(button("Settings for Halvane"), "Enter");
    await click(
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (e) => e.textContent?.includes("Rename workspace"),
      )!,
    );
    expect(button("Save name").disabled).toBe(true);
    await input(el('input[name="name"]'), "Halvane Group");
    await act(async () => el<HTMLFormElement>("form").requestSubmit());
    expect(Object.fromEntries(mocks.action.mock.calls[0][1])).toEqual({
      action: "rename",
      workspaceId: a,
      name: "Halvane Group",
    });
    props = {
      ...props,
      workspaces: props.workspaces.map((w) =>
        w.id === a ? { ...w, name: "Halvane Group" } : w,
      ),
    };
    await render();
    expect(container.textContent).toContain("Halvane Group");
  });
  it("changes the workspace being managed without silently switching the active workspace", async () => {
    await render();
    await click(el("nav button:nth-child(2)"));
    expect(container.textContent).toContain("Atelier France");
    expect(button("Use workspace")).toBeDefined();
    expect(mocks.action).not.toHaveBeenCalled();
  });
  it("gives Members account visibility without any management controls", async () => {
    props = { ...props, role: "member", people: [], grants: [] };
    await render();
    expect(container.textContent).toContain("Halvane France");
    expect(
      document.querySelector('[aria-label="Move Halvane France"]'),
    ).toBeNull();
    expect(
      document.querySelector('[aria-label="Settings for Halvane"]'),
    ).toBeNull();
    expect(container.textContent).not.toContain("People");
  });
  it("keeps creation visible and opens the Enterprise upsell on Free", async () => {
    props = {
      ...props,
      enterprise: false,
      team: false,
      workspaces: props.workspaces.slice(0, 1),
    };
    await render();
    await click(
      [...document.querySelectorAll<HTMLButtonElement>("button")].find((e) =>
        e.textContent?.includes("Create workspace"),
      )!,
    );
    expect(el('[role="dialog"]').textContent).toContain("Available on Enterprise");
  });
});
