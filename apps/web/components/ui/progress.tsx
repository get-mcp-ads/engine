import * as React from "react";
import { cn } from "@/lib/utils";

function Progress({
  className,
  value = 0,
  label,
}: {
  className?: string;
  value?: number;
  label?: string;
}) {
  const pct = Math.min(100, Math.max(0, value));
  return (
    <div
      data-slot="progress"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label={label}
      className={cn("relative h-1.5 w-full overflow-hidden rounded-xs bg-secondary app:rounded-full", className)}
    >
      <div
        className="h-full rounded-xs bg-foreground app:rounded-full transition-[width] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export { Progress };
