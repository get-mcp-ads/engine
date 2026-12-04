"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArchiveIcon,
  ArrowRightIcon,
  ArrowRightLeftIcon,
  FolderIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  ShieldCheckIcon,
  UsersIcon,
} from "lucide-react";
import { Empty, Page, PageHeader, Panel } from "@/components/app/shell";
import { StatusDot } from "@/components/app/status";
import { MarkBars } from "@/components/brand/mark";
import {
  WorkspaceCreateDialog,
  WorkspaceCreateLabel,
} from "@/components/app/workspace-create-dialog";
import { FeatureLock } from "@/components/app/feature-lock";
import { Figures } from "@/components/figures";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Spinner } from "@/components/ui/spinner";
import { heldSource } from "@/lib/unlisted-sources";
import { cn } from "@/lib/utils";
import {
  AccountIdentity,
  SearchField,
  useWorkspaceMutation,
} from "./workspace-parts";
import { AccountMoveSheet, WorkspaceDetailsDialog } from "./workspace-dialogs";
import {
  accountKey,
  accountName,
  personName,
  type WorkspaceAccount,
  type WorkspaceManagerProps,
  type WorkspacePerson,
} from "./model";

function PermissionControl({
  person,
  workspaceId,
  permission,
  team,
  owner,
  onSaved,
}: {
  person: WorkspacePerson;
  workspaceId: string;
  permission: string;
  team: boolean;
  owner: boolean;
  onSaved: (permission: "none" | "read" | "write") => void;
}) {
  const mutation = useWorkspaceMutation();
  if (person.role !== "member")
    return (
      <span className="text-note inline-flex items-center gap-2 text-muted-foreground">
        <ShieldCheckIcon aria-hidden="true" className="size-3.5 text-faint" />
        Full access
      </span>
    );
  if (!team)
    return <FeatureLock feature="Member access" plan="Team" owner={owner} />;
  return (
    <div className="w-full sm:w-44">
      <Select
        value={permission}
        disabled={mutation.pending}
        onValueChange={(value) => {
          const next = value as "none" | "read" | "write";
          void mutation.run(
            {
              action: "grant",
              workspaceId,
              userId: person.user_id,
              permission: next,
            },
            `Access updated for ${personName(person)}.`,
            () => onSaved(next),
          );
        }}
      >
        <SelectTrigger
          aria-label={`Access for ${personName(person)}`}
          className="text-note w-full"
        >
          {mutation.pending ? <Spinner /> : null}
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">No access</SelectItem>
          <SelectItem value="read">Read only</SelectItem>
          <SelectItem value="write">Read + Write</SelectItem>
        </SelectContent>
      </Select>
      {mutation.error ? (
        <p role="alert" className="text-micro mt-2 flex items-start gap-2 text-destructive">
          <StatusDot state="off" className="mt-[0.35em]" />
          {mutation.error}
        </p>
      ) : null}
    </div>
  );
}

