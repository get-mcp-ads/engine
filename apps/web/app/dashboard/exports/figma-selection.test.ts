// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FigmaSelection } from "./figma-selection";
import { pickerRequest, PickerRequestError } from "./drive-selection";

let root: Root, host: HTMLDivElement;
const props = {
  connectionId: "11111111-1111-4111-8111-111111111111",
  workspaceId: "22222222-2222-4222-8222-222222222222",
  limit: 25, onClose: vi.fn(),
};
const page = {
  fileName: "Campaign",
  entries: [
    { id: "FigmaFile:1:2", name: "Hero.png", version: "101", width: 1080, height: 1080 },
    { id: "FigmaFile:1:3", name: "Story.png", version: "101", width: 1080, height: 1920 },
  ],
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (_url, init) => Response.json(
    JSON.parse(init.body).action === "list" ? page : { selectionId: "saved", count: 2 },
  )));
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
async function click(text: string) {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === text);
  expect(button).toBeTruthy();
  await act(async () => button!.click());
}
async function openFile() {
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "https://www.figma.com/design/FigmaFile/Campaign");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Open file");
}
async function select(name: string) {
  const checkbox = host.querySelector<HTMLButtonElement>(`[aria-label="Select ${name}"]`)!;
  expect(checkbox).toBeTruthy();
  await act(async () => checkbox.click());
}

it("selects multiple frame versions in the current workspace and shows the saved media request", async () => {
  await act(async () => root.render(createElement(FigmaSelection, props)));
  expect(fetch).not.toHaveBeenCalled();
  await openFile();
  expect(host.textContent).toContain("1080 × 1920");
  await select("Hero.png");
  await select("Story.png");
  expect(host.textContent).toContain("2 / 25 selected");
  await click("Use selection");
  const calls = vi.mocked(fetch).mock.calls.map(([url, init]) => ({ url, body: JSON.parse(init!.body as string) }));
  expect(calls[0]).toMatchObject({
    url: "/api/launcher-sources/figma/picker",
    body: { action: "list", workspaceId: props.workspaceId, connectionId: props.connectionId },
  });
  expect(calls[1].body).toMatchObject({
    action: "select", workspaceId: props.workspaceId, connectionId: props.connectionId,
    files: [{ id: "FigmaFile:1:2", version: "101" }, { id: "FigmaFile:1:3", version: "101" }],
  });
  expect(host.querySelector("textarea")?.value).toContain("media selection saved");
});

it("preserves selected versions and the request ID when an export is temporarily unavailable", async () => {
  await act(async () => root.render(createElement(FigmaSelection, props)));
  await openFile();
  await select("Hero.png");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Figma is busy. Retry shortly." }, { status: 429 }));
  await click("Use selection");
  expect(host.textContent).toContain("Figma is busy");
  expect(host.textContent).toContain("1 / 25 selected");
  await click("Use selection");
  const saves = vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(init!.body as string)).filter(body => body.action === "select");
  expect(saves).toHaveLength(2);
  expect(saves[0]).toEqual(saves[1]);
});

it("clears the selection after opening another file and requires a fresh explicit choice", async () => {
  await act(async () => root.render(createElement(FigmaSelection, props)));
  await openFile();
  await select("Hero.png");
  await click("Open file");
  expect(host.textContent).toContain("0 / 25 selected");
  const use = [...host.querySelectorAll("button")].find(b => b.textContent === "Use selection");
  expect(use?.disabled).toBe(true);
});

function retryResponse(seconds: number, status = 429) {
  return Response.json({ error: "Figma is busy.", code: "SOURCE_RETRY", retryAfterSeconds: seconds,
    retryAt: new Date(Date.now() + seconds * 1000).toISOString() }, { status, headers: { "Retry-After": String(seconds) } });
}
const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!;

it("shows a multi-day local deadline and prevents early retries without polling Figma", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-20T12:00:00Z"));
  const deadline = new Date(Date.now() + 392719000);
  vi.mocked(fetch).mockResolvedValueOnce(retryResponse(392719));
  await act(async () => root.render(createElement(FigmaSelection, props)));
  await openFile();
  expect(host.querySelector("time")?.dateTime).toBe(deadline.toISOString());
  expect(host.querySelector("time")?.textContent).toBe(deadline.toLocaleString());
  expect(host.textContent).toContain("Previously imported media can be used until its expiry date");
  expect(button("Open file").disabled).toBe(true);
  expect(button("Cancel").disabled).toBe(false);
  expect(host.querySelector("a")).toBeNull();
  await click("Open file");
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await act(async () => vi.advanceTimersByTimeAsync(392719000 - 1));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(button("Open file").disabled).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(button("Open file").disabled).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(1);
  await click("Open file");
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([429, 503])("preserves selected versions and request ID through a timed retry (%i)", async status => {
  vi.useFakeTimers();
  await act(async () => root.render(createElement(FigmaSelection, props)));
  await openFile();
  await select("Hero.png");
  vi.mocked(fetch).mockResolvedValueOnce(retryResponse(30, status));
  await click("Use selection");
  expect(button("Use selection").disabled).toBe(true);
  expect(button("Open file").disabled).toBe(true);
  expect(host.textContent).toContain("1 / 25 selected");
  await click("Use selection");
  await act(async () => vi.advanceTimersByTimeAsync(30000));
  expect(fetch).toHaveBeenCalledTimes(2);
  await click("Use selection");
  const saves = vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(init!.body as string)).filter(body => body.action === "select");
  expect(saves).toHaveLength(2);
  expect(saves[1]).toEqual(saves[0]);
  expect(host.querySelector("textarea")?.value).toContain("media selection saved");
});

