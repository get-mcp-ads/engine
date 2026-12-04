import { z } from "zod";
import { DataError, type Principal, type Sql } from "@get-mcp-ads/data";
import { audit, dashboardPrincipal } from "@get-mcp-ads/data/keys";
import { googleAccessToken, googleAccountLabel, googleRequest, GOOGLE_SCOPES } from "@get-mcp-ads/data/google";
import { owner, spreadsheetUrl } from "./sheet-exports";
import type { Env } from "./types";

type Connection = { id: string; label: string | null };

export class ChoiceError extends DataError {
  constructor(public connections: { id: string; label: string }[]) {
    super("GOOGLE_CONNECTION_CHOICE", "Several Google accounts are connected to this workspace. Choose one.", 409);
  }
}

export const FALLBACK_LABEL = "the connected Google account";
const named = (connection: Connection) => ({ id: connection.id, label: connection.label?.trim() || FALLBACK_LABEL });

export async function connectionFor(sql: Sql, p: Principal, connectionId?: string): Promise<Connection> {
  const connections =
    await sql<Connection>`SELECT id,label FROM data_google_connections WHERE org_id=${p.orgId} AND workspace_id=${p.workspaceId ?? p.orgId} AND revoked_at IS NULL AND scopes @> ${JSON.stringify(GOOGLE_SCOPES.sheets)}::jsonb ORDER BY created_at DESC`;
  if (!connections.length)
    throw new DataError("GOOGLE_SHEETS_NOT_CONNECTED", "Google Sheets is not connected for this workspace.", 409);
  if (connectionId) {
    const chosen = connections.find((connection) => connection.id === connectionId);
    if (!chosen) throw new ChoiceError(connections.map(named));
    return chosen;
  }
  if (connections.length > 1) throw new ChoiceError(connections.map(named));
  return connections[0];
}

const REQUEST_KEY = "getmcpads_naming_audit";
const STATE_KEY = "getmcpads_naming_state";
const WORKSPACE_KEY = "getmcpads_workspace";
export const NAMING_HEADER_ROW = 5;
export const NAMING_MAX_ROWS = 1000;
const ABOUT_TAB = "About";

export const NAMING_COLUMN_KINDS = ["check", "name", "newName", "apply", "note", "spend", "status", "parent", "hidden"] as const;
type Kind = (typeof NAMING_COLUMN_KINDS)[number];
const WIDTH: Record<Kind, number> = { check: 88, name: 212, newName: 236, apply: 68, note: 256, spend: 96, status: 80, parent: 240, hidden: 160 };
export const CHECK_VALUES = ["Fix", "Rewrite", "Follows", "Renamed", "Refused"] as const;

const cell = z.union([z.string().max(5000), z.number().finite(), z.boolean(), z.null()]);
const tab = z.object({
  title: z.string().trim().min(1).max(60),
  key: z.array(z.tuple([z.string().max(60), z.string().max(2000)])).min(1).max(3),
  columns: z.array(z.object({ header: z.string().trim().min(1).max(60), kind: z.enum(NAMING_COLUMN_KINDS) }).strict()).min(4).max(20),
  rows: z.array(z.array(cell)).max(NAMING_MAX_ROWS),
}).strict();
const outcome = z.object({
  tab: z.string().trim().min(1).max(60),
  row: z.number().int().min(NAMING_HEADER_ROW + 1).max(NAMING_HEADER_ROW + NAMING_MAX_ROWS),
  cells: z.record(z.string().max(60), z.union([z.string().max(5000), z.boolean(), z.null()])),
}).strict();

