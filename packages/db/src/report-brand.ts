import type { WorkspaceSql } from "./workspaces";

export const LOGO_MAX_BYTES = 200 * 1024;
export const BRAND_NAME_MAX = 80;
export const LIGHT_PAGE = "#ffffff";
export const DARK_PAGE = "#101010";
export const MIN_CONTRAST = 4.5;
export const DARK_TINT_CONTRAST = 7;

export type ReportBrand = { name: string; logoDataUri: string | null; logoDarkDataUri: string | null; accent: string | null; accentDark: string | null; accentDarkSet: boolean; updatedAt: string | null };
export type BrandInput = { name: string; accent?: string | null; accentDark?: string | null; logoDataUri?: string | null; logoDarkDataUri?: string | null };

export const REPORT_BRAND_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS report_brands (
  org_id uuid PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  name text NOT NULL,
  logo text,
  accent text,
  accent_dark text,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
)`,
  `ALTER TABLE report_brands ADD COLUMN IF NOT EXISTS logo_dark text`,
  `ALTER TABLE report_brands ADD COLUMN IF NOT EXISTS accent_dark_set boolean NOT NULL DEFAULT false`,
];

const HEX = /^#[0-9a-f]{6}$/i;
const channel = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
function rgb(hex: string): [number, number, number] { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
const toHex = ([r, g, b]: number[]) => "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
export function luminance(hex: string): number { const [r, g, b] = rgb(hex); return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b); }
export function contrast(a: string, b: string): number { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }

export function darkAccent(accent: string, page = DARK_PAGE, target = DARK_TINT_CONTRAST): string {
  const base = rgb(accent);
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const mixed = toHex(base.map((c) => c + (255 - c) * t));
    if (contrast(mixed, page) >= target) return mixed;
  }
  return "#FFFFFF";
}

export type BrandField = "name" | "accent" | "accentDark" | "logo" | "logoDark";
export type BrandCheck = { ok: true; accent: string | null; accentDark: string | null; accentDarkSet: boolean; contrastLight: number | null; contrastDark: number | null } | { ok: false; field: BrandField; message: string };

export function checkBrand(input: BrandInput): BrandCheck {
  const name = input.name.trim();
  if (!name) return { ok: false, field: "name", message: "Add the agency's name: it signs every client page." };
  if (name.length > BRAND_NAME_MAX) return { ok: false, field: "name", message: `Keep the name under ${BRAND_NAME_MAX} characters.` };
  let accent: string | null = null, accentDark: string | null = null, contrastLight: number | null = null, contrastDark: number | null = null;
  if (input.accent) {
    if (!HEX.test(input.accent)) return { ok: false, field: "accent", message: "Write the accent as a hex color, like #1D3557." };
    accent = input.accent.toUpperCase();
    contrastLight = contrast(accent, LIGHT_PAGE);
    if (contrastLight < MIN_CONTRAST) return { ok: false, field: "accent", message: `This accent reads at ${contrastLight.toFixed(1)}:1 on a white page; client pages need 4.5:1. Pick a darker shade.` };
    accentDark = darkAccent(accent);
  }
  let accentDarkSet = false;
  if (input.accentDark) {
    if (!accent) return { ok: false, field: "accentDark", message: "Set the accent first: the dark-page tint adjusts it." };
    if (!HEX.test(input.accentDark)) return { ok: false, field: "accentDark", message: "Write the tint as a hex color, like #93A9C9." };
    const chosen = input.accentDark.toUpperCase();
    const c = contrast(chosen, DARK_PAGE);
    if (c < MIN_CONTRAST) return { ok: false, field: "accentDark", message: `This tint reads at ${c.toFixed(1)}:1 on a black page; client pages need 4.5:1. Pick a lighter shade.` };
    accentDark = chosen;
    accentDarkSet = true;
  }
  if (accentDark) contrastDark = contrast(accentDark, DARK_PAGE);
  if (input.logoDataUri) {
    const logo = checkLogo(input.logoDataUri);
    if (logo) return { ok: false, field: "logo", message: logo };
  }
  if (input.logoDarkDataUri) {
    if (!input.logoDataUri) return { ok: false, field: "logoDark", message: "Add the logo for white pages first." };
    const logo = checkLogo(input.logoDarkDataUri);
    if (logo) return { ok: false, field: "logoDark", message: logo };
  }
  return { ok: true, accent, accentDark, accentDarkSet, contrastLight, contrastDark };
}

export function checkLogo(dataUri: string): string | null {
  const m = dataUri.match(/^data:(image\/png|image\/svg\+xml);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return "Use a PNG or SVG file.";
  const bytes = Math.floor((m[2].length * 3) / 4) - (m[2].endsWith("==") ? 2 : m[2].endsWith("=") ? 1 : 0);
  if (bytes > LOGO_MAX_BYTES) return "Keep the logo under 200 KB.";
  const head = atob(m[2].slice(0, 16));
  if (m[1] === "image/png" && !head.startsWith("\x89PNG")) return "This file is not a PNG.";
  if (m[1] === "image/svg+xml") {
    const text = atob(m[2]);
    if (!/<svg[\s>]/i.test(text)) return "This file is not an SVG.";
    if (/<script|\son\w+\s*=|javascript:|<foreignObject|xlink:href\s*=\s*["']?(?!#)|\shref\s*=\s*["']?(?!#)/i.test(text)) return "This SVG links or runs something: export it again as a plain drawing.";
  }
  return null;
}

export function logoAspect(dataUri: string): number | null {
  const m = dataUri.match(/^data:(image\/png|image\/svg\+xml);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  try {
    if (m[1] === "image/png") {
      const head = atob(m[2].slice(0, 32));
      if (head.length < 24 || !head.startsWith("\x89PNG")) return null;
      const u32 = (o: number) => ((head.charCodeAt(o) << 24) >>> 0) + (head.charCodeAt(o + 1) << 16) + (head.charCodeAt(o + 2) << 8) + head.charCodeAt(o + 3);
      const w = u32(16), h = u32(20);
      return w > 0 && h > 0 ? w / h : null;
    }
    const text = atob(m[2]);
    const tag = text.match(/<svg\b[^>]*>/i)?.[0] ?? "";
    const vb = tag.match(/\sviewBox\s*=\s*["']\s*[-\d.eE]+[\s,]+[-\d.eE]+[\s,]+([\d.eE]+)[\s,]+([\d.eE]+)/i);
    if (vb) { const w = parseFloat(vb[1]), h = parseFloat(vb[2]); return w > 0 && h > 0 ? w / h : null; }
    const w = parseFloat(tag.match(/\swidth\s*=\s*["']?([\d.]+)(?:px)?["'\s>]/i)?.[1] ?? ""), h = parseFloat(tag.match(/\sheight\s*=\s*["']?([\d.]+)(?:px)?["'\s>]/i)?.[1] ?? "");
    return w > 0 && h > 0 ? w / h : null;
  } catch { return null; }
}

export const WORDMARK_ASPECT = 1.6;

export function showsBrandName(logoDataUri: string | null): boolean {
  if (!logoDataUri) return true;
  const aspect = logoAspect(logoDataUri);
  return aspect === null || aspect < WORDMARK_ASPECT;
}

export const OWN_GROUND_SHARE = 0.85;
export function logoReadsOn(rgba: ArrayLike<number>, page: string, minShare = 0.25): boolean {
  const [pr, pg, pb] = rgb(page);
  const pageLum = luminance(page);
  let seen = 0, apart = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    if (a < 0.5) continue;
    seen++;
    const px = toHex([rgba[i] * a + pr * (1 - a), rgba[i + 1] * a + pg * (1 - a), rgba[i + 2] * a + pb * (1 - a)]);
    const l = luminance(px), [x, y] = l > pageLum ? [l, pageLum] : [pageLum, l];
    if ((x + 0.05) / (y + 0.05) >= 1.8) apart++;
  }
  if (seen === 0) return false;
  if (seen / Math.max(1, Math.floor(rgba.length / 4)) >= OWN_GROUND_SHARE) return true;
  return apart / seen >= minShare;
}

let ready: WeakMap<object, Promise<void>> = new WeakMap();
async function ensure(sql: WorkspaceSql): Promise<void> {
  let p = ready.get(sql as object);
  if (!p) {
    p = (async () => { for (const s of REPORT_BRAND_SCHEMA) await sql(Object.assign([s], { raw: [s] }) as unknown as TemplateStringsArray); })();
    p.catch(() => ready.delete(sql as object));
    ready.set(sql as object, p);
  }
  return p;
}
export function resetReportBrandCache() { ready = new WeakMap(); }

export async function readReportBrand(sql: WorkspaceSql, orgId: string): Promise<ReportBrand | null> {
  await ensure(sql);
  const rows = await sql<{ name: string; logo: string | null; logo_dark: string | null; accent: string | null; accent_dark: string | null; accent_dark_set: boolean | null; updated_at: string | Date }>`
    SELECT name, logo, logo_dark, accent, accent_dark, accent_dark_set, updated_at FROM report_brands WHERE org_id = ${orgId}::uuid`;
  const r = rows[0];
  return r ? { name: r.name, logoDataUri: r.logo, logoDarkDataUri: r.logo ? r.logo_dark : null, accent: r.accent, accentDark: r.accent_dark, accentDarkSet: Boolean(r.accent_dark_set), updatedAt: new Date(r.updated_at).toISOString() } : null;
}

export async function saveReportBrand(sql: WorkspaceSql, orgId: string, by: string, input: BrandInput): Promise<ReportBrand> {
  const check = checkBrand(input);
  if (!check.ok) throw Object.assign(new Error(check.message), { field: check.field });
  await ensure(sql);
  const name = input.name.trim(), logo = input.logoDataUri ?? null, logoDark = logo ? input.logoDarkDataUri ?? null : null;
  const rows = await sql<{ updated_at: string | Date }>`
    INSERT INTO report_brands (org_id, name, logo, logo_dark, accent, accent_dark, accent_dark_set, updated_by, updated_at)
    VALUES (${orgId}::uuid, ${name}, ${logo}, ${logoDark}, ${check.accent}, ${check.accentDark}, ${check.accentDarkSet}, ${by}, now())
    ON CONFLICT (org_id) DO UPDATE SET name = EXCLUDED.name, logo = EXCLUDED.logo, logo_dark = EXCLUDED.logo_dark, accent = EXCLUDED.accent,
      accent_dark = EXCLUDED.accent_dark, accent_dark_set = EXCLUDED.accent_dark_set, updated_by = EXCLUDED.updated_by, updated_at = now()
    RETURNING updated_at`;
  return { name, logoDataUri: logo, logoDarkDataUri: logoDark, accent: check.accent, accentDark: check.accentDark, accentDarkSet: check.accentDarkSet, updatedAt: new Date(rows[0].updated_at).toISOString() };
}
