// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FrameioSelection, isFrameioLink, type FrameioEntry } from "./frameio-selection";

let root: Root, host: HTMLDivElement;
const props = {
  connectionId: "11111111-1111-4111-8111-111111111111",
  workspaceId: "22222222-2222-4222-8222-222222222222",
  limit: 25,
  batchBytes: 2_000_000_000,
  onClose: vi.fn(),
};
const account = "a3000000-0000-4000-8000-000000000001";
const project = "b3000000-0000-4000-8000-000000000001";
const uuid = (prefix: string, n: number) => `${prefix}3000000-0000-4000-8000-00000000000${n}`;
const version = "2026-10-20T10:00:00Z";
const file = (n: number, name: string, byteLength = 2_000_000): FrameioEntry => ({
  id: `${account}:${uuid("d", n)}`, name, folder: false, version, accountId: account, byteLength,
  mimeType: name.endsWith(".mp4") ? "video/mp4" : "image/png",
});
const folder = (n: number, name: string): FrameioEntry => ({
  id: uuid("c", n), name, folder: true, mimeType: "", byteLength: 0, version: "", accountId: account,
  browse: `frameio:folder:${account}:${uuid("c", n)}`,
});
const share = "https://f.io/AbC123";
const fileLink = `https://next.frame.io/project/${project}/view/${uuid("d", 2)}`;
const pages: Record<string, { entries: FrameioEntry[]; cursor: string | null }> = {
  "": { entries: [folder(1, "UGC"), folder(2, "Brand")], cursor: null },
  [folder(1, "UGC").browse!]: { entries: [folder(3, "Hooks"), file(1, "hook_v1.mp4"), file(2, "still.png")], cursor: null },
  [folder(3, "Hooks").browse!]: { entries: [file(3, "hook_v2.mp4")], cursor: null },
  [share]: { entries: [file(4, "cut_a.mp4"), file(5, "cut_b.mp4"), folder(4, "Extras")], cursor: null },
  [fileLink]: { entries: [file(1, "hook_v1.mp4"), file(2, "still.png")], cursor: null },
};
const bodies = () => vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(init!.body as string));
const saves = () => bodies().filter((body) => body.action === "select");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    if (body.action === "select") return Response.json({ selectionId: "saved", count: body.files.length });
    const page = pages[body.location];
    return page ? Response.json(page) : Response.json({ error: "This Frame.io item is unavailable." }, { status: 400 });
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;
async function click(text: string) {
  expect(button(text), text).toBeTruthy();
  await act(async () => button(text).click());
}
async function tick(name: string) {
  const checkbox = host.querySelector<HTMLButtonElement>(`[aria-label="Select ${name}"]`);
  expect(checkbox, name).toBeTruthy();
  await act(async () => checkbox!.click());
}
const input = () => host.querySelector<HTMLInputElement>("#frameio-link")!;
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function paste(text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
  await act(async () => {
    input().dispatchEvent(event);
  });
}
async function render(extra: Partial<typeof props> = {}) {
  await act(async () => root.render(createElement(FrameioSelection, { ...props, ...extra })));
}
const here = () => host.querySelector('[aria-current="location"]')?.textContent;

it("lists projects on open, keeps ticks across folders, climbs back by the trail and saves the versions", async () => {
  await render();
  expect(bodies()[0]).toEqual({ action: "list", connectionId: props.connectionId, workspaceId: props.workspaceId, location: "" });
  expect(here()).toBe("Projects");
  await click("UGC");
  await tick("hook_v1.mp4");
  await click("Hooks");
  expect(here()).toBe("Hooks");
  await tick("hook_v2.mp4");
  expect(host.textContent).toContain("2 / 25 selected · 4 MB");
  const projects = host.querySelector("nav")!.querySelector("button")!;
  expect(projects.textContent).toBe("Projects");
  await act(async () => projects.click());
  expect(here()).toBe("Projects");
  expect(host.textContent).toContain("2 / 25 selected");
  await click("Use selection");
  expect(saves()).toEqual([expect.objectContaining({
    action: "select", connectionId: props.connectionId, workspaceId: props.workspaceId,
    files: [{ id: file(1, "").id, version }, { id: file(3, "").id, version }],
  })]);
  expect(host.querySelector("textarea")?.value).toContain("media selection saved");
});

it("opens a pasted share link at once and ticks the images and videos in it, not its folders", async () => {
  await render();
  await paste(share);
  expect(bodies().at(-1)).toMatchObject({ action: "list", location: share });
  expect(input().value).toBe(share);
  expect(here()).toBe("Your link");
  expect(host.querySelector('[role="status"]')?.textContent).toBe("2 files from your link are selected.");
  expect(host.textContent).toContain("2 / 25 selected");
  expect(button("Extras")).toBeTruthy();
  await click("Use selection");
  expect(saves()[0].files.map((f: { id: string }) => f.id)).toEqual([file(4, "").id, file(5, "").id]);
});

