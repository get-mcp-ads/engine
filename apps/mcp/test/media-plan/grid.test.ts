import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cellAt, gridPreview, readCsv, readGrid, readXlsx, GridError } from "../../src/media-plan/grid";
import { checkAgainstGrid } from "../../src/media-plan/tools";
import { documentSchema } from "../../src/media-plan/document";
import { truth } from "./fixtures";

const sample = (name: string) => new Uint8Array(readFileSync(join(__dirname, "..", "fixtures", "media-plan-samples", name)));

describe("media plan file reading", () => {
  it("reads every sheet of the template, its hidden list sheet and its cached values", () => {
    const g = readXlsx(sample("media-plan-template.xlsx"));
    expect(g.sheets.map(s => s.name)).toEqual(expect.arrayContaining(["Frame", "Lines", "Rules", "Audiences", "Formats and creatives", "Target KPIs", "Lists"]));
    expect(g.sheets.find(s => s.name === "Lists")?.hidden).toBe(true);
    expect(cellAt(g, "media-plan-template.xlsx!Lines!A2")?.text).toBe("fr-meta-awa-rent-hlv");
    expect(cellAt(g, "Frame!B5")?.text).toBe("Halvane Year-end season 2027");
  });
  it("reads the agency file with merged cells and text dates", () => {
    const g = readXlsx(sample("media-plan-agency.xlsx"));
    expect(g.sheets.length).toBeGreaterThan(3);
    expect(g.sheets.some(s => s.merged.length > 0)).toBe(true);
    expect(gridPreview(g)[0].rows.length).toBeGreaterThan(0);
  });
  it("decodes a Windows-1252 CSV without losing €, – or ’", () => {
    const g = readCsv(sample("media-plan-agency-copy.csv"), "media-plan-agency-copy.csv");
    const text = g.sheets[0].cells.map(c => c.text).join(" ");
    expect(text).toMatch(/€/); expect(text).toMatch(/–/); expect(text).toMatch(/’/);
    expect(readGrid(sample("media-plan-agency-copy.csv"), "x.csv").kind).toBe("csv");
  });
  it("finds every cited amount and date in its cell, and asks when a transcription differs", () => {
    const g = readXlsx(sample("media-plan-template.xlsx"));
    const doc = documentSchema.parse(structuredClone(truth.template.document));
    expect(checkAgainstGrid(doc, g)).toEqual([]);
    doc.lines[0].budget.amount = 61000;
    const q = checkAgainstGrid(doc, g);
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ kind: "conflict", blocking: true, entity: { kind: "line", id: doc.lines[0].id }, field: "budget.amount" });
    expect(q[0].options?.[0].label).toMatch(/file/);
  });
  it("accepts amounts the agency wrote in thousands", () => {
    const g = readXlsx(sample("media-plan-agency.xlsx"));
    const doc = documentSchema.parse(structuredClone(truth.agency.document));
    const q = checkAgainstGrid(doc, g);
    expect(q.filter(x => x.field === "budget.amount").map(x => x.message)).toEqual([]);
  });
  it("refuses what is not a workbook, and an encrypted one with a way out", () => {
    expect(() => readXlsx(new TextEncoder().encode("hello"))).toThrow(GridError);
    expect(() => readXlsx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toThrow(/encrypted or labelled/);
  });
});
