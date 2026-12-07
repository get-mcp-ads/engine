import { offeredCloudProviders } from "@get-mcp-ads/db/launcher";
import { MICROSOFT_ANY, MICROSOFT_PERSONAL, isComposioDrive, isComposioMicrosoft, microsoftAccountIssuer, microsoftLinkIssuer, microsoftTenantName } from "@get-mcp-ads/db/composio";
import type { Sql } from "../db";
import type { BoundAccount, Env } from "../types";
import { handoffLink } from "../handoff";
import { MediaError } from "../launcher/errors";
import { linkProvider } from "../launcher/link-import";
import { planSheetBytes, planSheetMeta, resolvePlanSheet, type PlanSheetMeta, type PlanSheetSource } from "../launcher/cloud";
import { GridError, readGrid, type Grid } from "../media-plan/grid";

export type Blocked =
  | { status: "unsupported"; reason: string }
  | { status: "connect_required"; provider: string; connectUrl: string; reason: string }
  | { status: "unreadable"; provider: string; code: string; reason: string };

const LABEL = { google_drive: "Google Drive", sharepoint: "SharePoint or OneDrive" } as const;
const NO_ACCESS = {
  google_drive: "The connected Google account cannot open this file. Ask the person to share it with that account, or to connect the Google account that owns it.",
  sharepoint: "The connected Microsoft account cannot open this file. Ask the person to check that it was shared with that account, or to connect the Microsoft account it was shared with.",
} as const;
const owner = (account: Pick<BoundAccount, "orgId" | "workspaceId">) => ({ orgId: account.orgId, workspaceId: account.workspaceId ?? account.orgId });

async function candidates(sql: Sql, account: Pick<BoundAccount, "orgId" | "workspaceId">, provider: "google_drive" | "sharepoint") {
  const { orgId, workspaceId } = owner(account);
  const rows = await sql`SELECT id, scopes, provider_account_id FROM launcher_connections WHERE org_id=${orgId} AND workspace_id=${workspaceId} AND provider=${provider} AND revoked_at IS NULL AND canonical_connection_id IS NULL ORDER BY created_at DESC` as { id: string; scopes: string[] | null; provider_account_id?: string | null }[];
  return rows.filter((row) => (provider === "google_drive" ? isComposioDrive(row.scopes) : isComposioMicrosoft(row.scopes)));
}

export async function openPlanSheet(sql: Sql, env: Env, account: BoundAccount, url: string, connectionId?: string): Promise<{ meta: PlanSheetMeta } | Blocked> {
  const provider = linkProvider(url);
  if (provider !== "google_drive" && provider !== "sharepoint")
    return { status: "unsupported", reason: "Use the link of a Google Sheet, or of an Excel or CSV file in Google Drive, SharePoint or OneDrive." };
  const workspaceId = owner(account).workspaceId;
  const connect = async (path: string, reason: string): Promise<Blocked> => ({ status: "connect_required", provider, connectUrl: await handoffLink(env, account, path, workspaceId), reason });
  let rows = await candidates(sql, account, provider);
  if (connectionId) rows = rows.filter((row) => row.id === connectionId);
  if (!rows.length && !offeredCloudProviders(env as Record<string, string | undefined>).includes(provider))
    return { status: "unsupported", reason: `${LABEL[provider]} is not available in this workspace yet.` };
  let tenant: string | null = null;
  if (provider === "sharepoint") {
    const issuer = microsoftLinkIssuer(url);
    tenant = issuer ? microsoftTenantName(issuer) : null;
    const rank = (row: { provider_account_id?: string | null }) => {
      const own = microsoftAccountIssuer(row.provider_account_id);
      return own === issuer ? 0 : own === MICROSOFT_ANY || (issuer === MICROSOFT_PERSONAL && own === MICROSOFT_PERSONAL) ? 1 : 2;
    };
    rows = rows.filter((row) => rank(row) < 2).sort((a, b) => rank(a) - rank(b));
  }
  const path = provider === "sharepoint" ? "/dashboard/exports?source=sharepoint" + (tenant ? "&tenant=" + encodeURIComponent(tenant) : "") : "/dashboard/exports?source=google_drive";
  const reason = `Connect ${LABEL[provider]} once in this workspace, with an account that can open this file, then link the sheet again.`;
  if (!rows.length) return connect(path, reason);
  let last: MediaError | undefined;
  for (const row of rows.slice(0, 3)) {
    try {
      return { meta: await resolvePlanSheet(sql, env, owner(account), row.id, provider, url) };
    } catch (error) {
      if (!(error instanceof MediaError)) throw error;
      last = error;
      if (!["SOURCE_ACCESS", "SOURCE_LINK"].includes(error.code)) break;
    }
  }
  if (last?.code === "SOURCE_ACCESS") return provider === "sharepoint" ? connect(path, reason) : { status: "unreadable", provider, code: last.code, reason: NO_ACCESS[provider] };
  return { status: "unreadable", provider, code: last?.code ?? "SOURCE_ACCESS", reason: last?.message ?? NO_ACCESS[provider] };
}

export async function readPlanSheet(sql: Sql, env: Env, account: Pick<BoundAccount, "orgId" | "workspaceId">, source: PlanSheetSource, options: { knownVersion?: string | null } = {}): Promise<{ meta: PlanSheetMeta; grid: Grid | null }> {
  const meta = await planSheetMeta(sql, env, owner(account), source);
  if (options.knownVersion && options.knownVersion === meta.version) return { meta, grid: null };
  const { bytes, kind } = await planSheetBytes(sql, env, owner(account), meta);
  try {
    return { meta, grid: readGrid(bytes, kind === "csv" ? `${meta.name}.csv` : meta.name, kind === "csv" ? "text/csv" : undefined) };
  } catch (error) {
    if (error instanceof GridError) throw new MediaError(error.code, error.message);
    throw error;
  }
}
