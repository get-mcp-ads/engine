import { MarkTile, PageHeader } from "@/components/app/shell";
import { PlatformMark } from "@/components/brand/platform-mark";
import { pluginReturn } from "@/lib/chatgpt-plugin";
import { validateConnectionTarget } from "@/lib/oauth/connection-intent";
import { sourceScope } from "@/lib/source-owner";
import { requireWorkspace } from "@/lib/workspace";
import { ConnectSteps, SourcesBack } from "../connect-parts";
import { AdjustConnectForm } from "./connect-form";

export const metadata = { title: "Connect Adjust" };

export default async function AdjustConnectionPage({ searchParams }: { searchParams: Promise<{ connection?: string; return?: string }> }) {
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  if (!scope) return <p className="text-body text-muted-foreground">Your workspace owner or administrator can connect Adjust.</p>;
  const params = await searchParams;
  const connectionId = await validateConnectionTarget(workspace.orgId, "adjust", params.connection, scope.all ? undefined : scope.userId);
  return <div className="mx-auto max-w-lg space-y-7">
    <SourcesBack>← Sources</SourcesBack>
    <div className="space-y-5">
      <MarkTile className="size-10"><PlatformMark id="adjust" className="size-5" /></MarkTile>
      <PageHeader eyebrow="Sources" title="Connect Adjust" lede="Connect your Adjust account, then choose the iOS and Android applications your assistant can read." />
    </div>
    <ConnectSteps steps={["1. Connect account", "2. Choose applications"]} />
    <AdjustConnectForm connectionId={connectionId} returnTo={pluginReturn(params.return) ?? undefined} />
  </div>;
}
