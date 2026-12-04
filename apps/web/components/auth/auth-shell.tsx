import type { ReactNode } from "react";
import { AppSurface } from "@/components/app/app-surface";
import { MarkTile } from "@/components/app/shell";
import { PlatformMark } from "@/components/brand/platform-mark";
import { MCP_PUBLIC_URL, SOURCES } from "@/lib/site";
import { FocusBar, FocusFoot } from "./focus-frame";

export function AuthShell({
  statement,
  note,
  stage,
  children,
}: {
  statement?: string;
  note?: string;
  stage?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AppSurface>
      <div className="flex min-h-dvh flex-col bg-background lg:grid lg:grid-cols-2 lg:grid-rows-[auto_1fr_auto]">
        <FocusBar className="pointer-events-none relative z-10 lg:col-span-2 lg:col-start-1 lg:row-start-1" />

        <main
          id="main"
          className="flex min-w-0 flex-1 flex-col px-4 pt-6 pb-10 sm:pt-14 md:px-8 lg:col-start-1 lg:row-start-2 lg:pt-20"
        >
          <div className="mx-auto w-full max-w-sm">{children}</div>
        </main>

        <div className="relative hidden min-w-0 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:block">
          {stage ?? <Stage statement={statement ?? ""} note={note ?? ""} />}
        </div>

        <FocusFoot className="pointer-events-none relative z-10 lg:col-span-2 lg:col-start-1 lg:row-start-3" />
      </div>
    </AppSurface>
  );
}

function Stage({ statement, note }: { statement: string; note: string }) {
  return (
    <div data-brand-band="" className="h-full bg-brand text-brand-foreground">
      <div className="sticky top-0 flex h-dvh flex-col items-center justify-center px-12 py-16 text-center xl:px-16">
        <p className="type-h1 max-w-[15ch] font-bold text-balance">{statement}</p>
        <p className="text-lede mt-5 max-w-[42ch] text-pretty">{note}</p>

        <ul
          className="mt-11 flex max-w-[26rem] flex-wrap justify-center gap-2"
          aria-label="Connected sources"
        >
          {SOURCES.map((source) => (
            <li key={source.id}>
              <MarkTile className="size-11 bg-raise">
                <PlatformMark id={source.id} label={source.name} className="size-5" />
              </MarkTile>
            </li>
          ))}
        </ul>

        <p className="text-note mt-8">{SOURCES.length} sources</p>
        <p className="text-note literal mt-1 break-all select-all">{MCP_PUBLIC_URL}</p>
      </div>
    </div>
  );
}

export function AuthFormSkeleton({ title, subtitle, label }: { title: string; subtitle: string; label: string }) {
  return (
    <>
      <div className="flex flex-col gap-2.5">
        <h1 className="type-form-title text-balance">{title}</h1>
        <p className="text-body text-pretty text-muted-foreground">{subtitle}</p>
      </div>
      <p role="status" className="sr-only">
        {label}
      </p>
      <div aria-hidden="true" className="animate-pulse motion-reduce:animate-none">
        <div className="mt-7 space-y-2.5">
          <div className="h-11 rounded-md border border-border-rule max-sm:h-12" />
          <div className="h-11 rounded-md border border-border-rule max-sm:h-12" />
          <div className="h-11 rounded-md border border-border-rule max-sm:h-12" />
        </div>
        <div className="mt-7 flex items-center gap-4">
          <span className="h-px flex-1 bg-border" />
          <span className="h-2.5 w-28 rounded-full bg-well" />
          <span className="h-px flex-1 bg-border" />
        </div>
        <div className="mt-7">
          <div className="h-3 w-12 rounded-md bg-well" />
          <div className="mt-2 h-11 rounded-md border border-input max-sm:h-12" />
        </div>
        <div className="mt-7 h-11 rounded-md bg-well max-sm:h-12" />
      </div>
    </>
  );
}

export function AuthNote({ children }: { children: ReactNode }) {
  return <p className="text-note mt-6 text-center text-balance text-faint">{children}</p>;
}

export function AuthFootnote({ children }: { children: ReactNode }) {
  return (
    <p className="text-note mt-8 border-t border-border pt-6 text-center text-balance text-faint">
      {children}
    </p>
  );
}
