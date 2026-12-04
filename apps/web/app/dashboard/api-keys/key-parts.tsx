"use client";

import {
  SCOPES,
  type AccountGrant,
  type KeyAccountScope,
  type Scope,
} from "@get-mcp-ads/data";
import type { DataLimits } from "@get-mcp-ads/data/policy";
import {
  ChevronDownIcon,
  KeyRoundIcon,
  PlugIcon,
  SearchIcon,
  SearchXIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState, type ReactNode } from "react";
import { formatDay, formatDays } from "@/components/app/format";
import { Empty, MarkTile, Panel, Row, Rows, StatusLine } from "@/components/app/shell";
import type { StatusState } from "@/components/app/status";
import { MarkBars } from "@/components/brand/mark";
import { PlatformMark, type PlatformMarkId } from "@/components/brand/platform-mark";
import { CopyField } from "@/components/copy-field";
import { Figures } from "@/components/figures";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field as FormField,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { SOURCES } from "@/lib/site";
import { heldSource } from "@/lib/unlisted-sources";
import { cn } from "@/lib/utils";

export type KeyRecord = {
  expired?: boolean;
  id: string;
  name: string;
  prefix: string;
  revoked_at?: string;
  suspended_at?: string;
  expires_at?: string;
  last_used_at?: string;
  account_scope?: KeyAccountScope;
  accounts?: AccountGrant[];
};

export const grantKey = (a: AccountGrant) => `${a.source}:${a.account_id}`;

const plural = (n: number, word: string) => `${word}${n === 1 ? "" : "s"}`;

export function keyReach(k: KeyRecord, selection?: AccountGrant[] | null): string {
  if (k.account_scope === "workspace") return "All selected accounts";
  const listed = k.accounts ?? [];
  if (!selection || selection.length === 0) return `${listed.length} ${plural(listed.length, "account")}`;
  const live = new Set(selection.map(grantKey));
  const reach = listed.filter((a) => live.has(grantKey(a))).length;
  return `${reach} of ${selection.length} ${plural(selection.length, "account")}`;
}

const SOON_MS = 7 * 86_400_000;

export function keyState(k: KeyRecord, now = Date.now()): {
  text: string;
  dot: StatusState;
  attention?: boolean;
} {
  if (k.revoked_at) return { text: "Revoked", dot: "off" };
  if (k.suspended_at) return { text: "Paused", dot: "paused" };
  if (k.expired) return { text: "Expired", dot: "off" };
  if (k.expires_at && Date.parse(k.expires_at) - now < SOON_MS)
    return { text: "Expiring soon", dot: "on", attention: true };
  return { text: "Active", dot: "on" };
}

function Used({ at }: { at?: string }) {
  if (!at) return <span className="text-muted-foreground">Never</span>;
  const value = formatDays(new Date(at));
  return <Figures value={value.charAt(0).toUpperCase() + value.slice(1)} />;
}

function Expires({ at }: { at?: string }) {
  if (!at) return <span className="text-muted-foreground">Never</span>;
  return <Figures value={formatDay(new Date(at))} />;
}

export function KeyRows({
  keys,
  fresh,
  selection,
  actions,
}: {
  keys: KeyRecord[];
  fresh: string | null;
  selection?: AccountGrant[] | null;
  actions: (k: KeyRecord) => ReactNode;
}) {
  return (
    <Rows>
      <div
        aria-hidden="true"
        className="hidden items-center gap-x-4 border-b border-border px-5 pt-3 pb-2.5 sm:flex"
      >
        <span className="min-w-[13rem] flex-1" />
        <span className="flex shrink-0 gap-6">
          <span className="type-label w-28 text-faint">Last used</span>
          <span className="type-label w-28 text-faint">Expires</span>
        </span>
        <span className="w-[5.75rem] shrink-0" />
      </div>

      {keys.map((k) => {
        const state = keyState(k);
        const isFresh = fresh === k.id;
        return (
          <Row
            key={k.id}
            className={cn(isFresh && "relative [--mark-inset:-0.75rem]")}
            title={k.name}
            note={
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <StatusLine state={state.dot} attention={state.attention}>
                  {state.text}
                </StatusLine>
                {k.revoked_at ? null : (
                  <span className="text-muted-foreground">
                    <Figures value={keyReach(k, selection)} />
                  </span>
                )}
                <span className="literal text-faint">{k.prefix}…</span>
              </span>
            }
            contentClassName="sm:min-w-[13rem]"
          >
            {isFresh ? <MarkBars /> : null}
            <dl className="flex shrink-0 gap-4 sm:gap-6">
              <div className="w-[5.5rem] sm:w-28">
                <dt className="type-label text-muted-foreground sm:sr-only">Last used</dt>
                <dd className="text-note mt-1.5 truncate sm:mt-0">
                  <Used at={k.last_used_at} />
                </dd>
              </div>
              <div className="w-[5.5rem] sm:w-28">
                <dt className="type-label text-muted-foreground sm:sr-only">Expires</dt>
                <dd className="text-note mt-1.5 truncate sm:mt-0">
                  <Expires at={k.expires_at} />
                </dd>
              </div>
            </dl>
            <div className="ml-auto flex w-[5.75rem] shrink-0 justify-end">{actions(k)}</div>
          </Row>
        );
      })}
    </Rows>
  );
}

