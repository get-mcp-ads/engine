import { validateConnectionTarget } from "@/lib/oauth/connection-intent";
import { MarkTile, PageHeader } from "@/components/app/shell";
import { PlatformMark } from "@/components/brand/platform-mark";
import { requireWorkspace } from "@/lib/workspace";
import { sourceScope } from "@/lib/source-owner";
import { RtbConnectForm } from "./connect-form";
import { pluginReturn } from "@/lib/chatgpt-plugin";
import { SourcesBack } from "../connect-parts";

export const metadata = { title: "Connect RTB House" };

export default async function RtbConnectionPage({searchParams}:{searchParams:Promise<{connection?:string;return?:string}>}) {
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  if (!scope) return <p className="text-body text-muted-foreground">Your workspace owner or administrator can connect RTB House.</p>;
  const params=await searchParams;
  const connectionId=await validateConnectionTarget(workspace.orgId, "rtb_house", params.connection, scope.all ? undefined : scope.userId);
  return <div className="mx-auto max-w-lg space-y-7">
    <SourcesBack>← Sources</SourcesBack>
    <div className="space-y-5">
      <MarkTile className="size-10"><PlatformMark id="rtb_house" className="size-5" /></MarkTile>
      <PageHeader eyebrow="Sources" title="Connect RTB House" lede="Sign in with your RTB House account, then choose your advertisers." />
    </div>
    <RtbConnectForm reconnecting={Boolean(connectionId)} connectionId={connectionId} returnTo={pluginReturn(params.return) ?? undefined} />
  </div>;
}
