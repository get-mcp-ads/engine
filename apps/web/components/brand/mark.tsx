import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function MarkFrame({
  children,
  className,
  inset = 7,
}: {
  children: ReactNode;
  className?: string;
  inset?: number;
}) {
  return (
    <span
      className={cn("relative inline-flex min-w-0 items-center", className)}
      style={inset === 7 ? undefined : { ["--mark-inset" as string]: `${inset}px` }}
    >
      {children}
      <MarkBars />
    </span>
  );
}

export function MarkBars({ className }: { className?: string }) {
  return (
    <>
      <i aria-hidden="true" data-side="l" className={cn("mark-bar", className)} />
      <i aria-hidden="true" data-side="r" className={cn("mark-bar", className)} />
    </>
  );
}

export function PlayMark({ play, slow, fill, className }: { play?: boolean; slow?: boolean; fill?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("p-a-pp", play && "is-play", slow && "p-a-pp--slow", fill && "p-a-pp--fill", className)}
    >
      <i />
      <i />
      <b />
    </span>
  );
}
