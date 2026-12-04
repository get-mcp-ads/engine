import { CircleAlertIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { StatusDot } from "@/components/app/status";
import { MarkFrame } from "@/components/brand/mark";
import { cn } from "@/lib/utils";

export function SourcesBack({ children }: { children: ReactNode }) {
  return (
    <Link
      href="/dashboard/sources"
      className="text-note -ml-1 inline-flex h-8 items-center rounded-sm px-1 text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {children}
    </Link>
  );
}

export function ConnectSteps({ steps }: { steps: [current: string, next: string] }) {
  const [current, next] = steps;
  return (
    <ol aria-label="Connection steps" className="text-note flex flex-wrap items-center gap-x-3 gap-y-2">
      <li aria-current="step" className="pl-2.5 font-medium text-foreground">
        <MarkFrame>{current}</MarkFrame>
      </li>
      <li className="flex items-center gap-3 pl-2 text-muted-foreground">
        <span aria-hidden="true" className="h-px w-6 bg-border-rule" />
        <StatusDot state="idle" className="text-muted-foreground" />
        {next}
      </li>
    </ol>
  );
}

export function FieldError({
  id,
  children,
  className,
}: {
  id: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <p id={id} role="alert" className={cn("text-note flex items-start gap-2 text-destructive", className)}>
      <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

export const fieldLabel = "text-body font-medium";

export const fieldInput = "h-12 sm:h-11";
