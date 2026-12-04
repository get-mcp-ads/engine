import type { ReactNode } from "react";
import { CheckIcon, LockKeyholeIcon } from "lucide-react";
import { AppSurface } from "@/components/app/app-surface";
import { Panel } from "@/components/app/shell";
import { Wordmark } from "@/components/brand/wordmark";
import { cn } from "@/lib/utils";

export function ConversationShell({
  workspaceName,
  note = "Only the files you choose are shared. Your originals stay in Google Drive.",
  children,
}: {
  workspaceName?: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AppSurface>
      <div className="min-h-dvh bg-background">
        <header>
          <div className="flex min-h-16 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3 sm:px-8">
            <Wordmark />
            {workspaceName ? (
              <span className="min-w-0 max-w-full truncate text-note text-faint" title={workspaceName}>
                Workspace: <span className="font-medium text-muted-foreground">{workspaceName}</span>
              </span>
            ) : null}
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6 sm:py-14">
          <Panel flush>{children}</Panel>
          {note ? (
            <p className="mt-5 flex items-start justify-center gap-2 px-3 text-note text-faint">
              <LockKeyholeIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{note}</span>
            </p>
          ) : null}
        </main>
      </div>
    </AppSurface>
  );
}

export function SelectionSteps({ saved }: { saved: boolean }) {
  return (
    <ol aria-label="Media selection progress" className="grid grid-cols-2 gap-4 border-b border-border px-6 py-5 sm:px-8">
      {["Select files", "Return to conversation"].map((label, index) => {
        const current = saved ? index === 1 : index === 0;
        const completed = saved && index === 0;
        return (
          <li key={label} aria-current={current ? "step" : undefined} className={cn("flex items-center gap-2.5 text-note", current ? "font-medium text-foreground" : "text-muted-foreground")}>
            <span aria-hidden="true" className={cn("num flex size-6 shrink-0 items-center justify-center rounded-full text-micro font-semibold", completed ? "bg-raise-2 text-foreground" : current ? "bg-foreground text-background" : "border border-border-rule text-muted-foreground")}>
              {completed ? <CheckIcon className="size-3.5" /> : index + 1}
            </span>
            {label}
          </li>
        );
      })}
    </ol>
  );
}
