// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CLOUD_SCOPES } from "@get-mcp-ads/db/launcher";
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
import { CloudConnector } from "./cloud-connector";
let root: Root, host: HTMLDivElement;
const account = (id: string, label: string) => ({ id, provider: "dropbox" as const, label, scopes: [...CLOUD_SCOPES.dropbox] });
const first = account("11111111-1111-4111-8111-111111111111", "media@example.test"),
  second = account("22222222-2222-4222-8222-222222222222", "second@example.test");
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ entries: [], cursor: null })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
it("asks for an account only when needed and opens the chosen one's files right after that choice", async () => {
  await act(async () => root.render(createElement(CloudConnector, {
    provider: "dropbox", connections: [first, second], admin: true, canSelect: true, limit: 200, batchBytes: 1e10,
  })));
  const choose = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Choose media");
  await act(async () => choose!.click());
  expect(fetch).not.toHaveBeenCalled();
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("Choose the account you want to use.");
  expect(dialog.textContent).toContain("second@example.test");
  const rows = [...dialog.querySelectorAll("button")].filter((b) => b.textContent?.includes("Choose media"));
  await act(async () => rows[1].click());
  await act(async () => Promise.resolve());
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe("/api/launcher-sources/dropbox/picker");
  expect(JSON.parse(init!.body as string)).toMatchObject({ action: "list", connectionId: second.id });
});