export const namingSheetInput = z.object({
  workspaceId: z.string().guid().optional(),
  orgId: z.string().guid(),
  clerkUserId: z.string().min(1).max(200),
  mode: z.enum(["check", "write", "read", "outcomes"]),
  connectionId: z.string().guid().optional(),
  requestId: z.string().guid().optional(),
  title: z.string().trim().min(1).max(120).optional(),
  tabs: z.array(tab).min(1).max(3).optional(),
  about: z.array(z.tuple([z.string().max(60), z.string().max(2000)])).max(30).optional(),
  spreadsheetId: z.string().regex(/^[\w-]{15,200}$/).optional(),
  outcomes: z.array(outcome).max(NAMING_MAX_ROWS).optional(),
}).strict().superRefine((input, context) => {
  const need = (field: string) => context.addIssue({ code: "custom", message: `${field} is required.` });
  if (input.mode === "write") {
    if (!input.requestId) need("requestId");
    if (!input.title) need("title");
    if (!input.tabs) need("tabs");
    for (const t of input.tabs ?? []) if (t.rows.some((r) => r.length !== t.columns.length)) context.addIssue({ code: "custom", message: `Every row of ${t.title} must have one cell per column.` });
    const titles = (input.tabs ?? []).map((t) => t.title.toLowerCase());
    if (new Set([...titles, ABOUT_TAB.toLowerCase()]).size !== titles.length + 1) context.addIssue({ code: "custom", message: "Tab titles must differ, and none may be About." });
  }
  if ((input.mode === "read" || input.mode === "outcomes") && !input.spreadsheetId) need("spreadsheetId");
  if (input.mode === "outcomes" && !input.outcomes) need("outcomes");
});
export type NamingSheetInput = z.input<typeof namingSheetInput>;
type Request = z.output<typeof namingSheetInput>;
type Tab = z.output<typeof tab>;

export type NamingSheetRow = { row: number; cells: Record<string, string> };
export type NamingSheetData = {
  connection: { id: string; label: string };
  sheet?: { spreadsheet_id: string; url: string; title: string; tabs: string[]; replayed: boolean };
  read?: { spreadsheet_id: string; title: string; tabs: { title: string; sheetId?: number; headers: string[]; rows: NamingSheetRow[] }[] };
  written?: { cells: number };
};
export type NamingSheetReply = { data: NamingSheetData } | { error: { code: string; message: string; retry_after?: number; connections?: { id: string; label: string }[] } };

