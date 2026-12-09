import type { ReactNode } from "react";
import Link from "next/link";
import { GridCell, MarkTile, StatusLine } from "@/components/app/shell";
import { sourceState } from "@/components/app/source-status";
import { PlatformMark } from "@/components/brand/platform-mark";
import { Figures } from "@/components/figures";
import { Button } from "@/components/ui/button";
import { connectionHref } from "@/lib/platforms";
import type { HeldSource } from "@/lib/unlisted-sources";

export function SourceCard({
  source,
  state,
  action,
  menu,
}: {
  source: HeldSource;
  state: ReactNode;
  action: ReactNode;
  menu?: ReactNode;
}) {
  return (
    <GridCell as="li">
      <div className="flex items-center gap-3">
        <MarkTile className="size-8">
          <PlatformMark id={source.id} className="size-4.5" />
        </MarkTile>
        <h3 className="text-body min-w-0 font-medium text-pretty">{source.name}</h3>
      </div>

      <div className="mt-3 min-h-5 flex-1 max-sm:empty:hidden">{state}</div>

      <div className="mt-4 flex items-center gap-1.5">
        {action}
        {menu ? <span className="ml-auto">{menu}</span> : null}
      </div>
    </GridCell>
  );
}

export function SourceState({
  state,
  accounts,
  mayConnect,
  accountKind = "ad account",
  perWorkspace = false,
}: {
  state: ReturnType<typeof sourceState>;
  accounts: number;
  mayConnect: boolean;
  accountKind?: string;
  perWorkspace?: boolean;
}) {
  if (state === "live") {
    return (
      <StatusLine
        state="on"
        detail={<Figures value={`${accounts} ${accountKind}${accounts === 1 ? "" : "s"}`} />}
      >
        Connected
      </StatusLine>
    );
  }
  if (state === "empty")
    return perWorkspace ? (
      <StatusLine state="idle">Not connected in this workspace</StatusLine>
    ) : (
      <StatusLine state="idle" detail={accountKind === "application" ? "no application chosen yet" : accountKind === "store" ? "store not ticked yet" : "no account chosen yet"}>
        Not connected
      </StatusLine>
    );
  if (state === "pending") return <StatusLine state="idle">Waiting on the platform</StatusLine>;
  if (state === "expired")
    return <StatusLine state="off">Expired · reconnect to restore access</StatusLine>;
  if (state === "revoked")
    return <StatusLine state="off">Disconnected · reconnect to restore access</StatusLine>;

  return mayConnect ? null : <StatusLine state="idle">Available to connect</StatusLine>;
}

export function SourceControl({
  source,
  state,
  accounts,
  mayConnect,
  mayPick,
  usedElsewhere = false,
}: {
  source: HeldSource;
  state: ReturnType<typeof sourceState>;
  accounts: number;
  mayConnect: boolean;
  mayPick: boolean;
  usedElsewhere?: boolean;
}) {
  if (state === "absent" || state === "expired" || state === "revoked") {
    if (!mayConnect) return null;
    return (
      <Button variant="outline" size="sm" asChild>
        <Link href={connectionHref(source.id)}>
          {state === "absent" ? "Connect" : "Reconnect"}
        </Link>
      </Button>
    );
  }

  if (state === "pending") {
    return (
      <Button variant="ghost" size="sm" asChild className="text-muted-foreground">
        <Link href={`/dashboard/sources?source=${source.id}`} scroll={false}>
          Open
        </Link>
      </Button>
    );
  }

  const empty = state === "empty";
  return (
    <Button
      variant={empty ? (usedElsewhere ? "outline" : "brand") : "ghost"}
      size="sm"
      asChild
      className={empty ? undefined : "text-muted-foreground"}
    >
      <Link
        href={`/dashboard/sources?source=${source.id}`}
        scroll={false}
        aria-label={
          empty
            ? `Choose the ${source.id === "adjust" || source.id === "appsflyer" ? "applications" : source.id === "shopify" ? "store" : "ad accounts"} ${source.name} may answer for`
            : mayPick
              ? `Change which of ${accounts} ${source.name} ${source.id === "adjust" || source.id === "appsflyer" ? "applications" : source.id === "shopify" ? "stores" : "accounts"} are reachable`
              : `View which of ${accounts} ${source.name} ${source.id === "adjust" || source.id === "appsflyer" ? "applications" : source.id === "shopify" ? "stores" : "accounts"} are reachable`
        }
      >
        {source.id === "shopify" ? state === "empty" ? "Choose store" : mayPick ? "Manage store" : "View store" : source.id === "adjust" || source.id === "appsflyer" ? state === "empty" ? "Choose applications" : mayPick ? "Manage applications" : "View applications" : state === "empty" ? "Choose accounts" : mayPick ? "Manage accounts" : "View accounts"}
      </Link>
    </Button>
  );
}

