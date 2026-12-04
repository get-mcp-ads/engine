"use client";
import { useState } from "react";
import Script from "next/script";
import Link from "next/link";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
type PickerEvent = { action: string; docs?: { id: string }[] };
interface PickerView {
  setIncludeFolders(v: boolean): PickerView;
  setSelectFolderEnabled(v: boolean): PickerView;
}
interface PickerBuilder {
  addView(v: PickerView): PickerBuilder;
  setOAuthToken(v: string): PickerBuilder;
  setDeveloperKey(v: string): PickerBuilder;
  setAppId(v: string): PickerBuilder;
  setOrigin(v: string): PickerBuilder;
  setCallback(fn: (e: PickerEvent) => void): PickerBuilder;
  build(): { setVisible(v: boolean): void };
}
type GooglePicker = {
  picker: {
    DocsView: new (id: string) => PickerView;
    PickerBuilder: new () => PickerBuilder;
    ViewId: { SPREADSHEETS: string };
    Action: { CANCEL: string; PICKED: string };
  };
};
type Props = {
  id: string;
  revision: number;
  name: string;
  existing: boolean;
  connections: { id: string; label: string; created_at: string }[];
  selected?: string;
  apiKey: string;
  appId: string;
  status?: string;
};
export function GoogleHandoff(p: Props) {
  const [connection, setConnection] = useState(p.selected || ""),
    [message, setMessage] = useState(
      p.status && p.status !== "connected"
        ? `Google connection: ${p.status.replaceAll("-", " ")}. Start a new connection below.`
        : "",
    ),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(p.status === "connected" && !p.existing),
    [loaded, setLoaded] = useState(false);
  async function call(action: string, file_id?: string) {
    const r = await fetch("/api/data-google/picker", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: p.id,
        revision: p.revision,
        connection_id: connection,
        action,
        file_id,
      }),
    });
    const v = await r.json();
    if (!r.ok) throw new Error(v.error?.message || "Please retry.");
    return v;
  }
  async function choose() {
    setBusy(true);
    setMessage("");
    try {
      if (!p.existing) {
        await call("connect");
        setDone(true);
        setBusy(false);
        return;
      }
      const { accessToken } = await call("token");
      const g = (window as unknown as { google: GooglePicker }).google;
      const view = new g.picker.DocsView(g.picker.ViewId.SPREADSHEETS)
        .setIncludeFolders(false)
        .setSelectFolderEnabled(false);
      const picker = new g.picker.PickerBuilder()
        .addView(view)
        .setOAuthToken(accessToken)
        .setDeveloperKey(p.apiKey)
        .setAppId(p.appId)
        .setOrigin(window.location.origin)
        .setCallback(async (event: PickerEvent) => {
          if (event.action === g.picker.Action.CANCEL) {
            setBusy(false);
            return;
          }
          if (event.action !== g.picker.Action.PICKED) return;
          try {
            if (!event.docs?.[0]?.id) throw new Error("Select a spreadsheet.");
            await call("select", event.docs[0].id);
            setDone(true);
          } catch (e) {
            setMessage(e instanceof Error ? e.message : "Please retry.");
          } finally {
            setBusy(false);
          }
        })
        .build();
      picker.setVisible(true);
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Google Picker could not open.",
      );
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 bg-background px-6 py-12 text-body">
      {p.existing && (
        <Script
          src="https://apis.google.com/js/api.js"
          onReady={() => {
            (
              window as unknown as {
                gapi: { load: (name: string, callback: () => void) => void };
              }
            ).gapi.load("picker", () => setLoaded(true));
          }}
          onError={() =>
            setMessage("Google Picker could not load. Reload this page.")
          }
        />
      )}
      <div>
        <p className="type-label mb-2 text-muted-foreground">
          Google Sheets
        </p>
        <h1 className="type-app-title text-balance">
          {done
            ? "Ready to return to your conversation"
            : p.existing
              ? "Choose your spreadsheet"
              : "Connect your Google account"}
        </h1>
        <p className="mt-2.5 text-muted-foreground">{p.name}</p>
      </div>
      {message && (
        <Panel className="px-4 py-3.5">
          <p role="alert" className="text-pretty">
            {message}
          </p>
        </Panel>
      )}
      {done ? (
        <>
          <p className="text-pretty">
            Return to the export in your conversation and select{" "}
            <strong className="font-semibold">Reload after connecting</strong>. Review the settings, then
            start the export.
          </p>
          <Link href="/dashboard/exports" className="doc-link w-fit">
            View exports
          </Link>
        </>
      ) : (
        <>
          <p className="text-pretty text-muted-foreground">
            Only files created or selected with Get MCP Ads can be used. Your
            Google credentials stay out of the conversation.
          </p>
          {p.connections.length > 0 && (
            <div className="space-y-3">
              <label className="grid gap-2 font-medium">
                Google connection
                <select
                  className="h-11 cursor-pointer rounded-md border border-input bg-card pr-9 pl-3 font-normal text-foreground transition-colors duration-150 hover:border-ring-hi focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
                  value={connection}
                  onChange={(e) => setConnection(e.target.value)}
                >
                  <option value="">Choose a connection</option>
                  {p.connections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} · {new Date(c.created_at).toLocaleDateString()}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                variant="brand"
                size="lg"
                disabled={
                  busy || !connection || (p.existing && (!loaded || !p.apiKey))
                }
                onClick={choose}
              >
                {busy
                  ? "Opening…"
                  : p.existing
                    ? "Choose spreadsheet"
                    : "Use this connection"}
              </Button>
              {p.existing && !p.apiKey && (
                <p className="text-note text-faint">
                  File selection is not configured yet.
                </p>
              )}
            </div>
          )}
          <form action="/api/data-google/start" method="post">
            <input type="hidden" name="kind" value="sheets" />
            <input type="hidden" name="export_id" value={p.id} />
            <input type="hidden" name="revision" value={p.revision} />
            <Button
              type="submit"
              variant={p.connections.length ? "outline" : "brand"}
              size="lg"
              disabled={busy}
            >
              Connect Google Sheets
            </Button>
          </form>
        </>
      )}
    </main>
  );
}
