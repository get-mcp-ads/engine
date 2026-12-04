// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh }) }));
vi.mock("@/components/ui/dropdown-menu", async () => {
  const { createElement: h, Fragment } = await import("react");
  const pass = ({ children }: { children?: unknown }) => h(Fragment, null, children as never);
  return {
    DropdownMenu: pass,
    DropdownMenuTrigger: pass,
    DropdownMenuContent: pass,
    DropdownMenuItem: ({ children, onSelect }: { children?: unknown; onSelect?: (e: Event) => void }) =>
      h("button", { role: "menuitem", type: "button", onClick: () => onSelect?.(new Event("select")) }, children as never),
  };
});
import { CloudConnector, type MediaConnection } from "./cloud-connector";
import { tenantFrom } from "./sharepoint-connector";

const own: MediaConnection = { id: "55555555-5555-4555-8555-555555555555", provider: "sharepoint", label: "studio@agency.example", scopes: ["composio:one_drive"], tenant: null };
const client: MediaConnection = { id: "66666666-6666-4666-8666-666666666666", provider: "sharepoint", label: "studio@agency.example · northpeak", scopes: ["composio:one_drive"], tenant: "northpeak" };
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  refresh.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function render(extra: Partial<Parameters<typeof CloudConnector>[0]> = {}) {
  await act(async () => root.render(createElement(CloudConnector, {
    provider: "sharepoint", connections: [], admin: true, canSelect: true, limit: 25, batchBytes: 1, workspaceId: "w", ...extra,
  })));
}
const button = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll<HTMLButtonElement>("button:not([role=menuitem])")].find(b => b.textContent?.trim() === label);
const starts = () => [...host.querySelectorAll<HTMLFormElement>('form[action="/api/launcher-sources/sharepoint/start"]')];
const tenantOf = (form: HTMLFormElement) => (form.querySelector('input[name="tenant"]') as HTMLInputElement | null)?.value ?? null;
const type = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("reading a client organization", () => {
  it.each([
    ["northpeak", "northpeak"],
    ["  NorthPeak  ", "northpeak"],
    ["northpeak.sharepoint.com", "northpeak"],
    ["https://northpeak.sharepoint.com/:f:/s/Media/EaBc?e=1", "northpeak"],
    ["https://northpeak-my.sharepoint.com/personal/x", "northpeak"],
    ["northpeak.onmicrosoft.com", "northpeak"],
  ])("%s gives %s", (value, tenant) => expect(tenantFrom(value)).toBe(tenant));

  it.each(["", "https://1drv.ms/f/s!abc", "north peak", "example.com/folder"])("%s gives nothing", (value) => {
    expect(tenantFrom(value)).toBeNull();
  });
});

