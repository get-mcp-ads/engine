import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { MarkTile, Page, PageHeader, Row, Rows, Section } from "@/components/app/shell";
import { PlatformMark, type PlatformMarkId } from "@/components/brand/platform-mark";
import { CopyField } from "@/components/copy-field";
import { Button } from "@/components/ui/button";
import { MCP_PUBLIC_URL } from "@/lib/site";
import { heldSource } from "@/lib/unlisted-sources";
import { listConnections, requireWorkspace } from "@/lib/workspace";

export const metadata = { title: "Overview" };

export default async function OverviewPage() {
  const workspace = await requireWorkspace();
  const connections = await listConnections(workspace.orgId, workspace.workspaceId);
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
