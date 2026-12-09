import { Authorizations } from "./authorizations";
import { canTestMicrosoft } from "@/lib/microsoft/access";
import { connectionHref } from "@/lib/platforms";
import type { MembershipRole } from "@get-mcp-ads/db/schema";
import type { ReactNode } from "react";
import { InfoIcon, PlugIcon } from "lucide-react";
import Link from "next/link";
import { Empty, Grid, Page, PageHeader, Panel, StatusLine } from "@/components/app/shell";
import { sourceState } from "@/components/app/source-status";
import { PlatformMark } from "@/components/brand/platform-mark";
import { Figures } from "@/components/figures";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { REVOCATION_PAGE } from "@/lib/connections";
import type { AvailableAccount } from "@/lib/platform-accounts";
import type { PlatformId } from "@/lib/platforms";
import { can } from "@/lib/permissions";
import { sourceScope } from "@/lib/source-owner";
import { SOURCES } from "@/lib/site";
import { SHOPIFY_SOURCE, type HeldSource } from "@/lib/unlisted-sources";
import { listClientWorkspaces, listConnections, requireWorkspace, type Connection } from "@/lib/workspace";
import { AccountPicker } from "./account-picker";
import { SourceActions } from "./source-actions";
import { SourceCard, SourceControl, SourceState } from "./source-cards";
import { SourcePanel } from "./source-panel";

export const metadata = { title: "Sources" };

type Search = Record<string, string | string[] | undefined>;

function one(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default async function SourcesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const workspace = await requireWorkspace();
  const scope = sourceScope(workspace);
  const [connections, workspaces] = await Promise.all([
    listConnections(workspace.orgId, workspace.workspaceId, scope && !scope.all ? scope.userId : undefined, { inventory: true }),
    listClientWorkspaces(workspace.orgId, workspace.userId).catch(() => []),
  ]);
  const perWorkspace = workspaces.length > 1;

  const byPlatform = new Map(connections.map((c) => [c.platform, c]));
  const microsoftConnectionVisible = process.env.ADS_BING_MCP_ENABLED === "true" ||
    canTestMicrosoft(workspace);
  const amazonConnectionVisible = process.env.ADS_AMAZON_MCP_ENABLED === "true";
  const sources: HeldSource[] = [...SOURCES, ...(byPlatform.has("shopify") ? [SHOPIFY_SOURCE] : [])];
  const open = sources.find((s) =>
    (s.status === "live" || (s.id === "amazon_ads" && amazonConnectionVisible) || (s.id === "bing_ads" && microsoftConnectionVisible)) && s.id === one(params.source));
  const outcome = oauthOutcome(one(params.connection), one(params.accounts), one(params.reason), one(params.platform), one(params.ticked) === "1", one(params.again) === "1");
  const mayConnect = scope !== null;
  const mayPick = scope !== null;

  return (
    <Page>
      <PageHeader
        eyebrow={perWorkspace ? workspace.workspaceName : "Gateway"}
        title="Sources"
        lede={
          perWorkspace
            ? `Connect a platform, then tick the ad accounts your assistant may read in ${workspace.workspaceName}. Connecting a manager account exposes nothing on its own.`
            : "Connect a platform, then tick the ad accounts your assistant may read. Connecting a manager account exposes nothing on its own."
        }
      />

      {outcome ? (
        <Alert>
          <InfoIcon />
          <AlertTitle>{outcome.title}</AlertTitle>
          <AlertDescription>{outcome.body}</AlertDescription>
        </Alert>
      ) : null}

      <Grid as="ul">
        {sources.map((source) => {
          const restricted =
            source.status === "restricted" &&
            !(source.id === "amazon_ads" && amazonConnectionVisible) &&
            !(source.id === "bing_ads" && microsoftConnectionVisible);

          if (restricted) {
            return (
              <SourceCard
                key={source.id}
                source={source}
                state={<StatusLine state="idle">Not available yet</StatusLine>}
                action={null}
              />
            );
          }

          const connection = byPlatform.get(source.id);
          const state = sourceState(connection);
          const chosen = connection?.accountIds.length ?? 0;
          const connected = connection?.status === "active";
          const usedElsewhere = Object.keys(connection?.elsewhere ?? {}).length > 0;

          return (
            <SourceCard
              key={source.id}
              source={source}
              state={<SourceState state={state} accounts={chosen} mayConnect={mayConnect} perWorkspace={perWorkspace} accountKind={source.id === "adjust" || source.id === "appsflyer" ? "application" : source.id === "shopify" ? "store" : "ad account"} />}
              action={
                <SourceControl
                  source={source}
                  state={state}
                  accounts={chosen}
                  mayConnect={mayConnect}
                  mayPick={mayPick}
                  usedElsewhere={usedElsewhere}
                />
              }
              menu={
                <SourceActions
                  platform={source.id}
                  name={source.name}
                  connected={connected}
                  mayConnect={mayConnect}
                  referenceHref={undefined}
                  revocationHref={REVOCATION_PAGE[source.id as PlatformId]}
                />
              }
            />
          );
        })}
      </Grid>

      {open ? (
        <SourcePanel
          name={open.name}
          mark={<PlatformMark id={open.id} className="size-5" />}
          description={
            byPlatform.get(open.id)?.status === "active"
              ? open.id === "adjust" ? "Select the applications your assistant can read. iOS and Android share the same connection." : open.id === "appsflyer" ? "Select the applications your assistant can read. iOS and Android applications have separate app IDs." : open.id === "shopify" ? "Tick the store your assistant can access." : perWorkspace ? `Select the accounts your assistant can access in ${workspace.workspaceName}.` : "Select the accounts your assistant can access."
              : "The list appears once the platform is connected."
          }
        >
          {mayConnect ? <Authorizations orgId={workspace.orgId} platform={open.id as PlatformId} name={open.name} owner={scope && !scope.all ? scope.userId : undefined} /> : null}
          <SourceAccounts
            source={open}
            connection={byPlatform.get(open.id)}
            role={workspace.role}
            workspaceId={workspace.workspaceId}
            workspaceName={perWorkspace ? workspace.workspaceName : undefined}
            detail={null}
          />
        </SourcePanel>
      ) : null}
    </Page>
  );
}

