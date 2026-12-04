// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Workspace } from "@/lib/workspace";
import { CLOUD_SCOPES } from "@get-mcp-ads/db/launcher";

const mocks = vi.hoisted(() => ({ sql: vi.fn() }));
vi.mock("@/lib/data-api", () => ({ dataSql: mocks.sql }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("./sheets-connection", () => ({ SheetsConnection: () => null }));
import { MediaConnections } from "./media-connections";

const workspace = {
  orgId: "11111111-1111-4111-8111-111111111111", workspaceId: "workspace", plan: "pro", role: "owner", permission: "write",
} as Workspace;
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.sql.mockResolvedValue([]);
  vi.stubEnv("LAUNCHER_FIGMA_CLIENT_ID", "fixture-id");
  vi.stubEnv("LAUNCHER_FIGMA_CLIENT_SECRET", "fixture-secret");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllEnvs();
});
async function render(extra: { source?: string; status?: string; connection?: string; tenant?: string } = {}) {
  const view = await MediaConnections({ workspace, ...extra });
  await act(async () => root.render(view));
}

it.each(["CLIENT_ID", "CLIENT_SECRET"])("hides Figma if %s is missing", async part => {
  vi.stubEnv("LAUNCHER_FIGMA_" + part, "");
  await render();
  expect(host.textContent).not.toContain("Figma");
});

it("shows Figma disabled until new consent is opened", async () => {
  await render({ source: "figma" });
  const connect = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Connect Figma");
  expect(connect?.disabled).toBe(true);
  expect(document.querySelector('form[action="/api/launcher-sources/figma/start"]')).toBeNull();
});

it("offers Figma to every organization once new consent is opened", async () => {
  vi.stubEnv("LAUNCHER_FIGMA_ENABLED", "true");
  await render({ source: "figma" });
  expect(document.querySelector('form[action="/api/launcher-sources/figma/start"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Figma connection"] [data-slot="badge"]')).toBeNull();
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("beta");
});

it("keeps existing Figma media selectable when the credentials are withdrawn", async () => {
  vi.stubEnv("LAUNCHER_FIGMA_CLIENT_SECRET", "");
  mocks.sql.mockResolvedValue([{
    id: "11111111-1111-4111-8111-111111111111", provider: "figma",
    label: "design@example.test", scopes: [...CLOUD_SCOPES.figma],
  }]);
  await render({ source: "figma", status: "not-configured" });
  expect(host.textContent).toContain("design@example.test");
  expect(document.querySelector('form[action="/api/launcher-sources/figma/start"]')).toBeNull();
  const choose = [...document.querySelectorAll("button")].find(button =>
    button.textContent?.trim() === "Choose media" && button.closest('[role="dialog"]'),
  );
  expect(choose).toBeTruthy();
  await act(async () => choose!.click());
  expect(document.querySelector('input[placeholder="https://www.figma.com/design/…"]')).not.toBeNull();
});

