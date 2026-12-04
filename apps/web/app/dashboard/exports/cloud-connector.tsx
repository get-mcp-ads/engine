"use client";
import { useState, useRef, useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { MoreHorizontalIcon, ArrowRightIcon, LinkIcon } from "lucide-react";
import {
  CLOUD_SCOPES,
  CREDENTIAL_PROVIDERS,
  type CloudProvider,
} from "@get-mcp-ads/db/launcher";
import { MarkTile, Row, Rows, StatusLine } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { FileProviderMark } from "@/components/brand/file-provider-mark";
import { ConnectorCard } from "./connector-card";
import { DropboxSelection } from "./dropbox-selection";
import { FigmaSelection } from "./figma-selection";
import { FrameioSelection } from "./frameio-selection";
import { KeepeekConnection } from "./keepeek-connection";
import { SharePointConnector } from "./sharepoint-connector";
export type MediaConnection = {
  id: string;
  provider: CloudProvider;
  label: string;
  scopes: string[];
  tenant?: string | null;
};
const TITLES: Record<CloudProvider, string> = {
  google_drive: "Google Drive",
  dropbox: "Dropbox",
  figma: "Figma",
  frameio: "Frame.io",
  keepeek: "Keepeek",
  sharepoint: "SharePoint",
};
const DESCRIPTIONS: Record<CloudProvider, string> = {
  google_drive: "Images and videos for your ads",
  dropbox: "Images and videos for your ads",
  figma: "Figma designs as images for your ads",
  frameio: "Videos and images from a share link or your projects",
  keepeek: "Videos and images from your Keepeek folders",
  sharepoint: "Images and videos from SharePoint and OneDrive links",
};
const FOOTNOTES: Record<CloudProvider, string> = {
  google_drive: "Paste a Drive file or folder link in Claude or ChatGPT. Your originals stay unchanged.",
  dropbox: "Browse your connected account and choose images or videos. Your originals stay unchanged.",
  figma: "Open a Figma file or frame link and choose designs to export as PNG images. Your originals stay unchanged.",
  frameio: "Paste a share link or browse your projects, then choose images and videos. Your originals stay unchanged.",
  keepeek: "Browse your Keepeek folders or paste a media or folder link in your conversation. Your originals stay unchanged.",
  sharepoint: "Paste a SharePoint or OneDrive file or folder link in Claude or ChatGPT. Your originals stay unchanged.",
};
const BETA: Partial<Record<CloudProvider, true>> = { keepeek: true };
const betaNote = (title: string) => `${title} is in beta and may not work perfectly yet.`;
const PROVIDER_MESSAGES: Partial<Record<CloudProvider, Record<string, string>>> = {
  frameio: {
    "identity-unavailable":
      "Frame.io could not confirm this account. Sign in with the Adobe ID you use for Frame.io, then try again.",
  },
};
const messages: Record<string, string> = {
  cancelled: "Connection cancelled. You can try again when you’re ready.",
  "identity-unavailable":
    "The account could not be verified. Please reconnect.",
  "offline-access-required":
    "Approve offline access so transfers can finish after your chat closes.",
  "permissions-required":
    "Approve the requested permissions to connect this account.",
  "invalid-state": "This connection link expired. Start again.",
  "not-configured": "This connector is not configured yet.",
  "sign-in-required": "Sign in before connecting your account.",
};
type ConnectorProps = {
  provider: CloudProvider;
  connections: MediaConnection[];
  admin: boolean;
  canConnect?: boolean;
  canSelect: boolean;
  limit: number;
  batchBytes: number;
  workspaceId?: string;
  initialOpen?: boolean;
  status?: string;
  selected?: string;
  tenant?: string;
  className?: string;
};
const failure = (provider: CloudProvider, status?: string) =>
  status && status !== "connected"
    ? PROVIDER_MESSAGES[provider]?.[status] ?? messages[status] ?? "The connection could not be completed. Please try again."
    : "";
export function CloudConnector(p: ConnectorProps) {
  if (p.provider === "google_drive") return <DriveLinkConnector {...p} />;
  if (p.provider === "sharepoint")
    return (
      <SharePointConnector
        title={TITLES.sharepoint}
        description={DESCRIPTIONS.sharepoint}
        connections={p.connections}
        admin={p.admin}
        canConnect={p.canConnect !== false}
        arrived={p.initialOpen === true}
        tenant={p.tenant}
        failed={failure("sharepoint", p.status)}
        className={p.className}
      />
    );
  return <PickerConnector {...p} />;
}
function DriveLinkConnector(p: ConnectorProps) {
  const router = useRouter(),
    connection = p.connections[0],
    [submitting, setSubmitting] = useState(false),
    [confirming, setConfirming] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null),
    cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) cancel.current?.focus();
  }, [confirming]);
  function stop() {
    setConfirming(false);
    setError("");
    trigger.current?.focus();
  }
  async function disconnect() {
    if (!connection || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/launcher-sources/google_drive/disconnect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ connectionId: connection.id }),
        cache: "no-store",
      });
      const value = (await response.json().catch(() => ({}))) as { disconnected?: boolean; error?: string };
      if (!response.ok || !value.disconnected) throw new Error(value.error || "Google Drive could not be disconnected. Please try again.");
      setConfirming(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  const failed = p.status && p.status !== "connected"
    ? PROVIDER_MESSAGES.google_drive?.[p.status] ?? messages[p.status] ?? "The connection could not be completed. Please try again."
    : "";
  return (
    <ConnectorCard
      provider="google_drive"
      title={TITLES.google_drive}
      description="Images and videos from any Drive file or folder"
      className={p.className}
      status={
        <>
          {connection ? (
            <StatusLine state="on" detail={<span title={connection.label}>{connection.label}</span>}>
              Connected
            </StatusLine>
          ) : (
            <StatusLine state="off">Not connected</StatusLine>
          )}
          {failed && !connection ? (
            <p role="alert" className="text-note mt-2 text-destructive">{failed}</p>
          ) : null}
        </>
      }
      menu={
        connection && p.admin ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={trigger}
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                aria-label="Manage Google Drive"
              >
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={(e) => { if (confirming) e.preventDefault(); }}>
              <DropdownMenuItem onSelect={() => setConfirming(true)}>Disconnect</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null
      }
    >
      {connection ? (
        confirming ? (
          <div role="group" aria-label="Disconnect Google Drive" className="w-full space-y-3 rounded-lg bg-well px-3.5 py-3">
            <div className="text-note space-y-1">
              <p className="text-foreground">Disconnect {connection.label}?</p>
              <p className="text-muted-foreground">Drive links stop working in Claude and ChatGPT until Google Drive is connected again.</p>
            </div>
            {error ? <p role="alert" className="text-note text-destructive">{error}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button ref={cancel} variant="ghost" size="sm" disabled={busy} onClick={stop}>
                Cancel
              </Button>
              <Button variant="destructive" size="sm" disabled={busy} onClick={() => void disconnect()}>
                {busy ? "Disconnecting…" : "Disconnect"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex w-full items-start gap-2.5 rounded-lg bg-well px-3.5 py-3">
            <LinkIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <p className="text-note text-foreground">Paste a Drive link in Claude or ChatGPT.</p>
          </div>
        )
      ) : p.admin && p.canConnect !== false ? (
        <form
          action="/api/launcher-sources/google_drive/start"
          method="post"
          onSubmit={() => setSubmitting(true)}
        >
          <Button variant="outline" size="sm" type="submit" disabled={submitting}>
            {submitting ? "Opening…" : "Connect Google Drive"}
          </Button>
        </form>
      ) : (
        <p className="text-note text-muted-foreground">
          {p.admin
            ? "New connections are temporarily unavailable."
            : "Your workspace owner or administrator can connect Google Drive."}
        </p>
      )}
    </ConnectorCard>
  );
}
function PickerConnector(p: ConnectorProps) {
  const title = TITLES[p.provider],
    router = useRouter();
  const credential = CREDENTIAL_PROVIDERS.includes(p.provider);
  const beta = BETA[p.provider]
    ? <Badge variant="soft" className="h-5 px-2">Beta</Badge>
    : null;
  const usable = p.connections.filter(
    (c) => CLOUD_SCOPES[p.provider].every(scope => c.scopes.includes(scope)),
  );
  const initialConnection =
    usable.find((c) => c.id === p.selected) ??
    (usable.length === 1 ? usable[0] : undefined);
  const [mode, setMode] = useState<"choose" | "manage" | null>(
      p.initialOpen
        ? credential || (p.status && p.status !== "connected")
          ? "manage"
          : "choose"
        : null,
    ),
    [connection, setConnection] = useState(initialConnection?.id ?? ""),
    [submitting, setSubmitting] = useState(false),
    [adding, setAdding] = useState(false),
    [connected, setConnected] = useState("");
  const opener = useRef<HTMLButtonElement>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const showForm =
    credential && p.provider === "keepeek" && p.admin && p.canConnect !== false && !connected &&
    (adding || !p.connections.length);
  function close() {
    setMode(null);
    setAdding(false);
    setConnected("");
    opener.current?.focus();
    if (p.initialOpen) router.replace("/dashboard/exports", { scroll: false });
  }
  function open(next: "choose" | "manage") {
    setConnection(initialConnection?.id ?? "");
    setMode(credential ? "manage" : next);
    setSubmitting(false);
  }
  useEffect(() => {
    if (adding) firstField.current?.focus();
  }, [adding]);
  const active = usable.find((c) => c.id === connection);
  const selection = mode === "choose" && active && p.canSelect;
  const content =
    selection && p.provider === "figma" ? (
      <FigmaSelection
        connectionId={active.id}
        workspaceId={p.workspaceId ?? ""}
        limit={p.limit}
        onClose={close}
      />
    ) : selection && p.provider === "frameio" ? (
      <FrameioSelection
        connectionId={active.id}
        workspaceId={p.workspaceId ?? ""}
        limit={p.limit}
        batchBytes={p.batchBytes}
        onClose={close}
      />
    ) : selection && p.provider === "dropbox" ? (
      <DropboxSelection
        connectionId={active.id}
        limit={p.limit}
        batchBytes={p.batchBytes}
        onClose={close}
      />
    ) : (
      <div className="space-y-4">
        {p.status && p.status !== "connected" && (
          <p role="alert" className="text-note text-destructive">
            {PROVIDER_MESSAGES[p.provider]?.[p.status] ??
              messages[p.status] ??
              "The connection could not be completed. Please try again."}
          </p>
        )}
        {mode === "choose" && !p.canSelect && (
          <p className="text-note text-muted-foreground">
            Workspace write access and a paid Launcher plan are required to
            select media.
          </p>
        )}
        {p.connections.length ? (
          <Rows>
            {p.connections.map((c) => {
              const ok = usable.some((u) => u.id === c.id);
              return (
                <Row
                  key={c.id}
                  className="py-3.5 pr-3.5"
                  title={<span title={c.label}>{c.label}</span>}
                  note={
                    <StatusLine state={ok ? "on" : "off"}>
                      {ok ? "Connected" : "Reconnect to restore access"}
                    </StatusLine>
                  }
                  actions={
                    p.canSelect && ok && !credential ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setConnection(c.id);
                          setMode("choose");
                        }}
                      >
                        Choose media
                        <ArrowRightIcon />
                      </Button>
                    ) : null
                  }
                />
              );
            })}
          </Rows>
        ) : null}
        {connected ? (
          <StatusLine state="on" className="text-foreground">
            <span role="status">{title} is connected. Its media is ready to use from Claude or ChatGPT.</span>
          </StatusLine>
        ) : null}
        {showForm ? (
          <KeepeekConnection
            firstField={firstField}
            onCancel={p.connections.length ? () => setAdding(false) : undefined}
            onConnected={(label) => {
              setAdding(false);
              setConnected(label);
              router.refresh();
            }}
          />
        ) : credential && p.admin && p.canConnect !== false && !connected ? (
          <Button variant="outline" onClick={() => setAdding(true)}>
            Connect or reconnect an account
          </Button>
        ) : null}
        {credential && !p.admin && !p.connections.length ? (
          <p className="text-note text-muted-foreground">
            Your workspace owner or administrator can connect {title}.
          </p>
        ) : null}
        {!credential && p.admin && p.canConnect !== false && (
          <form
            action={`/api/launcher-sources/${p.provider}/start`}
            method="post"
            onSubmit={() => setSubmitting(true)}
          >
            <Button
              variant={p.connections.length ? "outline" : "brand"}
              disabled={submitting}
              type="submit"
            >
              {submitting
                ? "Opening…"
                : p.connections.length
                  ? "Connect or reconnect an account"
                  : `Connect ${title}`}
            </Button>
          </form>
        )}
        {p.canConnect === false && (
          <p className="text-note text-muted-foreground">
            New connections are temporarily unavailable. Connected accounts can still be used.
          </p>
        )}
        <p className="text-micro text-faint">
          {BETA[p.provider] ? `${betaNote(title)} ` : ""}
          {FOOTNOTES[p.provider]}
        </p>
      </div>
    );
  function renderDialog(body: ReactNode) {
    return (
      <Dialog
        open={mode !== null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent
          className="sm:max-w-xl"
          onOpenAutoFocus={(e) => {
            if (!showForm || !firstField.current) return;
            e.preventDefault();
            firstField.current.focus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            opener.current?.focus();
          }}
        >
          <DialogHeader className="text-left">
            <DialogTitle className="flex items-center gap-3">
              <MarkTile className="size-8">
                <FileProviderMark provider={p.provider} className="size-4.5" />
              </MarkTile>
              {mode === "manage" ? title : `Choose ${title} media`}
              {beta}
            </DialogTitle>
            <DialogDescription>
              {selection
                ? active.label
                : usable.length > 1 && !credential
                  ? "Choose the account you want to use."
                  : "Connect once, then use your files from Claude or ChatGPT."}
            </DialogDescription>
          </DialogHeader>
          {body}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <>
      <ConnectorCard
        provider={p.provider}
        title={title}
        description={DESCRIPTIONS[p.provider]}
        status={
          p.connections.length ? (
            <StatusLine state={usable.length ? "on" : "off"}>
              <span
                className="block truncate"
                title={p.connections.map((c) => c.label).join(", ")}
              >
                {p.connections.length === 1
                  ? p.connections[0].label
                  : `${p.connections.length} accounts`}
              </span>
            </StatusLine>
          ) : (
            <StatusLine state="off">Not connected</StatusLine>
          )
        }
        className={p.className}
        tag={beta}
        menu={
          p.connections.length && !credential ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground"
                  aria-label={`Manage ${title}`}
                >
                  <MoreHorizontalIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => open("manage")}>
                  Manage accounts
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null
        }
      >
        {credential && p.connections.length ? (
          <Button
            variant="ghost"
            size="sm"
            ref={opener}
            className="text-muted-foreground"
            aria-label={`Manage ${title} accounts`}
            onClick={() => open("manage")}
          >
            Manage accounts
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            ref={opener}
            disabled={(!p.canSelect && !p.admin) || (p.canConnect === false && !usable.length)}
            onClick={() => open(usable.length ? "choose" : "manage")}
          >
            {usable.length
              ? "Choose media"
              : p.connections.length
                ? "Reconnect"
                : `Connect ${title}`}
          </Button>
        )}
      </ConnectorCard>
      {renderDialog(content)}
    </>
  );
}
