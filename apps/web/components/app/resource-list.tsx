"use client";

import { useRef, type ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";

export function menuTrigger(event: Event): HTMLElement | null {
  const item = event.currentTarget;
  const triggerId =
    item instanceof Element
      ? item.closest('[role="menu"]')?.getAttribute("aria-labelledby")
      : null;
  return triggerId ? document.getElementById(triggerId) : null;
}

export function ResourceList({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <ul
      aria-label={label}
      className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-lift"
    >
      {children}
    </ul>
  );
}

export function ResourceRow({
  name,
  description,
  status,
  onOpen,
  actions,
  id,
}: {
  name: string;
  description: ReactNode;
  status: ReactNode;
  onOpen: () => void;
  actions: ReactNode;
  id?: string;
}) {
  return (
    <li
      id={id}
      className="flex items-center gap-3 px-5 py-4 transition-colors duration-150 has-[>button:hover]:bg-accent"
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`View ${name}`}
        aria-haspopup="dialog"
        className="flex min-w-0 flex-1 flex-col gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-card sm:flex-row sm:items-center sm:gap-5"
      >
        <span className="min-w-0 flex-1">
          <span className="text-body block truncate font-medium">{name}</span>
          <span className="text-note mt-1 block truncate text-muted-foreground">
            {description}
          </span>
        </span>
        <span className="shrink-0 sm:w-40">{status}</span>
      </button>
      <div className="shrink-0">{actions}</div>
    </li>
  );
}

export function ResourceMenu({
  name,
  children,
  disabled,
}: {
  name: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled}>
          Manage <ChevronDownIcon className="size-3.5 text-muted-foreground" />
          <span className="sr-only">{name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ResourceSkeleton({ label, rows }: { label: string; rows: number }) {
  return (
    <div role="status" aria-busy="true" aria-label={label}>
      <Panel flush className="divide-y divide-border">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} aria-hidden="true" className="flex items-center gap-5 px-5 py-4">
            <div className="min-w-0 flex-1">
              <Skeleton className="h-3.5 w-44 max-w-full rounded-full" />
              <Skeleton className="mt-2.5 h-3 w-28 rounded-full" />
            </div>
            <Skeleton className="hidden h-3 w-24 rounded-full sm:block" />
            <Skeleton className="h-8 w-[5.5rem] shrink-0 rounded-sm" />
          </div>
        ))}
      </Panel>
    </div>
  );
}

export function ResourceDetails({
  open,
  onOpenChange,
  title,
  description,
  children,
  restoreFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restoreFocus?: () => HTMLElement | null;
  title: string;
  description: string;
  children: ReactNode;
}) {
  const returnFocus = useRef<HTMLElement | null>(null);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className="gap-0 sm:max-w-xl"
        onOpenAutoFocus={() => {
          returnFocus.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
        }}
        onCloseAutoFocus={(event) => {
          const target = restoreFocus?.() || returnFocus.current;
          if (target?.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <SheetHeader className="gap-1 px-5 py-5 pr-14 sm:px-6">
          <SheetTitle className="type-app-section break-words">
            {title}
          </SheetTitle>
          <SheetDescription className="text-note">{description}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-5 py-6 sm:px-6">
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function ResourceFacts({ children }: { children: ReactNode }) {
  return (
    <Panel>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">{children}</dl>
    </Panel>
  );
}

export function ResourceFact({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="type-label text-muted-foreground">{label}</dt>
      <dd className="text-note mt-1.5 break-words">{children}</dd>
    </div>
  );
}