describe("SharePoint and OneDrive", () => {
  it("connects in one click to the person's own account, without a tenant", async () => {
    await render();
    expect(host.querySelector('[aria-label="SharePoint connection"]')?.textContent).toContain("Images and videos from SharePoint and OneDrive links");
    expect(host.textContent).toContain("Not connected");
    const [form] = starts();
    expect(form.method).toBe("post");
    expect(form.textContent).toBe("Connect SharePoint");
    expect(tenantOf(form)).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("offers a client's organization and posts its name read from a pasted link", async () => {
    await render();
    await act(async () => button("Client organization…")!.click());
    const field = host.querySelector<HTMLInputElement>("#sharepoint-organization")!;
    expect(document.activeElement).toBe(field);
    await act(async () => type(field, "https://northpeak.sharepoint.com/:f:/s/Media/EaBc"));
    const form = field.closest("form")!;
    expect(tenantOf(form)).toBe("northpeak");
    expect(form.querySelector('button[type="submit"]')?.textContent).toBe("Connect");
    expect(form.textContent).toContain("Microsoft may ask northpeak’s IT administrator to approve Get MCP Ads once.");
  });

  it("refuses an address it cannot read, says why and keeps the person in the field", async () => {
    await render();
    await act(async () => button("Client organization…")!.click());
    const field = host.querySelector<HTMLInputElement>("#sharepoint-organization")!;
    await act(async () => type(field, "example.com/folder"));
    const form = field.closest("form")!;
    const submitted = new Event("submit", { bubbles: true, cancelable: true });
    await act(async () => { form.dispatchEvent(submitted); });
    expect(submitted.defaultPrevented).toBe(true);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(host.querySelector("#sharepoint-organization-error")?.textContent).toContain(".sharepoint.com");
    expect(tenantOf(form)).toBeNull();
  });

  it("lists every connection with its organization and a menu of its own", async () => {
    await render({ connections: [client, own] });
    const list = host.querySelector('[aria-label="Connected Microsoft accounts"]')!;
    const rows = [...list.querySelectorAll("li")];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("studio@agency.example");
    expect(rows[0].textContent).toContain("northpeak.sharepoint.com");
    expect(rows[1].textContent).not.toContain(".sharepoint.com");
    expect(host.querySelector('[aria-label="Manage studio@agency.example · northpeak"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Manage studio@agency.example"]')).not.toBeNull();
    expect(host.textContent).toContain("Paste a SharePoint or OneDrive link in Claude or ChatGPT.");
  });

  it("connects another organization once one is connected, own account when the field is left empty", async () => {
    await render({ connections: [client] });
    expect(starts()).toHaveLength(0);
    await act(async () => button("Connect another")!.click());
    const [form] = starts();
    expect(tenantOf(form)).toBeNull();
    expect(form.textContent).toContain("Leave it empty for your own account.");
    await act(async () => type(host.querySelector<HTMLInputElement>("#sharepoint-organization")!, "acmeretail"));
    expect(tenantOf(form)).toBe("acmeretail");
    await act(async () => button("Cancel")!.click());
    expect(starts()).toHaveLength(0);
    expect(button("Connect another")).toBeTruthy();
  });

  it("disconnects the chosen connection only, after a confirmation that names its organization", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ disconnected: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    await render({ connections: [own, client] });
    const items = [...host.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items).toHaveLength(2);
    await act(async () => items[1].click());
    const group = host.querySelector('[role="group"][aria-label="Disconnect studio@agency.example · northpeak"]');
    expect(group?.textContent).toContain("Disconnect studio@agency.example from northpeak?");
    expect(group?.textContent).toContain("Links on northpeak.sharepoint.com stop working in Claude and ChatGPT until it is connected again.");
    await act(async () => button("Disconnect")!.click());
    expect(fetcher).toHaveBeenCalledWith("/api/launcher-sources/sharepoint/disconnect", expect.objectContaining({ method: "POST", body: JSON.stringify({ connectionId: client.id }) }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("keeps the confirmation and says why when a disconnection fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Workspace administrator required." }), { status: 403 })));
    await render({ connections: [own] });
    await act(async () => (host.querySelector('[role="menuitem"]') as HTMLElement).click());
    await act(async () => button("Disconnect")!.click());
    expect(host.querySelector('[role="group"] [role="alert"]')?.textContent).toBe("Workspace administrator required.");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("puts the requested organization one click away when the conversation sends the person here", async () => {
    await render({ connections: [own], initialOpen: true, tenant: "NorthPeak" });
    const [form] = starts();
    expect(tenantOf(form)).toBe("northpeak");
    expect(form.textContent).toContain("Your conversation has a link on northpeak.sharepoint.com.");
    expect(form.textContent).toContain("Microsoft may ask northpeak’s IT administrator to approve Get MCP Ads once.");
    expect(form.getAttribute("aria-label")).toBe("Connect northpeak");
    const connect = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(connect.textContent).toBe("Connect");
    expect(connect.getAttribute("data-variant") ?? connect.className).toMatch(/brand/);
    expect(document.activeElement).toBe(connect);
    expect(button("Connect another")).toBeUndefined();
  });

  it("does not push when the requested organization is already connected", async () => {
    await render({ connections: [client], initialOpen: true, tenant: "northpeak" });
    expect(starts()).toHaveLength(0);
    expect(host.textContent).not.toContain("Your conversation has a link");
    expect(host.textContent).toContain("Paste a SharePoint or OneDrive link in Claude or ChatGPT.");
  });

  it("ignores a requested organization it cannot read", async () => {
    await render({ initialOpen: true, tenant: "not a tenant" });
    const [form] = starts();
    expect(tenantOf(form)).toBeNull();
    expect(form.textContent).toBe("Connect SharePoint");
  });

  it("tells a member who connects the requested organization, without a form", async () => {
    await render({ admin: false, initialOpen: true, tenant: "northpeak" });
    expect(starts()).toHaveLength(0);
    expect(host.textContent).toContain("Your workspace owner or administrator can connect northpeak.sharepoint.com.");
  });

  it("keeps the connections from a member's menu and offers nothing to connect", async () => {
    await render({ admin: false, connections: [own] });
    expect(host.querySelector('[role="menuitem"]')).toBeNull();
    expect(button("Connect another")).toBeUndefined();
    expect(host.textContent).toContain("studio@agency.example");
  });

  it("says a failed sign-in even beside connections already here", async () => {
    await render({ connections: [own], initialOpen: true, status: "cancelled" });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Connection cancelled. You can try again when you’re ready.");
  });

  it("says when new connections are unavailable instead of offering a start that would fail", async () => {
    await render({ canConnect: false });
    expect(host.textContent).toContain("New connections are temporarily unavailable.");
    expect(starts()).toHaveLength(0);
  });
});