const letter = (index: number) => { let s = "", n = index + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const quote = (title: string) => `'${title.replace(/'/g, "''")}'`;
const rgb = (hex: string) => ({ red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 });
const GRAY_TEXT = rgb("#5f6368");
const HEADER_FILL = rgb("#f3f3f3");
const WELL_FILL = rgb("#f3f3f3");
const APPLIED_FILL = rgb("#d9ead3");
const PILL: Record<(typeof CHECK_VALUES)[number], { fill: string; text: string }> = {
  Fix: { fill: "#fce8e6", text: "#a50e0e" },
  Rewrite: { fill: "#fef7e0", text: "#7a4f01" },
  Follows: { fill: "#f1f3f4", text: "#5f6368" },
  Renamed: { fill: "#e6f4ea", text: "#0d652d" },
  Refused: { fill: "#fce8e6", text: "#a50e0e" },
};

function tabLayout(sheetId: number, t: Tab): unknown[] {
  const header = NAMING_HEADER_ROW - 1, first = NAMING_HEADER_ROW, last = NAMING_HEADER_ROW + Math.max(t.rows.length, 1);
  const col = (kind: Kind) => t.columns.findIndex((c) => c.kind === kind);
  const range = (c0: number, c1: number, r0 = first, r1 = last) => ({ sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
  const check = col("check"), newName = col("newName"), apply = col("apply");
  const decided: { r0: number; r1: number }[] = [];
  if (apply >= 0) t.rows.forEach((r, i) => {
    if (typeof r[apply] !== "boolean") return;
    const prev = decided[decided.length - 1];
    if (prev && prev.r1 === first + i) prev.r1 += 1; else decided.push({ r0: first + i, r1: first + i + 1 });
  });
  const requests: unknown[] = [
    { updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: NAMING_HEADER_ROW, hideGridlines: true } }, fields: "gridProperties.frozenRowCount,gridProperties.hideGridlines" } },
    { mergeCells: { range: range(1, apply >= 0 ? 4 : 3, 0, 1), mergeType: "MERGE_ALL" } },
    { repeatCell: { range: range(0, 1, 0, t.key.length), cell: { userEnteredFormat: { textFormat: { foregroundColor: GRAY_TEXT } } }, fields: "userEnteredFormat.textFormat.foregroundColor" } },
    { repeatCell: { range: range(0, t.columns.length, header, header + 1), cell: { userEnteredFormat: { backgroundColor: HEADER_FILL, textFormat: { bold: true } } }, fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat.bold" } },
    { repeatCell: { range: range(0, t.columns.length), cell: { userEnteredFormat: { verticalAlignment: "TOP" } }, fields: "userEnteredFormat.verticalAlignment" } },
    ...t.columns.map((c, i) => ({ updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: i, endIndex: i + 1 }, properties: { pixelSize: WIDTH[c.kind], ...(c.kind === "hidden" ? { hiddenByUser: true } : {}) }, fields: c.kind === "hidden" ? "pixelSize,hiddenByUser" : "pixelSize" } })),
    ...t.columns.flatMap((c, i): unknown[] => c.kind === "note" ? [{ repeatCell: { range: range(i, i + 1), cell: { userEnteredFormat: { wrapStrategy: "WRAP", textFormat: { foregroundColor: GRAY_TEXT } } }, fields: "userEnteredFormat.wrapStrategy,userEnteredFormat.textFormat.foregroundColor" } }]
      : c.kind === "parent" ? [{ repeatCell: { range: range(i, i + 1), cell: { userEnteredFormat: { textFormat: { foregroundColor: GRAY_TEXT } } }, fields: "userEnteredFormat.textFormat.foregroundColor" } }]
      : c.kind === "spend" ? [{ repeatCell: { range: range(i, i + 1), cell: { userEnteredFormat: { numberFormat: { type: "NUMBER", pattern: "#,##0.00" } } }, fields: "userEnteredFormat.numberFormat" } }]
      : []),
    { setBasicFilter: { filter: { range: range(0, t.columns.length, header, last) } } },
  ];
  let index = 0;
  const rule = (ranges: unknown[], condition: unknown, format: unknown) => requests.push({ addConditionalFormatRule: { index: index++, rule: { ranges, booleanRule: { condition, format } } } });
  const formula = (value: string) => ({ type: "CUSTOM_FORMULA", values: [{ userEnteredValue: value }] });
  if (check >= 0 && newName >= 0 && t.rows.length) {
    const c = `$${letter(newName)}${first + 1}`, a = `$${letter(check)}${first + 1}`;
    const wells = [range(newName, newName + 1)];
    rule(wells, { type: "TEXT_CONTAINS", values: [{ userEnteredValue: "TBD" }] }, { backgroundColor: WELL_FILL });
    rule(wells, formula(`=${a}&${c}="Fix"`), { backgroundColor: WELL_FILL });
    if (apply >= 0) rule(wells, formula(`=$${letter(apply)}${first + 1}`), { backgroundColor: APPLIED_FILL });
  }
  for (const d of decided) requests.push({ setDataValidation: { range: range(apply, apply + 1, d.r0, d.r1), rule: { condition: { type: "BOOLEAN" }, strict: true } } });
  if (check >= 0 && t.rows.length) {
    requests.push({ setDataValidation: { range: range(check, check + 1), rule: { condition: { type: "ONE_OF_LIST", values: CHECK_VALUES.map((v) => ({ userEnteredValue: v })) }, showCustomUi: true, strict: true } } });
    for (const value of CHECK_VALUES) rule([range(check, check + 1)], { type: "TEXT_EQ", values: [{ userEnteredValue: value }] }, { backgroundColor: rgb(PILL[value].fill), textFormat: { foregroundColor: rgb(PILL[value].text) } });
  }
  return requests;
}

function aboutLayout(sheetId: number, lines: number): unknown[] {
  return [
    { updateSheetProperties: { properties: { sheetId, gridProperties: { hideGridlines: true } }, fields: "gridProperties.hideGridlines" } },
    { updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: 1 }, properties: { pixelSize: 144 }, fields: "pixelSize" } },
    { updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: 1, endIndex: 2 }, properties: { pixelSize: 400 }, fields: "pixelSize" } },
    { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: Math.max(lines, 1), startColumnIndex: 0, endColumnIndex: 1 }, cell: { userEnteredFormat: { textFormat: { foregroundColor: GRAY_TEXT } } }, fields: "userEnteredFormat.textFormat.foregroundColor" } },
    { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: Math.max(lines, 1), startColumnIndex: 1, endColumnIndex: 2 }, cell: { userEnteredFormat: { wrapStrategy: "WRAP", verticalAlignment: "TOP" } }, fields: "userEnteredFormat.wrapStrategy,userEnteredFormat.verticalAlignment" } },
  ];
}

