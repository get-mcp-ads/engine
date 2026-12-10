import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { MarkTile, Page, PageHeader, Row, Rows, Section } from "@/components/app/shell";
import { PlatformMark, type PlatformMarkId } from "@/components/brand/platform-mark";
import { CopyField } from "@/components/copy-field";
import { Button } from "@/components/ui/button";
import { listAccessTokens } from "@/lib/access-tokens";
import { can } from "@/lib/permissions";
import { MCP_PUBLIC_URL } from "@/lib/site";
import { heldSource } from "@/lib/unlisted-sources";
import { listConnections, requireWorkspace } from "@/lib/workspace";
import { workspaceSql } from "@/lib/workspace-db";
import { grantedWorkspaceAccess } from "@get-mcp-ads/db/workspaces";
import { AccessTokens } from "./access-tokens";

export const metadata = { title: "Overview" };

export default async function OverviewPage() {
  const workspace = await requireWorkspace();
  const [connections, tokenAccess] = await Promise.all([
    listConnections(workspace.orgId, workspace.workspaceId),
    Promise.all([
      listAccessTokens(workspaceSql, workspace.orgId, workspace.userId),
      grantedWorkspaceAccess(workspaceSql, workspace.orgId, workspace.userId, "all"),
    ]).catch(() => null),
  ]);
  const active = connections.filter((c) => c.status === "active");

  return (
    <Page>
      <PageHeader
        eyebrow={workspace.workspaceName}
        title="Overview"
        lede="Add this endpoint to any MCP client. The client registers itself and asks you to approve it once in this browser."
      />

      <Section title="MCP endpoint">
        <CopyField value={MCP_PUBLIC_URL} />
        <div className="mt-4">
          <CopyField value={`claude mcp add --transport http get-mcp-ads ${MCP_PUBLIC_URL}`} label="Claude Code" size="sm" tone="quiet" />
        </div>
      </Section>

      {tokenAccess ? (
        <AccessTokens
          tokens={tokenAccess[0]}
          workspaces={tokenAccess[1].map((w) => ({ id: w.id, name: w.name }))}
          endpoint={MCP_PUBLIC_URL}
          allowed={can(workspace.role, "useGateway")}
        />
      ) : null}

      <Section
        title="Connected sources"
        description="Only the ad accounts selected in this workspace are reachable by your assistants."
        action={
          <Button variant="outline" size="sm" asChild>
            <Link href="/dashboard/sources">
              Manage sources
              <ArrowRightIcon />
            </Link>
          </Button>
        }
      >
        {active.length === 0 ? (
          <p className="text-body text-muted-foreground">No source is connected yet.</p>
        ) : (
          <Rows>
            {active.map((c) => (
              <Row
                key={c.platform}
                media={
                  <MarkTile>
                    <PlatformMark id={c.platform as PlatformMarkId} label={heldSource(c.platform)?.name ?? c.platform} className="size-4" />
                  </MarkTile>
                }
                title={heldSource(c.platform)?.name ?? c.platform}
                note={`${c.accountIds.length} of ${c.available.length} accounts selected`}
              />
            ))}
          </Rows>
        )}
      </Section>
    </Page>
  );
}
