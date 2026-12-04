// @vitest-environment jsdom
import React, { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("@/app/dashboard/actions", () => ({ saveSelection: mocks.save }));

import { sourceState } from "@/components/app/source-status";
import type { HeldSource } from "@/lib/unlisted-sources";
import { AccountPicker, alsoIn } from "./account-picker";
import { SourceControl, SourceState } from "./source-cards";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function render(element: ReactElement) { await act(async () => root.render(element)); }
async function click(element: HTMLElement) { await act(async () => element.click()); }
function button(text: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  if (!found) throw Error(`Missing button: ${text}`);
  return found;
}

const meta = { id: "meta_ads", name: "Meta Ads", status: "live" } as unknown as HeldSource;
const accounts = ["1", "2", "3"].map((id) => ({ id, label: `Account ${id}`, detail: `act_${id}`, manager: false }));

describe("Sources card, per workspace", () => {
  it("never says Connected for a login with nothing ticked here", () => {
    const state = sourceState({ status: "active", accountIds: [] });
    const single = renderToStaticMarkup(createElement(SourceState, { state, accounts: 0, mayConnect: true }));
    const several = renderToStaticMarkup(createElement(SourceState, { state, accounts: 0, mayConnect: true, perWorkspace: true }));
    expect(single).toContain("Not connected");
    expect(single).toContain("no account chosen yet");
    expect(several).toContain("Not connected in this workspace");
    expect(several).not.toContain("no account chosen yet");
  });

  it("keeps Connected with the count once something is reachable here", () => {
    const html = renderToStaticMarkup(createElement(SourceState, { state: "live", accounts: 3, mayConnect: true, perWorkspace: true }));
    const text = html.replace(/<[^>]+>/g, "");
    expect(text).toContain("Connected");
    expect(text).toContain("3 ad accounts");
  });

  it("draws Choose accounts as a line when the login already serves another workspace", () => {
    const fault = renderToStaticMarkup(createElement(SourceControl, { source: meta, state: "empty", accounts: 0, mayConnect: true, mayPick: true }));
    const elsewhere = renderToStaticMarkup(createElement(SourceControl, { source: meta, state: "empty", accounts: 0, mayConnect: true, mayPick: true, usedElsewhere: true }));
    expect(fault).toContain("Choose accounts");
    expect(fault).toMatch(/class="[^"]*\bbg-brand\b/);
    expect(elsewhere).toContain("Choose accounts");
    expect(elsewhere).not.toMatch(/class="[^"]*\bbg-brand\b/);
    expect(elsewhere).toContain("app:border-border-rule");
  });
});

describe("Account picker, per workspace", () => {
  it("names the other workspaces an account is reachable in", () => {
    expect(alsoIn(["Demo"])).toBe("Also in Demo");
    expect(alsoIn(["Demo", "Acme"])).toBe("Also in Demo and Acme");
    expect(alsoIn(["Demo", "Acme", "Zeta"])).toBe("Also in Demo and 2 more");
  });

  it("posts the workspace on screen and keeps accounts from elsewhere tickable", async () => {
    mocks.save.mockResolvedValueOnce({ ok: true });
    await render(createElement(AccountPicker, {
      platform: "meta_ads",
      available: accounts,
      selected: [],
      workspace: "ws_get",
      workspaceName: "Get MCP Ads",
      elsewhere: { "2": ["Demo"] },
    }));
    const row = document.querySelector('label[for="meta_ads-2"]')!;
    expect(row.textContent).toContain("Also in Demo");
    expect(document.querySelector('label[for="meta_ads-1"]')!.textContent).not.toContain("Also in");
    await click(document.getElementById("meta_ads-2")!);
    await click(button("Save"));
    const sent = mocks.save.mock.calls[0][1] as FormData;
    expect(sent.get("workspace")).toBe("ws_get");
    expect(sent.getAll("account")).toEqual(["2"]);
  });

  it("says unticking only removes access here", async () => {
    await render(createElement(AccountPicker, {
      platform: "meta_ads",
      available: accounts,
      selected: ["2"],
      workspace: "ws_get",
      workspaceName: "Get MCP Ads",
      elsewhere: { "2": ["Demo"] },
    }));
    await click(document.getElementById("meta_ads-2")!);
    expect(document.body.textContent).toContain("Revoking removes access in Get MCP Ads on the next call:");
    expect(document.body.textContent).toContain("Other workspaces keep their access.");
  });
});
