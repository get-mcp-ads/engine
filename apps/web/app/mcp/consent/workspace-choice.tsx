"use client";

import { useId, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export type ConsentWorkspace = {
  id: string;
  name: string;
  permission: "read" | "write";
  accounts: { platform: string; name: string; id: string }[];
};

type Scope = "all" | "selected";

const noSubscription = () => () => {};

export function WorkspaceChoice({
  workspaces,
  initialId,
  orgName,
  member,
}: {
  workspaces: ConsentWorkspace[];
  initialId: string;
  orgName: string;
  member: boolean;
}) {
  const name = useId();
  const [scope, setScope] = useState<Scope>("all");
  const [selected, setSelected] = useState(() =>
    workspaces.some((w) => w.id === initialId) ? [initialId] : [],
  );
  const interactive = useSyncExternalStore(noSubscription, () => true, () => false);

  const single = workspaces.length === 1;
  const accounts = workspaces.reduce((n, w) => n + w.accounts.length, 0);
  const everyone = selected.length === workspaces.length;

  const options: { value: Scope; title: string; note: string }[] = [
    {
      value: "all",
      title: "All workspaces, current and future",
      note: member
        ? `Every workspace you have access to in ${orgName}, including the ones you are added to later.`
        : `Every workspace in ${orgName}, including the ones created later.`,
    },
    {
      value: "selected",
      title: single ? `${workspaces[0]?.name} only` : "Selected workspaces only",
      note: single
        ? "Workspaces created later are left out."
        : "Only the workspaces you check. Workspaces created later are left out.",
    },
  ];

  return (
    <fieldset className="group/scope min-w-0">
      <legend className="type-label text-muted-foreground">Workspaces it can reach</legend>

      <ul className="mt-3 divide-y divide-border overflow-hidden rounded-lg bg-well">
        {options.map((option) => {
          const id = `${name}-${option.value}`;
          return (
            <li key={option.value}>
              <label
                htmlFor={id}
                className="flex cursor-pointer items-start gap-3.5 px-4 py-3.5 transition-colors duration-150 hover:bg-accent has-focus-visible:bg-accent"
              >
                <input
                  id={id}
                  type="radio"
                  name="workspace_scope"
                  value={option.value}
                  form="mcp-consent"
                  checked={scope === option.value}
                  onChange={() => setScope(option.value)}
                  className="mt-0.5 size-4 shrink-0"
                />
                <span className="min-w-0 flex-1">
                  <span className="text-body block font-medium">{option.title}</span>
                  <span className="text-note mt-1 block text-pretty text-muted-foreground">
                    {option.note}
                  </span>
                </span>
                {option.value === "all" ? (
                  <Badge variant="soft" className="mt-0.5 shrink-0">
                    <span className="num">{workspaces.length}</span>
                    now
                  </Badge>
                ) : null}
              </label>
            </li>
          );
        })}
      </ul>

      {single ? null : (
        <div className="mt-5 group-has-[input[value=all]:checked]/scope:hidden">
          <div className="flex min-h-8 items-center justify-between gap-4">
            <p aria-live="polite" className="text-note">
              {selected.length ? (
                <span className="text-faint">
                  <span className="num text-foreground">{selected.length}</span> of{" "}
                  <span className="num">{workspaces.length}</span> selected
                </span>
              ) : (
                <span className="text-foreground">Select at least one workspace.</span>
              )}
            </p>
            {interactive ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-mr-3 shrink-0"
                onClick={() => setSelected(everyone ? [] : workspaces.map((w) => w.id))}
              >
                {everyone ? "Clear" : "Select all"}
              </Button>
            ) : null}
          </div>

          <div className="mt-2 space-y-2">
            {workspaces.map((w, index) => (
              <div
                key={w.id}
                className="rounded-lg border border-transparent bg-well p-4 transition-colors has-checked:border-border-rule"
              >
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    name="workspace_ids"
                    value={w.id}
                    form="mcp-consent"
                    required={scope === "selected" && selected.length === 0 && index === 0}
                    checked={selected.includes(w.id)}
                    onChange={(e) =>
                      setSelected((ids) =>
                        e.target.checked ? [...ids, w.id] : ids.filter((id) => id !== w.id),
                      )
                    }
                    className="mt-0.5 size-4 shrink-0 cursor-pointer accent-brand"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="text-body block font-medium">{w.name}</span>
                    <span className="text-note text-faint">
                      {w.accounts.length} selected {w.accounts.length === 1 ? "account" : "accounts"} ·{" "}
                      {w.permission === "write" ? "Read + Write" : "Read only"}
                    </span>
                  </span>
                </label>
                <ul className="ml-7 mt-3 space-y-2 text-note">
                  {w.accounts.map((a) => (
                    <li key={`${a.platform}:${a.id}`}>
                      <span>{a.name}</span>
                      <span className="literal ml-2 break-all text-faint">
                        {a.platform} · {a.id}
                      </span>
                    </li>
                  ))}
                  {!w.accounts.length && (
                    <li className="text-faint">
                      No account selected yet. Accounts enabled here later will become available.
                    </li>
                  )}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {single ? null : (
        <p className="text-micro mt-4 text-pretty text-faint">
          {accounts} {accounts === 1 ? "account" : "accounts"} across {workspaces.length} workspaces
          today. When a request could mean more than one client, the assistant asks which one.
        </p>
      )}
    </fieldset>
  );
}