describe("Frame.io", () => {
  const frameio = {
    id: "33333333-3333-4333-8333-333333333333", provider: "frameio",
    label: "editor@example.test", scopes: [...CLOUD_SCOPES.frameio],
  };
  const credentials = () => {
    vi.stubEnv("LAUNCHER_FRAMEIO_CLIENT_ID", "fixture-id");
    vi.stubEnv("LAUNCHER_FRAMEIO_CLIENT_SECRET", "fixture-secret");
  };
  const intro = () => host.querySelector("#file-connections + p")?.textContent;

  it.each(["CLIENT_ID", "CLIENT_SECRET"])("stays hidden while %s is missing", async (part) => {
    credentials();
    vi.stubEnv("LAUNCHER_FRAMEIO_" + part, "");
    await render();
    expect(host.textContent).not.toContain("Frame.io");
    expect(intro()).toBe("Send reports to Sheets. Bring media from Drive, Dropbox, Figma or Keepeek into your conversation.");
  });

  it("is offered, named in the intro and connected through its own route once configured", async () => {
    credentials();
    await render({ source: "frameio" });
    expect(intro()).toBe("Send reports to Sheets. Bring media from Drive, Dropbox, Figma, Frame.io or Keepeek into your conversation.");
    expect(host.querySelector('[aria-label="Frame.io connection"]')?.textContent).toContain("Videos and images from a share link or your projects");
    expect(document.querySelector('form[action="/api/launcher-sources/frameio/start"]')).not.toBeNull();
    const board = host.querySelector("#file-connections ~ div")!;
    expect(board.className).toContain("lg:grid-cols-6");
    const cards = [...board.children];
    expect(cards.map(card => card.className.match(/lg:col-span-\d/)?.[0])).toEqual([
      "lg:col-span-2", "lg:col-span-2", "lg:col-span-2", "lg:col-span-3", "lg:col-span-3",
    ]);
  });

  it("says which Adobe ID to use when Frame.io cannot confirm the account", async () => {
    credentials();
    await render({ source: "frameio", status: "identity-unavailable" });
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(
      "Frame.io could not confirm this account. Sign in with the Adobe ID you use for Frame.io, then try again.",
    );
  });

  it("opens the link field and the projects of a connected account", async () => {
    credentials();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ entries: [], cursor: null })));
    mocks.sql.mockResolvedValue([frameio]);
    try {
      await render({ source: "frameio", connection: frameio.id });
      expect(host.textContent).toContain("editor@example.test");
      expect(document.querySelector('[role="dialog"] #frameio-link')).not.toBeNull();
      expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)).toMatchObject({
        action: "list", connectionId: frameio.id, workspaceId: workspace.workspaceId, location: "",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("stays listed for a workspace that connected it, after the credentials are withdrawn", async () => {
    mocks.sql.mockResolvedValue([frameio]);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ entries: [], cursor: null })));
    try {
      await render();
      expect(host.querySelector('[aria-label="Frame.io connection"]')).not.toBeNull();
      expect(document.querySelector('form[action="/api/launcher-sources/frameio/start"]')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Keepeek", () => {
  const keepeek = {
    id: "44444444-4444-4444-8444-444444444444", provider: "keepeek",
    label: "api-media · northpeak.keepeek.com", scopes: [],
  };
  const dialog = () => document.querySelector('[role="dialog"]');
  const field = (id: string) => document.getElementById(id) as HTMLInputElement | null;
  const type = (input: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  async function fill(password = "s3cret-pass") {
    type(field("keepeek-instance")!, "northpeak.keepeek.com");
    type(field("keepeek-login")!, "api-media");
    type(field("keepeek-password")!, password);
    const form = field("keepeek-instance")!.closest("form")!;
    await act(async () => { form.requestSubmit(); });
  }
  afterEach(() => vi.unstubAllGlobals());

  it("lands the chat's link on the account form, never on an OAuth start", async () => {
    await render({ source: "keepeek" });
    expect(host.querySelector('[aria-label="Keepeek connection"]')?.textContent).toContain("Videos and images from your Keepeek folders");
    expect(dialog()?.textContent).toContain("API account of your Keepeek, which your Keepeek administrator creates");
    expect(dialog()?.textContent).toContain("read access and permalinks");
    expect(field("keepeek-instance")).not.toBeNull();
    expect(field("keepeek-login")?.type).toBe("text");
    expect(field("keepeek-password")?.type).toBe("password");
    expect(document.activeElement).toBe(field("keepeek-instance"));
    expect(host.querySelector('[aria-label="Keepeek connection"] [data-slot="badge"]')?.textContent).toBe("Beta");
    expect(dialog()?.querySelector('[data-slot="dialog-title"] [data-slot="badge"]')?.textContent).toBe("Beta");
    expect(dialog()?.textContent).toContain("Keepeek is in beta and may not work perfectly yet.");
    expect(document.querySelector('form[action="/api/launcher-sources/keepeek/start"]')).toBeNull();
  });

  it("sends the three fields as JSON, then empties the password and says it is connected", async () => {
    const fetch = vi.fn(async () => Response.json({ connected: true, connectionId: keepeek.id, label: keepeek.label }));
    vi.stubGlobal("fetch", fetch);
    await render({ source: "keepeek" });
    await fill();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/launcher-sources/keepeek/connect");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ instance: "northpeak.keepeek.com", login: "api-media", password: "s3cret-pass" });
    expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe("Keepeek is connected. Its media is ready to use from Claude or ChatGPT.");
    expect(field("keepeek-password")).toBeNull();
    expect(document.body.innerHTML).not.toContain("s3cret-pass");
  });

  it("says a refused account under the login and password, marks them and asks for the password again", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(
      { error: { code: "CREDENTIALS_REFUSED", message: "Keepeek refused this login and password." } }, { status: 401 },
    )));
    await render({ source: "keepeek" });
    await fill();
    expect(document.getElementById("keepeek-account-error")?.textContent).toBe("Keepeek refused this login and password.");
    expect(field("keepeek-password")?.getAttribute("aria-invalid")).toBe("true");
    expect(field("keepeek-password")?.value).toBe("");
    expect(field("keepeek-login")?.value).toBe("api-media");
    expect(document.activeElement).toBe(field("keepeek-password"));
  });

  it("says an unreadable address under the address field", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(
      { error: { code: "INSTANCE_UNREADABLE", message: "This address does not answer as a Keepeek. Check it, then retry." } }, { status: 400 },
    )));
    await render({ source: "keepeek" });
    await fill();
    expect(document.getElementById("keepeek-instance-error")?.textContent).toContain("does not answer as a Keepeek");
    expect(field("keepeek-instance")?.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field("keepeek-instance"));
  });

  it("lists a connected Keepeek with no media picker, and opens the form only on request", async () => {
    mocks.sql.mockResolvedValue([keepeek]);
    await render();
    const card = host.querySelector('[aria-label="Keepeek connection"]')!;
    expect(card.textContent).toContain(keepeek.label);
    expect(card.textContent).not.toContain("Choose media");
    const manage = card.querySelector('button[aria-label="Manage Keepeek accounts"]') as HTMLButtonElement;
    await act(async () => manage.click());
    expect(dialog()?.textContent).toContain(keepeek.label);
    expect(dialog()?.textContent).not.toContain("Choose media");
    expect(field("keepeek-instance")).toBeNull();
    const add = [...dialog()!.querySelectorAll("button")].find(b => b.textContent === "Connect or reconnect an account")!;
    await act(async () => add.click());
    expect(document.activeElement).toBe(field("keepeek-instance"));
  });

  it("tells a member who is not an administrator who can connect it", async () => {
    const member = { ...workspace, role: "member" } as Workspace;
    const view = await MediaConnections({ workspace: member, source: "keepeek" });
    await act(async () => root.render(view));
    expect(dialog()?.textContent).toContain("Your workspace owner or administrator can connect Keepeek.");
    expect(field("keepeek-instance")).toBeNull();
  });
});

