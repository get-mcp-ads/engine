"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LinkIcon, MoreHorizontalIcon } from "lucide-react";
import { StatusLine } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FieldError } from "../sources/connect-parts";
import { ConnectorCard } from "./connector-card";
import type { MediaConnection } from "./cloud-connector";

const START = "/api/launcher-sources/sharepoint/start";
const TENANT = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function tenantFrom(value: string): string | null {
  const text = value.trim().toLowerCase();
  if (!text) return null;
  let host: string;
  try {
    host = /^[a-z][a-z0-9+.-]*:\/\//.test(text) ? new URL(text).hostname : text.split(/[/?#]/)[0];
  } catch {
    return null;
  }
  host = host.replace(/^www\./, "");
  const match = host.match(/^([a-z0-9][a-z0-9-]*?)(?:-my)?\.sharepoint\.com$/) ?? host.match(/^([a-z0-9][a-z0-9-]*)\.onmicrosoft\.com$/);
  const name = match ? match[1] : host;
  return TENANT.test(name) ? name : null;
}

const site = (tenant: string) => `${tenant}.sharepoint.com`;
const emailOf = (c: MediaConnection) =>
  c.tenant && c.label.endsWith(` · ${c.tenant}`) ? c.label.slice(0, -` · ${c.tenant}`.length) : c.label;

