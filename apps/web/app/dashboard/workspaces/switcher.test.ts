// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  organization: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("./actions", () => ({ workspaceAction: mocks.workspace }));
vi.mock("../team-actions", () => ({
  switchWorkspaceAction: mocks.organization,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));
import {
  SEARCH_FROM,
  WorkspaceSwitcher,
  type WorkspaceSwitcherProps,
} from "@/components/app/workspace-switcher";
import { filterByName } from "@/components/app/workspace-search";
import {
  SidebarProvider,
  Sidebar,
  SidebarTrigger,
} from "@/components/ui/sidebar";

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
let root: Root;
let container: HTMLDivElement;
let props: WorkspaceSwitcherProps;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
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
    selector: string,
  ) {
    return selector.includes(":fullscreen")
      ? false
      : matches.call(this, selector);
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  mocks.workspace.mockResolvedValue({ message: "Saved." });
  mocks.organization.mockResolvedValue({
    ok: true,
    message: "Switched organization.",
  });
  props = {
    active: {
      orgId: first,
      orgName: "Studio",
      role: "owner",
      workspaceId: first,
      workspaceName: "Default",
    },
    organizations: [
      {
        orgId: first,
        orgName: "Studio",
        role: "owner",
        plan: "enterprise",
        createdAt: new Date(),
        extras: { accounts: 0, seats: 0 },
      },
    ],
    workspaces: [
      { id: first, name: "Default", is_default: true, permission: "write" },
    ],
    planLabel: "Enterprise",
    enterprise: true,
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function render(mobileShell = false) {
  await act(async () =>
    root.render(
      React.createElement(
        SidebarProvider,
        null,
        mobileShell
          ? React.createElement(
              React.Fragment,
              null,
              React.createElement(
                Sidebar,
                null,
                React.createElement(WorkspaceSwitcher, props),
              ),
              React.createElement(SidebarTrigger),
            )
          : React.createElement(WorkspaceSwitcher, props),
      ),
    ),
  );
}
function element<T extends HTMLElement>(selector: string): T {
  const value = document.querySelector<T>(selector);
  expect(value, `Missing ${selector}`).not.toBeNull();
  return value!;
}
const PANEL = '[data-slot="popover-content"]';
const TRIGGER = 'button[aria-haspopup="dialog"]';
function item(label: string): HTMLElement {
  const value = [
    ...document.querySelectorAll<HTMLElement>(
      `${PANEL} [role="option"], ${PANEL} button, ${PANEL} a`,
    ),
  ].find((node) => node.textContent?.includes(label));
  expect(value, `Missing panel item ${label}`).toBeDefined();
  return value!;
}
function options(): string[] {
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')].map(
    (node) => node.textContent ?? "",
  );
}
function highlighted(): string | undefined {
  return document.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
    ?.textContent ?? undefined;
}
async function key(target: HTMLElement, value: string) {
  await act(async () =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: value,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
}
async function click(target: HTMLElement) {
  await act(async () => target.click());
}
async function openMenu() {
  const trigger = element<HTMLButtonElement>(TRIGGER);
  await click(trigger);
  expect(document.querySelector(PANEL)).not.toBeNull();
  return trigger;
}
async function type(selector: string, value: string) {
  const input = element<HTMLInputElement>(selector);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function name(value: string) {
  await type('input[name="name"]', value);
}
async function submit() {
  await act(async () => element<HTMLFormElement>("form").requestSubmit());
}

describe("workspace selector interactions", () => {
  it("opens the panel with one organization and one workspace, without a search field, and restores keyboard focus", async () => {
    await render();
    const trigger = await openMenu();
    expect(document.querySelector('[role="combobox"]')).toBeNull();
    expect(document.activeElement).toBe(element('[role="listbox"]'));
    expect(item("Default").getAttribute("aria-current")).toBe("true");
    expect(item("Create workspace")).toBeDefined();
    expect(item("Manage workspaces").getAttribute("href")).toBe(
      "/dashboard/workspaces",
    );
    expect(document.body.textContent).not.toContain("Switch organization");
    await key(element('[role="listbox"]'), "Escape");
    expect(document.querySelector(PANEL)).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });
  it("switches directly to an authorized client workspace and refreshes the whole shell", async () => {
    props.workspaces.push({
      id: second,
      name: "Maison Atelier",
      is_default: false,
      permission: "write",
    });
    await render();
    await openMenu();
    await click(item("Maison Atelier"));
    expect(Object.fromEntries(mocks.workspace.mock.calls[0][1])).toEqual({
      action: "switch",
      workspaceId: second,
    });
    expect(mocks.organization).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith("/dashboard");
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(document.querySelector(PANEL)).toBeNull();
  });
  it("keeps a revoked-workspace error visible without navigating", async () => {
    props.workspaces.push({
      id: second,
      name: "Revoked",
      is_default: false,
      permission: "read",
    });
    mocks.workspace.mockResolvedValue({
      error: "This workspace is unavailable.",
    });
    await render();
    await openMenu();
    await click(item("Revoked"));
    expect(element('[role="alert"]').textContent).toBe(
      "This workspace is unavailable.",
    );
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it("preserves organization switching as a separate action", async () => {
    props.organizations.push({
      ...props.organizations[0],
      orgId: second,
      orgName: "Another organization",
      role: "admin",
    });
    await render();
    await openMenu();
    await click(item("Another organization"));
    expect(Object.fromEntries(mocks.organization.mock.calls[0][1])).toEqual({
      orgId: second,
    });
    expect(mocks.workspace).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith("/dashboard");
  });
  it.each(["Free", "Pro", "Team"])(
    "exposes the Enterprise upsell on %s, with a billing link for the Owner",
    async (plan) => {
      props.enterprise = false;
      props.planLabel = plan;
      await render();
      const trigger = await openMenu();
      expect(item("Create workspace").textContent).toContain("Enterprise");
      await click(item("Create workspace"));
      const dialog = element('[role="dialog"]');
      expect(dialog.textContent).toContain("Available on Enterprise");
      expect(dialog.querySelector("a")?.getAttribute("href")).toBe(
        "/dashboard/enterprise?source=feature-gate",
      );
      expect(dialog.querySelector("form")).toBeNull();
      expect(mocks.workspace).not.toHaveBeenCalled();
      await key(dialog, "Escape");
      await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    },
  );
  it("keeps the locked action visible to a Team Member and asks their Owner to upgrade", async () => {
    props.enterprise = false;
    props.planLabel = "Team";
    props.active.role = "member";
    props.workspaces[0].permission = "read";
    await render();
    await openMenu();
    expect(item("Default").textContent).toContain("Read only");
    await click(item("Create workspace"));
    const dialog = element('[role="dialog"]');
    expect(dialog.textContent).toContain(
      "Ask your organization owner to upgrade",
    );
    expect(dialog.querySelector("a")).toBeNull();
  });
  it("keeps creation discoverable for Enterprise Members but explains the required role", async () => {
    props.active.role = "member";
    props.workspaces = [];
    props.active.workspaceName = "No workspace assigned";
    await render();
    await openMenu();
    expect(document.body.textContent).toContain("No workspace assigned yet");
    await click(item("Create workspace"));
    expect(element('[role="dialog"]').textContent).toContain(
      "Ask an Owner or Admin",
    );
    expect(document.querySelector("form")).toBeNull();
    expect(mocks.workspace).not.toHaveBeenCalled();
  });
  it.each(["owner", "admin"] as const)(
    "creates a workspace from the dropdown as %s",
    async (role) => {
      props.active.role = role;
      await render();
      await openMenu();
      await click(item("Create workspace"));
      const button = element<HTMLButtonElement>('button[type="submit"]');
      expect(button.disabled).toBe(true);
      await name("   ");
      expect(button.disabled).toBe(true);
      await name("Maison Atelier");
      expect(button.disabled).toBe(false);
      await submit();
      expect(Object.fromEntries(mocks.workspace.mock.calls[0][1])).toEqual({
        action: "create",
        name: "Maison Atelier",
      });
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(mocks.push).toHaveBeenCalledWith("/dashboard/workspaces");
      expect(mocks.refresh).toHaveBeenCalledOnce();
    },
  );
  it("retains the proposed name on a quota error and allows retry", async () => {
    mocks.workspace.mockResolvedValueOnce({
      error: "Workspace limit reached.",
    });
    await render();
    await openMenu();
    await click(item("Create workspace"));
    await name("Maison Atelier");
    await submit();
    expect(element('[role="alert"]').textContent).toBe(
      "Workspace limit reached.",
    );
    expect(element<HTMLInputElement>('input[name="name"]').value).toBe(
      "Maison Atelier",
    );
    expect(mocks.push).not.toHaveBeenCalled();
    await submit();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
  it("updates the active title and menu entry after a rename without changing the workspace ID", async () => {
    await render();
    props = {
      ...props,
      active: { ...props.active, workspaceName: "Renamed" },
      workspaces: [{ ...props.workspaces[0], name: "Renamed" }],
    };
    await render();
    expect(element(TRIGGER).textContent).toContain(
      "Renamed",
    );
    await openMenu();
    expect(item("Renamed").getAttribute("aria-current")).toBe("true");
    expect(document.body.textContent).not.toContain("Default");
    expect(mocks.workspace).not.toHaveBeenCalled();
  });
  it("closes the mobile sidebar after creating a workspace", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    await render(true);
    await click(element('button[data-sidebar="trigger"]'));
    await openMenu();
    await click(item("Create workspace"));
    await name("Mobile client");
    await submit();
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"]')).toBeNull(),
    );
    expect(mocks.push).toHaveBeenCalledWith("/dashboard/workspaces");
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});

const CLIENTS = [
  "Default workspace",
  "Maison Atelier",
  "Baĭla",
  "Señor Supply",
  "Æther Studio",
  "Ångström Labs",
  "Saint-Clair",
  "Lab Baird",
  "Barbara Vale",
];
function agency() {
  props.active.orgName = "Northpeak Media";
  props.active.role = "admin";
  props.active.workspaceName = CLIENTS[0];
  props.workspaces = CLIENTS.map((client, index) => ({
    id: index ? `00000000-0000-4000-8000-00000000000${index}` : first,
    name: client,
    is_default: index === 0,
    permission: "write" as const,
  }));
}
const SEARCH = 'input[role="combobox"]';
async function find(value: string) {
  await type(SEARCH, value);
}

describe("workspace name matching", () => {
  const named = CLIENTS.map((name) => ({ name }));
  const names = (query: string) =>
    filterByName(named, query).map((entry) => entry.name);
  it("ignores case and accents", () => {
    expect(names("baila")).toEqual(["Baĭla"]);
    expect(names("BAĬLA")).toEqual(["Baĭla"]);
    expect(names("senor")).toEqual(["Señor Supply"]);
    expect(names("SEÑOR")).toEqual(["Señor Supply"]);
  });
  it("folds ligatures and ignores punctuation as a fallback", () => {
    expect(names("aether")).toEqual(["Æther Studio"]);
    expect(names("angstrom")).toEqual(["Ångström Labs"]);
    expect(names("saint clair")).toEqual(["Saint-Clair"]);
  });
  it("puts names that start with the query first, then word starts, then the rest, keeping server order within each", () => {
    expect(names("ba")).toEqual(["Baĭla", "Barbara Vale", "Lab Baird"]);
    expect(names("bai")).toEqual(["Baĭla", "Lab Baird"]);
  });
  it("returns everything for a blank query and nothing for a miss", () => {
    expect(names("   ")).toEqual(CLIENTS);
    expect(names("zzz")).toEqual([]);
  });
});

describe("workspace search in the selector", () => {
  it(`shows the search field from ${SEARCH_FROM} workspaces, focused on open, with every workspace listed`, async () => {
    agency();
    await render();
    await openMenu();
    expect(document.activeElement).toBe(element(SEARCH));
    expect(element(SEARCH).getAttribute("placeholder")).toBe(
      `Search ${CLIENTS.length} workspaces`,
    );
    expect(element(SEARCH).getAttribute("aria-label")).toBe(
      "Search workspaces",
    );
    expect(options()).toHaveLength(CLIENTS.length);
    expect(item("Default workspace").getAttribute("aria-current")).toBe(
      "true",
    );
    expect(highlighted()).toBeUndefined();
    expect(item("Create workspace")).toBeDefined();
    expect(item("Manage workspaces")).toBeDefined();
  });
  it(`has no search field under ${SEARCH_FROM} workspaces`, async () => {
    agency();
    props.workspaces = props.workspaces.slice(0, SEARCH_FROM - 1);
    await render();
    await openMenu();
    expect(document.querySelector(SEARCH)).toBeNull();
    expect(options()).toHaveLength(SEARCH_FROM - 1);
  });
  it("filters as you type, ignoring case and accents, and puts the best match under Enter", async () => {
    agency();
    await render();
    await openMenu();
    await find("BAILA");
    expect(options()).toEqual(["Baĭla"]);
    expect(highlighted()).toBe("Baĭla");
    await find("senor");
    expect(options()).toEqual(["Señor Supply"]);
    await key(element(SEARCH), "Enter");
    expect(Object.fromEntries(mocks.workspace.mock.calls[0][1])).toEqual({
      action: "switch",
      workspaceId: props.workspaces[3].id,
    });
    expect(mocks.push).toHaveBeenCalledWith("/dashboard");
    expect(document.querySelector(PANEL)).toBeNull();
  });
  it("moves through results with the arrow keys and switches with Enter", async () => {
    agency();
    await render();
    await openMenu();
    const search = element(SEARCH);
    await key(search, "ArrowDown");
    expect(highlighted()).toBe("Default workspace");
    expect(search.getAttribute("aria-activedescendant")).toBe(
      item("Default workspace").id,
    );
    await key(search, "ArrowUp");
    expect(highlighted()).toBe("Default workspace");
    await find("ba");
    expect(highlighted()).toBe("Baĭla");
    await key(search, "ArrowDown");
    await key(search, "ArrowDown");
    await key(search, "ArrowDown");
    expect(highlighted()).toBe("Lab Baird");
    await key(search, "ArrowUp");
    expect(highlighted()).toBe("Barbara Vale");
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(search);
    await key(search, "Enter");
    expect(Object.fromEntries(mocks.workspace.mock.calls[0][1])).toEqual({
      action: "switch",
      workspaceId: props.workspaces[8].id,
    });
  });
  it("closes without switching when Enter lands on the current workspace", async () => {
    agency();
    await render();
    await openMenu();
    await find("default");
    await key(element(SEARCH), "Enter");
    expect(mocks.workspace).not.toHaveBeenCalled();
    expect(document.querySelector(PANEL)).toBeNull();
  });
  it("says so in a few words when nothing matches", async () => {
    agency();
    await render();
    await openMenu();
    await find("zzz");
    expect(options()).toEqual([]);
    expect(element(PANEL).textContent).toContain("Nothing matches “zzz”");
    await key(element(SEARCH), "Enter");
    expect(mocks.workspace).not.toHaveBeenCalled();
    expect(item("Create workspace")).toBeDefined();
  });
  it("clears the field on the first Escape and closes on the second", async () => {
    agency();
    await render();
    const trigger = await openMenu();
    await find("vale");
    expect(options()).toEqual(["Barbara Vale"]);
    await key(element(SEARCH), "Escape");
    expect(element<HTMLInputElement>(SEARCH).value).toBe("");
    expect(options()).toHaveLength(CLIENTS.length);
    await key(element(SEARCH), "Escape");
    expect(document.querySelector(PANEL)).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });
  it("opens on an empty field each time", async () => {
    agency();
    await render();
    await openMenu();
    await find("vale");
    await key(element(SEARCH), "Escape");
    await key(element(SEARCH), "Escape");
    await openMenu();
    expect(element<HTMLInputElement>(SEARCH).value).toBe("");
    expect(options()).toHaveLength(CLIENTS.length);
  });
  it("drives the list from the keyboard without a search field", async () => {
    props.workspaces.push({
      id: second,
      name: "Maison Atelier",
      is_default: false,
      permission: "write",
    });
    await render();
    await openMenu();
    const list = element('[role="listbox"]');
    await key(list, "End");
    expect(highlighted()).toBe("Maison Atelier");
    expect(list.getAttribute("aria-activedescendant")).toBe(
      item("Maison Atelier").id,
    );
    await key(list, "Home");
    expect(highlighted()).toBe("Default");
    await key(list, "ArrowDown");
    await key(list, "Enter");
    expect(Object.fromEntries(mocks.workspace.mock.calls[0][1])).toEqual({
      action: "switch",
      workspaceId: second,
    });
  });
  it("caps the list at the whole rows that fit the available height", async () => {
    agency();
    const style = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((node, pseudo) => {
      const computed = style(node, pseudo);
      if (!(node as HTMLElement).matches?.(PANEL)) return computed;
      return new Proxy(computed, {
        get(target, property) {
          if (property === "getPropertyValue")
            return (name: string) =>
              name === "--radix-popover-content-available-height"
                ? "300px"
                : target.getPropertyValue(name);
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute("role") === "option") return 32;
        if (this.getAttribute("role") === "listbox")
          return this.children.length * 32;
        if (this.matches(PANEL)) return CLIENTS.length * 32 + 130;
        return 0;
      },
    );
    await render();
    await openMenu();
    expect(element('[role="listbox"]').style.maxHeight).toBe("160px");
  });
});