describe("Google Drive", () => {
  const drive = () => host.querySelector('[aria-label="Google Drive connection"]');
  const composio = { id: "55555555-5555-4555-8555-555555555555", provider: "google_drive", label: "media@example.test", scopes: ["composio:googledrive"] };
  const picker = { id: "66666666-6666-4666-8666-666666666666", provider: "google_drive", label: "old@example.test", scopes: [...CLOUD_SCOPES.google_drive] };

  it("connects through Composio for every workspace once it is configured", async () => {
    vi.stubEnv("COMPOSIO_API_KEY", "fixture-key");
    vi.stubEnv("COMPOSIO_DRIVE_AUTH_CONFIG_ID", "fixture-config");
    await render();
    expect(drive()?.textContent).toContain("Images and videos from any Drive file or folder");
    expect(drive()?.querySelector('form[action="/api/launcher-sources/google_drive/start"]')).not.toBeNull();
    expect(drive()?.textContent).not.toContain("Choose media");
  });

  it("offers no start while Composio is not configured", async () => {
    vi.stubEnv("COMPOSIO_API_KEY", "");
    await render();
    expect(drive()?.textContent).toContain("New connections are temporarily unavailable.");
    expect(drive()?.querySelector("form")).toBeNull();
  });

  it("shows the Composio connection and never an older picker one", async () => {
    mocks.sql.mockResolvedValue([picker, composio]);
    await render();
    expect(drive()?.textContent).toContain("Connected · media@example.test");
    expect(drive()?.textContent).not.toContain("old@example.test");
  });

  it("reads as not connected when only an older picker connection is left", async () => {
    mocks.sql.mockResolvedValue([picker]);
    await render();
    expect(drive()?.textContent).toContain("Not connected");
    expect(drive()?.textContent).not.toContain("old@example.test");
  });
});

