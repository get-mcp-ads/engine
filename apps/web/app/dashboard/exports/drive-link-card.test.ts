// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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

const linked: MediaConnection = { id: "44444444-4444-4444-8444-444444444444", provider: "google_drive", label: "alex@example.test", scopes: ["composio:googledrive"] };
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
    provider: "google_drive", connections: [], admin: true, canSelect: true, limit: 25, batchBytes: 1, workspaceId: "w", ...extra,
  })));
}
const button = (label: string): HTMLButtonElement | undefined => [...document.querySelectorAll<HTMLButtonElement>("button:not([role=menuitem])")].find(b => b.textContent?.trim() === label);

it("offers a direct connection, without the picker dialog", async () => {
  await render();
  expect(host.textContent).toContain("Images and videos from any Drive file or folder");
  expect(host.textContent).toContain("Not connected");
  const form = host.querySelector('form[action="/api/launcher-sources/google_drive/start"]') as HTMLFormElement;
  expect(form.method).toBe("post");
  expect(form.textContent).toBe("Connect Google Drive");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(button("Choose media")).toBeUndefined();
});

it("tells a member who connects", async () => {
  await render({ admin: false });
  expect(host.textContent).toContain("Your workspace owner or administrator can connect Google Drive.");
  expect(host.querySelector("form")).toBeNull();
});

it("shows the connected account and where to use it", async () => {
  await render({ connections: [linked] });
  expect(host.textContent).toContain("Connected · alex@example.test");
  expect(host.textContent).toContain("Paste a Drive link in Claude or ChatGPT.");
  expect(host.querySelector("form")).toBeNull();
  expect(host.querySelector('[aria-label="Manage Google Drive"]')).not.toBeNull();
});

it("keeps the menu from a member", async () => {
  await render({ connections: [linked], admin: false });
  expect(host.textContent).toContain("Paste a Drive link in Claude or ChatGPT.");
  expect(host.querySelector('[aria-label="Manage Google Drive"]')).toBeNull();
});

it("disconnects after a confirmation in the card, then refreshes", async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ disconnected: true }), { status: 200 }));
  vi.stubGlobal("fetch", fetcher);
  await render({ connections: [linked] });
  expect(host.querySelector('[aria-label="Manage Google Drive"]')).not.toBeNull();
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(n => n.textContent === "Disconnect") as HTMLElement;
  await act(async () => item.click());
  const group = host.querySelector('[role="group"][aria-label="Disconnect Google Drive"]');
  expect(group?.textContent).toContain("Disconnect alex@example.test?");
  expect(host.textContent).not.toContain("Paste a Drive link");
  await act(async () => button("Cancel")!.click());
  expect(host.querySelector('[role="group"]')).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  await act(async () => ([...document.querySelectorAll('[role="menuitem"]')].find(n => n.textContent === "Disconnect") as HTMLElement).click());
  await act(async () => button("Disconnect")!.click());
  expect(fetcher).toHaveBeenCalledWith("/api/launcher-sources/google_drive/disconnect", expect.objectContaining({ method: "POST", body: JSON.stringify({ connectionId: linked.id }) }));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("says why a disconnection failed and keeps the confirmation", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Workspace administrator required." }), { status: 403 })));
  await render({ connections: [linked] });
  expect(host.querySelector('[aria-label="Manage Google Drive"]')).not.toBeNull();
  await act(async () => ([...document.querySelectorAll('[role="menuitem"]')].find(n => n.textContent === "Disconnect") as HTMLElement).click());
  await act(async () => button("Disconnect")!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Workspace administrator required.");
  expect(refresh).not.toHaveBeenCalled();
});

it("says when new connections are unavailable instead of offering a start that would fail", async () => {
  await render({ canConnect: false });
  expect(host.textContent).toContain("New connections are temporarily unavailable.");
  expect(host.querySelector("form")).toBeNull();
});

it("never opens the Google picker, even when the page lands on Drive", async () => {
  await render({ initialOpen: true, status: "cancelled" });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Connection cancelled. You can try again when you’re ready.");
  expect(button("Choose media")).toBeUndefined();
});