export function SharePointConnector({
  title,
  description,
  connections,
  admin,
  canConnect,
  arrived,
  tenant,
  failed,
  className,
}: {
  title: string;
  description: string;
  connections: MediaConnection[];
  admin: boolean;
  canConnect: boolean;
  arrived: boolean;
  tenant?: string;
  failed: string;
  className?: string;
}) {
  const router = useRouter();
  const wanted = tenant?.trim().toLowerCase() ?? "";
  const requested = TENANT.test(wanted) ? wanted : "";
  const asking = Boolean(requested) && !connections.some((c) => c.tenant === requested);
  const connect = admin && canConnect;
  const [submitting, setSubmitting] = useState(false),
    [adding, setAdding] = useState(false),
    [entry, setEntry] = useState(""),
    [checked, setChecked] = useState(false),
    [confirming, setConfirming] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const triggers = useRef(new Map<string, HTMLButtonElement>()),
    first = useRef<HTMLButtonElement>(null),
    cancel = useRef<HTMLButtonElement>(null),
    field = useRef<HTMLInputElement>(null),
    opener = useRef<HTMLButtonElement>(null);
  const target = confirming ? connections.find((c) => c.id === confirming) : undefined;
  const optional = connections.length > 0;
  const parsed = tenantFrom(entry);
  const invalid = entry.trim() !== "" && !parsed;
  const missing = !optional && !parsed;

  useEffect(() => {
    if (!arrived || !first.current) return;
    first.current.scrollIntoView?.({ block: "center" });
    first.current.focus({ preventScroll: true });
  }, [arrived]);
  useEffect(() => {
    if (confirming) cancel.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (adding) field.current?.focus();
  }, [adding]);

  function stopConfirming() {
    const id = confirming;
    setConfirming("");
    setError("");
    triggers.current.get(id)?.focus();
  }
  function stopAdding() {
    setAdding(false);
    setEntry("");
    setChecked(false);
    requestAnimationFrame(() => opener.current?.focus());
  }
  function submitEntry(e: FormEvent<HTMLFormElement>) {
    if (invalid || missing) {
      e.preventDefault();
      setChecked(true);
      field.current?.focus();
      return;
    }
    setSubmitting(true);
  }
  async function disconnect() {
    if (!target || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/launcher-sources/sharepoint/disconnect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ connectionId: target.id }),
        cache: "no-store",
      });
      const value = (await response.json().catch(() => ({}))) as { disconnected?: boolean; error?: string };
      if (!response.ok || !value.disconnected) throw new Error(value.error || `${title} could not be disconnected. Please try again.`);
      setConfirming("");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const status = (
    <>
      {connections.length ? (
        <ul aria-label="Connected Microsoft accounts" className="space-y-2.5">
          {connections.map((c) => (
            <li key={c.id} className="flex min-w-0 items-start justify-between gap-2">
              <StatusLine state="on">
                <span className="block truncate" title={c.label}>{emailOf(c)}</span>
                {c.tenant ? <span className="literal block truncate text-faint">{site(c.tenant)}</span> : null}
              </StatusLine>
              {admin ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      ref={(node) => {
                        if (node) triggers.current.set(c.id, node);
                        else triggers.current.delete(c.id);
                      }}
                      variant="ghost"
                      size="icon-sm"
                      className="-my-1 -mr-1.5 shrink-0 text-muted-foreground"
                      aria-label={`Manage ${c.label}`}
                    >
                      <MoreHorizontalIcon />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" onCloseAutoFocus={(e) => { if (confirming) e.preventDefault(); }}>
                    <DropdownMenuItem onSelect={() => { setAdding(false); setError(""); setConfirming(c.id); }}>
                      Disconnect
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <StatusLine state="off">Not connected</StatusLine>
      )}
      {failed ? <p role="alert" className="text-note mt-2 text-destructive">{failed}</p> : null}
    </>
  );

  let body;
  if (target) {
    body = (
      <div role="group" aria-label={`Disconnect ${target.label}`} className="w-full space-y-3 rounded-lg bg-well px-3.5 py-3">
        <div className="text-note space-y-1">
          <p className="text-foreground">
            {target.tenant ? `Disconnect ${emailOf(target)} from ${target.tenant}?` : `Disconnect ${target.label}?`}
          </p>
          <p className="text-muted-foreground">
            {target.tenant
              ? `Links on ${site(target.tenant)} stop working in Claude and ChatGPT until it is connected again.`
              : "Links this account opens stop working in Claude and ChatGPT until it is connected again."}
          </p>
        </div>
        {error ? <p role="alert" className="text-note text-destructive">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button ref={cancel} variant="ghost" size="sm" disabled={busy} onClick={stopConfirming}>
            Cancel
          </Button>
          <Button variant="destructive" size="sm" disabled={busy} onClick={() => void disconnect()}>
            {busy ? "Disconnecting…" : "Disconnect"}
          </Button>
        </div>
      </div>
    );
  } else if (asking && connect) {
    body = (
      <form
        action={START}
        method="post"
        onSubmit={() => setSubmitting(true)}
        aria-label={`Connect ${requested}`}
        className="w-full space-y-3 rounded-lg border border-border-rule bg-well px-3.5 py-3"
      >
        <input type="hidden" name="tenant" value={requested} />
        <div className="text-note space-y-1">
          <p className="text-foreground">
            Your conversation has a link on <span className="literal wrap-anywhere">{site(requested)}</span>.
          </p>
          <p className="text-muted-foreground">
            Sign in with the Microsoft account it was shared with. Microsoft may ask <span className="wrap-anywhere">{requested}’s</span> IT administrator to approve Get MCP Ads once.
          </p>
        </div>
        <Button ref={first} type="submit" variant="brand" size="sm" disabled={submitting}>
          {submitting ? "Opening…" : "Connect"}
        </Button>
      </form>
    );
  } else if (asking) {
    body = (
      <p className="text-note text-muted-foreground">
        {admin
          ? "New connections are temporarily unavailable."
          : `Your workspace owner or administrator can connect ${site(requested)}.`}
      </p>
    );
  } else if (adding && connect) {
    const help = optional
      ? "Paste one of the client’s SharePoint links, or the name before .sharepoint.com. Leave it empty for your own account."
      : "Paste one of the client’s SharePoint links, or the name before .sharepoint.com.";
    const shown = checked && (invalid || missing);
    body = (
      <form
        action={START}
        method="post"
        noValidate
        onSubmit={submitEntry}
        className="w-full space-y-3 rounded-lg bg-well px-3.5 py-3"
      >
        <div className="space-y-2">
          <Label htmlFor="sharepoint-organization">{optional ? "Organization" : "Client organization"}</Label>
          <Input
            ref={field}
            id="sharepoint-organization"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={2000}
            placeholder="client.sharepoint.com"
            value={entry}
            onChange={(e) => setEntry(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); stopAdding(); } }}
            disabled={submitting}
            aria-invalid={shown || undefined}
            aria-describedby={shown ? "sharepoint-organization-error" : "sharepoint-organization-help"}
          />
          {shown ? (
            <FieldError id="sharepoint-organization-error">
              Paste a link on a .sharepoint.com address, or type the name before .sharepoint.com.
            </FieldError>
          ) : (
            <p id="sharepoint-organization-help" className="text-micro text-faint">{help}</p>
          )}
        </div>
        {parsed ? <input type="hidden" name="tenant" value={parsed} /> : null}
        {parsed ? (
          <p className="text-micro wrap-anywhere text-faint">Microsoft may ask {parsed}’s IT administrator to approve Get MCP Ads once.</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="outline" size="sm" disabled={submitting}>
            {submitting ? "Opening…" : "Connect"}
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={submitting} onClick={stopAdding}>
            Cancel
          </Button>
        </div>
      </form>
    );
  } else if (connections.length) {
    body = (
      <>
        <div className="flex w-full items-start gap-2.5 rounded-lg bg-well px-3.5 py-3">
          <LinkIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          <p className="text-note text-foreground">Paste a SharePoint or OneDrive link in Claude or ChatGPT.</p>
        </div>
        {connect ? (
          <Button ref={opener} variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setAdding(true)}>
            Connect another
          </Button>
        ) : null}
      </>
    );
  } else if (connect) {
    body = (
      <>
        <form action={START} method="post" onSubmit={() => setSubmitting(true)}>
          <Button ref={first} variant="outline" size="sm" type="submit" disabled={submitting}>
            {submitting ? "Opening…" : `Connect ${title}`}
          </Button>
        </form>
        <Button ref={opener} variant="ghost" size="sm" className="text-muted-foreground" disabled={submitting} onClick={() => setAdding(true)}>
          Client organization…
        </Button>
      </>
    );
  } else {
    body = (
      <p className="text-note text-muted-foreground">
        {admin
          ? "New connections are temporarily unavailable."
          : `Your workspace owner or administrator can connect ${title}.`}
      </p>
    );
  }

  return (
    <ConnectorCard provider="sharepoint" title={title} description={description} className={className} status={status}>
      {body}
    </ConnectorCard>
  );
}
