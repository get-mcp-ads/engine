"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowRightIcon,
  ArrowRightLeftIcon,
  FolderIcon,
  PlugIcon,
} from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { FeatureLock } from "@/components/app/feature-lock";
import { Empty } from "@/components/app/shell";
import { StatusDot } from "@/components/app/status";
import { Figures } from "@/components/figures";
import { heldSource } from "@/lib/unlisted-sources";
import {
  AccountIdentity,
  SearchField,
  useWorkspaceMutation,
} from "./workspace-parts";
import {
  accountKey,
  accountName,
  type ManagedWorkspace,
  type WorkspaceAccount,
} from "./model";

export function WorkspaceDetailsDialog({
  workspace,
  mode,
  accountCount,
  onClose,
}: {
  workspace: ManagedWorkspace;
  mode: "rename" | "archive";
  accountCount: number;
  onClose: () => void;
}) {
  const [name, setName] = useState(workspace.name);
  const mutation = useWorkspaceMutation();
  const rename = mode === "rename";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.pending) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {rename ? "Rename workspace" : `Archive ${workspace.name}?`}
          </DialogTitle>
          <DialogDescription>
            {rename
              ? "Use a client or brand name your team will recognize."
              : accountCount > 0
                ? "Move all accounts to another workspace first. You can then archive this workspace."
                : "This workspace will be hidden. Its syncs, jobs and connections will stop working."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            void mutation.run(
              {
                action: mode,
                workspaceId: workspace.id,
                ...(rename ? { name: name.trim() } : {}),
              },
              rename ? "Workspace renamed." : "Workspace archived.",
              onClose,
            );
          }}
        >
          {rename ? (
            <div className="space-y-2">
              <Label htmlFor="workspace-name">Workspace name</Label>
              <Input
                id="workspace-name"
                name="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                required
                disabled={mutation.pending}
              />
            </div>
          ) : null}
          {mutation.error ? (
            <p role="alert" className="text-note flex items-start gap-2 text-destructive">
              <StatusDot state="off" className="mt-[0.4em]" />
              {mutation.error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={mutation.pending}
              onClick={onClose}
            >
              {!rename && accountCount > 0 ? "Got it" : "Cancel"}
            </Button>
            {rename || accountCount === 0 ? (
              <Button
                type="submit"
                variant={rename ? "brand" : "destructive"}
                disabled={
                  mutation.pending ||
                  (rename && (!name.trim() || name.trim() === workspace.name))
                }
              >
                {mutation.pending ? <Spinner /> : null}
                {rename ? "Save name" : "Archive workspace"}
              </Button>
            ) : null}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AccountMoveSheet({
  mode,
  accounts,
  workspace,
  workspaces,
  enterprise,
  owner,
  onClose,
  onMoved,
}: {
  mode: "add" | "move";
  accounts: WorkspaceAccount[];
  workspace: ManagedWorkspace;
  workspaces: ManagedWorkspace[];
  enterprise: boolean;
  owner: boolean;
  onClose: () => void;
  onMoved: (accounts: WorkspaceAccount[], targetId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(
    new Set<string>(mode === "move" ? accounts.map(accountKey) : []),
  );
  const [target, setTarget] = useState(mode === "add" ? workspace.id : "");
  const mutation = useWorkspaceMutation();
  const destinations = workspaces.filter(
    (w) => w.id !== workspace.id && (enterprise || w.is_default),
  );
  const selected = accounts.filter((a) => chosen.has(accountKey(a)));
  const targetName = workspaces.find((w) => w.id === target)?.name;
  const visible = accounts.filter((a) =>
    `${accountName(a)} ${a.account_id} ${heldSource(a.platform)?.name ?? a.platform} ${workspaces.find((w) => w.id === a.workspace_id)?.name ?? ""}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const canMove =
    selected.length > 0 &&
    !!target &&
    (mode === "add" || destinations.length > 0);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !mutation.pending) onClose();
      }}
    >
      <SheetContent className="gap-0 sm:max-w-lg">
        <SheetHeader className="pr-12">
          <SheetTitle className="type-app-section">
            {mode === "add" ? "Add accounts" : "Move account"}
          </SheetTitle>
          <SheetDescription>
            {mode === "add"
              ? `Choose connected accounts to move into ${workspace.name}.`
              : "Choose which workspace should have access to this account."}
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {mode === "move" ? (
            <div className="space-y-6 p-5">
              {accounts.map((a) => (
                <AccountIdentity key={accountKey(a)} account={a} />
              ))}
              {destinations.length ? (
                <div className="space-y-2">
                  <Label htmlFor="move-workspace">Move to</Label>
                  <Select
                    value={target}
                    onValueChange={setTarget}
                    disabled={mutation.pending}
                  >
                    <SelectTrigger id="move-workspace" className="w-full">
                      <SelectValue placeholder="Choose a workspace" />
                    </SelectTrigger>
                    <SelectContent>
                      {destinations.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          {w.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <Empty
                  icon={<FolderIcon />}
                  title={
                    enterprise
                      ? "Create another workspace first"
                      : "Multiple workspaces on Enterprise"
                  }
                  action={
                    !enterprise ? (
                      <FeatureLock
                        feature="Multiple workspaces"
                        owner={owner}
                      />
                    ) : undefined
                  }
                >
                  {enterprise
                    ? "Give your next client a workspace, then move this account there."
                    : "Keep each client's accounts and team access separate."}
                </Empty>
              )}
            </div>
          ) : accounts.length ? (
            <>
              <div className="sticky top-0 z-10 border-b border-border bg-card px-5 py-4">
                <SearchField
                  label="Search accounts or workspaces"
                  value={query}
                  onChange={setQuery}
                />
              </div>
              <ul
                className="divide-y divide-border"
                aria-label="Accounts to add"
              >
                {visible.map((a) => {
                  const key = accountKey(a);
                  return (
                    <li key={key}>
                      <label className="flex cursor-pointer items-start gap-3.5 px-5 py-3.5 transition-colors duration-150 hover:bg-accent">
                        <Checkbox
                          className="mt-2 border-border-strong"
                          aria-label={`Add ${accountName(a)}`}
                          checked={chosen.has(key)}
                          disabled={
                            mutation.pending ||
                            (!chosen.has(key) && chosen.size >= 100)
                          }
                          onCheckedChange={(checked) =>
                            setChosen((previous) => {
                              const next = new Set(previous);
                              if (checked) next.add(key);
                              else next.delete(key);
                              return next;
                            })
                          }
                        />
                        <div className="min-w-0 flex-1">
                          <AccountIdentity account={a} />
                          <p className="text-note mt-1.5 pl-11.5 text-faint">
                            In{" "}
                            {workspaces.find((w) => w.id === a.workspace_id)
                              ?.name ?? "another workspace"}
                          </p>
                        </div>
                      </label>
                    </li>
                  );
                })}
              </ul>
              {!visible.length ? (
                <Empty
                  title="No matching accounts"
                  action={
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setQuery("")}
                    >
                      Clear search
                    </Button>
                  }
                >
                  Try another name, platform or workspace.
                </Empty>
              ) : null}
            </>
          ) : (
            <Empty
              className="py-12 md:py-12"
              icon={<PlugIcon />}
              title="No other accounts to add"
              action={
                <Button asChild size="sm" variant="outline">
                  <Link href="/dashboard/sources">
                    Go to Sources
                    <ArrowRightIcon />
                  </Link>
                </Button>
              }
            >
              Connect a source or select more accounts in Sources. New
              accounts are added to your default workspace.
            </Empty>
          )}
        </div>
        <SheetFooter className="gap-4">
          {selected.length > 0 && target ? (
            <div className="text-note space-y-1">
              <p className="font-medium">
                <Figures value={String(selected.length)} />{" "}
                {selected.length === 1 ? "account" : "accounts"} to {targetName}
              </p>
              <p className="text-micro text-muted-foreground">
                These accounts will leave their current workspace. Its members
                and connections will lose access, and affected exports will
                stop. Ads keep running.
              </p>
            </div>
          ) : null}
          {mutation.error ? (
            <p role="alert" className="text-note flex items-start gap-2 text-destructive">
              <StatusDot state="off" className="mt-[0.4em]" />
              {mutation.error}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="outline"
              disabled={mutation.pending}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              variant="brand"
              disabled={!canMove || mutation.pending}
              onClick={() =>
                void mutation.run(
                  {
                    action: "move_accounts",
                    workspaceId: target,
                    accounts: JSON.stringify(
                      selected.map(
                        ({ platform, account_id, workspace_id }) => ({
                          platform,
                          account_id,
                          workspace_id,
                        }),
                      ),
                    ),
                  },
                  `${selected.length === 1 ? "Account" : "Accounts"} moved to ${targetName}.`,
                  () => onMoved(selected, target),
                )
              }
            >
              {mutation.pending ? <Spinner /> : <ArrowRightLeftIcon />}
              {mode === "add"
                ? `Move ${selected.length || ""} ${selected.length === 1 ? "account" : "accounts"}`
                : "Move account"}
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
