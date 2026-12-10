// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AccessTokenRecord } from "@/lib/access-tokens-shared";

const actions = vi.hoisted(() => ({
  createAccessTokenAction: vi.fn(),
  revokeAccessTokenAction: vi.fn(),
}));
vi.mock("./token-actions", () => actions);

const { AccessTokens } = await import("./access-tokens");

const WORKSPACES = [
  { id: "11111111-1111-4111-8111-111111111111", name: "Acme Retail" },
  { id: "22222222-2222-4222-8222-222222222222", name: "Nordic Outdoor" },
];
const AGENT: AccessTokenRecord = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "Reporting agent",
  allWorkspaces: true,
  workspaceIds: WORKSPACES.map((w) => w.id),
  write: true,
  expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString(),
  lastUsedAt: null,
  createdAt: new Date().toISOString(),
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  actions.createAccessTokenAction.mockReset();
  actions.revokeAccessTokenAction.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

const mount = (tokens: AccessTokenRecord[], workspaces = WORKSPACES) =>
  act(() => {
    root.render(createElement(AccessTokens, { tokens, workspaces, endpoint: "https://mcp.example.com/mcp", allowed: true }));
  });
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(label)) as HTMLButtonElement;
const click = (element: Element) => act(() => (element as HTMLElement).click());
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("access tokens section", () => {
  it("says what a token is for when there is none", () => {
    mount([]);
    expect(document.body.textContent).toContain("No token yet");
    expect(button("Create token")).toBeTruthy();
  });

  it("lists a token with its reach and dates", () => {
    mount([AGENT]);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Reporting agent");
    expect(text).toContain("All workspaces · Read and write");
    expect(text).toContain("Active");
  });

  it("creates a read only token over one workspace and shows it once", async () => {
    actions.createAccessTokenAction.mockResolvedValue({
      ok: true,
      token: "gma_pat_secret",
      record: { ...AGENT, allWorkspaces: false, workspaceIds: [WORKSPACES[0].id], write: false },
    });
    mount([]);
    click(button("Create token"));
    expect(document.body.textContent).toContain("New access token");
    expect(document.body.textContent).toContain("All workspaces · Read and write · 90 days");

    type(document.querySelector("input[placeholder^='n8n']") as HTMLInputElement, "Reporting agent");
    const boxes = [...document.querySelectorAll("[role='checkbox']")] as HTMLElement[];
    const nordic = boxes.find((b) => b.closest("label")?.textContent?.includes("Nordic Outdoor"))!;
    const write = boxes.find((b) => b.closest("label")?.textContent?.startsWith("Write"))!;
    click(nordic);
    click(write);
    click(button("Never"));
    expect(document.body.textContent).toContain("1 workspace · Read only · No expiry");

    await act(async () => {
      (document.querySelector("form") as HTMLFormElement).requestSubmit();
    });
    expect(actions.createAccessTokenAction).toHaveBeenCalledWith({
      name: "Reporting agent",
      allWorkspaces: false,
      workspaceIds: [WORKSPACES[0].id],
      write: false,
      expiry: "never",
    });
    expect(document.body.textContent).toContain("Copy this token now");
    expect(document.body.textContent).toContain("gma_pat_secret");
    expect(document.body.textContent).toContain("Authorization: Bearer gma_pat_secret");
  });

  it("keeps a hand-picked list even when every box ends up ticked", async () => {
    actions.createAccessTokenAction.mockResolvedValue({ ok: false, error: "stop" });
    mount([]);
    click(button("Create token"));
    type(document.querySelector("input[placeholder^='n8n']") as HTMLInputElement, "n8n");
    const nordic = () =>
      ([...document.querySelectorAll("[role='checkbox']")] as HTMLElement[]).find((b) => b.closest("label")?.textContent?.includes("Nordic Outdoor"))!;
    click(nordic());
    click(nordic());
    expect(document.body.textContent).toContain("2 workspaces · Read and write · 90 days");
    await act(async () => {
      (document.querySelector("form") as HTMLFormElement).requestSubmit();
    });
    expect(actions.createAccessTokenAction).toHaveBeenCalledWith(
      expect.objectContaining({ allWorkspaces: false, workspaceIds: WORKSPACES.map((w) => w.id) }),
    );
    expect(document.body.textContent).toContain("stop");
  });

  it("hides the workspace choice when there is only one", () => {
    mount([], [WORKSPACES[0]]);
    click(button("Create token"));
    expect(document.body.textContent).not.toContain("All workspaces");
    expect(document.body.textContent).toContain("Read and write · 90 days");
  });

  it("revokes after confirmation", async () => {
    actions.revokeAccessTokenAction.mockResolvedValue({ ok: true });
    mount([AGENT]);
    click(button("Revoke"));
    expect(document.body.textContent).toContain("Revoke this token?");
    const confirm = [...document.querySelectorAll("[role='dialog'] button")].find((b) => b.textContent?.trim() === "Revoke")!;
    await act(async () => (confirm as HTMLElement).click());
    expect(actions.revokeAccessTokenAction).toHaveBeenCalledWith(AGENT.id);
  });
});
