import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Principal, Sql } from "@get-mcp-ads/data";
import type { Env } from "./types";
const mocks = vi.hoisted(() => ({ google: vi.fn(), token: vi.fn(), account: vi.fn(), principal: vi.fn() }));
vi.mock("@get-mcp-ads/data/google", async (original) => ({
  ...(await original<object>()),
  googleAccessToken: mocks.token,
  googleAccountLabel: mocks.account,
  googleRequest: mocks.google,
}));
vi.mock("@get-mcp-ads/data/keys", async (original) => ({ ...(await original<object>()), dashboardPrincipal: mocks.principal }));
import { namingSheet, namingSheetCall, namingSheetInput, tabValues } from "./naming-sheet";

const ORG = "11111111-1111-4111-8111-111111111111";
const WORKSPACE = "22222222-2222-4222-8222-222222222222";
const REQUEST = "33333333-3333-4333-8333-333333333333";
const CONNECTION = "44444444-4444-4444-8444-444444444444";
const USER = "77777777-7777-4777-8777-777777777777";
const FILE = "spreadsheet_naming_abcdef";
const env = {} as Env;
const principal = (extra: Partial<Principal> = {}): Principal => ({
  orgId: ORG, workspaceId: WORKSPACE, permission: "write", userId: USER, plan: "team", orgCreatedAt: "2026-01-01", extraAccounts: 0,
  scopes: [], accounts: [], destinationIds: [], environment: "live", admin: false, requestsPerMinute: 60, rowsPerMonth: 1, maxConcurrent: 1, ...extra,
});
const sql = (async (parts: TemplateStringsArray) => {
  const text = parts.join("?");
  if (text.includes("FROM users")) return [{ id: USER }];
  if (text.includes("FROM data_google_connections")) return [{ id: CONNECTION, label: "Ada (ada@example.com)" }];
  if (text.includes("INSERT INTO audit_events")) return [{ id: "a" }];
  throw new Error(`unexpected query: ${text.slice(0, 60)}`);
}) as unknown as Sql;

type Call = { service: string; path: string; method: string; body: any };
type File = { name: string; props: Record<string, string>; tabs: string[]; values?: Record<string, unknown[][]>; trashed?: boolean };
function google(files: Record<string, File> = {}, layout: { status?: number; body?: string } = {}) {
  const calls: Call[] = [];
  const layouts: any[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => {
    layouts.push({ url, body: JSON.parse(init.body) });
    return new Response(layout.body ?? "{}", { status: layout.status ?? 200 });
  }));
  mocks.google.mockImplementation(async (_t: string, service: string, path: string, init?: { method?: string; body?: string }, accepted: number[] = []) => {
    const call: Call = { service, path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    if (service === "drive" && path.includes("?q=")) {
      const q = decodeURIComponent(path.split("?q=")[1].split("&")[0]);
      const wanted = [...q.matchAll(/key='([^']+)' and value='([^']+)'/g)].map((m) => [m[1], m[2]]);
      return { files: Object.entries(files).filter(([, f]) => !f.trashed && wanted.every(([k, v]) => f.props[k] === v)).map(([id, f]) => ({ id, name: f.name, appProperties: f.props })) };
    }
    if (service === "drive" && call.method === "POST") { const id = files[FILE] ? `${FILE}_2` : FILE; files[id] = { name: call.body.name, props: call.body.appProperties, tabs: ["Sheet1"] }; return { id }; }
    if (service === "drive" && call.method === "PATCH") {
      const id = decodeURIComponent(path.split("/files/")[1].split("?")[0]);
      if (call.body.trashed) files[id].trashed = true;
      if (call.body.appProperties) Object.assign(files[id].props, call.body.appProperties);
      return {};
    }
    if (service === "drive") {
      const id = decodeURIComponent(path.split("/files/")[1].split("?")[0]);
      return files[id] ? { id, name: files[id].name, trashed: false, appProperties: files[id].props } : accepted.includes(404) ? { _status: 404 } : {};
    }
    const id = decodeURIComponent(path.match(/spreadsheets\/([^/?:]+)/)![1]);
    const file = files[id];
    if (path.includes("values:batchGet")) {
      const ranges = [...path.matchAll(/ranges=([^&]+)/g)].map((m) => decodeURIComponent(m[1]).split("!")[0].replace(/^'|'$/g, ""));
      return { valueRanges: ranges.map((tab) => ({ values: file.values?.[tab] ?? [] })) };
    }
    if (call.method === "GET") return { sheets: file.tabs.map((title, sheetId) => ({ properties: { sheetId, title } })) };
    if (path.endsWith(":batchUpdate") && call.body.requests?.[0]?.updateSheetProperties?.fields === "title") {
      file.tabs[0] = call.body.requests[0].updateSheetProperties.properties.title;
      const replies: unknown[] = [{}];
      for (const r of call.body.requests.slice(1)) { file.tabs.push(r.addSheet.properties.title); replies.push({ addSheet: { properties: { sheetId: file.tabs.length - 1 } } }); }
      return { replies };
    }
    return {};
  });
  return { calls, files, layouts };
}

