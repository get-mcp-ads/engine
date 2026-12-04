"use client";

import { CheckIcon, ChevronDownIcon, CopyIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ConnectorCard } from "./connector-card";
import { Panel, Row, Rows, StatusLine } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

type Connection = {
  id: string;
  label: string;
  scopes: string[];
  created_at: string;
  revoked_at?: string;
};

const prompt =
  "Export my Meta Ads spend, impressions and clicks by campaign for the last 30 days to Google Sheets. Only include campaigns with spend above 0. Refresh every morning at 8 am in my timezone.";

async function request(path: string, revoke = false) {
  const response = await fetch(`/api/data/admin/google${path}`, {
    method: revoke ? "POST" : "GET",
    cache: "no-store",
  });
  const value = await response.json();
  if (!response.ok)
    throw new Error(
      value.error?.message ||
        "Could not load Google connections. Please retry.",
    );
  return value;
}

const CONNECT_FORM = "connect-google-sheets";

export function SheetsConnection({
  googleStatus,
  wide = false,
}: {
  googleStatus?: string;
  wide?: boolean;
}) {
  const [connections, setConnections] = useState<Connection[] | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [open, setOpen] = useState(false),
    [confirm, setConfirm] = useState<Connection | null>(null);
  async function load() {
    setBusy(true);
    setError("");
    try {
      const value = await request("");
      setConnections(
        value.connections.filter(
          (c: Connection) =>
            !c.revoked_at &&
            c.scopes.includes("https://www.googleapis.com/auth/drive.file"),
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void Promise.resolve().then(load);
  }, []);
  async function disconnect() {
    if (!confirm || busy) return;
    setBusy(true);
    try {
      await request(`/${confirm.id}/revoke`, true);
      setConfirm(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setBusy(false);
    }
  }
  const list = connections ?? [];
  return (
    <>
      <form
        id={CONNECT_FORM}
        action="/api/data-google/start"
        method="post"
        className="hidden"
      >
        <input type="hidden" name="kind" value="sheets" />
      </form>
      <ConnectorCard
        wide={wide}
        provider="sheets"
        title="Google Sheets"
        description="Report exports and scheduled refreshes"
        status={
          connections === null && !error ? (
            <Skeleton className="h-3.5 w-36 rounded-full" />
          ) : error ? (
            <span className="text-muted-foreground">
              Connection status unavailable
            </span>
          ) : list.length ? (
            <StatusLine state="on">
              <span
                className="block truncate"
                title={list.map((c) => c.label).join(", ")}
              >
                {list.length === 1 ? list[0].label : `${list.length} accounts`}
              </span>
            </StatusLine>
          ) : (
            <StatusLine state="off">Not connected</StatusLine>
          )
        }
      >
        {error ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void load()}
          >
            Retry
          </Button>
        ) : (
          <Button
            size="sm"
            variant={list.length ? "ghost" : "outline"}
            className={list.length ? "text-muted-foreground" : undefined}
            disabled={busy || connections === null}
            onClick={() => setOpen(true)}
          >
            {list.length ? "Manage accounts" : "Connect Google Sheets"}
          </Button>
        )}
      </ConnectorCard>
      <Dialog
        open={open || !!confirm}
        onOpenChange={(value) => {
          if (!value) {
            setOpen(false);
            setConfirm(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {confirm ? "Disconnect Google Sheets?" : "Google Sheets"}
            </DialogTitle>
            <DialogDescription>
              {confirm
                ? `Exports using ${confirm.label} will stop refreshing. Your spreadsheets are kept.`
                : "Export reports from Claude or ChatGPT to a spreadsheet you own."}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-note text-destructive">
              {error}
            </p>
          )}
          {confirm ? (
            <DialogFooter>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setConfirm(null)}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() => void disconnect()}
              >
                {busy ? "Disconnecting…" : "Disconnect"}
              </Button>
            </DialogFooter>
          ) : (
            <div className="space-y-4">
              {list.length ? (
                <Rows>
                  {list.map((c) => (
                    <Row
                      key={c.id}
                      className="py-3 pr-3"
                      title={<span title={c.label}>{c.label}</span>}
                      actions={
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirm(c)}
                        >
                          Disconnect
                        </Button>
                      }
                    />
                  ))}
                </Rows>
              ) : null}
              <Button
                type="submit"
                form={CONNECT_FORM}
                disabled={busy}
                variant={list.length ? "outline" : "brand"}
              >
                {list.length
                  ? "Connect another account"
                  : "Connect Google Sheets"}
              </Button>
              <p className="text-micro text-faint">
                Only the spreadsheets you choose are used for your exports.
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {googleStatus && googleStatus !== "connected" && (
        <p
          role="alert"
          className="text-note col-span-full text-muted-foreground"
        >
          {googleStatus === "cancelled"
            ? "Google Sheets connection cancelled."
            : "Google Sheets could not connect. Please try again."}
        </p>
      )}
    </>
  );
}

export function ExportInstructions() {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setError("");
    } catch {
      setError("Clipboard blocked. Select the example and copy it.");
    }
  }

  return (
    <Panel flush>
      <Collapsible id="export-help">
        <CollapsibleTrigger className="group/help text-body flex w-full items-center justify-between gap-3 rounded-[inherit] px-5 py-3.5 text-left font-medium transition-colors duration-150 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          How do I create an export?
          <ChevronDownIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/help:rotate-180"
          />
        </CollapsibleTrigger>

        <CollapsibleContent>
          <div className="border-t border-border px-5 py-5">
            <p className="text-note max-w-[72ch] text-muted-foreground">
              Ask for it in your assistant. Describe the accounts, metrics,
              dimensions and filters you need; review the spreadsheet, the dates
              and the frequency; then start it. Refreshes carry on after you close
              the conversation, and no API key is involved.
            </p>

            <blockquote className="text-body mt-4 max-w-[72ch] rounded-lg border border-border bg-well px-4 py-3 text-pretty select-all">
              {prompt}
            </blockquote>

            <div className="mt-4 flex flex-wrap items-center gap-4">
              <Button variant="outline" size="sm" onClick={copy}>
                {copied ? <CheckIcon /> : <CopyIcon />}
                {copied ? "Copied" : "Copy example"}
              </Button>
              <Link href="/dashboard/agents" className="doc-link text-note">
                Connect your assistant
              </Link>
            </div>

            {copied ? (
              <p role="status" className="sr-only">
                Example copied. Paste it into your assistant.
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-note mt-2 text-muted-foreground">
                {error}
              </p>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </Panel>
  );
}
