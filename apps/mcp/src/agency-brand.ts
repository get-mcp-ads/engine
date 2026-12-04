import type { Sql } from "./db";
import { readReportBrand } from "@get-mcp-ads/db/report-brand";
import type { WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { handoffLink } from "./handoff";
import type { BoundAccount, Env } from "./types";

export const AGENCY_BRAND_TOOL = "get_agency_brand";
const BRAND_PAGE = "/dashboard";

export const AGENCY_BRAND_DEFINITION = {
  name: AGENCY_BRAND_TOOL,
  title: "Agency brand",
  description: "Returns the agency's brand saved in Get MCP Ads: its name, accent colors and logo (the image's type, size and bytes in base64, with a file name, ready to save and upload into a Claude deck or whiteboard). Without a saved brand it says so and gives the page where an administrator sets it. Use when a deck, a board or a report should carry the agency's logo.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { title: "Agency brand", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
} as const;

const EXTENSION: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg" };

export function logoFile(dataUri: string | null | undefined, name: string) {
  const m = dataUri?.match(/^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const base64 = m[2];
  const bytes = Math.floor((base64.length * 3) / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
  const slug = name.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "agency";
  return { mime, bytes, base64, filename: `${slug}-logo.${EXTENSION[mime] ?? "png"}` };
}

export async function agencyBrand(sql: Sql | null, account: BoundAccount, env: Env) {
  const setAt = await handoffLink(env, account, BRAND_PAGE, account.workspaceId);
  const brand = sql ? await readReportBrand(sql as unknown as WorkspaceSql, account.orgId).catch(() => null) : null;
  if (!brand) return { brand: null, setAt, next: "No agency brand is saved. An administrator sets the name, logo and accent at setAt; meanwhile ask the person to attach the logo file, or write the agency's name as text." };
  const logo = logoFile(brand.logoDataUri, brand.name);
  return {
    brand: { name: brand.name, accent: brand.accent ?? null, accentDark: brand.accentDark ?? null, logo },
    setAt,
    next: logo
      ? "Save logo.base64 as a file named logo.filename and upload it where it is used (a Claude deck or whiteboard takes an uploaded file, never a link). If this host cannot write a file, ask the person to attach the logo."
      : "The brand has no logo: use its name as text, or ask the person to attach the logo file.",
  };
}