const columns = [
  { header: "Check", kind: "check" }, { header: "Name", kind: "name" }, { header: "New name", kind: "newName" }, { header: "Note", kind: "note" },
  { header: "Spend", kind: "spend" }, { header: "Status", kind: "status" }, { header: "ID", kind: "hidden" }, { header: "Details", kind: "hidden" },
] as const;
const tab = { title: "Campaigns", key: [["Template", "{market}_{platformCode}"], ["To fix", "1 name · 120.00 spent"], ["To rewrite", "None"]] as [string, string][],
  columns: [...columns], rows: [["Fix", "Promo Noel FR", null, "Does not follow the template.", 120, "Active", "120249", "{}"], ["Follows", "FR_META_Perf", null, null, 900, "Active", "120250", "{}"]] };
const write = (extra: Record<string, unknown> = {}) => namingSheetInput.parse({ workspaceId: WORKSPACE, orgId: ORG, clerkUserId: "u", mode: "write", requestId: REQUEST, title: "Naming audit · acquisition", tabs: [tab], about: [["Workspace", "Demo"]], ...extra });

beforeEach(() => {
  mocks.google.mockReset();
  mocks.token.mockReset().mockResolvedValue("t");
  mocks.account.mockReset().mockResolvedValue(null);
  mocks.principal.mockReset().mockImplementation(async () => principal());
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("a naming audit written to a new Google Sheet", () => {
  it("lays the key above the header on row 5 and writes every cell raw", () => {
    const values = tabValues(namingSheetInput.parse({ orgId: ORG, clerkUserId: "u", mode: "write", requestId: REQUEST, title: "T", tabs: [tab] }).tabs![0]);
    expect(values[0].slice(0, 2)).toEqual(["Template", "{market}_{platformCode}"]);
    expect(values[3].every((v) => v === "")).toBe(true);
    expect(values[4]).toEqual(columns.map((c) => c.header));
    expect(values[5]).toEqual(["Fix", "Promo Noel FR", "", "Does not follow the template.", 120, "Active", "120249", "{}"]);
  });

  it("creates the file with its markers, a tab per level and About, then the layout: frozen header, pills, the gray well, hidden IDs, a filter", async () => {
    const g = google();
    const data = await namingSheet(sql, env, principal(), write());
    expect(data.sheet).toEqual({ spreadsheet_id: FILE, url: `https://docs.google.com/spreadsheets/d/${FILE}/edit#gid=0`, title: "Naming audit · acquisition", tabs: ["Campaigns", "About"], replayed: false });
    expect(g.files[FILE].props).toMatchObject({ getmcpads_naming_audit: REQUEST, getmcpads_workspace: WORKSPACE });
    const values = g.calls.find((c) => c.path.endsWith("values:batchUpdate"))!.body;
    expect(values.valueInputOption).toBe("RAW");
    expect(values.data.map((d: any) => d.range)).toEqual(["'Campaigns'!A1", "'About'!A1"]);
    expect(g.layouts).toHaveLength(1);
    expect(g.layouts[0].url).toBe(`https://sheets.googleapis.com/v4/spreadsheets/${FILE}:batchUpdate`);
    const layout = g.layouts[0].body.requests;
    expect(layout.filter((r: any) => r.repeatCell).every((r: any) => !r.repeatCell.fields.includes("("))).toBe(true);
    expect(g.files[FILE].props.getmcpads_naming_state).toBe("ready");
    const json = JSON.stringify(layout);
    expect(json).toContain('"frozenRowCount":5');
    expect(json).toContain('"hideGridlines":true');
    expect(json).toContain('"type":"ONE_OF_LIST"');
    expect(json).toContain('"type":"TEXT_CONTAINS","values":[{"userEnteredValue":"TBD"}]');
    expect(json).toContain('=$A6&$C6=\\"Fix\\"');
    const formulas = layout.flatMap((r: any) => r.addConditionalFormatRule?.rule.booleanRule.condition.type === "CUSTOM_FORMULA" ? [r.addConditionalFormatRule.rule.booleanRule.condition.values[0].userEnteredValue] : []);
    expect(formulas.every((f: string) => !/[A-Z]+\(|,/.test(f))).toBe(true);
    expect(layout.filter((r: any) => r.updateDimensionProperties?.properties?.hiddenByUser).map((r: any) => r.updateDimensionProperties.range.startIndex)).toEqual([6, 7]);
    expect(layout.some((r: any) => r.setBasicFilter)).toBe(true);
    expect(layout.filter((r: any) => r.addConditionalFormatRule)).toHaveLength(7);
  });

  it("answers a finished file the same request already made without writing over the names typed in it", async () => {
    const g = google({ [FILE]: { name: "Earlier", props: { getmcpads_naming_audit: REQUEST, getmcpads_workspace: WORKSPACE, getmcpads_naming_state: "ready" }, tabs: ["Campaigns", "About"] } });
    const data = await namingSheet(sql, env, principal(), write());
    expect(data.sheet).toMatchObject({ spreadsheet_id: FILE, title: "Earlier", replayed: true, tabs: ["Campaigns", "About"] });
    expect(g.calls.some((c) => c.method === "POST" && c.service === "sheets")).toBe(false);
    expect(g.layouts).toHaveLength(0);
  });

  it("trashes a file the same request left half-made, and makes it again whole", async () => {
    const g = google({ [FILE]: { name: "Half", props: { getmcpads_naming_audit: REQUEST, getmcpads_workspace: WORKSPACE }, tabs: ["Campaigns", "Ad groups", "About"] } });
    const data = await namingSheet(sql, env, principal(), write());
    expect(g.files[FILE].trashed).toBe(true);
    expect(data.sheet).toMatchObject({ spreadsheet_id: `${FILE}_2`, replayed: false });
    expect(g.files[`${FILE}_2`].props.getmcpads_naming_state).toBe("ready");
  });

  it("logs Google's refusal of the layout and leaves the file unfinished, for a retry to make again", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const g = google({}, { status: 400, body: '{"error":{"message":"Invalid requests[3].repeatCell: bad field mask"}}' });
    const reply = await namingSheetCall(sql, env, { ...write(), mode: "write" });
    expect(reply).toEqual({ error: { code: "GOOGLE_DESTINATION_ERROR", message: "Google refused the sheet's layout. Retry with the same request id." } });
    expect(error).toHaveBeenCalledWith("[naming-sheet] layout refused", 400, expect.stringContaining("bad field mask"));
    expect(g.files[FILE].props.getmcpads_naming_state).toBeUndefined();
  });

  it("reads back each level tab by its headers, never About, and only a file of this workspace's audit", async () => {
    google({
      [FILE]: { name: "Audit", props: { getmcpads_naming_audit: REQUEST, getmcpads_workspace: WORKSPACE }, tabs: ["Campaigns", "About"],
        values: { Campaigns: [["Check", "Name", "New name", "ID"], ["Fix", "Promo Noel FR", "FR_META_Perf_Home_Linen", "120249"], [], ["Follows", "FR_META_Perf", "", "120250"]] } },
      other: { name: "Other", props: { getmcpads_naming_audit: REQUEST, getmcpads_workspace: "99999999-9999-4999-8999-999999999999" }, tabs: ["Campaigns"] },
    });
    const data = await namingSheet(sql, env, principal(), namingSheetInput.parse({ orgId: ORG, workspaceId: WORKSPACE, clerkUserId: "u", mode: "read", spreadsheetId: FILE }));
    expect(data.read!.tabs).toEqual([{ title: "Campaigns", headers: ["Check", "Name", "New name", "ID"], rows: [
      { row: 6, cells: { Check: "Fix", Name: "Promo Noel FR", "New name": "FR_META_Perf_Home_Linen", ID: "120249" } },
      { row: 8, cells: { Check: "Follows", Name: "FR_META_Perf", "New name": "", ID: "120250" } },
    ] }]);
    const foreign = await namingSheetCall(sql, env, { orgId: ORG, workspaceId: WORKSPACE, clerkUserId: "u", mode: "read", spreadsheetId: "spreadsheet_not_ours_123" });
    expect(foreign).toEqual({ error: { code: "NAMING_SHEET_NOT_FOUND", message: expect.stringContaining("No naming audit sheet of this workspace") } });
  });

  it("writes each outcome into the cells named by their header, and refuses a column the tab does not have", async () => {
    const g = google({ [FILE]: { name: "Audit", props: { getmcpads_naming_audit: REQUEST, getmcpads_workspace: WORKSPACE }, tabs: ["Campaigns", "About"],
      values: { Campaigns: [["Check", "Name", "New name", "Note"], ["Fix", "Promo Noel FR", "FR_New", ""]] } } });
    const out = { orgId: ORG, workspaceId: WORKSPACE, clerkUserId: "u", mode: "outcomes", spreadsheetId: FILE,
      outcomes: [{ tab: "Campaigns", row: 6, cells: { Check: "Renamed", Name: "FR_New", "New name": null, Note: "Was Promo Noel FR" } }] };
    const data = await namingSheet(sql, env, principal(), namingSheetInput.parse(out));
    expect(data.written).toEqual({ cells: 4 });
    expect(g.calls.at(-1)!.body).toEqual({ valueInputOption: "RAW", data: [
      { range: "'Campaigns'!A6", values: [["Renamed"]] }, { range: "'Campaigns'!B6", values: [["FR_New"]] },
      { range: "'Campaigns'!C6", values: [[""]] }, { range: "'Campaigns'!D6", values: [["Was Promo Noel FR"]] },
    ] });
    const bad = await namingSheetCall(sql, env, { ...out, outcomes: [{ tab: "Campaigns", row: 6, cells: { Spend: "1" } }] });
    expect(bad).toEqual({ error: { code: "INVALID_REQUEST", message: "The tab Campaigns has no column Spend." } });
  });

  it("gives the Fix and Rewrite rows an Apply checkbox, unticked, and paints a ticked proposal green unless it still holds TBD", async () => {
    const g = google();
    const applyColumns = [{ header: "Check", kind: "check" }, { header: "Name", kind: "name" }, { header: "New name", kind: "newName" }, { header: "Apply", kind: "apply" }, { header: "Note", kind: "note" }, { header: "ID", kind: "hidden" }];
    const rows = [["Fix", "Promo Noel FR", "FR_META_TBD_Promo_Noel", false, "Missing objectiveCode.", "1"], ["Rewrite", "fr_meta", "FR_META", false, null, "2"], ["Follows", "FR_META_Perf", null, null, null, "3"]];
    await namingSheet(sql, env, principal(), write({ tabs: [{ ...tab, columns: applyColumns, rows }] }));
    const values = g.calls.find((c) => c.path.endsWith("values:batchUpdate"))!.body.data[0].values;
    expect(values[5][3]).toBe(false);
    expect(values[7][3]).toBe("");
    const layout = g.layouts[0].body.requests;
    expect(layout.find((r: any) => r.mergeCells).mergeCells.range).toMatchObject({ startColumnIndex: 1, endColumnIndex: 4 });
    const boxes = layout.filter((r: any) => r.setDataValidation?.rule?.condition?.type === "BOOLEAN");
    expect(boxes.map((r: any) => r.setDataValidation.range)).toEqual([{ sheetId: 0, startRowIndex: 5, endRowIndex: 7, startColumnIndex: 3, endColumnIndex: 4 }]);
    const wells = layout.filter((r: any) => r.addConditionalFormatRule?.rule.ranges[0].startColumnIndex === 2).map((r: any) => [r.addConditionalFormatRule.index, r.addConditionalFormatRule.rule.booleanRule.condition.type, r.addConditionalFormatRule.rule.booleanRule.condition.values[0].userEnteredValue]);
    expect(wells).toEqual([[0, "TEXT_CONTAINS", "TBD"], [1, "CUSTOM_FORMULA", '=$A6&$C6="Fix"'], [2, "CUSTOM_FORMULA", "=$D6"]]);
  });

  it("takes the box away from a renamed row when its Apply cell is emptied", async () => {
    const g = google({ [FILE]: { name: "Audit", props: { getmcpads_naming_audit: REQUEST, getmcpads_workspace: WORKSPACE }, tabs: ["Campaigns", "About"],
      values: { Campaigns: [["Check", "Name", "New name", "Apply", "Note"], ["Fix", "Promo Noel FR", "FR_New", "TRUE", ""]] } } });
    await namingSheet(sql, env, principal(), namingSheetInput.parse({ orgId: ORG, workspaceId: WORKSPACE, clerkUserId: "u", mode: "outcomes", spreadsheetId: FILE,
      outcomes: [{ tab: "Campaigns", row: 6, cells: { Check: "Renamed", Name: "FR_New", "New name": null, Apply: null, Note: "Was Promo Noel FR" } }] }));
    const cleared = g.calls.find((c) => c.path.endsWith(":batchUpdate") && !c.path.includes("values"))!.body.requests;
    expect(cleared.map((r: any) => r.setDataValidation.range.startColumnIndex)).toEqual([2, 3]);
    expect(cleared.every((r: any) => !("rule" in r.setDataValidation))).toBe(true);
    expect(g.calls.at(-1)!.body.data.find((d: any) => d.range === "'Campaigns'!D6").values).toEqual([[""]]);
  });

  it("refuses rows that do not fit their columns, and a tab named About", () => {
    expect(() => write({ tabs: [{ ...tab, rows: [["Fix"]] }] })).toThrow(/one cell per column/);
    expect(() => write({ tabs: [{ ...tab, title: "About" }] })).toThrow(/none may be About/);
  });
});