describe("SharePoint and OneDrive", () => {
  const microsoft = () => {
    vi.stubEnv("COMPOSIO_API_KEY", "fixture-key");
    vi.stubEnv("COMPOSIO_MICROSOFT_AUTH_CONFIG_ID", "fixture-config");
  };
  const intro = () => host.querySelector("#file-connections + p")?.textContent;

  it("stays hidden until Composio has a Microsoft configuration", async () => {
    await render();
    expect(host.querySelector('[aria-label="SharePoint connection"]')).toBeNull();
    expect(intro()).not.toContain("SharePoint");
  });

  it("names both products in the intro and lays six sources out as two rows of three", async () => {
    microsoft();
    vi.stubEnv("LAUNCHER_FRAMEIO_CLIENT_ID", "fixture-id");
    vi.stubEnv("LAUNCHER_FRAMEIO_CLIENT_SECRET", "fixture-secret");
    await render();
    expect(intro()).toBe("Send reports to Sheets. Bring media from Drive, Dropbox, Figma, Frame.io, Keepeek, SharePoint or OneDrive into your conversation.");
    expect(document.querySelector('form[action="/api/launcher-sources/sharepoint/start"]')).not.toBeNull();
    const board = host.querySelector("#file-connections ~ div")!;
    expect(board.className).not.toMatch(/lg:grid-cols-[246]/);
    expect([...board.children].some(card => /col-span/.test(card.className))).toBe(false);
  });

  it("lists only Composio Microsoft connections", async () => {
    microsoft();
    mocks.sql.mockResolvedValue([
      { id: "66666666-6666-4666-8666-666666666666", provider: "sharepoint", label: "studio@agency.example", scopes: ["composio:one_drive"] },
      { id: "77777777-7777-4777-8777-777777777777", provider: "sharepoint", label: "stale@agency.example", scopes: [] },
    ]);
    await render();
    const card = host.querySelector('[aria-label="SharePoint connection"]');
    expect(card?.textContent).toContain("studio@agency.example");
    expect(card?.textContent).not.toContain("stale@agency.example");
  });

  it("reads each connection's organization from its Microsoft account, never from another source", async () => {
    microsoft();
    mocks.sql.mockResolvedValue([
      { id: "66666666-6666-4666-8666-666666666666", provider: "sharepoint", label: "studio@agency.example · northpeak", scopes: ["composio:one_drive"], provider_account_id: "composio:northpeak.onmicrosoft.com:a1" },
      { id: "88888888-8888-4888-8888-888888888888", provider: "sharepoint", label: "studio@agency.example", scopes: ["composio:one_drive"], provider_account_id: "composio:common:a1" },
    ]);
    await render();
    const rows = [...host.querySelectorAll('[aria-label="Connected Microsoft accounts"] li')];
    expect(rows.map(row => row.textContent)).toEqual(["studio@agency.examplenorthpeak.sharepoint.com", "studio@agency.example"]);
    expect(host.innerHTML).not.toContain("onmicrosoft");
  });

  it("hands the conversation's organization to the SharePoint card only", async () => {
    microsoft();
    await render({ source: "sharepoint", tenant: "northpeak" });
    const form = document.querySelector<HTMLFormElement>('form[action="/api/launcher-sources/sharepoint/start"]')!;
    expect((form.querySelector('input[name="tenant"]') as HTMLInputElement).value).toBe("northpeak");
    expect(form.textContent).toContain("northpeak.sharepoint.com");
  });

  it("ignores an organization sent with another source", async () => {
    microsoft();
    await render({ source: "google_drive", tenant: "northpeak" });
    expect(document.querySelector('input[name="tenant"]')).toBeNull();
  });
});
