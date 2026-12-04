import { GatewayMark } from "@/components/brand/wordmark";
import { cn } from "@/lib/utils";

export type StatusState = "on" | "idle" | "off" | "paused" | "wait";

export function StatusDot({
  state,
  tone,
  className,
}: {
  state: StatusState;
  tone?: "live";
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-slot="status-dot"
      data-state={state}
      className={cn("inline-flex h-2 w-3 shrink-0 items-center justify-center overflow-visible", className)}
    >
      {state === "on" ? (
        <span className={cn("size-2 rounded-full", tone === "live" ? "bg-status-active" : "bg-current")} />
      ) : state === "idle" ? (
        <span className="size-2 rounded-full shadow-[inset_0_0_0_1.5px_currentColor]" />
      ) : state === "off" ? (
        <span className="h-0.5 w-3 rounded-[1px] bg-current" />
      ) : state === "paused" ? (
        <span className="h-3 w-2.5 shrink-0 shadow-[inset_2px_0_0_currentColor,inset_-2px_0_0_currentColor]" />
      ) : (
        <GatewayMark breathe="wait" className="size-3.5 shrink-0 text-current" />
      )}
    </span>
  );
}