export function NoKeysYet({ onCreate, disabled }: { onCreate: () => void; disabled: boolean }) {
  return (
    <Rows>
      <Empty
        icon={<KeyRoundIcon />}
        title="No key yet"
        action={
          <Button variant="brand" size="sm" onClick={onCreate} disabled={disabled}>
            Create key
          </Button>
        }
      >
        Create one when a script or a BI tool has to read your data directly. Google Sheets
        exports run from a conversation and need none.
      </Empty>
    </Rows>
  );
}

export function SecretDialog({ secret, onClose }: { secret: string; onClose: () => void }) {
  return (
    <Dialog open={Boolean(secret)} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Copy this key now</DialogTitle>
          <DialogDescription>It is shown once and never again.</DialogDescription>
        </DialogHeader>

        <CopyField value={secret} label="API key" size="md" hideLabel />

        <p className="text-note text-muted-foreground">
          It is now the top row behind this dialog. Change its accounts, rotate, pause or revoke it
          from{" "}
          <span className="text-foreground">Manage</span>.
        </p>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            I have copied it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type AccountLabels = Record<string, Record<string, string>>;

export type NewKey = {
  name: string;
  accountScope: KeyAccountScope;
  accounts: AccountGrant[];
  scopes: Scope[];
  expiry: string;
  rate: string;
  rows: string;
  ips: string;
};

const MEANING: Record<Scope, string> = {
  "accounts:read": "List the ad accounts this key may reach.",
  "catalog:read": "Read the metrics and dimensions each source offers.",
  "reports:read": "Run reports and read the rows they return.",
  "exports:create": "Start a new export.",
  "exports:read": "Read an export, its schedule and its history.",
  "syncs:read": "Read scheduled refreshes.",
  "syncs:write": "Create, pause and resume scheduled refreshes.",
  "destinations:read": "Read the connected destinations, such as Google Sheets.",
  "usage:read": "Read this workspace's call and row usage.",
};

const DEFAULT_SCOPES: Scope[] = [
  "accounts:read",
  "catalog:read",
  "reports:read",
  "exports:create",
  "exports:read",
  "usage:read",
];

type Group = {
  source: string;
  name: string;
  mark: PlatformMarkId | null;
  accounts: { id: string; key: string; label?: string }[];
};

function grouped(accounts: AccountGrant[], labels: AccountLabels): Group[] {
  const order: string[] = SOURCES.map((s) => s.id);
  const byId = new Map<string, Group>();

  for (const a of accounts) {
    let group = byId.get(a.source);
    if (!group) {
      const known = heldSource(a.source);
      group = {
        source: a.source,
        name: known?.name ?? a.source,
        mark: known ? (known.id as PlatformMarkId) : null,
        accounts: [],
      };
      byId.set(a.source, group);
    }
    group.accounts.push({
      id: a.account_id,
      key: `${a.source}:${a.account_id}`,
      label: labels[a.source]?.[a.account_id],
    });
  }

  return [...byId.values()].sort(
    (a, b) =>
      (order.indexOf(a.source) + 1 || 99) - (order.indexOf(b.source) + 1 || 99),
  );
}

export type KeyAccess = { accountScope: KeyAccountScope; accounts: AccountGrant[] };

const SCOPE_OPTIONS: { value: KeyAccountScope; title: string; note: string }[] = [
  {
    value: "workspace",
    title: "All selected accounts",
    note: "Follows this workspace's selection, including accounts added later.",
  },
  {
    value: "listed",
    title: "Specific accounts",
    note: "Only the accounts you tick. Accounts added later are left out.",
  },
];

export function accessPayload({ accountScope, accounts }: KeyAccess) {
  return {
    account_scope: accountScope,
    accounts: accountScope === "workspace" ? [] : accounts,
  };
}

export function removedAccounts(
  before: KeyAccess,
  after: KeyAccess,
  selection: AccountGrant[],
): string[] {
  const live = selection.map(grantKey);
  const reach = (a: KeyAccess) =>
    new Set(
      a.accountScope === "workspace"
        ? live
        : a.accounts.map(grantKey).filter((k) => live.includes(k)),
    );
  const was = reach(before);
  const will = reach(after);
  return [...was].filter((k) => !will.has(k));
}

function useAccountChoice(
  accounts: AccountGrant[],
  labels: AccountLabels,
  initial: { scope: KeyAccountScope; selected: string[] },
) {
  const [scope, setScope] = useState<KeyAccountScope>(initial.scope);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>(initial.selected);

  const groups = useMemo(() => grouped(accounts, labels), [accounts, labels]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map((g) => ({
        ...g,
        accounts: g.name.toLowerCase().includes(q)
          ? g.accounts
          : g.accounts.filter(
              (a) =>
                a.id.toLowerCase().includes(q) || (a.label ?? "").toLowerCase().includes(q),
            ),
      }))
      .filter((g) => g.accounts.length > 0);
  }, [groups, query]);
  const chosen = useMemo(
    () => accounts.filter((a) => selected.includes(grantKey(a))),
    [accounts, selected],
  );

  return {
    scope,
    setScope,
    query,
    setQuery,
    selected,
    chosen,
    shown,
    total: accounts.length,
    toggle: (key: string, on: boolean) =>
      setSelected((prev) => (on ? [...new Set([...prev, key])] : prev.filter((k) => k !== key))),
    toggleMany: (keys: string[], on: boolean) =>
      setSelected((prev) =>
        on ? [...new Set([...prev, ...keys])] : prev.filter((k) => !keys.includes(k)),
      ),
  };
}

type AccountChoice = ReturnType<typeof useAccountChoice>;

function ScopeChoice({ choice }: { choice: AccountChoice }) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="type-label text-muted-foreground">Accounts this key can read</legend>
      <Panel flush className="mt-2.5">
        <ul className="divide-y divide-border">
          {SCOPE_OPTIONS.map((option) => {
            const id = `${name}-${option.value}`;
            return (
              <li key={option.value}>
                <label
                  htmlFor={id}
                  className="flex cursor-pointer items-start gap-3.5 px-4 py-3 transition-colors duration-150 hover:bg-accent has-focus-visible:bg-accent"
                >
                  <input
                    id={id}
                    type="radio"
                    name={name}
                    value={option.value}
                    checked={choice.scope === option.value}
                    onChange={() => choice.setScope(option.value)}
                    className="mt-0.5 size-4 shrink-0"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="text-body block font-medium">{option.title}</span>
                    <span className="text-micro mt-1 block text-muted-foreground">
                      {option.note}
                    </span>
                  </span>
                  {option.value === "workspace" ? (
                    <Badge variant="soft" className="shrink-0">
                      <span className="num">{choice.total}</span>
                      now
                    </Badge>
                  ) : null}
                </label>
              </li>
            );
          })}
        </ul>
      </Panel>
    </fieldset>
  );
}