export function tabValues(t: Tab): (string | number | boolean)[][] {
  const width = Math.max(t.columns.length, 3);
  const pad = (line: (string | number | boolean | null)[]) => [...line, ...Array(width - line.length).fill("")].map((v) => (v === null ? "" : v));
  return [
    ...t.key.map(([label, value]) => pad([label, value])),
    ...Array(NAMING_HEADER_ROW - 1 - t.key.length).fill(null).map(() => pad([])),
    pad(t.columns.map((c) => c.header)),
    ...t.rows.map((r) => pad(r)),
  ];
}

async function write(token: string, p: Principal, request: Request): Promise<NonNullable<NamingSheetData["sheet"]>> {
  const workspace = p.workspaceId ?? p.orgId, tabs = request.tabs!, title = request.title!;
  const q = `trashed = false and mimeType = 'application/vnd.google-apps.spreadsheet' and appProperties has { key='${REQUEST_KEY}' and value='${request.requestId}' } and appProperties has { key='${WORKSPACE_KEY}' and value='${workspace}' }`;
  const found = await googleRequest(token, "drive", "/drive/v3/files?q=" + encodeURIComponent(q) + "&fields=files(id,name,appProperties)&pageSize=10");
  const files: { id?: string; name?: string; appProperties?: Record<string, string> }[] = found.files ?? [];
  for (const half of files.filter((f) => f.id && f.appProperties?.[STATE_KEY] !== "ready"))
    await googleRequest(token, "drive", `/drive/v3/files/${encodeURIComponent(half.id!)}`, { method: "PATCH", body: JSON.stringify({ trashed: true }) });
  const existing = files.find((f) => f.id && f.appProperties?.[STATE_KEY] === "ready");
  if (existing?.id) {
    const book = await googleRequest(token, "sheets", `/v4/spreadsheets/${encodeURIComponent(existing.id)}?fields=sheets(properties(sheetId,title))`);
    const props = (book.sheets ?? []).map((s: any) => s.properties).filter(Boolean);
    return { spreadsheet_id: existing.id, url: spreadsheetUrl(existing.id, props[0]?.sheetId ?? null)!, title: String(existing.name ?? title), tabs: props.map((s: any) => String(s.title)), replayed: true };
  }
  const file = await googleRequest(token, "drive", "/drive/v3/files?fields=id", {
    method: "POST",
    body: JSON.stringify({ name: title, mimeType: "application/vnd.google-apps.spreadsheet", appProperties: { [REQUEST_KEY]: request.requestId, [WORKSPACE_KEY]: workspace } }),
  });
  const id = file.id;
  if (typeof id !== "string" || !/^[\w-]{15,200}$/.test(id)) throw new DataError("GOOGLE_UNAVAILABLE", "Google did not confirm the file. Retry with the same request id.", 503, 30);
  const base = "/v4/spreadsheets/" + encodeURIComponent(id);
  const book = await googleRequest(token, "sheets", base + "?fields=sheets(properties(sheetId,title))");
  const firstTab = (book.sheets ?? [])[0]?.properties;
  if (!firstTab || typeof firstTab.sheetId !== "number") throw new DataError("GOOGLE_DESTINATION_ERROR", "The new spreadsheet has no tab to write to.", 403);
  const added = await googleRequest(token, "sheets", base + ":batchUpdate", {
    method: "POST",
    body: JSON.stringify({ requests: [
      { updateSheetProperties: { properties: { sheetId: firstTab.sheetId, title: tabs[0].title }, fields: "title" } },
      ...tabs.slice(1).map((t, i) => ({ addSheet: { properties: { title: t.title, index: i + 1 } } })),
      { addSheet: { properties: { title: ABOUT_TAB, index: tabs.length } } },
    ] }),
  });
  const ids = [firstTab.sheetId as number, ...((added.replies ?? []).slice(1).map((r: any) => r?.addSheet?.properties?.sheetId))];
  if (ids.length !== tabs.length + 1 || ids.some((n) => typeof n !== "number")) throw new DataError("GOOGLE_DESTINATION_ERROR", "The new spreadsheet's tabs could not be made.", 403);
  const about = request.about ?? [];
  await googleRequest(token, "sheets", `${base}/values:batchUpdate`, {
    method: "POST",
    body: JSON.stringify({ valueInputOption: "RAW", data: [
      ...tabs.map((t) => ({ range: `${quote(t.title)}!A1`, majorDimension: "ROWS", values: tabValues(t) })),
      ...(about.length ? [{ range: `${quote(ABOUT_TAB)}!A1`, majorDimension: "ROWS", values: about }] : []),
    ] }),
  });
  await layout(token, base, [...tabs.flatMap((t, i) => tabLayout(ids[i], t)), ...aboutLayout(ids[tabs.length], about.length)]);
  await googleRequest(token, "drive", `/drive/v3/files/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ appProperties: { [STATE_KEY]: "ready" } }) });
  return { spreadsheet_id: id, url: spreadsheetUrl(id, ids[0])!, title, tabs: [...tabs.map((t) => t.title), ABOUT_TAB], replayed: false };
}

async function layout(token: string, base: string, requests: unknown[]): Promise<void> {
  const response = await fetch(`https://sheets.googleapis.com${base}:batchUpdate`, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(60_000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ requests }),
  });
  if (response.ok) return;
  const detail = await response.text().catch(() => "");
  console.error("[naming-sheet] layout refused", response.status, detail.replace(/"[^"]{120,}"/g, '"…"').slice(0, 600));
  const retryable = response.status === 429 || response.status >= 500;
  throw new DataError(retryable ? "GOOGLE_UNAVAILABLE" : "GOOGLE_DESTINATION_ERROR",
    retryable ? "Google temporarily limited this sheet. Retry with the same request id." : "Google refused the sheet's layout. Retry with the same request id.",
    retryable ? 503 : 403, retryable ? 60 : undefined);
}

