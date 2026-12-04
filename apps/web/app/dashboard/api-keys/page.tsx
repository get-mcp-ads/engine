import Link from "next/link";
import { Page, PageHeader } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { listConnections, requireWorkspace } from "@/lib/workspace";
import { DataConsole } from "../data/data-console";
import type { AccountLabels } from "./key-parts";

export const metadata = { title: "API keys" };

export default async function ApiKeysPage() {
  const workspace = await requireWorkspace();

  const connections = await listConnections(workspace.orgId, workspace.workspaceId).catch(() => []);
  const accountLabels: AccountLabels = {};
  for (const connection of connections) {
    const names: Record<string, string> = {};
    for (const account of connection.available) {
      if (account.label && account.label !== account.id) names[account.id] = account.label;
    }
    if (Object.keys(names).length > 0) accountLabels[connection.platform] = names;
  }

  return (
    <Page>
      <PageHeader
        eyebrow="Workspace"
        title="API keys"
        lede="Read your advertising data from your own scripts and tools. Google Sheets exports run from a conversation and need no key."
        actions={
          <ButtonGroup>
            <Button variant="outline" size="sm" asChild>
              <Link href="/dashboard/exports">Go to Exports</Link>
            </Button>
          </ButtonGroup>
        }
      />
      <DataConsole
        admin={workspace.role !== "member"}
        section="keys"
        accountLabels={accountLabels}
      />
    </Page>
  );
}
