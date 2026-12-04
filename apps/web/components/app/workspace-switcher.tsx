"use client";

import Link from "next/link";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  SearchIcon,
  Settings2Icon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { GatewayMark } from "@/components/brand/wordmark";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  WorkspaceCreateDialog,
  WorkspaceCreateLabel,
} from "@/components/app/workspace-create-dialog";
import { filterByName } from "@/components/app/workspace-search";
import { switchWorkspaceAction } from "@/app/dashboard/team-actions";
import { workspaceAction } from "@/app/dashboard/workspaces/actions";
import { cn } from "@/lib/utils";
import { ROLE_LABEL } from "@/lib/permissions";
import type { ClientWorkspace, WorkspaceRef } from "@/lib/workspace";

export type WorkspaceSwitcherProps = {
  active: {
    orgId: string;
    orgName: string;
    role: WorkspaceRef["role"];
    workspaceId: string;
    workspaceName: string;
  };
  organizations: WorkspaceRef[];
  workspaces: ClientWorkspace[];
  planLabel: string;
  enterprise: boolean;
};

export const SEARCH_FROM = 6;

const EDGE = 12;

const ROW =
  "flex h-8 w-full shrink-0 cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-note outline-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground";
const ACTION = cn(
  ROW,
  "hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50",
);

function useWholeRows(
  content: HTMLElement | null,
  listRef: RefObject<HTMLElement | null>,
  onFit: () => void,
) {
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!content || !list) return;
    let frame = 0;
    const fit = () => {
      const available = Number.parseFloat(
        getComputedStyle(content).getPropertyValue(
          "--radix-popover-content-available-height",
        ),
      );
      if (!Number.isFinite(available)) return;
      const row =
        list.querySelector<HTMLElement>('[role="option"]')?.offsetHeight || 32;
      const chrome = content.offsetHeight - list.offsetHeight;
      const rows = Math.max(1, Math.floor((available - chrome) / row));
      const height = `${rows * row}px`;
      if (list.style.maxHeight !== height) list.style.maxHeight = height;
      onFit();
    };
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    fit();
    const observer = new ResizeObserver(later);
    observer.observe(content);
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", later);
    };
  }, [content, listRef, onFit]);
}