it("leaves ordinary text pasted into the field alone", async () => {
  await render();
  await paste("not a link");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("ticks only the file a file link points at, and adds it to what was already chosen", async () => {
  await render();
  await click("UGC");
  await tick("hook_v1.mp4");
  await type(fileLink);
  await click("Open");
  expect(host.querySelector('[role="status"]')?.textContent).toBe("still.png is selected.");
  expect(host.textContent).toContain("2 / 25 selected");
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Select hook_v1.mp4"]')?.dataset.state).toBe("checked");
});

it("ticks nothing when a link holds more than one lot takes, and says so", async () => {
  await render({ limit: 1 });
  await paste(share);
  expect(host.querySelector('[role="status"]')?.textContent).toBe("This link holds 2 files, more than one lot takes. Tick the ones you want.");
  expect(host.textContent).toContain("0 / 1 selected");
  expect(button("Use selection").disabled).toBe(true);
});

it("says when the link fits a lot but the selection has no room left for it", async () => {
  await render({ limit: 2 });
  await click("UGC");
  await tick("hook_v1.mp4");
  await paste(share);
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Your selection is too full to add these 2 files. Untick some first.");
  expect(host.textContent).toContain("1 / 2 selected");
});

it("keeps files over the ad size limit out of reach, and out of a pasted link", async () => {
  pages[share] = { entries: [file(4, "cut_a.mp4"), file(6, "master.mp4", 600_000_000)], cursor: null };
  try {
    await render();
    await paste(share);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("1 file from your link is selected. 1 over the size limit was left out.");
    const big = host.querySelector<HTMLButtonElement>('[aria-label="master.mp4 is over 500 MB"]');
    expect(big?.disabled).toBe(true);
    expect(host.textContent).toContain("Over 500 MB");
    expect(button("Select all")).toBeUndefined();
  } finally {
    pages[share] = { entries: [file(4, "cut_a.mp4"), file(5, "cut_b.mp4"), folder(4, "Extras")], cursor: null };
  }
});

it("refuses a link from another site without asking Frame.io", async () => {
  await render();
  await type("https://www.dropbox.com/scl/fo/abc");
  await click("Open");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Use a Frame.io share, project, folder or file link.");
  expect(input().getAttribute("aria-invalid")).toBe("true");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(isFrameioLink("https://f.io/x")).toBe(true);
  expect(isFrameioLink("https://app.frame.io.evil.example/x")).toBe(false);
  expect(isFrameioLink("http://f.io/x")).toBe(false);
});

it("selects and unselects every file of a folder at once", async () => {
  await render();
  await click("UGC");
  await click("Select all");
  expect(host.textContent).toContain("2 / 25 selected");
  await click("Unselect all");
  expect(host.textContent).toContain("0 / 25 selected");
});

it("keeps the request ID through a retry of the same choice and renews it when the choice changes", async () => {
  await render();
  await click("UGC");
  await tick("hook_v1.mp4");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Media selection is busy. Retry shortly." }, { status: 429 }));
  await click("Use selection");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Media selection is busy");
  expect(host.textContent).toContain("1 / 25 selected");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Please retry." }, { status: 400 }));
  await click("Use selection");
  expect(saves()[1]).toEqual(saves()[0]);
  await tick("still.png");
  await click("Use selection");
  expect(saves()[2].requestId).not.toBe(saves()[0].requestId);
  expect(saves()[2].files).toHaveLength(2);
});

it("holds every request while Frame.io asks for a pause, then lets the person go on", async () => {
  vi.useFakeTimers();
  await render();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    error: "Frame.io is temporarily unavailable.", code: "SOURCE_RETRY", retryAfterSeconds: 30,
    retryAt: new Date(Date.now() + 30_000).toISOString(),
  }, { status: 429, headers: { "Retry-After": "30" } }));
  await click("UGC");
  expect(host.querySelector("time")?.dateTime).toBe(new Date(Date.now() + 30_000).toISOString());
  expect(button("UGC").disabled).toBe(true);
  await type(share);
  expect(button("Open").disabled).toBe(true);
  expect(button("Cancel").disabled).toBe(false);
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(host.querySelector("time")).toBeNull();
  expect(button("UGC").disabled).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("loads the next page of a long folder", async () => {
  pages[""] = { entries: [folder(1, "UGC")], cursor: "next-page" };
  try {
    await render();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ entries: [folder(2, "Brand")], cursor: null }));
    await click("Load more");
    expect(bodies().at(-1)).toMatchObject({ location: "", cursor: "next-page" });
    expect(button("UGC")).toBeTruthy();
    expect(button("Brand")).toBeTruthy();
    expect(button("Load more")).toBeUndefined();
  } finally {
    pages[""] = { entries: [folder(1, "UGC"), folder(2, "Brand")], cursor: null };
  }
});

it("names the start of the trail Accounts when the person belongs to several", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ entries: [
    { ...folder(1, "Studio"), browse: `frameio:account:${account}` },
    { ...folder(2, "Agency"), id: uuid("e", 2), browse: `frameio:account:${uuid("e", 2)}` },
  ], cursor: null }));
  await render();
  expect(here()).toBe("Accounts");
});

it.each(["connectionId", "workspaceId"] as const)("drops a late answer and the choice after %s changes", async (field) => {
  await render();
  await click("UGC");
  await tick("hook_v1.mp4");
  let release!: (response: Response) => void;
  vi.mocked(fetch).mockReturnValueOnce(new Promise<Response>((resolve) => { release = resolve; }));
  await paste(share);
  await render({ [field]: crypto.randomUUID() });
  await act(async () => release(Response.json(pages[share])));
  expect(here()).toBe("Projects");
  expect(host.textContent).toContain("0 / 25 selected");
  expect(input().value).toBe("");
  expect(host.textContent).not.toContain("cut_a.mp4");
});
