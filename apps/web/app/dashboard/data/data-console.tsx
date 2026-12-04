"use client";

import type { AccountGrant } from "@get-mcp-ads/data";
import type { DataLimits } from "@get-mcp-ads/data/policy";
import type { SheetSchedule } from "@get-mcp-ads/data/sheets";
import {
  ChevronDownIcon,
  CloudOffIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  TableIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Empty,
  Panel,
  Rows,
  Section,
  StatusLine,
} from "@/components/app/shell";
import type { StatusState } from "@/components/app/status";
import {
  accessPayload,
  KeyAccessSheet,
  KeyBuilder,
  KeyRows,
  NoKeysYet,
  SecretDialog,
  type AccountLabels,
  type KeyAccess,
  type KeyRecord,
  type NewKey,
} from "@/app/dashboard/api-keys/key-parts";
import { Figures } from "@/components/figures";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/app/confirm-action";
import {
  menuTrigger,
  ResourceList,
  ResourceRow,
  ResourceMenu,
  ResourceDetails,
  ResourceFacts,
  ResourceFact,
  ResourceSkeleton,
} from "@/components/app/resource-list";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
async function api(
  path: string,
  body?: unknown,
  method: "POST" | "PATCH" = "POST",
) {
  const r = await fetch("/api/data/" + path, {
    method: body === undefined ? "GET" : method,
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const v = await r.json();
  if (!r.ok)
    throw new Error(v.error?.message || "This action could not be completed.");
  return v;
}

type ExportRow = {
  id: string;
  revision: number;
  name: string;
  state: string;
  source?: string;
  schedule: SheetSchedule;
  job_state?: string;
  row_count?: number;
  finished_at?: string;
  next_run_at?: string;
  error_message?: string;
  spreadsheet_url?: string;
};

type Run = {
  id: string;
  state: string;
  row_count: number;
  created_at: string;
  error?: { message: string };
};

const stamp = (s?: string | null) => (s ? new Date(s).toLocaleString() : "—");

function Stamp({ at }: { at?: string | null }) {
  return <Figures value={stamp(at)} />;
}

const status = (e: ExportRow) =>
  e.state === "draft"
    ? "Draft"
    : e.error_message
      ? "Needs attention"
      : e.state === "paused"
        ? "Paused"
        : ["queued", "running"].includes(e.job_state || "")
          ? "Updating"
          : e.schedule.type === "once" && e.job_state === "succeeded"
            ? "Completed"
            : "Active";

const EXPORT_DOT: Record<string, StatusState> = {
  Active: "on",
  Completed: "on",
  Updating: "wait",
  Draft: "idle",
  Paused: "paused",
  "Needs attention": "off",
};

function ExportState({ row }: { row: ExportRow }) {
  const label = status(row);
  return (
    <StatusLine
      state={EXPORT_DOT[label] ?? "idle"}
      tone={label === "Completed" ? "done" : "live"}
      attention={label === "Needs attention"}
    >
      {label}
    </StatusLine>
  );
}

export function DataConsole({
  admin,
  section,
  accountLabels = {},
}: {
  admin: boolean;
  section: "exports" | "keys";
  accountLabels?: AccountLabels;
}) {
  const tab = section;
  const [exports, setExports] = useState<ExportRow[]>([]),
    [keys, setKeys] = useState<KeyRecord[]>([]),
    [accounts, setAccounts] = useState<AccountGrant[]>([]),
    [accountsRead, setAccountsRead] = useState(false),
    [limits, setLimits] = useState<DataLimits | null>(null),
    [loadError, setLoadError] = useState(""),
    [actionError, setActionError] = useState(""),
    [loading, setLoading] = useState(true),
    [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [creating, setCreating] = useState(false),
    [editing, setEditing] = useState<KeyRecord | null>(null),
    [editOpen, setEditOpen] = useState(false),
    [editSeq, setEditSeq] = useState(0),
    [secret, setSecret] = useState(""),
    [selectedExportId, setSelectedExportId] = useState<string | null>(null),
    [historyError, setHistoryError] = useState(""),
    [historyRetry, setHistoryRetry] = useState(0),
    [history, setHistory] = useState<{ id: string; runs: Run[] } | null>(null),
    [fresh, setFresh] = useState<string | null>(null),
    [confirm, setConfirm] = useState<{
      label: string;
      action: string;
      returnFocus?: HTMLElement | null;
      run: () => Promise<void>;
    } | null>(null);
  const known = useRef<Set<string>>(new Set());
  const expecting = useRef(false);
  const acting = useRef(false);
  const detailFocus = useRef<HTMLElement | null>(null);
  const selectedExport = exports.find((e) => e.id === selectedExportId);

  const load = useCallback(async () => {
    if (!admin && tab !== "exports") return;
    try {
      const [result, selection] = await Promise.all([
        api(tab === "exports" ? "sheet-exports" : "admin/keys"),
        tab === "keys"
          ? api("accounts").catch(() => null)
          : Promise.resolve(null),
      ]);
      if (selection) {
        setAccounts(selection.accounts);
        setAccountsRead(true);
      }
      if (tab === "exports") setExports(result.exports);
      else {
        const rows: KeyRecord[] = result.keys.map((key: KeyRecord) => ({
          ...key,
          expired: Boolean(
            key.expires_at && Date.parse(key.expires_at) < Date.now(),
          ),
        }));
        setKeys(rows);
        if (expecting.current) {
          expecting.current = false;
          setFresh(rows.find((k) => !known.current.has(k.id))?.id ?? null);
        }
        known.current = new Set(rows.map((k) => k.id));
      }
      setLoadError("");
      setLoaded(true);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setLoading(false);
    }
  }, [admin, tab]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useEffect(() => {
    if (tab !== "exports") return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !busy) void load();
    }, 15000);
    return () => clearInterval(timer);
  }, [admin, tab, busy, load]);

  useEffect(() => {
    if (!selectedExportId) return;
    let alive = true;
    api(`sheet-exports/${selectedExportId}`)
      .then((result) => {
        if (alive) {
          setHistory({ id: selectedExportId, runs: result.jobs });
          setHistoryError("");
        }
      })
      .catch((e) => {
        if (alive)
          setHistoryError(
            e instanceof Error ? e.message : "Could not load activity.",
          );
      });
    return () => {
      alive = false;
    };
  }, [
    selectedExportId,
    selectedExport?.revision,
    selectedExport?.job_state,
    selectedExport?.finished_at,
    historyRetry,
  ]);

  function openExport(
    id: string,
    trigger: HTMLElement | null = document.activeElement as HTMLElement,
  ) {
    if (selectedExportId !== id) detailFocus.current = trigger;
    setHistory(null);
    setHistoryError("");
    setSelectedExportId(id);
    setHistoryRetry((retry) => retry + 1);
  }

  async function action(fn: () => Promise<void>) {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    setActionError("");
    setFresh(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      acting.current = false;
      setBusy(false);
    }
  }

  async function manage(e: ExportRow, operation: string) {
    await api(`sheet-exports/${e.id}/manage`, {
      revision: e.revision,
      action: operation,
      request_id: crypto.randomUUID(),
    });
    if (operation === "archive") setSelectedExportId(null);
    setHistoryRetry((retry) => retry + 1);
  }

  async function beginKey() {
    await action(async () => {
      const [a, u] = await Promise.all([api("accounts"), api("usage")]);
      setAccounts(a.accounts);
      setAccountsRead(true);
      setLimits(u.limits);
      setCreating(true);
    });
  }

  async function beginEdit(k: KeyRecord) {
    await action(async () => {
      const a = await api("accounts");
      setAccounts(a.accounts);
      setAccountsRead(true);
      setEditing(k);
      setEditSeq((n) => n + 1);
      setEditOpen(true);
    });
  }

  async function saveAccess(k: KeyRecord, values: KeyAccess) {
    await action(async () => {
      await api(`admin/keys/${k.id}`, accessPayload(values), "PATCH");
      setEditOpen(false);
      setFresh(k.id);
      toast.success("Accounts updated", {
        description: "The secret did not change.",
      });
    });
  }

  async function createKey(values: NewKey) {
    if (!limits) return;
    expecting.current = true;
    await action(async () => {
      const result = await api("admin/keys", {
        name: values.name,
        ...accessPayload({
          accountScope: values.accountScope,
          accounts: values.accounts,
        }),
        scopes: values.scopes,
        expires_at: values.expiry
          ? new Date(values.expiry + "T23:59:59Z").toISOString()
          : null,
        requests_per_minute: Number(values.rate),
        rows_per_month: Number(values.rows),
        max_concurrent: limits.concurrent,
        allowed_ips: values.ips
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        environment: "live",
      });
      setSecret(result.key);
      setCreating(false);
    });
  }

  if (!admin && tab !== "exports")
    return (
      <Panel>
        <StatusLine state="idle">
          Exports and API keys are managed by your workspace administrator.
        </StatusLine>
      </Panel>
    );

  return (
    <div className="space-y-6">
      {actionError ? (
        <Alert>
          <AlertTitle>That did not go through</AlertTitle>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}

      {tab === "exports" ? renderExports() : renderKeys()}

      <SecretDialog secret={secret} onClose={() => setSecret("")} />

      <ConfirmAction
        returnFocus={confirm?.returnFocus}
        open={Boolean(confirm)}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={confirm ? `${confirm.action}?` : "Confirm action"}
        description={confirm?.label || ""}
        confirmLabel={confirm?.action || "Confirm"}
        busy={busy}
        error={actionError}
        onConfirm={() => {
          if (confirm)
            void action(async () => {
              await confirm.run();
              setConfirm(null);
            });
        }}
      />

      <KeyBuilder
        open={creating}
        onOpenChange={setCreating}
        accounts={accounts}
        labels={accountLabels}
        limits={limits}
        busy={busy}
        error={creating ? actionError : ""}
        onCreate={createKey}
      />

      {editing ? (
        <KeyAccessSheet
          key={editSeq}
          open={editOpen}
          onOpenChange={setEditOpen}
          record={editing}
          accounts={accounts}
          labels={accountLabels}
          busy={busy}
          error={editOpen ? actionError : ""}
          onSave={(values) => void saveAccess(editing, values)}
        />
      ) : null}
    </div>
  );

  function exportMenu(e: ExportRow) {
    const running = ["queued", "running"].includes(e.job_state || "");
    return (
      <ResourceMenu name={e.name} disabled={busy}>
        <DropdownMenuItem
          onSelect={(event) => openExport(e.id, menuTrigger(event))}
        >
          View details
        </DropdownMenuItem>
        {e.spreadsheet_url ? (
          <DropdownMenuItem asChild>
            <a
              href={e.spreadsheet_url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open sheet
              <ExternalLinkIcon />
            </a>
          </DropdownMenuItem>
        ) : null}
        {admin ? (
          <>
            {e.state !== "draft" ? (
              <>
                <DropdownMenuItem
                  disabled={running}
                  onSelect={() => void action(() => manage(e, "run"))}
                >
                  Refresh now
                </DropdownMenuItem>
                {e.schedule.type !== "once" ? (
                  <DropdownMenuItem
                    onSelect={() =>
                      void action(() =>
                        manage(e, e.state === "paused" ? "resume" : "pause"),
                      )
                    }
                  >
                    {e.state === "paused" ? "Resume" : "Pause"}
                  </DropdownMenuItem>
                ) : null}
              </>
            ) : null}
            <DropdownMenuItem
              onSelect={() =>
                void action(async () => {
                  await navigator.clipboard.writeText(
                    `Open Google Sheets export ${e.id} so I can edit its settings.`,
                  );
                  toast.success("Copied", {
                    description:
                      "Paste it into your assistant to edit this export.",
                  });
                })
              }
            >
              Edit in conversation
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={(event) => {
                setActionError("");
                setConfirm({
                  returnFocus: menuTrigger(event),
                  action: "Archive export",
                  label: `Future refreshes of “${e.name}” will stop. The spreadsheet and run history will be kept.`,
                  run: () => manage(e, "archive"),
                });
              }}
            >
              Archive export
            </DropdownMenuItem>
          </>
        ) : null}
      </ResourceMenu>
    );
  }

  function renderExports() {
    return (
      <>
        <Section
          title="Your exports"
          description="Saved reports and scheduled refreshes."
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={busy || loading}
              onClick={() => void load()}
            >
              <RefreshCwIcon />
              Refresh
            </Button>
          }
        >
          {loading ? (
            <ResourceSkeleton label="Loading exports" rows={3} />
          ) : !loaded ? (
            <Unreachable
              what="exports"
              error={loadError}
              onRetry={() => void load()}
              busy={busy}
            />
          ) : exports.length === 0 ? (
            <Rows>
              <Empty icon={<TableIcon />} title="No export yet">
                Your first one starts in a conversation. Open{" "}
                <span className="text-foreground">
                  How do I create an export?
                </span>{" "}
                below for an example to paste into your assistant.
              </Empty>
            </Rows>
          ) : (
            <ResourceList label="Saved Google Sheets exports">
              {exports.map((e) => (
                <ResourceRow
                  key={e.id}
                  name={e.name}
                  description={
                    <>
                      <span className="capitalize">
                        {e.source?.replaceAll("_", " ") || "Google Sheets"}
                      </span>{" "}
                      ·{" "}
                      <span className="capitalize">
                        {e.schedule.type === "once"
                          ? "One-time export"
                          : e.schedule.type}
                      </span>
                    </>
                  }
                  status={<ExportState row={e} />}
                  onOpen={() => openExport(e.id)}
                  actions={exportMenu(e)}
                />
              ))}
            </ResourceList>
          )}
        </Section>
        <ResourceDetails
          restoreFocus={() => detailFocus.current}
          open={Boolean(selectedExport)}
          onOpenChange={(open) => {
            if (!open) setSelectedExportId(null);
          }}
          title={selectedExport?.name || "Export"}
          description="Export details and activity"
        >
          {selectedExport ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <ExportState row={selectedExport} />
                {exportMenu(selectedExport)}
              </div>
              <ResourceFacts>
                <ResourceFact label="Source">
                  <span className="capitalize">
                    {selectedExport.source?.replaceAll("_", " ") || "—"}
                  </span>
                </ResourceFact>
                <ResourceFact label="Schedule">
                  <span className="capitalize">
                    {selectedExport.schedule.type}
                  </span>
                </ResourceFact>
                <ResourceFact label="Last refresh">
                  <Stamp at={selectedExport.finished_at} />
                </ResourceFact>
                <ResourceFact label="Next refresh">
                  {selectedExport.state === "paused" ? (
                    "Paused"
                  ) : selectedExport.schedule.type === "once" ? (
                    "One-time export"
                  ) : (
                    <Stamp at={selectedExport.next_run_at} />
                  )}
                </ResourceFact>
                <ResourceFact label="Rows">
                  <Figures
                    value={
                      selectedExport.row_count?.toLocaleString("en-US") || "—"
                    }
                  />
                </ResourceFact>
                <ResourceFact label="Time zone">
                  {selectedExport.schedule.timezone}
                </ResourceFact>
              </ResourceFacts>
              {selectedExport.spreadsheet_url ? (
                <a
                  href={selectedExport.spreadsheet_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="doc-link inline-flex items-center gap-1 text-note"
                >
                  Open Google Sheet
                  <ExternalLinkIcon className="size-3.5" />
                </a>
              ) : null}
              {selectedExport.error_message ? (
                <Alert>
                  <AlertDescription>
                    {selectedExport.error_message}
                  </AlertDescription>
                </Alert>
              ) : null}
              {actionError && !confirm ? (
                <p role="alert" className="text-note text-destructive">
                  {actionError}
                </p>
              ) : null}
              <Section title="Recent runs">
                {historyError ? (
                  <div className="space-y-2">
                    <p role="alert" className="text-note text-destructive">
                      {historyError}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openExport(selectedExport.id)}
                    >
                      Retry activity
                    </Button>
                  </div>
                ) : history?.id !== selectedExport.id ? (
                  <p role="status" className="text-note text-muted-foreground">
                    Loading activity…
                  </p>
                ) : history.runs.length === 0 ? (
                  <p className="text-note text-muted-foreground">
                    Nothing has run yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {history.runs.map((j) => (
                      <li
                        key={j.id}
                        className="space-y-1 py-3 text-note first:pt-0 last:pb-0"
                      >
                        <p className="capitalize">
                          {j.state} ·{" "}
                          <span className="num">
                            {j.row_count.toLocaleString("en-US")}
                          </span>{" "}
                          rows
                        </p>
                        <p className="text-micro text-faint">
                          <Stamp at={j.created_at} />
                        </p>
                        {j.error ? (
                          <p className="text-destructive">{j.error.message}</p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </>
          ) : null}
        </ResourceDetails>
      </>
    );
  }

  function renderKeys() {
    return (
      <Section
        title="Your keys"
        description="Each key reaches only the accounts and permissions you give it."
        action={
          keys.length === 0 ? undefined : (
            <Button
              variant="brand"
              size="sm"
              onClick={beginKey}
              disabled={busy || creating}
            >
              Create key
            </Button>
          )
        }
      >
        {loading ? (
          <ResourceSkeleton label="Loading API keys" rows={2} />
        ) : !loaded ? (
          <Unreachable
            what="API keys"
            error={loadError}
            onRetry={() => load()}
            busy={busy}
          />
        ) : keys.length === 0 ? (
          <NoKeysYet onCreate={beginKey} disabled={busy || creating} />
        ) : (
          <KeyRows
            keys={keys}
            fresh={fresh}
            selection={accountsRead ? accounts : null}
            actions={(k) =>
              k.revoked_at ? null : (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm">
                      Manage
                      <ChevronDownIcon className="size-3.5 text-muted-foreground" />
                      <span className="sr-only">{k.name}</span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-52">
                    {k.expired ? null : (
                      <DropdownMenuItem
                        disabled={busy}
                        onSelect={() => void beginEdit(k)}
                      >
                        Edit accounts
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      disabled={busy}
                      onSelect={() =>
                        action(async () => {
                          await api(
                            `admin/keys/${k.id}/${k.suspended_at ? "resume" : "suspend"}`,
                            {},
                          );
                        })
                      }
                    >
                      {k.suspended_at ? "Resume" : "Pause"}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={busy || Boolean(k.suspended_at)}
                      onSelect={(event) =>
                        setConfirm({
                          returnFocus: menuTrigger(event),
                          action: "Rotate",
                          label: `A new secret is issued for \u201c${k.name}\u201d. The current one keeps working for 24 hours, then stops.`,
                          run: async () => {
                            const r = await api(`admin/keys/${k.id}/rotate`, {
                              overlap_hours: 24,
                            });
                            setSecret(r.key);
                          },
                        })
                      }
                    >
                      Rotate
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={busy}
                      onSelect={(event) =>
                        setConfirm({
                          returnFocus: menuTrigger(event),
                          action: "Revoke",
                          label: `Calls made with \u201c${k.name}\u201d stop working immediately. This cannot be undone.`,
                          run: async () => {
                            await api(`admin/keys/${k.id}/revoke`, {});
                          },
                        })
                      }
                    >
                      Revoke
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )
            }
          />
        )}
      </Section>
    );
  }
}

function Unreachable({
  what,
  error,
  onRetry,
  busy,
}: {
  what: string;
  error: string;
  onRetry: () => void;
  busy: boolean;
}) {
  return (
    <Rows>
      <Empty
        icon={<CloudOffIcon />}
        title={`Could not load your ${what}`}
        action={
          <Button variant="outline" size="sm" onClick={onRetry} disabled={busy}>
            {busy ? <Spinner /> : <RefreshCwIcon />}
            Try again
          </Button>
        }
      >
        {error ? (
          <span className="literal">{error}</span>
        ) : (
          "The Data API did not answer. Nothing was changed."
        )}
      </Empty>
    </Rows>
  );
}
