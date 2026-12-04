import Link from "next/link";
import { MarkTile, PageHeader } from "@/components/app/shell";
import { PlatformMark } from "@/components/brand/platform-mark";
import { pluginReturn } from "@/lib/chatgpt-plugin";
import { validateConnectionTarget } from "@/lib/oauth/connection-intent";
import { sourceScope } from "@/lib/source-owner";
import { requireWorkspace } from "@/lib/workspace";
import { ConnectSteps, SourcesBack } from "../connect-parts";
import { OpenAIAdsConnectForm } from "./connect-form";
export const metadata = { title: "Connect ChatGPT Ads" };

export default async function OpenAIAdsConnectionPage({ searchParams }: { searchParams: Promise<{ connection?: string; return?: string }> }) {
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  if (!scope) return <p className="text-body text-muted-foreground">Your workspace owner or administrator can connect ChatGPT Ads.</p>;
  if (process.env.ADS_OPENAI_ENABLED !== "true") return <p className="text-body text-muted-foreground">ChatGPT Ads is not enabled on this deployment.</p>;
  const params = await searchParams;
  const connectionId = await validateConnectionTarget(workspace.orgId, "openai_ads", params.connection, scope.all ? undefined : scope.userId);
  return <div className="mx-auto max-w-lg space-y-7">
    <SourcesBack>← Sources</SourcesBack>
    <div className="space-y-5">
      <MarkTile className="size-10"><PlatformMark id="openai_ads" className="size-5" /></MarkTile>
      <PageHeader eyebrow="Sources" title="Connect ChatGPT Ads" lede="Connect your ChatGPT advertising account for reporting and approved campaign management with its Ads Management key." />
    </div>
    <ConnectSteps steps={["1. Connect account", "2. Select account"]} />
    <OpenAIAdsConnectForm connectionId={connectionId} returnTo={pluginReturn(params.return) ?? undefined} />
    <Link href="https://developers.openai.com/ads/api-reference/authentication" target="_blank" rel="noreferrer" className="doc-link text-note inline-block">Ads Management key guide ↗</Link>
  </div>;
}
