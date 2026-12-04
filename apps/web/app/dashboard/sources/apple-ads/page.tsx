import { pluginReturn } from "@/lib/chatgpt-plugin";
import { validateConnectionTarget } from "@/lib/oauth/connection-intent";
import { MarkTile, PageHeader } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { requireWorkspace } from "@/lib/workspace";
import { sourceScope } from "@/lib/source-owner";
import { PlatformMark } from "@/components/brand/platform-mark";
import { SourcesBack } from "../connect-parts";
import { refreshAppleAccounts } from "./actions";

export const metadata = { title: "Connect Apple Ads" };

export default async function AppleConnectionPage({searchParams}:{searchParams:Promise<{connection?:string;return?:string}>}) {
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  if (!scope) return <p className="text-body text-muted-foreground">Your workspace owner or administrator can connect Apple Ads.</p>;
  const params=await searchParams;
  const connectionId=await validateConnectionTarget(workspace.orgId, "apple_ads", params.connection, scope.all ? undefined : scope.userId);
  const back=pluginReturn(params.return);
  const query=new URLSearchParams({...(connectionId?{connection:connectionId}:{}),...(back?{return:back}:{})}).toString();
  return <div className="mx-auto max-w-lg space-y-7">
    <SourcesBack>← Sources</SourcesBack>
    <div className="space-y-5">
      <MarkTile className="size-10"><PlatformMark id="apple_ads" className="size-5" /></MarkTile>
      <PageHeader eyebrow="Sources" title="Connect Apple Ads" lede="Connect your Apple Ads accounts to read campaign performance and manage your advertising." />
    </div>
    <p className="text-note text-muted-foreground">Review the application and requested access on Apple&apos;s authorization screen. Choose the accounts and access role you want to grant, then select which accounts your assistant can reach in Sources.</p>
    <Button asChild variant="default" size="lg" className="h-12 gap-2.5 px-6 sm:h-11">
      <a href={"/oauth/apple_ads/start"+(query?`?${query}`:"")}>
        <PlatformMark id="apple_ads" className="size-5" aria-hidden="true" />Sign in with Apple
      </a>
    </Button>
    <p className="text-note text-faint">Read reports on any plan. A paid plan also supports confirmed campaign changes and paused creations. Your Apple role determines the actions Apple permits. Your advertising accounts and billing stay with Apple.</p>
    <form action={refreshAppleAccounts}>{connectionId?<input type="hidden" name="connectionId" value={connectionId}/>:null}<Button variant="link" className="text-note h-auto px-0 text-muted-foreground hover:text-foreground" type="submit">Refresh accounts from an existing connection</Button></form>
  </div>;
}
