import Link from "next/link";
import { MarkTile, PageHeader } from "@/components/app/shell";
import { PlatformMark } from "@/components/brand/platform-mark";
import { pluginReturn } from "@/lib/chatgpt-plugin";
import { validateConnectionTarget } from "@/lib/oauth/connection-intent";
import { sourceScope } from "@/lib/source-owner";
import { requireWorkspace } from "@/lib/workspace";
import { ConnectSteps, SourcesBack } from "../connect-parts";
import { AppsFlyerConnectForm } from "./connect-form";

export const metadata = { title: "Connect AppsFlyer" };

export default async function AppsFlyerConnectionPage({ searchParams }: { searchParams: Promise<{ connection?: string; return?: string }> }) {
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  if (!scope) return <p className="text-body text-muted-foreground">Your workspace owner or administrator can connect AppsFlyer.</p>;
  const params = await searchParams;
  const connectionId = await validateConnectionTarget(workspace.orgId, "appsflyer", params.connection, scope.all ? undefined : scope.userId);
  return <div className="mx-auto max-w-lg space-y-7">
    <SourcesBack>← Sources</SourcesBack>
    <div className="space-y-5">
      <MarkTile className="size-10"><PlatformMark id="appsflyer" className="size-5" /></MarkTile>
      <PageHeader eyebrow="Sources" title="Connect AppsFlyer" lede="Connect your AppsFlyer account, then choose the iOS and Android applications your assistant can read." />
    </div>
    <ConnectSteps steps={["1. Connect account", "2. Choose applications"]} />
    <AppsFlyerConnectForm connectionId={connectionId} returnTo={pluginReturn(params.return) ?? undefined} />
    <Link href="https://dev.appsflyer.com/hc/reference/api-reference-overview" target="_blank" rel="noreferrer" className="doc-link text-note inline-block">AppsFlyer API reference ↗</Link>
  </div>;
}
