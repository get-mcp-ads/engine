"use client";

import { useRouter } from "next/navigation";
import { useRef, type ReactNode } from "react";
import { MarkTile } from "@/components/app/shell";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

export function SourcePanel({
  name,
  description,
  mark,
  children,
}: {
  name: string;
  description: string;
  mark: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const content = useRef<HTMLDivElement>(null);

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) router.push("/dashboard/sources", { scroll: false });
      }}
    >
      <SheetContent
        ref={content}
        side="right"
        className="gap-0 sm:max-w-2xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          content.current?.focus();
        }}
      >
        <SheetHeader className="gap-0 px-5 py-5 sm:px-7">
          <div className="flex items-center gap-3.5 pr-10">
            <MarkTile className="size-10">{mark}</MarkTile>
            <div className="min-w-0">
              <SheetTitle className="type-app-section truncate">{name}</SheetTitle>
              <SheetDescription className="text-note mt-1 max-w-[62ch] text-muted-foreground">
                {description}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
