import { hasScope, normalizeOAuthScope } from "@get-mcp-ads/db/oauth";
import { WorkspaceChoice, type ConsentWorkspace } from "./workspace-choice";
import { auth } from "@/lib/auth";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppSurface } from "@/components/app/app-surface";
import { cn } from "@/lib/utils";
import { Panel } from "@/components/app/shell";
import { SourceLine, sourceState, type SourceState } from "@/components/app/source-status";
import { StatusDot } from "@/components/app/status";
import { PlatformMark, type PlatformMarkId } from "@/components/brand/platform-mark";
import { Wordmark } from "@/components/brand/wordmark";
import { Button } from "@/components/ui/button";
import { callbackUrl, consentResource, createAuthorizationCode, loadClient } from "@/lib/mcp-oauth";
import { can } from "@/lib/permissions";
import type { AvailableAccount } from "@/lib/platform-accounts";
import { SOURCES } from "@/lib/site";
import { listClientWorkspaces, listConnections, requireWorkspace, type Connection } from "@/lib/workspace";

export const metadata: Metadata = {
  title: "Authorise",
  robots: { index: false, follow: false },
};

type Search = Record<string, string | string[] | undefined>;

function one(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

async function decide(formData: FormData) {
  "use server";

  await auth.protect();

  const clientId = String(formData.get("client_id") ?? "");
  const redirectUri = String(formData.get("redirect_uri") ?? "");
  const codeChallenge = String(formData.get("code_challenge") ?? "");
  const state = String(formData.get("state") ?? "");
  const scope = normalizeOAuthScope(formData.has("scope") ? String(formData.get("scope")) : undefined);
  const nonce = String(formData.get("nonce") ?? "");
  const resource = String(formData.get("resource") ?? "") || undefined;
  const approved = formData.get("decision") === "approve";

  const client = await loadClient(clientId);
  if (!client || !client.redirectUris.includes(redirectUri)) {
    throw new Error("client_or_redirect_uri_invalid");
  }

  if (!approved) {
    redirect(callbackUrl(redirectUri, { error: "access_denied", state }));
  }

  const workspace = await requireWorkspace();
  if (String(formData.get("org_id")) !== workspace.orgId) throw new Error("The organization changed. Restart this authorisation.");
  const workspaceIds = formData.getAll("workspace_ids").map(String);
  const allWorkspaces = formData.get("workspace_scope") === "all";

  if (!can(workspace.role, "useGateway")) {
    throw new Error("role_cannot_use_gateway");
  }

  const code = await createAuthorizationCode({
    workspaceIds,
    allWorkspaces,
    workspaceId: workspace.workspaceId,
    clientId,
    orgId: workspace.orgId,
    userId: workspace.userId,
    redirectUri,
    codeChallenge, scope, nonce, resource,
  });

  redirect(callbackUrl(redirectUri, { code, state }));
}

export default async function ConsentPage({ searchParams }: { searchParams: Promise<Search> }) {
  await auth.protect();
  const params = await searchParams;

  const clientId = one(params.client_id);
  const redirectUri = one(params.redirect_uri);
  const codeChallenge = one(params.code_challenge);
  const state = one(params.state);
  let requestedScope: string;
  try { requestedScope = normalizeOAuthScope(params.scope === undefined ? undefined : one(params.scope)); }
  catch { return <Refused />; }
  const nonce = one(params.nonce);
  if (nonce.length > 1024) return <Refused />;
  const resource = one(params.resource);
  if (consentResource(resource) === null) return <Refused />;

  const client = clientId ? await loadClient(clientId) : null;
  const valid = Boolean(client && client.redirectUris.includes(redirectUri) && /^[A-Za-z0-9_-]{43}$/.test(codeChallenge));

  if (!valid) return <Refused />;

  const workspace = await requireWorkspace();
  const connections = await listConnections(workspace.orgId, workspace.workspaceId);
  const choices: ConsentWorkspace[] = await Promise.all((await listClientWorkspaces(workspace.orgId, workspace.userId)).map(async w => {
    const selected = exposure(await listConnections(workspace.orgId, w.id));
    return {...w, permission: w.permission,
      accounts: selected.platforms.flatMap(p => p.accounts.map(a => ({platform:p.name, name:a.label, id:a.id}))) };
  }));

  return (
    <Grant
      request={{ clientId, redirectUri, codeChallenge, state, scope: requestedScope, nonce, resource }}
      appName={client?.clientName?.trim() || null}
      host={safeHost(redirectUri)}
      orgName={workspace.orgName}
      orgId={workspace.orgId}
      workspaceId={workspace.workspaceId}
      member={workspace.role === "member"}
      choices={choices}
      writes={choices.some(w => w.permission === "write")}
      scope={exposure(connections)}
    />
  );
}

type Request = { clientId: string; redirectUri: string; codeChallenge: string; state: string; scope: string; nonce: string; resource: string };

function Grant({
  request,
  appName,
  host,
  orgName,
  orgId, workspaceId, member, choices,
  writes,
  scope,
}: {
  request: Request;
  appName: string | null;
  host: string | null;
  orgName: string;
  orgId: string;
  workspaceId: string;
  member: boolean;
  choices: ConsentWorkspace[];
  writes: boolean;
  scope: Exposure;
}) {
  return (
    <Frame>
      <Band>
        <p className="type-label text-muted-foreground">Authorisation request</p>
        <h1 className="type-app-title mt-2 text-balance">
          Authorise {appName ?? "this application"}?
        </h1>
        <p className="text-body mt-2.5 text-pretty text-muted-foreground">
          The grant belongs to{" "}
          <strong className="font-medium text-foreground">{orgName}</strong>
          . This assistant reaches only the checked accounts in the workspaces you authorise below.
        </p>

        <div className="mt-5 space-y-2">
          {host ? (
            <Check state="idle">
              returns to <span className="literal font-medium text-foreground">{host}</span>
            </Check>
          ) : null}
          {appName ? null : (
            <Check state="off">this client registered no name of its own</Check>
          )}
        </div>
      </Band>

      <Band>
        {choices.length > 1 ? <WorkspaceChoice workspaces={choices} initialId={workspaceId} orgName={orgName} member={member} /> : <>
        <p className="text-lede mb-4 font-semibold">{choices[0]?.name}</p>
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="type-label text-muted-foreground">What it will reach</h2>
          <p className="text-micro shrink-0 text-faint">
            <span className="num text-foreground">{scope.ticked}</span>{" "}
            {scope.ticked === 1 ? "account" : "accounts"}
          </p>
        </div>

        {scope.platforms.length > 0 ? (
          <ul className="mt-5 space-y-5">
            {scope.platforms.map((platform) => (
              <li key={platform.id}>
                <div className="flex items-center gap-2.5">
                  {platform.mark ? (
                    <PlatformMark id={platform.mark} className="size-4 shrink-0" />
                  ) : (
                    <StatusDot state="idle" className="mx-0.5 shrink-0" />
                  )}
                  <span className="text-body min-w-0 truncate font-medium">{platform.name}</span>
                </div>

                {platform.state === "live" ? null : (
                  <SourceLine state={platform.state} className="mt-2 ml-[26px]" />
                )}

                <ul className="mt-2.5 ml-[26px] space-y-2 border-l border-border pl-4">
                  {platform.accounts.map((account) => (
                    <li key={account.id} className="min-w-0">
                      <span
                        className={
                          account.unnamed
                            ? "text-note literal block truncate"
                            : "text-note block truncate"
                        }
                      >
                        {account.label}
                      </span>
                      {account.detail ? (
                        <span className="text-micro literal mt-0.5 block truncate text-faint">
                          {account.detail}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        ) : null}

        {scope.empty ? (
          <div className="mt-5 rounded-md border border-border bg-well px-4 py-3.5">
            <p className="text-note flex items-start gap-2.5 font-medium">
              <NoticeDot state="off" className="mt-[0.35em] shrink-0" />
              <span className="min-w-0">Nothing is exposed yet.</span>
            </p>
            <p className="text-note mt-1.5 ml-[18px] text-pretty text-muted-foreground">
              {reason(scope.empty)} Tool calls will come back empty. Authorising still works, and any
              account ticked later under Sources becomes reachable without returning to this
              screen.
            </p>
          </div>
        ) : null}
        </>}
      </Band>

      {choices.length === 1 && (
        <Band>
          <WorkspaceChoice workspaces={choices} initialId={choices[0].id} orgName={orgName} member={member} />
        </Band>
      )}

      <Band>
        <h2 className="type-label text-muted-foreground">What it may do</h2>
        <ul className="text-body mt-4 space-y-3">
          {hasScope(request.scope, "openid") && <Rule on>Identify your Get MCP Ads account.</Rule>}
          {hasScope(request.scope, "email") && <Rule on>Share your primary email address and whether it is verified.</Rule>}
          <Rule on={hasScope(request.scope, "mcp")}>Read those accounts, their campaigns and their performance.</Rule>
          <Rule on={writes && hasScope(request.scope, "mcp")}>
            {writes && hasScope(request.scope, "mcp")
              ? "On workspaces with Read + Write access: pause campaigns and adjust budgets, after you confirm each change."
              : hasScope(request.scope, "mcp")
                ? "Read only. Writes require workspace write access."
                : "No advertising tool access is requested."}
          </Rule>
          <Rule on={false}>
            Reach a platform that is not connected. Connecting one takes a person, on the
            platform&apos;s own screen. Only the accounts chosen for it are exposed.
          </Rule>
        </ul>
      </Band>

      <Band>
        <p className="text-note text-pretty text-muted-foreground">
          Your advertising credentials are never passed to the application. It goes through this
          gateway, which keeps your tokens encrypted.
        </p>

        <form id="mcp-consent" action={decide} className="mt-6 flex gap-2.5">
          <input type="hidden" name="org_id" value={orgId} />
          {choices.length === 1 && <input type="hidden" name="workspace_ids" value={choices[0].id} />}
          <input type="hidden" name="client_id" value={request.clientId} />
          <input type="hidden" name="redirect_uri" value={request.redirectUri} />
          <input type="hidden" name="code_challenge" value={request.codeChallenge} />
          <input type="hidden" name="state" value={request.state} />
          <input type="hidden" name="scope" value={request.scope} />
          <input type="hidden" name="nonce" value={request.nonce} />
          {request.resource && <input type="hidden" name="resource" value={request.resource} />}
          <Button type="submit" name="decision" value="approve" variant="brand" size="lg" className="flex-1">
            Authorise
          </Button>
          <Button
            type="submit"
            name="decision"
            value="deny"
            size="lg"
            variant="outline"
            className="flex-1"
          >
            Cancel
          </Button>
        </form>
      </Band>
    </Frame>
  );
}

function Refused() {
  return (
    <Frame>
      <Band>
        <p className="type-label text-muted-foreground">Authorisation request</p>
        <h1 className="type-app-title mt-2 text-balance">This request is not valid.</h1>
        <p className="text-body mt-2.5 text-pretty text-muted-foreground">
          It does not match any client registered with this gateway, so nothing has been granted
          and nothing has been sent anywhere. Start the connection again from your application:
          Claude, Cursor, ChatGPT or another MCP client.
        </p>
        <div className="mt-5">
          <Check state="off">no authorisation code issued</Check>
        </div>
      </Band>
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <AppSurface>
      <main id="main" className="flex min-h-dvh flex-col bg-background px-5 py-10 sm:py-14">
        <div className="m-auto w-full max-w-[34rem]">
          <div className="mb-6">
            <Wordmark />
          </div>

          <Panel className="divide-y divide-border p-0">{children}</Panel>

        </div>
      </main>
    </AppSurface>
  );
}

function Band({ children }: { children: ReactNode }) {
  return <section className="p-6 sm:p-7">{children}</section>;
}

function Check({ state, children }: { state: "idle" | "off"; children: ReactNode }) {
  return (
    <p className="text-note flex items-start gap-2.5 text-muted-foreground">
      <StatusDot state={state} className="mt-[0.35em] shrink-0 text-foreground" />
      <span className="min-w-0 break-all">{children}</span>
    </p>
  );
}

function Rule({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <StatusDot state={on ? "on" : "off"} className="mt-[0.4em] shrink-0" />
      <span className={on ? "text-foreground" : "text-muted-foreground"}>{children}</span>
    </li>
  );
}

type ExposedPlatform = {
  id: string;
  name: string;
  mark: PlatformMarkId | null;
  state: SourceState;
  accounts: { id: string; label: string; detail?: string; unnamed?: boolean }[];
};

type Exposure = {
  platforms: ExposedPlatform[];
  ticked: number;
  empty: Empty | null;
};

type Empty = "unconnected" | "unticked" | "unreachable";

const ORDER = new Map<string, number>(SOURCES.map((source, i) => [source.id, i]));
const NAME: Record<string, string> = {
  ...Object.fromEntries(SOURCES.map((source) => [source.id, source.name])),
};
const MARKS = new Set<string>(SOURCES.map((source) => source.id));

function exposure(connections: Connection[]): Exposure {
  const platforms: ExposedPlatform[] = connections
    .filter((connection) => connection.accountIds.length > 0)
    .sort((a, b) => (ORDER.get(a.platform) ?? 99) - (ORDER.get(b.platform) ?? 99))
    .map((connection) => {
      const known = new Map<string, AvailableAccount>(
        connection.available.map((account) => [account.id, account]),
      );
      return {
        id: connection.platform,
        name: NAME[connection.platform] ?? connection.platform,
        mark: MARKS.has(connection.platform) ? (connection.platform as PlatformMarkId) : null,
        state: sourceState(connection),
        accounts: connection.accountIds.map((id) => {
          const account = known.get(id);
          if (!account) return { id, label: id, unnamed: true };

          const unnamed = account.label === account.id || account.label === account.detail;
          return {
            id,
            label: account.label,
            detail:
              (unnamed
                ? account.currency
                : [account.detail, account.currency].filter(Boolean).join(" · ")) || undefined,
            unnamed,
          };
        }),
      };
    });

  const ticked = platforms.reduce((total, platform) => total + platform.accounts.length, 0);
  const reachable = platforms
    .filter((platform) => platform.state === "live")
    .reduce((total, platform) => total + platform.accounts.length, 0);

  const empty: Empty | null =
    reachable > 0 ? null : connections.length === 0 ? "unconnected" : platforms.length === 0 ? "unticked" : "unreachable";
  return { platforms, ticked, empty };
}

function reason(empty: Empty): string {
  if (empty === "unconnected") {
    return "No advertising platform is connected here, so there is no account for this assistant to read.";
  }
  if (empty === "unticked") {
    return "Platforms are connected, but no ad account has been ticked, so none of them is exposed.";
  }
  return "Every platform holding a ticked account needs reconnecting, so none of them answers right now.";
}

function safeHost(uri: string): string | null {
  try {
    return new URL(uri).host;
  } catch {
    return null;
  }
}

function NoticeDot({ state, className }: { state: "idle" | "off"; className?: string }) {
  if (state === "idle") {
    return <span aria-hidden="true" className={cn("size-2 rounded-full border-[1.5px] border-muted-foreground", className)} />;
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative size-2 rounded-full border-[1.5px] border-muted-foreground",
        "before:absolute before:inset-x-[-1.5px] before:top-1/2 before:h-[1.5px] before:-translate-y-1/2 before:rotate-45 before:rounded-full before:bg-muted-foreground",
        className,
      )}
    />
  );
}
