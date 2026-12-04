import type { Metadata } from "next";
import Link from "next/link";
import { MessageSquareIcon, TriangleAlertIcon } from "lucide-react";
import { MarkTile } from "@/components/app/shell";
import { StatusDot } from "@/components/app/status";
import { PlatformMark } from "@/components/brand/platform-mark";
import { ConversationShell } from "@/app/launcher/drive/conversation-shell";
import { cn } from "@/lib/utils";
import { CloseTab } from "./close-tab";
import { connectionOutcome } from "./outcome";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  return {
    title: connectionOutcome(await searchParams).host.tab,
    robots: { index: false, follow: false },
  };
}

export default async function ChatGPTConnectedPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const outcome = connectionOutcome(await searchParams);

  return (
    <ConversationShell note={outcome.host.promise}>
      <div className="space-y-6 p-6 sm:p-8" data-outcome={outcome.tone}>
        <div className="space-y-3" role="status">
          {outcome.platform || outcome.verdict ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              {outcome.platform ? (
                <span className="flex items-center gap-3 text-body font-medium">
                  <MarkTile className="size-8">
                    <PlatformMark id={outcome.platform.id} className="size-4.5" />
                  </MarkTile>
                  {outcome.platform.name}
                </span>
              ) : null}
              {outcome.verdict ? (
                <span
                  className={cn(
                    "flex items-center gap-2 text-note font-medium",
                    outcome.tone === "failed" ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {outcome.tone === "failed" ? (
                    <TriangleAlertIcon className="size-4" aria-hidden="true" />
                  ) : (
                    <StatusDot
                      state={outcome.tone === "done" ? "on" : "off"}
                      tone={outcome.tone === "done" ? "live" : undefined}
                      className="text-foreground"
                    />
                  )}
                  {outcome.verdict}
                </span>
              ) : null}
            </div>
          ) : null}
          <h1 className="type-app-title mb-2.5 text-balance">{outcome.title}</h1>
          <p className="max-w-[56ch] text-body text-pretty text-muted-foreground">{outcome.body}</p>
        </div>

        <div className="flex items-start gap-3 rounded-lg bg-well p-4">
          <MessageSquareIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="space-y-1 text-note">
            <p className="font-medium">Continue in {outcome.host.place}</p>
            <p className="text-pretty text-muted-foreground">{outcome.next}</p>
          </div>
        </div>

        <div className="space-y-3">
          <CloseTab />
          <p className="text-note text-pretty text-muted-foreground">
            {outcome.host.sources ? (
              <>
                If this tab stays open, close it yourself. Prefer to finish here?{" "}
                <Link href={outcome.host.sources} className="doc-link">
                  Open Sources
                </Link>
                .
              </>
            ) : (
              "If this tab stays open, close it yourself."
            )}
          </p>
          {outcome.reference ? (
            <p className="text-micro text-faint">
              Reference for support: <span className="literal select-all">{outcome.reference}</span>
            </p>
          ) : null}
        </div>
      </div>
    </ConversationShell>
  );
}
