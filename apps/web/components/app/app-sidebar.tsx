"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AccountMenu, type AccountIdentity } from "@/components/app/account-menu";
import { ConnectedCard, ConnectedRail, type ConnectedMark } from "@/components/app/sidebar-status";
import { WorkspaceSwitcher, type WorkspaceSwitcherProps } from "@/components/app/workspace-switcher";
import { NAV_GROUPS, isActive } from "@/components/app/nav";
import { MarkBars } from "@/components/brand/mark";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function AppSidebar({
  active,
  organizations,
  workspaces,
  enterprise,
  planLabel,
  endpoint,
  badges,
  connected,
  identity,
  atPath,
}: {
  active: WorkspaceSwitcherProps["active"];
  organizations: WorkspaceSwitcherProps["organizations"];
  workspaces: WorkspaceSwitcherProps["workspaces"];
  enterprise: boolean;
  planLabel: string;
  endpoint: string;
  badges: Record<string, string | undefined>;
  connected: { sources: ConnectedMark[]; accounts: number };
  identity?: AccountIdentity;
  atPath?: string;
}) {
  const here = usePathname();
  const pathname = atPath ?? here;
  const { setOpenMobile } = useSidebar();

  return (
    <Sidebar collapsible="icon" className="border-r border-sidebar-border">
      <SidebarHeader className="h-14 justify-center border-b border-sidebar-border px-2 group-data-[collapsible=icon]:px-2">
        <WorkspaceSwitcher active={active} organizations={organizations} workspaces={workspaces} enterprise={enterprise} planLabel={planLabel} />
      </SidebarHeader>

      <SidebarContent className="gap-0 py-2">
        {NAV_GROUPS.map((group, index) => (
          <SidebarGroup
            key={group.label}
                        className={cn(
              "md:py-1.5",
              index > 0 &&
                "group-data-[collapsible=icon]:mt-1 group-data-[collapsible=icon]:border-t group-data-[collapsible=icon]:border-sidebar-border group-data-[collapsible=icon]:pt-3",
            )}
          >
                        <SidebarGroupLabel className="type-label h-7 text-faint md:h-6">
              {group.label}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-0">
                {group.items.map((item) => {
                  const current = isActive(item, pathname);
                  const badge = badges[item.href];
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        asChild
                        isActive={current}
                        tooltip={{ children: item.hint, className: "max-w-64" }}
                        className={cn(
                          "text-note h-8 rounded-sm text-muted-foreground transition-colors duration-150 hover:text-foreground md:h-7",
                          "data-[active=true]:bg-transparent data-[active=true]:text-foreground",
                          "data-[active=true]:hover:bg-transparent",
                        )}
                      >
                        <Link
                          href={item.href}
                          aria-current={current ? "page" : undefined}
                          onClick={() => setOpenMobile(false)}
                        >
                                                    <div className="relative flex min-w-0 items-center gap-2.5 group-data-[collapsible=icon]:[--mark-inset:6px]">
                            <item.icon aria-hidden="true" className="size-4 shrink-0" />
                            <span className="min-w-0 truncate group-data-[collapsible=icon]:hidden">
                              {item.label}
                            </span>
                            {current ? <MarkBars /> : null}
                          </div>
                        </Link>
                      </SidebarMenuButton>
                      {badge ? (
                                                <SidebarMenuBadge className="num text-micro top-1/2! h-5 min-w-5 -translate-y-1/2 justify-center rounded-full bg-raise-2 px-1.5 font-medium text-faint peer-hover/menu-button:text-muted-foreground peer-data-[active=true]/menu-button:text-muted-foreground">
                          {badge}
                        </SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="gap-1.5 border-t border-sidebar-border p-2 group-data-[collapsible=icon]:gap-1">
        {connected.sources.length > 0 ? (
          <>
            <ConnectedCard sources={connected.sources} accounts={connected.accounts} />
            <ConnectedRail sources={connected.sources} accounts={connected.accounts} />
          </>
        ) : null}
        <EndpointFoot endpoint={endpoint} />
        <AccountMenu identity={identity} />
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}

function EndpointFoot({ endpoint }: { endpoint: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(endpoint);
    } catch {
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  };

  const Icon = copied ? CheckIcon : CopyIcon;
  const iconTone = copied ? "text-foreground" : "text-faint";

  return (
    <>
      <div className="group-data-[collapsible=icon]:hidden">
                <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={copy}
              className="group/ep flex h-9 w-full items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-left transition-colors duration-150 hover:border-border-rule focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <code className="literal text-micro min-w-0 flex-1 truncate text-muted-foreground transition-colors group-hover/ep:text-foreground">
                {endpoint.replace(/^https:\/\//, "")}
              </code>
              <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", iconTone)} />
              <span className="sr-only">Copy the MCP endpoint</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">Copy the MCP endpoint</TooltipContent>
        </Tooltip>
      </div>

      <div className="hidden justify-center group-data-[collapsible=icon]:flex">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={copy}
              className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Icon aria-hidden="true" className={cn("size-4", copied && "text-foreground")} />
              <span className="sr-only">Copy the MCP endpoint</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">Copy the MCP endpoint</TooltipContent>
        </Tooltip>
      </div>

      <span aria-live="polite" className="sr-only">
        {copied ? "MCP endpoint copied to clipboard" : ""}
      </span>
    </>
  );
}
