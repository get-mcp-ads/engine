"use client";

import { ArrowRightIcon, ListChecksIcon, PlugZapIcon, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { CardHead } from "@/components/app/shell";
import { StatusDot } from "@/components/app/status";
import { PlatformMark, type PlatformMarkId } from "@/components/brand/platform-mark";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSidebar } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

function RailCard({
  children,
  className,
  href,
  onNavigate,
}: {
  children: ReactNode;
  className?: string;
  href?: string;
  onNavigate?: () => void;
}) {
  const shape = cn(
    "rounded-xl border border-border bg-card px-3 py-2.5 shadow-lift group-data-[collapsible=icon]:hidden",
    href &&
      "block transition-colors duration-150 hover:border-border-rule hover:bg-well focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
    className,
  );
  return href ? (
    <Link href={href} onClick={onNavigate} className={shape}>
      {children}
    </Link>
  ) : (
    <div className={shape}>{children}</div>
  );
}

function RailIcon({
  href,
  icon: Icon,
  summary,
  onNavigate,
}: {
  href: string;
  icon: LucideIcon;
  summary: string;
  onNavigate?: () => void;
}) {
  return (
    <div className="hidden justify-center group-data-[collapsible=icon]:flex">
      <Tooltip>
        <TooltipTrigger asChild>
          <Link
            href={href}
            onClick={onNavigate}
            className="inline-flex size-8 items-center justify-center rounded-sm text-muted-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <Icon aria-hidden="true" className="size-4" />
            <span className="sr-only">{summary}</span>
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right">{summary}</TooltipContent>
      </Tooltip>
    </div>
  );
}

export type SetupProgress = {
  done: number;
  total: number;
  next: { label: string; href: string; calls: number };
};

export function SetupCard({ setup }: { setup: SetupProgress }) {
  const { setOpenMobile } = useSidebar();
  const pct = setup.total > 0 ? Math.round((setup.done / setup.total) * 100) : 0;
  const summary = `Getting started: ${setup.done} of ${setup.total} steps done. Next: ${setup.next.label}.`;

  return (
    <>
      <RailCard>
        <CardHead
          title="Getting started"
          meta={
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="flex items-center gap-0.5">
                {Array.from({ length: setup.total }, (_, i) => (
                  <StatusDot key={i} state={i < setup.done ? "on" : "idle"} className="w-2.5 text-foreground" />
                ))}
              </span>
              <span>
                <span className="num text-foreground">{setup.done}</span> of{" "}
                <span className="num">{setup.total}</span>
              </span>
            </span>
          }
        />
        <div className="sr-only">
          <Progress value={pct} label={summary} />
        </div>

        <Link
          href={setup.next.href}
          onClick={() => setOpenMobile(false)}
          className={cn(
            "text-note group/next -mx-1.5 mt-1.5 flex items-center gap-2 rounded-sm px-1.5 py-1",
            "text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground",
            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          )}
        >
          <span className="min-w-0 flex-1 truncate">{setup.next.label}</span>
          <span className="num text-micro shrink-0 font-medium text-foreground">
            +{setup.next.calls.toLocaleString("en-US")}
          </span>
          <ArrowRightIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-faint transition-transform duration-150 group-hover/next:translate-x-0.5 group-hover/next:text-foreground"
          />
        </Link>
      </RailCard>

      <RailIcon
        href={setup.next.href}
        icon={ListChecksIcon}
        summary={summary}
        onNavigate={() => setOpenMobile(false)}
      />
    </>
  );
}

export type PlanBar =
  | { kind: "free"; label: string; trial: boolean }
  | { kind: "trial"; label: string; daysLeft: number | null }
  | { kind: "paid"; label: string };

export function PlanRow({ plan }: { plan: PlanBar }) {
  const { setOpenMobile } = useSidebar();

  const action =
    plan.kind === "free"
      ? plan.trial
        ? { href: "/dashboard/plan/trial?plan=pro", label: "Start the 7-day Pro trial" }
        : { href: "/dashboard/plan", label: "See the plans" }
      : plan.kind === "trial"
        ? { href: "/dashboard/plan", label: "Upgrade" }
        : { href: "/dashboard/billing", label: "Billing" };

  const offering = plan.kind === "free" && plan.trial;

  return (
    <RailCard>
      <CardHead
        title="Plan"
        meta={
          plan.kind === "trial" ? (
            <TrialLeft daysLeft={plan.daysLeft} />
          ) : offering ? (
            <span className="text-note font-medium text-foreground">{plan.label}</span>
          ) : undefined
        }
      />

      {offering ? (
        <>
          <Button variant="brand" size="sm" asChild className="text-note mt-2.5 h-8 w-full justify-between px-2.5">
            <Link href={action.href} onClick={() => setOpenMobile(false)}>
              {action.label}
              <ArrowRightIcon />
            </Link>
          </Button>
        </>
      ) : (
        <p className="mt-1.5 flex items-center justify-between gap-3">
          <span className="text-note min-w-0 truncate font-medium">{plan.label}</span>
          <Link
            href={action.href}
            onClick={() => setOpenMobile(false)}
            className="text-note group/plan -mr-1 inline-flex shrink-0 items-center gap-1 rounded-sm px-1 py-0.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {action.label}
            <ArrowRightIcon aria-hidden="true" className="size-3.5 transition-transform duration-150 group-hover/plan:translate-x-0.5" />
          </Link>
        </p>
      )}
    </RailCard>
  );
}

function TrialLeft({ daysLeft }: { daysLeft: number | null }) {
  if (daysLeft === null) return <>Trial</>;
  if (daysLeft <= 0) return <span className="text-foreground">Trial ends today</span>;
  return (
    <>
      Trial · <span className="num text-foreground">{daysLeft}</span> day
      {daysLeft === 1 ? "" : "s"} left
    </>
  );
}

export type ConnectedMark = { id: PlatformMarkId; name: string };

export function ConnectedCard({
  sources,
  accounts,
}: {
  sources: ConnectedMark[];
  accounts: number;
}) {
  const { setOpenMobile } = useSidebar();
  const shown = sources.slice(0, 6);
  const rest = sources.length - shown.length;

  return (
    <RailCard href="/dashboard/sources" onNavigate={() => setOpenMobile(false)}>
      <CardHead
        title="Connected"
        meta={
          <>
            <span className="num text-foreground">{accounts}</span> account
            {accounts === 1 ? "" : "s"}
          </>
        }
      />

      <span className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {shown.map((source) => (
          <span
            key={source.id}
            title={source.name}
            className="flex size-6 items-center justify-center rounded-[25%] border border-border bg-raise-2"
          >
            <PlatformMark id={source.id} aria-hidden="true" className="size-3.5" />
          </span>
        ))}
        {rest > 0 ? (
          <span className="num text-micro flex h-6 items-center rounded-full bg-raise-2 px-2 text-faint">
            +{rest}
          </span>
        ) : null}
        <span className="sr-only">
          {sources.map((s) => s.name).join(", ")}. Manage sources.
        </span>
      </span>
    </RailCard>
  );
}

export function ConnectedRail({ sources, accounts }: { sources: ConnectedMark[]; accounts: number }) {
  const summary = `${sources.length} source${sources.length === 1 ? "" : "s"} connected, ${accounts} ad account${accounts === 1 ? "" : "s"} reachable`;
  return <RailIcon href="/dashboard/sources" icon={PlugZapIcon} summary={summary} />;
}