export function WorkspaceSwitcher({
  active,
  organizations,
  workspaces,
  planLabel,
  enterprise,
}: WorkspaceSwitcherProps) {
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const [open, setOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(-1);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const creating = useRef(false);
  const fromKeyboard = useRef(false);
  const id = useId();
  const listId = `${id}-list`;
  const optionId = (workspaceId: string) => `${id}-${workspaceId}`;

  const searchable = workspaces.length >= SEARCH_FROM;
  const results = useMemo(
    () => (searchable ? filterByName(workspaces, query) : workspaces),
    [searchable, workspaces, query],
  );
  const current = highlight >= 0 ? results[highlight] : undefined;

  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const node = list.current;
    setMore(
      !!node && node.scrollTop + node.clientHeight < node.scrollHeight - 1,
    );
  }, []);
  useWholeRows(content, list, measure);

  useEffect(() => {
    if (!current || !fromKeyboard.current) return;
    document
      .getElementById(`${id}-${current.id}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [current, id]);

  function select(kind: "workspace" | "organization", id: string) {
    setError(undefined);
    startTransition(async () => {
      try {
        const form = new FormData();
        if (kind === "workspace") {
          form.set("action", "switch");
          form.set("workspaceId", id);
          const result = await workspaceAction(null, form);
          if (!result?.message) {
            setError(result?.error ?? "Could not switch workspace.");
            return;
          }
        } else {
          form.set("orgId", id);
          const result = await switchWorkspaceAction(null, form);
          if (!result?.ok) {
            setError(result?.error ?? "Could not switch organization.");
            return;
          }
        }
        setOpen(false);
        setOpenMobile(false);
        router.push("/dashboard");
        router.refresh();
      } catch {
        setError("Could not switch workspace. Please try again.");
      }
    });
  }

  function choose(workspace: ClientWorkspace) {
    if (pending) return;
    if (workspace.id === active.workspaceId) {
      setOpen(false);
      return;
    }
    select("workspace", workspace.id);
  }

  function search(value: string) {
    setQuery(value);
    setHighlight(value.trim() ? 0 : -1);
    if (list.current) list.current.scrollTop = 0;
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const last = results.length - 1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (last < 0) return;
      fromKeyboard.current = true;
      const down = event.key === "ArrowDown";
      setHighlight((index) =>
        index < 0
          ? down
            ? 0
            : last
          : Math.min(Math.max(index + (down ? 1 : -1), 0), last),
      );
    } else if (!searchable && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      if (last < 0) return;
      fromKeyboard.current = true;
      setHighlight(event.key === "Home" ? 0 : last);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (current) choose(current);
    }
  }

  const activeDescendant = current ? optionId(current.id) : undefined;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <Popover
          modal
          open={open}
          onOpenChange={(value) => {
            setOpen(value);
            if (value) {
              setError(undefined);
              setQuery("");
              setHighlight(-1);
            }
          }}
        >
          <PopoverTrigger asChild>
            <SidebarMenuButton
              ref={trigger}
              size="lg"
              aria-label={`Workspace: ${active.workspaceName}. Choose workspace`}
              title={active.workspaceName}
              className="h-10 gap-2.5 rounded-sm px-1.5 transition-colors duration-150 data-[state=open]:bg-sidebar-accent"
            >
              <span className="flex size-7 shrink-0 items-center justify-center">
                <GatewayMark className="size-[22px] text-foreground" />
              </span>
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="text-note truncate font-semibold tracking-[-0.01em]">
                  {active.workspaceName}
                </span>
                <span className="text-micro truncate text-faint">
                  {active.orgName} · {planLabel}
                </span>
              </span>
              <ChevronsUpDownIcon className="ml-auto size-4 shrink-0 text-faint" />
            </SidebarMenuButton>
          </PopoverTrigger>
          <PopoverContent
            ref={setContent}
            aria-label="Workspaces"
            align="start"
            side={isMobile ? "bottom" : "right"}
            sideOffset={6}
            collisionPadding={EDGE}
            className="flex max-h-(--radix-popover-content-available-height) w-72 max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (searchable ? field : list).current?.focus();
            }}
            onEscapeKeyDown={(event) => {
              if (!query) return;
              event.preventDefault();
              search("");
            }}
            onCloseAutoFocus={(event) => {
              if (creating.current) {
                creating.current = false;
                event.preventDefault();
              }
            }}
          >
            <div className="shrink-0 px-1 pt-1">
              <p className="type-label px-2 py-1.5 text-faint">
                {active.orgName} · {ROLE_LABEL[active.role]}
              </p>
              {searchable ? (
                <div className="pb-1">
                  <InputGroup className="h-8">
                    <InputGroupAddon>
                      <SearchIcon />
                    </InputGroupAddon>
                    <InputGroupInput
                      ref={field}
                      role="combobox"
                      aria-label="Search workspaces"
                      aria-expanded="true"
                      aria-controls={listId}
                      aria-autocomplete="list"
                      aria-activedescendant={activeDescendant}
                      placeholder={`Search ${workspaces.length} workspaces`}
                      autoComplete="off"
                      spellCheck={false}
                      enterKeyHint="go"
                      value={query}
                      onChange={(event) => search(event.target.value)}
                      onKeyDown={onKeyDown}
                      className="h-full text-note"
                    />
                  </InputGroup>
                </div>
              ) : null}
            </div>
            <div
              ref={list}
              id={listId}
              role="listbox"
              aria-label="Workspaces"
              tabIndex={searchable ? -1 : 0}
              aria-activedescendant={searchable ? undefined : activeDescendant}
              onKeyDown={searchable ? undefined : onKeyDown}
              onScroll={measure}
              className="min-h-0 snap-y snap-mandatory overflow-y-auto overscroll-contain px-1 outline-none"
            >
              {results.map((workspace, index) => {
                const isCurrent = workspace.id === active.workspaceId;
                return (
                  <div
                    key={workspace.id}
                    id={optionId(workspace.id)}
                    role="option"
                    aria-selected={index === highlight}
                    aria-current={isCurrent ? "true" : undefined}
                    aria-disabled={pending || undefined}
                    data-highlighted={index === highlight ? "" : undefined}
                    onPointerDown={(event) => event.preventDefault()}
                    onPointerMove={() => {
                      if (index === highlight) return;
                      fromKeyboard.current = false;
                      setHighlight(index);
                    }}
                    onClick={() => choose(workspace)}
                    className={cn(
                      ROW,
                      "snap-start data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground aria-disabled:opacity-50",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate" title={workspace.name}>
                      {workspace.name}
                    </span>
                    {active.role === "member" ? (
                      <span className="text-micro text-muted-foreground">
                        {workspace.permission === "read"
                          ? "Read only"
                          : "Read + Write"}
                      </span>
                    ) : null}
                    {isCurrent ? (
                      <CheckIcon
                        className="size-4 shrink-0 text-foreground"
                        aria-label="Current workspace"
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
            {!workspaces.length ? (
              <p className="px-3 py-1.5 text-note text-muted-foreground">
                No workspace assigned yet.
              </p>
            ) : !results.length ? (
              <p className="flex h-8 min-w-0 items-center px-3 text-note text-muted-foreground">
                <span className="truncate">Nothing matches “{query.trim()}”</span>
              </p>
            ) : null}
            {searchable ? (
              <p aria-live="polite" className="sr-only">
                {query.trim()
                  ? `${results.length} ${results.length === 1 ? "workspace" : "workspaces"}`
                  : ""}
              </p>
            ) : null}
            <div
              className={cn(
                "mt-1 flex shrink-0 flex-col border-t p-1 transition-colors duration-150",
                more ? "border-border-rule" : "border-border",
              )}
            >
              <button
                type="button"
                disabled={pending}
                className={ACTION}
                onClick={() => {
                  creating.current = true;
                  setOpen(false);
                  setCreateOpen(true);
                }}
              >
                <WorkspaceCreateLabel enterprise={enterprise} />
              </button>
              <Link
                href="/dashboard/workspaces"
                className={ACTION}
                onClick={() => {
                  setOpen(false);
                  setOpenMobile(false);
                }}
              >
                <Settings2Icon />
                {active.role === "member"
                  ? "View workspaces"
                  : "Manage workspaces"}
              </Link>
              {organizations.length > 1 ? (
                <>
                  <div className="-mx-1 my-1 h-px bg-border" />
                  <p className="type-label px-2 py-1.5 text-faint">
                    Switch organization
                  </p>
                  {organizations.map((organization) => {
                    const isCurrent = organization.orgId === active.orgId;
                    return (
                      <button
                        key={organization.orgId}
                        type="button"
                        disabled={pending}
                        aria-current={isCurrent ? "true" : undefined}
                        className={ACTION}
                        onClick={() =>
                          isCurrent
                            ? setOpen(false)
                            : select("organization", organization.orgId)
                        }
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {organization.orgName}
                        </span>
                        {isCurrent ? (
                          <CheckIcon
                            className="size-4 shrink-0 text-foreground"
                            aria-label="Current organization"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </>
              ) : null}
              {pending ? (
                <p
                  role="status"
                  className="px-2 py-1.5 text-micro text-muted-foreground"
                >
                  Switching…
                </p>
              ) : null}
              {error ? (
                <p
                  role="alert"
                  className="px-2 py-1.5 text-micro text-destructive"
                >
                  {error}
                </p>
              ) : null}
            </div>
          </PopoverContent>
        </Popover>
        <WorkspaceCreateDialog
          enterprise={enterprise}
          role={active.role}
          open={createOpen}
          onOpenChange={setCreateOpen}
          onCreated={() => setOpenMobile(false)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