function SourceAccounts({
  source,
  connection,
  role,
  workspaceId,
  workspaceName,
  detail,
}: {
  source: HeldSource;
  connection: Connection | undefined;
  role: MembershipRole;
  workspaceId: string;
  workspaceName?: string;
  detail: ReactNode;
}) {
  const active = connection?.status === "active";
  const available = connection?.available ?? [];

  if (!active) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto bg-background px-5 py-6 sm:px-7">
        <Panel className="p-0">
          <Empty
            icon={<PlugIcon />}
            title="Nothing to choose from yet"
            action={
              can(role, "connectSources") ? (
                <Button variant="brand" asChild>
                  <Link href={connectionHref(source.id)}>{source.id === "shopify" ? "Reconnect" : "Connect"} {source.name}</Link>
                </Button>
              ) : null
            }
          >
            {source.id === "shopify" ? "The store appears here once it is connected again." : <>The list of {source.id === "adjust" || source.id === "appsflyer" ? "applications" : "ad accounts"} appears here once {source.name} is connected.</>}
          </Empty>
        </Panel>
        {detail}
      </div>
    );
  }

  if (!can(role, "connectSources")) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto bg-background px-5 py-6 sm:px-7">
        <ReadOnlyAccounts connection={connection} available={available} />
        {detail}
      </div>
    );
  }

  return (
    <AccountPicker
      platform={source.id}
      available={available}
      selected={connection?.accountIds ?? []}
      workspace={workspaceId}
      workspaceName={workspaceName}
      elsewhere={connection?.elsewhere}
      detail={detail}
    />
  );
}