export function WorkspaceManager(props: WorkspaceManagerProps) {
  const { workspaces, role, enterprise, team, limit, userId } = props;
  const manage = role !== "member";
  const [selectedId, setSelectedId] = useState(props.activeId);
  const [accounts, setAccounts] = useState(props.accounts);
  const [grants, setGrants] = useState(props.grants);
  const [search, setSearch] = useState("");
  const [peopleSearch, setPeopleSearch] = useState("");
  const [details, setDetails] = useState<"rename" | "archive" | null>(null);
  const [move, setMove] = useState<{
    mode: "add" | "move";
    accounts: WorkspaceAccount[];
  } | null>(null);
  const mutation = useWorkspaceMutation();
  const [previousProps, setPreviousProps] = useState(props);
  if (previousProps !== props) {
    setPreviousProps(props);
    if (previousProps.activeId !== props.activeId)
      setSelectedId(props.activeId);
    if (previousProps.accounts !== props.accounts) setAccounts(props.accounts);
    if (previousProps.grants !== props.grants) setGrants(props.grants);
  }
  const selected = workspaces.find((w) => w.id === selectedId) ?? workspaces[0];
  const currentAccounts = accounts.filter(
    (a) => a.workspace_id === selected?.id,
  );
  const candidates = accounts.filter((a) => a.workspace_id !== selected?.id);
  const active = selected?.id === props.activeId;
  const unlocked = selected?.is_default || enterprise;
  const memberPermission = (user: string) =>
    grants.find((g) => g.workspace_id === selected?.id && g.user_id === user)
      ?.permission ?? "none";
  const accessCount = props.people.filter(
    (p) =>
      p.role !== "member" || (team && memberPermission(p.user_id) !== "none"),
  ).length;
  const query = search.trim().toLowerCase();
  const filteredAccounts = currentAccounts.filter((a) =>
    `${accountName(a)} ${a.account_id} ${heldSource(a.platform)?.name ?? a.platform}`
      .toLowerCase()
      .includes(query),
  );
  const filteredPeople = props.people.filter((p) =>
    `${personName(p)} ${p.email ?? ""}`
      .toLowerCase()
      .includes(peopleSearch.trim().toLowerCase()),
  );

  return (
    <Page>
      <PageHeader
        eyebrow="Organization"
        title="Workspaces"
        lede="Your clients, their accounts, and the people who can access them."
        actions={
          <WorkspaceCreateDialog enterprise={enterprise} role={role}>
            <Button
              variant={enterprise && manage ? "brand" : "outline"}
              size="sm"
            >
              <WorkspaceCreateLabel enterprise={enterprise} />
            </Button>
          </WorkspaceCreateDialog>
        }
      />
      {!selected ? (
        <Panel className="p-0">
          <Empty icon={<FolderIcon />} title="No workspace assigned yet">
            Ask an Owner or Admin to give you access to a workspace.
          </Empty>
        </Panel>
      ) : (
        <div
          className={cn(
            "grid min-w-0 gap-6 lg:gap-8",
            workspaces.length > 1 && "lg:grid-cols-[13.5rem_minmax(0,1fr)]",
          )}
        >
          {workspaces.length > 1 ? (
            <nav aria-label="Workspaces" className="min-w-0 space-y-3 lg:pt-1">
              <div className="flex items-baseline justify-between gap-3 lg:px-3">
                <span className="type-label text-muted-foreground">Your workspaces</span>
                <span className="num text-micro text-faint">
                  {workspaces.length} / {limit ?? "Unlimited"}
                </span>
              </div>
              <div className="lg:hidden">
                <Select
                  value={selected.id}
                  onValueChange={(id) => {
                    setSelectedId(id);
                    setSearch("");
                    setPeopleSearch("");
                  }}
                >
                  <SelectTrigger
                    className="w-full"
                    aria-label="Workspace to manage"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {workspaces.map((w) => (
                      <SelectItem key={w.id} value={w.id}>
                        {w.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="hidden space-y-0.5 lg:block">
                {workspaces.map((w) => (
                  <button
                    key={w.id}
                    aria-current={w.id === selected.id ? "true" : undefined}
                    onClick={() => {
                      setSelectedId(w.id);
                      setSearch("");
                      setPeopleSearch("");
                    }}
                    className={cn(
                      "flex w-full flex-col rounded-sm px-3 py-2.5 text-left text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                      w.id === selected.id && "text-foreground",
                    )}
                  >
                    <span className="relative flex max-w-full min-w-0 items-center gap-2.5 self-start">
                      <FolderIcon aria-hidden="true" className="size-4 shrink-0" />
                      <span
                        className="text-body block min-w-0 truncate font-medium"
                        title={w.name}
                      >
                        {w.name}
                      </span>
                      {w.id === selected.id ? <MarkBars /> : null}
                    </span>
                    <span className="text-note mt-0.5 block pl-6.5 text-faint">
                      <Figures
                        value={String(
                          accounts.filter((a) => a.workspace_id === w.id)
                            .length,
                        )}
                      />{" "}
                      accounts
                    </span>
                  </button>
                ))}
              </div>
            </nav>
          ) : null}
          <Panel flush className="min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-4 px-5 pt-5 pb-4">
              <div className="flex min-w-0 flex-1 items-start gap-3.5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[25%] border border-border bg-raise-2 text-muted-foreground">
                  <FolderIcon aria-hidden="true" className="size-4.5" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h2 className="type-app-section break-words">
                      {selected.name}
                    </h2>
                    {active ? (
                      <span className="text-note inline-flex items-center gap-2 text-muted-foreground">
                        <StatusDot state="on" className="text-foreground" />
                        In use
                      </span>
                    ) : null}
                  </div>
                  <p className="text-note mt-1 text-muted-foreground">
                    {manage ? (
                      <>
                        <Figures value={String(currentAccounts.length)} />{" "}
                        {currentAccounts.length === 1 ? "account" : "accounts"}{" "}
                        · <Figures value={String(accessCount)} />{" "}
                        {accessCount === 1 ? "person" : "people"} with access
                      </>
                    ) : selected.permission === "write" ? (
                      "You have Read + Write access."
                    ) : (
                      "You have Read only access."
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {!active && unlocked ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={mutation.pending}
                    onClick={() =>
                      void mutation.run(
                        { action: "switch", workspaceId: selected.id },
                        `Switched to ${selected.name}.`,
                      )
                    }
                  >
                    {mutation.pending ? <Spinner /> : <ArrowRightIcon />}Use
                    workspace
                  </Button>
                ) : null}
                {manage ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground"
                        aria-label={`Settings for ${selected.name}`}
                      >
                        <MoreHorizontalIcon className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setDetails("rename")}>
                        <PencilIcon />
                        Rename workspace
                      </DropdownMenuItem>
                      {!selected.is_default ? (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => setDetails("archive")}
                          >
                            <ArchiveIcon />
                            Archive workspace
                          </DropdownMenuItem>
                        </>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>
              {mutation.error ? (
                <p role="alert" className="text-note flex w-full items-start gap-2 text-destructive">
                  <StatusDot state="off" className="mt-[0.4em]" />
                  {mutation.error}
                </p>
              ) : null}
            </div>
            {!unlocked ? (
              <Empty
                className="rounded-none border-t border-border"
                icon={<FolderIcon />}
                title="This workspace is on Enterprise"
                action={
                  <FeatureLock
                    feature="Use this workspace"
                    owner={role === "owner"}
                  />
                }
              >
                Upgrade to use multiple workspaces. Your accounts and
                settings are preserved.
              </Empty>
            ) : (
              <Tabs defaultValue="accounts" className="gap-0">
                <TabsList className="px-2">
                  <TabsTrigger value="accounts" className="text-note">
                    Ad accounts{" "}
                    <span className="num text-micro text-faint">
                      {currentAccounts.length}
                    </span>
                  </TabsTrigger>
                  {manage ? (
                    <TabsTrigger value="people" className="text-note">
                      People{" "}
                      <span className="num text-micro text-faint">
                        {accessCount}
                      </span>
                    </TabsTrigger>
                  ) : null}
                </TabsList>
                <TabsContent value="accounts" className="m-0">
                  <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <SearchField
                      value={search}
                      onChange={setSearch}
                      label="Search accounts"
                    />
                    {manage ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setMove({ mode: "add", accounts: candidates })
                        }
                      >
                        <PlusIcon />
                        Add accounts
                      </Button>
                    ) : null}
                  </div>
                  {currentAccounts.length === 0 ? (
                    <Empty
                      className="rounded-none border-t border-border"
                      icon={<FolderIcon />}
                      title="No accounts in this workspace"
                    >
                      {manage
                        ? "Add connected accounts to keep this client's data together."
                        : "An Owner or Admin can add accounts to this workspace."}
                    </Empty>
                  ) : filteredAccounts.length === 0 ? (
                    <Empty
                      className="rounded-none border-t border-border py-8 md:py-8"
                      title="No matching accounts"
                      action={
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setSearch("")}
                        >
                          Clear search
                        </Button>
                      }
                    >
                      Try another account name, platform or ID.
                    </Empty>
                  ) : (
                    <ul
                      className="divide-y divide-border border-t border-border"
                      aria-label={`Accounts in ${selected.name}`}
                    >
                      {filteredAccounts.map((a) => (
                        <li
                          key={accountKey(a)}
                          className="flex items-center justify-between gap-3 px-5 py-3.5"
                        >
                          <AccountIdentity account={a} />
                          {manage ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="shrink-0"
                              aria-label={`Move ${accountName(a)}`}
                              onClick={() =>
                                setMove({ mode: "move", accounts: [a] })
                              }
                            >
                              <ArrowRightLeftIcon aria-hidden="true" className="size-3.5" />
                              <span className="hidden sm:inline">Move</span>
                            </Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                  {manage ? (
                    <div className="text-note flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3.5 text-faint">
                      <span>Missing an account?</span>
                      <Link
                        className="group/more inline-flex items-center gap-1.5 rounded-sm font-medium text-foreground underline decoration-transparent underline-offset-4 transition-colors hover:decoration-border-strong focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        href="/dashboard/sources"
                      >
                        Manage connected sources
                        <ArrowRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground transition-transform duration-150 group-hover/more:translate-x-0.5 motion-reduce:transition-none" />
                      </Link>
                    </div>
                  ) : null}
                </TabsContent>
                {manage ? (
                  <TabsContent value="people" className="m-0">
                    <div className="space-y-3 px-5 py-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <SearchField
                          value={peopleSearch}
                          onChange={setPeopleSearch}
                          label="Search people"
                        />
                        {team ? (
                          <Button asChild size="sm" variant="outline">
                            <Link href="/dashboard/team">
                              <PlusIcon />
                              Invite people
                            </Link>
                          </Button>
                        ) : (
                          <FeatureLock
                            feature="Invite people"
                            plan="Team"
                            owner={role === "owner"}
                          />
                        )}
                      </div>
                      <p className="text-note text-muted-foreground">
                        Owners and admins have full access. Choose what each
                        member can do here.
                      </p>
                    </div>
                    <ul
                      className="divide-y divide-border border-t border-border"
                      aria-label={`People in ${selected.name}`}
                    >
                      {filteredPeople.map((person) => (
                        <li
                          key={person.user_id}
                          className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="flex min-w-0 items-center gap-3.5">
                            <Avatar className="size-8">
                              <AvatarFallback className="text-micro bg-raise-2 font-medium tracking-[0.02em] text-muted-foreground">
                                {personName(person)
                                  .split(/\s+/)
                                  .map((x) => x[0])
                                  .slice(0, 2)
                                  .join("")
                                  .toUpperCase()}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                <p className="text-body break-words font-medium">
                                  {personName(person)}
                                  {person.user_id === userId ? (
                                    <span className="text-note ml-1.5 font-normal text-faint">
                                      (you)
                                    </span>
                                  ) : null}
                                </p>
                                <Badge variant="soft">
                                  {person.role === "owner"
                                    ? "Owner"
                                    : person.role === "admin"
                                      ? "Admin"
                                      : "Member"}
                                </Badge>
                              </div>
                              {person.email ? (
                                <p className="literal text-note mt-0.5 break-all text-muted-foreground">
                                  {person.email}
                                </p>
                              ) : null}
                            </div>
                          </div>
                          <PermissionControl
                            key={`${selected.id}:${person.user_id}`}
                            person={person}
                            workspaceId={selected.id}
                            permission={memberPermission(person.user_id)}
                            team={team}
                            owner={role === "owner"}
                            onSaved={(permission) =>
                              setGrants((previous) => [
                                ...previous.filter(
                                  (g) =>
                                    !(
                                      g.workspace_id === selected.id &&
                                      g.user_id === person.user_id
                                    ),
                                ),
                                ...(permission === "none"
                                  ? []
                                  : [
                                      {
                                        workspace_id: selected.id,
                                        user_id: person.user_id,
                                        permission,
                                      },
                                    ]),
                              ])
                            }
                          />
                        </li>
                      ))}
                    </ul>
                    {!filteredPeople.length ? (
                      <Empty icon={<UsersIcon />} title="No matching people">
                        Try another name or email address.
                      </Empty>
                    ) : null}
                    <div className="text-note space-y-2 border-t border-border px-5 py-3.5 text-muted-foreground">
                      <p>
                        <span className="font-medium text-foreground">
                          Read only
                        </span>{" "}
                        can view reports.{" "}
                        <span className="font-medium text-foreground">
                          Read + Write
                        </span>{" "}
                        can also change ads and manage syncs.
                      </p>
                      <Link
                        className="group/more inline-flex items-center gap-1.5 rounded-sm font-medium text-foreground underline decoration-transparent underline-offset-4 transition-colors hover:decoration-border-strong focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        href="/dashboard/team"
                      >
                        Manage invitations and organization roles
                        <ArrowRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground transition-transform duration-150 group-hover/more:translate-x-0.5 motion-reduce:transition-none" />
                      </Link>
                    </div>
                  </TabsContent>
                ) : null}
              </Tabs>
            )}
          </Panel>
        </div>
      )}
      {details && selected ? (
        <WorkspaceDetailsDialog
          key={`${selected.id}:${details}`}
          workspace={selected}
          mode={details}
          accountCount={currentAccounts.length}
          onClose={() => setDetails(null)}
        />
      ) : null}
      {move && selected ? (
        <AccountMoveSheet
          key={`${selected.id}:${move.mode}`}
          mode={move.mode}
          accounts={move.accounts}
          workspace={selected}
          workspaces={workspaces}
          enterprise={enterprise}
          owner={role === "owner"}
          onClose={() => setMove(null)}
          onMoved={(moved, targetId) => {
            const keys = new Set(moved.map(accountKey));
            setAccounts((previous) =>
              previous.map((a) =>
                keys.has(accountKey(a)) ? { ...a, workspace_id: targetId } : a,
              ),
            );
            setMove(null);
          }}
        />
      ) : null}
    </Page>
  );
}
