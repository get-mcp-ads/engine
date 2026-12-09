"use client";

import { ChevronDownIcon, SearchIcon, SearchXIcon, XIcon } from "lucide-react";
import {
  useActionState,
  useCallback,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";
import { Empty, Panel } from "@/components/app/shell";
import { StatusDot } from "@/components/app/status";
import { Figures } from "@/components/figures";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import {
  accountTree,
  filterTree,
  groupTally,
  type AccountGroup,
} from "@/lib/account-tree";
import type { AvailableAccount } from "@/lib/platform-accounts";
import { saveSelection } from "@/app/dashboard/actions";

export function AccountPicker({
  platform,
  available,
  selected,
  workspace,
  workspaceName,
  elsewhere,
  detail,
}: {
  platform: string;
  available: AvailableAccount[];
  selected: string[];
  workspace?: string;
  workspaceName?: string;
  elsewhere?: Record<string, string[]>;
  detail?: ReactNode;
}) {
  const listId = useId();
  const formId = useId();
  const preserveSelection = useCallback((form: HTMLFormElement | null) => {
    if (!form) return;
    const preventReset = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    form.addEventListener("reset", preventReset, true);
    return () => form.removeEventListener("reset", preventReset, true);
  }, []);
  const itemsLabel = platform === "adjust" || platform === "appsflyer" ? "applications" : "accounts";
  const [chosen, setChosen] = useState<string[]>(
    platform === "rtb_house" && !selected.length && available.length === 1
      ? [available[0].id]
      : selected,
  );
  const [query, setQuery] = useState("");

  const tree = useMemo(
    () => accountTree(available, selected),
    [available, selected],
  );
  const shown = useMemo(() => filterTree(tree, query), [tree, query]);

  const [opened, setOpened] = useState<Set<string>>(() => {
    const set = new Set<string>();
    for (const group of tree.groups) {
      const only = tree.groups.length === 1 && tree.loose.length === 0;
      if (only || group.accounts.some((a) => selected.includes(a.id)))
        set.add(group.manager.id);
    }
    return set;
  });

  const filtering = query.trim().length > 0;
  const isOpen = (id: string) => filtering || opened.has(id);

  const diff = useMemo(() => {
    const before = new Set(selected);
    const after = new Set(chosen);
    return {
      added: chosen.filter((id) => !before.has(id)),
      removed: selected.filter((id) => !after.has(id)),
    };
  }, [chosen, selected]);
  const dirty = diff.added.length > 0 || diff.removed.length > 0;

  const [state, formAction, saving] = useActionState(saveSelection, null);
  const refused = state && !state.ok && "error" in state ? state : null;
  const refusal = refused?.error ?? null;
  const saved = state?.ok === true && !dirty;

  if (available.length === 0) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto bg-background px-5 py-6 sm:px-7">
        <Panel className="p-0">
          <Empty
            icon={<SearchXIcon />}
            title="This login reaches no account"
          >
            The token is stored, but the platform returned nothing it can read.
            Reconnect with an account that has access and the list will appear
            here.
          </Empty>
        </Panel>
        {detail}
      </div>
    );
  }

  const labelOf = (id: string) =>
    available.find((a) => a.id === id)?.label ?? id;
  const total = tree.selectable.length;

  const toggle = (id: string, on: boolean) =>
    setChosen((prev) =>
      on ? [...new Set([...prev, id])] : prev.filter((x) => x !== id),
    );

  const toggleMany = (ids: string[], on: boolean) =>
    setChosen((prev) =>
      on
        ? [...new Set([...prev, ...ids])]
        : prev.filter((x) => !ids.includes(x)),
    );

  const rendered = new Set([
    ...shown.groups
      .filter((g) => isOpen(g.manager.id))
      .flatMap((g) => g.accounts.map((a) => a.id)),
    ...shown.loose.map((a) => a.id),
  ]);
  const carried = chosen.filter((id) => !rendered.has(id));

  const flat = tree.groups.length === 0;
  const allLooseChosen =
    shown.loose.length > 0 && shown.loose.every((a) => chosen.includes(a.id));
  const nothingMatches = shown.groups.length === 0 && shown.loose.length === 0;

  return (
    <form
      id={formId}
      ref={preserveSelection}
      action={formAction}
      className="flex min-h-0 flex-1 flex-col"
    >
      <input type="hidden" name="platform" value={platform} />
      {workspace ? <input type="hidden" name="workspace" value={workspace} /> : null}

      <div className="shrink-0 border-b border-border px-5 py-4 sm:px-7">
        {total > 10 ? (
          <InputGroup className="h-10">
            <InputGroupAddon>
              <SearchIcon className="size-4" />
            </InputGroupAddon>
            <InputGroupInput
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
              placeholder={`Search ${total} ${itemsLabel} by name or ID`}
              aria-label={`Filter ${itemsLabel}`}
              aria-controls={listId}
              className="text-note"
            />
            {query ? (
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  type="button"
                  size="icon-xs"
                  onClick={() => setQuery("")}
                  aria-label="Clear the filter"
                >
                  <XIcon />
                </InputGroupButton>
              </InputGroupAddon>
            ) : null}
          </InputGroup>
        ) : null}

        <div
          className={`flex items-center justify-between gap-3 ${total > 10 ? "mt-3.5" : ""}`}
        >
          <p className="flex items-baseline gap-1.5">
            <span className="num text-lede leading-none font-semibold">
              {chosen.length}
            </span>
            <span className="text-note text-muted-foreground">
              of <span className="num">{total}</span> exposed
            </span>
          </p>
          {flat ? (
            <Button
              type="button"
              variant="link"
              className="text-note text-muted-foreground hover:text-foreground"
              onClick={() =>
                toggleMany(
                  shown.loose.map((a) => a.id),
                  !allLooseChosen,
                )
              }
            >
              {allLooseChosen
                ? filtering
                  ? "Clear shown"
                  : "Clear all"
                : filtering
                  ? "Select shown"
                  : "Select all"}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto bg-background px-5 py-5 [scrollbar-gutter:stable] sm:px-7">
        <ul
          id={listId}
          className="space-y-3"
          aria-label={platform === "adjust" ? "Adjust applications this gateway may read" : platform === "appsflyer" ? "AppsFlyer applications this gateway may read" : "Ad accounts this gateway may read"}
        >
          {shown.groups.map((group) => (
            <Group
              key={group.manager.id}
              group={group}
              platform={platform}
              chosen={chosen}
              elsewhere={elsewhere}
              open={isOpen(group.manager.id)}
              locked={filtering}
              onToggleOpen={() =>
                setOpened((prev) => {
                  const next = new Set(prev);
                  if (next.has(group.manager.id)) next.delete(group.manager.id);
                  else next.add(group.manager.id);
                  return next;
                })
              }
              onToggle={toggle}
              onToggleAll={(on) =>
                toggleMany(
                  group.accounts.map((a) => a.id),
                  on,
                )
              }
            />
          ))}

          {shown.loose.length > 0 ? (
            <li>
              <Panel flush>
                {shown.groups.length > 0 ? (
                  <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border bg-raise py-2.5 pr-4 pl-4.5">
                    <span className="type-label text-muted-foreground">
                      Not under a manager
                    </span>
                    <Badge variant="soft" className="h-6 px-2.5">
                      <span className="num">{shown.loose.length}</span>
                    </Badge>
                  </div>
                ) : null}
                <ul className="divide-y divide-border">
                  {shown.loose.map((account) => (
                    <li key={account.id}>
                      <AccountRow
                        account={account}
                        platform={platform}
                        checked={chosen.includes(account.id)}
                        elsewhere={elsewhere?.[account.id]}
                        onToggle={toggle}
                      />
                    </li>
                  ))}
                </ul>
              </Panel>
            </li>
          ) : null}

          {nothingMatches ? (
            <li>
              <Panel className="p-0">
                <Empty icon={<SearchXIcon />} title="Nothing matches that search">
                  Try part of a client name, or part of an account identifier.
                </Empty>
              </Panel>
            </li>
          ) : null}
        </ul>

        {carried.map((id) => (
          <input key={id} type="hidden" name="account" value={id} />
        ))}

        {detail}
      </div>

      <div className="shrink-0 border-t border-border px-5 py-4 sm:px-7">
        {diff.removed.length > 0 ? (
          <p className="text-note mb-3 flex items-start gap-2.5 rounded-lg border border-border bg-well px-3.5 py-3 text-muted-foreground">
            <StatusDot state="off" className="mt-[0.4em] shrink-0 text-foreground" />
            <span>
              {workspaceName
                ? `Revoking removes access in ${workspaceName} on the next call:`
                : "Revoking removes access on the next call:"}{" "}
              <span className="text-foreground">
                {diff.removed.slice(0, 3).map(labelOf).join(", ")}
              </span>
              {diff.removed.length > 3
                ? ` and ${diff.removed.length - 3} more`
                : ""}
              .
              {diff.removed.some((id) => (elsewhere?.[id]?.length ?? 0) > 0)
                ? " Other workspaces keep their access."
                : null}
            </span>
          </p>
        ) : null}

        {refusal ? (
          <p
            role="alert"
            className="text-note mb-3 flex items-start gap-2.5 rounded-lg border border-border-strong px-3.5 py-3 text-foreground"
          >
            <StatusDot state="off" className="mt-[0.4em] shrink-0" />
            <span>
              {refusal}
            </span>
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-4">
          <p
            aria-live="polite"
            className="min-w-0 text-note text-muted-foreground"
          >
            {dirty ? (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {diff.added.length > 0 ? (
                  <Badge variant="outline">
                    <span className="num">+{diff.added.length}</span>
                    <span>to expose</span>
                  </Badge>
                ) : null}
                {diff.removed.length > 0 ? (
                  <Badge variant="outline">
                    <span className="num">−{diff.removed.length}</span>
                    <span>to revoke</span>
                  </Badge>
                ) : null}
              </span>
            ) : saved ? (
              <span className="flex items-center gap-2 text-foreground">
                <StatusDot state="on" className="shrink-0" />
                Saved
              </span>
            ) : (
              "No pending change"
            )}
          </p>

          <div className="flex shrink-0 items-center gap-2">
            {dirty ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => setChosen(selected)}
              >
                Reset
              </Button>
            ) : null}
            <SaveButton dirty={dirty} />
          </div>
        </div>
      </div>

    </form>
  );
}

function Group({
  group,
  platform,
  chosen,
  elsewhere,
  open,
  locked,
  onToggleOpen,
  onToggle,
  onToggleAll,
}: {
  group: AccountGroup;
  platform: string;
  chosen: string[];
  elsewhere?: Record<string, string[]>;
  open: boolean;
  locked: boolean;
  onToggleOpen: () => void;
  onToggle: (id: string, on: boolean) => void;
  onToggleAll: (on: boolean) => void;
}) {
  const panelId = useId();
  const { on, total } = groupTally(group, chosen);

  return (
    <li>
      <Panel flush>
        <div className="flex min-h-16 items-center gap-3.5 bg-raise py-2.5 pr-4 pl-4.5">
          {total > 1 ? (
            <Checkbox
              checked={on === total ? true : on === 0 ? false : "indeterminate"}
              onCheckedChange={(state) => onToggleAll(state === true)}
              aria-label={`Expose all ${total} accounts under ${group.manager.label}`}
            />
          ) : (
            <span className="size-4 shrink-0" />
          )}

          <button
            type="button"
            onClick={onToggleOpen}
            disabled={locked}
            aria-expanded={open}
            aria-controls={panelId}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-sm text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-raise focus-visible:outline-none disabled:cursor-default"
          >
            <span className="min-w-0 flex-1">
              <span className="text-body block truncate font-semibold">
                {group.manager.label}
              </span>
              <span className="literal text-note mt-0.5 block truncate text-faint">
                <Figures value={group.manager.detail ?? group.manager.id} />
              </span>
            </span>

            <Badge variant="soft" className="h-6 shrink-0 gap-0 px-2.5">
              <span
                className={`num ${on > 0 ? "font-semibold text-foreground" : ""}`}
              >
                {on}
              </span>
              <span className="num text-faint">/{total}</span>
            </Badge>

            <ChevronDownIcon
              aria-hidden="true"
              className={`size-4 shrink-0 text-faint transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
            />
          </button>
        </div>

        {open ? (
          <ul
            id={panelId}
            className="divide-y divide-border border-t border-border"
          >
            {group.accounts.map((account) => (
              <li key={account.id}>
                <AccountRow
                  account={account}
                  platform={platform}
                  checked={chosen.includes(account.id)}
                  elsewhere={elsewhere?.[account.id]}
                  onToggle={onToggle}
                />
              </li>
            ))}
          </ul>
        ) : null}
      </Panel>
    </li>
  );
}

function AccountRow({
  account,
  platform,
  checked,
  elsewhere,
  onToggle,
}: {
  account: AvailableAccount;
  platform: string;
  checked: boolean;
  elsewhere?: string[];
  onToggle: (id: string, on: boolean) => void;
}) {
  const id = `${platform}-${account.id}`;

  const unlisted =
    account.manager === false ? undefined : account.childrenUnavailable;

  const identifier =
    account.detail === account.label ? undefined : account.detail;

  return (
    <div>
      <label
        htmlFor={id}
        data-checked={checked || undefined}
        className="flex min-h-16 cursor-pointer items-center gap-3.5 py-3 pr-4 pl-4.5 transition-colors duration-150 hover:bg-accent has-focus-visible:bg-accent"
      >
        <Checkbox
          id={id}
          name="account"
          value={account.id}
          checked={checked}
          onCheckedChange={(state) => onToggle(account.id, state === true)}
        />
        <span className="min-w-0 flex-1">
          <span className="text-body block truncate font-medium">
            {account.label}
          </span>
          {identifier || elsewhere?.length ? (
            <span className="text-note mt-0.5 flex min-w-0 gap-2">
              {identifier ? (
                <span className="literal max-w-full shrink-0 truncate text-faint">
                  <Figures value={identifier} />
                </span>
              ) : null}
              {elsewhere?.length ? (
                <span title={`Also in ${elsewhere.join(", ")}`} className="min-w-0 truncate text-muted-foreground">
                  {alsoIn(elsewhere)}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
        {account.currency ? (
          <Badge variant="outline" className="shrink-0 text-muted-foreground">
            {account.currency}
          </Badge>
        ) : null}
      </label>

      {unlisted ? (
        <ChildrenUnavailable name={account.label} reason={unlisted} />
      ) : null}
    </div>
  );
}

export function alsoIn(names: string[]): string {
  if (names.length <= 1) return `Also in ${names[0] ?? ""}`;
  if (names.length === 2) return `Also in ${names[0]} and ${names[1]}`;
  return `Also in ${names[0]} and ${names.length - 1} more`;
}

function ChildrenUnavailable({
  name,
  reason,
}: {
  name: string;
  reason: string;
}) {
  return (
    <details className="group border-t border-border bg-well">
      <summary className="text-micro flex cursor-pointer list-none items-start gap-2.5 py-2.5 pr-4 pl-4.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        <StatusDot state="off" className="mt-[0.4em] shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="sr-only">{name}: </span>
          Works on its own. What sits under it could not be listed.{" "}
          <span className="whitespace-nowrap text-foreground">
            Why
            <span
              aria-hidden="true"
              className="ml-1 inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none"
            >
              ›
            </span>
          </span>
        </span>
      </summary>

      <div className="border-t border-border py-3 pr-4 pl-4.5">
        <p className="text-micro text-muted-foreground">
          Almost always a permission: the connected login is not a user on the
          manager account, or the developer token is still on restricted access.
          Here is what the platform answered.
        </p>
        <code className="literal text-micro mt-2.5 block rounded-lg border border-border bg-background px-3 py-2.5 wrap-anywhere text-foreground">
          {reason}
        </code>
      </div>
    </details>
  );
}

function SaveButton({ dirty }: { dirty: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant={dirty ? "brand" : "outline"}
      disabled={!dirty || pending}
    >
      {pending ? <Spinner className="size-3.5" /> : null}
      {pending ? "Saving" : "Save"}
    </Button>
  );
}