function ReadOnlyAccounts({
  connection,
  available,
}: {
  connection: Connection | undefined;
  available: AvailableAccount[];
}) {
  const chosen = connection?.accountIds ?? [];
  const byId = new Map(available.map((a) => [a.id, a]));

  return (
    <div>
      <p className="flex items-baseline gap-1.5">
        <span className="num text-lede leading-none font-semibold">{chosen.length}</span>
        <span className="text-note text-muted-foreground">
          of <span className="num">{available.length}</span> reachable. Your role cannot change
          this; an administrator can.
        </span>
      </p>
      {chosen.length > 0 ? (
        <Panel flush className="mt-4">
          <ul className="divide-y divide-border">
            {chosen.map((id) => (
              <li key={id} className="flex min-h-16 items-center gap-3.5 px-4.5 py-3">
                <span className="min-w-0 flex-1">
                  <span className="text-body block truncate font-medium">{byId.get(id)?.label ?? id}</span>
                  {byId.get(id)?.detail ? (
                    <span className="literal text-note mt-0.5 block truncate text-faint">
                      <Figures value={byId.get(id)!.detail!} />
                    </span>
                  ) : null}
                </span>
                {byId.get(id)?.currency ? (
                  <Badge variant="outline" className="shrink-0 text-muted-foreground">
                    {byId.get(id)!.currency}
                  </Badge>
                ) : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

function shopifyOutcome(status: string, reason: string, ticked: boolean, again: boolean): { title: string; body: string } | null {
  if (status === "ok" && again) return { title: "Store reconnected.", body: "Its access was renewed. What your assistant may reach did not change." };
  if (status === "ok")
    return ticked
      ? { title: "Connected. Your store is reachable.", body: "Your assistant can read it now. Changes are previewed first and applied only once you confirm." }
      : { title: "Connected.", body: "Tick the store so your assistant may reach it, then save." };
  if (status !== "failed") return null;
  if (reason === "shopify_store_elsewhere")
    return { title: "This store is connected to another organization.", body: "Its connection there was kept and nothing changed here. To move the store, uninstall Get MCP Ads in Shopify, then install it again while signed in to this organization." };
  if (reason === "shopify_grant_expired")
    return { title: "The approval expired before you signed in.", body: "Nothing was stored. Open Get MCP Ads again from the Apps page of your Shopify admin." };
  if (reason === "shopify_install_from_admin")
    return { title: "A store is connected from Shopify.", body: "Install Get MCP Ads from your Shopify admin while signed in here. Nothing changed." };
  if (reason === "shopify_scopes_missing")
    return { title: "Shopify did not grant every permission.", body: "Nothing was stored. Open Get MCP Ads again from the Apps page of your Shopify admin and approve the access it asks for." };
  if (reason === "forbidden")
    return { title: "Your role cannot connect a store.", body: "Nothing was stored. An owner or an admin of this organization can open Get MCP Ads from the Shopify admin." };
  if (reason === "workspace_changed")
    return { title: "The organization changed during the connection.", body: "Nothing was stored. Start the reconnection again from this screen." };
  return null;
}

function oauthOutcome(
  status: string,
  accounts: string,
  reason: string,
  platform = "",
  ticked = false,
  again = false,
): { title: string; body: string } | null {
  if (platform === "shopify") {
    const outcome = shopifyOutcome(status, reason, ticked, again);
    if (outcome) return outcome;
  }
  if (status === "ok") {
    const n = Number(accounts) || 0;
    return {
      title: n > 0 ? `Signed in. The platform returned ${n} account${n === 1 ? "" : "s"}.` : "Signed in. The platform returned no account.",
      body:
        n > 0
          ? "None of them is reachable here yet. Tick the ones your assistant may read, then save."
          : "This login reaches no account on that platform. Reconnect with an account that has access.",
    };
  }
  if (status === "microsoft_failed") {
    return { title: "Microsoft connection could not be verified.", body: "Reconnect Microsoft and complete consent using an identity with access to your advertising accounts. No account was selected for your assistant." };
  }
  if (status === "declined") {
    return {
      title: "You declined the consent screen.",
      body: "Nothing was stored and nothing changed. You can start the connection again at any time.",
    };
  }
  if (status === "failed") {
    return {
      title: "The connection did not complete.",
      body: `The platform or the handshake returned ${reason || "an error"}. Nothing was stored. Try again, and write to us if it keeps failing.`,
    };
  }
  return null;
}