it("remembers the deadline on reopen and isolates other workspaces and connections", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(retryResponse(392719));
  await act(async () => root.render(createElement(FigmaSelection, props)));
  await openFile();
  const deadline = host.querySelector("time")?.dateTime;
  await act(async () => root.render(null));
  await act(async () => root.render(createElement(FigmaSelection, props)));
  expect(host.querySelector("time")?.dateTime).toBe(deadline);
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => root.render(createElement(FigmaSelection, { ...props, connectionId: crypto.randomUUID() })));
  expect(host.querySelector("time")).toBeNull();
  await act(async () => root.render(createElement(FigmaSelection, { ...props, workspaceId: crypto.randomUUID() })));
  expect(host.querySelector("time")).toBeNull();
  await act(async () => root.render(createElement(FigmaSelection, props)));
  expect(host.querySelector("time")?.dateTime).toBe(deadline);
});

it.each(["connectionId", "workspaceId"] as const)("does not apply a late response after %s changes", async field => {
  let release!: (response: Response) => void;
  vi.mocked(fetch).mockReturnValueOnce(new Promise<Response>(resolve => { release = resolve; }));
  await act(async () => root.render(createElement(FigmaSelection, props)));
  await openFile();
  expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
  const other = { ...props, [field]: crypto.randomUUID() };
  await act(async () => root.render(createElement(FigmaSelection, other)));
  expect(host.querySelector('[aria-busy="true"]')).toBeNull();
  await act(async () => release(retryResponse(392719)));
  expect(host.querySelector("time")).toBeNull();
  expect(sessionStorage.getItem(`figma-retry:${other.workspaceId}:${other.connectionId}`)).toBeNull();
  await openFile();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain("Campaign");
  await act(async () => root.render(createElement(FigmaSelection, props)));
  expect(host.querySelector("time")).not.toBeNull();
  expect(host.textContent).not.toContain("Campaign");
  expect(host.textContent).toContain("0 / 25 selected");
});

it("requires a fresh selection and request ID after switching connections", async () => {
  await act(async () => root.render(createElement(FigmaSelection, props)));
  await openFile();
  await select("Hero.png");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Please retry." }, { status: 400 }));
  await click("Use selection");
  const other = { ...props, connectionId: crypto.randomUUID() };
  await act(async () => root.render(createElement(FigmaSelection, other)));
  expect(host.textContent).toContain("0 / 25 selected");
  expect(button("Use selection").disabled).toBe(true);
  expect(host.textContent).not.toContain("Hero.png");
  await openFile();
  await select("Hero.png");
  await click("Use selection");
  const saves = vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(init!.body as string)).filter(body => body.action === "select");
  expect(saves[1].connectionId).toBe(other.connectionId);
  expect(saves[1].requestId).not.toBe(saves[0].requestId);
});

it("keeps the new connection's deadline when the old connection expires before its timer runs", async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const other = { ...props, connectionId: crypto.randomUUID() };
  const otherKey = `figma-retry:${other.workspaceId}:${other.connectionId}`;
  sessionStorage.setItem(`figma-retry:${props.workspaceId}:${props.connectionId}`, String(now + 30000));
  sessionStorage.setItem(otherKey, String(now + 3600000));
  await act(async () => root.render(createElement(FigmaSelection, props)));
  vi.setSystemTime(now + 31000);
  await act(async () => root.render(createElement(FigmaSelection, other)));
  expect(host.querySelector("time")?.dateTime).toBe(new Date(now + 3600000).toISOString());
  expect(sessionStorage.getItem(otherKey)).toBe(String(now + 3600000));
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["Infinity", "NaN", "https://untrusted.example/upgrade", "-1", "99999999999999999999"])("ignores malformed or unbounded stored deadlines (%s)", async stored => {
  sessionStorage.setItem(`figma-retry:${props.workspaceId}:${props.connectionId}`, stored);
  await act(async () => root.render(createElement(FigmaSelection, props)));
  expect(host.querySelector("time")).toBeNull();
  await openFile();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("bounds local timers for waits longer than the browser timeout maximum", async () => {
  vi.useFakeTimers();
  vi.mocked(fetch).mockResolvedValueOnce(retryResponse(365 * 86400));
  await act(async () => root.render(createElement(FigmaSelection, props)));
  await openFile();
  await act(async () => vi.advanceTimersByTimeAsync(2_147_483_647));
  expect(button("Open file").disabled).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(365 * 86400_000 - 2_147_483_647));
  expect(button("Open file").disabled).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each(["google_drive", "dropbox"])("does not change %s request errors or add automatic retries", async provider => {
  vi.mocked(fetch).mockResolvedValueOnce(retryResponse(392719));
  const error = await pickerRequest(provider, { action: "list" }).catch(error => error);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(PickerRequestError);
  expect(error.message).toBe("Figma is busy.");
  expect(error).not.toHaveProperty("retryAt");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([
  { code: "FOREIGN_CODE", retryAfterSeconds: 30, retryAt: "2026-10-21T12:00:00Z" },
  { code: "SOURCE_RETRY", retryAfterSeconds: "30", retryAt: "2026-10-21T12:00:00Z" },
  { code: "SOURCE_RETRY", retryAfterSeconds: 30, retryAt: "https://untrusted.example" },
  { code: "SOURCE_RETRY", retryAfterSeconds: 1e100, retryAt: "2026-10-21T12:00:00Z" },
])("does not trust invalid retry metadata (%#)", async metadata => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Please retry.", ...metadata }, { status: 429 }));
  const error = await pickerRequest("figma", {}).catch(error => error);
  expect(error).not.toBeInstanceOf(PickerRequestError);
  expect(error).not.toHaveProperty("retryAt");
});