function AccountFilter({
  choice,
  listId,
  className,
}: {
  choice: AccountChoice;
  listId: string;
  className?: string;
}) {
  if (choice.scope !== "listed" || choice.total <= 10) return null;
  return (
    <InputGroup className={cn("h-10", className)}>
      <InputGroupAddon>
        <SearchIcon className="size-4" />
      </InputGroupAddon>
      <InputGroupInput
        type="text"
        value={choice.query}
        onChange={(e) => choice.setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
        placeholder={`Search ${choice.total} accounts by name or ID`}
        aria-label="Filter accounts"
        aria-controls={listId}
        className="text-note"
      />
      {choice.query ? (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            type="button"
            size="icon-xs"
            onClick={() => choice.setQuery("")}
            aria-label="Clear the filter"
          >
            <XIcon />
          </InputGroupButton>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
}

function AccountGroups({ choice, listId }: { choice: AccountChoice; listId: string }) {
  if (choice.scope !== "listed") return null;
  const { selected, shown, total } = choice;

  if (total === 0)
    return (
      <Panel className="mt-3 p-0">
        <Empty icon={<PlugIcon />} title="Nothing to grant yet">
          No ad account is exposed to the gateway.{" "}
          <Link href="/dashboard/sources" className="doc-link">
            Tick one on Sources
          </Link>{" "}
          and it appears here.
        </Empty>
      </Panel>
    );

  if (shown.length === 0)
    return (
      <Panel className="mt-3 p-0">
        <Empty icon={<SearchXIcon />} title="Nothing matches that search">
          Try part of a client name, or part of an account identifier.
        </Empty>
      </Panel>
    );

  return (
    <ul id={listId} className="mt-3 space-y-3">
      {shown.map((group) => {
        const keys = group.accounts.map((a) => a.key);
        const on = keys.filter((k) => selected.includes(k)).length;
        return (
          <li key={group.source}>
            <Panel flush>
              <div className="flex items-center gap-3.5 px-4 py-3">
                {keys.length > 1 ? (
                  <Checkbox
                    checked={on === keys.length ? true : on === 0 ? false : "indeterminate"}
                    onCheckedChange={(s) => choice.toggleMany(keys, s === true)}
                    aria-label={`Grant all ${keys.length} ${group.name} accounts`}
                  />
                ) : (
                  <span aria-hidden="true" className="size-4 shrink-0" />
                )}
                <span className="flex min-w-0 flex-1 items-center gap-2.5">
                  <MarkTile>
                    {group.mark ? (
                      <PlatformMark id={group.mark} className="size-4" />
                    ) : (
                      <span aria-hidden="true" className="size-2 rounded-full bg-border-strong" />
                    )}
                  </MarkTile>
                  <span className="text-body min-w-0 truncate font-medium">{group.name}</span>
                </span>
                {keys.length > 1 ? (
                  <Badge variant="soft" className="shrink-0 gap-0">
                    <span className={on > 0 ? "num font-medium text-foreground" : "num"}>{on}</span>
                    <span className="num text-muted-foreground">/{keys.length}</span>
                  </Badge>
                ) : null}
              </div>

              <ul className="divide-y divide-border border-t border-border">
                {group.accounts.map((account) => {
                  const checked = selected.includes(account.key);
                  const id = `${listId}-${account.key}`;
                  return (
                    <li key={account.key}>
                      <label
                        htmlFor={id}
                        data-checked={checked || undefined}
                        className="flex cursor-pointer items-center gap-3.5 px-4 py-3 transition-colors duration-150 hover:bg-accent has-focus-visible:bg-accent"
                      >
                        <Checkbox
                          id={id}
                          checked={checked}
                          onCheckedChange={(s) => choice.toggle(account.key, s === true)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="text-body block truncate font-medium">
                            {account.label ?? account.id}
                          </span>
                          {account.label ? (
                            <span className="literal text-micro mt-1 block truncate text-muted-foreground">
                              <Figures value={account.id} />
                            </span>
                          ) : null}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          </li>
        );
      })}
    </ul>
  );
}

function ReachFigure({ choice, permissions }: { choice: AccountChoice; permissions?: number }) {
  const all = choice.scope === "workspace";
  const n = choice.chosen.length;
  return (
    <p className="flex min-w-0 items-baseline gap-1.5">
      <span className={cn("text-lede leading-none font-medium", !all && "num")}>
        {all ? "All" : n}
      </span>
      <span className="text-note text-muted-foreground">
        {all ? "selected accounts" : plural(n, "account")}
        {permissions === undefined ? null : (
          <>
            {" · "}
            <span className="num">{permissions}</span> {plural(permissions, "permission")}
          </>
        )}
      </span>
    </p>
  );
}

export function KeyBuilder({
  open,
  onOpenChange,
  accounts,
  labels,
  limits,
  busy,
  error,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: AccountGrant[];
  labels: AccountLabels;
  limits: DataLimits | null;
  busy: boolean;
  error: string;
  onCreate: (values: NewKey) => void;
}) {
  const formId = useId();
  const listId = useId();

  const [name, setName] = useState("");
  const choice = useAccountChoice(accounts, labels, { scope: "workspace", selected: [] });
  const [scopes, setScopes] = useState<Scope[]>(DEFAULT_SCOPES);
  const [expiry, setExpiry] = useState("");
  const [rate, setRate] = useState("");
  const [rows, setRows] = useState("");
  const [ips, setIps] = useState("");

  const [seen, setSeen] = useState<DataLimits | null>(null);
  if (limits && limits !== seen) {
    setSeen(limits);
    setRate(String(limits.requestsPerMinute));
    setRows(String(limits.rowsPerMonth));
  }

  const valid =
    name.trim().length > 0 &&
    scopes.length > 0 &&
    (choice.scope === "workspace" || choice.chosen.length > 0);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) choice.setQuery("");
      }}
    >
      <SheetContent side="right" className="gap-0 sm:max-w-2xl">
        <SheetHeader className="gap-1 px-5 py-5 pr-14 sm:px-7">
          <SheetTitle className="type-app-section truncate">New API key</SheetTitle>
          <SheetDescription className="text-note max-w-[62ch]">
            It reaches only the accounts and permissions you choose.
          </SheetDescription>
        </SheetHeader>

        <form
          id={formId}
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            onCreate({
              name,
              accountScope: choice.scope,
              accounts: choice.scope === "workspace" ? [] : choice.chosen,
              scopes,
              expiry,
              rate,
              rows,
              ips,
            });
          }}
        >
          <div className="shrink-0 border-b border-border px-5 py-5 sm:px-7">
            <FormField>
              <FieldLabel htmlFor="key-name" className="text-note">
                Name
              </FieldLabel>
              <Input
                id="key-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={100}
                placeholder="Looker Studio, nightly sync, my notebook…"
                className="text-body h-10"
              />
              <FieldDescription className="text-micro">
                Name it after the thing that will hold it.
              </FieldDescription>
            </FormField>

            <AccountFilter choice={choice} listId={listId} className="mt-3.5" />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 [scrollbar-gutter:stable] sm:px-7">
            <ScopeChoice choice={choice} />
            <AccountGroups choice={choice} listId={listId} />

            <h3 className="type-label mt-7 text-muted-foreground">Permissions</h3>
            <Panel flush className="mt-2.5">
              <ul className="divide-y divide-border">
                {SCOPES.map((scope) => {
                  const checked = scopes.includes(scope);
                  return (
                    <li key={scope}>
                      <label
                        htmlFor={`scope-${scope}`}
                        data-checked={checked || undefined}
                        className="flex cursor-pointer items-start gap-3.5 px-4 py-3 transition-colors duration-150 hover:bg-accent has-focus-visible:bg-accent"
                      >
                        <Checkbox
                          id={`scope-${scope}`}
                          className="mt-0.5"
                          checked={checked}
                          onCheckedChange={(s) =>
                            setScopes((v) =>
                              s === true ? [...v, scope] : v.filter((x) => x !== scope),
                            )
                          }
                        />
                        <span className="min-w-0 flex-1">
                          <span className="text-body block">{MEANING[scope]}</span>
                          <span className="literal text-micro mt-1 block truncate text-faint">
                            {scope}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </Panel>

            <Panel flush className="mt-3">
              <Collapsible>
                <CollapsibleTrigger className="group/adv text-body flex w-full items-center justify-between gap-3 rounded-[inherit] px-4 py-3 font-medium transition-colors duration-150 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                  Advanced
                  <span className="text-micro flex items-center gap-2 font-normal text-muted-foreground">
                    Expiry, rate, rows, IP addresses
                    <ChevronDownIcon
                      aria-hidden="true"
                      className="size-4 shrink-0 transition-transform duration-150 group-data-[state=open]/adv:rotate-180"
                    />
                  </span>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <FieldGroup className="gap-5 border-t border-border p-4">
                    <FormField>
                      <FieldLabel htmlFor="key-expiry" className="text-note">
                        Expires on
                      </FieldLabel>
                      <Input
                        id="key-expiry"
                        type="date"
                        value={expiry}
                        onChange={(e) => setExpiry(e.target.value)}
                        className="text-note"
                      />
                      <FieldDescription className="text-micro">
                        Left empty, it never expires.
                      </FieldDescription>
                    </FormField>

                    <div className="grid gap-5 sm:grid-cols-2">
                      <FormField>
                        <FieldLabel htmlFor="key-rate" className="text-note">
                          Requests per minute
                        </FieldLabel>
                        <Input
                          id="key-rate"
                          type="number"
                          min={1}
                          max={limits?.requestsPerMinute}
                          value={rate}
                          onChange={(e) => setRate(e.target.value)}
                          className="num text-note"
                        />
                        <FieldDescription className="text-micro">
                          Up to{" "}
                          <span className="num">
                            {limits?.requestsPerMinute?.toLocaleString("en-US")}
                          </span>{" "}
                          here.
                        </FieldDescription>
                      </FormField>

                      <FormField>
                        <FieldLabel htmlFor="key-rows" className="text-note">
                          Rows per month
                        </FieldLabel>
                        <Input
                          id="key-rows"
                          type="number"
                          min={1}
                          max={limits?.rowsPerMonth ?? undefined}
                          value={rows}
                          onChange={(e) => setRows(e.target.value)}
                          className="num text-note"
                        />
                        <FieldDescription className="text-micro">
                          Up to{" "}
                          <span className="num">{limits?.rowsPerMonth?.toLocaleString("en-US")}</span>{" "}
                          here.
                        </FieldDescription>
                      </FormField>
                    </div>

                    <FormField>
                      <FieldLabel htmlFor="key-ips" className="text-note">
                        Allowed IP addresses
                      </FieldLabel>
                      <Input
                        id="key-ips"
                        value={ips}
                        onChange={(e) => setIps(e.target.value)}
                        placeholder="203.0.113.7, 198.51.100.0/24"
                        className="literal text-note"
                      />
                      <FieldDescription className="text-micro">
                        Comma-separated. Left empty, it works from anywhere.
                      </FieldDescription>
                    </FormField>
                  </FieldGroup>
                </CollapsibleContent>
              </Collapsible>
            </Panel>
          </div>
        </form>

        <SheetFooter className="gap-3 px-5 py-4 sm:px-7">
          {error ? <p className="text-note text-destructive">{error}</p> : null}

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <ReachFigure choice={choice} permissions={scopes.length} />

            <div className="ml-auto flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form={formId}
                variant={valid ? "brand" : "outline"}
                size="sm"
                disabled={busy || !valid}
              >
                {busy ? <Spinner /> : null}
                Create key
              </Button>
            </div>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export function KeyAccessSheet({
  open,
  onOpenChange,
  record,
  accounts,
  labels,
  busy,
  error,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: KeyRecord;
  accounts: AccountGrant[];
  labels: AccountLabels;
  busy: boolean;
  error: string;
  onSave: (values: KeyAccess) => void;
}) {
  const listId = useId();
  const [initial] = useState(() => {
    const scope: KeyAccountScope = record.account_scope ?? "listed";
    const live = new Set(accounts.map(grantKey));
    return {
      scope,
      selected:
        scope === "workspace"
          ? []
          : (record.accounts ?? []).map(grantKey).filter((k) => live.has(k)),
    };
  });
  const choice = useAccountChoice(accounts, labels, initial);

  const next: KeyAccess = { accountScope: choice.scope, accounts: choice.chosen };
  const chosenKeys = choice.chosen.map(grantKey).sort().join("\n");
  const changed =
    choice.scope !== initial.scope ||
    (choice.scope === "listed" && chosenKeys !== [...initial.selected].sort().join("\n"));
  const valid = choice.scope === "workspace" || choice.chosen.length > 0;
  const removed = removedAccounts(
    { accountScope: initial.scope, accounts: record.accounts ?? [] },
    next,
    accounts,
  ).length;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 sm:max-w-2xl">
        <SheetHeader
          className={cn(
            "gap-1 px-5 py-5 pr-14 sm:px-7",
            choice.scope === "listed" && choice.total > 10 && "border-b border-border",
          )}
        >
          <SheetTitle className="type-app-section truncate">
            Accounts for {"“"}
            {record.name}
            {"”"}
          </SheetTitle>
          <SheetDescription className="text-note max-w-[62ch]">
            The secret does not change. The new access applies from the next request.
          </SheetDescription>
          <AccountFilter choice={choice} listId={listId} className="mt-3.5" />
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 [scrollbar-gutter:stable] sm:px-7">
          <ScopeChoice choice={choice} />
          <AccountGroups choice={choice} listId={listId} />
        </div>

        <SheetFooter className="gap-3 px-5 py-4 sm:px-7">
          {error ? <p className="text-note text-destructive">{error}</p> : null}
          {changed && removed > 0 ? (
            <p className="text-note text-foreground">
              Exports and calls on <span className="num">{removed}</span> removed{" "}
              {plural(removed, "account")} will stop.
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <ReachFigure choice={choice} />
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant={valid && changed ? "brand" : "outline"}
                size="sm"
                disabled={busy || !valid || !changed}
                onClick={() => onSave(next)}
              >
                {busy ? <Spinner /> : null}
                Save
              </Button>
            </div>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
