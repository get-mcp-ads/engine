import { unzipSync, strFromU8 } from "fflate";

export type Cell = { ref: string; row: number; col: number; value: string | number | boolean | null; text: string; formula?: true; date?: string };
export type Sheet = { name: string; hidden: boolean; rows: number; cols: number; cells: Cell[]; merged: string[] };
export type Grid = { kind: "xlsx" | "csv"; sheets: Sheet[]; warnings: string[] };
const MAX_PART = 8 * 1024 * 1024, MAX_CELLS = 200_000;
export class GridError extends Error { constructor(public code: string, message: string) { super(message); } }

const colIndex = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
export const colLetters = (n: number) => { let s = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const unescape = (s: string) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => e === "lt" ? "<" : e === "gt" ? ">" : e === "amp" ? "&" : e === "quot" ? '"' : e === "apos" ? "'" : String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
const textOf = (xml: string) => unescape([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(""));
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
const excelDate = (serial: number) => new Date(Math.round((serial - 25569) * 86400000)).toISOString().slice(0, 10);

export function readXlsx(bytes: Uint8Array): Grid {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new GridError("PROTECTED_FILE", "This workbook is encrypted or labelled (Purview/IRM). Export an unprotected copy, or have the assistant transcribe it.");
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new GridError("NOT_XLSX", "This file is not an .xlsx workbook.");
  let parts: Record<string, Uint8Array>;
  try { parts = unzipSync(bytes, { filter: f => /^xl\/(workbook\.xml|sharedStrings\.xml|styles\.xml|worksheets\/sheet\d+\.xml|_rels\/workbook\.xml\.rels)$/.test(f.name) && f.originalSize <= MAX_PART }); }
  catch { throw new GridError("UNREADABLE", "The workbook could not be opened."); }
  const read = (p: string) => (parts[p] ? strFromU8(parts[p]) : "");
  const warnings: string[] = [];
  const shared = [...read("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => textOf(m[1]));
  const styles = read("xl/styles.xml");
  const customDates = new Set([...styles.matchAll(/<numFmt\b[^>]*>/g)].filter(m => /formatCode="[^"]*(?:y|d|m{1,2}\b)[^"]*"/i.test(m[0]) && !/formatCode="[^"]*[#0]/.test(m[0])).map(m => Number(attr(m[0], "numFmtId"))));
  const xfs = [...(styles.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? "").matchAll(/<xf\b[^>]*\/?>/g)].map(m => Number(attr(m[0], "numFmtId") ?? 0));
  const isDateStyle = (s: number) => { const f = xfs[s]; return f != null && (BUILTIN_DATE_FORMATS.has(f) || customDates.has(f)); };
  const rels = Object.fromEntries([...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map(m => [attr(m[0], "Id"), attr(m[0], "Target")]));
  const workbook = read("xl/workbook.xml");
  if (/<externalReferences|<connections/.test(workbook)) warnings.push("The workbook links to external data; linked values are read as cached, never refreshed.");
  const sheets: Sheet[] = [];
  let total = 0;
  for (const m of workbook.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const name = unescape(attr(m[0], "name") ?? "Sheet"), rid = attr(m[0], "r:id"), state = attr(m[0], "state");
    const target = rid && rels[rid] ? `xl/${rels[rid]!.replace(/^\/?xl\//, "")}` : "";
    const xml = read(target);
    if (!xml) { if (target) warnings.push(`Sheet ${name} is too large or unreadable and was skipped.`); continue; }
    const cells: Cell[] = [];
    let maxR = 0, maxC = 0;
    for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1], "r"); if (!ref) continue;
      const [, letters, rowStr] = ref.match(/^([A-Z]+)(\d+)$/) ?? [];
      if (!letters) continue;
      const t = attr(c[1], "t"), s = Number(attr(c[1], "s") ?? 0), body = c[2] ?? "";
      const raw = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value: Cell["value"] = null;
      if (t === "s" && raw != null) value = shared[Number(raw)] ?? "";
      else if (t === "inlineStr") value = textOf(body);
      else if (t === "str" || t === "e") value = raw != null ? unescape(raw) : null;
      else if (t === "b") value = raw === "1";
      else if (raw != null) value = Number(raw);
      if (value === null || value === "") continue;
      const cell: Cell = { ref, row: Number(rowStr), col: colIndex(letters), value, text: String(value) };
      if (/<f[\s>]/.test(body)) cell.formula = true;
      if (typeof value === "number" && isDateStyle(s) && value > 1 && value < 2958466) { cell.date = excelDate(value); cell.text = cell.date; }
      cells.push(cell);
      maxR = Math.max(maxR, cell.row); maxC = Math.max(maxC, cell.col);
      if (++total > MAX_CELLS) throw new GridError("TOO_LARGE", "The workbook has more than 200,000 filled cells.");
    }
    const merged = [...xml.matchAll(/<mergeCell\b[^>]*ref="([^"]+)"/g)].map(x => x[1]);
    sheets.push({ name, hidden: state === "hidden" || state === "veryHidden", rows: maxR, cols: maxC, cells, merged });
  }
  if (!sheets.length) throw new GridError("EMPTY", "No readable sheet in this workbook.");
  return { kind: "xlsx", sheets, warnings };
}

export function readCsv(bytes: Uint8Array, name = "CSV"): Grid {
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes); } catch { text = new TextDecoder("windows-1252").decode(bytes); }
  text = text.replace(/^﻿/, "");
  let sep: string | undefined;
  const sepLine = text.match(/^sep=(.)\r?\n/);
  if (sepLine) { sep = sepLine[1]; text = text.slice(sepLine[0].length); }
  const head = text.split(/\r?\n/).slice(0, 10).join("\n");
  sep ??= [";", ",", "\t"].map(s => [s, head.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const cells: Cell[] = [];
  let row = 1, col = 1, cur = "", quoted = false, maxC = 0;
  const push = () => { if (cur !== "") { const n = /^-?\d+(?:[.,]\d+)?$/.test(cur.trim()) ? Number(cur.trim().replace(",", ".")) : null; cells.push({ ref: `${colLetters(col)}${row}`, row, col, value: n ?? cur, text: cur }); } maxC = Math.max(maxC, col); cur = ""; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch; continue; }
    if (ch === '"' && cur === "") quoted = true;
    else if (ch === sep) { push(); col++; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; push(); row++; col = 1; }
    else cur += ch;
    if (cells.length > MAX_CELLS) throw new GridError("TOO_LARGE", "The file has more than 200,000 filled cells.");
  }
  if (cur) push();
  return { kind: "csv", sheets: [{ name, hidden: false, rows: row, cols: maxC, cells, merged: [] }], warnings: [] };
}

export function readGrid(bytes: Uint8Array, fileName: string, mimeType?: string): Grid {
  if (/\.csv$/i.test(fileName) || mimeType === "text/csv") return readCsv(bytes, fileName);
  return readXlsx(bytes);
}

export function cellAt(grid: Grid, ref: string) {
  const m = ref.match(/^(?:[^!]+!)?([^!]+)!([A-Z]+)(\d+)(?::[A-Z]+\d+)?$/) ?? ref.match(/^()([A-Z]+)(\d+)$/);
  if (!m) return null;
  const sheet = m[1] ? grid.sheets.find(s => s.name === m[1]) : grid.sheets[0];
  return sheet?.cells.find(c => c.ref === `${m[2]}${m[3]}`) ?? null;
}
export function gridPreview(grid: Grid, maxRows = 400) {
  return grid.sheets.map(s => {
    const byRow = new Map<number, Cell[]>();
    for (const c of s.cells) byRow.set(c.row, [...(byRow.get(c.row) ?? []), c]);
    const rows = [...byRow.keys()].sort((a, b) => a - b).slice(0, maxRows);
    return { sheet: s.name, hidden: s.hidden, merged: s.merged.slice(0, 50), rows: rows.map(r => `${r}\t${byRow.get(r)!.sort((a, b) => a.col - b.col).map(c => `${c.ref}=${c.text.replace(/\s+/g, " ").slice(0, 120)}`).join("\t")}`), truncated: byRow.size > maxRows };
  });
}
