import { Page, PageHeader } from "@/components/app/shell";
import { requireWorkspace } from "@/lib/workspace";
import { MediaConnections } from "./media-connections";
import { DataConsole } from "../data/data-console";
import { ExportInstructions } from "./sheets-connection";

export const metadata = { title: "Exports" };

export default async function ExportsPage({
  searchParams,
}: {
  searchParams: Promise<{
    google?: string;
    source?: string;
    status?: string;
    connection?: string;
    tenant?: string;
  }>;
}) {
  const workspace = await requireWorkspace();
  const query = await searchParams;
  const admin = workspace.permission === "write";

  return (
    <Page>
      <PageHeader
        eyebrow="Workspace"
        title="Exports"
        lede="Manage report exports and connect the media you use to create ads from your conversation."
      />
      {admin ? <MediaConnections workspace={workspace} {...query} /> : null}
      <DataConsole admin={admin} section="exports" />
      {admin ? <ExportInstructions /> : null}
    </Page>
  );
}
