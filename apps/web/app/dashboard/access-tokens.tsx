"use client";

import { KeyRoundIcon } from "lucide-react";
import { useId, useState } from "react";
import { ConfirmAction } from "@/components/app/confirm-action";
import { formatDay, formatDays } from "@/components/app/format";
import { Empty, Row, Rows, Section, StatusLine } from "@/components/app/shell";
import { CopyField } from "@/components/copy-field";
import { Figures } from "@/components/figures";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import {
  DEFAULT_TOKEN_EXPIRY,
  tokenExpiry,
  tokenReach,
  tokenState,
  type AccessTokenRecord,
  type TokenExpiry,
} from "@/lib/access-tokens-shared";
import { cn } from "@/lib/utils";
import { createAccessTokenAction, revokeAccessTokenAction } from "./token-actions";

export type TokenWorkspace = { id: string; name: string };

const EXPIRY_LABELS: { value: TokenExpiry; label: string }[] = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
  { value: "never", label: "Never" },
];

function Used({ at }: { at: string | null }) {
  if (!at) return <span className="text-muted-foreground">Never</span>;
  const value = formatDays(new Date(at));
  return <Figures value={value.charAt(0).toUpperCase() + value.slice(1)} />;
}

function Expires({ at }: { at: string | null }) {
  if (!at) return <span className="text-muted-foreground">Never</span>;
  return <Figures value={formatDay(new Date(at))} />;
}

export function AccessTokens({
  tokens,
  workspaces,
  endpoint,
  allowed,
}: {
  tokens: AccessTokenRecord[];
  workspaces: TokenWorkspace[];
  endpoint: string;
  allowed: boolean;
}) {
  const [building, setBuilding] = useState(false);
  const [revealed, setRevealed] = useState<{ token: string; record: AccessTokenRecord } | null>(null);
  const [revoking, setRevoking] = useState<AccessTokenRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const single = workspaces.length <= 1;

  const create = (
    <Button variant="brand" size="sm" onClick={() => setBuilding(true)} disabled={!allowed}>
      Create token
    </Button>
  );

  return (
    <Section
      id="access-tokens"
      title="Access tokens"
      description="For clients that cannot sign in with OAuth: automation tools, custom agents, scripts. Send the token as a Bearer header to the endpoint above."
      action={tokens.length ? create : null}
    >
      {tokens.length ? (
        <Rows>
          <div aria-hidden="true" className="hidden items-center gap-x-4 border-b border-border px-5 pt-3 pb-2.5 sm:flex">
            <span className="min-w-[13rem] flex-1" />
            <span className="flex shrink-0 gap-6">
              <span className="type-label w-28 text-faint">Last used</span>
              <span className="type-label w-28 text-faint">Expires</span>
            </span>
            <span className="w-[5.75rem] shrink-0" />
          </div>
          {tokens.map((token) => {
            const state = tokenState(token);
            return (
              <Row
                key={token.id}
                title={token.name}
                note={
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <StatusLine state={state.dot} attention={state.attention}>
                      {state.text}
                    </StatusLine>
                    <span className="text-muted-foreground">
                      <Figures value={tokenReach(token, single)} />
                    </span>
                  </span>
                }
                contentClassName="sm:min-w-[13rem]"
              >
                <dl className="flex shrink-0 gap-4 sm:gap-6">
                  <div className="w-[5.5rem] sm:w-28">
                    <dt className="type-label text-muted-foreground sm:sr-only">Last used</dt>
                    <dd className="text-note mt-1.5 truncate sm:mt-0">
                      <Used at={token.lastUsedAt} />
                    </dd>
                  </div>
                  <div className="w-[5.5rem] sm:w-28">
                    <dt className="type-label text-muted-foreground sm:sr-only">Expires</dt>
                    <dd className="text-note mt-1.5 truncate sm:mt-0">
                      <Expires at={token.expiresAt} />
                    </dd>
                  </div>
                </dl>
                <div className="ml-auto flex w-[5.75rem] shrink-0 justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setError("");
                      setRevoking(token);
                    }}
                  >
                    Revoke
                    <span className="sr-only">{token.name}</span>
                  </Button>
                </div>
              </Row>
            );
          })}
        </Rows>
      ) : (
        <Rows>
          <Empty icon={<KeyRoundIcon />} title="No token yet" action={create}>
            Clients that support OAuth, like Claude and ChatGPT, sign in on their own and need none. Create one for a
            client that only accepts a fixed token.
          </Empty>
        </Rows>
      )}

      <TokenBuilder
        key={workspaces.map((w) => w.id).join(",")}
        open={building}
        onOpenChange={setBuilding}
        workspaces={workspaces}
        onCreated={(created) => {
          setBuilding(false);
          setRevealed(created);
        }}
      />

      <TokenReveal
        revealed={revealed}
        endpoint={endpoint}
        single={single}
        onClose={() => setRevealed(null)}
      />

      <ConfirmAction
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title="Revoke this token?"
        description={`Every client using “${revoking?.name ?? ""}” loses access at once. This cannot be undone.`}
        confirmLabel="Revoke"
        busy={busy}
        error={error}
        onConfirm={async () => {
          if (!revoking) return;
          setBusy(true);
          setError("");
          const result = await revokeAccessTokenAction(revoking.id);
          setBusy(false);
          if (result.ok) setRevoking(null);
          else setError(result.error);
        }}
      />
    </Section>
  );
}

