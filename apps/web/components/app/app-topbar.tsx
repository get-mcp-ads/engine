"use client";

import { usePathname } from "next/navigation";
import { navLocationFor } from "@/components/app/nav";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";

export function AppTopbar({ orgName, atPath }: { orgName: string; atPath?: string }) {
  const pathname = usePathname();
  const here = navLocationFor(atPath ?? pathname);

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur-md sm:px-5">
      <SidebarTrigger className="size-8 rounded-sm text-faint hover:text-foreground" />
      <Separator orientation="vertical" className="mx-1 h-5" />

      <p className="text-note truncate font-medium md:hidden">{orgName}</p>

      <nav aria-label="Breadcrumb" className="hidden min-w-0 md:block">
        <ol className="text-note flex min-w-0 items-center gap-2">
          <li className="shrink-0 text-faint">{here?.group ?? "Dashboard"}</li>
          {here ? (
            <>
              <li aria-hidden="true" className="shrink-0 text-border-rule select-none">
                /
              </li>
              <li aria-current="page" className="min-w-0 truncate font-medium text-foreground">
                {here.item.label}
              </li>
            </>
          ) : null}
        </ol>
      </nav>

    </header>
  );
}
