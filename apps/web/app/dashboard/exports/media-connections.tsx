import { CLOUD_PROVIDERS, LAUNCHER_LIMITS, figmaConsentOpen, offeredCloudProviders, type CloudProvider } from "@get-mcp-ads/db/launcher";
import { composioDriveEnabled, isComposioDrive, isComposioMicrosoft, microsoftAccountIssuer, microsoftTenantName } from "@get-mcp-ads/db/composio";
import { Grid } from "@/components/app/shell";
import { cn } from "@/lib/utils";
import { dataSql } from "@/lib/data-api";
import type { Workspace } from "@/lib/workspace";
import { CloudConnector, type MediaConnection } from "./cloud-connector";
import { SheetsConnection } from "./sheets-connection";
const SHORT_NAMES: Record<CloudProvider, string | string[]> = {
  google_drive: "Drive",
  dropbox: "Dropbox",
  figma: "Figma",
  frameio: "Frame.io",
  keepeek: "Keepeek",
  sharepoint: ["SharePoint", "OneDrive"],
};
const OR_LIST = new Intl.ListFormat("en-GB", { style: "long", type: "disjunction" });

export async function MediaConnections({
  workspace: w,
  source,
  status,
  connection,
  google,
  tenant,
}: {
  workspace: Workspace;
  source?: string;
  status?: string;
  connection?: string;
  google?: string;
  tenant?: string;
}) {
  const rows =
    await dataSql<MediaConnection & { provider_account_id: string | null }>`SELECT id,provider,label,scopes,provider_account_id FROM launcher_connections WHERE org_id=${w.orgId} AND workspace_id=${w.workspaceId} AND revoked_at IS NULL AND canonical_connection_id IS NULL ORDER BY created_at DESC`;
  const sources: MediaConnection[] = rows
    .filter((s) =>
      s.provider === "google_drive" ? isComposioDrive(s.scopes) : s.provider === "sharepoint" ? isComposioMicrosoft(s.scopes) : true,
    )
    .map(({ provider_account_id, ...s }) => {
      if (s.provider !== "sharepoint") return s;
      const issuer = microsoftAccountIssuer(provider_account_id);
      return { ...s, tenant: issuer ? microsoftTenantName(issuer) : null };
    });
  const limits = LAUNCHER_LIMITS[w.plan],
    admin = ["owner", "admin"].includes(w.role);
  const offered = offeredCloudProviders(process.env), figmaOpen = figmaConsentOpen(process.env), driveOpen = composioDriveEnabled(process.env);
  const providers = CLOUD_PROVIDERS.filter(provider =>
    offered.includes(provider) || sources.some(s => s.provider === provider),
  );
  const five = providers.length === 5;
  const columns = five
    ? "lg:grid-cols-6"
    : providers.length === 4 ? "lg:grid-cols-2 xl:grid-cols-4" : providers.length === 3 || providers.length === 6 ? undefined : "lg:grid-cols-2";
  const span = (i: number) =>
    !five ? undefined : i < 3 ? "lg:col-span-2" : i === 4 ? "sm:col-span-2 lg:col-span-3" : "lg:col-span-3";
  return (
    <section aria-labelledby="file-connections" className="min-w-0">
      <h2 id="file-connections" className="type-app-section">
        File connections
      </h2>
      <p className="text-note mt-1 max-w-[72ch] text-muted-foreground">
        Send reports to Sheets. Bring media from {OR_LIST.format(providers.flatMap((p) => SHORT_NAMES[p]))} into your conversation.
      </p>
      <Grid className={cn("mt-3.5", columns)}>
        <SheetsConnection googleStatus={google} wide />
        {providers.map((provider, i) => (
          <CloudConnector
            key={provider}
            provider={provider}
            className={span(i)}
            connections={sources.filter((s) => s.provider === provider)}
            admin={admin}
            canConnect={provider === "figma" ? figmaOpen : provider === "google_drive" ? driveOpen : offered.includes(provider)}
            canSelect={w.permission === "write" && limits.files > 0}
            limit={limits.files}
            batchBytes={limits.batchBytes}
            workspaceId={w.workspaceId}
            initialOpen={source === provider}
            selected={connection}
            status={source === provider ? status : undefined}
            tenant={source === provider && provider === "sharepoint" ? tenant : undefined}
          />
        ))}
      </Grid>
    </section>
  );
}