function TokenBuilder({
  open,
  onOpenChange,
  workspaces,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaces: TokenWorkspace[];
  onCreated: (created: { token: string; record: AccessTokenRecord }) => void;
}) {
  const formId = useId();
  const nameId = useId();
  const [name, setName] = useState("");
  const [everything, setEverything] = useState(true);
  const [picked, setPicked] = useState<string[]>(() => workspaces.map((w) => w.id));
  const [write, setWrite] = useState(true);
  const [expiry, setExpiry] = useState<TokenExpiry>(DEFAULT_TOKEN_EXPIRY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const single = workspaces.length <= 1;
  const all = single || everything;
  const valid = name.trim().length > 0 && (single || picked.length > 0);
  const ends = tokenExpiry(expiry);
  const chosen = EXPIRY_LABELS.find((option) => option.value === expiry)!;
  const summary = !single && picked.length === 0
    ? "Choose at least one workspace"
    : [
        single ? null : all ? "All workspaces" : `${picked.length} ${picked.length === 1 ? "workspace" : "workspaces"}`,
        write ? "Read and write" : "Read only",
        ends ? chosen.label : "No expiry",
      ].filter(Boolean).join(" · ");

  const reset = () => {
    setName("");
    setEverything(true);
    setPicked(workspaces.map((w) => w.id));
    setWrite(true);
    setExpiry(DEFAULT_TOKEN_EXPIRY);
    setError("");
  };

  const toggle = (id: string, on: boolean) => {
    setEverything(false);
    setPicked((current) => (on ? [...new Set([...current, id])] : current.filter((value) => value !== id)));
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <SheetContent side="right" className="gap-0 sm:max-w-lg">
        <SheetHeader className="gap-1 border-b border-border px-5 py-5 pr-14 sm:px-7">
          <SheetTitle className="type-app-section truncate">New access token</SheetTitle>
          <SheetDescription className="text-note">For an MCP client that accepts a fixed Bearer token.</SheetDescription>
        </SheetHeader>

        <form
          id={formId}
          className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 [scrollbar-gutter:stable] sm:px-7"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!valid || busy) return;
            setBusy(true);
            setError("");
            const result = await createAccessTokenAction({
              name,
              allWorkspaces: all,
              workspaceIds: all ? [] : picked,
              write,
              expiry,
            });
            setBusy(false);
            if (!result.ok) {
              setError(result.error);
              return;
            }
            reset();
            onCreated({ token: result.token, record: result.record });
          }}
        >
          <Field>
            <FieldLabel htmlFor={nameId} className="text-note">
              Name
            </FieldLabel>
            <Input
              id={nameId}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={100}
              placeholder="n8n, my agent…"
              className="text-body h-10"
            />
            <FieldDescription className="text-micro">Name it after the tool that will hold it.</FieldDescription>
          </Field>

          {single ? null : (
            <fieldset className="space-y-2.5">
              <legend className="text-note mb-2.5 font-medium">Workspaces</legend>
              <div className="overflow-hidden rounded-xl border border-border">
                <label className="flex cursor-pointer items-center gap-3.5 border-b border-border bg-accent/40 px-4 py-3">
                  <Checkbox
                    checked={all ? true : picked.length ? "indeterminate" : false}
                    onCheckedChange={() => {
                      setPicked(all ? [] : workspaces.map((w) => w.id));
                      setEverything(!all);
                    }}
                  />
                  <span className="text-body flex-1 font-medium">All workspaces</span>
                  <span className="text-micro text-muted-foreground">
                    {all ? "Includes workspaces added later" : `${picked.length} of ${workspaces.length}`}
                  </span>
                </label>
                <ul className="divide-y divide-border">
                  {workspaces.map((workspace) => (
                    <li key={workspace.id}>
                      <label className="flex cursor-pointer items-center gap-3.5 py-3 pr-4 pl-11 transition-colors duration-150 hover:bg-accent">
                        <Checkbox
                          checked={picked.includes(workspace.id)}
                          onCheckedChange={(state) => toggle(workspace.id, state === true)}
                        />
                        <span className="text-body min-w-0 flex-1 truncate">{workspace.name}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
              <p className="text-micro text-muted-foreground">
                The token reaches the accounts selected in each workspace.
              </p>
            </fieldset>
          )}

          <fieldset>
            <legend className="text-note mb-2.5 font-medium">Permissions</legend>
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              <div className="flex items-start gap-3.5 px-4 py-3">
                <Checkbox checked disabled aria-label="Read" className="mt-0.5" />
                <span className="min-w-0">
                  <span className="text-body block">Read</span>
                  <span className="text-micro block text-muted-foreground">
                    Performance, campaigns, creatives, reports. Always on.
                  </span>
                </span>
              </div>
              <label className="flex cursor-pointer items-start gap-3.5 px-4 py-3 transition-colors duration-150 hover:bg-accent">
                <Checkbox checked={write} onCheckedChange={(state) => setWrite(state === true)} className="mt-0.5" />
                <span className="min-w-0">
                  <span className="text-body block">Write</span>
                  <span className="text-micro block text-muted-foreground">
                    Create campaigns, change budgets and statuses, upload media.
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          <fieldset className="space-y-2.5">
            <legend className="text-note mb-2.5 font-medium">Expires</legend>
            <div className="grid grid-cols-4 gap-1 rounded-lg border border-border bg-background p-1">
              {EXPIRY_LABELS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={expiry === option.value}
                  onClick={() => setExpiry(option.value)}
                  className={cn(
                    "text-note h-8 rounded-md transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    expiry === option.value
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="text-micro text-muted-foreground">
              {ends ? (
                <Figures value={`Stops working on ${formatDay(ends)}.`} />
              ) : (
                "It never expires. Revoke it when the tool no longer needs it."
              )}
            </p>
          </fieldset>
        </form>

        <SheetFooter className="gap-3 border-t border-border px-5 py-4 sm:px-7">
          {error ? (
            <p role="alert" className="text-note text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <span className="text-note text-muted-foreground">
              <Figures value={summary} />
            </span>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" form={formId} variant={valid ? "brand" : "outline"} size="sm" disabled={busy || !valid}>
                {busy ? <Spinner /> : null}
                Create token
              </Button>
            </div>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function TokenReveal({
  revealed,
  endpoint,
  single,
  onClose,
}: {
  revealed: { token: string; record: AccessTokenRecord } | null;
  endpoint: string;
  single: boolean;
  onClose: () => void;
}) {
  const record = revealed?.record;
  return (
    <Dialog open={revealed !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Copy this token now</DialogTitle>
          <DialogDescription>It is shown once and never again.</DialogDescription>
        </DialogHeader>

        {revealed ? <CopyField value={revealed.token} label="Access token" size="md" hideLabel /> : null}

        <div className="space-y-2.5 border-t border-border pt-4">
          <p className="text-note font-medium">In your client</p>
          <CopyField value={endpoint} label="Server URL" size="sm" tone="quiet" />
          {revealed ? (
            <CopyField value={`Authorization: Bearer ${revealed.token}`} label="Header" size="sm" tone="quiet" />
          ) : null}
        </div>

        {record ? (
          <p className="text-note text-muted-foreground">
            <Figures
              value={`${tokenReach(record, single)} · ${record.expiresAt ? `Expires ${formatDay(new Date(record.expiresAt))}` : "No expiry"}.`}
            />{" "}
            Revoke it from this list when the tool no longer needs it.
          </p>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            I have copied it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
