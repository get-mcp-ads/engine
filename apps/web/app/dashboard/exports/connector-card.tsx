import type { ReactNode } from "react";
import { GridCell, MarkTile } from "@/components/app/shell";
import {
  FileProviderMark,
  type FileProvider,
} from "@/components/brand/file-provider-mark";

export function ConnectorCard({
  provider,
  title,
  description,
  status,
  children,
  menu,
  tag,
  wide = false,
  className,
}: {
  provider: FileProvider;
  title: string;
  description: string;
  status: ReactNode;
  children: ReactNode;
  menu?: ReactNode;
  tag?: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  const mark = (
    <MarkTile className="size-8">
      <FileProviderMark provider={provider} className="size-4.5" />
    </MarkTile>
  );
  if (wide)
    return (
      <GridCell className="col-span-full">
        <div
          className="flex min-w-0 flex-1 flex-col gap-4 sm:flex-row sm:items-center sm:gap-6"
          aria-label={`${title} connection`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {mark}
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <h3 className="text-body truncate font-medium">{title}</h3>
                {tag}
              </div>
              <p className="text-note mt-0.5 text-muted-foreground">{description}</p>
            </div>
          </div>
          <div className="text-note min-w-0 sm:max-w-64">{status}</div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {children}
            {menu ? <div className="-mr-1.5">{menu}</div> : null}
          </div>
        </div>
      </GridCell>
    );
  return (
    <GridCell className={className}>
      <div className="flex min-w-0 flex-1 flex-col" aria-label={`${title} connection`}>
        <div className="flex min-h-8 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            {mark}
            <h3 className="text-body truncate font-medium">{title}</h3>
            {tag}
          </div>
          {menu ? <div className="-mr-1.5 shrink-0">{menu}</div> : null}
        </div>
        <p className="text-note mt-3 text-muted-foreground">{description}</p>
        <div className="text-note mt-auto min-w-0 pt-4">{status}</div>
        <div className="mt-4 flex flex-wrap gap-2">{children}</div>
      </div>
    </GridCell>
  );
}
