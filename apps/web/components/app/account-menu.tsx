"use client";

import { ChevronDownIcon, ChevronsUpDownIcon, LogOutIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { signOutAction } from "@/lib/auth/actions";
import { cn } from "@/lib/utils";

export type AccountIdentity = {
  name: string;
  email: string;
  imageUrl?: string;
  initials: string;
};

export type AccountPlacement = "rail" | "header";

export function AccountMenuView({
  identity,
  onManage,
  onSignOut,
  placement = "rail",
}: {
  identity: AccountIdentity;
  onManage?: () => void;
  onSignOut: () => void;
  placement?: AccountPlacement;
}) {
  return placement === "header" ? (
    <HeaderAccountMenu identity={identity} onManage={onManage} onSignOut={onSignOut} />
  ) : (
    <RailAccountMenu identity={identity} onManage={onManage} onSignOut={onSignOut} />
  );
}

type ViewProps = { identity: AccountIdentity; onManage?: () => void; onSignOut: () => void };

function RailAccountMenu({ identity, onManage, onSignOut }: ViewProps) {
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              aria-label={`Account menu for ${identity.email}`}
              className="h-12 rounded-sm data-[state=open]:bg-sidebar-accent md:h-11"
            >
              <Face identity={identity} className="size-7" />
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-note font-medium">{identity.name}</span>
                <span className="literal truncate text-micro text-faint">
                  {identity.email}
                </span>
              </span>
              <ChevronsUpDownIcon className="ml-auto size-4 shrink-0 text-faint" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <AccountPopover
            identity={identity}
            side={isMobile ? "top" : "right"}
            onManage={onManage ? () => {
              setOpenMobile(false);
              onManage();
            } : undefined}
            onSignOut={onSignOut}
          />
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function HeaderAccountMenu({ identity, onManage, onSignOut }: ViewProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "flex h-8 shrink-0 items-center gap-2 rounded-md pr-1.5 pl-1 text-note text-muted-foreground",
          "transition-colors hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
        )}
        aria-label={`Account menu for ${identity.email}`}
      >
        <Face identity={identity} className="size-6" />
        <span className="hidden font-medium sm:inline">Account</span>
        <ChevronDownIcon aria-hidden="true" className="size-3.5" />
      </DropdownMenuTrigger>
      <AccountPopover identity={identity} side="bottom" onManage={onManage} onSignOut={onSignOut} />
    </DropdownMenu>
  );
}

function AccountPopover({
  identity,
  side,
  onManage,
  onSignOut,
}: ViewProps & { side: "top" | "right" | "bottom" }) {
  return (
    <DropdownMenuContent align="end" side={side} sideOffset={8} className="w-64 p-0">
      <div className="flex items-start gap-2.5 px-3 pt-3 pb-3">
        <Face identity={identity} className="mt-0.5 size-8" />
        <div className="min-w-0">
          <p className="truncate text-note font-medium text-foreground">{identity.name}</p>
          <p className="literal truncate text-micro text-muted-foreground">{identity.email}</p>
        </div>
      </div>

      <DropdownMenuSeparator className="mx-0 my-0" />

      <div className="p-1">
        {onManage ? (
          <DropdownMenuItem onSelect={onManage} className="cursor-pointer gap-2.5 text-note">
            Manage account
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={onSignOut} className="cursor-pointer gap-2.5 text-note">
          <LogOutIcon aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
      </div>
    </DropdownMenuContent>
  );
}

function Face({ identity, className }: { identity: AccountIdentity; className?: string }) {
  return (
    <Avatar className={cn("shrink-0", className)}>
      {identity.imageUrl ? <AvatarImage src={identity.imageUrl} alt="" /> : null}
      <AvatarFallback className="bg-brand text-micro font-medium tracking-[0.02em] text-brand-foreground app:bg-raise-2 app:text-foreground app:shadow-[inset_0_0_0_1px_var(--border)]">
        {identity.initials}
      </AvatarFallback>
    </Avatar>
  );
}

export function AccountMenu({
  identity,
  placement = "rail",
}: { identity?: AccountIdentity; placement?: AccountPlacement } = {}) {
  if (!identity) return <Placeholder placement={placement} />;
  return <AccountMenuView identity={identity} placement={placement} onSignOut={() => void signOutAction()} />;
}

function Placeholder({ placement }: { placement: AccountPlacement }): ReactNode {
  return (
    <span
      aria-hidden="true"
      className={placement === "rail" ? "block h-12 w-full" : "inline-block h-8 w-8"}
    />
  );
}

export function initialsOf(first: string | null, last: string | null, email: string): string {
  const letters = `${first?.trim()[0] ?? ""}${last?.trim()[0] ?? ""}`;
  if (letters) return letters.toUpperCase();
  const local = email.split("@")[0] ?? "";
  return (local.slice(0, 2) || "?").toUpperCase();
}
