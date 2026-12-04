// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AccountGrant } from "@get-mcp-ads/data";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  accessPayload,
  KeyAccessSheet,
  KeyBuilder,
  keyReach,
  KeyRows,
  removedAccounts,
  type KeyAccess,
  type KeyRecord,
  type NewKey,
} from "./key-parts";

const meta = (id: string): AccountGrant => ({ source: "meta_ads", account_id: id });
const SELECTION = [meta("1"), meta("2"), { source: "tiktok_ads" as const, account_id: "9" }];

const key = (over: Partial<KeyRecord> = {}): KeyRecord => ({
  id: "k1",
  name: "Nightly sync",
  prefix: "gma_live_ab",
  account_scope: "listed",
  accounts: [meta("1")],
  ...over,
});

describe("keyReach", () => {
  it("names a workspace key by what it follows, not by today's count", () => {
    expect(keyReach(key({ account_scope: "workspace", accounts: [] }), SELECTION)).toBe(
      "All selected accounts",
    );
  });

  it("counts a listed key against the selection, so drift shows", () => {
    expect(keyReach(key({ accounts: [meta("1"), meta("2")] }), SELECTION)).toBe("2 of 3 accounts");
  });

  it("does not count a listed account that is no longer selected", () => {
    expect(keyReach(key({ accounts: [meta("1"), meta("gone")] }), SELECTION)).toBe(
      "1 of 3 accounts",
    );
  });

  it("falls back to the bare count when the selection could not be read", () => {
    expect(keyReach(key({ accounts: [meta("1"), meta("2")] }), null)).toBe("2 accounts");
    expect(keyReach(key(), null)).toBe("1 account");
  });

  it("treats a key made before scopes existed as listed", () => {
    expect(keyReach(key({ account_scope: undefined }), SELECTION)).toBe("1 of 3 accounts");
  });
});

describe("accessPayload", () => {
  it("sends no list with a workspace key, which the server requires", () => {
    expect(accessPayload({ accountScope: "workspace", accounts: [meta("1")] })).toEqual({
      account_scope: "workspace",
      accounts: [],
    });
  });

  it("sends the list with a listed key", () => {
    expect(accessPayload({ accountScope: "listed", accounts: [meta("1")] })).toEqual({
      account_scope: "listed",
      accounts: [meta("1")],
    });
  });
});

describe("removedAccounts", () => {
  const all: KeyAccess = { accountScope: "workspace", accounts: [] };

  it("counts what a list leaves out when a workspace key is narrowed", () => {
    expect(removedAccounts(all, { accountScope: "listed", accounts: [meta("1")] }, SELECTION)).toEqual([
      "meta_ads:2",
      "tiktok_ads:9",
    ]);
  });

  it("never counts a widening", () => {
    expect(removedAccounts({ accountScope: "listed", accounts: [meta("1")] }, all, SELECTION)).toEqual([]);
  });

  it("ignores accounts that already reach nothing", () => {
    expect(
      removedAccounts(
        { accountScope: "listed", accounts: [meta("1"), meta("gone")] },
        { accountScope: "listed", accounts: [meta("1")] },
        SELECTION,
      ),
    ).toEqual([]);
  });
});

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

const render = (el: ReturnType<typeof createElement>) => act(() => root.render(el));
const radio = (label: string) =>
  [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) =>
    [...document.querySelectorAll("label")]
      .find((l) => l.htmlFor === r.id)
      ?.textContent?.includes(label),
  )!;
const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === text,
  )!;
const click = (el: HTMLElement) => act(() => el.click());
const accountBoxes = () =>
  [...document.querySelectorAll<HTMLElement>('[role="checkbox"]')].filter((c) =>
    /(meta_ads|tiktok_ads):/.test(c.id),
  );