async function ownSheet(token: string, p: Principal, spreadsheetId: string): Promise<{ title: string; tabs: { sheetId: number; title: string }[] }> {
  const meta = await googleRequest(token, "drive", `/drive/v3/files/${encodeURIComponent(spreadsheetId)}?fields=id,name,trashed,appProperties`, {}, [404]);
  const props = meta?.appProperties ?? {};
  if (meta?._status === 404 || meta?.trashed || !props[REQUEST_KEY] || props[WORKSPACE_KEY] !== (p.workspaceId ?? p.orgId))
    throw new DataError("NAMING_SHEET_NOT_FOUND", "No naming audit sheet of this workspace has this id in the linked Google account.", 404);
  const book = await googleRequest(token, "sheets", `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets(properties(sheetId,title))`);
  return { title: String(meta.name ?? ""), tabs: (book.sheets ?? []).map((s: any) => s.properties).filter((s: any) => s && s.title !== ABOUT_TAB) };
}

const text = (v: unknown) => (v === null || v === undefined ? "" : String(v));

async function read(token: string, p: Principal, spreadsheetId: string): Promise<NonNullable<NamingSheetData["read"]>> {
  const sheet = await ownSheet(token, p, spreadsheetId);
  const ranges = sheet.tabs.map((t) => `ranges=${encodeURIComponent(`${quote(t.title)}!A${NAMING_HEADER_ROW}:Z${NAMING_HEADER_ROW + NAMING_MAX_ROWS}`)}`).join("&");
  const got = ranges ? await googleRequest(token, "sheets", `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE`) : { valueRanges: [] };
  const tabs = sheet.tabs.map((t, i) => {
    const values: unknown[][] = got.valueRanges?.[i]?.values ?? [];
    const headers = (values[0] ?? []).map(text);
    const rows = values.slice(1).map((line, j) => ({ row: NAMING_HEADER_ROW + 1 + j, cells: Object.fromEntries(headers.map((h, k) => [h, text(line[k])])) }))
      .filter((r) => Object.values(r.cells).some((v) => v !== ""));
    return { title: t.title, sheetId: t.sheetId, headers, rows };
  });
  return { spreadsheet_id: spreadsheetId, title: sheet.title, tabs };
}

