import { PlatformMark } from "@/components/brand/platform-mark";
import { AccountPicker } from "@/app/dashboard/sources/account-picker";
import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth, currentUser } from "@/lib/auth";
import { and, eq } from "drizzle-orm";
import { adConnections } from "@get-mcp-ads/db/schema";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { canTestReddit, canSelectReddit, requireRedditAccess } from "@/lib/reddit/access";
import { verifyRedditConnection } from "@/lib/reddit/connection";
import { disconnectPlatform } from "@/lib/connections";
import type { AvailableAccount } from "@/lib/platform-accounts";
import { Button } from "@/components/ui/button";

export const maxDuration = 300;

export const metadata = { title: "Reddit Ads connection setup", robots: { index: false, follow: false } };

async function verify() {
  "use server";
  const workspace = await requireWorkspace();
  requireRedditAccess(workspace);
  let success = false;
  try { await verifyRedditConnection(workspace); success = true; }
  catch (error) { console.warn("[reddit-preview]", error instanceof Error ? error.message : "verification_failed"); }
  revalidatePath("/dashboard/reddit-preview");
  redirect(`/dashboard/reddit-preview?verification=${success ? "ok" : "failed"}`);
}

async function disconnect() {
  "use server";
  const workspace = await requireWorkspace();
  requireRedditAccess(workspace);
  await disconnectPlatform(workspace.orgId, "reddit_ads");
  revalidatePath("/dashboard/reddit-preview");
  redirect("/dashboard/reddit-preview");
}

export default async function RedditPreview({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await auth.protect();
  const workspace = await requireWorkspace();
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!canTestReddit(workspace)) return <div className="mx-auto max-w-3xl space-y-6 p-6">
    <h1 className="flex items-center gap-3 text-2xl font-medium"><PlatformMark id="reddit_ads" className="size-8" />Reddit Ads · connection setup</h1>
    <p>Workspace: {workspace.orgName}{email ? ` · Signed in as ${email}` : ""}</p>
    <p role="status">Reddit connection setup is not available for this workspace or your current role.</p>
    <p>Access is enabled separately for each workspace and requires an owner or administrator.
      Browser profiles can be signed in to different Get MCP Ads accounts. Use the account menu
      to check your sign-in, or choose an authorized workspace from the sidebar.</p>
    <Button asChild><Link href="/dashboard">Back to your workspace</Link></Button>
  </div>;
  const params = await searchParams;
  const [connection] = await db().select({ metadata: adConnections.metadata, accountIds: adConnections.accountIds }).from(adConnections)
    .where(and(eq(adConnections.orgId, workspace.orgId), eq(adConnections.platform, "reddit_ads"))).limit(1);
  const available = (connection?.metadata?.available ?? []) as AvailableAccount[];
  return <div className="mx-auto max-w-3xl space-y-6 p-6">
    <h1 className="flex items-center gap-3 text-2xl font-medium"><PlatformMark id="reddit_ads" className="size-8" />Reddit Ads · connection setup</h1>
    {email && <p>Signed in as {email}</p>}
    <p>Workspace: {workspace.orgName}. This test authorizes Reddit access and reads owned ad accounts.
      The hosted Reddit connector is available through Sources. Account discovery currently covers owned ad accounts; partner-shared discovery is not yet supported.</p>
    <p>Requested permissions: adsread and adsedit, with permanent authorization for token renewal.
      Connecting does not launch ads.</p>
    {params.connection === "ok" && <p role="status">OAuth completed. {available.length} owned account(s) discovered.</p>}
    {(params.connection === "failed" || params.connection === "declined") && <p role="alert">Authorization did not complete. Start the connection again.</p>}
    {params.verification === "ok" && <p role="status">Token renewal and account read succeeded.</p>}
    {params.verification === "failed" && <p role="alert">Verification failed. Reconnect Reddit or retry the check.</p>}
    <Button asChild><Link href="/oauth/reddit_ads/start">{connection ? "Reconnect Reddit" : "Connect Reddit"}</Link></Button>
    {connection && <>
      <p>Credentials are encrypted. {canSelectReddit(workspace) ? "Only explicitly selected accounts can be accessed through the enabled Reddit endpoint." : "This connection remains excluded from the MCP gateway."}</p>
      {canSelectReddit(workspace) && <section className="space-y-3"><h2 className="text-xl font-medium">Choose accounts for your assistant</h2><AccountPicker platform="reddit_ads" available={available} selected={connection.accountIds ?? []}/></section>}
      <form action={verify}><Button type="submit" variant="outline">Verify token renewal and read accounts</Button></form>
      <ul className="space-y-3">{available.map(account => <li key={account.id}>
        <strong>{account.label}</strong><br /><code>{account.id}</code><br />{account.detail}
      </li>)}</ul>
      {!available.length && <p>No owned account was discovered. Run verification to retry.</p>}
      {typeof connection.metadata?.verifiedAt === "string" && <p>Last successful renewal and read: {connection.metadata.verifiedAt}</p>}
      <form action={disconnect}><Button type="submit" variant="outline">Disconnect Reddit</Button></form>
      <p>Disconnecting removes our stored credentials. You can also revoke access in <a className="underline" href="https://www.reddit.com/prefs/apps">Reddit settings</a>.</p>
    </>}
  </div>;
}