describe("the key list", () => {
  it("prints each key's reach on its note line, and none for a revoked key", () => {
    render(
      createElement(KeyRows, {
        keys: [
          key({ id: "a", name: "All", account_scope: "workspace", accounts: [] }),
          key({ id: "b", name: "Two", accounts: [meta("1"), meta("2")] }),
          key({ id: "c", name: "Gone", revoked_at: "2026-11-01T00:00:00Z" }),
        ],
        fresh: null,
        selection: SELECTION,
        actions: () => null,
      }),
    );
    const rows = [...host.querySelectorAll('[role="listitem"]')].map((r) => r.textContent ?? "");
    expect(rows[0]).toContain("All selected accounts");
    expect(rows[1]).toContain("2 of 3 accounts");
    expect(rows[2]).not.toMatch(/account/);
  });
});

describe("the builder", () => {
  const props = (onCreate: (v: NewKey) => void = () => {}) => ({
    open: true,
    onOpenChange: () => {},
    accounts: SELECTION,
    labels: {},
    limits: null,
    busy: false,
    error: "",
    onCreate,
  });

  it("starts on All selected accounts, with no list to tick", () => {
    render(createElement(KeyBuilder, props()));
    expect(radio("All selected accounts").checked).toBe(true);
    expect(document.body.textContent).toContain("including accounts added later");
    expect(accountBoxes()).toHaveLength(0);

    click(radio("Specific accounts"));
    expect(accountBoxes()).toHaveLength(3);
  });

  it("creates a workspace key with an empty list", () => {
    const onCreate = vi.fn<(v: NewKey) => void>();
    render(createElement(KeyBuilder, props(onCreate)));
    const name = document.getElementById("key-name") as HTMLInputElement;
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(name, "Nightly sync");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click(button("Create key"));
    expect(onCreate).toHaveBeenCalledOnce();
    expect(onCreate.mock.calls[0][0]).toMatchObject({
      name: "Nightly sync",
      accountScope: "workspace",
      accounts: [],
    });
  });
});

describe("the editor", () => {
  const open = (record: KeyRecord, onSave = vi.fn<(v: KeyAccess) => void>()) => {
    render(
      createElement(KeyAccessSheet, {
        open: true,
        onOpenChange: () => {},
        record,
        accounts: SELECTION,
        labels: {},
        busy: false,
        error: "",
        onSave,
      }),
    );
    return onSave;
  };

  it("says the secret does not change, before anything is saved", () => {
    open(key());
    expect(document.body.textContent).toContain("The secret does not change.");
  });

  it("starts from the key as it is and saves only a change", () => {
    const onSave = open(key({ accounts: [meta("1"), meta("gone")] }));
    expect(radio("Specific accounts").checked).toBe(true);
    const ticked = accountBoxes().filter((c) => c.getAttribute("data-state") === "checked");
    expect(ticked.map((c) => c.id.slice(c.id.indexOf("meta_ads:")))).toEqual(["meta_ads:1"]);
    expect(button("Save").disabled).toBe(true);

    click(radio("All selected accounts"));
    expect(button("Save").disabled).toBe(false);
    click(button("Save"));
    expect(onSave.mock.calls[0][0].accountScope).toBe("workspace");
  });

  it("says what narrowing a workspace key takes away", () => {
    open(key({ account_scope: "workspace", accounts: [] }));
    expect(document.body.textContent).not.toContain("will stop");
    click(radio("Specific accounts"));
    expect(button("Save").disabled).toBe(true);
    expect(document.body.textContent).toContain("Exports and calls on 3 removed accounts will stop.");
  });
});

describe("the console", () => {
  const SOURCE = readFileSync(join(__dirname, "../data/data-console.tsx"), "utf8");

  it("changes a key's accounts with PATCH, on the key's own path", () => {
    expect(SOURCE).toContain('api(`admin/keys/${k.id}`, accessPayload(values), "PATCH")');
  });

  it("does not offer Edit accounts on an expired key, which the server refuses", () => {
    expect(SOURCE).toMatch(/k\.expired \? null : \(\s*<DropdownMenuItem[\s\S]*?Edit accounts/);
  });
});