async function outcomes(token: string, p: Principal, spreadsheetId: string, list: NonNullable<Request["outcomes"]>): Promise<number> {
  const sheet = await read(token, p, spreadsheetId);
  const data: { range: string; values: (string | boolean)[][] }[] = [];
  const cleared: unknown[] = [];
  for (const o of list) {
    const t = sheet.tabs.find((x) => x.title === o.tab);
    if (!t) throw new DataError("INVALID_REQUEST", `The sheet has no tab ${o.tab}.`, 422);
    for (const [header, value] of Object.entries(o.cells)) {
      const index = t.headers.indexOf(header);
      if (index < 0) throw new DataError("INVALID_REQUEST", `The tab ${o.tab} has no column ${header}.`, 422);
      data.push({ range: `${quote(t.title)}!${letter(index)}${o.row}`, values: [[value ?? ""]] });
      if (value === null && typeof t.sheetId === "number") cleared.push({ setDataValidation: { range: { sheetId: t.sheetId, startRowIndex: o.row - 1, endRowIndex: o.row, startColumnIndex: index, endColumnIndex: index + 1 } } });
    }
  }
  if (cleared.length) await googleRequest(token, "sheets", `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`, { method: "POST", body: JSON.stringify({ requests: cleared }) });
  if (data.length) await googleRequest(token, "sheets", `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
    method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data }),
  });
  return data.length;
}

export async function namingSheet(sql: Sql, env: Env, p: Principal, request: Request): Promise<NamingSheetData> {
  owner(p);
  const connection = await connectionFor(sql, p, request.connectionId);
  const token = await googleAccessToken(sql, env, p, connection.id);
  const label = connection.label?.trim() || (await googleAccountLabel(token).catch(() => null)) || FALLBACK_LABEL;
  const named = { id: connection.id, label };
  if (request.mode === "check") return { connection: named };
  if (request.mode === "read") { const got = await read(token, p, request.spreadsheetId!); return { connection: named, read: { ...got, tabs: got.tabs.map(({ sheetId: _, ...t }) => t) } }; }
  if (request.mode === "outcomes") return { connection: named, written: { cells: await outcomes(token, p, request.spreadsheetId!, request.outcomes!) } };
  const sheet = await write(token, p, request);
  try {
    await audit(sql, p, "naming.sheet_created", sheet.spreadsheet_id, { request_id: request.requestId, connection_id: connection.id, replayed: sheet.replayed });
  } catch (error) {
    console.error("[naming-sheet] audit failed", error instanceof Error ? error.name : "error");
  }
  return { connection: named, sheet };
}

export async function namingSheetCall(sql: Sql, env: Env, input: unknown): Promise<NamingSheetReply> {
  try {
    const request = namingSheetInput.parse(input);
    const [user] = await sql<{ id: string }>`SELECT id FROM users WHERE clerk_user_id=${request.clerkUserId}`;
    if (!user) throw new DataError("UNAUTHORIZED", "Sign in before using Google Sheets.", 401);
    const p = await dashboardPrincipal(sql, request.orgId, user.id, request.workspaceId);
    return { data: await namingSheet(sql, env, p, request) };
  } catch (error) {
    if (error instanceof ChoiceError) return { error: { code: error.code, message: error.message, connections: error.connections } };
    if (error instanceof DataError) return { error: { code: error.code, message: error.message, ...(error.retryAfter ? { retry_after: error.retryAfter } : {}) } };
    if (error instanceof z.ZodError) return { error: { code: "INVALID_REQUEST", message: error.issues.map((issue) => issue.message).join(" ") } };
    console.error("[naming-sheet] failed", error instanceof Error ? error.name : "error");
    return { error: { code: "SHEET_REQUEST_FAILED", message: "The naming sheet could not be reached. Retry the same call." } };
  }
}
