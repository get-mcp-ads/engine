import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function GatewayMark({
  className,
  breathe,
  ...props
}: {
  className?: string;
  breathe?: "busy" | "wait";
} & Omit<ComponentProps<"svg">, "className">) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      aria-hidden={props.role ? undefined : "true"}
      className={cn("size-[18px] text-foreground", className)}
      {...props}
    >
      <path d="M5 3.5v17M19 3.5v17" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square" />
      <circle
        className={breathe ? "mark-breathe" : undefined}
        style={breathe === "busy" ? { animationDuration: "1.1s" } : undefined}
        cx="12"
        cy="12"
        r="3.25"
        fill="currentColor"
      />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <GatewayMark />{" "}
      <span className="text-[15px] font-medium tracking-[-0.035em]">Get MCP Ads</span>
    </span>
  );
}

export function Brand({ className }: { className?: string }) {
  return (
    <Link href="/" className={cn("p-a-brand", className)}>
      <GatewayMark className="size-[22px]" />
      <span>Get MCP Ads</span>
      <span className="sr-only">, home</span>
    </Link>
  );
}
