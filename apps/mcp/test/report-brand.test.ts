import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REPORT_BRAND_SCHEMA, LIGHT_PAGE, checkBrand, checkLogo, contrast, darkAccent, DARK_PAGE, logoAspect, logoReadsOn, showsBrandName } from "@get-mcp-ads/db/report-brand";

const b64 = (s: string) => Buffer.from(s).toString("base64");
describe("agency brand on client pages", () => {
  it("lifts a dark accent for the dark page and keeps 4.5:1 on both", () => {
    expect(contrast("#1D3557", "#ffffff")).toBeCloseTo(12.4, 1);
    const dark = darkAccent("#1D3557");
    expect(contrast(dark, DARK_PAGE)).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#1D3557", DARK_PAGE)).toBeLessThan(2);
    const ok = checkBrand({ name: "Atelier Nord", accent: "#1d3557" });
    expect(ok).toMatchObject({ ok: true, accent: "#1D3557" });
  });
  it("refuses an accent too pale for a white page, a missing name, and a logo that runs something", () => {
    expect(checkBrand({ name: "Atelier Nord", accent: "#ffd60a" })).toMatchObject({ ok: false, field: "accent" });
    expect(checkBrand({ name: "  " })).toMatchObject({ ok: false, field: "name" });
    expect(checkLogo(`data:image/svg+xml;base64,${b64('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')}`)).toMatch(/runs something/);
    expect(checkLogo(`data:image/svg+xml;base64,${b64('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>')}`)).toBeNull();
    expect(checkLogo("data:image/jpeg;base64,AAAA")).toMatch(/PNG or SVG/);
    expect(checkLogo(`data:image/png;base64,${Buffer.alloc(210 * 1024).toString("base64")}`)).toMatch(/200 KB/);
  });
  it("applies at first use what migrations 0077 and 0085 apply", () => {
    const squash = (s: string) => s.replace(/\s+/g, " ").trim();
    const read = (f: string) => readFileSync(new URL(`../../../packages/db/drizzle/${f}`, import.meta.url), "utf8").replace(/^--.*$/gm, "").replace(/\bBEGIN;|\bCOMMIT;/g, "");
    const file = read("0077_report_brands.sql") + read("0085_report_brand_dark.sql");
    expect(file.split(";").map(squash).filter(Boolean)).toEqual(REPORT_BRAND_SCHEMA.map(squash));
  });
});

describe("dark tint", () => {
  it("lifts the accent to a clear tint at 7:1 on the dark page", () => {
    const dark = darkAccent("#1D3557");
    expect(contrast(dark, DARK_PAGE)).toBeGreaterThanOrEqual(7);
    expect(contrast(dark, DARK_PAGE)).toBeLessThan(8.5);
  });
});

const png = (w: number, h: number) => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(b);
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return `data:image/png;base64,${b.toString("base64")}`;
};
const svg = (attrs: string) => `data:image/svg+xml;base64,${b64(`<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><path d="M0 0h1"/></svg>`)}`;

describe("dark-page variants", () => {
  it("keeps a tint the person chose when it reads on a black page, and refuses one that does not", () => {
    expect(checkBrand({ name: "Atelier Nord", accent: "#1D3557" })).toMatchObject({ ok: true, accentDarkSet: false });
    expect(checkBrand({ name: "Atelier Nord", accent: "#1D3557", accentDark: "#a8c5ff" })).toMatchObject({ ok: true, accentDark: "#A8C5FF", accentDarkSet: true });
    expect(checkBrand({ name: "Atelier Nord", accent: "#1D3557", accentDark: "#1D3557" })).toMatchObject({ ok: false, field: "accentDark" });
    expect(checkBrand({ name: "Atelier Nord", accentDark: "#a8c5ff" })).toMatchObject({ ok: false, field: "accentDark" });
  });
  it("checks the dark logo like the light one and asks for the light one first", () => {
    const logo = svg('viewBox="0 0 32 32"');
    expect(checkBrand({ name: "Atelier Nord", logoDataUri: logo, logoDarkDataUri: logo })).toMatchObject({ ok: true });
    expect(checkBrand({ name: "Atelier Nord", logoDarkDataUri: logo })).toMatchObject({ ok: false, field: "logoDark" });
    expect(checkBrand({ name: "Atelier Nord", logoDataUri: logo, logoDarkDataUri: "data:image/jpeg;base64,AAAA" })).toMatchObject({ ok: false, field: "logoDark" });
  });
  it("reads the shape of a PNG or SVG logo", () => {
    expect(logoAspect(png(600, 120))).toBe(5);
    expect(logoAspect(svg('viewBox="0 0 240 48"'))).toBe(5);
    expect(logoAspect(svg('width="64" height="64"'))).toBe(1);
    expect(logoAspect(svg(""))).toBeNull();
  });
  it("writes the name beside a square mark, not beside a wordmark", () => {
    expect(showsBrandName(null)).toBe(true);
    expect(showsBrandName(png(64, 64))).toBe(true);
    expect(showsBrandName(svg('viewBox="0 0 240 48"'))).toBe(false);
    expect(showsBrandName(svg(""))).toBe(true);
  });
  it("tells a black logo on a clear ground vanishes on a black page", () => {
    const px = (rgba: number[], n: number) => Array.from({ length: n }, () => rgba).flat();
    const black = [...px([0, 0, 0, 255], 30), ...px([0, 0, 0, 0], 70)];
    expect(logoReadsOn(black, LIGHT_PAGE)).toBe(true);
    expect(logoReadsOn(black, DARK_PAGE)).toBe(false);
    expect(logoReadsOn(px([255, 255, 255, 255], 10), DARK_PAGE)).toBe(true);
    expect(logoReadsOn(px([0, 0, 0, 0], 10), DARK_PAGE)).toBe(false);
    const navyTile = [...px([29, 53, 87, 255], 90), ...px([255, 255, 255, 255], 6), ...px([0, 0, 0, 0], 4)];
    expect(logoReadsOn(navyTile, DARK_PAGE)).toBe(true);
  });
});
