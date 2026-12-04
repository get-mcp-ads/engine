import Link from "next/link";
import { Wordmark } from "@/components/brand/wordmark";
import { cn } from "@/lib/utils";

export const FOCUS_WRAP = "mx-auto w-full max-w-[79rem] px-4 md:px-8";

export function FocusBar({
  home = "/dashboard",
  homeLabel = "Get MCP Ads, dashboard",
  who,
  className,
}: {
  home?: string;
  homeLabel?: string;
  who?: string | null;
  className?: string;
}) {
  return (
    <header className={cn("shrink-0", className)}>
      <div className={cn(FOCUS_WRAP, "flex h-15 items-center justify-between gap-4 min-[960px]:h-16")}>
        <Link href={home} className="pointer-events-auto rounded-sm">
          <Wordmark />
          <span className="sr-only">{homeLabel}</span>
        </Link>
        {who ? (
          <p className="text-note hidden min-w-0 truncate text-faint sm:block">
            <span className="sr-only">Signed in as </span>
            {who}
          </p>
        ) : null}
      </div>
    </header>
  );
}

export function FocusFoot({ className }: { className?: string }) {
  return (
    <footer className={cn("shrink-0", className)}>
      <div className={cn(FOCUS_WRAP, "text-note flex flex-wrap items-center gap-x-5 gap-y-1 pt-5 pb-7 text-faint")}>
        <span>Get MCP Ads</span>
      </div>
    </footer>
  );
}
